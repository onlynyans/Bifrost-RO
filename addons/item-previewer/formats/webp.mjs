// Writes animated WebP files for the item previewer's export (preview.mjs). The browser encodes each frame as
// a still WebP (lossless where it can: Chromium uses lossless at quality 1), and this module puts those
// frames into one animated file: a VP8X header with the animation and alpha flags, an ANIM chunk that loops
// forever, and an ANMF chunk per frame carrying that frame's image chunks (VP8L, or ALPH with VP8). Layout
// follows Google's WebP Container Specification.

const ascii = text => [...text].map(char => char.charCodeAt(0))

function chunk(type, data) {
  const out = new Uint8Array(8 + data.length + (data.length & 1))
  out.set(ascii(type), 0)
  new DataView(out.buffer).setUint32(4, data.length, true)
  out.set(data, 8)
  return out
}

const uint24 = (out, at, value) => { out[at] = value & 255; out[at + 1] = (value >> 8) & 255; out[at + 2] = (value >> 16) & 255 }

/** The image chunks (ALPH, VP8 or VP8L, with their headers) of a still WebP file. */
export function imageChunks(still) {
  const view = new DataView(still.buffer, still.byteOffset, still.byteLength)
  const kept = []
  for (let at = 12; at + 8 <= still.length;) {
    const type = String.fromCharCode(...still.subarray(at, at + 4))
    const size = view.getUint32(at + 4, true)
    const total = 8 + size + (size & 1)
    if (type === "ALPH" || type === "VP8 " || type === "VP8L") kept.push(still.subarray(at, at + total))
    at += total
  }
  return kept
}

/**
 * An animated WebP from `stills` (each frame's still WebP bytes) and `frames` (each { width, height, delay }
 * in milliseconds), all the same size; it loops forever on a transparent background.
 */
export function assembleWebp(stills, frames) {
  const { width, height } = frames[0]
  const header = new Uint8Array(10)
  header[0] = 0x12 // alpha and animation
  uint24(header, 4, width - 1)
  uint24(header, 7, height - 1)
  const parts = [chunk("VP8X", header), chunk("ANIM", new Uint8Array(6))]
  stills.forEach((still, index) => {
    const images = imageChunks(still)
    const frameHeader = new Uint8Array(16)
    uint24(frameHeader, 6, width - 1)
    uint24(frameHeader, 9, height - 1)
    uint24(frameHeader, 12, Math.max(1, Math.round(frames[index].delay ?? 100)))
    frameHeader[15] = 0b11 // no blending, dispose to the background
    const payload = new Uint8Array(16 + images.reduce((sum, part) => sum + part.length, 0))
    payload.set(frameHeader)
    let at = 16
    for (const part of images) { payload.set(part, at); at += part.length }
    parts.push(chunk("ANMF", payload))
  })
  const body = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(12 + body)
  out.set(ascii("RIFF"))
  new DataView(out.buffer).setUint32(4, 4 + body, true)
  out.set(ascii("WEBP"), 8)
  let at = 12
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

/** Encodes `frames` ({ width, height, rgba, delay }) as an animated WebP with the browser's own encoder. */
export async function encodeWebp(frames) {
  const stills = []
  for (const { width, height, rgba } of frames) {
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: 1 })
    if (blob.type !== "image/webp") throw new Error("This browser cannot write WebP pictures.")
    stills.push(new Uint8Array(await blob.arrayBuffer()))
  }
  return assembleWebp(stills, frames)
}
