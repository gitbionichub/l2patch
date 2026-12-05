const SHOP = 'data/Admin/Shop/shop.json';
const SCHEMA = 'data/Admin/Shop/.schema.json';
const VALUES = [726, 728];
const PREFERRED = 'supply-potions';

module.exports = (ctx) => {
    if (!ctx.exists(SHOP)) { ctx.warn('shop.json not found'); return []; }
    const shop = JSON.parse(ctx.read(SHOP));
    let schemaAllowsNew = true;
    if (ctx.exists(SCHEMA)) {
        try { const s = JSON.parse(ctx.read(SCHEMA)); schemaAllowsNew = s.additionalProperties !== false; }
        catch { schemaAllowsNew = false; }
    }
    let key = PREFERRED;
    if (!Array.isArray(shop[PREFERRED]) && !schemaAllowsNew) {
        key = Object.keys(shop).find((k) => Array.isArray(shop[k]) && k.startsWith('supply-'));
        if (!key) { ctx.warn('no supply-* array category to extend'); return []; }
        ctx.warn('schema forbids new keys, appending to existing "' + key + '"');
    }
    if (!Array.isArray(shop[key]) && schemaAllowsNew) {
        // add the key first, then append
        return [{ kind: 'json-array-append', file: SHOP, key, values: VALUES, create: true }];
    }
    return [{ kind: 'json-array-append', file: SHOP, key, values: VALUES }];
};
module.exports.detect = (ctx) => {
    if (!ctx.exists(SHOP)) return false;
    const shop = JSON.parse(ctx.read(SHOP));
    const all = Object.values(shop).filter(Array.isArray).flat();
    return VALUES.every((v) => all.includes(v));
};