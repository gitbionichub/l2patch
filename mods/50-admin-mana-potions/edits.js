const SHOP = 'data/Admin/Shop/shop.json';
const KEY = 'supply-potions';
const VALUES = [728, 726];

module.exports = (ctx) => {
    if (!ctx.exists(SHOP)) { ctx.warn('shop.json not found'); return []; }
    const text = ctx.read(SHOP);
    const shop = JSON.parse(text);

    if (Array.isArray(shop[KEY])) {
        const missing = VALUES.filter((v) => !shop[KEY].includes(v));
        if (!missing.length) { ctx.log('mana potions already in ' + KEY); return []; }
        return [{ kind: 'json-array-append', file: SHOP, key: KEY, values: missing }];
    }

    // No potion category yet: create one right before the first supply-* key,
    // so it appears next to the other consumables.
    const anchor = Object.keys(shop).find((k) => k.startsWith('supply-'));
    if (!anchor) { ctx.warn('no supply-* key to anchor to'); return []; }
    return [{
        kind: 'replace-once',
        file: SHOP,
        blockId: 'mana-category',
        find: '"' + anchor + '":',
        replace: '"' + KEY + '": [' + VALUES.join(', ') + '],\n  "' + anchor + '":'
    }];
};

module.exports.detect = (ctx) => {
    if (!ctx.exists(SHOP)) return false;
    const shop = JSON.parse(ctx.read(SHOP));
    return Array.isArray(shop[KEY]) && VALUES.every((v) => shop[KEY].includes(v));
};