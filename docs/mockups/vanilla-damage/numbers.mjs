// The original game's damage pictures, drawn as the original draws them. Read from the player's install at run time and never copied.
//
// The digits are data/sprite/<effect folder>/<number>.spr, frames 0 to 9 (frames 10 and 11 are "K" and "M", which pre-renewal
// never shows: every number in its footage is written in full). The words are msg.spr: 0 Miss, 1 Guard, 2 Critical!!, 3 the star
// behind a critical, 4 the bubble behind a lucky dodge, 5 LUCKY!!. The game keeps one white set and multiplies every pixel by the
// kind's colour, and that is all it does to them: nothing here is cleaned or redrawn.
//
// The colours are read off footage of the original: white dealt (a Battle Sage, youtube.com/watch?v=im4skWN-7cw at 1:01), red taken
// (the same at 0:59, and an Assassin, youtube.com/watch?v=gBANnClJYmY at 13:19), yellow for a total (the same at 1:01), green
// healing (youtube.com/shorts/lxBwQydC7DE at 0:50). Yellow on the red star for a critical is seen in the original client (a 2025 kRO build); blue SP is not yet seen. The frames' order is read off the pictures themselves.

const FOLDER = "data/sprite/\uc774\ud329\ud2b8/", DIGITS = "\uc22b\uc790"
/**
 * A number's digits stand this many of the picture's pixels apart, centre to centre, at every size: one digit picture's width
 * (10 pixels), so their outlines touch, and they stand about three quarters of a digit's height apart. Measured in the original
 * client itself (kRO, 2025-06-04 build, filmed losslessly at 1024x768): a resting "1590" and "1774" have their digits 14 screen
 * pixels apart and 19 tall, at 1.4 times the picture; a Sonic Blow total, small and swollen, gives the same. Footage had read
 * them wider (13, a digit's height: a Battle Sage at youtube.com/watch?v=im4skWN-7cw 1:01, a Chaos Mastersmith at
 * youtube.com/shorts/gHZRg8xfL_I 0:04.7), which the client does not bear out.
 */
const PITCH = 10
export const WORDS = { miss: 0, guard: 1, critical: 2, star: 3, bubble: 4, lucky: 5 }

/**
 * What the white set is multiplied by, 0xrrggbb; the words stay white. The star is its own red picture dimmed to about two thirds:
 * msg.spr's star averages (221, 91, 65), and the original client draws it about (140, 62, 40) at full strength (a 2025 kRO build).
 * Yellow digits on it for a critical, also seen there.
 */
export const COLOURS = { dealt: 0xffffff, taken: 0xff0000, critical: 0xffff00, total: 0xffff00, healed: 0x00ff00, spirit: 0x0000ff, star: 0xaaaaaa, word: 0xffffff,
  // Miss is red when the player's blow misses an enemy and white when something misses the player (the host, 2026-12-19, from the
  // original; the white one is seen in footage: youtube.com/shorts/kbAvub2htK4 at 0:16.3).
  missedThem: 0xff0000, missedYou: 0xffffff }

/** msg.act's action for a lucky dodge: the bubble pops up, LUCKY!! grows over it, both hold, then shrink and fade where they are. */
const LUCKY_ACTION = 3

/**
 * The pictures, or nothing where the install lacks them. `assets` is the client's (client/assets.mjs), `parse` its parseSpr and
 * `parseAction` its parseAct: LUCKY!! is played from msg.act as the game plays it, and not moved by new-arc.mjs.
 */
export async function loadNumbers(assets, parse, parseAction) {
  const frames = async name => parse(await assets.bytes(`${FOLDER}${name}.spr`)).frames
  try {
    const lucky = parseAction(await assets.bytes(`${FOLDER}msg.act`)).actions[LUCKY_ACTION]
    return { digits: await frames(DIGITS), words: await frames("msg"), lucky }
  } catch (error) {
    console.warn("The install has no damage pictures:", error)
    return undefined
  }
}

const canvasOf = (width, height) => Object.assign(document.createElement("canvas"), { width, height })

// One frame times a colour, as the game's renderer multiplies a sprite by its colour.
const tinted = new Map()
function tint(picture, colour) {
  const key = picture
  if (!tinted.has(key)) tinted.set(key, new Map())
  const kept = tinted.get(key)
  if (!kept.has(colour)) {
    const { width, height, rgba } = picture
    const image = new ImageData(width, height)
    const times = [(colour >> 16) & 255, (colour >> 8) & 255, colour & 255]
    for (let index = 0; index < rgba.length; index += 4) {
      for (let channel = 0; channel < 3; channel++) image.data[index + channel] = Math.round(rgba[index + channel] * times[channel] / 255)
      image.data[index + 3] = rgba[index + 3]
    }
    const canvas = canvasOf(width, height)
    canvas.getContext("2d").putImageData(image, 0, 0)
    kept.set(colour, canvas)
  }
  return kept.get(colour)
}

/** A canvas holding a whole number in a colour. No comma, minus or plus: the game has none. */
export function numberPicture({ digits }, value, colour, pitch = PITCH) {
  const pictures = String(Math.floor(value)).split("").map(each => tint(digits[Number(each)], colour))
  const high = Math.max(...pictures.map(each => each.height)), widest = Math.max(...pictures.map(each => each.width))
  const canvas = canvasOf(pitch * (pictures.length - 1) + widest, high)
  const pen = canvas.getContext("2d")
  pictures.forEach((each, index) => pen.drawImage(each, Math.round(widest / 2 + index * pitch - each.width / 2), (high - each.height) >> 1))
  return canvas
}

/** LUCKY!! `ms` milliseconds in: msg.act's layers then, { index, x, y, scale, seen }, or nothing once it is over. */
export function luckyAt({ lucky }, ms) {
  const frame = lucky.frames[Math.floor(ms / lucky.interval)]
  return frame?.layers.map(({ sprIndex, x, y, scaleX, color }) => ({ index: sprIndex, x, y, scale: scaleX, seen: color[3] / 255 }))
}
/** How long LUCKY!! lasts, in milliseconds. */
export const luckyLength = ({ lucky }) => lucky.frames.length * lucky.interval

/** A canvas holding one of msg.spr's pictures, by its name in WORDS. */
export const wordPicture = ({ words }, name, colour = COLOURS.word) => {
  const picture = tint(words[typeof name === "number" ? name : WORDS[name]], colour)
  const canvas = canvasOf(picture.width, picture.height)
  canvas.getContext("2d").drawImage(picture, 0, 0)
  return canvas
}
