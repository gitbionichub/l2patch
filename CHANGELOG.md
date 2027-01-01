# Changelog

## 2027-01-01 — server `a09aef1`

**Modules**

- `60-boss-teleports` — the 40-49 page no longer lists plain monsters and epic
  guards. Dropped: `Premo` (12060), `Validus` (12057), `Dicor` (12056) and
  `Perum` (12059), the oversized Cruma Tower mobs that `npcs.json` marks
  `kind: "Boss"` without a `raidBoss` flag, plus `Susceptor` (12058), an add of
  Core, and `Raikel` (12170), `Riba` (12172), `Riba Iren` (12173), the adds of
  Orfen. 191 bosses in 7 bands become 183; the 40-49 band drops from 41 to 33
  and the menu count follows. The other pages are byte-identical.

**Tools**

- `tools/gen-boss-teleports.js` — selects by `template.raidBoss` / `grandBoss`
  instead of `kind`, drops every id that carries `grandBossOwnerId`, and reads
  the `npcs` list of `c4_grand_bosses.json` so the epic bosses stay in. Name and
  level still come from the first record in `NPC_FILES` order, so every
  surviving line keeps its position and its label. `EXTRA` holds the epics this
  build ships without any flag.

**Found in this build**

- `kind: "Boss"` is a size flag, not a boss flag: 12056-12060 and 12170-12173
  are ordinary monsters rendered large in Cruma Tower and Orfen's lair, which is
  why 8 of the 41 entries in the 40-49 band were not bosses.
- `Orfen's Handmaiden` (10420) is a raid boss in its own right in
  `data/Npcs/c4_raid_bosses.json` and stays on the page. The look-alike
  `Handmaiden Of Orfen` (717) is an unrelated level-48 monster. `Premo Prime`
  (10394, level 38) is the only raid boss whose name contains "Premo".

## 2026-12-29 — server `c31c7c0`

**Modules**

- `90-ru-speech` — bots speak Russian. Adds `ru` to `BotDialogueStyle.js`,
  registers the `speech/ru.json` catalog plus Russian command aliases and the
  `ru-RU` locale in `BotSpeechLanguage.js`, adds `ru` to the launcher language
  list (`config.cjs`, `renderer/app.js`), and writes `speechLanguage = ru` under
  `[BotPopulation]` in `config/local.ini`. Eight operations; `files/ru.json`
  (1059 keys) is copied before the code hooks because `BotSpeechLanguage.js`
  requires it at load time.

**Tools**

- `tools/verify-ru-speech.js` — checks the `ru-speech` anchors against the
  current server sources before `apply`.

**Found in this build**

- `BotSpeechLanguage.js` falls back to English for a missing key, so a partial
  `ru.json` is safe, but the file must exist before the module loads.
- The launcher test `launcher/test/core.test.cjs` pins the language list to
  `['en','pt','fr','es']`; adding `ru` makes it fail. Expected, cosmetic.
- The upstream `pt.json` catalog contains machine-translation errors
  (`I don't know the count.` → `Não conheço o conde.`), so the Russian catalog
  was translated from the English keys instead.

## 2026-12-26 — server `c31c7c0`

**Modules**

- `80-clan-join-bot` — adds `.clan <name>` command to join any online bot into your clan.
  The bot must be visible (hot) via `.gotobot` first. Static shopkeepers are excluded
  with a friendly error. The bot is accepted automatically (no manual response needed).
  This module reuses the existing clan invite pipeline (`ClanInviteService.accept`) and
  integrates with the clan leader's invite privilege (`CP_CL_JOIN_CLAN`).
- `60-boss-teleports` — extended from level 50+ to level 20+. Regenerated the pages with
  `tools/gen-boss-teleports.js --min-level 20`: now 191 bosses across 7 level bands
  (20-29, 30-39, 40-49, 50-59, 60-69, 70-79, 80+) instead of 95 across 4. The 50+ pages
  are byte-identical to before. The generator default `--min-level` is now 20 so a plain
  re-run keeps the full set.

**Found in this build**

- `.clan` command hook in `Speak.js` inserted before `.botstatus`.
- `BotClanJoin.js` bypass handler added to `World/Generics/NpcBypasses/`.

**Tools**

- `tools/set-clan-level.js` — set a clan's level directly in the DB, bypassing the
  alliance-quest path (quest stage + 1 400 000 SP + item 3874). Resolves the server root
  from `config.json` (or `--root`), looks up the clan by name or id, and writes
  `UPDATE clans SET level = ? WHERE id = ?`. One-time operation, not part of the apply
  cycle: `--dry-run` previews, the server should be stopped and the DB backed up before a
  real write. Note: `clans.level` is `notnull`, so this is the only direct lever — the
  standard path's three conditions are not enforced by the column.

## 2026-12-20 — server `c31c7c0`

**Provenance**

- l2patch and its seven modules were written in one working session between the
  maintainer and an AI assistant (DeepSeek V4.1 Flash via AITUNNEL). The
  assistant produced the engine, modules, tooling and documentation; the
  maintainer reviewed and applied every change and set the scope of each module.
  The build-specific findings listed below (NpcHtml 8192-character cap,
  `admin-teleport` being a bypass rather than a chat command,
  `playerWarehouseSlots` silently capped at 1000, `bot_life_state` carrying no
  `classId`) came out of the same session and are the reason several modules look
  the way they do.

**Modules**

- `70-ru-chat` — first client-target module. Ships `localization.ini`,
  `smallfont-r.gly`, `largefont-r.gly` and `systextures/L2Font-r.utx`. The ini
  keeps its English slot and points it at `L2Font-r.*`; logos, the minimap and
  the world map stay on `L2Font-e.*`. No DLL, so the client keeps its stock input
  path: Cyrillic renders, typing depends on the glyph tables matching the
  keyboard codes. Verified: byte-exact payload transfer, byte-exact rollback of
  the binary `.utx` too.

**Known core limitation**

- `add-file` writes a new file through `payload.toString('utf8')`, so creating a
  file from a binary payload would corrupt it. `copy-file` is safe and handles
  both create and replace, which is why the client module uses only `copy-file`.
  
## 2026-12-09 — server `c31c7c0`

**Core**

- `add-file` is a content claim, not a one-shot create: a payload that differs
  from the file on disk refreshes it, with a backup taken first.
- Rollback of `add-file` / `copy-file` restores the original bytes when the file
  predated the patch, and removes it when the patch created it.
- A module whose own `detect()` reports "not in effect" is now `drift`, so a
  plain `apply` repairs it without `--force`.
- Re-running a module merges its journal instead of replacing it: records for
  files it did not touch this run are kept, and replaced records inherit
  `originRunId` so rollback still finds the true original.

**Modules**

- `60-boss-teleports` — admin page of raid boss teleports, level 50 and up.
  95 bosses in four ten-level bands. Split across pages because C4 caps
  NpcHtmlMessage at 8192 characters.

**Tools**

- `tools/gen-boss-teleports.js` — rebuilds the pages from the server's NPC and
  spawn data. Join key is `spawn.selfId === npc.selfId`; grand bosses come from
  `c4_raid_bosses.json → locations`.
- `tools/fix-core.js` — applies the four core fixes above to an older
  `l2patch.js`. Idempotent, `--check` to preview.

**Found in this build**

- Page links carry no `.html` suffix: the resolver appends it.
- `-h` in a bypass is stripped by the client, not the server.
- `playerWarehouseSlots` above 1000 silently falls back to 300.
- `ClanAllianceRepository.raisePlayerClanToFour` needs 1 400 000 SP, item 3874,
  and a `clan_alliance_quests` row with `stage: "completed"` — the item alone is
  not enough, and the error message does not say which condition failed.

Server revisions refer to commits in [pmbstyle/L2Solo](https://github.com/pmbstyle/L2Solo).

## 2026-12-05 — server c31c7c0

Core:

- `state.json` now stores the full operation, not only hashes. Rollback works again.
- Drift detection compares the last `after` hash per file, so a module with many operations on one file no longer reports false drift right after `apply`.
- `json-array-append` and `json-flag` edit text instead of re-serialising JSON, so rollback is byte-exact.
- `json-flag` reads its path from `op.path` instead of assuming `etc.stackable`.
- `adopt` marks the module and rollback refuses it explicitly.
- `rollback --all` accepts the flag in any position.
- Run ids include milliseconds, so a dry run no longer overwrites an apply log.
- `node --check` failures revert the file instead of leaving it half-written.
- Empty directories created by `add-file` are pruned on rollback.

Modules:

- `enchant-stack` — re-applied; the update restored `stackable: false` on all 30 scrolls.
- `party-full-buff` — button re-added to `data/Html/Admin/main.html`.
- `teleport-to-bot` — `.gtb` alias and `.gotobot` handler re-added to `Speak.js`.
- `bot-professions` — re-applied to all four AI files.
- `admin-mana-potions` — creates the `supply-potions` category; the shop had none.

Repository:

- Restored the payload files and `.gitignore` deleted by an over-eager mirror upload.
- Added README, module format documentation and this changelog.

## 2026-11-27 — first version

Initial tool written against the same server revision: five modules, text-level operations, per-run backups and a manifest. Rollback was not functional in this version.

## Upstream bugs found while building this

- `Attack.js` applies `p_damage_shield` (Boss Reflect Damage) to all damage types, including magic and skills. Retail applies it only to a plain melee swing; magic has its own stat and bows reflect nothing. The same over-application exists on the cold path in `BackgroundResolver.js`. Reported separately.