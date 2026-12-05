const MODULE = 'src/GameServer/World/Generics/NpcBypasses/AdminTeleportToBot.js';
const SPEAK = 'src/GameServer/Network/Request/Speak.js';

module.exports = (ctx) => {
    const ops = [];
    if (!ctx.exists(MODULE)) ops.push({ kind: 'add-file', file: MODULE, payload: 'AdminTeleportToBot.js' });
    if (!ctx.exists(SPEAK)) { ctx.warn('Speak.js not found'); return ops; }
    const text = ctx.read(SPEAK);
    if (!text.includes("'.gtb'")) {
        ops.push({ kind: 'replace-once', file: SPEAK, blockId: 'gtb-alias',
            find: "'.bpath': '.botpath'", replace: "'.bpath': '.botpath',\n    '.gtb': '.gotobot'" });
    }
    if (!text.includes("'.gotobot'")) {
        ops.push({ kind: 'insert-block', file: SPEAK, blockId: 'gotobot-cmd', commentStyle: 'js',
            anchor: "botCommandText === '.botstatus'", position: 'before',
            text: "if (botCommandText === '.gotobot' || botCommandText.startsWith('.gotobot ')) {\n"
                + "        const parts = botCommandText.split(/\\s+/);\n        try {\n"
                + "            invoke('GameServer/World/Generics/NpcBypasses/AdminTeleportToBot')(session, ['teleport-to-bot', parts[1]]);\n"
                + "        } catch (err) {\n            utils.infoWarn('Admin', 'gotobot failed: %s', err.message);\n"
                + "            session.dataSendToMe(invoke('GameServer/Network/Response/SystemMessage').text('Teleport to bot failed: ' + err.message));\n"
                + "        }\n        return true;\n    }" });
    }
    return ops;
};
module.exports.detect = (ctx) => ctx.exists(MODULE) && ctx.exists(SPEAK) && ctx.read(SPEAK).includes("'.gotobot'");