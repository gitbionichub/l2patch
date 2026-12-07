const SHOP = 'data/Admin/Shop/shop.json';
const HTML = 'data/Html/Admin/shop-supplies.html';
const KEY = 'supply-arrows';
const VALUES = [726, 728, 1419, 3870, 3874];

const OLD_LABEL = '<a action="bypass -h admin-shop supply-arrows">Arrows &amp; Cursed Bones</a>';
const NEW_LABEL = '<a action="bypass -h admin-shop supply-arrows">Arrows, Potions &amp; Clan Items</a>';

module.exports = (ctx) => {
    const ops = [];

    if (!ctx.exists(SHOP)) {
        ctx.warn('shop.json not found');
    } else {
        const shop = JSON.parse(ctx.read(SHOP));
        const list = shop[KEY];
        if (!Array.isArray(list)) {
            ctx.warn(KEY + ' is not an array');
        } else {
            const missing = VALUES.filter((v) => !list.includes(v));
            if (missing.length) ops.push({ kind: 'json-array-append', file: SHOP, key: KEY, values: missing });
            else ctx.log('all values already in ' + KEY);
        }
    }

    if (ctx.exists(HTML) && ctx.read(HTML).includes(OLD_LABEL)) {
        ops.push({ kind: 'replace-once', file: HTML, blockId: 'supply-arrows-label',
            find: OLD_LABEL, replace: NEW_LABEL });
    }

    return ops;
};

module.exports.detect = (ctx) => {
    if (!ctx.exists(SHOP)) return false;
    const shop = JSON.parse(ctx.read(SHOP));
    return Array.isArray(shop[KEY]) && VALUES.every((v) => shop[KEY].includes(v));
};