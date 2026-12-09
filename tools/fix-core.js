#!/usr/bin/env node
'use strict';

// Patches l2patch.js in place:
//   1. add-file refreshes a stale payload instead of skipping an existing file
//   2. rollback of add-file / copy-file restores what was there before, or
//      removes a file the patch created
//   3. a module whose own detect() says "not in effect" is reported as drift,
//      so a plain `apply` repairs it without --force
//   4. re-running a module keeps the records of files it patched earlier
//
//   node tools/fix-core.js            patch ..\l2patch.js
//   node tools/fix-core.js --check    report only, write nothing
//
// Idempotent, keeps one .bak, aborts on a missing or ambiguous anchor.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const CHECK = process.argv.includes('--check');
const rootIdx = process.argv.indexOf('--root');
const ROOT = rootIdx >= 0 ? path.resolve(process.argv[rootIdx + 1]) : path.join(__dirname, '..');
const FILE = path.join(ROOT, 'l2patch.js');

const ADD_FILE_OLD = `    case 'add-file': {
        if (before !== null || existed) { skipped = 'file already exists'; break; }
        after = fs.readFileSync(path.join(mod.dir, 'files', op.payload), 'utf8');
        break;
    }`;

const ADD_FILE_NEW = `    case 'add-file': {
        // A payload states what the file should contain, not merely that it
        // should exist: a changed payload refreshes the stale copy on disk.
        const payload = fs.readFileSync(path.join(mod.dir, 'files', op.payload));
        if (existed) {
            if (rawBefore.equals(payload)) { skipped = 'already up to date'; break; }
            rawAfter = payload;
            break;
        }
        after = payload.toString('utf8');
        break;
    }`;

const REVERSE_OLD = `    if (op.kind === 'add-file') {
        if (current !== null) { fs.unlinkSync(abs); pruneEmptyDirs(abs, cfg); }
        return 'removed';
    }
    if (op.kind === 'copy-file') {
        if (current === null) return 'already gone';
        const backup = path.join(BACKUPS, mod.runId || '', 'files', relOf(abs, cfg));
        if (fs.existsSync(backup)) fs.copyFileSync(backup, abs);
        else fs.unlinkSync(abs);
        return 'restored';
    }`;

const REVERSE_NEW = `    if (op.kind === 'add-file' || op.kind === 'copy-file') {
        // A backup exists exactly when the file predates the first patch, so it
        // decides between restoring the original and removing a file we made.
        const origin = record.originRunId || mod.runId || '';
        const backup = path.join(BACKUPS, origin, 'files', relOf(abs, cfg));
        if (fs.existsSync(backup)) { fs.copyFileSync(backup, abs); return 'restored'; }
        if (current !== null) { fs.unlinkSync(abs); pruneEmptyDirs(abs, cfg); return 'removed'; }
        return 'already gone';
    }`;

const DETECT_OLD = `    let detected = false;
    try { const d = loadDetect(mod); detected = d ? Boolean(d(ctx)) : false; } catch { detected = false; }`;

const DETECT_NEW = `    let detected = false;
    let hasDetect = false;
    try {
        const d = loadDetect(mod);
        hasDetect = typeof d === 'function';
        detected = hasDetect ? Boolean(d(ctx)) : false;
    } catch { detected = false; }`;

const TAIL_OLD = `    if (!entry) return detected ? 'applied-untracked' : 'absent';
    for (const [file, want] of lastHashes(entry)) {
        if (!want) continue;
        const abs = ctx.root(file);
        const cur = fs.existsSync(abs) ? sha(fs.readFileSync(abs)) : null;
        if (cur !== want) return 'drift';
    }
    return entry.adopted ? 'applied (adopted)' : 'applied';`;

const TAIL_NEW = `    if (!entry) return detected ? 'applied-untracked' : 'absent';
    for (const [file, want] of lastHashes(entry)) {
        if (!want) continue;
        const abs = ctx.root(file);
        const cur = fs.existsSync(abs) ? sha(fs.readFileSync(abs)) : null;
        if (cur !== want) return 'drift';
    }
    // The journal only covers files it wrote. A module whose payload changed,
    // or whose marker an update removed, reports drift so a plain apply
    // repairs it without --force.
    if (!entry.adopted && hasDetect && !detected) return 'drift';
    return entry.adopted ? 'applied (adopted)' : 'applied';`;

const SAVE_OLD = `        if (!dry) { st.modules[mod.id] = { appliedAt: nowIso(), runId, ops: records }; saveState(st); }`;

const SAVE_NEW = `        if (!dry) {
            // Re-running a module must not forget files it patched earlier:
            // untouched records are kept, replaced ones inherit the run that
            // first saw the file, so rollback still restores the true original.
            const previous = st.modules[mod.id]?.ops || [];
            const prevRun = st.modules[mod.id]?.runId || runId;
            const touched = new Set(records.filter((r) => !r.skipped).map((r) => r.file));
            for (const rec of records) {
                if (rec.skipped) continue;
                const old = previous.find((p) => p.file === rec.file);
                rec.originRunId = (old && (old.originRunId || prevRun)) || runId;
            }
            const kept = previous.filter((p) => !touched.has(p.file));
            st.modules[mod.id] = { appliedAt: nowIso(), runId, ops: [...kept, ...records] };
            saveState(st);
        }`;

const EDITS = [
    ['add-file refresh', ADD_FILE_OLD, ADD_FILE_NEW],
    ['rollback restore', REVERSE_OLD, REVERSE_NEW],
    ['detect flag', DETECT_OLD, DETECT_NEW],
    ['status tail', TAIL_OLD, TAIL_NEW],
    ['journal merge', SAVE_OLD, SAVE_NEW]
];

if (!fs.existsSync(FILE)) {
    console.error('l2patch.js not found at ' + FILE);
    process.exit(1);
}

let text = fs.readFileSync(FILE, 'utf8');
if (text.includes('originRunId') && text.includes('hasDetect')) {
    console.log('l2patch.js is already patched - nothing to do.');
    process.exit(0);
}

const crlf = text.includes('\r\n');
const norm = (s) => (crlf ? s.replace(/\n/g, '\r\n') : s);
const countOf = (hay, needle) => {
    let n = 0;
    let i = 0;
    for (;;) {
        const at = hay.indexOf(needle, i);
        if (at < 0) return n;
        n += 1;
        i = at + needle.length;
    }
};

let next = text;
for (const [label, find, replace] of EDITS) {
    const target = norm(find);
    const hits = countOf(next, target);
    if (hits !== 1) {
        console.error('FAILED: ' + label + ' - anchor found ' + hits + ' time(s), expected 1');
        process.exit(1);
    }
    next = next.replace(target, norm(replace));
    console.log('  ok: ' + label);
}

if (CHECK) {
    console.log('check only: nothing written.');
    process.exit(0);
}

fs.writeFileSync(FILE + '.bak', text, 'utf8');
fs.writeFileSync(FILE, next, 'utf8');
try {
    execFileSync(process.execPath, ['--check', FILE], { stdio: 'pipe' });
    console.log('syntax ok: l2patch.js');
} catch (err) {
    fs.writeFileSync(FILE, text, 'utf8');
    console.error('FAILED: syntax check after patch, file restored from backup');
    process.exit(1);
}
console.log('patched ' + FILE + ' (backup at l2patch.js.bak)');