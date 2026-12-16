# Population Engine add-on

Marker: `Population Engine`

**Status:** in development on the `population-engine` branch; not merged into `mine` and not released.

Builds the [Population Engine](https://github.com/YlenXWalker/Population-Engine) mod (GPL-3.0, by Louis T Steinhil) into the game server. It fills maps with "shells": players the map server creates itself, with no client, connection or account. They walk, fight, sit, vend and chat, and every client draws them as ordinary players. Bifrost's own bots keep running beside them, unchanged, and treat shells as bots, not humans. It also adds a second test-world slot, so this can be tried beside another test world.

## For hosts

Off by default. With it off, the game server is built exactly as before. This was checked on 2026-12-14: no trace of the mod in the image, the same game files as the host's own world, and all nine live player tests passing (`addons/population-engine/qa.md`, R9). Turning it off later needs no wipe: shells are never saved, so nothing of theirs is left in the database.

| Setting (environment or `.env`) | Values | Takes effect after |
| --- | --- | --- |
| `BIFROST_POPULATION` | `off` (default) or `on` | The next `npm start`, which rebuilds the game server (5 to 10 minutes) |
| `BIFROST_POPULATION_COUNT` | 1 to 30000; unset means 2000 | A game server restart |
| `BIFROST_RULESET` | `pre-re` (the only value Bifrost supports today) | A rebuild |

- **Count it:** `node addons/population-engine/scripts/headcount.mjs`, run from the checkout you start the world from, prints each town's bots, shells, both together, and people. "People" is every other signed-in character, including Bifrost's spectator cameras. The first run makes its own account (saved in `.bifrost/headcount.json`).
- **Tune it:** the admin page's **Population Engine** link opens a page with seven settings: shells at most, shells chat, shells open shops, number of shops, shop prices (percent of the NPC sell price), most of one item in a shop, and whether dungeon shops sell equipment. Saving restarts the game server, which signs out everyone online. The page's shell count wins over `BIFROST_POPULATION_COUNT`. Bifrost's defaults: 18 shops at 200% (the NPC shops' own price), at most 50 of each item, no equipment, chat on. The mod's own 130–160% prices undercut the NPC shops, and its stock of up to 30,000 never ran out.
- **Town layout:** Bifrost decides how many shells stand in each town, and which classes, in `rathena/addons/population-engine/town-layout.json`:
  - Prontera 300;
  - Izlude, Alberta, Payon and Louyang 100 each;
  - Amatsu 80 (half Ninjas) and Lighthalzen 80;
  - Geffen, Lutie, Al De Baran, Gonryun (half the Taekwon family: Taekwon, Star Gladiator and Soul Linker) and Juno (mostly transcendent) 50 each;
  - Comodo and Hugel 30 each;
  - Morroc, Umbala and Niflheim 11 each, and the novice training grounds 48.
  
  That is 1,251 shells in towns. Fields and dungeons share what the shell count leaves after the towns and the 18 shops: about 730 at the default 2,000. Below about 1,270, fields and dungeons get none, and the game server's log says so. To change the layout, edit `town-layout.json`, run `towns.mjs` (its README section says how), and rebuild.
- **Not loaded:** the mod's Arena (shells fighting players on a PvP map) and Companion Recruiter (shells joining a player's party). They are its riskiest parts. A shell still answers a whisper about parties by pointing to the recruiter, which is the mod's own C++ text.
- **Turn it on:** add `BIFROST_POPULATION=on` to `.env`, then `npm start`. Shells fill in at 100 every 10 seconds. The mod's Pre-Renewal preset aims at 4,000. At each start, Bifrost scales every spawn profile to the count you chose, keeping each profile's share and leaving room for the vendors. Without that, the first profiles in the file would take every shell, Prontera would stay empty and no shop would open.
- **Turn it off:** set `BIFROST_POPULATION=off` (or delete the line), then `npm start`.
- **Remove it:**
  1. Delete every file under **Added**.
  2. Undo the lines marked "Population Engine" in the files under **Changed**.
  
  The second test-world slot is part of this change too. Remove its lines in `addons/atelier/scripts/test-world.mjs` and its test only if you want slot 2 gone.
- **Costs:** every shell counts as a player, so the monsters near it think at full rate. Many shells cost the single-threaded map server CPU, so start with a few hundred and watch it.
- **Known gaps:**
  - Shells skip skills' weapon and item requirements (the mod's design), so they never use up Gemstones. Knights carry both swords and spears.
  - Shop stock that sells out comes back only when the game server restarts.
- **Measured** (`addons/population-engine/qa.md`, Results): 1000 shells cost the map server about 10% of one core and 620 MB; 2000 cost 16% and 850 MB; 4000 cost 27% and 1.3 GB. No crashes and no shell rows in the database at any count, and a one-hour soak at 1000 shells held its memory flat (16 KB a minute) with no errors. Each shell takes about 240 KB, not the 70–110 KB the mod's docs claim. Recommended daily count: 1000 to 2000.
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
- `addons/population-engine/server/population.mjs`: reads the switches for the launcher, and adds shells to the bots' names.
- `addons/population-engine/admin/population-actions.mjs`: the tuner's settings, their limits, the file it writes into the game container, its sync at host start, and the page's two actions.
- `addons/population-engine/admin/population.html`: the admin page's Population Engine page, a draft until the interface rework.
- `addons/population-engine/admin/population.js`: fills that page from the tuner's actions and saves it.
- `addons/population-engine/admin/population-pages.mjs`: the list of those two files, for the admin server.
- `addons/population-engine/test/population-tuner.test.mjs`: tests for the tuner, using a fake docker.
- `rathena/addons/population-engine/check.mjs`: checks the mod's data against Pre-Renewal's own databases: items, slots, who can wear what, levels, skills, maps and vendors.
- `rathena/addons/population-engine/pre-re/population_gear_sets.yml`: Bifrost's Pre-Renewal gear sets. They replace the mod's Eden Group and Renewal gear, add sets of Bifrost's own for first jobs and Super Novices, and give Bards instruments and Dancers whips.
- `rathena/addons/population-engine/pre-re/population_engine.yml`: the preset's profiles that need new gear sets, copied whole with only their job-to-set mapping changed.
- `rathena/addons/population-engine/pre-re/population_pvp.yml`: the same for the arena profile that has Clowns and Gypsies.
- `rathena/addons/population-engine/pre-re/population_skill_db.yml`: skill rules fixed for Pre-Renewal skill trees, levels and statuses.
- `rathena/addons/population-engine/town-layout.json`: Bifrost's town layout: each town's shell count and class mix.
- `rathena/addons/population-engine/towns.mjs`: makes the spawn file from `town-layout.json`, giving each preset profile its share of every town.
- `rathena/addons/population-engine/bifrost-population.patch`: Bifrost's own change to the mod, applied after it. It adds `TownShells`, which gives each of a spawn profile's towns its own shell count.
- `rathena/addons/population-engine/pre-re/population_spawn.yml`: the town layout's spawn entries, made by `towns.mjs`. Each preset profile gets `TownShells` with its count for every town, and town counts are fixed.
- `addons/population-engine/test/population-towns.test.mjs`: tests for the town layout and its generated files.
- `rathena/addons/population-engine/pre-re/population_vendors.yml`: vendor shells moved to Prontera's south avenue (the mod put them on `prt_mk`, which no player can reach), at most 44 of them, and two items under their Pre-Renewal names.
- `addons/population-engine/test/population.test.mjs`: the add-on's tests.
- `addons/population-engine/test/population-check.test.mjs`: tests for `check.mjs` on a small made-up rAthena tree.
- `addons/population-engine/test/population-qa.test.mjs`: tests for the QA tools' pure helpers, including the guard that keeps them on slot 2.
- `addons/population-engine/test/population-live.test.mjs`: the live protocol test against a running slot 2 world. It skips unless `BIFROST_POPULATION_LIVE` is set.
- `addons/population-engine/scripts/population-qa.mjs`: helpers shared by the live test and the benchmark.
- `addons/population-engine/scripts/population-live.mjs`: signs a client in to slot 2, makes test accounts there and runs read-only SQL in slot 2's database.
- `addons/population-engine/scripts/headcount.mjs`: a headcount of every town in the running world, counting bots, shells, both together, and people (`node addons/population-engine/scripts/headcount.mjs`). It signs in a hidden character of its own, which has administrator rights only while it counts.
- `addons/population-engine/test/headcount.test.mjs`: tests for the headcount's sorting and table.
- `addons/population-engine/scripts/population-bench.mjs`: the benchmark (`check`, `db-check`, `sample`, `run`, `soak`). It runs only against slot 2 and refuses the host's world.
- `addons/population-engine/qa.md`: the QA and benchmark plan: risks ranked, how each is tested, pass lines, and the commands.
- `addons/atelier/test/release.test.mjs`: checks that the files in `release/` list every file of their feature.
- `addons/README.md`: what this folder is and how to keep it current.
- `addons/population-engine/release.md`: this file.

## Changed

- `rathena/Dockerfile`: the `BIFROST_RULESET` and `BIFROST_POPULATION` build arguments; `install.sh` runs before rAthena compiles, only when on, and the ruleset sets `--enable-prere`.
- `rathena/start.sh`: runs the add-on's start step when the server was built with it.
- `compose.yml`: passes the two build switches and `BIFROST_POPULATION_COUNT` to the game server.
- `scripts/host.mjs`: labels the game image by the switches, so turning the mod on or off rebuilds it. It also wraps the admin actions for the tuner page and puts the tuner's saved settings into the game container at start.
- `server/admin-ui/admin.js`: one line that links the Population Engine page, shown only when the fork serves it.
- `server/admin.mjs`: one marked line that adds the Population Engine page's two files to the pages the admin server sends, and fails open.
- `addons/atelier/test/talk-page.test.mjs`: the fork's page list now holds the tuner's files.
- `client/test/rathena.test.mjs`: with `BIFROST_RATHENA_PORTS` set, the live player tests run against a test world's ports. That is how the switched-off build was tested. Unset, the tests run as before.
- `server/bots.mjs`: every bot event first adds any shell it names to the bots' names.
- `addons/atelier/scripts/test-world.mjs`: the second test-world slot (`--slot 2`, its own project and ports).
- `addons/atelier/test/test-world.test.mjs`: tests for the second slot.
- `README.md`: the fork's feature list names the add-on and points to `release/`.
- `AGENTS.md`: tells agents to keep `release/` current.
