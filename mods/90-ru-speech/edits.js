// Russian for bot speech.
//
// Five hooks plus the catalog:
//   BotDialogueStyle  - tells the model to write replies in Russian
//   BotSpeechLanguage - loads speech/ru.json, Russian command aliases, ru-RU locale
//   launcher enum     - lets speechLanguage accept "ru"
//   launcher labels   - shows "Русский" in the dropdown
//   config/local.ini  - sets speechLanguage = ru
//
// The catalog travels as a payload (files/ru.json), keyed by the English
// sentence. copy-file is used so a changed payload refreshes the file and
// rollback restores the previous bytes.
//
// ru.json is written first: the code below require()s it on load.

const fs = require('fs');
const path = require('path');

const CATALOG = 'src/GameServer/Bot/AI/speech/ru.json';
const STYLE = 'src/GameServer/Bot/AI/BotDialogueStyle.js';
const LANG = 'src/GameServer/Bot/AI/BotSpeechLanguage.js';
const LAUNCHER_CFG = 'launcher/main/config.cjs';
const LAUNCHER_UI = 'launcher/renderer/app.js';
const LOCAL_INI = 'config/local.ini';

const RU_REQUESTS = `    ru: {
        hi: ['привет', 'здравствуй', 'здравствуйте', 'добрый день', 'добрый вечер', 'доброе утро'],
        follow: ['следуй за мной', 'иди за мной', 'пошли со мной'],
        wait: ['жди', 'жди тут', 'жди здесь', 'стой'],
        hunt: ['иди качаться', 'иди фармить', 'возвращайся бить'],
        heal: ['лечи меня', 'полечи меня'],
        buff: ['дай бафы', 'бафни меня'],
        where: ['где ты', 'ты где', 'где ты находишься'],
        'come here': ['иди сюда', 'подойди ко мне'],
        'join my party': ['вступи в мою пати', 'вступай в пати', 'иди в мою пати'],
        'can I join your party': ['можно в вашу пати', 'можно к вам в пати', 'примите в пати'],
        accept: ['принимаю', 'согласен', 'да'],
        decline: ['отказываюсь', 'отмена', 'нет'],
        'update shop': ['покажи магазин', 'обнови магазин', 'покажи свой магазин']
    }`;

const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

function count(text, needle) {
    let n = 0;
    let i = 0;
    for (;;) {
        const at = text.indexOf(needle, i);
        if (at < 0) return n;
        n += 1;
        i = at + needle.length;
    }
}

module.exports = (ctx) => {
    const ops = [];
    const payload = path.join(__dirname, 'files', 'ru.json');
    if (!fs.existsSync(payload)) {
        throw new Error('missing payload: files/ru.json - put the translated catalog there');
    }

    // 1. Catalog first: BotSpeechLanguage require()s it on load.
    const want = fs.readFileSync(payload);
    if (!ctx.exists(CATALOG) || !fs.readFileSync(ctx.root(CATALOG)).equals(want)) {
        ops.push({ kind: 'copy-file', file: CATALOG, payload: 'ru.json' });
    }

    // 2. Model replies in Russian.
    const style = ctx.read(STYLE);
    if (!style.includes("ru: ['Russian'")) {
        const e = eolOf(style);
        ops.push({
            kind: 'replace-once', file: STYLE, blockId: 'ru-dialogue',
            find: "    es: ['Spanish', 'Escribe siempre el mensaje de chat en español.']" + e + '};',
            replace: "    es: ['Spanish', 'Escribe siempre el mensaje de chat en español.']," + e
                + "    ru: ['Russian', 'Пиши сообщения в чате всегда по-русски.']" + e + '};'
        });
    }

    // 3. Catalog import, command aliases, locale.
    const lang = ctx.read(LANG);
    const le = eolOf(lang);
    if (!lang.includes("ru: require('./speech/ru.json')")) {
        ops.push({
            kind: 'replace-once', file: LANG, blockId: 'ru-catalog',
            find: "    es: require('./speech/es.json')" + le + '};',
            replace: "    es: require('./speech/es.json')," + le + "    ru: require('./speech/ru.json')" + le + '};'
        });
    }
    if (!lang.includes('ru: {')) {
        ops.push({
            kind: 'replace-once', file: LANG, blockId: 'ru-aliases',
            find: "        'update shop': ['muestra tu tienda', 'actualiza tu tienda']" + le + '    }' + le + '};',
            replace: "        'update shop': ['muestra tu tienda', 'actualiza tu tienda']" + le + '    },' + le
                + RU_REQUESTS.replace(/\n/g, le) + le + '};'
        });
    }
    if (!lang.includes("ru: 'ru-RU'")) {
        ops.push({
            kind: 'replace-once', file: LANG, blockId: 'ru-locale',
            find: "{ en: 'en-US', pt: 'pt-BR', fr: 'fr-FR', es: 'es-ES' }",
            replace: "{ en: 'en-US', pt: 'pt-BR', fr: 'fr-FR', es: 'es-ES', ru: 'ru-RU' }"
        });
    }

    // 4. Launcher: accept "ru" and show it in the dropdown.
    if (ctx.exists(LAUNCHER_CFG)) {
        const cfg = ctx.read(LAUNCHER_CFG);
        if (!cfg.includes("'fr', 'es', 'ru'")) {
            ops.push({
                kind: 'replace-once', file: LAUNCHER_CFG, blockId: 'ru-enum',
                find: "'BotPopulation.speechLanguage': ['en', 'pt', 'fr', 'es'],",
                replace: "'BotPopulation.speechLanguage': ['en', 'pt', 'fr', 'es', 'ru'],"
            });
        }
    }
    if (ctx.exists(LAUNCHER_UI)) {
        const ui = ctx.read(LAUNCHER_UI);
        if (!ui.includes("ru: 'Русский'")) {
            ops.push({
                kind: 'replace-once', file: LAUNCHER_UI, blockId: 'ru-label',
                find: "{ en: 'English', pt: 'Português', fr: 'Français', es: 'Español' }",
                replace: "{ en: 'English', pt: 'Português', fr: 'Français', es: 'Español', ru: 'Русский' }"
            });
        }
    }

    // 5. Enable it for this server: local.ini wins over default.ini.
    if (ctx.exists(LOCAL_INI)) {
        const ini = ctx.read(LOCAL_INI);
        if (!/^\s*speechLanguage\s*=/m.test(ini)) {
            if (count(ini, '[BotPopulation]') === 1) {
                const ie = eolOf(ini);
                ops.push({
                    kind: 'replace-once', file: LOCAL_INI, blockId: 'ru-speech-language',
                    find: '[BotPopulation]',
                    replace: '[BotPopulation]' + ie + 'speechLanguage = ru'
                });
            } else {
                ctx.warn('config/local.ini has no single [BotPopulation] section: add "speechLanguage = ru" there by hand');
            }
        }
    } else {
        ctx.warn('config/local.ini not found: set speechLanguage = ru under [BotPopulation] by hand');
    }

    return ops;
};

module.exports.detect = (ctx) => {
    try {
        return ctx.read(STYLE).includes("ru: ['Russian'")
            && ctx.read(LANG).includes("ru: require('./speech/ru.json')")
            && ctx.read(LANG).includes("ru: 'ru-RU'")
            && ctx.exists(CATALOG);
    } catch (err) {
        return false;
    }
};
