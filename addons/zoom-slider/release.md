# Zoom slider add-on

Marker: `Zoom slider add-on`

**Status:** on `mine`; not released.

A small slider in the game's bottom right corner that zooms the camera. Clicking it goes to 1x, where one sprite pixel is one screen pixel at any display scaling. `addons/zoom-slider/README.md` says how it works.

## For hosts

- **Settings:** none. It is on for everyone who opens the game; a page that is already open needs a reload.
- **Turn it off:** delete the two lines marked "Zoom slider add-on" in `client/index.html`.
- **Remove it:** turn it off, then delete every file under **Added**.
- **Known gaps:** above 200% display scaling the browser enlarges the game's picture, so 1x is not one screen pixel there.

## Added

- `addons/zoom-slider/web/zoom-slider.mjs`: the slider and its link to the game.
- `addons/zoom-slider/web/scale.mjs`: the arithmetic of 1x and of the slider.
- `addons/zoom-slider/web/crisp.mjs`: puts sprites on whole screen pixels at 1x.
- `addons/zoom-slider/README.md`: what it does, its limits and how it fits in.
- `addons/zoom-slider/test/zoom-slider.test.mjs`: its tests.
- `addons/zoom-slider/release.md`: this file.

## Changed

- `client/index.html`: one script tag that loads the add-on.
