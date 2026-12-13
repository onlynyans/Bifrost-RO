// The standalone item previewer's own parts: the browser GRF reader (standalone/grf.mjs) on synthetic 0x200 and
// 0x300 archives, the Buffer stand-in the host's Lua reader runs on (standalone/bytes.mjs), the resource name table
// (standalone/tables.mjs), the shipped tables (standalone/build-tables.mjs) and the site's file list
// (standalone/build-site.mjs). No game files: every archive here is made of synthetic bytes.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import path from "node:path"
import test from "node:test"
import { deflateSync } from "node:zlib"
import { desBlock } from "../../../server/grf-des.mjs"
import { moduleTree } from "../standalone/build-site.mjs"
import { previewItems } from "../standalone/build-tables.mjs"
import { Bytes, BufferShim } from "../standalone/bytes.mjs"
import { openGrf } from "../standalone/grf.mjs"
import { readResourceNames } from "../standalone/tables.mjs"

const backslash = String.fromCharCode(92)
// "data\<Korean folder>\a.txt", the folder name as CP949 bytes, as the game's archives store names.
const koreanName = Buffer.concat([Buffer.from(`data${backslash}`), Buffer.from([0xbe, 0xc6, 0xc0, 0xcc, 0xc5, 0xdb]), Buffer.from(`${backslash}a.txt`)])

// A GRF in the 0x200 layout, or 0x300 with 64-bit offsets: { name (bytes), stored, packed?, size, type? } each.
function grfBytes(entries, { version = 0x200 } = {}) {
  const wide = version === 0x300
  let offset = 0
  const rows = entries.map(({ name, stored, packed = stored.length, size, type = 1 }) => {
    const row = Buffer.alloc(wide ? 21 : 17)
    row.writeUInt32LE(packed, 0)
    row.writeUInt32LE(stored.length, 4)
    row.writeUInt32LE(size, 8)
    row[12] = type
    if (wide) row.writeBigUInt64LE(BigInt(offset), 13)
    else row.writeUInt32LE(offset, 13)
    offset += stored.length
    return Buffer.concat([name, Buffer.of(0), row])
  })
  const table = Buffer.concat(rows)
  const compressed = deflateSync(table)
  const tableHeader = Buffer.alloc(wide ? 12 : 8)
  tableHeader.writeUInt32LE(compressed.length, wide ? 4 : 0)
  tableHeader.writeUInt32LE(table.length, wide ? 8 : 4)
  const header = Buffer.alloc(46)
  header.write("Master of Magic", 0, "latin1")
  if (wide) {
    header.writeBigUInt64LE(BigInt(offset), 30)
    header.writeUInt32LE(entries.length, 38)
  } else {
    header.writeUInt32LE(offset, 30)
    header.writeUInt32LE(entries.length + 7, 38)
  }
  header.writeUInt32LE(version, 42)
  return new Blob([header, ...entries.map(entry => entry.stored), tableHeader, compressed])
}

const zipped = (name, content) => ({ name: Buffer.from(name), stored: deflateSync(content), size: content.length })

for (const version of [0x200, 0x300]) {
  test(`reads a 0x${version.toString(16)} archive's entries from a browser file`, async () => {
    const text = Buffer.from("501#Red_Potion#\n")
    const picture = Buffer.from("not deflated, stored as it is")
    const secret = Buffer.from("x".repeat(100))
    const packedSecret = deflateSync(secret)
    // An entry with its header encrypted (type 0x04): the first blocks of the padded packed bytes, by DES.
    const encrypted = Buffer.concat([packedSecret, Buffer.alloc((8 - (packedSecret.length % 8)) % 8)])
    for (let i = 0; i < Math.min(20, encrypted.length >> 3); i++) desBlock(encrypted, i * 8)
    const grf = await openGrf(grfBytes([
      zipped(`data${backslash}idnum2itemresnametable.txt`, text),
      { name: Buffer.from("data/texture/a.png"), stored: picture, size: picture.length },
      { name: koreanName, stored: deflateSync(text), size: text.length },
      { name: Buffer.from("data/secret.txt"), stored: encrypted, packed: packedSecret.length, size: secret.length, type: 0x01 | 0x04 },
    ], { version }))
    assert.equal(grf.count, 4)
    assert.deepEqual(Buffer.from(await grf.read("DATA/IDNUM2ITEMRESNAMETABLE.TXT")), text)
    assert.deepEqual(Buffer.from(await grf.read("data/texture/a.png")), picture)
    assert.deepEqual(Buffer.from(await grf.read(`data/${String.fromCodePoint(0xc544, 0xc774, 0xd15c)}/a.txt`)), text)
    assert.deepEqual(Buffer.from(await grf.read("data/secret.txt")), secret)
    assert.equal(await grf.read("data/missing.txt"), undefined)
    assert.equal(grf.has("data/texture/A.PNG"), true)
  })
}

test("refuses a file that is not a GRF archive", async () => {
  await assert.rejects(openGrf(new Blob([Buffer.alloc(64)])), /not a GRF archive/)
})

test("the Buffer stand-in reads numbers and keeps every byte in latin1 text", () => {
  const bytes = BufferShim.from([0x78, 0x56, 0x34, 0x12, 0x9f, 0xff, 0, 0, 0, 0, 0, 0, 0xf0, 0x3f])
  assert.ok(bytes instanceof Bytes)
  assert.equal(bytes.readUInt32LE(0), 0x12345678)
  assert.equal(bytes.readInt32LE(0), 0x12345678)
  assert.equal(bytes.subarray(6).readDoubleLE(0), 1)
  assert.equal(bytes.toString("latin1", 4, 6), "\x9f\xff")
  assert.deepEqual([...BufferShim.from("\x9f\xff", "latin1")], [0x9f, 0xff])
  assert.equal(BufferShim.from("Lua", "utf8").toString("utf8"), "Lua")
  assert.ok(bytes.subarray(1) instanceof Bytes)
})

test("reads each item's resource name from the game's id table", () => {
  const table = Buffer.concat([Buffer.from("501#Red_Potion#\r\n// note\r\n502#"), Buffer.from([0xbe, 0xc6]), Buffer.from("#\r\n501#Second#\r\n")])
  const names = readResourceNames(table)
  assert.equal(names.get(501), "Red_Potion")
  assert.equal(names.get(502), String.fromCodePoint(0xc544))
  assert.equal(names.size, 2)
})

test("the shipped item table keeps what the previewer draws, named as the host names it", () => {
  const items = previewItems([
    { Id: 2220, AegisName: "Hat", Name: "Hat", Type: "Armor", Locations: { Head_Top: true }, View: 16 },
    { Id: 2101, AegisName: "Guard", Name: "Guard", Type: "Armor", Locations: { Left_Hand: true }, View: 1 },
    { Id: 1101, AegisName: "Sword", Name: "Sword", Type: "Weapon", SubType: "1hSword", Locations: { Right_Hand: true } },
    { Id: 2301, AegisName: "Cotton_Shirt", Name: "Cotton Shirt", Type: "Armor", Locations: { Armor: true } },
    { Id: 501, AegisName: "Red_Potion", Name: "Red Potion", Type: "Healing" },
  ])
  assert.deepEqual(Object.keys(items).map(Number).sort((a, b) => a - b), [1101, 2101, 2220])
  assert.deepEqual(items[2220], { id: 2220, name: "Hat", category: "armor", locations: ["Upper Headgear"], view: 16 })
  assert.deepEqual(items[2101].locations, ["Shield"])
  assert.equal(items[1101].category, "weapon")
  assert.ok(items[1101].view, "a weapon without its own View is drawn as the plain weapon of its kind")
})

test("the site copies only browser modules that exist, all inside the site", async () => {
  const repo = path.resolve(import.meta.dirname, "../../..")
  const tree = await moduleTree()
  assert.ok(tree.includes("addons/item-previewer/preview.mjs"), "the standalone page starts the shared previewer")
  assert.ok(tree.includes("server/locale/equipment.mjs"))
  for (const sitePath of tree) {
    const file = /^(?:addons|server)\//.test(sitePath) ? path.join(repo, sitePath) : path.join(repo, "client", sitePath)
    const code = await readFile(file, "utf8")
    assert.doesNotMatch(code, /from\s+["']node:|import\s*\(\s*["']node:/, `${sitePath} needs Node`)
  }
})
