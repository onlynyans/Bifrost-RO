# Item Previewer

A page where you try headgear, garments, weapons and shields on any job, sex, hairstyle and colour, drawn from the host's own game files. It animates every player action in all eight facings and exports what it shows as APNG, WebP, GIF, a sprite sheet, the game's own sprite pictures, or the game's sprite files. The original game has no such tool; this is Bifrost's own.

Open it on a running host at `/addons/item-previewer/` with the invite, the same way you open the game:

```
http://127.0.0.1:8099/addons/item-previewer/#invite=<token>
```

A tab that already has the game open needs no invite in the address. The whole look is kept after `#`, so a copied link opens the same picture.

## How it fits in

The game doesn't load anything from this folder. The page imports the game client's modules from the site root (`/assets.mjs`, `/i18n.mjs`, `/ui/dom.mjs`, `/render/look.mjs`, `/render/actor.mjs`, `/formats/*.mjs`), and everything else it needs lives here:

| File | What it does |
| --- | --- |
| `index.html`, `preview.mjs`, `preview.css` | The page. |
| `strings.mjs` | The page's own English text. |
| `catalogue.mjs` | Reads every item, headgear and garment look, and job from the host's text tables. |
| `render.mjs` | Draws a look in any action, frame and facing. It's built on the game's own drawing helpers. |
| `formats/` | Writers for APNG, GIF, WebP and ZIP. |
| `test/` | Tests for the writers, run by `npm run test:addons`. The server never serves them. |

The server serves `addons/<name>/` at `/addons/<name>/` (`server/web.mjs`). Removing this folder removes the page and nothing else.
