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
- **The desktop app in `launcher/` is the one exception.** It is TypeScript with Electron, React, Vite (electron-vite), Tailwind and shadcn/ui, with its own `package.json`, lockfile and build step, and `electron-updater` as its only runtime dependency. It reuses Bifrost's modules (`server/host-session.mjs`, `server/docker-doctor.mjs`, `server/launcher.mjs`) and never copies them; logic both the terminal and the app need goes in `server/`. Keep the shadcn components' stock look: add one with `npx shadcn@latest add <name>` in `launcher/`, then fix its `from "cn"` import to `@/lib/utils`, give it a header comment and remove the `cn` package the CLI adds. [launcher/README.md](launcher/README.md) says how to run, test, package and release it.
- Each file opens with a comment that says what the module is for. Comments are full sentences that give the reason, the source or the gotcha, not a restatement of the code.
- Everything Atelier adds lives in `addons/<name>/`. **An add-on is loaded only through a marked hook**: one line in one of the owner's files, marked `// Atelier: <reason>`, that fails open, so with `addons/` deleted the game starts and plays as his. An add-on may import the owner's modules and its own, never another add-on's. Only an add-on's `web/` folder is served to browsers, at `/addons/<name>/`. Its text, tests, data and release page stay in its folder (`npm run test:addons` runs `addons/*/test/`; `addons/README.md` has the layout and the stated exceptions, which `addons/atelier/test/addons.test.mjs` names one by one).
- Commit messages: `feat:`, `fix:`, `docs:`, `test:` or `chore:`, then what changed for the player or the host.

## Testing

- `npm test` is the gate, and CI (`.github/workflows/ci.yml`) is the source of truth: it also starts the Compose stack and runs `npm run test:rathena` with two live players.
- **A new client test file must be added to the `test:client` list in `package.json`**; that list is explicit. Server tests are picked up by the `server/test/*.test.mjs` glob, and Go tests by `go -C host test ./...`. The desktop app's tests run apart: `npm test --prefix launcher` (vitest), with `npm run typecheck --prefix launcher`; CI runs both.
- Tests that read real game files run only when `BIFROST_GAME_ASSETS` points at an install; otherwise they skip.
- Behaviour that needs the game (rendering, effects, windows) is verified in the running game, not only in tests: start a host, open the invite, and look. The `bifrost-director` MCP server in `.mcp.json` drives and films the game; in the page, `window.bifrost` exposes `state`, `scene`, `controls`, `display` and `snapshot()` for inspection.

## Running a host

- `npm start` takes ports 8099 (game) and 8100 (admin) by default. When another host already runs, start yours with `--port` and `--admin-port` and leave the other one alone.
- **Saving rates, rules, the start point or the message of the day in the admin page restarts the game server**, which signs out everyone online; change those only when nobody is playing. NPC switches, the Warper mode and the battleground settings apply live (`settingsRequireRestart` in `server/admin.mjs`).
- A changed NPC script under `rathena/npc/` reaches a running server without a restart: `docker compose cp` it into `/rathena/npc/custom/`, then `@loadnpc` (new file) or `@reloadnpcfile` (changed file) from an administrator account. `docker compose build game` makes the next start include it.
- `npm run patch -- --from <folder>` makes a look patch (`addons/look-patches/server/`): the headgear and garment looks another install has and the host's lacks, copied into `.bifrost/patch/<name>/` with their names and ids, all on the host. Their costume rows reach the game server through `.bifrost/patch-server/items.yml` (mounted by `compose.yml`), never through `rathena/db/bifrost_item_db.yml`. Patch item ids start at 100000, so keep Bifrost's own items below that. The host's guide is `addons/look-patches/README.md`; keep it in step with the code.
- `node scripts/account.mjs` creates accounts; give a test account administrator rights (group 99) only while you need `@commands`, then set it back to 0.
- **A second stack beside the user's**: set `COMPOSE_PROJECT_NAME` (for example `bifrost-e2e`) and move its game ports with `BIFROST_LOGIN_PORT`, `BIFROST_CHAR_PORT` and `BIFROST_MAP_PORT` (16900, 16121, 15121). The bridge then routes the client's standard ports to them (`-allow 127.0.0.1:6900=127.0.0.1:16900`), so its links work. Run it from a copy of the files with its own `.bifrost/` (the desktop app's data folder, `BIFROST_APP_ROOT`), not from the user's checkout, and pass `--port` and `--admin-port`: `npm start` does not read `BIFROST_PORT`. Remove it afterwards with `docker compose -p bifrost-e2e down -v`.
- **Never take the focus while the user plays.** Run the desktop app with `BIFROST_HIDDEN_TEST=1`: its windows render offscreen and nothing opens (no tray, notification, browser or Docker Desktop); drive it with `--remote-debugging-port`. Install it silently (`Bifrost-Setup-<version>.exe /S /D=<scratch folder>`), stop what you started by process id, and hide every console a test starts.

## Releases and the prebuilt bridge

- The launcher takes the bridge from the GitHub Release named after `package.json`'s version (then the newest release), but only when the release manifest's `source` equals the fingerprint of `host/`'s non-test Go sources (`server/bridge.mjs`); otherwise it builds with Go. So a change to those sources leaves hosts without Go unable to start until a new release is tagged. Test-only changes do not count.
- `host/bin/bifrost-host(.exe).source` records the fingerprint the binary was made from. `npm run build` writes it too, so a local build is used as it is.
- On Windows a running bridge cannot be replaced. When another host from the same checkout is running (the user's often is), the launcher keeps the binary in place; never stop their host to swap it.
- Bump the version and add its `CHANGELOG.md` section in the same commit (`server/test/releases.test.mjs` checks the section exists). The tag must be `v` plus that version, or the release workflow stops. Pushing a tag publishes a release, so ask first.
- A tag also builds the desktop app on Windows, Linux and macOS with that release's bridge and adds its installers and update files to the release (`release.yml`'s `app` job). Installed apps update themselves from them, so a tag ships to every app player.

## Protocol gotchas

- Confirm packet ids against the live server. Ids chosen in rAthena's `clif.cpp` can differ from its struct headers; a wrong id ends the session, and the game container's log names the packet and the length it expected. `node scripts/packet-lengths.mjs <rathena headers>` finds lengths the client lacks.
- The client plans walks on the server's map cache (served at `/cells/`), not on the install's `.gat` files: the two disagree on some cells.
- A decoded map event must not be named `status`; `client/main.mjs` uses that type for sign-in progress. Buffs and debuffs are `statusEffect`.
- The browser caches locale tables, so the page adds `?v=<generatedAt>` from a freshly read `manifest.json`. Keep that when you add a table.

## Atelier: release files

- A feature's release page lives in its add-on's folder, `addons/<name>/release.md` (`addons/README.md` gives the format; the Population Engine and the zoom slider have one today, and Atelier's own, the item previewer's and the look patches' are owed), listing every file it adds and every file of the owner's it changes, its settings, and how to turn it off and remove it. **A commit that adds, changes or removes a feature's files updates that feature's release page in the same commit**, and a new feature starts one.
- Every run of lines Atelier adds to one of the owner's files is marked `// Atelier: <reason>` (`<!-- Atelier: <reason> -->` in HTML and Markdown, `# Atelier: <reason>` in shell, YAML and Docker files), so `git grep "Atelier:"` finds every one; `addons/atelier/test/overlay.test.mjs` fails on a run with no marker. Four runs cannot carry a comment and are named there: three lines of `package.json` and one line inside the launcher's help text. A feature's hooks and new files also hold its own marker text (its release page's `Marker:` line, such as "Population Engine"). `addons/atelier/test/release.test.mjs` fails when a file holding that marker is not listed, or a listed file is missing.

## Atelier: who merges into `mine` and who pushes

- **Only the lead session merges into `mine`, and only the lead pushes it.** Every other session, whatever it builds, works on its own branch in its own worktree and never merges, cherry-picks or commits into `mine`, in the main checkout or anywhere else. When the work is ready, say so to the host or the lead; the lead reviews it, runs the merge check and merges it.
- **Why:** one push of `mine` publishes everything on it, so a commit that went in unreviewed goes public with the next push, whoever made it. And `mine` is rebuilt onto each of the owner's releases: a commit added while that is under way has to be carried over by hand, and is easy to lose.
- **Never push `mine`, never force-push anything, and never move, reset or delete `mine` or another session's branch.** If your branch was cut from an older `mine`, rebase your own branch onto the new one; do not merge `mine` forward yourself.
- The host set this rule on 2026-12-15, after several sessions' merges into `mine` cost a round of taking work off and putting it back, two holds on pushing and a harder rebase.
