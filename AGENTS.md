# AGENTS.md

Guidance for coding agents working on Bifrost. Read [README.md](README.md) first: its **How it works** section is the architecture, and `package.json` lists every command. This file holds what the code does not tell you.

## Ground rules

- **Game data stays on the host.** Sprites, maps, sounds, music and text come from the player's own Ragnarok Online install at run time and are never committed. Test fixtures are synthetic bytes or packets captured from a local rAthena. Screenshots and videos go in `recordings/`, which git ignores. The only exception is the README's pictures in `docs/media/`, which the maintainer approved; replace or add one only when the user says so.
- **Player-facing text is English and comes from the locale tables** in `.bifrost/locale/en`, built by `server/locale/build.mjs`. `npm run audit:text` (part of `npm test`) fails on Korean, Chinese or Japanese text in the client source. The only Korean allowed is in resource paths, which the client builds from escapes.
- **Pre-Renewal, as the original game plays it.** When the original client or rAthena has a behaviour, a picture or a rule, match it and name the source in a comment. Bifrost's own additions (bots, the admin page, helper NPCs) say plainly that they are Bifrost's.
- **Bots are scripted players.** Describe them as bots or bot players, in code and in text.
- **Other projects are references.** rAthena is pinned in `rathena/Dockerfile` (`RATHENA_REF`); read its source at that commit. Korangar's `ragnarok-packets` documents packet layouts. Code taken from elsewhere must be GPL-3.0-compatible and name its origin; `client/pathfinding.mjs` is the model (a port of rAthena's `path_search`).

## Code style

- Plain ES modules (`.mjs`) on Node 22 and modern browsers. The client has no build step, no framework and no bundler; the browser loads `client/` as it is. Go code lives in `host/` and uses the standard library plus `coder/websocket`.
- Add a dependency only when the standard library cannot do the job; the Node side has one (`yaml`).
- Each file opens with a comment that says what the module is for. Comments are full sentences that give the reason, the source or the gotcha, not a restatement of the code.
- Commit messages: `feat:`, `fix:`, `docs:`, `test:` or `chore:`, then what changed for the player or the host.

## Testing

- `npm test` is the gate, and CI (`.github/workflows/ci.yml`) is the source of truth: it also starts the Compose stack and runs `npm run test:rathena` with two live players.
- **A new client test file must be added to the `test:client` list in `package.json`**; that list is explicit. Server tests are picked up by the `server/test/*.test.mjs` glob, and Go tests by `go -C host test ./...`.
- Tests that read real game files run only when `BIFROST_GAME_ASSETS` points at an install; otherwise they skip.
- Behaviour that needs the game (rendering, effects, windows) is verified in the running game, not only in tests: start a host, open the invite, and look. The `bifrost-director` MCP server in `.mcp.json` drives and films the game; in the page, `window.bifrost` exposes `state`, `scene`, `controls`, `display` and `snapshot()` for inspection.

## Running a host

- `npm start` takes ports 8099 (game) and 8100 (admin) by default. When another host already runs, start yours with `--port` and `--admin-port` and leave the other one alone.
- **Saving rates, rules, the start point or the message of the day in the admin page restarts the game server**, which signs out everyone online; change those only when nobody is playing. NPC switches, the Warper mode and the battleground settings apply live (`settingsRequireRestart` in `server/admin.mjs`).
- A changed NPC script under `rathena/npc/` reaches a running server without a restart: `docker compose cp` it into `/rathena/npc/custom/`, then `@loadnpc` (new file) or `@reloadnpcfile` (changed file) from an administrator account. `docker compose build game` makes the next start include it.
- `npm run patch -- --from <folder>` makes a look patch (`server/patch/`): the headgear and garment looks another install has and the host's lacks, copied into `.bifrost/patch/<name>/` with their names and ids, all on the host. Their costume rows reach the game server through `.bifrost/patch-server/items.yml` (mounted by `compose.yml`), never through `rathena/db/bifrost_item_db.yml`. Patch item ids start at 100000, so keep Bifrost's own items below that. The host's guide is `docs/LOOK_PATCHES.md`; keep it in step with the code.
- `node scripts/account.mjs` creates accounts; give a test account administrator rights (group 99) only while you need `@commands`, then set it back to 0.

## Releases and the prebuilt bridge

- The launcher takes the bridge from the GitHub Release named after `package.json`'s version (then the newest release), but only when the release manifest's `source` equals the fingerprint of `host/`'s non-test Go sources (`server/bridge.mjs`); otherwise it builds with Go. So a change to those sources leaves hosts without Go unable to start until a new release is tagged. Test-only changes do not count.
- `host/bin/bifrost-host(.exe).source` records the fingerprint the binary was made from. `npm run build` writes it too, so a local build is used as it is.
- On Windows a running bridge cannot be replaced. When another host from the same checkout is running (the user's often is), the launcher keeps the binary in place; never stop their host to swap it.
- Bump the version and add its `CHANGELOG.md` section in the same commit (`server/test/releases.test.mjs` checks the section exists). The tag must be `v` plus that version, or the release workflow stops. Pushing a tag publishes a release, so ask first.

## Protocol gotchas

- Confirm packet ids against the live server. Ids chosen in rAthena's `clif.cpp` can differ from its struct headers; a wrong id ends the session, and the game container's log names the packet and the length it expected. `node scripts/packet-lengths.mjs <rathena headers>` finds lengths the client lacks.
- The client plans walks on the server's map cache (served at `/cells/`), not on the install's `.gat` files: the two disagree on some cells.
- A decoded map event must not be named `status`; `client/main.mjs` uses that type for sign-in progress. Buffs and debuffs are `statusEffect`.
- The browser caches locale tables, so the page adds `?v=<generatedAt>` from a freshly read `manifest.json`. Keep that when you add a table.
