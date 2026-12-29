const MODULE = 'src/GameServer/World/Generics/NpcBypasses/BotClanJoin.js';
const SPEAK = 'src/GameServer/Network/Request/Speak.js';

module.exports = (ctx) => {
    const ops = [];
    if (!ctx.exists(MODULE)) ops.push({ kind: 'add-file', file: MODULE, payload: 'BotClanJoin.js' });
    if (!ctx.exists(SPEAK)) { ctx.warn('Speak.js not found'); return ops; }
    const text = ctx.read(SPEAK);
    if (!text.includes("'.clan'")) {
        ops.push({ kind: 'insert-block', file: SPEAK, blockId: 'clan-join-cmd', commentStyle: 'js',
            anchor: "botCommandText === '.botstatus'", position: 'before',
            text: "if (botCommandText === '.clan' || botCommandText.startsWith('.clan ')) {\n"
                + "        const parts = botCommandText.split(/\\s+/);\n"
                + "        try {\n"
                + "            invoke('GameServer/World/Generics/NpcBypasses/BotClanJoin').joinClan(session, parts[1]);\n"
                + "        } catch (err) {\n"
                + "            utils.infoWarn('BotClanJoin', 'clan join failed: %s', err.message);\n"
                + "            session.dataSendToMe(invoke('GameServer/Network/Response/SystemMessage').text('Clan join failed: ' + err.message));\n"
                + "        }\n"
                + "        return true;\n"
                + "    }" });
    }
    return ops;
};
module.exports.detect = (ctx) => ctx.exists(MODULE) && ctx.exists(SPEAK) && ctx.read(SPEAK).includes("'.clan'");