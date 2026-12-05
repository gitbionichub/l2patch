// Party-wide adaptive admin full buff.
//
// Reuses AdminFullBuff's per-class profiles (20 effects each, the sourced C4
// buff capacity) and PartyAwareness' single party reader, so the main party,
// clan command parties and hotspot background parties all resolve the same way
// the rest of the server sees them.
//
// Bypass: admin-party-full-buff  (NpcTalkResponse maps it to this module).

const AdminFullBuff = invoke('GameServer/World/Generics/NpcBypasses/AdminFullBuff');
const ServerResponse = invoke('GameServer/Network/Response');

// Bot sessions are not client sockets: they may lack packet helpers. Wrap the
// member session so a missing dataSendToMe never aborts the buff of the rest.
function safeSession(session) {
    if (!session) {
        return { dataSendToMe() {}, dataSendToMeAndOthers() {} };
    }
    return new Proxy(session, {
        get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (prop === 'dataSendToMe' || prop === 'dataSendToMeAndOthers') {
                return typeof value === 'function' ? value.bind(target) : () => {};
            }
            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
}

function partyMembers(session) {
    if (!session) return [];
    let sessions = [];
    try {
        sessions = invoke('GameServer/Bot/AI/PartyAwareness').partySessions(session) || [];
    } catch (err) {
        utils.infoWarn('Admin', 'party full buff: cannot read party: %s', err.message);
    }
    if (!sessions.includes(session)) sessions.unshift(session);
    return sessions;
}

function memberName(actor) {
    if (!actor) return '?';
    if (typeof actor.fetchName === 'function') return actor.fetchName();
    return actor.name ?? '?';
}

function applyToParty(session, options = {}) {
    const expiresAt = Number(options.expiresAt) || Date.now() + AdminFullBuff.ADMIN_BUFF_DURATION_MS;
    const results = [];

    for (const memberSession of partyMembers(session)) {
        const actor = memberSession?.actor;
        if (!actor) continue;
        const name = memberName(actor);

        try {
            const result = AdminFullBuff.applyFullBuff(safeSession(memberSession), actor, { ...options, expiresAt });
            results.push({
                name,
                profile: result?.profile ?? null,
                applied: result?.applied?.length ?? 0,
                summon: result?.summonApplied?.length ?? 0
            });
        } catch (err) {
            results.push({ name, profile: null, applied: 0, summon: 0, error: err.message });
            utils.infoWarn('Admin', 'party full buff failed for %s: %s', name, err.message);
        }
    }

    return results;
}

function summary(results) {
    const buffed = results.filter((entry) => !entry.error);
    const total = buffed.reduce((sum, entry) => sum + entry.applied, 0);
    const failed = results.length - buffed.length;
    let text = `Admin: party full buff on ${buffed.length}/${results.length} members (${total} effects, 20 minutes).`;
    if (failed > 0) text += ` ${failed} failed.`;
    return text;
}

function adminPartyFullBuff(session) {
    const actor = session?.actor;
    if (!actor) {
        session?.dataSendToMe?.(ServerResponse.actionFailed());
        return [];
    }

    const results = applyToParty(session);
    session.dataSendToMe(ServerResponse.speak(actor, { kind: 0, text: summary(results) }));
    return results;
}

adminPartyFullBuff.applyToParty = applyToParty;
adminPartyFullBuff.partyMembers = partyMembers;
adminPartyFullBuff.summary = summary;

module.exports = adminPartyFullBuff;
