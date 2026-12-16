# Population Engine add-on (Atelier)

[Population Engine](https://github.com/YlenXWalker/Population-Engine) (GPL-3.0, by Louis T Steinhil) is an rAthena mod that fills maps with server-side "shells": players the map server creates itself, with no client, connection or account. Shells walk, fight monsters, sit, vend and chat, and every client draws them as ordinary players. Bifrost's own bots are different: they are scripted players that sign in like real clients. Bifrost builds the mod in only when asked, beside its own bots.

## Switches

The admin page's **Population Engine** page (`addons/population-engine/admin/population.html`) sets the shell count, chat, and the shops' number, prices, stock and equipment. Saving restarts the game server. The page writes `conf/import/bifrost_population.conf`, which `start.sh` reads at every start and checks value by value; anything wrong falls back to Bifrost's default. The mod's Arena and Companion Recruiter NPCs are not loaded (`install.sh`).

The build switches:

All are read by Compose from the environment or the checkout's `.env`:

| Setting | Values | What it does | Applies after |
| --- | --- | --- | --- |
| `BIFROST_POPULATION` | `off` (default), `on` | Builds the mod into the game server. When off, nothing of the mod is in the build. | A rebuild. `npm start` rebuilds by itself, because the image label changes (`addons/population-engine/server/population.mjs`). |
| `BIFROST_POPULATION_COUNT` | 1 to 30000 | The most shells at once (`population_engine_max_count`). Unset, `bifrost.conf` gives 2000. | A game server restart. |
| `BIFROST_RULESET` | `pre-re` (default) | Which data layer the mod gets. `re` is refused until Bifrost supports Renewal. | A rebuild. |

Shells fill in at 100 every 10 seconds after each start. At each start, `start.sh` scales the spawn profiles' targets to the chosen count, leaving room for the vendors. The mod fills its profiles in file order and opens shops only when all of them are full, so a count below the preset's 4,000 would otherwise leave later towns empty and open no shops. The vendors are the two vendor profiles in the mod's `population_vendor_pop.yml`: 18 shops on Prontera's south avenue. In game, an administrator can use `@populate` (see `doc/population_engine.txt` in the patch).

## What is here

- `population-engine.patch`: the mod's own files, unedited, cut against `RATHENA_REF` by `cut.sh`. `cut.sh` leaves out what would break Bifrost and says why:
  - the mod's `PACKETVER 20250716` override,
  - its server's import files, including a Renewal `job_stats.yml`,
  - Windows project files, tools and CI.
- `install.sh`: run by `rathena/Dockerfile` before rAthena compiles, only when the switch is on. It applies the patch, then picks the data layer:
  - **Renewal**: the mod's own databases as shipped. It keeps Renewal and third jobs, and its Footers import `db/re/` in Renewal mode. Never edited.
  - **Pre-Renewal**: the mod's `prerenewal_4000` preset replaces its engine, spawn and pvp files, as the preset's README says to do.
  - **Bifrost's changes for a ruleset**: `pre-re/population_*.yml` or `re/population_*.yml` in this folder, installed as `db/import/population_*.yml`, which load last. Add a folder when there is something to change.
- `start.sh`: run by `rathena/start.sh` at every start, only in a server built with the mod. It:
  - loads the mod's settings, then `bifrost.conf`, then `BIFROST_POPULATION_COUNT`;
  - makes the mod's `cp_population_stats` table.
- `bifrost.conf`: Bifrost's settings for the mod.

## Bifrost's bots and shells

Bifrost's bots tell each other from humans by name. Shells have account ids from 95,000,000 to 99,999,999, which the mod reserves. `addons/population-engine/server/population.mjs` adds a shell's name to the bots' list of names as soon as a bot sees it. So bots do not greet shells, answer their chat, follow them as party leaders, remember them, or keep a map at full speed for them.

## Known costs and gaps

- rAthena runs monster AI at full rate near every player, and shells count as players. The mod limits only its own shells' thinking, so many shells cost the single-threaded map server CPU. Keep the count modest and watch the map server.
- Shells are not in the character table: the admin page's online count leaves them out, while `@who` counts them.
- The mod's own data is shared with Renewal. Bifrost's `pre-re/` layer fixes it for Pre-Renewal; each file's opening comment says what changed and why:
  - gear sets: no Eden Group or Renewal gear, nothing above the shells' levels, instruments for Bards and whips for Dancers;
  - skill rules: Pre-Renewal skill trees, levels and statuses;
  - vendors: on Prontera's south avenue in place of the unreachable `prt_mk`.
- Shells skip skills' weapon and item requirements (the mod's change to `skill.cpp`), so Gemstones are never used up. Knights carry both swords and spears, and their rules use the skills of both.

## The town layout

`town-layout.json` says how many shells stand in each town and which classes they are.

The mod keeps one profile per class: its profile database is keyed by job, and the last profile to name a job owns it. So a town can't get its own copies of the preset's profiles. Copies take the classes away from each other, and most spawn entries then find no classes and stay empty; Bifrost tried it. Instead, Bifrost's patch to the mod, `bifrost-population.patch`, adds `TownShells` to a spawn entry. It's a map of town to shell count, so one profile can put 66 first-job shells in Prontera and 6 in Comodo.

`towns.mjs` gives every preset profile its share of each town:
- A town's "general" mix follows the preset's own proportions for towns.
- A town's named profiles add their share on top, for example Amatsu's Ninjas.
- A profile's classes come together. For example, the Taekwon profile is Taekwon, Star Gladiator and Soul Linker alike.

`towns.mjs` writes `pre-re/population_spawn.yml`. At start, `start.sh` takes those shells from the shell count first, so town counts are fixed. Only fields and dungeons scale into what is left.

To change the layout, edit `town-layout.json`, then run on an rAthena tree at `RATHENA_REF` with the patch applied:

```
node rathena/addons/population-engine/towns.mjs <rathena-tree>
node rathena/addons/population-engine/check.mjs <rathena-tree>
```

The change reaches the game server on the next rebuild. `addons/population-engine/test/population-towns.test.mjs` fails if the generated file no longer matches `town-layout.json`. If `population-engine.patch` is ever re-cut, check that `bifrost-population.patch` still applies after it.

## Checking the data

`check.mjs` checks the mod's data as Bifrost installs it against Pre-Renewal's own databases. It reports:
- items that don't exist, or are in the wrong slot;
- items a job cannot wear, or that need a higher level than the shells have;
- skills that don't exist or aren't in the job's tree;
- maps that don't exist, and vendors placed where players can't go.

Run it after changing anything in `pre-re/` or re-cutting the patch, on an rAthena tree at `RATHENA_REF` with the patch applied (the tree `cut.sh` fetched works once the patch is applied to it):

```
node rathena/addons/population-engine/check.mjs <rathena-tree>
```

It should end with no errors and no warnings. Its info lines list rules for third jobs, which never run on Pre-Renewal.

## Updating or removing

- **New mod commit, or a new `RATHENA_REF`:** run `bash rathena/addons/population-engine/cut.sh <mod-commit>`, then check `git diff --stat`. `addons/population-engine/test/population.test.mjs` fails while the patch names an older `RATHENA_REF`.
- **Removing it:**
  1. Delete this folder and `addons/population-engine/server/population.mjs` with its test.
  2. Delete the lines marked "Population Engine" in `rathena/Dockerfile`, `rathena/start.sh`, `compose.yml`, `scripts/host.mjs` and `server/bots.mjs`.
  
  Each of those lines already does nothing when the switch is off.
