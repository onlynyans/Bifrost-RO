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

- **Turn it on:** add `BIFROST_POPULATION=on` to `.env`, then `npm start`. Shells fill in at 100 every 10 seconds.
- **Turn it off:** set `BIFROST_POPULATION=off` (or delete the line), then `npm start`.
- **Remove it:**
  1. Delete every file under **Added**.
  2. Undo the lines marked "Population Engine" in the files under **Changed**.
  
  The second test-world slot is part of this change too. Remove its lines in `scripts/fork/test-world.mjs` and its test only if you want slot 2 gone.
- **Costs:** every shell counts as a player, so the monsters near it think at full rate. Many shells cost the single-threaded map server CPU, so start with a few hundred and watch it.
- **Known gaps:**
  - On Pre-Renewal, some of the mod's gear sets name Renewal-only items (Eden Group gear, novice weapons). The mod skips them with errors in the game server's log, so some shells wear less.
  - Shells don't appear in the admin page's online count, but `@who` lists them.
  - `@populate stop` stops the mod until the next restart.

## Added

- `rathena/addons/population-engine/population-engine.patch`: the mod's own source and data, unedited, cut against `RATHENA_REF`.
- `rathena/addons/population-engine/cut.sh`: makes the patch from the mod's repository and leaves out what would break Bifrost.
- `rathena/addons/population-engine/install.sh`: run by the Dockerfile when the switch is on. It applies the patch and picks the Pre-Renewal or Renewal data layer.
- `rathena/addons/population-engine/start.sh`: run by `rathena/start.sh` at each start. It loads the mod's settings and the shell count, and makes its stats table.
- `rathena/addons/population-engine/bifrost.conf`: Bifrost's settings for the mod.
- `rathena/addons/population-engine/README.md`: how the add-on works, how to update the patch, how to remove it.
- `rathena/addons/population-engine/.gitattributes`: keeps the patch byte for byte on Windows checkouts.
- `server/fork/population.mjs`: reads the switches for the launcher, and adds shells to the bots' names.
- `server/fork/test/fork-population.test.mjs`: the add-on's tests.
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
