# l2patch

Re-applies a set of local fixes to a [L2Solo](https://github.com/pmbstyle/L2Solo) server after
an upstream update, and rolls them back when you want the vanilla server again.

L2Solo updates regularly. Updates overwrite data files, revert untracked modules and move
anchors in source files, so hand-made edits are lost every time. l2patch keeps each change
as a small, self-contained module with its own backup, log and rollback.

## Requirements

- Node.js 16 or newer (no npm dependencies)
- Windows, Linux or macOS
- A local L2Solo server checkout

## Install

```
git clone https://github.com/gitbionichub/l2patch.git
cd l2patch
```

Copy `upload.example.ps1` to `upload.ps1` and put your token in it if you plan to publish
module changes. Never commit `upload.ps1` itself.

## First run

```
node l2patch.js init --server C:\path\to\l2solo
node l2patch.js init --server C:\path\to\l2solo --client C:\path\to\l2solo-client
node l2patch.js doctor
```

`init` writes `config.json` with the folder paths and is asked once. `doctor` lists every
module and how many operations it would perform, without touching anything.

## Commands

| Command | What it does |
| --- | --- |
| `init` | Ask for (or accept `--server` / `--client`) folder paths, write `config.json` |
| `status` | Per module: `absent`, `applied`, `applied-untracked`, `applied (adopted)` or `drift` |
| `apply` | Apply or repair every module that needs it |
| `apply --dry-run` | Print the exact plan, write nothing |
| `apply --only <id>` | Apply a single module |
| `apply --force` | Re-apply even when `status` reports the module healthy |
| `rollback <id>` | Revert one module, byte for byte |
| `rollback --all` | Revert every applied module, newest first |
| `adopt <id>` | Record the current state as a baseline for changes made by hand |
| `doctor` | Check configuration and module readability |

`apply` on its own is enough for the normal cycle. It re-runs a module when the journal says
so, when a file hash drifted, or when the module's own `detect()` reports that it is not in
effect — a stale payload counts as drift.

## Modules

| Order | Id | Target | What it changes |
| --- | --- | --- | --- |
| 10 | `enchant-stack` | server | Marks 30 enchant scrolls as stackable |
| 20 | `party-full-buff` | server | Adds an adaptive full buff for the whole party to the admin menu |
| 30 | `teleport-to-bot` | server | Adds `.gotobot <name>` / `.gtb <name>` |
| 40 | `bot-professions` | server | Bots know their real class and the classes they take at 40 and 76 |
| 50 | `admin-shop-supplies` | server | Adds mana potions and clan level items to Supplies > Arrows |
| 60 | `boss-teleports` | server | Adds an admin page of raid boss teleports, level 20 and up (7 level bands) |
| 70 | `ru-chat` | client | Russian chat fonts for the C4 client: four data files, no DLL |
| 80 | `clan-join-bot` | server | Adds `.clan <name>` to join any online bot into your clan |
| 90 | `ru-speech` | server | Makes bots speak Russian: chat replies, speech catalog and the launcher language |

Client-side patches use `target: "client"`; `70-ru-chat` is the first one. The
`etcitemgrp.dat` stack-counter patch is not a module yet.

## Tools

| Script | Purpose |
| --- | --- |
| `tools/gen-boss-teleports.js <server>` | Rebuilds the boss teleport pages from the server's own NPC and spawn data. Run it after an update that adds or moves raid bosses; `--min-level N` changes the cut-off (default 20) |
| `tools/fix-core.js` | One-time repair of an older `l2patch.js`: `add-file` refreshes stale payloads, rollback restores what was overwritten, `status` reports payload drift. Idempotent, `--check` to preview |
| `tools/set-clan-level.js <clan> <level>` | Set a clan's level directly in the DB (bypasses the alliance-quest path). One-time operation: `--dry-run` to preview, `--root` to override the server folder. Stop the server and back up the DB first |
| `tools/bot-plans.js [--min N] [--max N] [--csv]` | Read-only report of every bot's class and future professions (20/40/76) in a level range, using the server's own progression modules |
| `tools/verify-ru-speech.js <server>` | Checks the `ru-speech` anchors in the server sources before `apply` |

Module 60 depends on a generated payload. If `mods/60-boss-teleports/files/` is empty, run
the generator before `apply`.

## Safety model

Nothing is written without a backup. Before a file changes for the first time in a run, a
copy goes to `backups/<run>/files/<path>` and a line is appended to
`backups/<run>/manifest.txt`:

```
MODIFIED data/Items/Others/others.json <sha256 before> <sha256 after>
CREATED  mods/.../AdminPartyFullBuff.js - <sha256 after>
```

Every operation is journalled. `state.json` keeps the full operation that was applied, not
just hashes. That is what makes rollback possible. When a module is re-run, records for files
it did not touch this time are kept, so an earlier patch is not forgotten.

`add-file` is a claim about content, not a one-shot create. If the file exists but differs
from the payload, it is refreshed and backed up first. Rollback then restores the previous
bytes, or removes the file entirely when the patch created it.

Rollback verifies before it writes. For each file it checks that the current hash still
matches the `after` hash from the journal. If the file changed since the patch, rollback
refuses with `changed after this patch (drift)` instead of silently reverting someone
else's work.

Rollback restores exact bytes. JSON edits are text surgery, not `JSON.stringify`, so a
reverted file is byte-identical to the original.

`adopt` disables rollback for that module. It records the current state as a baseline, so
there is no pre-patch state to return to. Rollback reports
`REFUSED: adopted baseline, no pre-patch state recorded`.

## After a server update

```
node l2patch.js status     # which modules lost their changes
node l2patch.js apply      # repair them, one command

Get-ChildItem backups | Sort-Object Name -Descending | Select-Object -Skip 3 | Remove-Item -Recurse
```

An update usually reverts data files and deletes untracked modules. `status` reports this as
`absent` or `drift`; `apply` puts everything back in one run. A module whose anchor moved
reports `FAILED: anchor not found` — see Troubleshooting.

## Writing a module

A module is a folder under `mods/`:

```
mods/70-my-fix/
  mod.json      metadata
  edits.js      returns a list of operations; never writes files itself
  files/        optional payloads copied by add-file / copy-file
```

See `docs/mod-format.md` for the full specification.

## C4 limits worth knowing

NpcHtmlMessage is capped at 8192 characters (`src/GameServer/Network/Response/NpcHtml.js`).
A larger page is replaced by "Page is too large" and nothing else. Split long admin pages —
module 60 keeps one page per ten-level band for that reason.

Page links carry no `.html` suffix: the resolver appends it (`data/Html/` + parts[1] +
`.html`).

## Troubleshooting

`FAILED: anchor not found` — an upstream update changed the code the module hooks into. Open
`edits.js`, find the `anchor` or `find` string, and update it to match the new source.
`logs/<run>.log` records which module failed.

`status` shows `drift` — the file changed after the patch was applied, or the module's own
`detect()` says it is not in effect. `apply` repairs it. `rollback` will refuse, because
reverting would also undo whatever moved the file.

`status` shows `applied-untracked` — the marker is present but `state.json` has no record,
usually because the change was made by hand before l2patch existed. Run `apply` to record it
properly. Only run `adopt` if you accept that the module can no longer be rolled back.

Rollback fails with `did not restore to its pre-patch bytes` — another patch touched the
same region. Restore from `backups/<run>/files/` by hand, or delete `state.json` and start
over.

## Tested against

See `CHANGELOG.md` for the server revision each module set was verified on.

## Credits

l2patch was developed in collaboration with an AI assistant (DeepSeek V4.1 Flash, reachable through the AITUNNEL gateway), in a long working session with the maintainer. The assistant wrote the engine and modules, ran checks against a clone of the server, and produced the documentation; every change was reviewed and applied by the maintainer, who designed the modules and decided what the patch should do.

The bug report that led to the upstream p_damage_shield fix in L2Solo (Attack.js, BackgroundResolver.js) came out of the same session.

The tool is Apache-2.0, copyright the maintainer. L2Solo and NodeL2 are separate projects by other authors; their sources are only read, never modified or redistributed here.

## License
Apache-2.0. See LICENSE.