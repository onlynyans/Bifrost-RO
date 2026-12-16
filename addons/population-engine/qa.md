# Population Engine: QA and benchmark plan

The Population Engine add-on (`addons/population-engine/release.md`, `rathena/addons/population-engine/README.md`) builds a third-party rAthena mod into Bifrost's game server when `BIFROST_POPULATION=on`. The mod makes "shells": players the map server creates itself, with no client, no socket (their fd is 0) and no account row, ids 95,000,000 to 99,999,999. They walk, fight, vend, chat and respawn, and rAthena treats them as players. That last part is what makes the add-on risky, because every rAthena code path that assumes a player has a client and a database row can now meet one that has neither.

This plan says what can go wrong, ranked, how each risk is tested, what passing means and what is left out. The tools it names are written but have not been run against a live server yet. The host runs each live step when ready.

## Ground rules for every run

- **Live runs use the second test-world slot only**: Compose project `bifrost-test-2`, game ports 26900, 26121 and 25121, page 28099, admin page 28100 (`node addons/atelier/scripts/test-world.mjs start --slot 2 --bots N`, with `BIFROST_POPULATION=on`).
- **The host's world is never touched**: project `bifrost`, ports 6900, 6121, 5121, 8099 and 8100. No QA tool names that project. Each tool checks its target first and refuses to go on otherwise (`targetProblems` in `addons/population-engine/scripts/population-qa.mjs`, `slot2World` in `addons/population-engine/scripts/population-live.mjs`).
- Test accounts get administrator rights (group 99) only while a run needs `@commands`, and are set back to 0 at its end (AGENTS.md).
- Results, logs and films go in `recordings/`, which git ignores.

## Tools

| Tool | What it is | Touches a server? |
| --- | --- | --- |
| `addons/population-engine/scripts/population-qa.mjs` | Pure helpers. The slot-2 guard, plus readers for `@populate status/stats/timing`, `@who3`, `docker stats`, `/proc`, process lists and the game log, a read-only database scan for shell ids, and the benchmark arithmetic and report. | No |
| `addons/population-engine/test/population-qa.test.mjs` | Unit tests for those helpers, run on synthetic text. Part of `npm test`. | No |
| `addons/population-engine/scripts/population-live.mjs` | Shared live helpers: proves slot 2, runs SQL in `bifrost-test-2-db-1`, makes slot-2 accounts, and plays a character through slot 2's own bridge with the client's `GameSession`. | Slot 2 only |
| `addons/population-engine/test/population-live.test.mjs` | The live protocol test, L1 to L8 below. It skips unless `BIFROST_POPULATION_LIVE` is set. | Slot 2 only |
| `addons/population-engine/scripts/population-bench.mjs` | The benchmark and soak run: `check`, `db-check`, `sample`, `run` and `soak`. Every command needs `--slot 2`. | Slot 2 only. `run` and `soak --count` recreate slot 2's game container. |

## Risks, ranked

Each risk is ranked by how bad the outcome is, times how likely it looks from reading the patch.

### R1. The game server crashes or corrupts memory (critical)

The mod adds about 13,000 lines of C++ to the map server. It changes `clif.cpp`, `party.cpp`, `pc.cpp`, `unit.cpp`, `status.cpp`, `skill.cpp`, `battle.cpp`, `vending.cpp`, `chrif.cpp` and `intif.cpp`. The paths most likely to break:

- **Packets to fd 0.** Every packet rAthena sends to a shell goes to fd 0, the "vacuum" session rAthena keeps for clients that have gone. **Checked at `RATHENA_REF` (2026-12-13): the buffer cannot grow.**
  - `session_isValid` needs `fd > 0` (`src/common/socket.cpp:1628`), so `WFIFOSET(0, len)` returns before it adds anything to `wdata_size` (`socket.cpp:827`).
  - `WFIFOHEAD` skips its reallocation for fd 0 (`socket.hpp:31`).
  - So every packet to a shell is written at the start of session 0's buffer and overwritten by the next one; the soak only needs to confirm this.
  
  **The remaining edge:** one packet larger than session 0's buffer would write past it, because nothing grows that buffer. The buffer is `WFIFO_SIZE`, made by `create_session(0, ...)` in `socket_init`. Upstream's autotraders live with the same edge. Shells hold about ten items, so their inventory and vending packets are small. Treat any crash right after a shell is created, equips gear or opens a shop as a sign of this edge.
- **The trade hang.** A trade request to a shell sets `trade_partner` on both sides, and the shell never answers.
- Companions joining a real party (`party_add_population_member`, `population_engine_restore_party`), then the leader logging out, leaving or changing map.
- Shells killed by players, respawning, or being freed by `@populate stop` while timers still point at them.
- Arena shells (`population_arena_start`) that attack real players.
- Shutting the server down while shells are alive (`do_final_population_engine`).

| Test | How | Pass |
| --- | --- | --- |
| Offline, with an rAthena tree | Clone rAthena at `RATHENA_REF` and apply the patch. Read `socket.cpp` (session 0 and `WFIFOSET`), `trade.cpp` (`trade_traderequest`, `trade_tradecancel`) and `party.cpp` (`party_invite`) as patched. | The fd 0 buffer is bounded (done, see above). A cancel clears both trade partners. Written up in this file. |
| Live L5 | Trade request to a shell, wait, cancel, then check the server still answers, then ask again. | No accept. The server answers `userCount`. The container still runs. No crash lines. |
| Live L1 to L8 | The whole live test. | No crash lines in the log while it runs (L8). |
| Soak B6 | One hour at the chosen count, with an observer among combat shells. | The container never restarts. No crash signs (`crashSigns`). The map server's memory grows less than 1 MB a minute after the first 10 minutes. |
| Manual M5 | Shutdown: `@populate stop`, then a restart from the admin page. | The log shows a clean shutdown with no `nullpo` or segfault. |

**Out of scope:** fuzzing the mod and running it under AddressSanitizer. Both would be worth doing if R1 shows up, but they need a debug build of the game image.

### R2. The database is polluted (high)

Shells must never reach the database. The patch puts guards in `chrif_save`, `intif_saveregistry`, the achievement saves and the vending SQL, but any path it missed would write rows under ids 95,000,000 and up: inventory, registry values, skills, mail, friends, party leaders, guild members, auction or market rows. Those rows would outlive the switch being turned off. Removing the add-on would then leave orphan rows, and a later real account at those ids is impossible, because ids stop at 100,000,000.

| Test | How | Pass |
| --- | --- | --- |
| Live L8 / `population-bench.mjs db-check --slot 2` | Reads `information_schema` for every column named like an account or character id (`idColumns`), then counts the rows in the shell range in each one. Read-only. | Zero rows in every game table. Rows in log tables (`picklog`, `zenylog`, `chatlog` and the like) are listed, not failed: a sale from a shell's shop is logged like any other. |
| Soak B6 | The same scan before and after an hour. | Zero after as well. |
| Manual M3 | Recruit companions at the Companion Recruiter (Prontera 158,183), log out, log back in, then leave the party. | The `party` and `char` rows hold no shell id. The party shows no ghost member. |
| Off-switch R9 | Turn it off, then run `db-check` on the same volume. | Only `cp_population_stats` remains, which is harmless. |

**Out of scope:** cleaning up rows if any are found. Finding them is the job here; the fix goes in the add-on.

### R3. CPU blows up on the single-threaded map server (high)

rAthena runs monster AI at full rate near any player, and shells count as players. With `dynamic_mobs`, maps where only shells stand also spawn their monsters. The mod limits only its own AI: combat AI runs only within `AREA_SIZE + 4` of a real player. Wandering, chat and autosummon run regardless. If the map server's tick goes above its budget, everyone in the world lags, Bifrost's bots included.

**Tests:** benchmarks B1 to B3.

**Pass:** at the count the host picks for daily use, the map server stays below 50% of one core on average, and below 80% at the 95th percentile, with one observer near shells. Fill does not stall it: no tick gap a client notices (the observer's events per second stay steady).

**Out of scope:** profiling inside the map server with `perf`. The image has no `perf`. `@populate timing` covers the mod's own sections.

### R4. Memory blows up (medium)

**First measurement (2026-12-13):** `@populate stats` on slot 2 reported about 218 MB for 943 shells, so about 231 KB each. The mod computes that from `sizeof(map_session_data)`, which backs the 200–300 KB estimate over the docs' 70–110 KB. B4 should still check it against the container's resident memory.

A shell is a full `map_session_data`. Reading rAthena's structs gives an estimate of 200 to 300 KB each; the mod's docs claim 70 to 110 KB. Nobody has measured it. At 4,000 shells that is somewhere between 0.3 and 1.2 GB.

**Test:** B4 measures it three ways:

1. `sizeof(map_session_data)`, from `@populate stats`. The mod's own estimate is the live count times sizeof, so dividing gives sizeof.
2. The map server's resident memory (`/proc/<pid>/status` `VmRSS`) fitted against the filled count across steps. The slope is the real cost per shell, including inventory, the status-change table and the mod's own `pop` data.
3. The container's memory in `docker stats`, as a cross-check.

**Pass:** the measured figure is recorded, and the host's chosen count fits in his machine's memory with half of it to spare.

### R5. Bifrost's bots misbehave around shells (medium)

`addons/population-engine/server/population.mjs` adds a shell's name to the bots' `names` the first time a bot sees it, so bots do not greet shells, answer their chat, follow them, remember them, or keep a map at full speed for them. What can still go wrong:

- A shell's chat reaches a bot before its unit does.
- Bots try to trade with shells, or invite them to parties, and wait on them.
- Many units in sight slow the bot process's event loop.
- `names` grows without limit: shells respawn under the same names, but over days the set could grow.

| Test | How | Pass |
| --- | --- | --- |
| Unit (exists) | `population.test.mjs`: shells seen, named or in a party join `names`. | Passes in `npm test`. |
| B5 | The bot process's CPU and memory (Windows: `Get-CimInstance Win32_Process`; Linux: `ps`), sampled at each count. | The bot process's CPU grows less than linearly with shells. Its memory is flat once filled. |
| Manual M2 | Watch the bots' log (`.bifrost/test-world.log`) for an hour with shells. | No bot greets or answers a shell. No bot waits on a trade or party with a shell. No new error lines. |

**Out of scope:** measuring the event-loop lag inside the bot process. That needs a hook in `server/bots.mjs`, which another change owns. B5 uses the benchmark's own observer client as a stand-in, since it runs the same session code.

### R6. Client rendering and windows with shells (medium)

A shell is drawn like any player, but its data comes from the mod's gear sets and name tables.

| Test | How | Pass |
| --- | --- | --- |
| Live L2 | Shells come into sight as kind 0 with reserved ids, and a name request answers. | A name for each shell asked. |
| Live L3 | A whisper is delivered (result 0) and answered. Asking to party gets the Companion Recruiter hint. | Both replies arrive within 20 s. |
| Live L4 | A party invitation is refused, and no party list shows a shell. | The reply code is not 2, and no shell is listed. |
| Live L6 | Browse a shell's shop and buy the cheapest item. | `itemAdded` for that item. |
| Manual M1 | In the browser, with `window.bifrost`, walk Prontera among vendors. Open a shop sign. Click shells for their names. Watch the chat. Film it with the bifrost-director MCP into `recordings/`. | Shells draw with the right job, hair and gear. No missing sprites, or the missing ones are logged as Renewal-only items. Vending signs and windows open. Chat lines show `Name : line`. The frame rate with 50+ shells in sight is recorded. |
| Manual M3 | The party window with companions. | Companions show with level and map. Leaving the party removes them. |
| Manual M4 | The trade window: request a trade with a shell, then cancel. | The window closes on cancel, and a new trade with a player works afterwards. |

**Out of scope:** pixel comparisons against the original client.

### R7. The trade hang (medium)

This is known. The requester waits until it cancels. The risk is that the shell, or the requester, is left marked as "in a trade".

**Tests:** L5 and M4.

**Pass:** after the cancel, a second request does not answer "busy" from the requester's side, and another real player can trade with the requester. If the shell answers "busy" to later requests, that is recorded as a gap of the mod, not a failure.

### R8. Restart, `@populate stop` and reload (medium)

- `@populate stop` stops the mod until the next restart.
- `@reloadpopenginedb` leaves existing shells as they are.
- The admin page's "save settings" restarts the game server, and shells refill at 100 every 10 s.

**Tests:**

- B1, at every step: restart, then fill.
- M5:
  1. `@populate stop`. Check that `@populate status` says NOT running and `@who` drops the shells.
  2. `@populate 10 prontera`. Shells appear but stand still, as the docs say.
  3. `@reloadpopenginedb`. No crash.
  4. Restart from the admin page. Shells refill.

**Pass:** fill time matches `expectedFillSeconds` within 30 s. No crash or `nullpo` lines. `cp_population_stats` reads 0 after stop.

### R9. The off switch builds the server exactly as before (high, and cheap to keep true)

With `BIFROST_POPULATION=off`, the image label is the plain fingerprint of `rathena/`, `install.sh` does not run, and `start.sh` skips the add-on.

| Test | How | Pass |
| --- | --- | --- |
| Unit (exists) | `population.test.mjs`: the label is unchanged when off, the Dockerfile runs `install.sh` only when on, and `start.sh` runs its part only when built in. | Passes. |
| Offline | Build both ways in a scratch project (`docker compose --project-name bifrost-qa-off build game`), then diff `/rathena/map-server` and `/rathena/conf` between the off image and an image built from the commit before the add-on. | Same binary hash, or the same `--version` and symbols, and the same conf tree. |
| CI | `npm test` and `npm run test:rathena` with the switch unset. | Green. |

**Out of scope:** none. This is the guarantee to hosts who leave the switch off.

**Result (2026-12-14): passed.** Slot 2 was rebuilt with `BIFROST_POPULATION=off` and checked four ways:
- **No trace of the mod.** No `conf/population_engine/`, no `db/population_*`, no Population Engine NPC lines or battle settings, not one `POPULATION_ENGINE` string in the map server binary, nothing in the start log. The image label is the plain fingerprint.
- **The tuner stays out of the way.** Its saved settings were skipped, because the server has no mod.
- **Same game files as the host's world.** Every file under `conf/`, `db/` and `npc/` (1,544) has the same hash as in the host's own world's image, built from `mine`. The one exception is `db/import/item_db.yml`, which `mine` changed after this branch was cut.
- **The live player tests pass.** All nine pass against slot 2 (`BIFROST_RATHENA_PORTS=26900,26121,25121 npm run test:rathena`), with the helper NPCs on as CI has them (`BIFROST_HELPERS=on`). Without helpers, the Trainer test cannot find its NPCs, as it would anywhere.

The binaries were not compared byte for byte, because a rebuild never gives the same bytes.

### R10. Removal (low)

`addons/population-engine/release.md` lists every file. `release.test.mjs` keeps the list complete.

**Test:** offline, in a scratch worktree, follow the removal steps:

1. Delete the files under Added.
2. Undo the marked lines.
3. Run `npm test`.
4. `git grep "Population Engine"`.

**Pass:** tests pass and the grep finds nothing.

### R11. Arena and companion NPCs (low to medium)

`npc/custom/population/arena.txt` and `companions.txt` come with the patch. Arena shells attack real players; companions follow a party leader.

**Test:** M3 (companions) and M6 (arena, from an administrator account on a PvP map, with one bot nearby).

**Pass:** no crash. The arena stops cleanly with "Stop my match". Companions are dismissed on PvP, GvG and battleground maps.

**Out of scope:** balance and fun.

## Benchmarks

All benchmarks run on slot 2 with `population-bench.mjs`. "Observer" is one administrator character played through slot 2's bridge:

- **`none`** parks it in `prt_in`, which has no shells or monsters.
- **`near`** jumps it beside a shell on a field map, so rAthena wakes the monsters there and the mod runs combat AI.

| Id | What | Steps | Measures |
| --- | --- | --- | --- |
| B1 | Map server CPU and memory against shell count | `run --counts 0,250,500,1000,2000,4000 --observers none,near` | Map server CPU (share of one core, mean and p95, from `/proc/<pid>/stat`). Map server RSS. Container memory. Network out. |
| B2 | Monster AI cost | The same run, comparing `none` with `near` at each count | The CPU difference between `near` and `none` is mostly rAthena's own AI (monsters and broadcasting) around one human. The mod's own share is the `@populate timing` sections. Shell placement is not linear in the count (novice maps fill first, then towns, then fields), so read it per step, not as a slope. |
| B3 | Fill time | Each step of B1 | Seconds from healthy to the asked count, against `expectedFillSeconds` (100 per 10 s). Counts above the preset's roughly 4,000 ambient shells stop short, and the report says so. |
| B4 | Memory per shell | The `none` rows of B1 | The RSS slope against filled shells, against sizeof from `@populate stats`, against the two claims. |
| B5 | Bot process and client cost | Each step of B1, with `--bots 20` in slot 2 | Bot process CPU and memory. The observer's events per second and the event-loop delay (p95). Network out of the game container as a stand-in for the bridge's traffic. |
| B6 | Soak | `soak --minutes 60 --count <daily count> --observer near` | Container restarts. Crash lines. Error kinds. RSS growth a minute. Shell rows in the database before and after. |

Reports go to `recordings/population-bench-<time>.json` and `.md`, `population-sample-…` and `population-soak-…`.

### Cost of each run

| Run | Time | Risk | Beside the host's world? |
| --- | --- | --- | --- |
| Unit tests (`node --test addons/population-engine/test/population-qa.test.mjs`) | Under 1 s | None | Yes |
| `population-bench.mjs check --slot 2` | 2 s | None: reads only | Yes |
| `population-bench.mjs db-check --slot 2` | 5 s | None: SELECTs only | Yes |
| Live test L1 to L8 | 3 to 5 min | Low: one character, one party and a few zeny in slot 2 | Yes |
| `sample --slot 2 --seconds 120` | 3 min | Low: no restart | Yes |
| `run --dry-run` | 10 s | None: `docker compose config` only | Yes |
| B1 to B5, `run` with counts up to 1000 | About 35 min | Medium: restarts slot 2's game container 4 or 5 times, which signs out its bots | Yes. The script allows counts up to 1000 while the host's page answers on 8099. |
| B1 to B5, the full matrix up to 4000 | About 70 to 80 min | Medium. At 4,000 shells the map server may take a full core and over 1 GB, competing with the host's game on the same PC. | **No.** The script refuses counts above 1000 while the host's world is up, unless `--beside-host`. |
| B6 soak, 1 h | 60 to 70 min | Medium: a long CPU load | **No.** It refuses while the host's world is up, unless `--beside-host`. |
| R9 off-switch build comparison | 15 to 25 min (two image builds) | Low: a scratch project, but heavy CPU | Better not. The build competes for CPU. |
| Manual M1 to M6 | 30 to 45 min | Low | Yes |

Nothing here stops, rebuilds or restarts a container of project `bifrost`.

## Results (2026-12-13)

Slot 2, this PC, Pre-Renewal preset with Bifrost's layer, 20 Bifrost bots signed in, the host's world stopped. Each step restarts slot 2's game server, waits for the fill, then samples for two minutes with the observer parked away from shells and again standing beside one. Full data: `recordings/population-bench-2026-12-13T21-34-34-894Z.{json,md}`. The 0 and 250 rows come from the first run's console, whose JSON was lost in the reboot below.

| Shells asked | Filled | Fill time | Map server CPU, parked / near (one core) | Map server memory | Bot process CPU |
| ---: | ---: | ---: | --- | ---: | ---: |
| 0 | 0 | - | 0.7% / 0.6% | 340 MB | - |
| 250 | 222 | - | 3.1% / 3.2% | 431 MB | - |
| 500 | 477 | 113 s | 7.3% / 7.6% | 499 MB | 2.4% |
| 1000 | 971 | 164 s | 11.2% / 9.7% | 619 MB | 1.9% |
| 2000 | 1963 | 261 s | 15.7% / 16.2% | 852 MB | 2.1% |
| 4000 | 3963 | 465 s | 26.5% / 26.9% | 1317 MB | 1.4% |

- **Memory per shell:** the slope of the map server's memory against filled shells is 240 KB (r² 1). The mod's `@populate stats` gives `sizeof(map_session_data)` as 231.5 KB. The mod's docs claim 70–110 KB, so its capacity table overstates by two to three times. At 4000 shells the whole map server used 1.3 GB.
- **CPU** grows a little slower than the shell count: about 11% of one core per 1000 shells at first, and about 5% per 1000 beyond 2000. The mod's own tick stayed between 0.6 and 1.0 ms at every count.
- **Monster AI near a player (B2):** standing beside shells changed the map server's CPU by less than the noise between samples at every count. One player near shells is not the cost; the shells' own maps are, and those are part of the parked numbers.
- **Fill:** autosummon stops about 2% short of the count asked, because the scaled targets round down and some per-map caps bind. It fills at the documented 100 shells per 10 seconds, plus the start.
- **Bot process (B5):** Bifrost's bot process stayed at 1–2.5% CPU and about 130 MB at every count; shells don't load it. The observer's event-loop figure, about 16 ms, is Windows' timer resolution and measures nothing.
- **Stability:** no crashes, no mod errors and no shell id in any game table at any step. The only error lines were Bifrost's own missing `groups.yml`, which is unrelated. The live test L1–L8 passed: whispers are answered, party invites are refused, a trade request cancels cleanly, buying from a shell's shop works, `@who` counts shells, and the Arena and Recruiter are absent.
- **Soak (B6), passed:** 60 minutes at 1000 shells asked (965 filled), with the observer beside a field shell and the slot-1 test world running on the same PC. 102 samples. The map server's memory went from 618 MB to 621.5 MB: 16 KB a minute, with no clear trend (r² 0.31), well under the 1 MB a minute line. No crashes, no error lines, no restarts, no shell ids in game tables before or after. Data: `recordings/population-soak-2026-12-13T22-50-07-073Z.{json,md}`.

**Anomaly: the PC rebooted.** At about 20:47 UTC, Windows rebooted without shutting down: Kernel-Power 41, no bugcheck, at light load, as slot 2 restarted for the first run's 500 step. Disk 2 logged retried IO around then. Docker Desktop did not start again by itself. The reboot left eight of slot 2's MyISAM tables marked crashed (`picklog`, `char_reg_num`, `mapreg`, `buyingstores`, `buyingstore_items`, `vendings`, `vending_items`, `atcommandlog`). They were repaired in slot 2 only, and `picklog` lost one record. Any rAthena world can lose MyISAM tables this way.

**Pass lines** for a later run, at the host's chosen count:
- the map server under 50% of one core;
- memory growth no more than 300 KB per shell;
- at least 95% filled;
- no crash lines;
- no shell id in a game table;
- the live test passing;
- in the soak, memory growing less than 1 MB a minute after the first 10 minutes.

**Recommended daily count: 1000 to 2000.**
- 1000 (Bifrost's default) costs about a tenth of one core and 0.6 GB.
- 2000 costs about a sixth of a core and 0.85 GB.
- 4000 works too, at about a quarter of a core and 1.3 GB.

What limits it is the host's own 2,000 Bifrost bots running beside the shells on the same PC, not the shells. Start at 1000, raise it from the Population Engine page, and watch the map server.

## Manual steps in game

Open slot 2's invite link (`node addons/atelier/scripts/test-world.mjs status` prints it). Make an account with `node addons/atelier/scripts/test-world.mjs account <name>`, plus `--admin` for M5 and M6, and `--player` when done.

- **M1, look.**
  1. In Prontera, stand among vendors.
  2. Open three shop signs and buy one item.
  3. Click five shells for their names.
  4. Read the chat for a minute.
  5. In the console, check `window.bifrost.snapshot()`: units in sight, and frame time.
  6. Film 30 s with the bifrost-director MCP (`record_start`, `orbit`, `record_stop`).
- **M2, bots.** With `--bots 20`, read `.bifrost/test-world.log` for an hour. No bot greets, answers, follows, trades with or invites a shell.
- **M3, companions.**
  1. Talk to the Companion Recruiter (Prontera 158,183) and recruit two.
  2. Walk to a field and fight together.
  3. Log out and back in.
  4. Warp to a PvP map (they should be dismissed).
  5. Leave the party.
  6. Run `db-check`.
- **M4, trade.**
  1. Right-click a shell and choose trade.
  2. Wait 10 s, then cancel.
  3. Trade with a second real account.
- **M5, stop and reload.**
  1. `@populate status`, then `stats` and `timing`.
  2. `@populate stop`, then `@who`.
  3. `@populate 10 prontera`.
  4. `@reloadpopenginedb`.
  5. Restart from slot 2's admin page (28100) and watch the refill.
- **M6, arena.**
  1. As an administrator, go to a PvP map.
  2. Start a 1v1 match from the Population Arena NPC.
  3. Lose on purpose.
  4. Stop the match.

## Commands for the live steps (for later)

```
# Start slot 2 with shells (from this worktree, which is already bound to slot 2):
BIFROST_POPULATION=on BIFROST_POPULATION_COUNT=300 node addons/atelier/scripts/test-world.mjs start --slot 2 --bots 20

node addons/population-engine/scripts/population-bench.mjs check --slot 2
node addons/population-engine/scripts/population-bench.mjs db-check --slot 2
BIFROST_POPULATION_LIVE=slot2 node --test addons/population-engine/test/population-live.test.mjs
node addons/population-engine/scripts/population-bench.mjs sample --slot 2 --observer near --seconds 120
node addons/population-engine/scripts/population-bench.mjs run --slot 2 --counts 0,250,500,1000 --dry-run
node addons/population-engine/scripts/population-bench.mjs run --slot 2 --counts 0,250,500,1000
node addons/population-engine/scripts/population-bench.mjs run --slot 2 --counts 2000,4000           # only with the host's world stopped
node addons/population-engine/scripts/population-bench.mjs soak --slot 2 --minutes 60 --count 1000   # only with the host's world stopped
```

## Open questions for the host

- **Daily count.** What shell count does the host want for daily play? It sets the pass line for R3, R4 and B6.
- **Arena and companions.** Should the two NPCs stay loaded? They are the riskiest gameplay paths (R1, R2), and the README does not mention them.
- **Vending.** Should shells' shops sell for zeny? A sale gives real items to real characters out of thin air. Prices and stock come from the mod's `population_vendors.yml`.
- **The 4,000 step.** May the benchmark go to 4,000 with the host's world stopped for an hour, or should it stop at 2,000?
