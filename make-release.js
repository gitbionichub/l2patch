#!/usr/bin/env node
'use strict';

// Packs l2patch for distribution.
//
// The archive has to be installable by double-clicking install.bat, so it
// carries the runtime (l2patch.js plus mods/) and the documents a new user
// needs, and nothing else. The rule is a whitelist, not a blacklist: the files
// l2patch creates at runtime (config.json, state.json, backups/, logs/) and the
// maintainer-side folders (tools/, docs/, upload.example.ps1, .git) stay out
// because they are not listed, and NEVER catches them again if a copy shows up
// inside mods/.
//
//   node make-release.js
//   node make-release.js --version 2027-01-01 --no-zip
//   node make-release.js --out D:\pub --force
//
// Output: dist/l2patch-<commit-date>-<short-sha>/ and the same name .zip.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = __dirname;

// --- what goes in ------------------------------------------------------------
const FILES = ['l2patch.js', 'install.bat', 'INSTALL.txt', 'README.md', 'LICENSE'];
const DIRS = ['mods'];
const CRLF = new Set(['install.bat', 'INSTALL.txt']);
const NEVER = /^(config\.json|config\..*\.json|state\.json|backups|logs|tools|docs|node_modules|dist|\.git|upload\.ps1|upload\.example\.ps1|.*\.bak|.*\.log)$/i;
const NPC_HTML_LIMIT = 8192; // C4 refuses a longer NpcHtmlMessage

const USAGE = [
    'usage: node make-release.js [options]',
    '',
    '  --out <dir>       where to write, default: dist/ next to this script',
    '  --name <folder>   folder name inside --out, default: l2patch-<date>-<sha>',
    '  --version <text>  replaces the <date>-<sha> part of the default name',
    '  --no-zip          leave the folder, skip the archive',
    '  --force           replace an existing target',
    '  --dry-run         run every check, print the file list, write nothing',
    '  --help'
].join('\n');

const die = (msg) => { console.error('error: ' + msg); process.exit(1); };
const sortKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

// --- options -----------------------------------------------------------------
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }
const flag = (f) => argv.includes(f);
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--out', '--name', '--version'].includes(a)) {
        if (!argv[i + 1]) die(a + ' needs a value\n' + USAGE);
        i += 1;
        continue;
    }
    if (['--no-zip', '--force', '--dry-run'].includes(a)) continue;
    die('unknown option ' + a + '\n' + USAGE);
}

// --- version -----------------------------------------------------------------
const git = (args) => {
    try {
        return execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        return '';
    }
};
const shortSha = git(['rev-parse', '--short', 'HEAD']);
const commitDate = git(['log', '-1', '--format=%cs']) || new Date().toISOString().slice(0, 10);
const commitIso = git(['log', '-1', '--format=%cI']) || commitDate + 'T00:00:00Z';
const commitMs = Date.parse(commitIso);
const stamp = Number.isFinite(commitMs) ? commitMs / 1000 : 0;
const modified = Boolean(shortSha && git(['status', '--porcelain']));

const version = val('--version') || (shortSha ? commitDate + '-' + shortSha : commitDate);
const name = val('--name') || 'l2patch-' + version;
const OUT = path.resolve(ROOT, val('--out') || 'dist');
const target = path.join(OUT, name);
const zipPath = target + '.zip';

// --- checks ------------------------------------------------------------------
function jsCheck(file) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'ignore' });
    } catch {
        die('node --check failed: ' + rel(file));
    }
}

const PAYLOAD_DYNAMIC = /path\.join\(__dirname,\s*'files',\s*[^'"]/;

function payloadRefs(src) {
    const found = new Set();
    const scan = (re) => { for (const m of src.matchAll(re)) found.add(m[1]); };
    scan(/payload:\s*'([^']+)'/g);
    scan(/payload:\s*"([^"]+)"/g);
    scan(/path\.join\(__dirname,\s*'files',\s*'([^']+)'\)/g);
    return found;
}

function validate() {
    if (Number(process.versions.node.split('.')[0]) < 16) {
        die('node ' + process.versions.node + ': version 16 or newer is required');
    }
    for (const f of FILES) {
        if (!fs.existsSync(path.join(ROOT, f))) die('missing ' + f + ' next to this script');
    }
    const bat = fs.readFileSync(path.join(ROOT, 'install.bat'));
    if (bat[0] === 0xEF && bat[1] === 0xBB && bat[2] === 0xBF) {
        die('install.bat starts with a UTF-8 BOM, cmd.exe will fail on line 1');
    }

    const modsDir = path.join(ROOT, 'mods');
    if (!fs.existsSync(modsDir)) die('missing mods/ next to this script');
    const modDirs = fs.readdirSync(modsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort(sortKey);
    if (!modDirs.length) die('mods/ contains no modules');

    jsCheck(path.join(ROOT, 'l2patch.js'));

    const ids = new Map();
    const orders = new Map();
    for (const dirName of modDirs) {
        const dir = path.join(modsDir, dirName);
        const metaFile = path.join(dir, 'mod.json');
        let meta;
        try {
            meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        } catch (err) {
            die('mods/' + dirName + '/mod.json: ' + err.message);
        }
        if (!meta.id || typeof meta.id !== 'string') die('mods/' + dirName + '/mod.json: no id');
        if (!Number.isFinite(meta.order)) die('mods/' + dirName + '/mod.json: no order');
        if (ids.has(meta.id)) die('duplicate module id "' + meta.id + '": ' + ids.get(meta.id) + ' and ' + dirName);
        if (orders.has(meta.order)) die('duplicate order ' + meta.order + ': ' + orders.get(meta.order) + ' and ' + dirName);
        ids.set(meta.id, dirName);
        orders.set(meta.order, dirName);

        const edits = path.join(dir, 'edits.js');
        if (!fs.existsSync(edits)) die('mods/' + dirName + ': no edits.js');
        jsCheck(edits);
        const src = fs.readFileSync(edits, 'utf8');
        for (const ref of payloadRefs(src)) {
            if (!fs.existsSync(path.join(dir, 'files', ref))) {
                die('mods/' + dirName + ': payload ' + ref + ' is missing from files/');
            }
        }
        const filesDir = path.join(dir, 'files');
        const hasFiles = fs.existsSync(filesDir);
        if (PAYLOAD_DYNAMIC.test(src) && (!hasFiles || !fs.readdirSync(filesDir).length)) {
            die('mods/' + dirName + ': edits.js builds payload names at runtime, files/ must not be empty');
        }
        if (!hasFiles) continue;
        for (const f of fs.readdirSync(filesDir).sort(sortKey)) {
            const abs = path.join(filesDir, f);
            if (f.endsWith('.js')) jsCheck(abs);
            if (f.endsWith('.html')) {
                const size = fs.readFileSync(abs, 'utf8').length;
                if (size > NPC_HTML_LIMIT) {
                    die('mods/' + dirName + '/files/' + f + ': ' + size + ' chars, NpcHtml limit is ' + NPC_HTML_LIMIT);
                }
            }
        }
    }
    console.log('checks ok: ' + ids.size + ' modules, ' + modDirs.length + ' folders');
}

// --- plan and copy -----------------------------------------------------------
function walk(dir, base, acc, skip) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => sortKey(a.name, b.name))) {
        if (NEVER.test(e.name)) continue;
        const abs = path.join(dir, e.name);
        if (skip && path.resolve(abs).startsWith(skip + path.sep)) continue;
        const r = base ? base + '/' + e.name : e.name;
        if (e.isDirectory()) walk(abs, r, acc, skip);
        else if (e.isFile()) acc.push(r);
    }
    return acc;
}

function plan() {
    const list = FILES.slice();
    for (const d of DIRS) walk(path.join(ROOT, d), d, list, OUT);
    return list.sort(sortKey);
}

function copyOne(r) {
    const src = path.join(ROOT, r);
    const dst = path.join(target, r);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (CRLF.has(r)) {
        const text = fs.readFileSync(src, 'utf8')
            .replace(/^\uFEFF/, '')
            .replace(/\r\n/g, '\n')
            .replace(/\r/g, '\n')
            .replace(/\n/g, '\r\n');
        fs.writeFileSync(dst, text, 'utf8');
    } else {
        fs.copyFileSync(src, dst);
    }
    fs.utimesSync(dst, stamp, stamp);
    return fs.statSync(dst).size;
}

// --- run ---------------------------------------------------------------------
validate();
const files = plan();
if (!files.includes('l2patch.js')) die('plan is wrong: l2patch.js is not in it');
if (!files.some((f) => /^mods\/[^/]+\/mod\.json$/.test(f))) die('plan is wrong: no module is in it');
for (const r of files) {
    if (NEVER.test(r.split('/').pop())) die('plan is wrong: ' + r + ' must never be shipped');
}

if (flag('--dry-run')) {
    console.log('dry run: ' + files.length + ' files would go to ' + path.join(OUT, name));
    let total = 0;
    for (const r of files) {
        const size = fs.statSync(path.join(ROOT, r)).size;
        total += size;
        console.log('  ' + String(size).padStart(9) + '  ' + r);
    }
    console.log('  ' + String(total).padStart(9) + '  total');
    process.exit(0);
}

if (fs.existsSync(target) || fs.existsSync(zipPath)) {
    if (!flag('--force')) die('target exists, pass --force to replace: ' + target);
    fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(zipPath, { force: true });
}
fs.mkdirSync(target, { recursive: true });

const rows = [];
let bytes = 0;
for (const r of files) {
    const size = copyOne(r);
    bytes += size;
    rows.push([size, r]);
}

const dirs = [];
(function collect(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        dirs.push(path.join(d, e.name));
        collect(path.join(d, e.name));
    }
})(target);
for (const d of dirs.sort((a, b) => b.length - a.length)) fs.utimesSync(d, stamp, stamp);
fs.utimesSync(target, stamp, stamp);

// Post-copy assertion: the exclusion list wins over anything the copy did.
for (const r of walk(target, '', [], null)) {
    if (NEVER.test(r.split('/').pop())) die('refusing to publish: ' + r);
}

console.log('');
console.log(name + '  ' + rows.length + ' files, ' + bytes + ' bytes' + (modified ? '  (working tree has uncommitted changes)' : ''));
console.log('  ' + target);
for (const [size, r] of rows) console.log('  ' + String(size).padStart(9) + '  ' + r);

if (!flag('--no-zip')) {
    try {
        if (process.platform === 'win32') {
            const q = (s) => "'" + s.replace(/'/g, "''") + "'";
            execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                'Compress-Archive -LiteralPath ' + q(target) + ' -DestinationPath ' + q(zipPath) + ' -Force'],
                { stdio: 'ignore' });
        } else {
            execFileSync('zip', ['-qr', path.basename(zipPath), name], { cwd: OUT, stdio: 'ignore' });
        }
        const size = fs.statSync(zipPath).size;
        const hash = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
        console.log('');
        console.log('  ' + zipPath);
        console.log('  ' + size + ' bytes, sha256 ' + hash);
    } catch (err) {
        console.warn('warning: no zip tool available, folder left unpacked: ' + String(err.message).split('\n')[0]);
        console.warn('         powershell Compress-Archive -LiteralPath "' + target + '" -DestinationPath "' + zipPath + '"');
    }
}

console.log('');
console.log('next: extract the archive into an empty folder, run install.bat, and check that the archive has no config.json, state.json, backups or logs.');