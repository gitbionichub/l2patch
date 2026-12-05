const IDS = [729,730,731,732,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,
    6569,6570,6571,6572,6573,6574,6575,6576,6577,6578];
const FILES = ['data/Items/Others/others.json', 'data/Items/Others/c4_raid_bosses.json',
    'data/Items/Others/c4_low_level_raid_bosses.json'];

function pending(ctx) {
    const ops = [];
    for (const f of FILES) {
        if (!ctx.exists(f)) continue;
        let items;
        try { items = JSON.parse(ctx.read(f)); } catch { continue; }
        const list = Array.isArray(items) ? items : Object.values(items).find(Array.isArray) || [];
        for (const item of list) {
            const id = Number(item.selfId ?? item.id);
            if (!IDS.includes(id)) continue;
            if (!item.etc || item.etc.stackable !== false) continue;
            ops.push({ kind: 'json-flag', file: f, id, idField: 'selfId',
                path: ['etc', 'stackable'], from: false, to: true });
        }
    }
    return ops;
}

module.exports = (ctx) => {
    const ops = pending(ctx);
    ctx.log('enchant scrolls to convert: ' + ops.length + ' (expect 30)');
    return ops;
};
module.exports.detect = (ctx) => pending(ctx).length === 0;