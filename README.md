# l2patch

Re-applies a set of local fixes to a [L2Solo](https://github.com/pmbstyle/L2Solo) server after an upstream update, and rolls them back when you want the vanilla server again.

L2Solo updates regularly. Updates overwrite data files, revert untracked modules and move anchors in source files, so hand-made edits are lost every time. l2patch keeps each change as a small, self-contained module with its own backup, log and rollback.

## Requirements

- Node.js 16 or newer (no npm dependencies)
- Windows, Linux or macOS
- A local L2Solo server checkout

## Install

```
git clone https://github.com/gitbionichub/l2patch.git
cd l2patch
```

Copy `upload.example.ps1` to `upload.ps1` and put your token in it if you plan to publish module changes. Never commit `upload.ps1` itself.

## First run

```
node l2patch.js init --server G:\Games\La2SoloServer
node l2patch.js init --server G:\Games\La2SoloServer --client G:\Games\L2Solo-C4-client
node l2patch.js doctor
```

`init` writes `config.json` with the folder paths and is asked once. `doctor` lists every module and how many operations it would perform, without touching anything.

## Commands

| Command | What it does |
| --- | --- |
| `init` | Ask for (or accept `--server` / `--client`) folder paths, write `config.json` |
| `status` | Per module: `absent`, `applied`, `applied-untracked`, `applied (adopted)` or `drift` |
| `apply` | Apply every module that is not applied yet |
| `apply --dry-run` | Print the exact plan, write nothing |
| `apply --only <id>` | Apply a single module |
| `apply --force` | Re-apply even when the journal says it is applied |
| `rollback <id>` | Revert one module, byte for byte |
| `rollback --all` | Revert every applied module, newest first |
| `adopt <id>` | Record the current state as a baseline for changes made by hand |
| `doctor` | Check configuration and module readability |

## Modules

| Order | Id | Target | What it changes |
| --- | --- | --- | --- |
| 10 | `enchant-stack` | server | Marks 30 enchant scrolls as stackable |
| 20 | `party-full-buff` | server | Adds an adaptive full buff for the whole party to the admin menu |
| 30 | `teleport-to-bot` | server | Adds `.gotobot <name>` / `.gtb <name>` |
| 40 | `bot-professions` | server | Bots know their real class and the classes they take at 40 and 76 |
| 50 | `admin-shop-supplies` | server | Adds mana potions to the admin shop |

Client-side patches (`etcitemgrp.dat` for the stack counter) are not modules yet; the `target: "client"` field is reserved for them.

## Safety model

Nothing is written without a backup. Before a file changes for the first time in a run, a copy goes to `backups/<run>/files/<path>` and a line is appended to `backups/<run>/manifest.txt`:

```
MODIFIED data/Items/Others/others.json <sha256 before> <sha256 after>
CREATED  mods/.../AdminPartyFullBuff.js - <sha256 after>
```

Every operation is journalled. `state.json` keeps the full operation that was applied, not just hashes. That is what makes rollback possible.

Rollback verifies before it writes. For each file it checks that the current hash still matches the `after` hash from the journal. If the file changed since the patch, rollback refuses with `changed after this patch (drift)` instead of silently reverting someone else's work.

Rollback restores exact bytes. JSON edits are text surgery, not `JSON.stringify`, so a reverted file is byte-identical to the original.

`adopt` disables rollback for that module. It records the current state as a baseline, so there is no pre-patch state to return to. Rollback reports `REFUSED: adopted baseline, no pre-patch state recorded`.

## After a server update

```
node l2patch.js status     # which modules lost their changes
node l2patch.js apply      # re-apply them
```

An update usually reverts data files and deletes untracked modules. `status` shows this as `absent`; `apply` puts everything back. A module whose anchor moved reports `FAILED: anchor not found` — see Troubleshooting.

## Writing a module

A module is a folder under `mods/`:

```
mods/60-my-fix/
  mod.json      metadata
  edits.js      returns a list of operations; never writes files itself
  files/        optional payloads copied by add-file / copy-file
```

See `docs/mod-format.md` for the full specification.

## Troubleshooting

`FAILED: anchor not found` — an upstream update changed the code the module hooks into. Open `edits.js`, find the `anchor` or `find` string, and update it to match the new source. `logs/<run>.log` records which module failed.

`status` shows `drift` — the file changed after the patch was applied, either by you or by an update. `apply --force` re-applies on top; `rollback` will refuse.

`status` shows `applied-untracked` — the marker is present but `state.json` has no record, usually because the change was made by hand before l2patch existed. Run `apply` to record it properly. Only run `adopt` if you accept that the module can no longer be rolled back.

Rollback fails with `did not restore to its pre-patch bytes` — another patch touched the same region. Restore from `backups/<run>/files/` by hand, or delete `state.json` and start over.

## Tested against

See `CHANGELOG.md` for the server revision each module set was verified on.

## License

Apache-2.0. See `LICENSE`.
