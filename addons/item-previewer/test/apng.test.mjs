// The item previewer's APNG writer (formats/apng.mjs): the chunks are in order with good checksums,
// the animation loops, and every frame inflates back to its own RGBA pixels, partial transparency included.
import assert from "node:assert/strict"
import test from "node:test"
import { crc32 as zlibCrc, inflateSync } from "node:zlib"
import { encodeApng } from "../web/formats/apng.mjs"

function chunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = []
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + length)
    assert.equal(view.getUint32(at + 8 + length), zlibCrc(bytes.subarray(at + 4, at + 8 + length)), `${type} checksum`)
    out.push({ type, data })
    at += 12 + length
  }
  return out
}

test("an APNG loops and inflates back to each frame's pixels, alpha and all", async () => {
  const width = 37
  const height = 23
  const frames = [0, 1, 2].map(seed => {
    const rgba = new Uint8Array(width * height * 4)
    for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 31 + seed * 17) % 256
    return { width, height, rgba, delay: 150 }
  })
  const bytes = await encodeApng(frames)
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  const list = chunks(bytes)
  assert.deepEqual(list.map(entry => entry.type), ["IHDR", "acTL", "fcTL", "IDAT", "fcTL", "fdAT", "fcTL", "fdAT", "IEND"])
  const header = new DataView(list[0].data.buffer, list[0].data.byteOffset)
  assert.equal(header.getUint32(0), width)
  assert.equal(header.getUint32(4), height)
  assert.equal(list[0].data[9], 6, "colour type is RGBA")
  const animation = new DataView(list[1].data.buffer, list[1].data.byteOffset)
  assert.equal(animation.getUint32(0), 3)
  assert.equal(animation.getUint32(4), 0, "plays forever")
  const images = list.filter(entry => entry.type === "IDAT" || entry.type === "fdAT")
  images.forEach((entry, index) => {
    const raw = inflateSync(entry.type === "fdAT" ? entry.data.subarray(4) : entry.data)
    for (let y = 0; y < height; y++) {
      assert.equal(raw[y * (width * 4 + 1)], 0)
      assert.deepEqual([...raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1))], [...frames[index].rgba.subarray(y * width * 4, (y + 1) * width * 4)])
    }
  })
  const control = new DataView(list[2].data.buffer, list[2].data.byteOffset)
  assert.equal(control.getUint16(20) / control.getUint16(22), 0.15)
})
