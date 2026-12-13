// Writes animated GIF89a files from RGBA frames, for the item previewer's export (preview.mjs). Every frame
// shares one palette of up to 255 colours plus a transparent index; a pixel at least half opaque keeps its
// colour, any other pixel is transparent (GIF has no partial transparency). The file loops forever. Layout
// follows the GIF89a specification (W3C, 1990): header, logical screen, global colour table, the NETSCAPE2.0
// looping extension, then a graphic control extension and an LZW-compressed image per frame.

const transparentIndex = 0

/**
 * Builds the palette for `frames` (each { width, height, rgba }): the exact colours when there are at most
 * 255, otherwise the 255 most used colours at 5 bits a channel, with every pixel taking the nearest one.
 * Returns { palette: Uint8Array (256 * 3), indices: Uint8Array[] } with index 0 transparent.
 */
export function quantize(frames) {
  const counts = new Map()
  for (const { rgba } of frames) {
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] < 128) continue
      const key = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  let colours
  let reduce = key => key
  if (counts.size <= 255) {
    colours = [...counts.keys()]
  } else {
    // Too many colours: group them at 5 bits a channel and keep the most used groups, each its average colour.
    const groups = new Map()
    const groupOf = key => ((key >> 19) & 31) << 10 | ((key >> 11) & 31) << 5 | ((key >> 3) & 31)
    for (const [key, count] of counts) {
      const group = groupOf(key)
      const entry = groups.get(group) ?? { count: 0, r: 0, g: 0, b: 0 }
      entry.count += count
      entry.r += ((key >> 16) & 255) * count
      entry.g += ((key >> 8) & 255) * count
      entry.b += (key & 255) * count
      groups.set(group, entry)
    }
    colours = [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 255)
      .map(({ count, r, g, b }) => (Math.round(r / count) << 16) | (Math.round(g / count) << 8) | Math.round(b / count))
    const nearest = new Map()
    reduce = key => {
      let found = nearest.get(key)
      if (found === undefined) {
        let best = Infinity
        for (const colour of colours) {
          const dr = ((colour >> 16) & 255) - ((key >> 16) & 255)
          const dg = ((colour >> 8) & 255) - ((key >> 8) & 255)
          const db = (colour & 255) - (key & 255)
          const distance = dr * dr * 2 + dg * dg * 4 + db * db * 3
          if (distance < best) { best = distance; found = colour }
        }
        nearest.set(key, found)
      }
      return found
    }
  }
  const palette = new Uint8Array(256 * 3)
  const indexOf = new Map()
  colours.forEach((colour, index) => {
    palette[(index + 1) * 3] = (colour >> 16) & 255
    palette[(index + 1) * 3 + 1] = (colour >> 8) & 255
    palette[(index + 1) * 3 + 2] = colour & 255
    indexOf.set(colour, index + 1)
  })
  const indices = frames.map(({ rgba }) => {
    const out = new Uint8Array(rgba.length / 4)
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      out[p] = rgba[i + 3] < 128 ? transparentIndex : indexOf.get(reduce((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]))
    }
    return out
  })
  return { palette, indices }
}

// GIF's variable-width LZW, starting at 9-bit codes for 8-bit pixels, packed least significant bit first.
function lzw(pixels) {
  const minCodeSize = 8
  const clear = 1 << minCodeSize
  const end = clear + 1
  const out = []
  let bits = 0
  let bitCount = 0
  let codeSize = minCodeSize + 1
  const write = code => {
    bits |= code << bitCount
    bitCount += codeSize
    while (bitCount >= 8) {
      out.push(bits & 255)
      bits >>>= 8
      bitCount -= 8
    }
  }
  let table = new Map()
  let next = end + 1
  write(clear)
  let prefix = pixels[0]
  for (let i = 1; i < pixels.length; i++) {
    const pixel = pixels[i]
    const key = prefix * 256 + pixel
    const code = table.get(key)
    if (code !== undefined) {
      prefix = code
      continue
    }
    write(prefix)
    if (next < 4096) {
      table.set(key, next++)
      if (next > 1 << codeSize && codeSize < 12) codeSize++
    } else {
      write(clear)
      table = new Map()
      next = end + 1
      codeSize = minCodeSize + 1
    }
    prefix = pixel
  }
  write(prefix)
  write(end)
  if (bitCount > 0) out.push(bits & 255)
  return out
}

/**
 * The bytes of a looping GIF of `frames` (each { width, height, rgba, delay } with delay in milliseconds),
 * all the same size.
 */
export function encodeGif(frames) {
  const { width, height } = frames[0]
  const { palette, indices } = quantize(frames)
  const bytes = []
  const word = value => bytes.push(value & 255, (value >> 8) & 255)
  for (const char of "GIF89a") bytes.push(char.charCodeAt(0))
  word(width)
  word(height)
  bytes.push(0xf7, 0, 0) // a global colour table of 256 entries
  bytes.push(...palette)
  bytes.push(0x21, 0xff, 11, ..."NETSCAPE2.0".split("").map(char => char.charCodeAt(0)), 3, 1, 0, 0, 0) // loop forever
  frames.forEach((frame, index) => {
    // Graphic control: restore to the background after each frame (so transparent pixels stay clear),
    // the delay in hundredths of a second, and the transparent index.
    bytes.push(0x21, 0xf9, 4, 0x09)
    word(Math.max(2, Math.round((frame.delay ?? 100) / 10)))
    bytes.push(transparentIndex, 0)
    bytes.push(0x2c)
    word(0)
    word(0)
    word(width)
    word(height)
    bytes.push(0, 8)
    const data = lzw(indices[index])
    for (let i = 0; i < data.length; i += 255) {
      const block = data.slice(i, i + 255)
      bytes.push(block.length, ...block)
    }
    bytes.push(0)
  })
  bytes.push(0x3b)
  return new Uint8Array(bytes)
}
