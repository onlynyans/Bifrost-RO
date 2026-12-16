// Writes animated PNG (APNG) files from RGBA frames, for the item previewer's export (preview.mjs). Unlike
// GIF it keeps every pixel's own transparency, so glows and see-through effects stay soft. Layout follows the
// PNG specification (W3C, third edition) and its APNG chunks: IHDR as 8-bit RGBA, acTL to loop forever, then
// for each frame an fcTL (its delay, cleared to transparent before the next) and its image data, IDAT for the
// first and fdAT after. The data is zlib-compressed with the browser's (or Node's) CompressionStream.

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

const numbers = (...values) => {
  const out = new Uint8Array(values.length * 4)
  values.forEach((value, index) => new DataView(out.buffer).setUint32(index * 4, value))
  return out
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

// Each row starts with filter type 0 (none).
function rows({ width, height, rgba }) {
  const out = new Uint8Array(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) out.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  return out
}

/**
 * The bytes of a looping APNG of `frames` (each { width, height, rgba, delay } with delay in milliseconds),
 * all the same size.
 */
export async function encodeApng(frames) {
  const { width, height } = frames[0]
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])]
  const header = new Uint8Array(13)
  new DataView(header.buffer).setUint32(0, width)
  new DataView(header.buffer).setUint32(4, height)
  header.set([8, 6, 0, 0, 0], 8)
  parts.push(chunk("IHDR", header))
  parts.push(chunk("acTL", numbers(frames.length, 0)))
  let sequence = 0
  for (const [index, frame] of frames.entries()) {
    const control = new Uint8Array(26)
    const view = new DataView(control.buffer)
    view.setUint32(0, sequence++)
    view.setUint32(4, width)
    view.setUint32(8, height)
    view.setUint32(12, 0)
    view.setUint32(16, 0)
    view.setUint16(20, Math.max(1, Math.round(frame.delay ?? 100)))
    view.setUint16(22, 1000)
    control[24] = 1 // dispose to transparent
    control[25] = 0 // replace, not blend
    parts.push(chunk("fcTL", control))
    const data = await deflate(rows(frame))
    if (index === 0) parts.push(chunk("IDAT", data))
    else {
      const framed = new Uint8Array(4 + data.length)
      new DataView(framed.buffer).setUint32(0, sequence++)
      framed.set(data, 4)
      parts.push(chunk("fdAT", framed))
    }
  }
  parts.push(chunk("IEND", new Uint8Array(0)))
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
