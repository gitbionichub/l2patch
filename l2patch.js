#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { execFileSync } = require('child_process');

const TOOL = __dirname;
const CONFIG_FILE = path.join(TOOL, 'config.json');
const STATE_FILE = path.join(TOOL, 'state.json');
const MODS_DIR = path.join(TOOL, 'mods');
const BACKUPS = path.join(TOOL, 'backups');
const LOGS = path.join(TOOL, 'logs');

const ARGS = process.argv.slice(3);
const hasFlag = (f) => ARGS.includes(f);
const optVal = (f) => { const i = ARGS.indexOf(f); return i >= 0 ? ARGS[i + 1] : null; };
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const nowIso = () => new Date().toISOString();
const runStamp = () => nowIso().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);

function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}
function fail(msg) { console.error('error: ' + msg); process.exit(1); }
function loadState() { return readJson(STATE_FILE, { version: 1, modules: {} }); }
function saveState(s) { writeJson(STATE_FILE, s); }

function requireConfig() {
    const cfg = readJson(CONFIG_FILE, null);
    if (!cfg || !cfg.serverPath) fail('not configured; run: node l2patch.js init');
    if (!fs.existsSync(cfg.serverPath)) fail('server path missing: ' + cfg.serverPath);
    return cfg;
}

function loadMods() {
    if (!fs.existsSync(MODS_DIR)) return [];
    return fs.readdirSync(MODS_DIR)
        .filter((d) => fs.statSync(path.join(MODS_DIR, d)).isDirectory())
        .map((d) => {
            const dir = path.join(MODS_DIR, d);
            const meta = readJson(path.join(dir, 'mod.json'), null);
            return meta ? { dir, meta, id: meta.id || d.replace(/^\d+-/, '') } : null;
        })
        .filter(Boolean)
        .sort((a, b) => (a.meta.order ?? 0) - (b.meta.order ?? 0) || a.dir.localeCompare(b.dir));
}

function baseFor(meta, cfg) {
    const base = meta.target === 'client' ? cfg.clientPath : cfg.serverPath;
    if (!base) throw new Error('no ' + meta.target + ' path configured');
    return base;
}

function relOf(absPath, cfg) {
    for (const base of [cfg.serverPath, cfg.clientPath]) {
        if (base && absPath.startsWith(base)) return path.relative(base, absPath).replace(/\\/g, '/');
    }
    return path.basename(absPath);
}

function makeCtx(mod, cfg, sink) {
    const base = baseFor(mod.meta, cfg);
    const root = (rel) => path.join(base, rel);
    return {
        meta: mod.meta,
        serverPath: cfg.serverPath,
        clientPath: cfg.clientPath,
        root,
        exists: (rel) => fs.existsSync(root(rel)),
        read: (rel) => {
            const f = root(rel);
            if (!fs.existsSync(f)) throw new Error('file not found: ' + rel);
            return fs.readFileSync(f, 'utf8');
        },
        listDir: (rel) => (fs.existsSync(root(rel)) ? fs.readdirSync(root(rel)) : []),
        log: (m) => sink.push('    ' + m),
        warn: (m) => sink.push('    WARN ' + m)
    };
}

function loadEdits(mod, ctx) {
    const file = path.join(mod.dir, 'edits.js');
    delete require.cache[require.resolve(file)];
    const fn = require(file);
    if (typeof fn !== 'function') throw new Error('edits.js must export a function');
    return fn(ctx) || [];
}
function loadDetect(mod) {
    const file = path.join(mod.dir, 'edits.js');
    const fn = require(file);
    return typeof fn.detect === 'function' ? fn.detect : null;
}

// ---------- JSON helpers ----------

function asItems(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
        for (const v of Object.values(parsed)) if (Array.isArray(v)) return v;
    }
    return [];
}

function diffPaths(a, b, base = '') {
    const out = [];
    const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) out.push(base + '.length');
        for (let i = 0; i < Math.min(a.length, b.length); i += 1) out.push(...diffPaths(a[i], b[i], base + '[' + i + ']'));
        return out;
    }
    if (obj(a) && obj(b)) {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
            if (!(k in a) || !(k in b)) out.push(base + '.' + k);
            else out.push(...diffPaths(a[k], b[k], base + '.' + k));
        }
        return out;
    }
    if (a !== b) out.push(base);
    return out;
}

// Surgical text edit: locate the item by id, then flip the flag inside a
// bounded window. Parsed before/after must differ in exactly one leaf.
function flipJsonFlag(text, op) {
    const re = new RegExp('"' + op.idField + '"\\s*:\\s*' + op.id + '\\b');
    const m = re.exec(text);
    if (!m) return null;
    const from = op.from === false ? 'false' : JSON.stringify(op.from);
    const to = op.to === false ? 'false' : JSON.stringify(op.to);
    const window = text.slice(m.index, m.index + 4000);
    const leaf = new RegExp('"stackable"\\s*:\\s*' + from);
    const hit = leaf.exec(window);
    if (!hit) return null;
    const at = m.index + hit.index;
    return text.slice(0, at) + '"stackable": ' + to + text.slice(at + hit[0].length);
}

// ---------- operations ----------

function markersFor(op) {
    const id = op.blockId;
    return op.commentStyle === 'html'
        ? { open: '<!-- l2patch:' + id + ' -->', close: '<!-- /l2patch:' + id + ' -->' }
        : { open: '/* l2patch:' + id + ' */', close: '/* /l2patch:' + id + ' */' };
}

function insertBlock(text, op) {
    if (text.includes('l2patch:' + op.blockId)) return { text, skipped: 'already present' };
    const at = text.indexOf(op.anchor);
    if (at < 0) throw new Error('anchor not found: ' + op.anchor);
    if (text.indexOf(op.anchor, at + 1) >= 0) throw new Error('anchor not unique: ' + op.anchor);
    const mk = markersFor(op);
    const block = mk.open + '\n' + op.text + '\n' + mk.close + '\n';
    let pos;
    if (op.position === 'after') pos = at + op.anchor.length;
    else if (op.position === 'afterLine') { pos = text.indexOf('\n', at); pos = pos < 0 ? text.length : pos + 1; }
    else { pos = text.lastIndexOf('\n', at); pos = pos < 0 ? 0 : pos + 1; }
    return { text: text.slice(0, pos) + block + text.slice(pos) };
}

function removeBlock(text, op) {
    const mk = markersFor(op);
    const a = text.indexOf(mk.open);
    const b = text.indexOf(mk.close);
    if (a < 0 || b < 0) return null;
    let end = b + mk.close.length;
    if (text[end] === '\r') end += 1;
    if (text[end] === '\n') end += 1;
    return text.slice(0, a) + text.slice(end);
}

function countOf(text, needle) {
    let n = 0, i = 0;
    for (;;) { const at = text.indexOf(needle, i); if (at < 0) return n; n += 1; i = at + needle.length; }
}

function applyOp(op, mod, ctx, runId, dry, cfg) {
    const abs = ctx.root(op.file);
    const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    let after = before;
    let skipped = null;

    switch (op.kind) {
    case 'json-flag': {
        if (before === null) throw new Error('file not found: ' + op.file);
        const next = flipJsonFlag(before, op);
        if (next === null) { skipped = 'flag already set or item missing'; break; }
        const diffs = diffPaths(JSON.parse(before), JSON.parse(next));
        if (diffs.length !== 1 || !/stackable$/.test(diffs[0])) {
            throw new Error('verification failed, unexpected diff: ' + diffs.join(', '));
        }
        after = next;
        break;
    }
    case 'json-array-append': {
        if (before === null) throw new Error('file not found: ' + op.file);
        const parsed = JSON.parse(before);
        const list = parsed[op.key];
        if (!Array.isArray(list)) { skipped = 'category ' + op.key + ' is not an array'; break; }
        const missing = op.values.filter((v) => !list.includes(v));
        if (!missing.length) { skipped = 'values already present'; break; }
        const next = JSON.parse(before);
        next[op.key] = [...next[op.key], ...missing];
        after = JSON.stringify(next, null, 2) + '\n';
        if (diffPaths(parsed, next).length !== missing.length) throw new Error('verification failed');
        break;
    }
    case 'insert-block': {
        if (before === null) throw new Error('file not found: ' + op.file);
        const r = insertBlock(before, op);
        if (r.skipped) { skipped = r.skipped; break; }
        after = r.text;
        break;
    }
    case 'replace-once': {
        if (before === null) throw new Error('file not found: ' + op.file);
        const n = countOf(before, op.find);
        if (n === 0) { skipped = 'anchor not found'; break; }
        if (n > 1) throw new Error('anchor not unique (' + n + '): ' + op.find);
        after = before.replace(op.find, op.replace);
        break;
    }
    case 'replace-all': {
        if (before === null) throw new Error('file not found: ' + op.file);
        const n = countOf(before, op.find);
        if (n === 0) { skipped = 'anchor not found'; break; }
        if (op.expectCount != null && n !== op.expectCount) throw new Error('expected ' + op.expectCount + ' occurrences, found ' + n);
        after = before.split(op.find).join(op.replace);
        break;
    }
    case 'add-file': {
        if (before !== null) { skipped = 'file already exists'; break; }
        after = fs.readFileSync(path.join(mod.dir, 'files', op.payload), 'utf8');
        break;
    }
    case 'copy-file': {
        after = fs.readFileSync(path.join(mod.dir, 'files', op.payload));
        break;
    }
    default:
        throw new Error('unknown op kind: ' + op.kind);
    }

    const rec = { kind: op.kind, file: op.file, blockId: op.blockId || null, skipped,
        beforeSha: before === null ? null : sha(before),
        afterSha: skipped || dry ? (before === null ? null : sha(before)) : sha(after) };

    if (skipped || dry) return rec;

    if (op.kind === 'copy-file') {
        if (before !== null) backupCopy(runId, op.file, abs, cfg);
        fs.writeFileSync(abs, after);
    } else if (after !== before) {
        if (before !== null) backupCopy(runId, op.file, abs, cfg);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, after, 'utf8');
        if (/\.js$/.test(op.file)) {
            try { execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe' }); }
            catch (err) {
                if (before !== null) fs.writeFileSync(abs, before, 'utf8'); else fs.unlinkSync(abs);
                throw new Error('syntax check failed for ' + op.file + ' (reverted)');
            }
        }
    }
    manifestLine(runId, before === null ? 'CREATED' : 'MODIFIED', op.file,
        before === null ? '-' : sha(before), sha(after));
    return rec;
}

function backupCopy(runId, rel, abs, cfg) {
    const dest = path.join(BACKUPS, runId, 'files', relOf(abs, cfg));
    if (fs.existsSync(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(abs, dest);
}
function manifestLine(runId, tag, rel, before, after) {
    fs.mkdirSync(path.join(BACKUPS, runId), { recursive: true });
    fs.appendFileSync(path.join(BACKUPS, runId, 'manifest.txt'), tag + ' ' + rel + ' ' + before + ' ' + after + '\n');
}

function reverseOp(op, mod, ctx, cfg) {
    const abs = ctx.root(op.file);
    const current = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (current !== null && op.afterSha && sha(current) !== op.afterSha) {
        throw new Error(op.file + ' changed after this patch');
    }
    if (op.kind === 'add-file') {
        if (current !== null) fs.unlinkSync(abs);
        return 'removed';
    }
    if (current === null) throw new Error(op.file + ' is missing');
    if (op.kind === 'insert-block') {
        const next = removeBlock(current, op);
        if (next === null) throw new Error('block markers not found in ' + op.file);
        fs.writeFileSync(abs, next, 'utf8');
        return 'block removed';
    }
    if (op.kind === 'json-flag') {
        const back = flipJsonFlag(current, { ...op, from: op.to, to: op.from });
        if (back === null) throw new Error('flag already reverted in ' + op.file);
        fs.writeFileSync(abs, back, 'utf8');
        return 'flag reverted';
    }
    if (op.kind === 'json-array-append') {
        const parsed = JSON.parse(current);
        const list = parsed[op.key];
        if (!Array.isArray(list)) throw new Error('category missing');
        parsed[op.key] = list.filter((v) => !op.values.includes(v));
        fs.writeFileSync(abs, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
        return 'values removed';
    }
    if (op.kind === 'replace-once' || op.kind === 'replace-all') {
        if (countOf(current, op.replace) === 0) throw new Error('replacement not found in ' + op.file);
        fs.writeFileSync(abs, current.split(op.replace).join(op.find), 'utf8');
        return 'replaced back';
    }
    throw new Error('cannot reverse ' + op.kind);
}

// ---------- commands ----------

function finish(runId, lines, errors) {
    fs.mkdirSync(LOGS, { recursive: true });
    const text = lines.join('\n') + '\n';
    fs.writeFileSync(path.join(LOGS, runId + '.log'), text, 'utf8');
    console.log(text);
    if (errors) { console.error(errors + ' module(s) failed. See logs/' + runId + '.log'); process.exit(1); }
}

function cmdInit() {
    const server = optVal('--server');
    const client = optVal('--client');
    if (server) {
        if (!fs.existsSync(path.join(server, 'config/default.ini'))) fail('not an L2Solo server: ' + server);
        writeJson(CONFIG_FILE, { serverPath: path.resolve(server), clientPath: client ? path.resolve(client) : null });
        console.log('configured: ' + path.resolve(server));
        return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Server folder: ', (s) => {
        if (!fs.existsSync(path.join(s.trim(), 'config/default.ini'))) { rl.close(); fail('not an L2Solo server'); }
        rl.question('Client folder (empty to skip): ', (c) => {
            rl.close();
            writeJson(CONFIG_FILE, { serverPath: path.resolve(s.trim()), clientPath: c.trim() ? path.resolve(c.trim()) : null });
            console.log('configured.');
        });
    });
}

function moduleStatus(mod, cfg, st) {
    const entry = st.modules[mod.id];
    const sink = [];
    const ctx = makeCtx(mod, cfg, sink);
    let detected = false;
    try { const d = loadDetect(mod); detected = d ? Boolean(d(ctx)) : false; } catch { detected = false; }
    if (entry) {
        let drift = false;
        for (const op of entry.ops) {
            if (!op.afterSha) continue;
            const abs = ctx.root(op.file);
            const cur = fs.existsSync(abs) ? sha(fs.readFileSync(abs, 'utf8')) : null;
            if (cur !== op.afterSha) { drift = true; break; }
        }
        return drift ? 'drift' : 'applied';
    }
    return detected ? 'applied-untracked' : 'absent';
}

function cmdStatus() {
    const cfg = requireConfig();
    const st = loadState();
    for (const mod of loadMods()) {
        console.log(mod.id.padEnd(24) + moduleStatus(mod, cfg, st));
    }
}

function cmdApply() {
    const cfg = requireConfig();
    const st = loadState();
    const dry = hasFlag('--dry-run');
    const only = optVal('--only');
    const runId = runStamp();
    const lines = ['run ' + runId + (dry ? ' (dry-run)' : '')];
    let errors = 0;

    const mods = loadMods().filter((m) => !only || m.id === only);
    if (!mods.length) fail('no modules matched');

    for (const mod of mods) {
        if (st.modules[mod.id] && moduleStatus(mod, cfg, st) === 'applied' && !hasFlag('--force')) {
            lines.push('[' + mod.id + '] already applied');
            continue;
        }
        const sink = [];
        const ctx = makeCtx(mod, cfg, sink);
        let ops;
        try { ops = loadEdits(mod, ctx); }
        catch (err) { errors += 1; lines.push('[' + mod.id + '] FAILED: ' + err.message); continue; }
        lines.push(...sink);
        if (!ops.length) { lines.push('[' + mod.id + '] nothing to do'); continue; }

        const records = [];
        let failed = null;
        for (const op of ops) {
            try {
                const rec = applyOp(op, mod, ctx, runId, dry, cfg);
                records.push(rec);
                lines.push('  ' + op.kind + ' ' + op.file + (rec.skipped ? '  (skipped: ' + rec.skipped + ')' : ''));
            } catch (err) { failed = err.message; break; }
        }
        if (failed) { errors += 1; lines.push('[' + mod.id + '] FAILED: ' + failed); continue; }
        if (!dry) { st.modules[mod.id] = { appliedAt: nowIso(), runId, ops: records }; saveState(st); }
        lines.push('[' + mod.id + '] ok');
    }
    finish(runId, lines, errors);
}

function cmdRollback() {
    const cfg = requireConfig();
    const st = loadState();
    const target = process.argv[3];
    if (!target) fail('usage: rollback <moduleId|--all>');
    const runId = runStamp();
    const lines = ['rollback ' + runId];
    let errors = 0;

    const ids = target === '--all'
        ? Object.keys(st.modules).sort((a, b) => {
            const ma = loadMods().find((m) => m.id === a), mb = loadMods().find((m) => m.id === b);
            return (mb?.meta.order ?? 0) - (ma?.meta.order ?? 0);
        })
        : [target];

    for (const id of ids) {
        const entry = st.modules[id];
        const mod = loadMods().find((m) => m.id === id);
        if (!entry || !mod) { lines.push('[' + id + '] not applied'); continue; }
        const sink = [];
        const ctx = makeCtx(mod, cfg, sink);
        let failed = null;
        for (const op of [...entry.ops].reverse()) {
            if (op.skipped) continue;
            try { lines.push('  ' + id + ': ' + reverseOp(op, mod, ctx, cfg) + '  ' + op.file); }
            catch (err) { failed = err.message; break; }
        }
        if (failed) { errors += 1; lines.push('[' + id + '] ROLLBACK ABORTED: ' + failed); continue; }
        delete st.modules[id];
        saveState(st);
        lines.push('[' + id + '] rolled back');
    }
    finish(runId, lines, errors);
}

function cmdAdopt() {
    const cfg = requireConfig();
    const st = loadState();
    const id = process.argv[3];
    const mod = loadMods().find((m) => m.id === id);
    if (!mod) fail('unknown module: ' + id);
    const sink = [];
    const ctx = makeCtx(mod, cfg, sink);
    const ops = loadEdits(mod, ctx);
    const records = ops.map((op) => {
        const abs = ctx.root(op.file);
        const cur = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
        return { kind: op.kind, file: op.file, blockId: op.blockId || null,
            skipped: 'adopted', beforeSha: cur === null ? null : sha(cur), afterSha: cur === null ? null : sha(cur) };
    });
    st.modules[id] = { appliedAt: nowIso(), runId: 'adopt', ops: records };
    saveState(st);
    console.log('adopted ' + id + ' (' + records.length + ' ops recorded as baseline)');
}

function cmdDoctor() {
    const cfg = requireConfig();
    console.log('server: ' + cfg.serverPath + (fs.existsSync(cfg.serverPath) ? ' ok' : ' MISSING'));
    console.log('client: ' + (cfg.clientPath || '(not set)'));
    for (const mod of loadMods()) {
        const sink = [];
        const ctx = makeCtx(mod, cfg, sink);
        let ops = 0;
        try { ops = loadEdits(mod, ctx).length; } catch (err) { console.log('  ' + mod.id + ': ERROR ' + err.message); continue; }
        console.log('  ' + mod.id + ': ' + ops + ' op(s), target=' + (mod.meta.target || 'server'));
    }
}

switch (process.argv[2]) {
case 'init': cmdInit(); break;
case 'list': cmdStatus(); break;
case 'status': cmdStatus(); break;
case 'apply': cmdApply(); break;
case 'rollback': cmdRollback(); break;
case 'adopt': cmdAdopt(); break;
case 'doctor': cmdDoctor(); break;
default:
    console.log('usage: node l2patch.js <init|list|status|apply|rollback|adopt|doctor> [args]');
}