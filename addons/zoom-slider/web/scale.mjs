// Zoom slider add-on: the arithmetic. No page and no game in here, so it is tested on its own.

/**
 * The camera distance at which one pixel of a sprite covers one pixel of the canvas. Sprites are drawn `artPixel`
 * world units per pixel (client/render/sprites.mjs) by a perspective camera with a vertical field of view of `fov`
 * radians. The canvas is counted in its own pixels, which already follow the display's scaling, so 125%, 150% and
 * 175% screens need nothing more.
 */
export function distanceAtOne(canvasHeight, fov, artPixel) {
  return (canvasHeight * artPixel) / (2 * Math.tan(fov / 2))
}

// The slider's place, 0 (far) to 1 (close), and the distance it stands for. Equal steps of the slider multiply the
// size equally, as the wheel does.
export const placeOf = (distance, { near, far }) => Math.min(1, Math.max(0, Math.log(far / distance) / Math.log(far / near)))
export const distanceOf = (place, { near, far }) => far * (near / far) ** Math.min(1, Math.max(0, place))

/** "1x" only for the exact size; anything else keeps its decimal, so 1.0x means "almost". */
export const label = (size, exact) => (exact ? "1x" : `${size.toFixed(1)}x`)

/**
 * The CSS length that gives the canvas exactly as many pixels as the screen has under it. The game rounds a side to
 * whole CSS pixels before it multiplies by the display's scaling, so at 125% the canvas can come out a pixel short or
 * long, and the browser then stretches the whole picture by that pixel, which softens it. Some pixel counts cannot be
 * reached that way; then the next larger one is taken, and the pixel too many lies outside the window.
 */
export function wholePixelSide(cssSide, ratio) {
  const wanted = Math.round(cssSide * ratio)
  for (let side = Math.max(1, Math.floor(cssSide) - 1); ; side++) {
    const pixels = Math.round(side * ratio)
    if (pixels >= wanted) return pixels / ratio
  }
}
