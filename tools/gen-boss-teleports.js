#!/usr/bin/env node
'use strict';

// Builds the raid boss teleport pages from a server's own data.
//
// C4 refuses any NpcHtmlMessage longer than 8192 characters and replaces the
// whole page with "Page is too large" (src/GameServer/Network/Response/NpcHtml.js),
// so the list is split into one page per ten-level band plus a small menu page.
//
//   node tools/gen-boss-teleports.js G:\Games\La2SoloServer
//   node tools/gen-boss-teleports.js G:\Games\La2SoloServer --min-level 60
//
// Join key is spawn.selfId === npc.selfId (numbers); the outer area selfId is a
// string and must not be used.

const fs = require('fs');
const path = require('path');

const LIMIT = 8192;
const args = process.argv.slice(2);
const flagNumber = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? Number(args[i + 1]) : fallback;
};
const MIN_LEVEL = flagNumber('--min-level', 50);
const ROOT = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a));
if (!ROOT) {
    console.error('usage: node gen-boss-teleports.js <serverRoot> [--min-level 50]');
    process.exit(1);
}

const OUTDIR = path.join(__dirname, '..', 'mods', '60-boss-teleports', 'files');

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const NPC_FILES = [
    'data/Npcs/c4_raid_bosses.json',
    'data/Npcs/c4_low_level_raid_bosses.json',
    'data/Npcs/npcs.json'
];
const bosses = new Map();
for (const rel of NPC_FILES) {
    const arr = readJson(path.join(ROOT, rel));
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
        const t = entry && entry.template;
        if (!t) continue;
        const id = Number(entry.selfId ?? entry.id);
        const level = Number(t.level);
        if (!Number.isFinite(id) || !Number.isFinite(level)) continue;
        if (t.raidBoss !== true && String(t.kind || '').toLowerCase() !== 'boss') continue;
        if (!bosses.has(id)) bosses.set(id, { id, name: String(t.name || ('npc ' + id)), level });
    }
}

const coords = new Map();
const take = (id, first) => {
    if (!first || coords.has(id)) return;
    const locX = Number(first.locX);
    const locY = Number(first.locY);
    const locZ = Number(first.locZ);
    if ([locX, locY, locZ].every(Number.isFinite)) coords.set(id, { locX, locY, locZ });
};

const spawnDir = path.join(ROOT, 'data', 'Npcs', 'Spawns');
if (fs.existsSync(spawnDir)) {
    for (const name of fs.readdirSync(spawnDir).filter((n) => n.endsWith('.json'))) {
        const data = readJson(path.join(spawnDir, name));
        const areas = Array.isArray(data) ? data : (Array.isArray(data?.areas) ? data.areas : []);
        for (const area of areas) {
            if (!area || !Array.isArray(area.spawns)) continue;
            for (const spawn of area.spawns) {
                const id = Number(spawn.selfId);
                if (Number.isFinite(id)) take(id, Array.isArray(spawn.coords) ? spawn.coords[0] : null);
            }
        }
    }
}

const grand = readJson(path.join(ROOT, 'data', 'RaidBoss', 'c4_grand_bosses.json'));
if (grand && grand.locations) {
    for (const [key, value] of Object.entries(grand.locations)) {
        take(Number(key), Array.isArray(value) ? value[0] : null);
    }
}

const rows = [...bosses.values()]
    .filter((b) => b.level >= MIN_LEVEL && coords.has(b.id))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));

const bands = new Map();
for (const boss of rows) {
    const band = Math.floor(boss.level / 10) * 10;
    if (!bands.has(band)) bands.set(band, []);
    bands.get(band).push(boss);
}
const bandLabel = (band) => (band >= 80 ? 'Level 80+' : 'Level ' + band + '-' + (band + 9));

fs.mkdirSync(OUTDIR, { recursive: true });
const written = [];

function write(name, lines) {
    const html = lines.join('\n') + '\n';
    if (html.length > LIMIT) throw new Error(name + ' is ' + html.length + ' chars, limit ' + LIMIT);
    fs.writeFileSync(path.join(OUTDIR, name), html, 'utf8');
    written.push({ name, chars: html.length });
}

const menu = [
    '<html><body>',
    '<center><font color="LEVEL">Raid Boss Teleports</font></center>',
    '<br>',
    'Pick a level band. Every entry teleports straight to the spawn point.',
    '<br><br>'
];
for (const band of [...bands.keys()].sort((a, b) => a - b)) {
    menu.push('<a action="bypass -h html Admin/teleport-bosses-' + band + '">'
        + bandLabel(band) + ' (' + bands.get(band).length + ')</a><br>');
}
menu.push('<br><center><a action="bypass -h html Admin/teleport">Back to Teleports</a></center>');
menu.push('</body></html>');
write('teleport-bosses.html', menu);

for (const band of [...bands.keys()].sort((a, b) => a - b)) {
    const lines = [
        '<html><body>',
        '<center><font color="LEVEL">Raid Bosses, ' + bandLabel(band).toLowerCase() + '</font></center>',
        '<br>'
    ];
    for (const boss of bands.get(band)) {
        const c = coords.get(boss.id);
        lines.push('<a action="bypass admin-teleport ' + c.locX + ' ' + c.locY + ' ' + c.locZ + '">'
            + boss.level + ' ' + esc(boss.name) + '</a><br>');
    }
    lines.push('<br><center><a action="bypass -h html Admin/teleport-bosses">Back</a></center>');
    lines.push('</body></html>');
    write('teleport-bosses-' + band + '.html', lines);
}

for (const w of written) console.log(w.chars + ' chars  ' + w.name);
console.log('bosses level >= ' + MIN_LEVEL + ': ' + rows.length + ' in ' + bands.size + ' band(s)');