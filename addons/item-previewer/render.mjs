// The item previewer's character drawing: a look drawn into a 2D canvas in any action, frame and facing, part by
// part. It follows the game's own portrait renderer (client/render/portrait.mjs) and builds on the same helpers
// (the look's sprite paths and palettes, and the order the world renderer layers the parts in), so what it shows
// is what the world shows. It is the addon's own copy, extended with actions, frames, a fixed scale and single
// parts, so the game's portrait code stays as the game needs it.
import { parseAct } from "../../formats/act.mjs"
import { parseSpr } from "../../formats/spr.mjs"
import { garmentOnTop, layerOrder, lookPriority } from "../../render/actor.mjs"
import { lookPalettes, lookSprites } from "../../render/look.mjs"

const sprites = new Map()
const pictures = new WeakMap()

// `palette` recolours the sprite (dyed hair or clothes); without a readable one it keeps its own colours.
function loadSprite(assets, path, palette) {
  const key = `${path}|${palette ?? ""}`
  if (!sprites.has(key)) {
    sprites.set(key, Promise.all([
      assets.bytes(`data/sprite/${path}.spr`), assets.bytes(`data/sprite/${path}.act`),
      palette ? assets.bytes(palette).catch(() => undefined) : undefined,
    ])
      .then(([spr, act, colours]) => (spr && act ? { spr: parseSpr(spr, colours, { fallbackOnMismatch: true }), act: parseAct(act) } : undefined))
      .catch(() => undefined))
  }
  return sprites.get(key)
}

async function firstSprite(assets, paths, palette) {
  for (const path of paths ?? []) {
    const sprite = await loadSprite(assets, path, palette)
    if (sprite) return sprite
  }
  return undefined
}

// One SPR frame as a canvas, made once.
function picture(frame) {
  let canvas = pictures.get(frame)
  if (!canvas) {
    canvas = document.createElement("canvas")
    canvas.width = frame.width
    canvas.height = frame.height
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(frame.rgba.buffer, frame.rgba.byteOffset, frame.width * frame.height * 4), frame.width, frame.height), 0, 0)
    pictures.set(frame, canvas)
  }
  return canvas
}

/**
 * Draws `look` into `canvas`, scaled to fit with the feet near the bottom (or framed tightly around the head,
 * headgear and shoulders when `crop` is `"bust"`). Resolves to false when the game files have no body sprite for
 * the job, otherwise to the body action's frame count, milliseconds per frame and the parts that had pictures.
 * `action` is a player action (0 standing, 1 walking, 2 sitting ...; see client/render/actor.mjs) and `frame` the
 * frame of it to draw. `whole` keeps the fitted size to a whole multiple (a number gives the multiple outright).
 * `only` lists the parts to draw ("headTop" alone shows a headgear by itself), placed as on the body. With
 * `scale`, the picture is drawn at that size with the feet at a fixed point (moved by `origin`, in canvas
 * pixels) instead of fitted, so it does not jump between frames.
 */
export async function drawLook(canvas, { assets, locale, look, direction = 0, crop = "full", action = 0, frame = 0, scale, whole = false, only, origin }) {
  const bust = crop === "bust"
  const paths = await lookSprites(locale, look)
  const parts = Object.keys(paths).filter(part => !bust || (part !== "weapon" && part !== "shield"))
  const palettes = lookPalettes(locale, look)
  const loaded = await Promise.all(parts.map(part => firstSprite(assets, paths[part], palettes[part])))
  const sheets = Object.fromEntries(parts.map((part, index) => [part, loaded[index]]).filter(([, sheet]) => sheet))
  if (!sheets.body) return false
  const actionOf = sheet => sheet.act.actions[action * 8 + direction] ?? sheet.act.actions[direction] ?? sheet.act.actions[0]
  // A head or headgear sprite follows the body's frame; one with fewer frames repeats its own.
  const frameOf = sheet => {
    const frames = actionOf(sheet)?.frames ?? []
    return frames.length ? frames[frame % frames.length] : undefined
  }
  const bodyAnchor = frameOf(sheets.body)?.anchors?.[0]
  const draws = []
  const drawnParts = []
  // The garment's side, as the client decides it for this action, facing and frame (garmentOnTop).
  const act = sheets.body.act.actions[action * 8 + direction] ? action * 8 + direction : direction
  const robeOnTop = look.robe ? garmentOnTop(locale.garmentLayers, { robe: look.robe, sex: look.sex, job: look.job, act, frame: frame % Math.max(1, actionOf(sheets.body)?.frames.length ?? 1) }) : undefined
  for (const part of layerOrder(direction, robeOnTop ?? undefined, lookPriority(locale.layerPriority, look, direction))) {
    if (bust && (part === "weapon" || part === "shield")) continue
    if (only && !only.includes(part)) continue
    const sheet = sheets[part]
    const shown = sheet && frameOf(sheet)
    if (!shown) continue
    const anchor = shown.anchors?.[0]
    const offset = part !== "body" && bodyAnchor && anchor ? [bodyAnchor.x - anchor.x, bodyAnchor.y - anchor.y] : [0, 0]
    const focus = part === "head" || part === "headTop" || part === "headMid" || part === "headBottom"
    const layers = layerDraws(sheet, shown, offset, focus)
    if (layers.length) drawnParts.push(part)
    draws.push(...layers)
  }
  const body = actionOf(sheets.body)
  return paint(canvas, draws, { crop, scale, whole, origin }) && { frames: body?.frames.length ?? 1, interval: body?.interval ?? 150, parts: drawnParts }
}

/**
 * The game files behind `look`, by part (body, head, headTop ... shield): for each, the sprite's path under
 * data/sprite (without extension), the palette that recolours it (if any) and its parsed SPR and ACT. The
 * previewer exports them.
 */
export async function lookFiles({ assets, locale, look }) {
  const paths = await lookSprites(locale, look)
  const palettes = lookPalettes(locale, look)
  const files = {}
  for (const [part, list] of Object.entries(paths)) {
    for (const path of list ?? []) {
      const sheet = await loadSprite(assets, path, palettes[part])
      if (sheet) {
        files[part] = { path, palette: palettes[part], sheet }
        break
      }
    }
  }
  return files
}

// The pictures one frame of a sprite is made of, each with where it goes from the feet.
function layerDraws(sheet, frame, offset, focus = false) {
  const draws = []
  for (const layer of frame.layers) {
    if (layer.sprIndex < 0) continue
    const image = sheet.spr.frames[layer.sprType === 0 ? layer.sprIndex : sheet.spr.indexedCount + layer.sprIndex]
    if (!image?.width) continue
    const width = image.width * Math.abs(layer.scaleX || 1)
    const height = image.height * Math.abs(layer.scaleY || 1)
    const rotation = ((layer.rotation || 0) * Math.PI) / 180
    draws.push({ image, x: layer.x + offset[0], y: layer.y + offset[1], width, height, rotation, mirrored: layer.mirrored, alpha: (layer.color?.[3] ?? 255) / 255, focus })
  }
  return draws
}

// Paints the pictures into the canvas, scaled to fit with the feet near the bottom (or framed on the head,
// headgear and shoulders when `crop` is `"bust"`), or at a fixed `scale`. False when there is nothing to paint.
function paint(canvas, draws, { crop = "full", scale: fixed, whole = false, origin } = {}) {
  if (!draws.length) return false
  if (fixed) return paintAt(canvas, draws, fixed, origin)
  // The feet are at (0, 0); fit everything drawn (including rotated headgear/wing layers) into the canvas.
  const bounds = draw => {
    const hw = draw.width / 2
    const hh = draw.height / 2
    if (!draw.rotation) return { left: draw.x - hw, right: draw.x + hw, top: draw.y - hh, bottom: draw.y + hh }
    const cos = Math.abs(Math.cos(draw.rotation))
    const sin = Math.abs(Math.sin(draw.rotation))
    const rx = hw * cos + hh * sin
    const ry = hw * sin + hh * cos
    return { left: draw.x - rx, right: draw.x + rx, top: draw.y - ry, bottom: draw.y + ry }
  }
  const boxes = draws.map(bounds)
  let left = Math.min(...boxes.map(box => box.left))
  let right = Math.max(...boxes.map(box => box.right))
  let top = Math.min(...boxes.map(box => box.top))
  let bottom = Math.max(...boxes.map(box => box.bottom))
  let marginBottom = canvas.height * 0.04
  if (crop === "bust") {
    const headBoxes = draws.map((draw, i) => (draw.focus ? boxes[i] : null)).filter(Boolean)
    if (headBoxes.length) {
      left = Math.min(...headBoxes.map(box => box.left)) - 6
      right = Math.max(...headBoxes.map(box => box.right)) + 6
      top = Math.min(...headBoxes.map(box => box.top)) - 3
      bottom = Math.max(...headBoxes.map(box => box.bottom)) + 16
    } else {
      bottom = top + (bottom - top) * 0.62
    }
    marginBottom = 0
  }
  const width = Math.max(1, right - left)
  const height = Math.max(1, bottom - top)
  const fitted = Math.min((canvas.width * 0.94) / width, (canvas.height * 0.94) / height, 3)
  // With `whole`, every sprite pixel becomes the same whole number of canvas pixels, so small pictures stay even
  // instead of some pixels drawn wider than others. A number gives that multiple outright, so a row of pictures
  // (long hair and short) all share one size; the picture is then centred on what it frames.
  const scale = typeof whole === "number" ? whole : whole ? Math.max(1, Math.floor(fitted)) : fitted
  if (typeof whole === "number") marginBottom = (canvas.height - height * scale) / 2
  const context = canvas.getContext("2d")
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingEnabled = false
  context.save()
  context.translate(canvas.width / 2 - ((left + right) / 2) * scale, canvas.height - (bottom * scale) - marginBottom)
  context.scale(scale, scale)
  drawAll(context, draws)
  context.restore()
  return true
}

// Paints the pictures at a fixed size with the feet a little below the middle, so frames line up.
function paintAt(canvas, draws, scale, origin) {
  const context = canvas.getContext("2d")
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingEnabled = false
  context.save()
  // `origin` moves the feet by that many canvas pixels from their usual place (the previewer's dragging).
  context.translate(Math.round(canvas.width / 2 + (origin?.[0] ?? 0)), Math.round(canvas.height * 0.72 + (origin?.[1] ?? 0)))
  context.scale(scale, scale)
  drawAll(context, draws)
  context.restore()
  return true
}

function drawAll(context, draws) {
  for (const draw of draws) {
    context.save()
    context.globalAlpha = draw.alpha
    context.translate(draw.x, draw.y)
    if (draw.rotation) context.rotate(draw.rotation)
    if (draw.mirrored) context.scale(-1, 1)
    context.drawImage(picture(draw.image), -draw.width / 2, -draw.height / 2, draw.width, draw.height)
    context.restore()
  }
}
