# addons/

Everything Atelier adds to Bifrost lives here, one folder per feature. Atelier is this fork's own work; the owner's game is everything outside this folder, changed only on lines marked `Atelier:`.

| Folder | What it is |
| --- | --- |
| `atelier/` | Town talk, the asked moments, Being understood with its gear links, and the record of events; the bot names, town layout, roster, and the 2,000-bot limit; and the developers' tools (the test world, owner mode, the harnesses, the overlay's export) |
| `item-previewer/` | The item previewer page |
| `look-patches/` | Looks from another Ragnarok install, as costumes (`npm run patch`) |
| `population-engine/` | The Population Engine mod's shells, off unless switched on |
| `zoom-slider/` | The zoom slider in the game's corner |

## What a folder holds

```
addons/<name>/
  release.md     for hosts: what it adds and changes, its switches, how to turn it off and remove it
  README.md      a guide, where the feature needs one
  server/        code the owner's server loads through a marked hook
  admin/         its admin pages and their actions
  web/           pages and scripts a browser loads: the only part that is served, at /addons/<name>/
  scripts/       things run by hand
  test/          its tests, run by npm run test:addons
```

## The rules

- **An add-on is loaded only through a marked hook:** one line in one of the owner's files, marked `// Atelier: <reason>`, that fails open. With `addons/` deleted, the game starts and plays as his; `addons/atelier/test/removal.test.mjs` runs his tests that way. (His own `npm run test:world` copies only `client`, `server`, `rathena` and `scripts`, so it runs his game without the add-ons, which this rule makes safe.)
- **An add-on imports the owner's modules and its own, never another add-on's.** `addons/atelier/test/addons.test.mjs` checks it.
- **Only `web/` reaches a browser.** The owner's web server (`server/web.mjs`, one marked change) serves `addons/<name>/web/` at `/addons/<name>/` and nothing else of the folder.
- **Saved data keeps its place.** An add-on's data is under `.bifrost/`, never in its folder, and its names did not change when the folders did.

The stated exceptions. `addons/atelier/test/addons.test.mjs` names each one and fails on any other; each is to be closed, not copied:

- **The Population Engine's build files are in `rathena/addons/population-engine/`,** not here. Docker reads them while it builds the game server, and it reads only inside its build folder, `rathena/`. A second build folder under `addons/` would make the game server fail to build once `addons/` is deleted, which breaks the first rule.
- **The Population Engine uses the test world, which lives with Atelier's tools.** Two of its scripts import `addons/atelier/scripts/test-world.mjs` (`population-bench.mjs`, `population-qa.mjs`), a third names it in a message (`population-live.mjs`), and its release page lists the test world and its test, because the second slot was added for it. The test world is the developers' one tool for every add-on.
- **Three developers' tools see every add-on, by their purpose:** the one type check (`addons/atelier/tsconfig.json`), the removal test's helper and owner mode's guard (both name the folder `addons/` itself), and the folder move's record (`move-to-addons.mjs`).

Closed since the move: the Population Engine's admin page reads the admin token itself (it loaded a file of the Town talk page), and its release page no longer lists two tests of Atelier's.

## Release pages

A feature's release page, `addons/<name>/release.md`, lists every file the feature adds or changes and tells hosts how to turn it on, turn it off and remove it. A second page in a folder is named `release-<part>.md` (`atelier/release-overlay.md`). Two add-ons have theirs today, `population-engine` and `zoom-slider`; Atelier's own, the item previewer's and the look patches' are owed. A page serves two readers:

- **When the feature is merged or released**, the page shows exactly what goes in, and which of the owner's files it touches: the ones to watch at each of his releases.
- **Hosts** can see what a feature puts on their machine, which setting controls it, and what to delete to remove it.

**A commit that adds, changes or removes a feature's files updates that feature's page in the same commit.** `addons/atelier/test/release.test.mjs` (part of `npm test`) checks every page:

- Every path listed under **Added** or **Changed** exists.
- Every file in the repository that contains the feature's **Marker** text is listed. So a new hook that names the feature fails the test until it is listed.

### The format

Copy `population-engine/release.md` for a new feature. The test reads these parts:

- A line `Marker: \`<text>\``: text that every file the feature touches contains, usually the feature's own name in a comment such as "Atelier: the Population Engine ...". It is the feature's marker, beside the general `Atelier:` that every hook carries. Files outside the repository's text (generated or ignored) are not searched.
- A `## Added` section and a `## Changed` section, with one bullet per file: ``- `path`: what it is or what changed``.

Everything else is for people: a status line (branch, merged, released in which version), the settings, how to turn it off and remove it, and known costs and gaps. Keep the page after a release, because hosts still use it to turn the feature off or remove it.
