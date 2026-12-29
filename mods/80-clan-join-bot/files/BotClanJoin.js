// l2patch:clan-join-bot — добавляет названного (онлайн) бота в клан игрока.
// Переиспользует тот же pipeline, что и нативное приглашение в клан
// (RequestJoinPledge.js): canInvite + pendingClanInvite + автопринятие.
const ClanService = invoke('GameServer/Clan/ClanService');
const ClanInviteService = invoke('GameServer/Clan/ClanInviteService');
const ServerResponse = invoke('GameServer/Network/Response');
const LifeState = invoke('GameServer/Bot/Population/BotLifeState');
const BotServiceIdentity = invoke('GameServer/Bot/AI/BotServiceIdentity');

const REFUSAL = {
    no_clan: 'You are not in a clan.',
    no_privilege: 'You do not have the invite privilege.',
    invalid_target: 'No such character.',
    clan_invite_cooldown: 'Clan invites are on cooldown.',
    target_has_clan: 'That bot already has a clan.',
    target_join_cooldown: 'That bot cannot join a clan yet.',
    clan_full: 'Your clan is full.'
};

async function joinClan(session, name) {
    if (!name) {
        session.dataSendToMe(ServerResponse.systemMessage.text('Usage: .clan <name>'));
        return;
    }
    const state = await LifeState.findByName(name);
    if (!state) {
        session.dataSendToMe(ServerResponse.systemMessage.text('No bot with that name.'));
        return;
    }
    const targetSession = ClanService.onlineSessionByActorId(state.characterId);
    const target = targetSession && targetSession.actor;
    if (!target) {
        session.dataSendToMe(ServerResponse.systemMessage.text(
            `${name} is not visible right now — bring them closer with .gotobot first.`));
        return;
    }
    if (BotServiceIdentity.isStaticService(targetSession)) {
        session.dataSendToMe(ServerResponse.systemMessage.text(
            `${name} is a town shopkeeper: cannot join the clan or the party.`));
        return;
    }
    const allowed = ClanService.canInvite(session.actor, target);
    if (!allowed.ok) {
        session.dataSendToMe(ServerResponse.systemMessage.text(REFUSAL[allowed.code] || allowed.code));
        return;
    }
    targetSession.pendingClanInvite = {
        requestorSession: session,
        invitedActor: target,
        clanId: allowed.clan.id
    };
    const result = await ClanInviteService.accept(targetSession, { answer: 1, automated: true });
    if (result && result.ok) {
        session.dataSendToMe(ServerResponse.systemMessage.text(`${name} has joined the clan.`));
    }
}

module.exports = { joinClan };