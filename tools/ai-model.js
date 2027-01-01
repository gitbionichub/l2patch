#!/usr/bin/env node
// Picks a model from a local OpenAI-compatible server and rewrites the AI
// section of config/local.ini for it.
//
//   node ai-model.js                 interactive pick
//   node ai-model.js --list          list models only
//   node ai-model.js --model <id>    set non-interactively
//   node ai-model.js --url <apiUrl>  change the endpoint too
//   node ai-model.js --section AI    force the ini section
//   node ai-model.js --no-test       skip the live chat probe
//
// The ini is edited in place: only the touched keys change, comments and every
// other section stay byte-identical. A .bak is written once.

'use strict';

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
    const at = args.indexOf(name);
    return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1] : null;
};

const ROOT = value('--root') ? path.resolve(value('--root')) : process.cwd();
const DEFAULT_INI = path.join(ROOT, 'config/default.ini');
const LOCAL_INI = path.join(ROOT, 'config/local.ini');

// ---------- ini ----------

function parseIni(raw) {
    const out = Object.create(null);
    let section = null;
    for (const line of raw.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || /^[;#]/.test(t)) continue;
        const h = t.match(/^\[([\w]+)\]$/);
        if (h) { section = h[1]; out[section] ||= Object.create(null); continue; }
        const p = t.match(/^(\w+)\s*=\s*(.*)$/);
        if (p && section) out[section][p[1]] = p[2];
    }
    return out;
}

function readText(file) {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

// Replace keys inside one section, append the ones that are absent, and add
// the section itself when it does not exist. Everything else is untouched.
function patchIni(text, section, updates) {
    const crlf = text.includes('\r\n');
    const lines = text.length ? text.split(/\r?\n/) : [];
    const header = `[${section}]`;
    let start = lines.findIndex((l) => l.trim() === header);

    if (start < 0) {
        while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
        if (lines.length) lines.push('');
        lines.push(header);
        for (const [k, v] of Object.entries(updates)) lines.push(`${k} = ${v}`);
        return lines.join(crlf ? '\r\n' : '\n') + (crlf ? '\r\n' : '\n');
    }

    let end = lines.length;
    for (let i = start + 1; i < lines.length; i += 1) {
        if (/^\s*\[[\w]+\]\s*$/.test(lines[i])) { end = i; break; }
    }

    const pending = new Map(Object.entries(updates));
    for (let i = start + 1; i < end; i += 1) {
        const p = lines[i].match(/^(\s*)(\w+)(\s*=\s*)(.*)$/);
        if (!p) continue;
        if (!pending.has(p[2])) continue;
        lines[i] = `${p[1]}${p[2]}${p[3]}${pending.get(p[2])}`;
        pending.delete(p[2]);
    }

    if (pending.size) {
        let insertAt = end;
        while (insertAt > start + 1 && lines[insertAt - 1].trim() === '') insertAt -= 1;
        const added = [...pending].map(([k, v]) => `${k} = ${v}`);
        lines.splice(insertAt, 0, ...added);
    }

    return lines.join(crlf ? '\r\n' : '\n');
}

// ---------- endpoint ----------

function modelsUrl(apiUrl) {
    const base = String(apiUrl || '').trim().replace(/\/+$/, '');
    if (!base) return null;
    const cut = base.replace(/\/chat\/completions$/, '').replace(/\/completions$/, '');
    return /\/v1$/.test(cut) ? `${cut}/models` : `${cut}/v1/models`;
}

async function fetchModels(apiUrl, apiKey) {
    const url = modelsUrl(apiUrl);
    if (!url) throw new Error('no apiUrl configured');
    const headers = { accept: 'application/json' };
    if (apiKey && !/^(local|none|dummy)$/i.test(apiKey)) headers.authorization = `Bearer ${apiKey}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    let res;
    try {
        res = await fetch(url, { headers, signal: ctrl.signal });
    } catch (err) {
        clearTimeout(timer);
        throw new Error(`cannot reach ${url} (${err.name === 'AbortError' ? 'timeout' : err.message})`);
    }
    clearTimeout(timer);
    if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
    const body = await res.json();
    const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
    return rows.map((row) => ({
        id: String(row.id ?? row.name ?? row.model ?? '').trim(),
        owned: row.owned_by ?? row.ownedBy ?? null
    })).filter((row) => row.id);
}

async function probeChat(apiUrl, apiKey, model, completionLimitParam) {
    const headers = { 'content-type': 'application/json' };
    if (apiKey && !/^(local|none|dummy)$/i.test(apiKey)) headers.authorization = `Bearer ${apiKey}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
        const res = await fetch(apiUrl, {
            method: 'POST', headers, signal: ctrl.signal,
            body: JSON.stringify({
                model,
                messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
                [completionLimitParam || 'max_tokens']: 16,
                temperature: 0
            })
        });
        if (!res.ok) return { ok: false, detail: `HTTP ${res.status} ${(await res.text()).slice(0, 200)}` };
        const body = await res.json();
        const text = body?.choices?.[0]?.message?.content ?? '';
        return { ok: true, detail: String(text).trim().slice(0, 60) || '(empty)' };
    } catch (err) {
        return { ok: false, detail: err.name === 'AbortError' ? 'timeout after 60s (model not loaded?)' : err.message };
    } finally {
        clearTimeout(timer);
    }
}

// ---------- main ----------

function fail(message) {
    console.error(`error: ${message}`);
    process.exit(1);
}

async function ask(question) {
    process.stdout.write(question);
    return new Promise((resolve) => {
        process.stdin.once('data', (chunk) => resolve(String(chunk).trim()));
    });
}

(async () => {
    const base = parseIni(readText(DEFAULT_INI));
    const local = parseIni(readText(LOCAL_INI));

    // [AI] wins over [OpenRouter] in OpenRouterGateway.config().
    const hasAI = Boolean(local.AI || base.AI);
    const hasOR = Boolean(local.OpenRouter || base.OpenRouter);
    let section = value('--section');
    if (!section) section = hasAI ? 'AI' : 'OpenRouter';
    if (!['AI', 'OpenRouter'].includes(section)) fail(`unknown section ${section}`);

    const merged = { ...(base[section] || {}), ...(local[section] || {}) };
    const apiUrl = value('--url') || merged.apiUrl || '';
    const apiKey = merged.apiKey || '';
    const completionLimitParam = merged.completionLimitParam || 'max_tokens';

    if (hasAI && hasOR) {
        console.log(`note: both [AI] and [OpenRouter] exist; [AI] wins, so [${section}] is edited.`);
    }

    console.log(`server : ${ROOT}`);
    console.log(`section: [${section}]`);
    console.log(`apiUrl : ${apiUrl || '(none)'}`);

    let models;
    try {
        models = await fetchModels(apiUrl, apiKey);
    } catch (err) {
        fail(`${err.message}\nCheck that the local server is running and apiUrl is right.`);
    }
    if (!models.length) fail('the server returned no models');

    console.log(`\n${models.length} model(s):`);
    models.forEach((m, i) => console.log(`  ${String(i + 1).padStart(2)}) ${m.id}${m.owned ? `  (${m.owned})` : ''}`));

    const wanted = value('--model');
    if (flag('--list') && !wanted) return;

    let chosen;
    if (wanted) {
        const exact = models.find((m) => m.id === wanted);
        const loose = models.filter((m) => m.id.toLowerCase().includes(wanted.toLowerCase()));
        chosen = exact || (loose.length === 1 ? loose[0] : null);
        if (!chosen) {
            fail(`model "${wanted}" not found${loose.length ? `; did you mean: ${loose.map((m) => m.id).join(', ')}` : ''}`);
        }
    } else {
        const answer = await ask('\nPick a number (empty = keep current): ');
        if (!answer) {
            console.log('nothing changed.');
            return;
        }
        const index = Number(answer);
        if (!Number.isInteger(index) || index < 1 || index > models.length) fail(`not a valid number: ${answer}`);
        chosen = models[index - 1];
    }

    console.log(`\nchosen: ${chosen.id}`);

    if (!flag('--no-test')) {
        console.log('probing the model (may take a while on first load)...');
        const probe = await probeChat(apiUrl, apiKey, chosen.id, completionLimitParam);
        if (!probe.ok) fail(`the model did not answer: ${probe.detail}`);
        console.log(`probe  : ok (${probe.detail})`);
    }

    const updates = {
        enabled: 'true',
        model: chosen.id,
        partyRouterModel: chosen.id
    };
    if (value('--url')) updates.apiUrl = apiUrl;

    const before = readText(LOCAL_INI);
    if (!fs.existsSync(LOCAL_INI + '.bak')) fs.writeFileSync(LOCAL_INI + '.bak', before, 'utf8');
    fs.writeFileSync(LOCAL_INI, patchIni(before, section, updates), 'utf8');

    const after = parseIni(readText(LOCAL_INI));
    const check = after[section] || {};
    if (check.model !== chosen.id) fail('the file was written but the model key does not read back');

    console.log(`\nwritten to config/local.ini:`);
    for (const [k, v] of Object.entries(updates)) console.log(`  ${k} = ${v}`);
    console.log('\nRestart the server to apply.');
})().catch((err) => fail(err.message));