const MODULE = 'src/GameServer/World/Generics/NpcBypasses/AdminPartyFullBuff.js';
const HTML = 'data/Html/Admin/main.html';

module.exports = (ctx) => {
    const ops = [];
    if (!ctx.exists(MODULE)) ops.push({ kind: 'add-file', file: MODULE, payload: 'AdminPartyFullBuff.js' });
    if (!ctx.exists(HTML)) { ctx.warn('main.html not found, button skipped'); return ops; }
    if (!ctx.read(HTML).includes('admin-party-full-buff')) {
        ops.push({ kind: 'insert-block', file: HTML, blockId: 'party-full-buff', commentStyle: 'html',
            anchor: '<a action="bypass admin-full-buff">', position: 'afterLine',
            text: '    <br><br>\n    Same buff for every party member, each with their own class profile\n'
                + '    <a action="bypass admin-party-full-buff">Full Buff - Whole Party (Adaptive)</a>' });
    }
    return ops;
};
module.exports.detect = (ctx) => ctx.exists(MODULE);