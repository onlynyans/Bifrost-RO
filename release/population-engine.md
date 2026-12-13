# Population Engine add-on

Marker: `Population Engine`

**Status:** in development on the `population-engine` branch; not merged into `mine` and not released.

Builds the [Population Engine](https://github.com/YlenXWalker/Population-Engine) mod (GPL-3.0, by Louis T Steinhil) into the game server. It fills maps with "shells": players the map server creates itself, with no client, connection or account. They walk, fight, sit, vend and chat, and every client draws them as ordinary players. Bifrost's own bots keep running beside them, unchanged, and treat shells as bots, not humans. It also adds a second test-world slot, so this can be tried beside another test world.

## For hosts

Off by default. With it off, the game server is built exactly as before.

| Setting (environment or `.env`) | Values | Takes effect after |
| --- | --- | --- |
| `BIFROST_POPULATION` | `off` (default) or `on` | The next `npm start`, which rebuilds the game server (5 to 10 minutes) |
| `BIFROST_POPULATION_COUNT` | 1 to 30000; unset means 1000 | A game server restart |
| `BIFROST_RULESET` | `pre-re` (the only value Bifrost supports today) | A rebuild |

- **Turn it on:** add `BIFROST_POPULATION=on` to `.env`, then `npm start`. Shells fill in at 100 every 10 seconds. The mod's Pre-Renewal preset aims at 4,000. At each start, Bifrost scales every spawn profile to the count you chose, keeping each profile's share and leaving room for the vendors. Without that, the first profiles in the file would take every shell, Prontera would stay empty and no shop would open.
- **Turn it off:** set `BIFROST_POPULATION=off` (or delete the line), then `npm start`.
- **Remove it:**
  1. Delete every file under **Added**.
  2. Undo the lines marked "Population Engine" in the files under **Changed**.
  
  The second test-world slot is part of this change too. Remove its lines in `scripts/fork/test-world.mjs` and its test only if you want slot 2 gone.
- **Costs:** every shell counts as a player, so the monsters near it think at full rate. Many shells cost the single-threaded map server CPU, so start with a few hundred and watch it.
- **Known gaps:**
  - Shells skip skills' weapon and item requirements (the mod's design), so they never use up Gemstones. Knights carry both swords and spears.
  - Vendor shells sell field and dungeon drops in huge amounts (thousands of each) at low prices, and their stock never runs out. That will move Bifrost's economy, so decide whether shops should sell at all before playing with it for real.
- **Measured:** each shell takes about 231 KB of the map server's memory. The mod's own `@populate stats` showed 218 MB for 943 shells. The mod's docs claim 70–110 KB.
  - Shells don't appear in the admin page's online count, but `@who` lists them.
  - `@populate stop` stops the mod until the next restart.

## Added

- `rathena/addons/population-engine/population-engine.patch`: the mod's own source and data, unedited, cut against `RATHENA_REF`.
- `rathena/addons/population-engine/cut.sh`: makes the patch from the mod's repository and leaves out what would break Bifrost.
- `rathena/addons/population-engine/install.sh`: run by the Dockerfile when the switch is on. It applies the patch and picks the Pre-Renewal or Renewal data layer.
- `rathena/addons/population-engine/start.sh`: run by `rathena/start.sh` at each start. It loads the mod's settings and the shell count, scales the spawn targets to that count, and makes the mod's stats table.
- `rathena/addons/population-engine/bifrost.conf`: Bifrost's settings for the mod.
- `rathena/addons/population-engine/README.md`: how the add-on works, how to update the patch, how to remove it.
- `rathena/addons/population-engine/.gitattributes`: keeps the patch byte for byte on Windows checkouts.
- `server/fork/population.mjs`: reads the switches for the launcher, and adds shells to the bots' names.
- `rathena/addons/population-engine/check.mjs`: checks the mod's data against Pre-Renewal's own databases: items, slots, who can wear what, levels, skills, maps and vendors.
- `rathena/addons/population-engine/pre-re/population_gear_sets.yml`: Bifrost's Pre-Renewal gear sets. They replace the mod's Eden Group and Renewal gear, add sets of Bifrost's own for first jobs and Super Novices, and give Bards instruments and Dancers whips.
- `rathena/addons/population-engine/pre-re/population_engine.yml`: the preset's profiles that need new gear sets, copied whole with only their job-to-set mapping changed.
- `rathena/addons/population-engine/pre-re/population_pvp.yml`: the same for the arena profile that has Clowns and Gypsies.
- `rathena/addons/population-engine/pre-re/population_skill_db.yml`: skill rules fixed for Pre-Renewal skill trees, levels and statuses.
- `rathena/addons/population-engine/pre-re/population_vendors.yml`: vendor shells moved to Prontera's south avenue (the mod put them on `prt_mk`, which no player can reach), at most 44 of them, and two items under their Pre-Renewal names.
- `server/fork/test/fork-population.test.mjs`: the add-on's tests.
- `server/fork/test/fork-population-check.test.mjs`: tests for `check.mjs` on a small made-up rAthena tree.
- `server/fork/test/fork-population-qa.test.mjs`: tests for the QA tools' pure helpers, including the guard that keeps them on slot 2.
- `server/fork/test/fork-population-live.test.mjs`: the live protocol test against a running slot 2 world. It skips unless `BIFROST_POPULATION_LIVE` is set.
- `scripts/fork/population-qa.mjs`: helpers shared by the live test and the benchmark.
- `scripts/fork/population-live.mjs`: signs a client in to slot 2, makes test accounts there and runs read-only SQL in slot 2's database.
- `scripts/fork/population-bench.mjs`: the benchmark (`check`, `db-check`, `sample`, `run`, `soak`). It runs only against slot 2 and refuses the host's world.
- `docs/population-engine-qa.md`: the QA and benchmark plan: risks ranked, how each is tested, pass lines, and the commands.
- `server/fork/test/fork-release.test.mjs`: checks that the files in `release/` list every file of their feature.
- `release/README.md`: what this folder is and how to keep it current.
- `release/population-engine.md`: this file.

## Changed

- `rathena/Dockerfile`: the `BIFROST_RULESET` and `BIFROST_POPULATION` build arguments; `install.sh` runs before rAthena compiles, only when on, and the ruleset sets `--enable-prere`.
- `rathena/start.sh`: runs the add-on's start step when the server was built with it.
- `compose.yml`: passes the two build switches and `BIFROST_POPULATION_COUNT` to the game server.
- `scripts/host.mjs`: labels the game image by the switches, so turning the mod on or off rebuilds it.
- `server/bots.mjs`: every bot event first adds any shell it names to the bots' names.
- `scripts/fork/test-world.mjs`: the second test-world slot (`--slot 2`, its own project and ports).
- `server/fork/test/fork-test-world.test.mjs`: tests for the second slot.
- `README.md`: the fork's feature list names the add-on and points to `release/`.
- `AGENTS.md`: tells agents to keep `release/` current.
