// Skill and event effects drawn over the world: the game's own STR animations (Fire Wall, Storm Gust, hit
// sparks, ...) and a few effects drawn by Bifrost itself where the game's file is unreadable or the
// original is built into the game program (the casting circle under a caster).
//
// STR effects are flat pictures facing the camera, laid out in the effect's own pixels with the anchor
// (usually the target's feet) at (320, 320) and y growing downwards. A pixel is the same size as a sprite
// pixel. Ground effects lie flat on the floor.
import { layerState, parseStr } from "../formats/str.mjs"
import { createProgram, textureFromRgba } from "./gl.mjs"
import { layerQuad, loadSheet, spritePixelSize } from "./sprites.mjs"

const vertexSource = `#version 300 es
precision highp float;
in vec3 aPosition;
in vec2 aUv;
uniform mat4 uViewProjection;
uniform vec3 uAnchor;
uniform vec3 uTowardsEye;
uniform float uPull;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
  // Like sprites, an upright effect takes the depth of the spot it is anchored to, pulled towards the camera
  // by at least its own size, so neither the ground nor its target cuts it. A flat one keeps its own depth.
  if (uPull >= 0.0) {
    vec4 anchor = uViewProjection * vec4(uAnchor + uTowardsEye * uPull, 1.0);
    gl_Position.z = (anchor.z / anchor.w) * gl_Position.w;
  }
}`

const fragmentSource = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTexture;
uniform vec4 uColor;
uniform float uDiscardBlack;
out vec4 outColor;
void main() {
  // A picture turned inside its square (the ground cast circle) reaches past its edges at the corners.
  if (vUv.x < 0.0 || vUv.x > 1.0 || vUv.y < 0.0 || vUv.y > 1.0) discard;
  vec4 tex = texture(uTexture, vUv);
  outColor = tex * uColor;
  if (outColor.a < 0.004) discard;
  if (uDiscardBlack > 0.5 && tex.r < 0.008 && tex.g < 0.008 && tex.b < 0.008) discard;
}`

// Direct3D blend factors as STR files name them.
const blendFactor = (gl, value) => ({
  1: gl.ZERO, 2: gl.ONE, 3: gl.SRC_COLOR, 4: gl.ONE_MINUS_SRC_COLOR, 5: gl.SRC_ALPHA, 6: gl.ONE_MINUS_SRC_ALPHA,
  7: gl.DST_ALPHA, 8: gl.ONE_MINUS_DST_ALPHA, 9: gl.DST_COLOR, 10: gl.ONE_MINUS_DST_COLOR, 11: gl.SRC_ALPHA_SATURATE,
  12: gl.SRC_ALPHA, 13: gl.ONE_MINUS_SRC_ALPHA,
}[value] ?? gl.ONE)

const turn = Math.PI * 2 / 1024
const arrowSprite = "data/sprite/npc/skel_archer_arrow"
const falconSprite = "data/sprite/\uC774\uD329\uD2B8/\uB9E4"
// How many quads go to the graphics card in one call.
const quadsPerCall = 64

export class EffectRenderer {
  #gl
  #program
  #vertexArray
  #buffer
  #scratch = new Float32Array(quadsPerCall * 6 * 5)

  constructor(gl) {
    this.#gl = gl
    this.#program = createProgram(gl, vertexSource, fragmentSource, "effects")
    this.#vertexArray = gl.createVertexArray()
    gl.bindVertexArray(this.#vertexArray)
    this.#buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.#scratch.byteLength, gl.DYNAMIC_DRAW)
    const { program } = this.#program
    for (const [name, size, offset] of [["aPosition", 3, 0], ["aUv", 2, 12]]) {
      const location = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 20, offset)
    }
    gl.bindVertexArray(null)
  }

  // `quads`: { texture, corners: [x,y,z]*4 (top left, top right, bottom left, bottom right), color: rgba 0..1,
  // blend: [src, dst] as Direct3D factors, anchor: [x,y,z], flat: lies in the world as it is (no pull
  // towards the camera), uv: [left, right] the part of the texture's width it shows (all of it unless given),
  // uvs: [u, v] for each corner in the same order as `corners`, in place of `uv` }.
  // Flat quads that follow each other with the same texture, colour and blending go to the graphics card
  // together: a ring of forty pieces is one call, not forty.
  draw(camera, quads) {
    if (!quads.length) return
    const gl = this.#gl
    const { program, uniforms } = this.#program
    gl.useProgram(program)
    gl.uniformMatrix4fv(uniforms.uViewProjection, false, camera.viewProjection)
    gl.uniform1i(uniforms.uTexture, 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindVertexArray(this.#vertexArray)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer)
    gl.enable(gl.BLEND)
    gl.depthMask(false)
    const towards = camera.eye.map((value, axis) => value - camera.target[axis])
    const length = Math.hypot(...towards) || 1
    gl.uniform3f(uniforms.uTowardsEye, towards[0] / length, towards[1] / length, towards[2] / length)
    const scratch = this.#scratch
    const alike = (a, b) => a.flat && b.flat && Boolean(a.discardBlack) === Boolean(b.discardBlack)
      && a.texture === b.texture && a.blend[0] === b.blend[0] && a.blend[1] === b.blend[1]
      && a.color[0] === b.color[0] && a.color[1] === b.color[1] && a.color[2] === b.color[2] && a.color[3] === b.color[3]
    for (let first = 0; first < quads.length;) {
      const quad = quads[first]
      let count = 0
      // Two triangles a quad: top left, top right, bottom left; bottom left, top right, bottom right.
      while (first + count < quads.length && count < quadsPerCall && (count === 0 || alike(quad, quads[first + count]))) {
        const { corners, uv, uvs } = quads[first + count]
        const left = uv ? uv[0] : 0
        const right = uv ? uv[1] : 1
        let at = count * 30
        for (const corner of [0, 1, 2, 2, 1, 3]) {
          scratch[at++] = corners[corner * 3]
          scratch[at++] = corners[corner * 3 + 1]
          scratch[at++] = corners[corner * 3 + 2]
          scratch[at++] = uvs ? uvs[corner * 2] : corner % 2 ? right : left
          scratch[at++] = uvs ? uvs[corner * 2 + 1] : corner < 2 ? 0 : 1
        }
        count++
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, scratch.subarray(0, count * 30))
      gl.blendFunc(blendFactor(gl, quad.blend[0]), blendFactor(gl, quad.blend[1]))
      gl.uniform4fv(uniforms.uColor, quad.color)
      gl.uniform1f(uniforms.uDiscardBlack, quad.discardBlack ? 1 : 0)
      gl.uniform3fv(uniforms.uAnchor, quad.anchor)
      let extent = 0
      if (!quad.flat) {
        for (let corner = 0; corner < 4; corner++) {
          extent = Math.max(extent, Math.hypot(...quad.anchor.map((value, axis) => quad.corners[corner * 3 + axis] - value)))
        }
      }
      gl.uniform1f(uniforms.uPull, quad.flat ? -1 : 1.5 + extent)
      gl.bindTexture(gl.TEXTURE_2D, quad.texture)
      gl.drawArrays(gl.TRIANGLES, 0, count * 6)
      first += count
    }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }
}

// Corners for an STR layer, in world space: facing the camera, or (`flat`) lying on the ground with the
// picture's top to the north.
function strCorners(state, origin, camera, scale, flat = false) {
  const view = camera.view
  const right = flat ? [1, 0, 0] : [view[0], view[4], view[8]]
  const up = flat ? [0, 0, -1] : [view[1], view[5], view[9]]
  const angle = state.angle * turn
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const px = state.position[0] - 320
  const py = state.position[1] - 320
  // Classic RO STR files sit 0.5 cells lower along camera-up so (320, 320) anchors cleanly at the actor's feet.
  const verticalBase = flat ? 0 : 0.5
  const corner = index => {
    const x = state.xy[index]
    const y = state.xy[index + 4]
    const sx = (px + x * cos - y * sin) * scale
    const sy = (py + x * sin + y * cos) * scale
    // A flat one is lifted a hair off the ground, so the ground does not show through it in stripes.
    return origin.map((value, axis) => value + right[axis] * sx - up[axis] * (sy + verticalBase) + (flat && axis === 1 ? 0.04 : 0))
  }
  // The file goes clockwise from the top left; the strip wants top left, top right, bottom left, bottom right.
  return [...corner(0), ...corner(1), ...corner(3), ...corner(2)]
}

// The outline of a ground cell: a soft square frame with stronger corners.
function paintCell(context, size) {
  context.clearRect(0, 0, size, size)
  context.strokeStyle = "rgba(255, 255, 255, 0.55)"
  context.lineWidth = size / 16
  context.strokeRect(size / 12, size / 12, size - size / 6, size - size / 6)
  context.fillStyle = "rgba(255, 255, 255, 0.16)"
  context.fillRect(size / 12, size / 12, size - size / 6, size - size / 6)
  context.strokeStyle = "white"
  context.lineWidth = size / 10
  const arm = size / 4
  const inset = size / 12
  for (const [x, y, dx, dy] of [[inset, inset, 1, 1], [size - inset, inset, -1, 1], [inset, size - inset, 1, -1], [size - inset, size - inset, -1, -1]]) {
    context.beginPath()
    context.moveTo(x + dx * arm, y)
    context.lineTo(x, y)
    context.lineTo(x, y + dy * arm)
    context.stroke()
  }
}

// A clean 1x1 ground-field tile (Volcano, Deluge, Violent Gale, Land Protector, Gravitation Field, Evil Land):
// soft translucent fill with a crisp beveled cell frame and subtle inner diamond so multi-cell fields tile
// seamlessly underfoot without overlapping or blowing out into a bright blob.
function paintFieldTile(context, size) {
  context.clearRect(0, 0, size, size)
  const inset = size * 0.055
  const span = size - inset * 2
  const c = size / 2
  const fill = context.createRadialGradient(c, c, size * 0.08, c, c, size * 0.62)
  fill.addColorStop(0, "rgba(255, 255, 255, 0.24)")
  fill.addColorStop(0.72, "rgba(255, 255, 255, 0.34)")
  fill.addColorStop(1, "rgba(255, 255, 255, 0.52)")
  context.fillStyle = fill
  context.fillRect(inset, inset, span, span)
  context.strokeStyle = "rgba(255, 255, 255, 0.85)"
  context.lineWidth = Math.max(2, size * 0.032)
  context.strokeRect(inset, inset, span, span)
  context.strokeStyle = "rgba(255, 255, 255, 0.42)"
  context.lineWidth = Math.max(1.5, size * 0.018)
  const r = size * 0.33
  context.beginPath()
  context.moveTo(c, c - r)
  context.lineTo(c + r, c)
  context.lineTo(c, c + r)
  context.lineTo(c - r, c)
  context.closePath()
  context.stroke()
}

// Textures Bifrost draws itself, white so that a colour tints them.
function makeTexture(gl, size, paint) {
  const canvas = new OffscreenCanvas(size, size)
  const context = canvas.getContext("2d")
  paint(context, size)
  const { data } = context.getImageData(0, 0, size, size)
  return textureFromRgba(gl, new Uint8Array(data.buffer), size, size, { repeat: false })
}

function paintCircle(context, size) {
  const c = size / 2
  context.translate(c, c)
  context.strokeStyle = "white"
  context.shadowColor = "white"
  context.shadowBlur = size * 0.02
  const ring = (radius, width) => {
    context.lineWidth = width
    context.beginPath()
    context.arc(0, 0, radius, 0, Math.PI * 2)
    context.stroke()
  }
  ring(c * 0.92, size * 0.018)
  ring(c * 0.8, size * 0.008)
  ring(c * 0.46, size * 0.012)
  // Rune-like marks between the outer rings, and a six-pointed star inside.
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2
    context.save()
    context.rotate(a)
    context.lineWidth = size * 0.008
    context.beginPath()
    if (i % 2) {
      context.moveTo(c * 0.83, -size * 0.012)
      context.lineTo(c * 0.89, size * 0.012)
    } else {
      context.arc(c * 0.86, 0, size * 0.012, 0, Math.PI * 2)
    }
    context.stroke()
    context.restore()
  }
  context.lineWidth = size * 0.01
  for (const offset of [0, Math.PI / 3]) {
    context.beginPath()
    for (let i = 0; i <= 3; i++) {
      const a = offset + (i / 3) * Math.PI * 2 - Math.PI / 2
      const x = Math.cos(a) * c * 0.78
      const y = Math.sin(a) * c * 0.78
      if (i) context.lineTo(x, y)
      else context.moveTo(x, y)
    }
    context.stroke()
  }
}

function paintGlow(context, size) {
  const c = size / 2
  const gradient = context.createRadialGradient(c, c, 0, c, c, c)
  gradient.addColorStop(0, "rgba(255,255,255,1)")
  gradient.addColorStop(0.25, "rgba(255,255,255,0.55)")
  gradient.addColorStop(1, "rgba(255,255,255,0)")
  context.fillStyle = gradient
  context.fillRect(0, 0, size, size)
}

// A Monk/Champion Spirit Sphere: crisp 3D-shaded azure crystal orb with deep cobalt rim and white specular
// highlight, rendered with standard alpha blending so it stays vivid blue even on bright Prontera stone.
function paintSpiritSphere(context, size) {
  const c = size / 2
  // Subtle blue aura outside the orb.
  const halo = context.createRadialGradient(c, c, c * 0.45, c, c, c * 0.96)
  halo.addColorStop(0, "rgba(45, 135, 255, 0.55)")
  halo.addColorStop(0.6, "rgba(65, 165, 255, 0.22)")
  halo.addColorStop(1, "rgba(65, 165, 255, 0)")
  context.fillStyle = halo
  context.beginPath()
  context.arc(c, c, c * 0.96, 0, Math.PI * 2)
  context.fill()
  // Shaded 3D glass sphere body (off-center highlight for spherical depth).
  const r = c * 0.62
  const body = context.createRadialGradient(c - r * 0.28, c - r * 0.28, r * 0.08, c, c, r)
  body.addColorStop(0, "rgba(255, 255, 255, 0.98)")
  body.addColorStop(0.28, "rgba(155, 232, 255, 0.95)")
  body.addColorStop(0.68, "rgba(42, 134, 245, 0.94)")
  body.addColorStop(1, "rgba(18, 66, 175, 0.96)")
  context.fillStyle = body
  context.beginPath()
  context.arc(c, c, r, 0, Math.PI * 2)
  context.fill()
  // Crisp rim & bright specular glint.
  context.strokeStyle = "rgba(180, 235, 255, 0.85)"
  context.lineWidth = Math.max(1.5, size * 0.03)
  context.stroke()
  context.fillStyle = "rgba(255, 255, 255, 0.95)"
  context.beginPath()
  context.arc(c - r * 0.3, c - r * 0.32, r * 0.2, 0, Math.PI * 2)
  context.fill()
}

// A Gunslinger golden coin: shaded metallic gold disc with specular shine.
function paintCoinSphere(context, size) {
  const c = size / 2
  const r = c * 0.62
  const body = context.createRadialGradient(c - r * 0.28, c - r * 0.28, r * 0.08, c, c, r)
  body.addColorStop(0, "rgba(255, 252, 215, 0.98)")
  body.addColorStop(0.35, "rgba(255, 212, 72, 0.96)")
  body.addColorStop(0.75, "rgba(210, 138, 18, 0.96)")
  body.addColorStop(1, "rgba(130, 74, 6, 0.98)")
  context.fillStyle = body
  context.beginPath()
  context.arc(c, c, r, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = "rgba(255, 240, 160, 0.9)"
  context.lineWidth = Math.max(1.5, size * 0.035)
  context.stroke()
}

// Neutral grayscale 3D orb tinted per Ninja charm element.
function paintCharmSphere(context, size) {
  const c = size / 2
  const r = c * 0.62
  const body = context.createRadialGradient(c - r * 0.25, c - r * 0.25, r * 0.08, c, c, r)
  body.addColorStop(0, "rgba(255, 255, 255, 0.98)")
  body.addColorStop(0.4, "rgba(220, 220, 220, 0.94)")
  body.addColorStop(1, "rgba(90, 90, 90, 0.96)")
  context.fillStyle = body
  context.beginPath()
  context.arc(c, c, r, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = "rgba(255, 255, 255, 0.8)"
  context.lineWidth = Math.max(1.5, size * 0.03)
  context.stroke()
}

// The ring under what can be acted on: four arcs with gaps between them, like the marks of a target.
function paintRing(context, size) {
  const c = size / 2
  context.strokeStyle = "white"
  context.lineCap = "round"
  context.shadowColor = "white"
  context.shadowBlur = size * 0.04
  context.lineWidth = size * 0.075
  for (let quarter = 0; quarter < 4; quarter++) {
    const from = quarter * (Math.PI / 2) + 0.3
    context.beginPath()
    context.arc(c, c, c * 0.8, from, from + Math.PI / 2 - 0.6)
    context.stroke()
  }
  context.shadowBlur = 0
  context.globalAlpha = 0.35
  context.lineWidth = size * 0.02
  context.beginPath()
  context.arc(c, c, c * 0.62, 0, Math.PI * 2)
  context.stroke()
}

// The shadow under a character: dark in the middle, fading out to nothing at its rim.
function paintShadow(context, size) {
  const c = size / 2
  const gradient = context.createRadialGradient(c, c, 0, c, c, c)
  gradient.addColorStop(0, "rgba(255,255,255,1)")
  gradient.addColorStop(0.55, "rgba(255,255,255,0.9)")
  gradient.addColorStop(0.8, "rgba(255,255,255,0.4)")
  gradient.addColorStop(1, "rgba(255,255,255,0)")
  context.fillStyle = gradient
  context.fillRect(0, 0, size, size)
}

// The light of a warp portal: slanting streaks that fade towards the top. Its left side continues its
// right, so that copies of it side by side make one band that winds upwards.
function paintSwirl(context, size) {
  context.clearRect(0, 0, size, size)
  context.lineCap = "round"
  context.shadowColor = "white"
  context.shadowBlur = size * 0.07
  for (const [offset, width, strength] of [[0.05, 0.13, 0.9], [0.4, 0.07, 0.6], [0.7, 0.1, 0.75]]) {
    context.strokeStyle = `rgba(255, 255, 255, ${strength})`
    context.lineWidth = size * width
    // The same streak one picture to the left and to the right, for the parts that cross the sides.
    for (const shift of [-1, 0, 1]) {
      context.beginPath()
      context.moveTo((offset + shift) * size, size)
      context.lineTo((offset + shift + 0.5) * size, 0)
      context.stroke()
    }
  }
  context.shadowBlur = 0
  const fade = context.createLinearGradient(0, 0, 0, size)
  fade.addColorStop(0, "rgba(0,0,0,1)")
  fade.addColorStop(0.75, "rgba(0,0,0,0.15)")
  fade.addColorStop(1, "rgba(0,0,0,0)")
  context.globalCompositeOperation = "destination-out"
  context.fillStyle = fade
  context.fillRect(0, 0, size, size)
}

// A warp portal, as the game builds it: cones of light from its ring picture (effect/ring_blue.tga), wider
// at the top than at the ground. A cone starts wide and draws in to nothing over four seconds, rising to
// its full height half way and sinking again, and comes and goes softly. Four follow each other a second
// apart, in two sizes, so the portal is rings of blue light for ever running in to its middle. Small
// lights (effect/pok1.tga) rise round it. The sizes are in cells. The game adds the light to the picture;
// here it is laid over it, see-through, so that the rings are blue on pale paving too, where light added
// to what is nearly white already cannot be seen.
const portalCones = [{ foot: 2, top: 3.3 }, { foot: 1.9, top: 3.2 }]
const portalCone = { height: 1.1, lasts: 4000, apart: 1000, waves: 4, strength: 0.4, color: [0.5, 0.5, 1], sides: 20 }
const portalSparks = { count: 5, lasts: 1000, apart: 300, reach: 1.5, rise: 2, size: 0.42, color: [0.78, 0.9, 1] }
// A portal further from the middle of the picture than this, in cells, is not drawn.
const portalSight = 45

// A number between 0 and 1 that is always the same for the same two whole numbers.
const scatter = (a, b) => {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return value - Math.floor(value)
}

function paintBeam(context, size) {
  const gradient = context.createLinearGradient(0, 0, size, 0)
  gradient.addColorStop(0, "rgba(255,255,255,0)")
  gradient.addColorStop(0.5, "rgba(255,255,255,1)")
  gradient.addColorStop(1, "rgba(255,255,255,0)")
  context.fillStyle = gradient
  context.fillRect(0, 0, size, size)
  const fade = context.createLinearGradient(0, 0, 0, size)
  fade.addColorStop(0, "rgba(0,0,0,1)")
  fade.addColorStop(0.2, "rgba(0,0,0,0)")
  context.globalCompositeOperation = "destination-out"
  context.fillStyle = fade
  context.fillRect(0, 0, size, size)
}

// Colours of the casting circle by the skill's element.
export const elementColors = {
  neutral: [0.75, 0.85, 1], fire: [1, 0.45, 0.2], water: [0.35, 0.65, 1], wind: [1, 0.95, 0.4], earth: [0.85, 0.65, 0.35],
  holy: [1, 1, 0.85], shadow: [0.7, 0.4, 1], ghost: [0.75, 0.55, 1], poison: [0.55, 1, 0.45], undead: [0.6, 0.45, 0.7],
}

// The elements in the order the game numbers them (a cast packet's `property`).
export const elementNames = ["neutral", "water", "earth", "fire", "wind", "poison", "holy", "shadow", "ghost", "undead"]

// The light that rises round a caster for as long as a cast lasts, by the spell's element: the game's
// EF_BEGINSPELL, EF_BEGINSPELL2 to 7 and EF_DARKCASTING. Each layer is an open cylinder from one of the
// game's ring pictures. Sizes are in cells (a radius at the foot and at the top, and a height); `grow` is
// what opens up during the first second: the height ("height") or the top ("top"). `add` blends by adding
// light. Every layer fades in over the first quarter of the cast and out over the last.
const auraLayer = (texture, color, alpha, grow, height, bottom, top, { spin = true, add = true } = {}) => ({ texture, color, alpha, grow, height, bottom, top, spin, add })
const flaring = (texture, color) => [auraLayer(texture, color, 0.8, "top", 4, 1, 5)]
const columned = (texture, color, alphas, heights, bottoms = [1, 1, 1], tops = [1, 1.3, 4], options) => [
  auraLayer(texture, color, alphas[0], "height", heights[0], bottoms[0], tops[0], options),
  auraLayer(texture, color, alphas[1], "height", heights[1], bottoms[1], tops[1], options),
  auraLayer(texture, color, alphas[2], "top", heights[2], bottoms[2], tops[2], options),
]
export const castAuras = {
  neutral: [auraLayer("ring_yellow.tga", [1, 1, 1], 0.8, "top", 4, 1, 5, { spin: false })],
  water: columned("ring_blue.tga", [0.5, 0.5, 1], [0.2, 0.2, 0.6], [30, 1, 3]),
  // The game lays the earth aura over the scene rather than adding light, but at full strength under
  // Bifrost's glow that turns into a white blob, so it adds light like the others.
  earth: columned("ring_yellow.tga", [1, 1, 1], [0.5, 1, 1], [30, 3, 3], [1, 1.1, 1], [1, 1.2, 4]),
  fire: columned("ring_red.tga", [1, 0.4, 0.4], [0.3, 0.7, 0.7], [30, 2, 3]),
  wind: columned("ring_white.tga", [0.6, 1, 0.6], [0.3, 0.6, 0.6], [30, 2, 3]),
  poison: columned("ring_purple.tga", [0.8, 0.8, 0.8], [0.3, 0.7, 0.7], [30, 3, 3]),
  holy: flaring("ring_white.tga", [1, 1, 1]),
  shadow: flaring("ring_black.tga", [1, 1, 1]),
  ghost: flaring("ring_white.tga", [1, 1, 1]),
  undead: flaring("ring_black.tga", [1, 1, 1]),
}

export class Effects {
  constructor(gl, assets) {
    this.gl = gl
    this.assets = assets
    this.renderer = new EffectRenderer(gl)
    this.files = new Map()
    this.textures = new Map()
    this.playing = []
    this.pings = []
    this.cursor = undefined
    // The cells a skill aimed at the ground would reach (their corners), and the cells that skills being
    // cast on a spot will reach.
    this.area = undefined
    this.cell = makeTexture(gl, 64, paintCell)
    this.fieldTile = makeTexture(gl, 128, paintFieldTile)
    this.circle = makeTexture(gl, 256, paintCircle)
    this.glow = makeTexture(gl, 64, paintGlow)
    this.spiritSphere = makeTexture(gl, 64, paintSpiritSphere)
    this.coinSphere = makeTexture(gl, 64, paintCoinSphere)
    this.charmSphere = makeTexture(gl, 64, paintCharmSphere)
    this.beam = makeTexture(gl, 64, paintBeam)
    this.shadow = makeTexture(gl, 64, paintShadow)
    this.swirl = makeTexture(gl, 128, paintSwirl)
    this.ring = makeTexture(gl, 128, paintRing)
    this.solid = textureFromRgba(gl, new Uint8Array([255, 255, 255, 255]), 1, 1, { repeat: false })
    this.effectSprites = new Map()
    this.portals = []
  }

  // An STR file and its textures, loaded once. Resolves to undefined when the game files lack it.
  #load(name) {
    if (!this.files.has(name)) {
      const path = `data/texture/effect/${name}.str`
      const folder = path.slice(0, path.lastIndexOf("/") + 1)
      this.files.set(name, this.assets.bytes(path).then(async bytes => {
        if (!bytes) return undefined
        const str = parseStr(bytes)
        const textures = await Promise.all(str.layers.map(layer => Promise.all(layer.textures.map(file => this.#texture(folder + file)))))
        return { str, textures }
      }).catch(error => {
        console.warn(`Skipped effect ${name}: ${error.message}`)
        return undefined
      }))
    }
    return this.files.get(name)
  }

  #texture(path) {
    const key = path.toLowerCase()
    if (!this.textures.has(key)) {
      this.textures.set(key, this.assets.image(key).then(image => (image ? textureFromRgba(this.gl, image.rgba, image.width, image.height, { repeat: false }) : undefined)).catch(() => undefined))
    }
    return this.textures.get(key)
  }

  // Plays the game effect `name` at `at()` (a function giving the world anchor each frame, so it follows a
  // moving target). `loop` keeps it going until `stop()` is called on the returned handle.
  // `flat` lays it on the ground instead of standing it up to face the camera.
  play(name, at, { start = performance.now(), loop = false, scale = 1, delay = 0, flat = false } = {}) {
    const effect = { kind: "str", name, at, start: start + delay, loop, scale, flat, loaded: undefined, done: false }
    this.#load(name).then(loaded => {
      if (loaded) effect.loaded = loaded
      else effect.done = true
    })
    this.playing.push(effect)
    return { stop: () => { effect.done = true } }
  }

  // A built-in authentic RO 3D skill effect (Asura Strike horizontal kanji, EF_BEGINSPELL cast aura,
  // Fury 4-wave golden cylinders, Steel Body, Blessing, Increase/Decrease AGI, Heal, Magnum Break, Bolts, Projectiles).
  playBuiltin(name, at, { start = performance.now(), delay = 0, to, count = 1, duration = 0, element = "neutral", ground, appearance, seen } = {}) {
    const effect = { kind: "builtin", name, at, to, start: start + delay, count: Math.max(1, count), duration, element, ground, appearance, seen, done: false }
    this.playing.push(effect)
    return { stop: () => { effect.done = true } }
  }

  // Loads an effect texture from data/texture/effect/<file> and returns it once ready (undefined while loading).
  #effectTex(file) {
    const path = `data/texture/effect/${file}`
    const key = path.toLowerCase()
    if (!this.readyTex) this.readyTex = new Map()
    if (!this.readyTex.has(key)) {
      this.readyTex.set(key, undefined)
      this.#texture(path).then(tex => { this.readyTex.set(key, tex) })
    }
    return this.readyTex.get(key)
  }

  // One run through an action of an effect sprite ("sprite:<name>", or "sprite:<name>:<action>" for another action
  // than the first), standing where `origin` is (a character's feet: the sprite's own offsets lift it onto the
  // body). A sprite the game lacks ends the effect after a while.
  #spriteOnce(effect, origin, camera, age, quads) {
    const [name, action = 0] = effect.name.slice("sprite:".length).split(":")
    const act = this.effectSprites.get(`data/sprite/\uC774\uD329\uD2B8/${name}`)?.act.actions[action]
    if (act ? age >= act.frames.length * (act.interval || 100) : age > 3000) {
      effect.done = true
      return
    }
    this.#emitEffectSprite(quads, name, origin, camera, age, 1, [1, 1, 1, 1], { action: Number(action) })
  }

  // An emotion over a head (client/emotions.mjs): one run through action N of the game's emotion sprite, drawn
  // as the original client attaches it, at the top of the character with the sprite's own offsets, in plain
  // (not glowing) colours. `origin` is the head point the scene gives, so it follows a character that walks.
  #emotionOnce(effect, origin, camera, age, quads) {
    const action = Number(effect.name.slice("emotion:".length))
    const act = this.effectSprites.get(`data/sprite/\uC774\uD329\uD2B8/emotion`)?.act.actions[action]
    if (act ? age >= act.frames.length * (act.interval || 100) : age > 3000) {
      effect.done = true
      return
    }
    this.#emitEffectSprite(quads, "emotion", origin, camera, age, 1, [1, 1, 1, 1], { action, normal: true, glow: false })
  }

  // A picture that stays over someone's head for as long as an ailment lasts, as the original client draws it:
  // "status:<sprite>" loops the first action of one of the game's effect sprites (status-stun, status-sleep,
  // status-curse), and "status:emotion:<action>" plays an emotion once and holds its fullest frame, before it would
  // fade (the "..." fills in three dots, then fades out over its last frames). Plain colours, like
  // an emotion, as see-through as `appearance.alpha` says. It ends when the scene stops it, and is not drawn while
  // `seen` says its wearer can't be seen.
  #statusLoop(effect, origin, camera, age, quads) {
    if (effect.seen && !effect.seen()) return
    const [name, action = 0] = effect.name.slice("status:".length).split(":")
    const act = name === "emotion" && this.effectSprites.get(`data/sprite/\uC774\uD329\uD2B8/emotion`)?.act.actions[action]
    act && (act.held ??= act.frames.reduce((best, frame, index, frames) => {
      const ink = f => f.layers.reduce((sum, layer) => sum + (layer.sprIndex < 0 ? 0 : layer.color[3]), 0)
      return ink(frame) >= ink(frames[best]) ? index : best
    }, 0))
    const shown = act ? Math.min(age, (act.held + 0.5) * (act.interval || 100)) : age
    const alpha = effect.appearance?.alpha ?? 1
    this.#emitEffectSprite(quads, name, origin, camera, shown, 1, [1, 1, 1, alpha], { action: Number(action), normal: true, glow: false })
  }

  // An item's picture (item/<picture>.bmp in the game's interface folder) flying from the thrower to the target, turning.
  #thrownItem(effect, origin, camera, age, quads) {
    const target = effect.to?.()
    const duration = effect.duration || 200
    if (!target || age >= duration) {
      effect.done = true
      return
    }
    const path = `data/texture/\uC720\uC800\uC778\uD130\uD398\uC774\uC2A4/item/${effect.name.slice("thrown:".length)}.bmp`
    const key = path.toLowerCase()
    this.readyTex ??= new Map()
    if (!this.readyTex.has(key)) {
      this.readyTex.set(key, undefined)
      this.#texture(path).then(texture => { this.readyTex.set(key, texture) })
    }
    const texture = this.readyTex.get(key)
    if (!texture) return
    const t = age / duration
    const from = [origin[0], origin[1] + 1.05, origin[2]]
    const to = [target[0], target[1] + 1.05, target[2]]
    const at = from.map((value, axis) => value + (to[axis] - value) * t)
    this.#emitBillboard(quads, at, camera, texture, { hw: 0.3, angle: t * Math.PI * 4, blend: [5, 6], color: [1, 1, 1, 1] })
  }

  #emitEffectSprite(quads, name, at, camera, age, scale, color, { action = 0, rotation = 0, normal = false, glow, underfoot } = {}) {
    const path = name.startsWith("data/") ? name : `data/sprite/\uC774\uD329\uD2B8/${name}`
    if (!this.effectSprites.has(path)) {
      this.effectSprites.set(path, undefined)
      loadSheet(this.gl, this.assets, path).then(sheet => this.effectSprites.set(path, sheet)).catch(() => {})
    }
    const sheet = this.effectSprites.get(path)
    const act = sheet?.act.actions[action] ?? sheet?.act.actions[0]
    if (!act?.frames.length) return false
    const frame = act.frames[Math.floor(age / (act.interval || 100)) % act.frames.length]
    for (const layer of frame.layers) {
      if (layer.sprIndex < 0) continue
      const quad = layerQuad(sheet, {
        ...layer, x: layer.x * scale, y: layer.y * scale, rotation: (layer.rotation ?? 0) + rotation,
        scaleX: (layer.scaleX ?? 1) * scale, scaleY: (layer.scaleY ?? 1) * scale,
      }, at, camera)
      if (!quad) continue
      const { u0, v0, u1, v1 } = quad.rect
      const [left, right] = quad.mirrored ? [u1, u0] : [u0, u1]
      // Sprite atlas pixels are premultiplied; attenuate RGB as well for additive effects.
      const fade = color[3] * quad.color[3]
      const out = {
        texture: sheet.texture, corners: quad.corners, anchor: at, flat: false, blend: [2, normal ? 6 : 2],
        color: [quad.color[0] * color[0] * fade, quad.color[1] * color[1] * fade, quad.color[2] * color[2] * fade, fade],
        uvs: [left, v1, right, v1, left, v0, right, v0],
      }
      if (glow !== undefined) out.glow = glow
      if (underfoot) out.underfoot = true
      quads.push(out)
    }
    return true
  }

  #drawArrow(quads, from, to, camera, t) {
    const center = from.map((value, axis) => value + (to[axis] - value) * t)
    const view = camera.view
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2]
    const angle = Math.atan2(dx * view[1] + dy * view[5] + dz * view[9], dx * view[0] + dy * view[4] + dz * view[8])
    const color = [1, 1, 1, 1]
    // The arrow art points down in its sprite, so align its long axis to the shot.
    if (!this.#emitEffectSprite(quads, arrowSprite, center, camera, 0, 1, color, { rotation: -90 - angle * 180 / Math.PI, normal: true })) {
      this.#emitBillboard(quads, center, camera, this.beam, { hw: 0.1, hh: 0.34, angle: angle + Math.PI / 2, color })
    }
  }

  falconQuads(actors, heightAt, camera, now) {
    const quads = []
    for (const actor of actors) {
      const flight = actor.falconFlight
      const active = flight && now < flight.start + 2 * flight.travel
      if ((!(actor.option & 0x0010) && !active) || actor.dead || actor.opacity(now) <= 0) continue
      const feet = actor.anchorPoint(heightAt, now)
      const home = [feet[0] - 0.42, feet[1] + 1.7, feet[2] + 0.42]
      let position = home, direction = actor.direction
      if (active) {
        const elapsed = Math.max(0, now - flight.start)
        const outward = elapsed < flight.travel
        const from = outward ? flight.from : flight.target
        const to = outward ? flight.target : home
        const t = elapsed / flight.travel - (outward ? 0 : 1)
        const fromHeight = outward ? from[1] + 1.7 : from[1] + 0.8
        const toHeight = outward ? to[1] + 0.8 : to[1]
        position = [from[0] + (to[0] - from[0]) * t, fromHeight + (toHeight - fromHeight) * t + Math.sin(t * Math.PI) * 0.9,
          from[2] + (to[2] - from[2]) * t]
        direction = (6 - Math.round(Math.atan2(from[2] - to[2], to[0] - from[0]) / (Math.PI / 4)) + 8) % 8
      }
      const action = (direction + Math.round(camera.yaw * 4 / Math.PI) + 16) % 8
      const shade = actor.concealed && actor.intravision ? 0 : 1
      const options = { action, normal: true }
      const color = [shade, shade, shade, actor.opacity(now)]
      const rebirth = actor.look?.job === 4012
      if (!rebirth || !this.#emitEffectSprite(quads, falconSprite + "2", position, camera, now, 1, color, options)) {
        this.#emitEffectSprite(quads, falconSprite, position, camera, now, 1, color, options)
      }
    }
    return quads
  }

  devotionQuads(links, actors, heightAt, camera, now) {
    const quads = []
    const view = camera.view
    for (const [id, targets] of links) {
      const caster = actors.get(id)
      if (!caster || caster.dead || caster.opacity(now) <= 0) continue
      const from = caster.anchorPoint(heightAt, now)
      from[1] += 1.3
      for (const target of targets) {
        const actor = actors.get(target)
        if (!actor || actor.dead || actor.opacity(now) <= 0) continue
        const to = actor.anchorPoint(heightAt, now)
        to[1] += 1.3
        const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2]
        const screenX = dx * view[0] + dy * view[4] + dz * view[8]
        const screenY = dx * view[1] + dy * view[5] + dz * view[9]
        const length = Math.hypot(screenX, screenY)
        if (length < 0.04) continue
        const offset = [0, 4, 8].map(i => (view[i + 1] * screenX - view[i] * screenY) / length * 0.065)
        quads.push({
          texture: this.#effectTex("alpha_center.tga") ?? this.solid, anchor: from, flat: true, blend: [5, 2],
          color: [0.31, 0.42, 1, 0.45],
          corners: [...from.map((n, i) => n + offset[i]), ...to.map((n, i) => n + offset[i]),
            ...from.map((n, i) => n - offset[i]), ...to.map((n, i) => n - offset[i])],
        })
      }
    }
    return quads
  }

  // The glowing circle under a caster, in the colour of the spell's element, for `duration` milliseconds.
  castCircle(at, duration, element = "neutral", { start = performance.now(), size = 2.6 } = {}) {
    const effect = { kind: "circle", at, start, duration, color: elementColors[element] ?? elementColors.neutral, size, done: false }
    this.playing.push(effect)
    return { stop: () => { effect.done = true } }
  }

  // The light round a caster while a cast lasts, in the spell's element (`castAuras`).
  castAura(at, duration, element = "neutral", { start = performance.now() } = {}) {
    const effect = { kind: "aura", at, start, duration: Math.max(1, duration), layers: castAuras[element] ?? castAuras.neutral, done: false }
    this.playing.push(effect)
    return { stop: () => { effect.done = true } }
  }

  // The game's ground cast circle (magic_target.tga) on the spot a skill is being cast at: a square
  // `size` cells across that lies on the ground's slope, centred on `cell` when `size` is odd and on the
  // cell's south-west corner when it is even. The picture turns inside the square, slower the bigger it is,
  // and its strength pulses with the turn. `ground(x, y)` gives the world point of a cell corner.
  castTarget(ground, cell, size, duration, { start = performance.now(), side } = {}) {
    if (!(size > 0)) return { stop() {} }
    const first = { x: cell.x - Math.floor(size / 2), y: cell.y - Math.floor(size / 2) }
    const points = []
    for (let y = 0; y <= size; y++) for (let x = 0; x <= size; x++) points.push(ground(first.x + x, first.y + y))
    const effect = { kind: "target", at: () => points[0], points, size, start, duration, side, done: false }
    this.playing.push(effect)
    return { stop: () => { effect.done = true } }
  }

  // The game's lock-on mark (lockon128.tga) at the feet of whoever a skill is being cast at: it closes in
  // from fifteen cells across to three, turns, and flashes red. `ground(x, z)` gives the height of the
  // ground at a world point.
  lockOn(at, duration, { start = performance.now(), ground } = {}) {
    const effect = { kind: "lockon", at, start, duration, ground, done: false }
    this.playing.push(effect)
    return { stop: () => { effect.done = true } }
  }

  // A flash on a ground cell that was clicked: `corners` are its four corners in the world.
  ping(corners, { start = performance.now(), duration = 520 } = {}) {
    this.pings.push({ corners, start, duration })
  }

  // A warp portal at `at()`, for as long as that gives a place (or until stop() is called). The game
  // builds its portal in its program, from two of its pictures; Bifrost builds the same from the same.
  portal(at, { start = performance.now() } = {}) {
    const portal = { at, start, done: false, seed: this.portals.length + 1 }
    this.portals.push(portal)
    // The game's pictures, asked for once; until they are there (or where an installation lacks them)
    // Bifrost's own stand in.
    this.portalRing ??= this.#texture("data/texture/effect/ring_blue.tga").then(texture => { this.ringTexture = texture })
    this.portalSpark ??= this.#texture("data/texture/effect/pok1.tga").then(texture => { this.sparkTexture = texture })
    return { stop: () => { portal.done = true } }
  }

  // The portals' light this frame. They are part of the place, like a lamp, not something that happens,
  // so they are drawn apart from the effects (and do not start the glow).
  portalQuads(camera, now) {
    const quads = []
    this.portals = this.portals.filter(portal => !portal.done)
    const ringTexture = this.ringTexture ?? this.swirl
    const sparkTexture = this.sparkTexture ?? this.glow
    const view = camera.view
    const right = [view[0], view[4], view[8]]
    const up = [view[1], view[5], view[9]]
    for (const portal of this.portals) {
      const origin = portal.at()
      if (!origin) {
        portal.done = true
        continue
      }
      if (Math.hypot(origin[0] - camera.target[0], origin[2] - camera.target[2]) > portalSight) continue
      const age = now - portal.start
      for (const cone of portalCones) {
        for (let wave = 0; wave < portalCone.waves; wave++) {
          const life = ((age + wave * portalCone.apart) % portalCone.lasts) / portalCone.lasts
          const size = 1 - life
          const height = portalCone.height * (life < 0.5 ? life * 2 : (1 - life) * 2)
          const strength = portalCone.strength * Math.min(1, life * 4, (1 - life) * 4)
          if (strength <= 0.004 || size <= 0.01) continue
          const color = [...portalCone.color, strength]
          const point = (share, radius, lift) => {
            const angle = share * Math.PI * 2
            return [origin[0] + Math.sin(angle) * radius, origin[1] + 0.05 + lift, origin[2] + Math.cos(angle) * radius]
          }
          for (let side = 0; side < portalCone.sides; side++) {
            const from = side / portalCone.sides
            const to = (side + 1) / portalCone.sides
            quads.push({
              texture: ringTexture, anchor: origin, flat: true, blend: [5, 6], color, uv: [from, to],
              corners: [...point(from, cone.top * size, height), ...point(to, cone.top * size, height), ...point(from, cone.foot * size, 0), ...point(to, cone.foot * size, 0)],
            })
          }
        }
      }
      // The small lights: each rises from a spot of its own round the portal and is gone in a second.
      for (let spark = 0; spark < portalSparks.count; spark++) {
        const since = age + spark * portalSparks.apart
        const turn = Math.floor(since / portalSparks.lasts)
        const life = (since % portalSparks.lasts) / portalSparks.lasts
        const strength = Math.min(1, life * 3, (1 - life) * 3)
        const centre = [
          origin[0] + (scatter(portal.seed * 7 + spark, turn) - 0.5) * 2 * portalSparks.reach,
          origin[1] + 0.2 + life * portalSparks.rise * (0.5 + scatter(turn, portal.seed + spark)),
          origin[2] + (scatter(turn, portal.seed * 13 + spark) - 0.5) * 2 * portalSparks.reach,
        ]
        const half = portalSparks.size / 2
        const corner = (dx, dy) => centre.map((value, axis) => value + right[axis] * dx * half + up[axis] * dy * half)
        quads.push({
          texture: sparkTexture, anchor: centre, flat: true, blend: [5, 6], color: [...portalSparks.color, strength],
          corners: [...corner(-1, 1), ...corner(1, 1), ...corner(-1, -1), ...corner(1, -1)],
        })
      }
    }
    return quads
  }

  clear() {
    this.portals = []
    this.playing = []
    this.pings = []
    this.cursor = undefined
    this.area = undefined
  }

  // The outline of the cell under the pointer and the flashes of clicked cells, flat on the ground. They
  // are signs for the player, not light in the world, so they are drawn apart from the effects.
  marks(now) {
    const quads = []
    const centre = corners => [0, 1, 2].map(axis => (corners[axis] + corners[3 + axis] + corners[6 + axis] + corners[9 + axis]) / 4)
    // A cell drawn larger or smaller about its middle.
    const sized = (corners, scale) => {
      const middle = centre(corners)
      return corners.map((value, index) => middle[index % 3] + (value - middle[index % 3]) * scale)
    }
    if (this.cursor) {
      const pulse = 0.55 + 0.15 * Math.sin(now / 260)
      quads.push({
        texture: this.cell, anchor: centre(this.cursor.corners), flat: true, blend: [5, 6], corners: this.cursor.corners,
        color: this.cursor.walkable ? [0.55, 1, 0.7, pulse] : [1, 0.45, 0.4, pulse * 0.8],
      })
    }
    // Where an aimed skill would land, about the pointer's cell.
    if (this.area) {
      const glow = 0.52 + 0.1 * Math.sin(now / 260)
      for (const corners of this.area) {
        quads.push({ texture: this.cell, anchor: centre(corners), flat: true, blend: [5, 6], corners, color: [1, 0.86, 0.32, glow] })
      }
    }
    this.pings = this.pings.filter(ping => now - ping.start < ping.duration)
    for (const ping of this.pings) {
      const age = Math.max(0, now - ping.start) / ping.duration
      quads.push({
        texture: this.cell, anchor: centre(ping.corners), flat: true, blend: [5, 2], corners: sized(ping.corners, 1 + age * 0.9),
        color: [1, 0.92, 0.55, 1 - age],
      })
    }
    return quads
  }

  // The shadow on the ground under whoever stands at `anchor`, `radius` cells out from their feet.
  // It is laid in pieces that each follow the ground: one square as wide as a big monster bends across
  // uneven ground and half of it sinks below, leaving a dark wedge. `ground(x, z)` gives the height of the
  // ground at a world point.
  shadowQuads(anchor, radius, strength, ground) {
    const pieces = Math.max(2, Math.ceil(radius * 2))
    const at = (i, j) => {
      const x = anchor[0] + (i / pieces - 0.5) * 2 * radius
      const z = anchor[2] + (j / pieces - 0.5) * 2 * radius
      return [x, ground(x, z), z]
    }
    const quads = []
    for (let j = 0; j < pieces; j++) {
      for (let i = 0; i < pieces; i++) {
        const order = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]
        quads.push({
          texture: this.shadow, anchor, flat: true, blend: [5, 6], color: [0, 0, 0, strength],
          corners: order.flatMap(([a, b]) => at(a, b)), uvs: order.flatMap(([a, b]) => [a / pieces, b / pieces]),
        })
      }
    }
    return quads
  }

  // Everything the playing effects draw this frame. Quads with `glow: false` are signs (a cast, its
  // target) rather than light, and are kept out of the glow.
  quads(camera, now) {
    const quads = []
    this.playing = this.playing.filter(effect => !effect.done)
    // Every cast lights its caster; a party and a crowd of monsters casting at once would add up to a white
    // wall, so each aura gives way a little as more of them share the screen.
    const auras = this.playing.reduce((count, effect) => count + (effect.kind === "aura" ? 1 : 0), 0)
    this.auraShare = Math.min(1, 1.7 / Math.sqrt(Math.max(1, auras)))
    const clarity = this.clarity ?? "full"
    for (const effect of this.playing) {
      const origin = effect.at?.()
      if (!origin) {
        effect.done = true
        continue
      }
      if (now < effect.start) continue
      if (clarity === "minimal" && (effect.kind === "aura" || (effect.kind === "str" && !effect.loop))) {
        if (effect.kind === "str" && effect.loaded) {
          const frame = ((now - effect.start) * effect.loaded.str.fps) / 1000
          if (frame > effect.loaded.str.maxKey) effect.done = true
        }
        continue
      }
      if (effect.kind === "str") this.#strQuads(effect, origin, camera, now, quads)
      else if (effect.kind === "builtin") this.#builtinQuads(effect, origin, camera, now, quads)
      else if (effect.kind === "circle") this.#circleQuads(effect, origin, now, quads)
      else if (effect.kind === "aura") this.#auraQuads(effect, origin, now, quads)
      else if (effect.kind === "target") this.#targetQuads(effect, now, quads)
      else if (effect.kind === "lockon") this.#lockOnQuads(effect, origin, now, quads)
    }
    if (clarity === "clean" && quads.length > 0) {
      // Cap additive over-exposure during dense 10v10 BG/WoE fights so spells stay readable.
      const dense = quads.length > 36
      for (const quad of quads) {
        if (quad.blend?.[1] === 2 && quad.color) {
          quad.color = [quad.color[0], quad.color[1], quad.color[2], quad.color[3] * (dense ? 0.58 : 0.78)]
          if (dense && quad.glow === undefined) quad.glow = false
        }
      }
    }
    return quads
  }

  #strQuads(effect, origin, camera, now, quads) {
    if (!effect.loaded) return
    const { str, textures } = effect.loaded
    // Continuous floating-point frame index for silky 60-144Hz interpolation instead of choppy integer steps.
    let frame = ((now - effect.start) * str.fps) / 1000
    if (frame > str.maxKey) {
      if (!effect.loop) {
        effect.done = true
        return
      }
      frame %= Math.max(1, str.maxKey)
    }
    const scale = spritePixelSize * effect.scale
    str.layers.forEach((layer, index) => {
      const state = layerState(layer, frame)
      const texture = state && textures[index][state.aniframe]
      if (!texture || state.color[3] <= 0) return
      quads.push({
        texture, corners: strCorners(state, origin, camera, scale, effect.flat), anchor: origin, flat: effect.flat,
        discardBlack: true,
        color: state.color.map(value => Math.max(0, Math.min(255, value)) / 255), blend: [state.srcBlend, state.dstBlend],
      })
    })
  }

  // Helper: emits a 3D open cylinder / truncated cone (RO's classic Cylinder effect primitive).
  #emitCylinder(quads, origin, texture, { bottomRadius, topRadius, height, yOffset = 0.04, spin = 0, sides = 16, color = [1, 1, 1, 0.85], blend = [5, 2], discardBlack = true, glow, underfoot }) {
    if (!texture || color[3] <= 0.004) return
    const point = (share, radius, y) => {
      const angle = share * Math.PI * 2 + spin
      return [origin[0] + Math.sin(angle) * radius, origin[1] + yOffset + y, origin[2] + Math.cos(angle) * radius]
    }
    for (let s = 0; s < sides; s++) {
      const u0 = s / sides
      const u1 = (s + 1) / sides
      const out = {
        texture, anchor: origin, flat: true, blend, color, uv: [u0, u1], discardBlack,
        corners: [...point(u0, topRadius, height), ...point(u1, topRadius, height), ...point(u0, bottomRadius, 0), ...point(u1, bottomRadius, 0)],
      }
      if (glow !== undefined) out.glow = glow
      if (underfoot) out.underfoot = true
      quads.push(out)
    }
  }

  // Helper: emits a camera-facing billboard quad at `center` with half-size `(hw, hh)` and optional roll `angle`.
  #emitBillboard(quads, center, camera, texture, { hw, hh = hw, angle = 0, color = [1, 1, 1, 1], blend = [5, 2], discardBlack = true, flat = false, glow, underfoot }) {
    if (!texture || color[3] <= 0.004) return
    const view = camera.view
    const right = [view[0], view[4], view[8]]
    const up = [view[1], view[5], view[9]]
    const c = angle ? Math.cos(angle) : 1
    const s = angle ? Math.sin(angle) : 0
    const corner = (dx, dy) => {
      const rx = dx * hw * c - dy * hh * s
      const ry = dx * hw * s + dy * hh * c
      return [center[0] + right[0] * rx + up[0] * ry, center[1] + right[1] * rx + up[1] * ry, center[2] + right[2] * rx + up[2] * ry]
    }
    const out = {
      texture, anchor: center, flat, blend, color, discardBlack,
      corners: [...corner(-1, 1), ...corner(1, 1), ...corner(-1, -1), ...corner(1, -1)],
    }
    if (glow !== undefined) out.glow = glow
    if (underfoot) out.underfoot = true
    quads.push(out)
  }

  // Helper: emits a flat ground ring quad at `origin`.
  #emitRing(quads, origin, texture, { radius, yOffset = 0.06, spin = 0, color = [1, 1, 1, 0.85], blend = [5, 2], discardBlack = true, glow, underfoot }) {
    if (!texture || color[3] <= 0.004) return
    const c = Math.cos(spin)
    const s = Math.sin(spin)
    const pt = (dx, dz) => [origin[0] + dx * c - dz * s, origin[1] + yOffset, origin[2] + dx * s + dz * c]
    const out = {
      texture, anchor: origin, flat: true, blend, color, discardBlack,
      corners: [...pt(-radius, -radius), ...pt(radius, -radius), ...pt(-radius, radius), ...pt(radius, radius)],
    }
    if (glow !== undefined) out.glow = glow
    if (underfoot) out.underfoot = true
    quads.push(out)
  }

  #builtinQuads(effect, origin, camera, now, quads) {
    const age = now - effect.start
    // Two families named with their file. "sprite:<name>" plays one of the game's effect sprites once (Close
    // Confine's aura, Pang Voice's sound rings, Final Strike's slash); "thrown:<picture>" flies an item's own picture
    // at the target, turning, as the original client throws a stone, a Venom Knife or a Kunai (a 3D effect of 200 ms
    // on the item's picture: EF_THROWITEM and its kin in the client's effect table).
    if (effect.name.startsWith("sprite:")) return this.#spriteOnce(effect, origin, camera, age, quads)
    if (effect.name.startsWith("emotion:")) return this.#emotionOnce(effect, origin, camera, age, quads)
    if (effect.name.startsWith("status:")) return this.#statusLoop(effect, origin, camera, age, quads)
    if (effect.name.startsWith("thrown:")) return this.#thrownItem(effect, origin, camera, age, quads)
    switch (effect.name) {
      case "arrow_shower": {
        const target = effect.to?.()
        if (!target || age >= 624) { effect.done = true; return }
        if (age < 432) return
        const from = [origin[0], origin[1] + 2, origin[2]]
        for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
          const tx = target[0] + x, tz = target[2] + z
          const height = effect.ground?.(tx, tz) ?? target[1]
          this.#drawArrow(quads, from, [tx, height + 0.2, tz], camera, (age - 432) / 192)
        }
        return
      }
      case "projectile_arrow":
      case "projectile_spear":
      case "projectile_shield":
      case "projectile_shield_chain": {
        const target = effect.to?.()
        const chain = effect.name === "projectile_shield_chain"
        const duration = effect.duration || (chain ? 290 : 192)
        if (!target || age >= duration) { effect.done = true; return }
        const from = [origin[0], origin[1] + 1.05, origin[2]], to = [target[0], target[1] + 1.05, target[2]]
        if (chain) {
          const shieldTex = this.#effectTex("shield_boomerang.bmp") ?? this.ring
          for (let i = 0; i < 3; i++) {
            const lt = (age - i * 48) / 170
            if (lt < 0 || lt >= 1) continue
            const arc = Math.sin(lt * Math.PI) * 0.25
            const at = [from[0] + (to[0] - from[0]) * lt, from[1] + (to[1] - from[1]) * lt + arc, from[2] + (to[2] - from[2]) * lt]
            this.#emitBillboard(quads, at, camera, shieldTex, {
              hw: 0.44, angle: lt * Math.PI * 3 + i * 0.9, blend: [5, 6], color: [1, 1, 1, 1],
            })
          }
          return
        }
        const t = age / duration
        if (effect.name === "projectile_arrow") this.#drawArrow(quads, from, to, camera, t)
        else {
          const at = from.map((value, axis) => value + (to[axis] - value) * t)
          if (effect.name === "projectile_shield") {
            this.#emitBillboard(quads, at, camera, this.#effectTex("shield_boomerang.bmp") ?? this.ring, {
              hw: 0.45, angle: t * Math.PI * 2, blend: [5, 6], color: [1, 1, 1, 1],
            })
          } else {
            const dx = to[0] - from[0], dz = to[2] - from[2]
            const angle = Math.atan2(dx * camera.view[1] + dz * camera.view[9], dx * camera.view[0] + dz * camera.view[8])
            // The spear ACT already turns its down-facing sprite through 180 degrees.
            this.#emitEffectSprite(quads, "\uCC3D", at, camera, age, 1, [1, 1, 1, 1], { rotation: 90 - angle * 180 / Math.PI, normal: true })
          }
        }
        return
      }
      case "shockwave_trap": {
        if (age >= 500) { effect.done = true; return }
        this.#emitEffectSprite(quads, "data/sprite/\uC544\uC774\uD15C/shockwave", [origin[0], origin[1] + 0.9, origin[2]],
          camera, age, 1, [1, 1, 1, 1 - age / 500])
        return
      }
      case "aiming_ring":
      case "white_pulse": {
        const duration = effect.duration || 850
        if (age >= duration) { effect.done = true; return }
        const aiming = effect.name === "aiming_ring"
        const t = age / duration
        const ringTex = this.#effectTex(aiming ? "ring_star.tga" : "ring_liner.tga") ?? this.ring
        this.#emitRing(quads, origin, ringTex, {
          radius: (aiming ? 1.55 : 1.15) + 0.45 * t, yOffset: 0.14 + 0.25 * t,
          spin: age / 180, color: aiming ? [0.92, 0.78, 1, 0.8 * (1 - t * 0.35)] : [1, 1, 1, 0.72 * (1 - t)],
          glow: false,
        })
        const cylTex = this.#effectTex(aiming ? "ring_jadu.tga" : "ring_white.tga")
        if (cylTex) {
          this.#emitCylinder(quads, origin, cylTex, {
            bottomRadius: aiming ? 1.05 : 0.85, topRadius: (aiming ? 1.35 : 1.15) + 0.3 * t,
            height: aiming ? 1.15 : 1.3, yOffset: 0.08, spin: -age / 200,
            color: [1, 1, 1, (aiming ? 0.62 : 0.52) * (1 - t * 0.65)], glow: false,
          })
        }
        return
      }
      case "guard_shield":
      case "reflect_shield":
      case "defender_shield":
      case "martyr_wave": {
        const martyr = effect.name === "martyr_wave"
        const guard = effect.name === "guard_shield"
        const defender = effect.name === "defender_shield"
        const duration = martyr ? 350 : 900
        if (age >= duration) { effect.done = true; return }
        const t = age / duration
        if (martyr) {
          const ringTex = this.#effectTex("ring_liner.tga") ?? this.#effectTex("ring2.bmp") ?? this.ring
          for (let i = 0; i < 2; i++) this.#emitRing(quads, origin, ringTex, {
            radius: 0.5 + t * (2.5 + i * 0.55), yOffset: 0.1 + i * 0.25, spin: t * (i ? -2 : 2),
            color: [1, 0.94, 0.82, (1 - t) * 0.8],
          })
        } else if (guard) {
          // Guard emblem (`guardk.tga`) is a flat octagonal crest, not a wrap-around curtain.
          const crest = this.#effectTex("guardk.tga") ?? this.ring
          const alpha = Math.sin(t * Math.PI) * 0.92
          this.#emitBillboard(quads, [origin[0], origin[1] + 1.2 + t * 0.35, origin[2]], camera, crest, {
            hw: 0.58 + t * 0.14, blend: [5, 6], discardBlack: false, color: [1, 1, 1, alpha], glow: false,
          })
          const cylTex = this.#effectTex("ring_white.tga")
          if (cylTex) this.#emitCylinder(quads, origin, cylTex, {
            bottomRadius: 0.82 + t * 0.2, topRadius: 0.88 + t * 0.25, height: 1.4,
            yOffset: 0.08, spin: t * 3, color: [0.85, 0.94, 1, 0.5 * (1 - t)], glow: false,
          })
        } else {
          const texture = this.#effectTex(defender ? "ring_black.tga" : "ring_yellow.tga") ?? this.ring
          this.#emitCylinder(quads, origin, texture, {
            bottomRadius: 0.8 + t * 0.2, topRadius: 0.8 + t * 0.3, height: 2.2,
            yOffset: 0.1, spin: t * 3, color: [1, 1, 1, 0.85 * (1 - t)],
            blend: defender ? [5, 6] : [5, 2], discardBlack: !defender,
          })
        }
        return
      }
      case "pressure_cross": {
        if (age >= 500) { effect.done = true; return }
        const t = age / 500
        const at = [origin[0], origin[1] + 0.7 + 4.1 * (1 - t * t), origin[2]]
        this.#emitBillboard(quads, at, camera, this.#effectTex("cross_old.bmp"), {
          hw: 0.85, hh: 1.05, color: [1, 0.94, 0.74, Math.min(1, 0.35 + 6 * t)],
        })
        return
      }
      case "aqua_benedicta": {
        if (age >= 850) { effect.done = true; return }
        this.#emitEffectSprite(quads, "\uC131\uC218\uB728\uAE30", [origin[0], origin[1] + 1.7, origin[2]],
          camera, age, 1, [1, 1, 1, 1], { normal: true })
        return
      }
      case "bash_column": {
        if (age >= 1000) { effect.done = true; return }
        const t = age / 1000
        const tint = [1, 1, 0.85, 0.7 * (1 - t)]
        this.#emitCylinder(quads, origin, this.#effectTex("alpha_down.tga") ?? this.glow, {
          bottomRadius: 0.65 + t, topRadius: 0.9 + t, height: 2.35, color: tint,
        })
        const ringTex = this.#effectTex("ring2.bmp") ?? this.#effectTex("ring_liner.tga") ?? this.ring
        for (const yOffset of [0.2, 0.85]) this.#emitRing(quads, origin, ringTex, {
          radius: 0.6 + t * 1.15, yOffset: yOffset + t * 0.85, spin: t * 2, color: tint,
        })
        return
      }
      // A wedding's celebration (ZC_CONGRATULATION): Bifrost's own drawing, from the install's heart and petal
      // pictures, as hearts rise around the couple and petals fall over them for three seconds.
      case "wedding": {
        if (age >= 3000) { effect.done = true; return }
        const t = age / 3000
        const fade = Math.min(1, (1 - t) * 3)
        const hearts = [this.#effectTex("heart_1.bmp"), this.#effectTex("heart_2.bmp")]
        for (let i = 0; i < 10; i++) {
          const rise = ((age / 1600) + i / 10) % 1
          const a = i * 2.4 + rise * 2.2
          const r = 0.55 + 0.25 * Math.sin(i * 1.7)
          this.#emitBillboard(quads, [origin[0] + Math.cos(a) * r, origin[1] + 0.3 + rise * 2.4, origin[2] + Math.sin(a) * r],
            camera, hearts[i % 2] ?? this.glow, { hw: 0.16, color: [1, 0.55, 0.7, 0.9 * fade * (1 - rise * 0.6)], glow: false })
        }
        const petals = [this.#effectTex("flower_y_01.bmp"), this.#effectTex("flower_y_02.bmp"), this.#effectTex("flower_y_03.bmp")]
        for (let i = 0; i < 14; i++) {
          const fall = ((age / 2200) + i / 14) % 1
          const a = i * 1.9
          const r = 0.3 + (i % 5) * 0.28
          this.#emitBillboard(quads, [origin[0] + Math.cos(a) * r + 0.2 * Math.sin(age / 300 + i), origin[1] + 3.2 - fall * 3, origin[2] + Math.sin(a) * r],
            camera, petals[i % 3] ?? this.glow, { hw: 0.11, color: [1, 1, 1, 0.85 * fade], glow: false })
        }
        return
      }
      case "endure": {
        if (age >= 720) { effect.done = true; return }
        const t = age / 720
        this.#emitRing(quads, origin, this.#effectTex("endure.tga") ?? this.ring, {
          radius: 2.35 - t * 1.85, yOffset: 0.62, color: [1, 1, 1, 0.85 * (1 - t)],
        })
        const streak = this.#effectTex("alpha_down.tga") ?? this.beam
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4, r = 2.1 * (1 - t)
          this.#emitBillboard(quads, [origin[0] + Math.cos(a) * r, origin[1] + 0.85 + 0.4 * t, origin[2] + Math.sin(a) * r],
            camera, streak, { hw: 0.09, hh: 0.64, color: [1, 0.9, 0.73, 0.55 * (1 - t)] })
        }
        return
      }
      case "performance_cell": {
        const { texture, tint } = effect.appearance
        if (tint) {
          this.#emitRing(quads, origin, this.solid, { radius: 0.49, color: tint, blend: [5, 6], discardBlack: false, underfoot: true, glow: false })
        }
        const phase = origin[0] * 2.3 + origin[2] * 4.1
        const y = 0.42 + 0.18 * Math.sin(now / 540 + phase)
        const center = [origin[0], origin[1] + y, origin[2]]
        const name = Array.isArray(texture) ? texture[Math.abs(Math.floor(phase * 97)) % texture.length] : texture
        const picture = this.#effectTex(name)
        this.#emitBillboard(quads, center, camera, picture, { hw: 0.27, color: [1, 1, 1, 0.62], glow: false })
        return
      }
      case "sanctuary_cell":
      case "magnus_cell":
      case "basilica_cell": {
        const magnus = effect.name === "magnus_cell"
        const basilica = effect.name === "basilica_cell"
        const texture = this.#effectTex(magnus ? "ring_red.tga" : basilica ? "alpha_down.tga" : "magic_green.tga")
        if (!texture) return
        const pulse = 0.5 + 0.5 * Math.sin(age / 2000 * Math.PI * 2)
        this.#emitCylinder(quads, origin, texture, {
          bottomRadius: 0.7, topRadius: 0.7, height: magnus ? 4.3 : 2, sides: 4, spin: Math.PI / 4, glow: false,
          color: magnus ? [1, 0.72, 0.53, 0.21 + 0.1 * pulse]
            : basilica ? [1, 0.93, 0.71, 0.19 + 0.09 * pulse] : [0.5, 0.9, 0.5, 0.24 + 0.09 * pulse],
        })
        return
      }
      case "ground_field": {
        // Authentic 1x1 underfoot ground tiles for multi-cell Sage/Professor/MVP fields (Volcano, Deluge,
        // Violent Gale, Land Protector, Evil Land, Death Wave): never overlap adjacent cells or bloom out.
        const cfg = effect.appearance ?? {}
        const cellHash = scatter(Math.round(origin[0]), Math.round(origin[2]))
        const pulse = 0.88 + 0.12 * Math.sin(now * 0.0026 + cellHash * Math.PI * 2)
        const tint = cfg.tint ?? [0.55, 0.85, 1, 0.3]
        const tileTex = (cfg.tile ? this.#effectTex(cfg.tile) : undefined) ?? this.fieldTile
        this.#emitRing(quads, origin, tileTex, {
          radius: 0.49, yOffset: 0.05, blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
          color: [tint[0], tint[1], tint[2], tint[3] * pulse],
        })
        if (cfg.tile && tileTex !== this.fieldTile) {
          this.#emitRing(quads, origin, this.fieldTile, {
            radius: 0.49, yOffset: 0.055, blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
            color: [tint[0], tint[1], tint[2], tint[3] * 0.55],
          })
        }
        // Subtle ambient motes on ~40% of cells so a 7x7 or 11x11 field feels alive without obscuring sprites.
        if (cfg.mote && cellHash < 0.42) {
          const cycle = cfg.moteMs ?? 2100
          const life = ((now + cellHash * cycle * 7) % cycle) / cycle
          const alpha = Math.sin(life * Math.PI) * (cfg.moteAlpha ?? 0.38)
          const moteTex = this.#effectTex(cfg.mote) ?? this.glow
          const mc = cfg.moteColor ?? tint
          const rise = (cfg.moteRise ?? 1.15) * life
          const sway = Math.sin(life * Math.PI * 2 + cellHash * 6) * (cfg.moteSway ?? 0.14)
          const hw = cfg.moteW ?? 0.22
          const hh = cfg.moteH ?? hw
          this.#emitBillboard(quads, [origin[0] + sway, origin[1] + 0.18 + rise, origin[2] + sway * 0.5], camera, moteTex, {
            hw, hh, angle: cfg.moteAngle ?? 0, color: [mc[0], mc[1], mc[2], alpha], glow: false,
          })
        }
        return
      }
      case "gravitation_cell": {
        // High Wizard Gravitation Field (5x5): deep violet underfoot arcane cell tile + compact inner rune
        // strictly inside the 1x1 cell + subtle downward-pulling gravity streaks (never blooms into white-out).
        const cellHash = scatter(Math.round(origin[0]), Math.round(origin[2]))
        const pulse = 0.85 + 0.15 * Math.sin(now * 0.0034 + cellHash * Math.PI * 2)
        this.#emitRing(quads, origin, this.fieldTile, {
          radius: 0.49, yOffset: 0.05, blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
          color: [0.44, 0.2, 0.86, 0.36 * pulse],
        })
        const runeTex = this.#effectTex("ring_b.bmp") ?? this.ring
        this.#emitRing(quads, origin, runeTex, {
          radius: 0.36, yOffset: 0.06, spin: (now * 0.001 + cellHash * 6) * (cellHash > 0.5 ? 1 : -1),
          blend: [5, 2], underfoot: true, glow: false, color: [0.68, 0.42, 1, 0.28 * pulse],
        })
        if (cellHash < 0.65) {
          const cycle = 1150
          const life = ((now + cellHash * cycle * 5) % cycle) / cycle
          const alpha = Math.sin(life * Math.PI) * 0.34
          const streak = this.#effectTex("ac_center2.tga") ?? this.beam
          const ox = (cellHash - 0.32) * 0.55
          const oz = (scatter(Math.round(origin[2]), Math.round(origin[0])) - 0.5) * 0.55
          const y = 2.05 * (1 - life) + 0.12
          this.#emitBillboard(quads, [origin[0] + ox, origin[1] + y, origin[2] + oz], camera, streak, {
            hw: 0.055, hh: 0.38, color: [0.66, 0.46, 1, alpha], glow: false,
          })
        }
        return
      }
      case "fog_wall": {
        // Wall of Fog (PF_FOGWALL) / Venom Fog: soft normal-alpha rolling GRF mist clouds (fog1..3.tga). Those
        // pictures carry their own faint alpha (at most 80 of 255), made to be layered, so they are drawn at full
        // strength and the overlapping puffs of the fifteen cells add up to a mist the fighters show through.
        // Until a picture is read nothing is drawn: Bifrost's round glow in its place turned the whole wall into
        // an opaque white block on the pale KVM floors.
        const cfg = effect.appearance ?? {}
        const cellHash = scatter(Math.round(origin[0]), Math.round(origin[2]))
        const tint = cfg.tint ?? [0.93, 0.95, 0.98]
        const floorAlpha = cfg.floorAlpha ?? 0.8
        const puffAlpha = cfg.puffAlpha ?? 1
        const fogName = ["fog1.tga", "fog2.tga", "fog3.tga"][Math.floor(cellHash * 3) % 3]
        const fogTex = this.#effectTex(fogName)
        if (!fogTex) return
        this.#emitRing(quads, origin, fogTex, {
          radius: 0.56, yOffset: 0.06, spin: cellHash * 6 + now * 0.00025,
          blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
          color: [tint[0], tint[1], tint[2], floorAlpha],
        })
        for (let i = 0; i < 2; i++) {
          const phase = now * 0.0012 + cellHash * 6.28 + i * 3.14
          const ox = Math.sin(phase) * 0.22
          const oz = Math.cos(phase * 0.85) * 0.22
          const y = 0.42 + i * 0.36 + Math.sin(phase * 1.3) * 0.1
          this.#emitBillboard(quads, [origin[0] + ox, origin[1] + y, origin[2] + oz], camera, fogTex, {
            hw: 0.72, hh: 0.56, angle: Math.sin(phase * 0.5) * 0.25,
            blend: [5, 6], discardBlack: false, glow: false,
            color: [tint[0], tint[1], tint[2], puffAlpha],
          })
        }
        return
      }
      case "spider_web": {
        // Professor Fiber Lock / Spider Web: crisp GRF cobweb flat underfoot + subtle upright wrap.
        const webTex = this.#effectTex("spiderweb.tga") ?? this.ring
        this.#emitRing(quads, origin, webTex, {
          radius: 0.62, yOffset: 0.06, blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
          color: [0.96, 0.96, 1, 0.88],
        })
        this.#emitEffectSprite(quads, "wideweb", [origin[0], origin[1] + 0.55, origin[2]], camera, age, 0.95,
          [0.95, 0.95, 1, 0.65], { normal: true, glow: false })
        return
      }
      case "quagmire_cell": {
        // Wizard Quagmire / Ninja Watery Evasion: GRF swamp mud puddle underfoot + gentle rising bubbles.
        const water = Boolean(effect.appearance?.water)
        const cellHash = scatter(Math.round(origin[0]), Math.round(origin[2]))
        const mudTex = this.#effectTex("quagmire_v.bmp") ?? this.fieldTile
        this.#emitRing(quads, origin, mudTex, {
          radius: 0.54, yOffset: 0.05, spin: cellHash * Math.PI * 2,
          blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
          color: water ? [0.34, 0.68, 0.98, 0.72] : [0.95, 0.92, 0.86, 0.8],
        })
        if (cellHash < 0.55) {
          const cycle = 1800
          const life = ((now + cellHash * cycle * 7) % cycle) / cycle
          const bubbleTex = this.#effectTex("bubble_b.bmp") ?? this.glow
          const ox = (cellHash - 0.27) * 0.5
          const oz = (scatter(Math.round(origin[2]), Math.round(origin[0])) - 0.5) * 0.45
          this.#emitBillboard(quads, [origin[0] + ox, origin[1] + 0.16 + life * 0.72, origin[2] + oz], camera, bubbleTex, {
            hw: 0.14 + life * 0.08, blend: [5, 2], glow: false,
            color: water ? [0.65, 0.9, 1, Math.sin(life * Math.PI) * 0.55] : [0.72, 0.68, 0.52, Math.sin(life * Math.PI) * 0.48],
          })
        }
        return
      }
      case "ice_wall": {
        // Wizard Ice Wall: translucent crystal ice pillar (`ice_block1.bmp`) with frost base per cell.
        const frostTex = this.#effectTex("freezing_circle.bmp") ?? this.fieldTile
        this.#emitRing(quads, origin, frostTex, {
          radius: 0.52, yOffset: 0.05, blend: [5, 2], underfoot: true, glow: false,
          color: [0.55, 0.88, 1, 0.45],
        })
        const blockTex = this.#effectTex("ice_block1.bmp") ?? this.solid
        const bob = 0.02 * Math.sin(now * 0.002 + origin[0])
        this.#emitBillboard(quads, [origin[0], origin[1] + 0.86 + bob, origin[2]], camera, blockTex, {
          hw: 0.58, hh: 0.88, blend: [5, 6], discardBlack: false, glow: false,
          color: [0.92, 0.97, 1, 0.92],
        })
        return
      }
      case "demonstration_cell": {
        // Alchemist Demonstration / Ninja Crimson Fire Formation: compact animated GRF flame sprite per cell.
        const scorchTex = this.#effectTex("firering.tga") ?? this.fieldTile
        this.#emitRing(quads, origin, scorchTex, {
          radius: 0.48, yOffset: 0.05, spin: now * 0.0008, underfoot: true, glow: false,
          color: [1, 0.46, 0.14, 0.52],
        })
        if (!this.#emitEffectSprite(quads, "\uB370\uBAAC\uC2A4\uD2B8\uB808\uC774\uC158", [origin[0], origin[1] + 0.2, origin[2]], camera, age, 1,
          [1, 1, 1, 0.92], { normal: true, glow: false })) {
          const pulse = 0.88 + 0.14 * Math.sin(now * 0.012 + origin[0] * 3)
          this.#emitBillboard(quads, [origin[0], origin[1] + 0.52, origin[2]], camera, this.#effectTex("fire_a.bmp") ?? this.glow, {
            hw: 0.42 * pulse, hh: 0.56 * pulse, color: [1, 0.55, 0.18, 0.85], glow: false,
          })
        }
        return
      }
      case "fire_pillar_cell": {
        // Wizard Fire Pillar (armed on floor): compact 1x1 fiery rune strictly inside the cell.
        const pulse = 0.84 + 0.16 * Math.sin(now * 0.006)
        const ringTex = this.#effectTex("firering.tga") ?? this.ring
        this.#emitRing(quads, origin, ringTex, {
          radius: 0.48, yOffset: 0.06, spin: age * 0.0014, underfoot: true, glow: false,
          color: [1, 0.54, 0.18, 0.8 * pulse],
        })
        this.#emitRing(quads, origin, this.#effectTex("pok3.tga") ?? this.glow, {
          radius: 0.28, yOffset: 0.07, spin: -age * 0.002, underfoot: true, glow: false,
          color: [1, 0.86, 0.42, 0.55 * pulse],
        })
        return
      }
      case "warp_waiting": {
        // Priest Warp Portal (opening): turning blue arcane circle underfoot.
        const tex = this.#effectTex("magic_target.tga") ?? this.circle
        this.#emitRing(quads, origin, tex, {
          radius: 0.95, yOffset: 0.06, spin: age * 0.0012,
          blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
          color: [0.65, 0.85, 1, 0.72],
        })
        return
      }
      case "warp_portal": {
        // Priest Warp Portal (active): authentic inward-sweeping blue ring_blue cones + rising pok1 sparks.
        const ringTex = this.#effectTex("ring_blue.tga") ?? this.swirl
        const sparkTex = this.#effectTex("pok1.tga") ?? this.glow
        const scale = 0.72
        for (let wave = 0; wave < 3; wave++) {
          const life = ((age + wave * 1200) % 3600) / 3600
          const size = (1 - life) * scale
          const height = 1.05 * (life < 0.5 ? life * 2 : (1 - life) * 2)
          const strength = 0.44 * Math.min(1, life * 4, (1 - life) * 4)
          if (strength <= 0.004 || size <= 0.01) continue
          this.#emitCylinder(quads, origin, ringTex, {
            bottomRadius: 1.9 * size, topRadius: 3.1 * size, height, yOffset: 0.05, sides: 16,
            blend: [5, 6], discardBlack: false, glow: false, color: [0.5, 0.58, 1, strength],
          })
        }
        for (let i = 0; i < 4; i++) {
          const since = age + i * 260
          const turnIdx = Math.floor(since / 1000)
          const life = (since % 1000) / 1000
          const strength = Math.min(1, life * 3, (1 - life) * 3)
          const c = [
            origin[0] + (scatter(i + 11, turnIdx) - 0.5) * 1.8,
            origin[1] + 0.18 + life * 1.75,
            origin[2] + (scatter(turnIdx, i + 23) - 0.5) * 1.8,
          ]
          this.#emitBillboard(quads, c, camera, sparkTex, {
            hw: 0.2, blend: [5, 6], discardBlack: false, glow: false, color: [0.78, 0.9, 1, strength * 0.9],
          })
        }
        return
      }
      case "earthquake_cell": {
        // Ground Earthquake fissure unit: official GRF cracked-earth sprite + subtle scorch.
        this.#emitRing(quads, origin, this.fieldTile, {
          radius: 0.48, yOffset: 0.05, blend: [5, 6], discardBlack: false, underfoot: true, glow: false,
          color: [0.82, 0.46, 0.18, 0.3],
        })
        if (!this.#emitEffectSprite(quads, "\uC5B4\uC2A4\uD018\uC774\uD06C", [origin[0], origin[1] + 0.15, origin[2]], camera, age, 0.7,
          [1, 1, 1, 0.85], { normal: true, glow: false })) {
          this.#emitRing(quads, origin, this.#effectTex("firering.tga") ?? this.ring, {
            radius: 0.45, yOffset: 0.06, underfoot: true, glow: false, color: [0.95, 0.5, 0.2, 0.55],
          })
        }
        return
      }
      case "sight_orbit":
      case "ruwach_orbit": {
        const duration = effect.duration || 12200
        if (age >= duration) { effect.done = true; return }
        const sight = effect.name === "sight_orbit"
        const phase = age / (sight ? 1220 : 1525) * Math.PI * 2
        for (let i = 0; i < (sight ? 8 : 6); i++) {
          const angle = phase - i * 0.18
          const x = origin[0] + Math.sin(angle) * 2.55
          const z = origin[2] + Math.cos(angle) * 2.55
          const base = effect.ground?.(x, z) ?? origin[1]
          const at = [x, origin[1] + (sight ? 1.7 : 0.95), z]
          const opacity = 0.92 * (1 - i / (sight ? 8 : 6))
          const tint = sight ? [1, 0.95, 0.85, opacity] : [0.2, 1, 1, opacity]
          if (!this.#emitEffectSprite(quads, sight ? "sight" : "particle2", at, camera, age, 1 - i * 0.085, tint)) {
            this.#emitBillboard(quads, at, camera, this.glow, { hw: 0.45 - i * 0.035, color: tint })
          }
          if (i < 3) this.#emitRing(quads, [x, base, z], this.shadow, { radius: 0.38, color: [0, 0, 0, 0.4 * opacity], blend: [5, 6], discardBlack: false })
        }
        return
      }
      case "ruwach_hit": {
        if (age >= 280) { effect.done = true; return }
        const t = age / 280
        const at = [origin[0], origin[1] + 0.85, origin[2]]
        this.#emitBillboard(quads, at, camera, this.#effectTex("pok3.tga") ?? this.glow, {
          hw: 0.42 + t * 0.35, angle: 0.35 + t * 0.6, color: [1, 0.96, 0.88, 1 - t],
        })
        return
      }
      case "venom_dust": {
        const phase = (age / 100) % 1
        const at = [origin[0], origin[1] + 0.2 + phase * 0.4, origin[2]]
        const color = [1, 1, 1, 0.7]
        if (!this.#emitEffectSprite(quads, "particle3", at, camera, age % 100, 1, color, { glow: false })) {
          this.#emitBillboard(quads, at, camera, this.glow, { hw: 0.4, color: [0.7, 0.25, 0.95, 0.6], glow: false })
        }
        return
      }
      case "enchant_poison": {
        if (age >= 1000) { effect.done = true; return }
        const texture = this.#effectTex("pok1.tga") ?? this.glow
        const t = age / 1000
        for (let i = 0; i < 10; i++) {
          const angle = i * Math.PI * 2 / 10 + t
          const radius = 0.16 + t * (0.35 + (i % 3) * 0.15)
          const at = [origin[0] + Math.cos(angle) * radius, origin[1] + 0.35 + t * 1.3, origin[2] + Math.sin(angle) * radius]
          this.#emitBillboard(quads, at, camera, texture, { hw: 0.22, angle, color: [1, 0.7, 1, Math.sin(t * Math.PI) * 0.65] })
        }
        return
      }
      case "sonicblow_ring": {
        if (age >= 400) { effect.done = true; return }
        const t = age / 400
        this.#emitBillboard(quads, [origin[0], origin[1] + 1.1, origin[2]], camera, this.#effectTex("ring2.bmp") ?? this.ring, {
          hw: 0.55 + 1.55 * t, color: [1, 1, 1, 1 - t],
        })
        return
      }
      case "grimtooth_trail":
      case "grimtooth_spikes": {
        const trail = effect.name === "grimtooth_trail"
        const target = effect.to?.()
        const dx = (target?.[0] ?? origin[0]) - origin[0]
        const dz = (target?.[2] ?? origin[2]) - origin[2]
        const length = Math.hypot(dx, dz)
        const count = trail ? Math.ceil((length + 3) / 1.2) : 3
        if (age >= (trail ? count * 50 + 670 : 700)) { effect.done = true; return }
        const texture = this.#effectTex("stone.bmp") ?? this.solid
        for (let i = 0; i < count; i++) {
          const localAge = age - (trail ? i * 50 : i * 35)
          if (localAge < 0 || localAge >= 670) continue
          const angle = i * 2.4
          const x = origin[0] + (trail ? (dx / (length || 1)) * i * 1.2 : Math.cos(angle) * 0.25)
          const z = origin[2] + (trail ? (dz / (length || 1)) * i * 1.2 : Math.sin(angle) * 0.25)
          const base = effect.ground?.(x, z) ?? origin[1]
          const rise = Math.min(1, localAge / 110) * Math.min(1, (670 - localAge) / 260)
          const height = (trail ? 0.65 + (i % 3) * 0.12 : 1.75) * rise
          this.#emitCylinder(quads, [x, base, z], texture, {
            bottomRadius: trail ? 0.11 : 0.16, topRadius: 0, height, sides: 4, spin: angle,
            color: [0.9, 0.87, 0.85, Math.min(1, (670 - localAge) / 160)], blend: [5, 6], discardBlack: false,
          })
        }
        return
      }
      case "soul_destroyer":
      case "meteor_assault": {
        if (age >= 500) { effect.done = true; return }
        const t = age / 500
        const texture = this.#effectTex("purpleslash.tga") ?? this.glow
        const target = effect.to?.()
        if (effect.name === "soul_destroyer") {
          if (!target) return
          const at = origin.map((v, i) => v + (target[i] - v) * t)
          at[1] += 1.1
          const dx = target[0] - origin[0]
          const dz = target[2] - origin[2]
          const angle = Math.atan2(dx * camera.view[1] + dz * camera.view[9], dx * camera.view[0] + dz * camera.view[8])
          this.#emitBillboard(quads, at, camera, texture, { hw: 0.65 + t * 0.7, angle, color: [1, 1, 1, Math.sin(t * Math.PI) * 0.72] })
        } else {
          for (let i = 0; i < 8; i++) {
            const angle = i * Math.PI / 4
            const distance = 0.75 + t * 4.25
            const at = [origin[0] + Math.cos(angle) * distance, origin[1] + 0.9, origin[2] + Math.sin(angle) * distance]
            this.#emitBillboard(quads, at, camera, texture, { hw: 0.65 + t * 0.7, angle: angle + camera.yaw, color: [1, 1, 1, 0.8 * (1 - t)] })
          }
        }
        return
      }
      case "beginspell": {
        // Official RO EF_BEGINSPELL (ID 12): tall golden-yellow ring_yellow flaring cylinder
        // (bottomSize 1, topSize 0 -> 5 over min(duration, 1000)ms, height 4, alphaMax 0.8, fade in/out 25%).
        const dur = Math.max(300, effect.duration || 1000)
        if (age >= dur) { effect.done = true; return }
        const grow = Math.min(1, age / Math.min(dur, 1000))
        let alpha = 0.8
        if (age < dur * 0.25) alpha = (age / (dur * 0.25)) * 0.8
        else if (age > dur * 0.75) alpha = ((dur - age) / (dur * 0.25)) * 0.8
        const ringYellow = this.#effectTex("ring_yellow.tga") ?? this.swirl
        this.#emitCylinder(quads, origin, ringYellow, {
          bottomRadius: 0.75, topRadius: 0.4 + grow * 3.1, height: 3.4, sides: 20,
          color: [1, 0.94, 0.45, Math.max(0, alpha)], blend: [5, 2],
        })
        return
      }
      case "asura_champ":
      case "asura_monk": {
        // Official RO EF_BEGINASURA11 (Champion, ID 510) & EF_BEGINASURA (Monk, ID 328):
        // 1) Twin white flaring ring_white cylinders (800ms, bottom 1, top 4.5 & 2.5)
        // 2) Horizontal row of 6 dark-ink calligraphy kanji (asura11..16 or asura1..6), staggered 100ms apart,
        //    each slamming in with 3 echoes (150ms apart, alpha 1 / 0.75 / 0.5) then expanding and fading out!
        const dur = 2150
        if (age >= dur) { effect.done = true; return }
        const champ = effect.name === "asura_champ"
        if (age < 800) {
          const t = age / 800
          const alpha = age < 200 ? age / 200 : age > 600 ? (800 - age) / 200 : 1
          const ringWhite = this.#effectTex("ring_white.tga") ?? this.swirl
          this.#emitCylinder(quads, origin, ringWhite, {
            bottomRadius: 0.8, topRadius: 0.6 + t * 3.4, height: 2.6, sides: 20,
            color: [1, 1, 1, alpha * 0.9], blend: [5, 2],
          })
          this.#emitCylinder(quads, origin, ringWhite, {
            bottomRadius: 0.8, topRadius: 0.5 + t * 1.9, height: 3.2, sides: 20,
            color: [1, 1, 1, alpha * 0.75], blend: [5, 2],
          })
        }
        const view = camera.view
        const right = [view[0], view[4], view[8]]
        const baseIdx = champ ? 11 : 1
        const offsets = champ ? [-4.2, -2.52, -0.84, 0.84, 2.52, 4.2] : [-3.3, -1.98, -0.66, 0.66, 1.98, 3.3]
        const big = champ ? 1.55 : 1.3
        const mid = champ ? 0.82 : 0.68
        const endSize = champ ? 1.3 : 1.05
        for (let i = 0; i < 6; i++) {
          const tex = this.#effectTex(`asura${baseIdx + i}.tga`)
          if (!tex) continue
          const sx = offsets[i]
          const center = [origin[0] + right[0] * sx, origin[1] + 2.6, origin[2] + right[2] * sx]
          // Phase 1: 3 staggered slam-in echoes (0ms, 150ms, 300ms), 1200ms each, dark ink normal alpha blend.
          for (let d = 0; d < 3; d++) {
            const p1 = age - (i * 100 + d * 150)
            if (p1 < 0 || p1 >= 1200) continue
            const t = p1 / 1200
            const ease = 1 - (1 - t) ** 3
            const size = big + (mid - big) * ease
            const alpha = Math.min(1, t * 5) * Math.max(0.2, 1 - d * 0.25)
            this.#emitBillboard(quads, center, camera, tex, {
              hw: size, hh: size, color: [0.08, 0.08, 0.1, alpha], blend: [5, 6], discardBlack: false,
            })
          }
          // Phase 2: expand & fade out (1200..1600ms after kanji's delayStart).
          const p2 = age - (1200 + i * 100)
          if (p2 >= 0 && p2 < 400) {
            const t = p2 / 400
            const size = mid + (endSize - mid) * t
            this.#emitBillboard(quads, center, camera, tex, {
              hw: size, hh: size, color: [0.08, 0.08, 0.1, 1 - t], blend: [5, 6], discardBlack: false,
            })
          }
        }
        return
      }
      case "fury": {
        // Official RO EF_GUMGANG2 (ID 261): 4 staggered rotating golden-yellow ring_yellow cylinders
        // (100ms apart, duration 1500ms, bottom 0 -> 2, top 0 -> 5, height 2, alphaMax 0.5, fade in/out 25%).
        const totalDur = 1800
        if (age >= totalDur) { effect.done = true; return }
        const ringYellow = this.#effectTex("ring_yellow.tga") ?? this.swirl
        for (let i = 0; i < 4; i++) {
          const lt = age - i * 100
          if (lt < 0 || lt >= 1500) continue
          const t = lt / 1500
          let alpha = 0.52
          if (lt < 375) alpha = (lt / 375) * 0.52
          else if (lt > 1125) alpha = ((1500 - lt) / 375) * 0.52
          this.#emitCylinder(quads, origin, ringYellow, {
            bottomRadius: t * 1.45, topRadius: t * 3.5, height: 1.9, sides: 20,
            spin: (now / 4) * (Math.PI / 180) + i * 0.4,
            color: [1, 0.88, 0.38, Math.max(0, alpha)], blend: [5, 2],
          })
        }
        return
      }
      case "steelbody": {
        const dur = 950
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.78
        const ringWhite = this.#effectTex("ring_white.tga") ?? this.swirl
        const ringYellow = this.#effectTex("ring_yellow.tga") ?? this.swirl
        this.#emitCylinder(quads, origin, ringWhite, {
          bottomRadius: 0.4 + t * 2.2, topRadius: 0.6 + t * 2.8, height: 2.5 * (1 - t * 0.3),
          spin: t * 2.5, color: [0.9, 0.95, 1, alpha],
        })
        this.#emitCylinder(quads, origin, ringYellow, {
          bottomRadius: 0.5 + t * 1.6, topRadius: 1.1 + t * 2.2, height: 1.4,
          spin: -t * 3.5, color: [1, 0.88, 0.5, alpha * 0.72],
        })
        return
      }
      case "zen":
      case "absorb": {
        // Absorb Spirit Spheres (EF_ABSORBSPIRITS, ID 253) / Zen completion sparkle burst.
        const dur = 700
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.8
        const ringYellow = this.#effectTex("ring_yellow.tga") ?? this.swirl
        const spark = this.#effectTex("pok3.tga") ?? this.glow
        this.#emitCylinder(quads, origin, ringYellow, {
          bottomRadius: 1.8 * (1 - t) + 0.3, topRadius: 2.6 * (1 - t) + 0.4, height: 2.2 * (1 - t * 0.3),
          spin: t * 3.5, color: [1, 0.92, 0.52, alpha * 0.7],
        })
        for (let i = 0; i < 4; i++) {
          const ang = (i / 4) * Math.PI * 2 + t * 4
          const r = 1.2 * (1 - t) + 0.25
          const c = [origin[0] + Math.cos(ang) * r, origin[1] + 0.5 + t * 1.4, origin[2] + Math.sin(ang) * r]
          this.#emitBillboard(quads, c, camera, spark, { hw: 0.28, color: [1, 0.94, 0.65, alpha] })
        }
        return
      }
      case "blessing": {
        const dur = 920
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.82
        const ringYellow = this.#effectTex("ring_yellow.tga") ?? this.swirl
        const spark = this.#effectTex("pok2.tga") ?? this.glow
        this.#emitEffectSprite(quads, "\uCD95\uBCF5", [origin[0], origin[1] + 2.4, origin[2]], camera, age, 1,
          [1, 1, 1, alpha], { normal: true })
        // Soft descending golden halo pillar + rising golden sparkles (RO EF_BLESSING).
        this.#emitCylinder(quads, origin, this.#effectTex("alpha_down.tga") ?? this.swirl, {
          bottomRadius: 0.75, topRadius: 1.05, height: 2.9, spin: t * 2, color: [1, 0.92, 0.55, alpha * 0.62],
        })
        this.#emitCylinder(quads, origin, ringYellow, {
          bottomRadius: 0.65 + t * 0.5, topRadius: 0.85 + t * 0.5, height: 0.9, yOffset: 2.2 * (1 - t) + 0.1,
          spin: -t * 3, color: [1, 0.96, 0.72, alpha],
        })
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2 + t * 2.5
          const r = 0.45 + (i % 2) * 0.25
          const c = [origin[0] + Math.cos(ang) * r, origin[1] + 0.2 + t * 2.2 + (i % 3) * 0.2, origin[2] + Math.sin(ang) * r]
          this.#emitBillboard(quads, c, camera, spark, { hw: 0.28, color: [1, 0.95, 0.68, alpha] })
        }
        return
      }
      case "incagi": {
        if (age >= 1500) { effect.done = true; return }
        const streak = this.#effectTex("ac_center2.tga") ?? this.beam
        for (let i = 0; i < 20; i++) {
          const delay = i < 10 ? 0 : i < 13 ? 400 : 500
          const t = (age - delay) / 1000
          if (t < 0 || t >= 1) continue
          const angle = i * 2.39996
          const radius = 0.35 + (i % 7) * 0.16
          const height = 0.25 + Math.sin(t * Math.PI * 0.5) * (2 + (i % 5) * 0.65)
          const at = [origin[0] + Math.cos(angle) * radius, origin[1] + height, origin[2] + Math.sin(angle) * radius * 0.7]
          this.#emitBillboard(quads, at, camera, streak, {
            hw: 0.06, hh: 0.2 + (i % 4) * 0.08 + 0.32 * Math.sin(t * Math.PI),
            color: [1, 1, 1, (1 - t) * (i < 13 ? 0.75 : 0.55)],
          })
        }
        if (age < 1000) {
          const t = age / 1000
          this.#emitBillboard(quads, [origin[0], origin[1] + 0.4 + t * 2.6, origin[2]], camera, this.#effectTex("agi_up.bmp"), {
            hw: 1.2, hh: 0.54, color: [1, 1, 1, Math.min(1, t * 6, (1 - t) * 3)],
          })
        }
        return
      }
      case "decagi": {
        const dur = 860
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.9
        const ringTex = this.#effectTex("ring2.bmp") ?? this.#effectTex("ring_b.bmp") ?? this.ring
        const badgeTex = this.#effectTex("slow.bmp")
        for (let i = 0; i < 3; i++) {
          const lt = (age - i * 110) / 620
          if (lt <= 0 || lt >= 1) continue
          this.#emitRing(quads, origin, ringTex, {
            radius: 0.88 + lt * 0.28, yOffset: 2.1 * (1 - lt) + 0.1, spin: -lt * 3,
            color: [0.55, 0.65, 1, Math.sin(lt * Math.PI) * 0.75],
          })
        }
        if (badgeTex) {
          const y = 2.1 - t * 0.7
          this.#emitBillboard(quads, [origin[0], origin[1] + y, origin[2]], camera, badgeTex, {
            hw: 0.82, hh: 0.36, color: [1, 1, 1, alpha], blend: [5, 2],
          })
        }
        return
      }
      case "heal":
      case "offensive_heal": {
        const offensive = effect.name === "offensive_heal"
        const dur = offensive ? 1000 : 1500
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.85
        const pillar = this.#effectTex("ring_white.tga") ?? this.swirl
        const spark = this.#effectTex("pok3.tga") ?? this.glow
        const tint = offensive ? [1, 1, 1] : [0.7, 1, 0.7]
        for (const [radius, spin] of [[0.8, 1], [1.04, -1]]) this.#emitCylinder(quads, origin, pillar, {
          bottomRadius: radius, topRadius: radius, height: (offensive ? 5 : 4) * Math.min(1, t * 3),
          spin: spin * t * 4, color: [...tint, alpha * 0.31],
        })
        this.#emitCylinder(quads, origin, this.#effectTex("ring_white.tga") ?? this.swirl, {
          bottomRadius: 0.45 + t * 0.55, topRadius: 0.55 + t * 0.65, height: 0.8, yOffset: 0.1 + t * 1.9,
          spin: -t * 3, color: [0.65, 1, 0.8, alpha * 0.85],
        })
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2 + t * 3.5
          const c = [origin[0] + Math.cos(ang) * 0.65, origin[1] + 0.15 + t * 2.3 + (i % 2) * 0.35, origin[2] + Math.sin(ang) * 0.65]
          this.#emitBillboard(quads, c, camera, spark, { hw: 0.25, color: [0.55, 1, 0.72, alpha] })
        }
        return
      }
      case "magnum": {
        const dur = 540
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = (1 - t) * 0.92
        const fireRing = this.#effectTex("firering.tga") ?? this.ring
        const ringR = this.#effectTex("ring_red.tga") ?? this.swirl
        this.#emitRing(quads, origin, fireRing, { radius: 0.6 + t * 3.1, yOffset: 0.12, spin: t * 3, color: [1, 0.86, 0.42, alpha] })
        this.#emitCylinder(quads, origin, ringR, {
          bottomRadius: 0.5 + t * 2.8, topRadius: 1.0 + t * 3.4, height: 1.3 * (1 - t * 0.5),
          spin: -t * 4, color: [1, 0.42, 0.15, alpha * 0.85],
        })
        return
      }
      case "bolt_fire":
      case "bolt_cold":
      case "bolt_soul": {
        const bolts = Math.min(10, Math.max(1, effect.count))
        const spacing = 115
        const fallMs = 260
        const totalMs = (bolts - 1) * spacing + fallMs + 180
        if (age >= totalMs) { effect.done = true; return }
        const isFire = effect.name === "bolt_fire"
        const isCold = effect.name === "bolt_cold"
        const boltTex = this.#effectTex(isCold ? "icearrow.tga" : isFire ? "\uBD88\uD654\uC0B41.tga" : "pok2.tga") ?? this.glow
        const ringTex = this.#effectTex(isFire ? "firering.tga" : isCold ? "freezing_circle.bmp" : "ring_b.bmp") ?? this.ring
        const color = isFire ? [1, 0.78, 0.45] : isCold ? [0.75, 0.94, 1] : [0.85, 0.72, 1]
        for (let i = 0; i < bolts; i++) {
          const lt = age - i * spacing
          if (lt < 0 || lt > fallMs + 180) continue
          const ox = (scatter(i + 1, 7) - 0.5) * 0.9
          const oz = (scatter(i + 1, 19) - 0.5) * 0.9
          if (lt <= fallMs) {
            const p = lt / fallMs
            const startY = 7.5
            const cur = [origin[0] + ox + (1 - p) * 1.4, origin[1] + 0.5 + startY * (1 - p), origin[2] + oz]
            if (isFire || isCold) {
              // Both icearrow.tga and fire-arrow point along +X; rotate -100 deg so tip points down-left along descent.
              this.#emitBillboard(quads, cur, camera, boltTex, {
                hw: isCold ? 0.78 : 0.74, hh: isCold ? 0.54 : 0.37, angle: -1.75,
                blend: isCold ? [5, 6] : [5, 2], discardBlack: !isCold, color: [...color, 0.98],
              })
            } else {
              this.#emitBillboard(quads, cur, camera, boltTex, { hw: 0.36, color: [...color, 0.96] })
              const trail = [origin[0] + ox + (1 - Math.max(0, p - 0.1)) * 1.4, origin[1] + 0.5 + startY * (1 - Math.max(0, p - 0.1)), origin[2] + oz]
              this.#emitBillboard(quads, trail, camera, this.#effectTex("pok1.tga") ?? this.glow, { hw: 0.28, color: [0.78, 0.62, 1, 0.68] })
            }
          } else {
            const rt = (lt - fallMs) / 180
            this.#emitRing(quads, [origin[0] + ox, origin[1], origin[2] + oz], ringTex, {
              radius: 0.35 + rt * 1.05, yOffset: 0.08, spin: rt * 2, color: [...color, (1 - rt) * 0.85],
            })
          }
        }
        return
      }
      case "projectile_spirit":
      case "projectile_fireball":
      case "projectile_jupitel": {
        const dur = effect.name === "projectile_jupitel" ? 320 : 240
        const target = effect.to?.()
        if (age >= dur || !target) { effect.done = true; return }
        const t = age / dur
        const x = origin[0] + (target[0] - origin[0]) * t
        const y = origin[1] + 1.15 + (target[1] - origin[1]) * t + Math.sin(t * Math.PI) * 0.15
        const z = origin[2] + (target[2] - origin[2]) * t
        if (effect.name === "projectile_spirit") {
          const tex = this.spiritSphere
          this.#emitBillboard(quads, [x, y, z], camera, tex, { hw: 0.34, color: [1, 1, 1, 0.98], blend: [5, 6], discardBlack: false })
          const trail = this.#effectTex("pok1.tga") ?? this.glow
          const tx = origin[0] + (target[0] - origin[0]) * Math.max(0, t - 0.12)
          const tz = origin[2] + (target[2] - origin[2]) * Math.max(0, t - 0.12)
          this.#emitBillboard(quads, [tx, y, tz], camera, trail, { hw: 0.32, color: [0.45, 0.82, 1, 0.7] })
        } else if (effect.name === "projectile_fireball") {
          const tex = this.#effectTex("pok3.tga") ?? this.glow
          this.#emitBillboard(quads, [x, y, z], camera, tex, { hw: 0.62, angle: t * 8, color: [1, 0.55, 0.18, 0.98] })
        } else {
          const core = this.#effectTex("pok2.tga") ?? this.glow
          const arc = this.#effectTex("shockwave_a.bmp") ?? this.ring
          this.#emitBillboard(quads, [x, y, z], camera, core, { hw: 0.42, color: [0.72, 0.94, 1, 0.96] })
          this.#emitBillboard(quads, [x, y, z], camera, arc, { hw: 0.62, angle: t * 12, color: [0.52, 0.86, 1, 0.92] })
        }
        return
      }
      case "hit_cold":
      case "hit_asura":
      case "hit_normal":
      case "napalm_hit": {
        const dur = effect.name === "hit_asura" ? 380 : effect.name === "napalm_hit" ? 340 : 260
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const center = [origin[0], origin[1] + 1.05, origin[2]]
        if (effect.name === "hit_cold") {
          const flash = this.#effectTex("freezing_circle.bmp") ?? this.glow
          this.#emitBillboard(quads, center, camera, flash, {
            hw: 0.42 + t * 0.62, angle: t * 1.4, color: [0.65, 0.92, 1, (1 - t) * 0.92],
          })
          const shard = this.#effectTex("ice_block2.bmp")
          if (shard) {
            for (const side of [-1, 1]) {
              this.#emitBillboard(quads, [center[0] + side * (0.15 + t * 0.48), center[1] + 0.1 + t * 0.22, center[2]], camera, shard, {
                hw: 0.24 * (1 - t * 0.3), angle: side * (0.4 + t * 1.5),
                blend: [5, 6], discardBlack: false, color: [0.82, 0.95, 1, (1 - t) * 0.9],
              })
            }
          }
        } else if (effect.name === "hit_asura") {
          const burst = this.#effectTex("ring_liner.tga") ?? this.ring
          const core = this.#effectTex("pok3.tga") ?? this.glow
          this.#emitBillboard(quads, center, camera, burst, {
            hw: 1.55 * (0.45 + t * 0.85), angle: t * 1.2, color: [1, 0.92, 0.65, (1 - t) * 0.95],
          })
          this.#emitBillboard(quads, center, camera, core, {
            hw: 0.95 * (1 - t * 0.35), angle: -t * 2, color: [1, 0.98, 0.85, (1 - t) * 0.9],
          })
        } else if (effect.name === "napalm_hit") {
          const ring = this.#effectTex("invenom_ring.bmp") ?? this.ring
          const core = this.#effectTex("pok2.tga") ?? this.glow
          this.#emitBillboard(quads, center, camera, ring, {
            hw: 0.48 + t * 0.92, angle: t * 2.2, color: [0.74, 0.45, 1, (1 - t) * 0.94],
          })
          this.#emitBillboard(quads, center, camera, core, {
            hw: 0.56 * (1 - t * 0.3), color: [0.88, 0.7, 1, (1 - t) * 0.88],
          })
        } else {
          this.#emitBillboard(quads, center, camera, this.#effectTex("pok3.tga") ?? this.glow, {
            hw: 0.72 * (0.45 + t * 0.85), angle: t * 1.4, color: [1, 0.95, 0.82, (1 - t) * 0.95],
          })
        }
        return
      }
      case "earthquake": {
        // Massive MVP Earthquake shockwaves: 3 staggered crimson-amber expanding ground rings + erupting fissures.
        const dur = 1450
        if (age >= dur) { effect.done = true; return }
        const flatRing = this.#effectTex("firering.tga") ?? this.#effectTex("ring_liner.tga") ?? this.ring
        const ringYel = this.#effectTex("ring_yellow.tga") ?? this.swirl
        const spark = this.#effectTex("fire_blast.bmp") ?? this.#effectTex("pok3.tga") ?? this.glow
        for (let wave = 0; wave < 3; wave++) {
          const lt = (age - wave * 240) / 900
          if (lt <= 0 || lt >= 1) continue
          const alpha = Math.sin(lt * Math.PI) * 0.92
          this.#emitRing(quads, origin, flatRing, {
            radius: 1.0 + lt * 10.5, yOffset: 0.14 + wave * 0.04, spin: lt * (wave % 2 ? -2.2 : 2.2),
            color: [1, 0.38, 0.14, alpha],
          })
          this.#emitCylinder(quads, origin, ringYel, {
            bottomRadius: 0.9 + lt * 8.5, topRadius: 1.8 + lt * 10.2, height: 2.4 * (1 - lt * 0.45),
            spin: -lt * 2.5, color: [1, 0.62, 0.2, alpha * 0.68],
          })
        }
        const t = age / dur
        const pillarAlpha = Math.sin(t * Math.PI) * 0.9
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2 + 0.3
          const r = 1.6 + t * 6.8 + (i % 2) * 1.1
          const p = [origin[0] + Math.cos(ang) * r, origin[1] + 0.8 + Math.sin(t * Math.PI) * 1.4, origin[2] + Math.sin(ang) * r]
          this.#emitBillboard(quads, p, camera, spark, { hw: 0.95, hh: 1.45, color: [1, 0.48, 0.18, pillarAlpha] })
        }
        return
      }
      case "pulsestrike": {
        // Official RO Pulse Strike (EF_SOULBREAKER2): radial purple-crimson slash shockwave exploding outward.
        const dur = 760
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = (1 - t) * 0.95
        const flatRing = this.#effectTex("ring_liner.tga") ?? this.#effectTex("ring2.bmp") ?? this.ring
        const ringRed = this.#effectTex("ring_red.tga") ?? this.swirl
        const slash = this.#effectTex("e9_sonic_wave.tga") ?? this.#effectTex("pok3.tga") ?? this.glow
        this.#emitRing(quads, origin, flatRing, { radius: 0.8 + t * 7.8, yOffset: 0.16, spin: t * 3.5, color: [0.85, 0.28, 1, alpha] })
        this.#emitCylinder(quads, origin, ringRed, {
          bottomRadius: 0.6 + t * 6.5, topRadius: 1.2 + t * 7.6, height: 2.0 * (1 - t * 0.4),
          spin: -t * 4, color: [1, 0.25, 0.55, alpha * 0.78],
        })
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2
          const dist = 0.7 + t * 5.8
          const c = [origin[0] + Math.cos(ang) * dist, origin[1] + 1.1, origin[2] + Math.sin(ang) * dist]
          this.#emitBillboard(quads, c, camera, slash, { hw: 0.85 + t * 0.55, angle: ang, color: [0.92, 0.35, 1, alpha] })
        }
        return
      }
      case "helljudgement": {
        // Massive dark-crimson infernal shockwave & pillars (NPC_HELLJUDGEMENT).
        const dur = 1150
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.94
        const flatRing = this.#effectTex("invenom_ring.bmp") ?? this.#effectTex("ring_liner.tga") ?? this.ring
        const ringRed = this.#effectTex("ring_red.tga") ?? this.swirl
        const cross = this.#effectTex("cross1.bmp") ?? this.#effectTex("curse.bmp") ?? this.glow
        this.#emitRing(quads, origin, flatRing, { radius: 1.2 + t * 9.5, yOffset: 0.14, spin: t * 2.4, color: [0.95, 0.1, 0.25, alpha] })
        this.#emitRing(quads, origin, this.circle, { radius: 1.0 + t * 7.2, yOffset: 0.18, spin: -t * 3.0, color: [0.65, 0.12, 0.9, alpha * 0.85] })
        this.#emitCylinder(quads, origin, ringRed, {
          bottomRadius: 1.0 + t * 6.2, topRadius: 2.0 + t * 8.4, height: 3.4 * (1 - t * 0.35),
          spin: t * 3, color: [0.9, 0.12, 0.32, alpha * 0.72],
        })
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2 + t * 1.4
          const dist = 1.4 + t * 5.2
          const c = [origin[0] + Math.cos(ang) * dist, origin[1] + 1.3 + t * 1.1, origin[2] + Math.sin(ang) * dist]
          this.#emitBillboard(quads, c, camera, cross, { hw: 0.85, hh: 1.15, color: [1, 0.18, 0.32, alpha] })
        }
        return
      }
      case "edp_aura": {
        // Assassin Cross Enchant Deadly Poison: swirling violet venom column + rising toxic sparks.
        const dur = 900
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.65
        const tex = this.#effectTex("ring_blue.tga") ?? this.swirl
        const spark = this.#effectTex("pok1.tga") ?? this.glow
        this.#emitCylinder(quads, origin, tex, {
          bottomRadius: 0.72, topRadius: 0.42 + t * 0.48, height: 2.3 * Math.min(1, t * 2.2), sides: 14,
          spin: t * 5.2, color: [0.68, 0.16, 0.92, alpha],
        })
        this.#emitRing(quads, origin, this.circle, { radius: 0.9 + t * 0.55, yOffset: 0.08, spin: -t * 3.2, color: [0.58, 0.14, 0.88, alpha * 0.75] })
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2 + t * 4.5
          const r = 0.45 + 0.35 * Math.sin(t * Math.PI)
          const pt = [origin[0] + Math.cos(ang) * r, origin[1] + 0.25 + ((t * 1.4 + i / 6) % 1) * 2.1, origin[2] + Math.sin(ang) * r]
          this.#emitBillboard(quads, pt, camera, spark, { hw: 0.18, color: [0.76, 0.26, 1, alpha] })
        }
        return
      }
      case "cloak_puff": {
        // Quick pale shadow-mist burst when entering Cloaking.
        const dur = 480
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = (1 - t) * 0.45
        const tex = this.#effectTex("fog.tga") ?? this.glow
        for (let i = 0; i < 4; i++) {
          const ang = (i / 4) * Math.PI * 2 + t * 1.6
          const r = 0.2 + t * 0.65
          const pt = [origin[0] + Math.cos(ang) * r, origin[1] + 0.7 + t * 0.5, origin[2] + Math.sin(ang) * r]
          this.#emitBillboard(quads, pt, camera, tex, { hw: 0.55 + t * 0.35, color: [0.75, 0.8, 0.92, alpha], blend: [5, 6], glow: false })
        }
        return
      }
      case "grandcross":
      case "granddarkness": {
        // Authentic RO 4-arm cross of vertical light pillars (Holy Grand Cross / Dark Grand Cross).
        // Thirteen overlapping additive pillars sum quickly, so keep each pillar's alpha controlled
        // so the cross reads crisply instead of washing out into a solid white rectangle.
        const dur = 1350
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const dark = effect.name === "granddarkness"
        const fade = Math.sin(t * Math.PI)
        const pillarAlpha = fade * 0.24
        const tex = this.#effectTex(dark ? "ring_red.tga" : "ring_yellow.tga") ?? this.swirl
        const pillarCol = dark ? [0.78, 0.16, 0.94, pillarAlpha] : [1, 0.84, 0.38, pillarAlpha]
        const ringCol = dark ? [0.92, 0.18, 0.36, fade * 0.55] : [1, 0.82, 0.32, fade * 0.55]
        const arms = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [3, 0], [-3, 0], [0, 3], [0, -3]]
        for (const [gx, gz] of arms) {
          const center = gx === 0 && gz === 0
          const spot = [origin[0] + gx * 1.05, origin[1], origin[2] + gz * 1.05]
          this.#emitCylinder(quads, spot, tex, {
            bottomRadius: center ? 0.56 : 0.48, topRadius: center ? 0.56 : 0.48,
            height: 4.0 * Math.min(1, t * 2.6), sides: 4, spin: Math.PI / 4,
            color: pillarCol, glow: center ? undefined : false,
          })
        }
        this.#emitRing(quads, origin, this.circle, { radius: 3.3, yOffset: 0.09, spin: t * 1.5, color: ringCol, glow: false })
        return
      }
      case "breath_fire":
      case "breath_ice":
      case "breath_thunder":
      case "breath_acid":
      case "breath_dark": {
        // Sweeping elemental breath cone from boss toward target (or radiating outward if no target point).
        const dur = 820
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const target = effect.to?.()
        let dx = 0, dz = 1
        if (target) {
          const vx = target[0] - origin[0]
          const vz = target[2] - origin[2]
          const len = Math.hypot(vx, vz) || 1
          dx = vx / len
          dz = vz / len
        }
        const px = -dz, pz = dx
        const palette = {
          breath_fire: { tex: "fire_0001.bmp", color: [1, 0.48, 0.14], ring: "firering.tga" },
          breath_ice: { tex: "ice_block2.bmp", color: [0.65, 0.92, 1], ring: "freezing_circle.bmp", normal: true },
          breath_thunder: { tex: "lightning.bmp", color: [0.85, 0.92, 1], ring: "ring_liner.tga" },
          breath_acid: { tex: "gas_smoke.bmp", color: [0.52, 0.95, 0.28], ring: "ring2.bmp" },
          breath_dark: { tex: "devil_fire01.bmp", color: [0.76, 0.22, 0.96], ring: "invenom_ring.bmp" },
        }[effect.name]
        const puffTex = this.#effectTex(palette.tex) ?? this.glow
        const ringTex = this.#effectTex(palette.ring) ?? this.ring
        for (let i = 0; i < 12; i++) {
          const lt = (age - i * 38) / 480
          if (lt <= 0 || lt >= 1) continue
          const dist = 0.8 + lt * 7.2
          const spread = (scatter(i + 1, 13) - 0.5) * (0.8 + lt * 3.4)
          const c = [origin[0] + dx * dist + px * spread, origin[1] + 0.9 + (1 - lt) * 0.5, origin[2] + dz * dist + pz * spread]
          const alpha = Math.sin(lt * Math.PI) * 0.92
          this.#emitBillboard(quads, c, camera, puffTex, {
            hw: 0.55 + lt * 0.85, angle: lt * 3 + i,
            blend: palette.normal ? [5, 6] : [5, 2], discardBlack: !palette.normal,
            color: [...palette.color, alpha],
          })
        }
        this.#emitRing(quads, origin, ringTex, { radius: 0.9 + t * 2.8, yOffset: 0.1, spin: t * 3, color: [...palette.color, (1 - t) * 0.7] })
        return
      }
      case "wide_freeze":
      case "wide_curse":
      case "wide_stone":
      case "wide_stun":
      case "wide_silence":
      case "wide_sleep":
      case "wide_bleed":
      case "wide_drain": {
        // Wide-area boss status pulse wave radiating outward so the player clearly sees MVP status AoEs.
        const dur = 980
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.9
        const styles = {
          wide_freeze: { color: [0.45, 0.88, 1], cyl: "ring_blue.tga", flat: "freezing_circle.bmp" },
          wide_curse: { color: [0.72, 0.16, 0.95], cyl: "ring_red.tga", flat: "invenom_ring.bmp" },
          wide_stone: { color: [0.78, 0.68, 0.45], cyl: "ring_yellow.tga", flat: "ring_liner.tga" },
          wide_stun: { color: [1, 0.85, 0.25], cyl: "ring_yellow.tga", flat: "ring_liner.tga" },
          wide_silence: { color: [0.65, 0.78, 1], cyl: "ring_white.tga", flat: "ring2.bmp" },
          wide_sleep: { color: [0.74, 0.62, 1], cyl: "ring_blue.tga", flat: "ring2.bmp" },
          wide_bleed: { color: [0.95, 0.14, 0.2], cyl: "ring_red.tga", flat: "invenom_ring.bmp" },
          wide_drain: { color: [0.45, 0.55, 1], cyl: "ring_blue.tga", flat: "ring_liner.tga" },
        }[effect.name]
        const flatTex = this.#effectTex(styles.flat) ?? this.ring
        const cylTex = this.#effectTex(styles.cyl) ?? this.swirl
        this.#emitRing(quads, origin, flatTex, { radius: 1.0 + t * 9.5, yOffset: 0.14, spin: t * 2.5, color: [...styles.color, alpha] })
        this.#emitCylinder(quads, origin, cylTex, {
          bottomRadius: 0.8 + t * 7.8, topRadius: 1.4 + t * 8.8, height: 1.8 * (1 - t * 0.4),
          spin: -t * 3, color: [...styles.color, alpha * 0.62],
        })
        return
      }
      case "powerup": {
        // Classic RO MVP Power Up / Rush (EF_AGIUP 456): surging crimson-gold flaring power cylinders.
        const dur = 1200
        if (age >= dur) { effect.done = true; return }
        const ringRed = this.#effectTex("ring_red.tga") ?? this.swirl
        const ringYel = this.#effectTex("ring_yellow.tga") ?? this.swirl
        for (let i = 0; i < 3; i++) {
          const lt = (age - i * 140) / 860
          if (lt <= 0 || lt >= 1) continue
          const alpha = Math.sin(lt * Math.PI) * 0.85
          this.#emitCylinder(quads, origin, i % 2 === 0 ? ringRed : ringYel, {
            bottomRadius: 0.4 + lt * 2.4, topRadius: 0.8 + lt * 3.8, height: 2.8,
            spin: (i % 2 ? -1 : 1) * lt * 4, color: i % 2 === 0 ? [1, 0.25, 0.2, alpha] : [1, 0.82, 0.3, alpha * 0.8],
          })
        }
        return
      }
      case "summon": {
        // Summon Slave / Call Slave arcane summoning circle + rising light column.
        const dur = 920
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.88
        const ring = this.#effectTex("ring_white.tga") ?? this.swirl
        this.#emitRing(quads, origin, this.circle, { radius: 1.1 + t * 3.2, yOffset: 0.12, spin: t * 3.2, color: [0.72, 0.86, 1, alpha] })
        this.#emitCylinder(quads, origin, ring, {
          bottomRadius: 0.7 + t * 1.8, topRadius: 1.2 + t * 2.4, height: 3.0 * (1 - t * 0.25),
          spin: -t * 3, color: [0.85, 0.72, 1, alpha * 0.72],
        })
        return
      }
      case "soul_change": {
        // Official RO EF_SOULCHANGE (407) / PF_SOULCHANGE (Soul Exhale): luminous cyan-white SP orbs and
        // rising spirit rings streaming from caster into target (or swirling upward on the target alone).
        const dur = 820
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const dest = effect.to?.() ?? origin
        const hasSpan = Math.hypot(dest[0] - origin[0], dest[2] - origin[2]) > 0.25
        const spark = this.#effectTex("pok2.tga") ?? this.glow
        const ring = this.#effectTex("ring_blue.tga") ?? this.#effectTex("ring_white.tga") ?? this.swirl
        if (hasSpan) {
          for (let i = 0; i < 8; i++) {
            const lt = (age - i * 48) / 420
            if (lt <= 0 || lt >= 1) continue
            const arc = Math.sin(lt * Math.PI) * 1.15
            const sway = Math.sin(lt * Math.PI * 2 + i * 1.3) * 0.24
            const x = origin[0] + (dest[0] - origin[0]) * lt + sway
            const y = origin[1] + 0.95 + (dest[1] - origin[1]) * lt + arc
            const z = origin[2] + (dest[2] - origin[2]) * lt - sway
            const a = Math.sin(lt * Math.PI) * 0.95
            this.#emitBillboard(quads, [x, y, z], camera, spark, { hw: 0.34, color: [0.58, 0.88, 1, a] })
          }
        }
        // Rising SP aura cylinder & soft glowing ring at the recipient.
        const rt = Math.max(0, Math.min(1, (age - (hasSpan ? 140 : 0)) / 660))
        if (rt > 0 && rt < 1) {
          const alpha = Math.sin(rt * Math.PI) * 0.88
          this.#emitCylinder(quads, dest, ring, {
            bottomRadius: 0.72 + rt * 0.28, topRadius: 0.52 + rt * 0.22, height: 2.2 + rt * 1.4,
            spin: rt * 4.5, color: [0.48, 0.84, 1, alpha * 0.78],
          })
          this.#emitRing(quads, dest, ring, {
            radius: 0.65 + rt * 0.55, yOffset: 0.14 + rt * 1.8, spin: -rt * 4, color: [0.76, 0.95, 1, alpha * 0.9],
          })
        }
        return
      }
      case "blooddrain":
      case "energydrain": {
        // Official RO EF_BLOODDRAIN (216) / EF_ENERGYDRAIN (217): glowing orbs streaming from target into caster.
        const dur = 680
        if (age >= dur) { effect.done = true; return }
        const target = effect.to?.() ?? [origin[0] + 1.8, origin[1], origin[2] + 1.8]
        const blood = effect.name === "blooddrain"
        const color = blood ? [1, 0.18, 0.24] : [0.42, 0.56, 1]
        const spark = this.#effectTex("pok2.tga") ?? this.glow
        for (let i = 0; i < 6; i++) {
          const lt = (age - i * 55) / 420
          if (lt <= 0 || lt >= 1) continue
          const arc = Math.sin(lt * Math.PI) * 1.1
          const x = target[0] + (origin[0] - target[0]) * lt
          const y = target[1] + 1.0 + (origin[1] - target[1]) * lt + arc
          const z = target[2] + (origin[2] - target[2]) * lt
          this.#emitBillboard(quads, [x, y, z], camera, spark, { hw: 0.42, color: [...color, Math.sin(lt * Math.PI) * 0.95] })
        }
        return
      }
      case "arrival": {
        // Someone lands here: a low ring of blue light round the feet that swells and sinks again, with nothing
        // above it. Its size and its time are measured on footage of the official Philippine server
        // (youtube.com/watch?v=Iz81EILtOUQ, from 0:24): brightest a third of a second after landing, gone after
        // about three quarters, and about a cell and a half wide.
        const dur = 750
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const swell = Math.sin(t * Math.PI)
        const tex = this.#effectTex("ring_blue.tga") ?? this.swirl
        for (const [foot, top, height, turn] of [[0.35, 0.8, 0.22, 2], [0.5, 0.85, 0.42, -2.5]]) {
          this.#emitCylinder(quads, origin, tex, {
            bottomRadius: foot, topRadius: top, height: height * swell, spin: t * turn, sides: 20, color: [0.3, 0.36, 1, 0.75 * swell],
          })
        }
        return
      }
      case "teleport": {
        // Classic RO bright white-cyan vertical teleportation light pillar.
        const dur = 520
        if (age >= dur) { effect.done = true; return }
        const t = age / dur
        const alpha = Math.sin(t * Math.PI) * 0.9
        const tex = this.#effectTex("ring_white.tga") ?? this.swirl
        this.#emitCylinder(quads, origin, tex, {
          bottomRadius: 0.95 * (1 - t * 0.55), topRadius: 0.7 * (1 - t * 0.35), height: 4.5,
          spin: t * 5, color: [0.82, 0.94, 1, alpha],
        })
        return
      }
      default:
        effect.done = true
    }
  }

  #circleQuads(effect, origin, now, quads) {
    const age = now - effect.start
    if (age > effect.duration + 300) {
      effect.done = true
      return
    }
    const fadeIn = Math.min(1, age / 200)
    const fadeOut = age > effect.duration ? 1 - (age - effect.duration) / 300 : 1
    const alpha = 0.85 * fadeIn * fadeOut
    const size = effect.size * (0.8 + 0.2 * fadeIn)
    for (const [spin, radius, strength] of [[age * 0.0006, size, alpha], [-age * 0.0011, size * 0.62, alpha * 0.7]]) {
      const corner = (dx, dz) => {
        const x = dx * Math.cos(spin) - dz * Math.sin(spin)
        const z = dx * Math.sin(spin) + dz * Math.cos(spin)
        return [origin[0] + x, origin[1] + 0.06, origin[2] + z]
      }
      quads.push({
        texture: this.circle, anchor: origin, flat: true, blend: [5, 2], underfoot: true, glow: false,
        corners: [...corner(-radius, -radius), ...corner(radius, -radius), ...corner(-radius, radius), ...corner(radius, radius)],
        color: [...effect.color, strength * 0.65],
      })
    }
  }

  #auraQuads(effect, origin, now, quads) {
    const age = now - effect.start
    const { duration } = effect
    if (age >= duration) {
      effect.done = true
      return
    }
    // What opens up does so over the first second, or over the whole cast when it is shorter.
    const opening = Math.min(1, age / Math.min(duration, 1000))
    const fade = (age < duration / 4 ? age / (duration / 4) : age > duration * 0.75 ? (duration - age) / (duration / 4) : 1) * (this.auraShare ?? 1)
    const first = quads.length
    for (const layer of effect.layers) {
      const texture = this.#effectTex(layer.texture)
      this.#emitCylinder(quads, origin, texture, {
        bottomRadius: layer.bottom,
        topRadius: layer.grow === "top" ? layer.top * opening : layer.top,
        height: layer.grow === "height" ? layer.height * opening : layer.height,
        spin: layer.spin ? (now / 4 / 180) * Math.PI : 0,
        sides: 24,
        color: [...layer.color, layer.alpha * fade],
        blend: layer.add ? [5, 2] : [5, 6],
      })
    }
    // A sign that someone is casting, not light the spell throws: it stays out of the glow, or a party
    // casting together lights up the whole screen.
    for (let index = first; index < quads.length; index++) quads[index].glow = false
  }

  #targetQuads(effect, now, quads) {
    const age = now - effect.start
    if (age >= effect.duration) {
      effect.done = true
      return
    }
    const texture = this.#effectTex("magic_target.tga")
    if (!texture) return
    // The game turns the picture 0.5 / size radians each tick of 60 a second.
    const angle = (0.5 / effect.size) * Math.floor(age / (1000 / 60))
    const alpha = (128 + Math.trunc(40 * Math.sin(angle))) / 255
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const { size, points } = effect
    // The picture's place at a corner of the square (0..1 across it, north up), turned about the middle.
    const uvAt = (x, y) => {
      const u = x / size - 0.5
      const v = 0.5 - y / size
      return [cos * u - sin * v + 0.5, sin * u + cos * v + 0.5]
    }
    const point = (x, y) => points[y * (size + 1) + x]
    const tint = effect.side === "enemy" || effect.side === "team-b" ? [1, 0.36, 0.32]
      : effect.side === "ally" || effect.side === "team-a" ? [0.45, 0.82, 1]
      : [1, 1, 1]
    const tintAlpha = effect.side && (this.clarity === "clean" || this.clarity === "minimal") ? Math.min(1, alpha * 1.25) : alpha
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Top left, top right, bottom left, bottom right, as seen from the south.
        const order = [[x, y + 1], [x + 1, y + 1], [x, y], [x + 1, y]]
        quads.push({
          texture, anchor: point(x, y), flat: true, blend: [5, 6], color: [tint[0], tint[1], tint[2], tintAlpha], glow: false,
          corners: order.flatMap(([cx, cy]) => point(cx, cy)), uvs: order.flatMap(([cx, cy]) => uvAt(cx, cy)),
        })
      }
    }
  }

  #lockOnQuads(effect, origin, now, quads) {
    const age = now - effect.start
    if (age >= effect.duration) {
      effect.done = true
      return
    }
    const texture = this.#effectTex("lockon128.tga")
    if (!texture) return
    const closing = Math.min(5, Math.max(1, age / 50))
    const half = ((6 - closing) * 3) / 2
    const flash = (20 - (Math.floor(age / 20) % 20)) / 20
    // The game turns its picture by an eighth of a turn before use, and then turns it 250 degrees a second.
    const spin = Math.PI / 4 + (now / 4 / 180) * Math.PI
    const cos = Math.cos(spin)
    const sin = Math.sin(spin)
    // In pieces that each follow the ground, so a slope does not cut the mark.
    const pieces = 6
    const at = (i, j) => {
      const dx = (i / pieces - 0.5) * 2 * half
      const dz = (j / pieces - 0.5) * 2 * half
      const x = origin[0] + dx * cos - dz * sin
      const z = origin[2] + dx * sin + dz * cos
      return [x, effect.ground ? effect.ground(x, z) : origin[1] + 0.06, z]
    }
    for (let j = 0; j < pieces; j++) {
      for (let i = 0; i < pieces; i++) {
        const order = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]
        quads.push({
          texture, anchor: origin, flat: true, blend: [5, 6], color: [1, flash, flash, 1], glow: false,
          corners: order.flatMap(([a, b]) => at(a, b)), uvs: order.flatMap(([a, b]) => [a / pieces, b / pieces]),
        })
      }
    }
  }

  // Orbiting Spirit Spheres (Monk/Champion), Coins (Gunslinger), and Charms (Ninja) around each actor.
  // Split into `back` (drawn before actor sprites) and `front` (drawn after actor sprites) so spheres
  // cleanly weave behind and in front of the character without clipping or washing out on bright terrain.
  spiritQuads(actors, heightAt, camera, now) {
    const back = []
    const front = []
    const view = camera.view
    const right = [view[0], view[4], view[8]]
    const up = [view[1], view[5], view[9]]
    const towards = camera.eye.map((value, axis) => value - camera.target[axis])
    const tLen = Math.hypot(...towards) || 1
    const tx = towards[0] / tLen
    const tz = towards[2] / tLen
    const charmColors = { 1: [1, 0.45, 0.25], 2: [0.45, 0.78, 1], 3: [1, 0.92, 0.42], 4: [0.68, 0.95, 0.5] }
    for (const actor of actors) {
      if (actor.dead || actor.opacity(now) <= 0 || !actor.sheets?.body) continue
      const feet = actor.anchorPoint(heightAt, now)
      // Pulsing fiery aura behind actors with Fury / Critical Explosion (86) or Berserk (107).
      if (actor.buffs?.has(86) || actor.buffs?.has(107)) {
        const rage = actor.buffs.has(107)
        const pulse = 0.88 + 0.14 * Math.sin(now * 0.009)
        const center = [feet[0], feet[1] + 1.15, feet[2]]
        const w = (rage ? 1.15 : 1.0) * pulse
        const h = (rage ? 1.45 : 1.25) * pulse
        const corner = (dx, dy) => center.map((value, axis) => value + right[axis] * dx * w + up[axis] * dy * h)
        back.push({
          texture: this.glow, anchor: center, flat: true, blend: [5, 2],
          color: rage ? [1, 0.25, 0.15, 0.58] : [1, 0.48, 0.18, 0.52],
          corners: [...corner(-1, 1), ...corner(1, 1), ...corner(-1, -1), ...corner(1, -1)],
        })
      }
      const count = actor.spirits?.count ?? 0
      if (count <= 0) continue
      const kind = actor.spirits.kind
      const texture = kind === "coin" ? this.coinSphere : kind === "charm" ? this.charmSphere : this.spiritSphere
      const color = kind === "charm" ? (charmColors[actor.spirits.element] ?? [0.85, 0.72, 1]) : [1, 1, 1]
      const shown = Math.min(count, 15)
      const radius = 0.76
      const half = kind === "coin" ? 0.19 : 0.22
      const baseAngle = now * 0.0026
      for (let i = 0; i < shown; i++) {
        const angle = baseAngle + (i / shown) * Math.PI * 2
        const ox = Math.cos(angle) * radius
        const oz = Math.sin(angle) * radius
        const inFront = ox * tx + oz * tz >= 0
        const bob = Math.sin(now * 0.0032 + i * 1.4) * 0.08
        const center = [
          feet[0] + ox,
          feet[1] + 1.18 + bob + (inFront ? -0.06 : 0.08),
          feet[2] + oz,
        ]
        const corner = (dx, dy) => center.map((value, axis) => value + right[axis] * dx * half + up[axis] * dy * half)
        const quad = {
          texture, anchor: center, flat: !inFront, blend: [5, 6], color: [...color, 0.96],
          corners: [...corner(-1, 1), ...corner(1, 1), ...corner(-1, -1), ...corner(1, -1)],
        }
        ;(inFront ? front : back).push(quad)
      }
    }
    return { back, front }
  }

}
