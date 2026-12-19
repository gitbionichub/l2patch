#!/usr/bin/env node
'use strict';

// Read-only report: the class plan of every bot in a level range.
//
// bot_life_state has no classId column in this build: the class sits inside
// statsJson, and bots mirrored into characters also carry characters.classId.
// Both are probed, and whichever answers is used, so the report follows the
// schema instead of assuming one.
//
// The 20/40/76 picks are deterministic from (classId, characterId) and come
// from the server's own modules, so this cannot disagree with the game.
//
//   node tools/bot-plans.js --schema
//   node tools/bot-plans.js --min 8 --max 12
//   node tools/bot-plans.js --min 20 --max 60 --csv > plans.csv

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const opt = (name, fallback) => {
    const i = args.indexOf(name);
    const value = i >= 0 ? args[i + 1] : undefined;
    return value !== undefined && !String(value).startsWith('--') ? value : fallback;
};

const MIN = Number(opt('--min', 1));
const MAX = Number(opt('--max', 80));
const CSV = has('--csv');
const SCHEMA_ONLY = has('--schema');

// ---------- server root ----------
function looksLikeServer(dir) {
    return Boolean(dir)
        && fs.existsSync(path.join(dir, 'config', 'default.ini'))
        && fs.existsSync(path.join(dir, 'src', 'GameServer'));
}

function resolveRoot() {
    const explicit = opt('--root') || opt('--server');
    if (explicit) {
        const dir = path.resolve(explicit);
        if (!looksLikeServer(dir)) throw new Error('not an L2Solo server: ' + dir);
        return { root: dir, how: '--root / --server' };
    }
    const configFile = path.join(__dirname, '..', 'config.json');
    if (fs.existsSync(configFile)) {
        try {
            const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
            if (config.serverPath && looksLikeServer(config.serverPath)) {
                return { root: config.serverPath, how: configFile + ' -> serverPath' };
            }
        } catch (err) { /* fall through */ }
    }
    const parent = path.resolve(__dirname, '..');
    if (looksLikeServer(parent)) return { root: parent, how: 'parent directory' };
    throw new Error('cannot locate the server; pass --root <server folder>');
}

let ROOT;
try {
    const resolved = resolveRoot();
    ROOT = resolved.root;
    console.log('root    : ' + ROOT);
    console.log('resolved: ' + resolved.how);
} catch (err) {
    console.error('FAILED: ' + err.message);
    process.exit(1);
}

// ---------- class modules ----------
const cache = new Map();
global.invoke = (id) => {
    if (!cache.has(id)) cache.set(id, require(path.join(ROOT, 'src', id)));
    return cache.get(id);
};
global.utils = { info() {}, infoWarn() {}, infoError() {}, infoLog() {}, warn() {}, error() {} };

let ClassProgression = null;
let BotClassProgression = null;
if (!SCHEMA_ONLY) {
    try {
        ClassProgression = invoke('GameServer/ClassProgression');
        BotClassProgression = invoke('GameServer/Bot/BotClassProgression');
    } catch (err) {
        console.error('FAILED: cannot load the class modules: ' + err.message);
        process.exit(1);
    }
}

// ---------- database ----------
const DBFILE = path.resolve(ROOT, opt('--db', 'tmp/nodel2.sqlite'));
if (!fs.existsSync(DBFILE)) {
    console.error('FAILED: database not found: ' + DBFILE);
    process.exit(1);
}
console.log('database: ' + DBFILE);

let Database = null;
try { Database = require(path.join(ROOT, 'node_modules', 'better-sqlite3')); } catch (err) { Database = null; }
if (!Database) { try { Database = require('better-sqlite3'); } catch (err) { Database = null; } }
if (!Database) {
    console.error('FAILED: better-sqlite3 not found (checked ' + path.join(ROOT, 'node_modules') + ')');
    process.exit(1);
}
const db = new Database(DBFILE, { readonly: true, fileMustExist: true });

const columnsOf = (table) => {
    try { return db.prepare('PRAGMA table_info(' + table + ')').all().map((r) => r.name); }
    catch (err) { return []; }
};

// ---------- where the class lives ----------
const botCols = columnsOf('bot_life_state');
const charCols = columnsOf('characters');

if (!botCols.includes('characterId') || !botCols.includes('level')) {
    console.error('FAILED: bot_life_state is missing characterId/level (' + botCols.join(', ') + ')');
    process.exit(1);
}

const charKey = charCols.includes('id') ? 'id' : (charCols.includes('characterId') ? 'characterId' : null);
const joinClause = (charCols.includes('classId') && charKey)
    ? ' LEFT JOIN characters c ON c.' + charKey + ' = b.characterId'
    : '';

const SOURCES = [];
if (botCols.includes('statsJson')) {
    SOURCES.push({
        label: 'statsJson.classId',
        sql: "CASE WHEN json_valid(b.statsJson) THEN json_extract(b.statsJson, '$.classId') END"
    });
}
if (charCols.includes('classId') && charKey) {
    SOURCES.push({ label: 'characters.classId', sql: 'c.classId' });
}

function probe(expr) {
    try {
        return db.prepare('SELECT COUNT(*) AS n FROM bot_life_state b' + joinClause
            + ' WHERE ' + expr + ' IS NOT NULL').get().n;
    } catch (err) {
        return -1;
    }
}

const probed = SOURCES.map((source) => ({ ...source, rows: probe(source.sql) }));
const usable = probed.filter((source) => source.rows > 0);

if (SCHEMA_ONLY) {
    console.log('table   : bot_life_state');
    console.log('columns : ' + botCols.join(', '));
    console.log('characters columns: ' + (charCols.length ? charCols.join(', ') : '(table absent)'));
    console.log('class sources:');
    if (!probed.length) console.log('  none found — send this output to fix the script');
    for (const source of probed) {
        console.log('  ' + source.label + ': ' + (source.rows < 0 ? 'error' : source.rows + ' rows with a class'));
    }
    process.exit(usable.length ? 0 : 1);
}

if (!usable.length) {
    console.error('FAILED: no column carries classId. Sources tried: '
        + (probed.map((s) => s.label).join(', ') || 'none'));
    process.exit(1);
}

const classExpr = usable.map((source) => source.sql).join(', ');
console.log('class   : ' + usable.map((s) => s.label + ' (' + s.rows + ')').join(', '));

// ---------- rows ----------
const rows = db.prepare(
    'SELECT b.characterId AS id, b.characterName AS name, b.level AS level, '
    + 'COALESCE(' + classExpr + ', 0) AS classId '
    + 'FROM bot_life_state b' + joinClause
    + ' WHERE b.level BETWEEN ? AND ? ORDER BY b.level, b.characterName'
).all(MIN, MAX);

// ---------- labels ----------
// Labels only: class ids are the authoritative value, names are cosmetic.
const C4_NAMES = {
    0: 'Human Fighter', 1: 'Warrior', 2: 'Gladiator', 3: 'Warlord', 4: 'Human Knight',
    5: 'Paladin', 6: 'Dark Avenger', 7: 'Rogue', 8: 'Treasure Hunter', 9: 'Hawkeye',
    10: 'Human Mystic', 11: 'Wizard', 12: 'Sorcerer', 13: 'Necromancer', 14: 'Warlock',
    15: 'Cleric', 16: 'Bishop', 17: 'Prophet', 18: 'Elven Fighter', 19: 'Elven Knight',
    20: 'Temple Knight', 21: 'Swordsinger', 22: 'Elven Scout', 23: 'Plains Walker',
    24: 'Silver Ranger', 25: 'Elven Mystic', 26: 'Elven Wizard', 27: 'Spellsinger',
    28: 'Elemental Summoner', 29: 'Elven Oracle', 30: 'Elven Elder', 31: 'Dark Fighter',
    32: 'Palus Knight', 33: 'Shillien Knight', 34: 'Bladedancer', 35: 'Assassin',
    36: 'Abyss Walker', 37: 'Phantom Ranger', 38: 'Dark Mystic', 39: 'Dark Wizard',
    40: 'Spellhowler', 41: 'Phantom Summoner', 42: 'Dark Oracle', 43: 'Shillien Elder',
    44: 'Orc Fighter', 45: 'Orc Raider', 46: 'Destroyer', 47: 'Monk', 48: 'Tyrant',
    49: 'Orc Mystic', 50: 'Orc Shaman', 51: 'Overlord', 52: 'Warcryer',
    53: 'Dwarven Fighter', 54: 'Scavenger', 55: 'Bounty Hunter', 56: 'Artisan', 57: 'Warsmith'
};
for (const [key, entry] of Object.entries(ClassProgression.thirdClasses || {})) {
    if (entry && entry.name) C4_NAMES[Number(key)] = String(entry.name);
}
const nameOf = (id) => C4_NAMES[Number(id)] || ('#' + id);

// ---------- plan ----------
function plan(row) {
    const classId = Number(row.classId);
    const level = Number(row.level);
    const seed = Number(row.id);
    if (!Number.isFinite(classId) || classId <= 0) return null;

    let at20 = null;
    let firstClassId = classId;
    if (level < 20 && ClassProgression.firstProfMap[classId]) {
        const picked = Number(BotClassProgression.nextClass(classId, 20, seed));
        if (Number.isFinite(picked) && picked > 0) {
            firstClassId = picked;
            at20 = nameOf(picked);
        }
    }

    const secondId = ClassProgression.secondProfMap[firstClassId]
        ? Number(BotClassProgression.futureClass(firstClassId, seed))
        : NaN;
    const afterSecond = Number.isFinite(secondId) && secondId > 0 ? secondId : firstClassId;

    const thirdEntry = Object.entries(ClassProgression.thirdClasses || {})
        .find(([, entry]) => Number(entry.parentClassId) === afterSecond);
    const thirdId = thirdEntry ? Number(thirdEntry[0]) : NaN;

    return {
        now: nameOf(classId),
        at20,
        at40: Number.isFinite(secondId) && secondId > 0 ? nameOf(secondId) : null,
        at76: Number.isFinite(thirdId) && thirdId > 0 ? nameOf(thirdId) : null
    };
}

const out = [];
for (const row of rows) {
    const p = plan(row);
    if (!p) continue;
    out.push({
        level: row.level,
        id: row.id,
        name: row.name || '?',
        now: p.now,
        at20: row.level < 20 ? p.at20 : null,
        at40: row.level < 40 ? p.at40 : null,
        at76: row.level < 76 ? p.at76 : null
    });
}

// ---------- output ----------
if (CSV) {
    console.log('level,id,name,now,at20,at40,at76');
    for (const row of out) {
        console.log([row.level, row.id, JSON.stringify(row.name), JSON.stringify(row.now),
            JSON.stringify(row.at20 || ''), JSON.stringify(row.at40 || ''), JSON.stringify(row.at76 || '')].join(','));
    }
    process.exit(0);
}

const pad = (value, width) => String(value).padEnd(width).slice(0, width);
const padL = (value, width) => String(value).padStart(width).slice(-width);

console.log('');
console.log('bots ' + MIN + '-' + MAX + ': ' + out.length);
console.log('');
console.log(padL('Lv', 3) + '  ' + pad('Name', 20) + pad('Now', 18)
    + pad('At 20', 20) + pad('At 40', 20) + 'At 76');
console.log(padL('--', 3) + '  ' + pad('----', 20) + pad('---', 18)
    + pad('-----', 20) + pad('-----', 20) + '-----');
for (const row of out) {
    console.log(padL(row.level, 3) + '  ' + pad(row.name, 20) + pad(row.now, 18)
        + pad(row.at20 || '-', 20) + pad(row.at40 || '-', 20) + (row.at76 || '-'));
}

const milestone = new Map();
for (const row of out) {
    const next = row.at20 || row.at40 || row.at76;
    if (!next) continue;
    milestone.set(next, (milestone.get(next) || 0) + 1);
}
console.log('');
console.log('Next milestone distribution:');
for (const [label, count] of [...milestone].sort((a, b) => b[1] - a[1])) {
    console.log('  ' + padL(count, 5) + '  ' + label);
}