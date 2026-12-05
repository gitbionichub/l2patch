# Changelog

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
