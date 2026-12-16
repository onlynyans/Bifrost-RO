// Zoom slider add-on: what makes 1x truly sharp. Being the right size is not enough: a sprite an odd number of pixels
// wide has its edges on half pixels, and one farther from the camera than the player is a little smaller than 1x.
// Either way every pixel is mixed with its neighbour. So at 1x, and only then, each sprite is moved by less than a
// pixel onto the screen's own pixels, and drawn at exactly its own size wherever it stands.

// Halves always round the same way. The small extra keeps a value that should be exactly a half, but for the
// camera's rounding errors, from flickering between two pixels.
const whole = value => Math.floor(value + 0.5 + 0.01)

/**
 * Puts one quad (client/render/sprites.mjs layerQuad) on whole pixels, in place.
 * @param {{ corners: number[], anchor: number[], rect: { width: number, height: number } }} quad
 * @param {{ view: ArrayLike<number>, projection: ArrayLike<number>, viewProjection: ArrayLike<number> }} camera
 * @param {number} width the canvas in its own pixels
 * @param {number} height
 * @param {number} artPixel world units per sprite pixel
 */
export function snapQuad(quad, camera, width, height, artPixel) {
  const { view, projection, viewProjection: m } = camera
  const { anchor, corners, rect } = quad
  const [x, y, z] = anchor
  const w = m[3] * x + m[7] * y + m[11] * z + m[15]
  if (w <= 0) return
  // Where the feet are on the canvas, and how many of its pixels one world unit takes there.
  const footX = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * width
  const footY = ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5) * height
  const perUnit = (projection[5] * height) / (2 * w)
  // The corners, in sprite pixels right of and above the feet: bottom left, bottom right, top left, top right.
  const places = [0, 1, 2, 3].map(corner => {
    let right = 0
    let up = 0
    for (let axis = 0; axis < 3; axis++) {
      const away = corners[corner * 3 + axis] - anchor[axis]
      right += away * view[axis * 4]
      up += away * view[axis * 4 + 1]
    }
    return [right / artPixel, up / artPixel]
  })
  const [bottomLeft, bottomRight, topLeft] = places
  // A layer the animation turns or stretches has no pixels of its own to keep; it only moves with its feet.
  const upright = Math.abs(bottomRight[1] - bottomLeft[1]) < 0.01
    && Math.abs(bottomRight[0] - bottomLeft[0] - rect.width) < 0.01 && Math.abs(topLeft[1] - bottomLeft[1] - rect.height) < 0.01
  const shiftX = upright ? whole(bottomLeft[0]) - bottomLeft[0] : 0
  const shiftY = upright ? whole(bottomLeft[1]) - bottomLeft[1] : 0
  places.forEach(([right, up], corner) => {
    const alongX = (whole(footX) + right + shiftX - footX) / perUnit
    const alongY = (whole(footY) + up + shiftY - footY) / perUnit
    for (let axis = 0; axis < 3; axis++) corners[corner * 3 + axis] = anchor[axis] + view[axis * 4] * alongX + view[axis * 4 + 1] * alongY
  })
}

/** Has the scene's sprites go through snapQuad while `active()` says so. */
export function installCrisp(scene, artPixel, active) {
  const draw = scene.sprites.draw.bind(scene.sprites)
  scene.sprites.draw = (camera, quads, lighting) => {
    if (active()) for (const quad of quads) snapQuad(quad, camera, scene.canvas.width, scene.canvas.height, artPixel)
    draw(camera, quads, lighting)
  }
}
