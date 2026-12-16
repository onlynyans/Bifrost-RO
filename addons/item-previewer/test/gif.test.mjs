// The item previewer's GIF writer (formats/gif.mjs): files decode back to the same pixels, with
// transparency and looping, even when the LZW table fills and starts again.
import assert from "node:assert/strict"
import test from "node:test"
import { encodeGif, quantize } from "../web/formats/gif.mjs"

// A small GIF reader for what encodeGif writes: one global palette, frames with their own LZW data.
function decode(bytes) {
  let at = 6
  const word = () => bytes[at++] | (bytes[at++] << 8)
  const width = word()
  const height = word()
  const flags = bytes[at]
  at += 3
  const palette = bytes.slice(at, at + 3 * (2 << (flags & 7)))
  at += palette.length
  const frames = []
  let loops = false
  let transparent = -1
  let delay = 0
  while (bytes[at] !== 0x3b) {
    const kind = bytes[at++]
    if (kind === 0x21) {
      const label = bytes[at++]
      if (label === 0xff) loops = String.fromCharCode(...bytes.slice(at + 1, at + 12)) === "NETSCAPE2.0"
      if (label === 0xf9) {
        delay = bytes[at + 2] | (bytes[at + 3] << 8)
        transparent = bytes[at + 1] & 1 ? bytes[at + 4] : -1
      }
      while (bytes[at]) at += bytes[at] + 1
      at++
      continue
    }
    at += 9
    const minCodeSize = bytes[at++]
    const data = []
    while (bytes[at]) {
      data.push(...bytes.slice(at + 1, at + 1 + bytes[at]))
      at += bytes[at] + 1
    }
    at++
    frames.push({ delay, transparent, pixels: lzwDecode(data, minCodeSize, width * height) })
  }
  return { width, height, palette, frames, loops }
}

function lzwDecode(data, minCodeSize, count) {
  const clear = 1 << minCodeSize
  const end = clear + 1
  let size = minCodeSize + 1
  let table = []
  const reset = () => {
    table = Array.from({ length: clear }, (_, index) => [index])
    table.push([], [])
    size = minCodeSize + 1
  }
  reset()
  const out = []
  let bit = 0
  let previous
  while (out.length < count) {
    let code = 0
    for (let i = 0; i < size; i++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i
    if (code === clear) { reset(); previous = undefined; continue }
    if (code === end) break
    const entry = code < table.length ? table[code] : [...previous, previous[0]]
    out.push(...entry)
    if (previous) table.push([...previous, entry[0]])
    previous = entry
    if (table.length === 1 << size && size < 12) size++
  }
  return out
}

function noise(width, height, colours, seed) {
  const rgba = new Uint8ClampedArray(width * height * 4)
  let state = seed
  const next = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < width * height; i++) {
    const colour = Math.floor(next() * colours)
    rgba.set([colour, (colour * 3) % 256, (colour * 7) % 256, next() < 0.2 ? 0 : 255], i * 4)
  }
  return rgba
}

test("a GIF decodes back to its frames, transparent pixels included, and loops", () => {
  const frames = [1, 2].map(seed => ({ width: 157, height: 133, rgba: noise(157, 133, 200, seed), delay: 120 }))
  const gif = decode(encodeGif(frames))
  assert.equal(gif.width, 157)
  assert.equal(gif.height, 133)
  assert.equal(gif.loops, true)
  assert.equal(gif.frames.length, 2)
  frames.forEach((frame, index) => {
    const decoded = gif.frames[index]
    assert.equal(decoded.delay, 12)
    for (let p = 0; p < frame.width * frame.height; p++) {
      const value = decoded.pixels[p]
      if (frame.rgba[p * 4 + 3] < 128) assert.equal(value, decoded.transparent)
      else assert.deepEqual([...gif.palette.slice(value * 3, value * 3 + 3)], [...frame.rgba.slice(p * 4, p * 4 + 3)])
    }
  })
})

test("more than 255 colours are reduced to a palette of 255 and every pixel gets one", () => {
  const rgba = new Uint8ClampedArray(600 * 4)
  for (let i = 0; i < 600; i++) rgba.set([i % 256, (i * 5) % 256, (i * 11) % 256, 255], i * 4)
  const { palette, indices } = quantize([{ width: 600, height: 1, rgba }])
  assert.equal(palette.length, 768)
  assert.ok(indices[0].every(index => index >= 1 && index <= 255))
})
