// Adds the raid boss teleport pages and links them from the Teleport Directory.
//
// C4 blocks any NpcHtmlMessage over 8192 characters, so the list lives on one
// page per level band with a small menu page in front. Page links carry no
// ".html" suffix: the resolver appends it ("data/Html/" + parts[1]).
//
// add-file refuses to overwrite, so a page whose payload changed is refreshed
// with copy-file instead. Without that, an older oversized page survives every
// apply and the menu keeps opening the stale copy.

const fs = require('fs');
const path = require('path');

const PAGES = [
    'teleport-bosses.html',
    'teleport-bosses-20.html',
    'teleport-bosses-30.html',
    'teleport-bosses-40.html',
    'teleport-bosses-50.html',
    'teleport-bosses-60.html',
    'teleport-bosses-70.html',
    'teleport-bosses-80.html'
];
const DIR = 'data/Html/Admin/teleport.html';
const ANCHOR = 'action="bypass -h html Admin/teleport-dungeons"';
const LABEL = 'Raid Boss Teleports';

function payloadText(name) {
    return fs.readFileSync(path.join(__dirname, 'files', name), 'utf8');
}

module.exports = (ctx) => {
    const ops = [];

    for (const name of PAGES) {
        const target = 'data/Html/Admin/' + name;
        const want = payloadText(name);
        if (!ctx.exists(target)) {
            ops.push({ kind: 'add-file', file: target, payload: name });
            continue;
        }
        const have = ctx.read(target);
        if (have !== want) {
            ops.push({ kind: 'copy-file', file: target, payload: name });
            ctx.log('refresh ' + name + ': ' + have.length + ' -> ' + want.length + ' chars');
        }
    }
    if (!ops.length) ctx.log('all pages already match the payload');

    if (!ctx.exists(DIR)) throw new Error('teleport.html not found; the boss pages cannot be linked');
    const dir = ctx.read(DIR);
    if (dir.includes('Admin/teleport-bosses')) {
        ctx.log('menu link already present');
        return ops;
    }
    if (!dir.includes(ANCHOR)) throw new Error('anchor not found: ' + ANCHOR);

    ops.push({
        kind: 'insert-block',
        file: DIR,
        blockId: 'boss-teleports',
        commentStyle: 'html',
        anchor: ANCHOR,
        position: 'afterLine',
        text: '<br><br>Raid Bosses<br>\n    <a action="bypass -h html Admin/teleport-bosses">' + LABEL + '</a>'
    });
    return ops;
};

module.exports.detect = (ctx) => {
    const pagesOk = PAGES.every((name) => {
        const target = 'data/Html/Admin/' + name;
        return ctx.exists(target) && ctx.read(target) === payloadText(name);
    });
    return pagesOk && ctx.exists(DIR) && ctx.read(DIR).includes('Admin/teleport-bosses');
};