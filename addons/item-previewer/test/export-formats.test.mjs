// The item previewer's WebP and ZIP writers (formats/webp.mjs, zip.mjs): animated WebP files wrap each
// frame's image chunks in a looping container, and ZIP archives list every file with its UTF-8 name, size
// and checksum.
import assert from "node:assert/strict"
import test from "node:test"
import { crc32 } from "node:zlib"
import { assembleWebp, imageChunks } from "../web/formats/webp.mjs"
import { encodeZip } from "../web/formats/zip.mjs"

const ascii = text => [...text].map(char => char.charCodeAt(0))

// A still WebP as browsers write it: VP8X, an ICCP profile, then the VP8L image (odd-sized, so padded).
function still(fill) {
  const parts = []
  const add = (type, size) => {
    const out = new Uint8Array(8 + size + (size & 1))
    out.set(ascii(type))
    new DataView(out.buffer).setUint32(4, size, true)
    out.fill(fill, 8, 8 + size)
    parts.push(out)
  }
  add("VP8X", 10)
  add("ICCP", 6)
  add("VP8L", 7)
  const body = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(12 + body)
  out.set(ascii("RIFF"))
  new DataView(out.buffer).setUint32(4, 4 + body, true)
  out.set(ascii("WEBP"), 8)
  let at = 12
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

function riffChunks(bytes, from, to) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = []
  for (let at = from; at < to;) {
    const size = view.getUint32(at + 4, true)
    out.push({ type: String.fromCharCode(...bytes.subarray(at, at + 4)), at, size })
    at += 8 + size + (size & 1)
  }
  return out
}

test("a still WebP gives up only its image chunks", () => {
  const chunks = imageChunks(still(5))
  assert.equal(chunks.length, 1)
  assert.equal(String.fromCharCode(...chunks[0].subarray(0, 4)), "VP8L")
})

test("an animated WebP holds a looping frame per still, at the frames' size and delays", () => {
  const frames = [{ width: 300, height: 200, delay: 120 }, { width: 300, height: 200, delay: 80 }]
  const bytes = assembleWebp([still(1), still(2)], frames)
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "RIFF")
  assert.equal(new DataView(bytes.buffer).getUint32(4, true), bytes.length - 8)
  const top = riffChunks(bytes, 12, bytes.length)
  assert.deepEqual(top.map(entry => entry.type), ["VP8X", "ANIM", "ANMF", "ANMF"])
  assert.equal(bytes[top[0].at + 8] & 0x12, 0x12, "alpha and animation flags")
  const width = bytes[top[0].at + 12] | (bytes[top[0].at + 13] << 8) | (bytes[top[0].at + 14] << 16)
  assert.equal(width + 1, 300)
  assert.equal(bytes[top[1].at + 12] | (bytes[top[1].at + 13] << 8), 0, "loops forever")
  const frame = top[3]
  const delay = bytes[frame.at + 20] | (bytes[frame.at + 21] << 8) | (bytes[frame.at + 22] << 16)
  assert.equal(delay, 80)
  const inner = riffChunks(bytes, frame.at + 24, frame.at + 8 + frame.size)
  assert.deepEqual(inner.map(entry => entry.type), ["VP8L"])
  assert.equal(bytes[inner[0].at + 8], 2)
})

test("a ZIP lists each file stored with its UTF-8 name, size and checksum", () => {
  const files = [
    { name: "data/sprite/인간족/a.spr", bytes: new Uint8Array([1, 2, 3, 4, 5]) },
    { name: "b.act", bytes: new Uint8Array(300).fill(7) },
  ]
  const zip = encodeZip(files)
  const view = new DataView(zip.buffer)
  const end = zip.length - 22
  assert.equal(view.getUint32(end, true), 0x06054b50)
  assert.equal(view.getUint16(end + 10, true), 2)
  let at = view.getUint32(end + 16, true)
  for (const file of files) {
    assert.equal(view.getUint32(at, true), 0x02014b50)
    assert.equal(view.getUint16(at + 8, true) & 0x0800, 0x0800)
    assert.equal(view.getUint32(at + 16, true), crc32(file.bytes))
    const nameLength = view.getUint16(at + 28, true)
    assert.equal(new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength)), file.name)
    const local = view.getUint32(at + 42, true)
    assert.equal(view.getUint32(local, true), 0x04034b50)
    const dataAt = local + 30 + view.getUint16(local + 26, true)
    assert.deepEqual([...zip.subarray(dataAt, dataAt + file.bytes.length)], [...file.bytes])
    at += 46 + nameLength
  }
})
