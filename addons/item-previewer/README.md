# Item Previewer

A page where you try headgear, garments, weapons and shields on any job, sex, hairstyle and colour, drawn from the host's own game files. It animates every player action in all eight facings and exports what it shows as APNG, WebP, GIF, a sprite sheet, the game's own sprite pictures, or the game's sprite files. The original game has no such tool; this is Bifrost's own.

Open it on a running host at `/addons/item-previewer/` with the invite, the same way you open the game:

```
http://127.0.0.1:8099/addons/item-previewer/#invite=<token>
```

A tab that already has the game open needs no invite in the address. The whole look is kept after `#`, so a copied link opens the same picture.

## What it does

- **Equipment.** Every headgear, garment, weapon and shield the install can draw, in a tab per slot. Hover over a piece to see its item ID and sprite name; the search finds a piece by name, item ID or sprite name. A star marks a favourite, and **Only favourites** lists just those.
- **Jobs.** **Show jobs by: Stage** groups them in tabs (first, second, transcendent and so on). **Show jobs by: Class** shows one class at a time as a tree, left to right, from the first class through every job it branches into, with a baby tree below it and an **Other** tab for the outfits that belong to no class. **Show mounts** shows or hides mounted versions, which sit beside their job. **Show both sexes** draws each job as male and female side by side.
- **Hair and dyes.** The hairstyles are the ones the install has head sprites for, and the hair and clothes colours are counted from the palette files it has, so hairstyles and palettes brought in from another client show up.
- **Saved outfits.** Save the whole look under a name, with a small picture; click it to put it back on. Outfits and favourites are kept in this browser.
- **Layering.** Pieces stack the way the original client stacks them: garments over or under the body frame by frame, and headgear by the client's own layer priority. The page uses the game's own rules for this (`docs/SPRITE_LAYERS.md`).

## On its own

The same page also runs without a host, at the repository's GitHub Pages site (`https://onlynyans.github.io/Bifrost-RO/`). There, the visitor picks the `data.grf` from their own game folder. The browser reads it where it is, and nothing is uploaded. The site holds no game files, only:

- the page and the modules it uses;
- an item table made from rAthena's database (the commit `rathena/Dockerfile` pins) plus Bifrost's `rathena/db/bifrost_item_db.yml`. It gives each item's name, slot and look, which the GRF doesn't hold.

Everything else (sprites, palettes, icons, hairstyles, the look tables, sprite names and the layering tables) comes from the visitor's GRF. The page lists the items rAthena defines, so a GRF from another server shows only those, plus any looks no item uses.

The `pages` workflow (`.github/workflows/pages.yml`) builds and publishes the site when the previewer, the client, or the item tables change on `mine`, the fork's working branch (the fork's `main` follows upstream). It can also be started by hand from the Actions tab. Pages must be set to deploy from GitHub Actions, and the `github-pages` environment must allow deployments from `mine`. To build it yourself:

```
node addons/item-previewer/standalone/build-tables.mjs --rathena <folder with db/pre-re/item_db_equip.yml> --out <tables>
node addons/item-previewer/standalone/build-site.mjs --tables <tables> --out <site>
```

## How it fits in

The game doesn't load anything from this folder. The page imports the game client's modules two folders up, which is the site root on a host (`assets.mjs`, `i18n.mjs`, `ui/dom.mjs`, `render/look.mjs`, `render/actor.mjs` for the layer order, `formats/*.mjs`), and everything else it needs lives here:

| File | What it does |
| --- | --- |
| `index.html`, `preview.mjs`, `preview.css` | The page. |
| `strings.mjs` | The page's own English text. |
| `wardrobe.mjs` | Saved outfits and favourite pieces, kept in the browser (localStorage). |
| `palettes.mjs` | Counts the hair and clothes dye palettes the install has. |
| `jobs.mjs` | The job picker: tabs by stage, and lines by class drawn as trees, left to right, with mounts placed beside their job and an Other tab. |
| `catalogue.mjs` | Reads every item, headgear and garment look, and job from the host's text tables. |
| `render.mjs` | Draws a look in any action, frame and facing. It's built on the game's own drawing helpers and layer order (`garmentOnTop`, `lookPriority`). |
| `formats/` | Writers for APNG, GIF, WebP and ZIP. |
| `job-lines.json`, `tools/job-lines.mjs` | Which job each job comes from, for "Show jobs by: Class". The script makes the table from the client's own `jobinheritlist.lub` (`node addons/item-previewer/tools/job-lines.mjs <data.grf>`); run it again when a newer client adds jobs. |
| `standalone/` | The page on its own: `index.html` and `standalone.mjs` (the file picker), `grf.mjs` (reads a GRF in the browser), `tables.mjs` (builds the tables the page needs from it), `host.mjs` (answers the page's requests from them), `bytes.mjs` (lets the host's Lua reader run in the browser), and the two build scripts. |
| `test/` | Tests for all of the above, run by `npm run test:addons`. The server never serves them. |

The files a browser loads are in `web/`: the server serves `addons/<name>/web/` at `/addons/<name>/` (`server/web.mjs`), and nothing else of an add-on. `standalone/`, `tools/` and `test/` are beside it. Removing this folder removes the page and nothing else.
