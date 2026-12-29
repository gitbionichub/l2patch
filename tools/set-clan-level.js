#!/usr/bin/env node
'use strict';

// tools/set-clan-level.js — set a clan's level directly in the database.
//
// Bypasses the standard path (alliance quest with stage "completed" +
// 1,400,000 SP + item 3874) and writes the level column directly. This is a
// one-time setup operation, NOT part of the l2patch apply cycle (which is
// file-based and re-applied after every server update).
//
// Usage:
//   node tools/set-clan-level.js <clanNameOrId> <level> [--dry-run] [--root <serverRoot>]
//
//   <clanNameOrId>  Clan name (case-insensitive) or numeric clan id
//   <level>         Target level (non-negative integer)
//   --dry-run       Print what would change without writing anything
//   --root <dir>    Server folder (otherwise resolved from config.json or the parent dir)
//
// Safety:
//   - The server should be stopped (or at least the DB not locked) before a
//     real write.
//   - Always back up the DB first:
//       Copy-Item tmp\nodel2.sqlite tmp\nodel2.backup.sqlite
//
// Examples:
//   node tools/set-clan-level.js 1Clan1 5 --dry-run
//   node tools/set-clan-level.js 6000042 4
//   node tools/set-clan-level.js 1Clan1 5 --root G:\Games\La2SoloServer

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const opt = (name, fallback) => {
    const i = args.indexOf(name);
    const value = i >= 0 ? args[i + 1] : undefined;
    return value !== undefined && !String(value).startsWith('--') ? value : fallback;
};

const DRY_RUN = has('--dry-run');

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
const db = new Database(DBFILE, { readonly: DRY_RUN, fileMustExist: true });

function fail(msg) { console.error('error: ' + msg); db.close(); process.exit(1); }

function main() {
    const positional = args.filter((a) => !a.startsWith('--'));
    const clanRef = positional[0];
    const levelArg = positional[1];

    if (!clanRef || levelArg === undefined) {
        fail('usage: node tools/set-clan-level.js <clanNameOrId> <level> [--dry-run] [--root <serverRoot>]');
    }

    const level = Number(levelArg);
    if (!Number.isInteger(level) || level < 0) {
        fail('level must be a non-negative integer, got: ' + levelArg);
    }

    // Resolve the clan by id or by name (case-insensitive).
    let clan;
    if (/^\d+$/.test(clanRef)) {
        clan = db.prepare('SELECT id, name, level, leaderId FROM clans WHERE id = ?').get(Number(clanRef));
    } else {
        const matches = db.prepare('SELECT id, name, level, leaderId FROM clans WHERE LOWER(name) = LOWER(?)').all(clanRef);
        if (matches.length === 0) fail('clan not found: ' + clanRef);
        if (matches.length > 1) fail('ambiguous clan name "' + clanRef + '": ' + matches.map(m => m.name + '(' + m.id + ')').join(', '));
        clan = matches[0];
    }
    if (!clan) fail('clan not found: ' + clanRef);

    console.log('clan   : ' + clan.name + ' (id=' + clan.id + ')');
    console.log('level  : ' + clan.level + ' -> ' + level);

    if (clan.level === level) {
        console.log('no change needed; level is already ' + level);
        db.close();
        return;
    }

    if (DRY_RUN) {
        console.log('[dry-run] would run: UPDATE clans SET level = ' + level + ' WHERE id = ' + clan.id);
        db.close();
        return;
    }

    let result;
    try {
        result = db.prepare('UPDATE clans SET level = ? WHERE id = ?').run(level, clan.id);
    } catch (error) {
        fail('update failed (is the server running / DB locked?): ' + error.message);
    }
    const changed = Number(result.changes || 0);
    const after = db.prepare('SELECT level FROM clans WHERE id = ?').get(clan.id);
    console.log('updated ' + changed + ' row; level is now ' + after.level);
    db.close();
}

main();