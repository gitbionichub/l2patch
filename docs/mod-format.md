# Module format

A module is a directory under `mods/`. The engine discovers it by reading `mod.json`, then asks `edits.js` for a list of operations. The module never writes to the server itself — the engine performs every write, so backups, verification, journalling and rollback happen in one place.

## mod.json

```json
{
  "id": "teleport-to-bot",
  "title": ".gotobot teleport command",
  "order": 30,
  "target": "server",
  "testedAgainst": "c31c7c0"
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique identifier, used by `--only`, `rollback` and `adopt` |
| `title` | no | Human-readable name shown in logs |
| `order` | yes | Apply order, ascending. Modules usually also carry a numeric folder prefix |
| `target` | no | `server` (default) or `client`. Chooses `serverPath` or `clientPath` from `config.json` |
| `testedAgainst` | no | Server revision this module was verified on. Informational only |

## edits.js

Exports a function that receives the context and returns an array of operations:

```js
module.exports = (ctx) => {
    const ops = [];
    const file = 'src/GameServer/Network/Request/Speak.js';
    if (!ctx.exists(file)) {
        ctx.warn('Speak.js not found');
        return ops;
    }
    if (!ctx.read(file).includes("'.gotobot'")) {
        ops.push({
            kind: 'insert-block',
            file,
            blockId: 'gotobot-cmd',
            anchor: "botCommandText === '.botstatus'",
            text: '...'
        });
    }
    return ops;
};
```

The function must be pure with respect to the filesystem: read through `ctx`, never write. It runs again on every `apply`, `status` and `doctor`, so it must be cheap and must not have side effects.

An optional `detect` export answers "is this module already in effect?" for modules applied before l2patch existed:

```js
module.exports.detect = (ctx) => ctx.exists(FILE) && ctx.read(FILE).includes(MARKER);
```

`status` reports `applied-untracked` when `detect` returns true but `state.json` has no record.

## Context API

| Member | Description |
| --- | --- |
| `ctx.meta` | The parsed `mod.json` |
| `ctx.serverPath` / `ctx.clientPath` | Resolved roots from `config.json` |
| `ctx.root(rel)` | Absolute path inside the module's target root |
| `ctx.exists(rel)` | Whether the file exists |
| `ctx.read(rel)` | File contents as UTF-8 text. Throws when missing |
| `ctx.listDir(rel)` | Directory entries, empty array when missing |
| `ctx.log(msg)` | Line in the run log |
| `ctx.warn(msg)` | Prefixed `WARN` line in the run log |

## Operations

### json-flag

Flip one boolean or scalar leaf inside a JSON file, located by item id. The edit is textual, so formatting, key order and comments survive, and rollback is byte-exact.

```js
{
  kind: 'json-flag',
  file: 'data/Items/Others/others.json',
  id: 729,
  idField: 'selfId',
  path: ['etc', 'stackable'],
  from: false,
  to: true
}
```

`idField` defaults to `selfId`. `path` defaults to `['etc', 'stackable']`. The engine parses the file before and after and refuses to write unless exactly one leaf changed.

### json-array-append

Append values to an array under a top-level key.

```js
{ kind: 'json-array-append', file: 'data/Admin/Shop/shop.json', key: 'supply-potions', values: [728, 726] }
```

Values already present are skipped. The engine verifies that the parsed result equals the original with exactly those values appended.

### insert-block

Insert text wrapped in markers, so it can be found and removed later.

```js
{
  kind: 'insert-block',
  file: 'src/GameServer/Network/Request/Speak.js',
  blockId: 'gotobot-cmd',
  commentStyle: 'js',
  anchor: "botCommandText === '.botstatus'",
  position: 'before',
  text: 'if (...) { ... }'
}
```

| Field | Values |
| --- | --- |
| `commentStyle` | `js` (default) or `html` |
| `position` | `before` (default), `after`, `afterLine` |

The anchor must appear exactly once, otherwise the module fails rather than guessing. Markers look like `/* l2patch:gotobot-cmd */ ... /* /l2patch:gotobot-cmd */`.

### replace-once

Replace one unique occurrence. Fails if the anchor appears zero or several times.

```js
{ kind: 'replace-once', file: 'src/GameServer/Bot/AI/BotBrain.js', find: 'anchor text', replace: 'replacement text' }
```

### replace-all

Replace every occurrence, optionally asserting how many there should be.

```js
{
  kind: 'replace-all',
  file: 'src/GameServer/Bot/AI/BotBrainContext.js',
  find: 'role: status.role,',
  replace: 'role: status.role,\n        profession: professionSnapshot(status),',
  expectCount: 2
}
```

`expectCount` is the guard that catches an upstream change: if the pattern no longer appears the expected number of times, the module fails instead of patching half of it.

### add-file

Create a file from `files/<payload>` in the module directory. Skipped when the file already exists.

```js
{ kind: 'add-file', file: 'src/GameServer/World/Generics/NpcBypasses/AdminPartyFullBuff.js', payload: 'AdminPartyFullBuff.js' }
```

Rollback deletes the file and prunes directories left empty.

### copy-file

Overwrite a file from a payload, for binaries such as `.dat`. Rollback restores the previous content from the backup.

```js
{ kind: 'copy-file', file: 'system/etcitemgrp.dat', payload: 'etcitemgrp.dat' }
```

## Ordering and conflicts

Modules run in `order` ascending. Because one module can move an anchor another module depends on, keep a strict order and make every anchor unique. A module that fails is reported and skipped; the remaining modules still run, so one broken anchor does not block four working patches.

## Verification before write

| Kind | Checked before the file is written |
| --- | --- |
| `json-flag` | Parsed before/after differ in exactly one leaf |
| `json-array-append` | Parsed result equals original plus the appended values |
| `replace-once` | Anchor occurs exactly once |
| `replace-all` | Anchor occurs `expectCount` times when specified |
| `insert-block` | Anchor occurs exactly once, block markers not already present |
| any `.js` file | `node --check` passes; the original is restored on failure |

## Rollback semantics

Rollback runs the journal for a module in reverse. Before each file it compares the current hash with the recorded `after` hash and aborts on a mismatch. For each kind:

| Kind | Reversed by |
| --- | --- |
| `json-flag` | Flipping the same leaf back |
| `json-array-append` | Removing the appended values |
| `insert-block` | Removing the marked block |
| `replace-once` / `replace-all` | Replacing the replacement back with the original |
| `add-file` | Deleting the file, pruning empty directories |
| `copy-file` | Restoring the backup |

After the reverse edit the engine hashes the result and refuses to write unless it matches the recorded `before` hash, which is what makes rollback byte-exact.
