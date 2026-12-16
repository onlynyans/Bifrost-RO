# Zoom slider add-on

A small slider in the bottom right corner of the game, for a mouse whose wheel only moves in steps. The original client has no such control; this is Bifrost's own.

- **Drag** it to zoom: right is closer, left is farther. The wheel still works, and the slider follows it.
- **Click** it, anywhere, to go to **1x**: one pixel of a sprite is one pixel of your screen. The notch marks 1x, and a drag catches on it.
- With the keyboard: Tab to it, then the arrow keys zoom and Enter or Space goes to 1x.

It hides on touch screens, where two fingers zoom, and moves above the skill bar when that has the corner.

## 1x and the display's scaling

1x counts the screen's own pixels, so it is the same size of pixel at 100%, 125%, 150% and 175% in Windows, or with the browser's zoom changed. It stays 1x when the window is resized. Three things make it sharp, and they apply only at 1x:

- The camera goes to the distance where a sprite pixel and a screen pixel are the same size.
- Every character, monster and item is moved by less than a pixel onto the screen's pixels and drawn at exactly its own size. Without that, a sprite an odd number of pixels wide sits on half pixels and blurs, and those farther away are a little smaller than 1x.
- The game's picture gets exactly as many pixels as the window has. At 125% and the like it can otherwise be one pixel off, and the browser then stretches it.

Limits:

- Only sprites have a 1x. The ground, buildings and skill effects are 3D, and are drawn as always.
- **Smooth sprite edges** in the Options window softens sprites on purpose, at 1x too.
- Above 200% scaling the game draws two pixels for each CSS pixel and the browser enlarges the rest, so 1x is the sharpest the game can draw, not one screen pixel.

## Files

- `web/zoom-slider.mjs`: the slider, and everything that touches the game.
- `web/scale.mjs`: the arithmetic.
- `web/crisp.mjs`: puts sprites on whole pixels at 1x.
- `test/`: `node --test "addons/zoom-slider/test/*.test.mjs"`.

The server serves `web/` at `/addons/zoom-slider/`. The game's page loads `zoom-slider.mjs` from there with one script tag in `client/index.html`. No game module knows about it: it works through `window.bifrost`, wrapping the camera's `scale` and the sprite renderer's `draw` on the running game, and its styles live in a shadow root. `addons/zoom-slider/release.md` says how to turn it off.
