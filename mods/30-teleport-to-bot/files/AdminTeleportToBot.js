// Teleport the player to a bot by name.
//
// Hot bots are live actors; cold bots are persisted life states with a spot.
// Cold bots materialise on arrival through the activation scan TeleportTo
// requests, so the player lands in a running hunt either way.
//
// Entry points: .gotobot <name>, .gtb <name>, bypass admin-teleport-to-bot <name>

const BOT_ARRIVAL_OFFSET = 120;

let huntTable = null;
function spotFromHuntTable(spotId) {
    if (!spotId) return null;
    if (huntTable === null) {
        try {
            const rows = require('../../../../../data/Bots/hunt/spots.json').spots || [];
            huntTable = new Map(rows.map((row) => [String(row[0]), row]));
        } catch (err) {
            huntTable = new Map();
        }
    }
    const row = huntTable.get(String(spotId));
    if (!row) return null;
    const center = Array.isArray(row[9]) ? { locX: Number(row[9][0]), locY: Number(row[9][1]), locZ: Number(row[9][2]) } : null;
    if (!center || !Number.isFinite(center.locX)) return null;
    return { id: String(row[0]), name: String(row[6] || 'unknown area'), center };
}

function resolveSpot(spotId) {
    if (!spotId) return null;
    try {
        const live = invoke('GameServer/Bot/AI/SpotService').findById(spotId);
        if (live?.center) return live;
    } catch (err) { /* index not ready */ }
    try {
        const profile = invoke('GameServer/Bot/Population/SpotProfiles').findById(spotId);
        if (profile?.center) return profile;
    } catch (err) { /* catalogue not loaded */ }
    return spotFromHuntTable(spotId);
}

function systemText(session, text) {
    try {
        session.dataSendToMe(invoke('GameServer/Network/Response/SystemMessage').text(text));
    } catch (err) {
        utils.infoWarn('Admin', 'teleport-to-bot message failed: %s', err.message);
    }
}

function matchName(names, query) {
    const lookup = String(query || '').trim().toLowerCase();
    if (!lookup) return { name: null, reason: 'empty' };
    const exact = names.find((name) => String(name).toLowerCase() === lookup);
    if (exact) return { name: exact, reason: 'exact' };
    const prefixed = names.filter((name) => String(name).toLowerCase().startsWith(lookup));
    if (prefixed.length === 1) return { name: prefixed[0], reason: 'prefix' };
    if (prefixed.length > 1) return { name: null, reason: 'ambiguous', candidates: prefixed.slice(0, 6) };
    return { name: null, reason: 'missing' };
}

function pickLocation(hotActor, coldState, spot) {
    const offset = (loc) => ({
        locX: Number(loc.locX) + BOT_ARRIVAL_OFFSET,
        locY: Number(loc.locY),
        locZ: Number(loc.locZ)
    });

    if (hotActor && typeof hotActor.fetchLocX === 'function') {
        const locX = Number(hotActor.fetchLocX());
        const locY = Number(hotActor.fetchLocY());
        const locZ = Number(hotActor.fetchLocZ());
        if (Number.isFinite(locX) && Number.isFinite(locY)) {
            return { loc: offset({ locX, locY, locZ: Number.isFinite(locZ) ? locZ : 0 }), source: 'actor' };
        }
    }
    if (spot?.center && Number.isFinite(Number(spot.center.locX))) {
        return { loc: offset(spot.center), source: 'spot' };
    }
    const loc = coldState?.loc;
    if (loc && Number.isFinite(Number(loc.locX)) && Number.isFinite(Number(loc.locY)) && Number(loc.locX) !== 0) {
        return { loc: offset(loc), source: 'state' };
    }
    return null;
}

// Cold bots are looked up by exact name first (LifeState.findByName is exact),
// then by prefix through a direct query, so `.gotobot rif` finds Rift.
function findColdState(name) {
    const LifeState = invoke('GameServer/Bot/Population/BotLifeState');
    return Promise.resolve(LifeState.findByName(name)).then((state) => {
        if (state) return { state, reason: 'exact' };
        const lookup = String(name || '').trim();
        if (!lookup) return { state: null, reason: 'missing' };
        const Database = invoke('Database');
        return Promise.resolve(Database.execute([
            'SELECT characterName FROM bot_life_state WHERE LOWER(characterName) LIKE ? LIMIT 6',
            [`${lookup.toLowerCase()}%`]
        ])).then((rows) => {
            const names = (rows || []).map((row) => row.characterName).filter(Boolean);
            if (!names.length) return { state: null, reason: 'missing' };
            if (names.length > 1) return { state: null, reason: 'ambiguous', candidates: names };
            return Promise.resolve(LifeState.findByName(names[0])).then((exact) => ({ state: exact, reason: 'prefix' }));
        }).catch(() => ({ state: null, reason: 'missing' }));
    }).catch(() => ({ state: null, reason: 'missing' }));
}

function teleportToBot(session, parts) {
    const actor = session?.actor;
    if (!actor) return Promise.resolve(false);

    const rawName = String(parts?.[1] || '').trim();
    const requested = rawName || (actor.fetchDestId?.()
        ? invoke('GameServer/Bot/BotManager').findSessionById(actor.fetchDestId())?.actor?.fetchName()
        : null);

    if (!requested) {
        systemText(session, 'Teleport to bot: name a bot or select one, e.g. .gotobot Rift');
        return Promise.resolve(false);
    }

    const move = (name, hotSession, coldState) => {
        try {
            const TeleportTo = invoke('GameServer/Actor/Generics/TeleportTo');
            const spotId = hotSession?.currentSpot?.id || coldState?.spotId || null;
            const spot = resolveSpot(spotId);
            const picked = pickLocation(hotSession?.actor || null, coldState, spot);
            if (!picked) {
                systemText(session, 'Bot "' + name + '" has no known position (spot: ' + (spotId || 'none') + ').');
                return false;
            }
            const phase = hotSession ? 'hot' : (coldState?.phase || 'cold');
            const where = spot?.name || coldState?.currentRegion || 'unknown area';
            const moved = TeleportTo(session, actor, { ...picked.loc, head: actor.fetchHead() });
            if (moved === false) {
                systemText(session, 'Teleport failed (dead character or blocked).');
                return false;
            }
            systemText(session, 'Teleporting to ' + name + ' (' + phase + ', ' + where + ').');
            return true;
        } catch (err) {
            utils.infoWarn('Admin', 'teleport-to-bot move failed: %s', err.message);
            systemText(session, 'Teleport failed: ' + err.message);
            return false;
        }
    };

    try {
        const BotManager = invoke('GameServer/Bot/BotManager');
        const hotMatch = matchName(
            (BotManager.sessions || []).filter((s) => s?.actor).map((s) => s.actor.fetchName()),
            requested
        );

        if (hotMatch.reason === 'ambiguous') {
            systemText(session, 'Ambiguous bot name "' + requested + '": ' + hotMatch.candidates.join(', '));
            return Promise.resolve(false);
        }
        if (hotMatch.name) {
            return Promise.resolve(move(hotMatch.name, BotManager.findSessionByName(hotMatch.name), null));
        }

        return findColdState(requested).then(({ state, reason, candidates }) => {
            if (reason === 'ambiguous') {
                systemText(session, 'Ambiguous bot name "' + requested + '": ' + candidates.join(', '));
                return false;
            }
            if (!state) {
                systemText(session, 'Bot "' + requested + '" not found. Check the name with .botstatus.');
                return false;
            }
            return move(state.name || state.characterName || requested, null, state);
        });
    } catch (err) {
        utils.infoWarn('Admin', 'teleport-to-bot failed: %s', err.message);
        systemText(session, 'Teleport to bot error: ' + err.message);
        return Promise.resolve(false);
    }
}

teleportToBot.matchName = matchName;
teleportToBot.resolveSpot = resolveSpot;
teleportToBot.spotFromHuntTable = spotFromHuntTable;
teleportToBot.pickLocation = pickLocation;
teleportToBot.findColdState = findColdState;
teleportToBot.BOT_ARRIVAL_OFFSET = BOT_ARRIVAL_OFFSET;

module.exports = teleportToBot;
