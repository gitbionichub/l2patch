// Russian chat for the C4 client: four data files, no executables.
//
// localization.ini keeps its English slot but points it at Russian resources:
// English_Font / English_Glyph / English_Font2 / English_Glyph2 now name
// L2Font-r.* instead of L2Font-e.*. Logos, the minimap and the world map stay on
// the stock L2Font-e.* entries, so nothing else in the UI changes.
//
// No DLL is shipped, so the client keeps its stock input path: Cyrillic renders
// through the shipped glyph tables, and typing depends on those tables matching
// the keyboard codes.
//
// copy-file is used for all four, not add-file: it writes the payload as a
// Buffer, so a binary .utx survives either way, and on rollback the engine
// restores the original bytes when a backup exists or removes the file when the
// patch created it.

const fs = require('fs');
const path = require('path');

const FILES = [
    { file: 'system/localization.ini', payload: 'localization.ini' },
    { file: 'system/smallfont-r.gly', payload: 'smallfont-r.gly' },
    { file: 'system/largefont-r.gly', payload: 'largefont-r.gly' },
    { file: 'systextures/L2Font-r.utx', payload: 'L2Font-r.utx' }
];

const payloadBytes = (name) => fs.readFileSync(path.join(__dirname, 'files', name));

module.exports = (ctx) => {
    const ops = [];
    for (const entry of FILES) {
        const want = payloadBytes(entry.payload);
        const exists = ctx.exists(entry.file);
        if (exists && fs.readFileSync(ctx.root(entry.file)).equals(want)) {
            ctx.log('unchanged ' + entry.file);
            continue;
        }
        ops.push({ kind: 'copy-file', file: entry.file, payload: entry.payload });
        ctx.log((exists ? 'replace ' : 'create ') + entry.file);
    }
    if (!ops.length) ctx.log('all four client files already match the payload');
    return ops;
};

module.exports.detect = (ctx) => FILES.every((entry) => {
    if (!ctx.exists(entry.file)) return false;
    try {
        return fs.readFileSync(ctx.root(entry.file)).equals(payloadBytes(entry.payload));
    } catch (err) {
        return false;
    }
});