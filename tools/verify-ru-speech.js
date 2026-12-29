'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = '/workspace/home/L2Solo';
const MODULE = '/workspace/home/out/ru-speech-module';
const TMP = '/tmp/ru-test-repo';

const COPY = [
    'src/GameServer/Bot/AI/BotDialogueStyle.js',
    'src/GameServer/Bot/AI/BotSpeechLanguage.js',
    'launcher/main/config.cjs',
    'launcher/renderer/app.js'
];

let failed = false;
const pass = (m) => console.log('PASS  ' + m);
const fail = (m) => { failed = true; console.log('FAIL  ' + m); };

// 1. temp copy
fs.rmSync(TMP, { recursive: true, force: true });
for (const rel of COPY) {
    const dst = path.join(TMP, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(REPO, rel), dst);
}
const LOCAL_INI = path.join(TMP, 'config/local.ini');
fs.mkdirSync(path.dirname(LOCAL_INI), { recursive: true });
fs.writeFileSync(LOCAL_INI, '[General]\nexpRate = 1\n\n[BotPopulation]\ndeveloperDiagnostics = true\n');

// dummy payload
const payloadDir = path.join(MODULE, 'files');
fs.mkdirSync(payloadDir, { recursive: true });
fs.writeFileSync(path.join(payloadDir, 'ru.json'), '{"About a minute.":"Примерно минута."}');

// 2. fake ctx
const warnings = [];
function makeCtx(root) {
    const abs = (p) => path.join(root, p);
    return {
        root: (p) => abs(p),
        exists: (p) => fs.existsSync(abs(p)),
        read: (p) => fs.readFileSync(abs(p), 'utf8'),
        readBinary: (p) => fs.readFileSync(abs(p)),
        write: (p, data) => fs.writeFileSync(abs(p), data),
        warn: (m) => warnings.push(m)
    };
}

function count(hay, needle) {
    let n = 0, i = 0;
    for (;;) {
        const at = hay.indexOf(needle, i);
        if (at < 0) return n;
        n += 1;
        i = at + needle.length;
    }
}

function runEdits(root) {
    delete require.cache[require.resolve(path.join(MODULE, 'edits.js'))];
    const mod = require(path.join(MODULE, 'edits.js'));
    const ctx = makeCtx(root);
    const ops = mod(ctx);
    const blocked = [];
    for (const op of ops) {
        if (op.kind === 'copy-file') {
            const src = path.join(MODULE, 'files', op.payload);
            const dst = path.join(root, op.file);
            fs.mkdirSync(path.dirname(dst), { recursive: true });
            fs.copyFileSync(src, dst);
            console.log(`  op copy-file    ${op.file} <- files/${op.payload} (${fs.statSync(src).size} bytes)`);
        } else if (op.kind === 'replace-once') {
            const file = path.join(root, op.file);
            const text = fs.readFileSync(file, 'utf8');
            const n = count(text, op.find);
            if (n !== 1) {
                fail(`anchor count = ${n} (expected 1) for ${op.file} [${op.blockId}]: ${JSON.stringify(op.find)}`);
                blocked.push(op.blockId);
                continue;
            }
            fs.writeFileSync(file, text.replace(op.find, () => op.replace));
            console.log(`  op replace-once ${op.file} [${op.blockId}] ${JSON.stringify(op.find)} -> ${n} occurrence`);
        } else {
            fail('unknown op kind ' + JSON.stringify(op.kind));
        }
    }
    return { mod, ops, blocked };
}

console.log('== first run ==');
const first = runEdits(TMP);
console.log('ops on first run: ' + first.ops.length);
if (first.ops.length !== 8) fail(`expected 8 ops on first run, got ${first.ops.length}`);
else pass('first run produced 8 ops: ' + first.ops.map(o => `${o.kind}:${o.blockId || o.file}`).join(', '));
if (first.blocked.length) fail('blocked blocks: ' + first.blocked.join(', '));

// 3. syntax checks
console.log('== node --check ==');
for (const rel of COPY) {
    try {
        execFileSync(process.execPath, ['--check', path.join(TMP, rel)], { stdio: 'pipe' });
        pass('node --check ' + rel);
    } catch (err) {
        fail(`node --check ${rel}: ${String(err.stderr || err.message).trim()}`);
    }
}
// the catalog must also be valid JSON and loadable
const catPath = path.join(TMP, 'src/GameServer/Bot/AI/speech/ru.json');
try {
    const cat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
    pass('catalog JSON parses, keys: ' + JSON.stringify(Object.keys(cat)));
} catch (err) {
    fail('catalog JSON: ' + err.message);
}

// 4. idempotency
console.log('== second run (idempotency) ==');
const second = runEdits(TMP);
console.log('ops on second run: ' + second.ops.length);
if (second.ops.length === 0) pass('second run returned 0 ops (idempotent)');
else fail('second run returned ' + second.ops.length + ' ops: ' + JSON.stringify(second.ops));
if (second.mod.detect(makeCtx(TMP)) === true) pass('edits.detect(ctx) === true on the modified tree');
else fail('edits.detect(ctx) did not return true on the modified tree');

// 5. local.ini placement
console.log('== config/local.ini ==');
const ini = fs.readFileSync(LOCAL_INI, 'utf8');
console.log(JSON.stringify(ini));
const idx = ini.indexOf('[BotPopulation]');
const after = ini.slice(idx + '[BotPopulation]'.length);
if (after.startsWith('\nspeechLanguage = ru')) pass('speechLanguage = ru sits right after [BotPopulation]');
else fail('speechLanguage = ru NOT right after [BotPopulation]: ' + JSON.stringify(after.slice(0, 60)));

if (warnings.length) console.log('warnings: ' + JSON.stringify(warnings));
else console.log('warnings: none');

console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS (all checks)');
process.exit(failed ? 1 : 0);
