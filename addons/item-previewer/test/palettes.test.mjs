// The previewer's counted lists: dye palettes counted from the files an install has (palettes.mjs), and hairstyles
// read from a GRF's head sprites (standalone/tables.mjs). Synthetic file names and bytes only.
import assert from "node:assert/strict"
import test from "node:test"
import { paletteCounter } from "../web/palettes.mjs"
import { readHairStyles } from "../standalone/tables.mjs"

test("counts palettes up to the first missing one, and asks once per list", async () => {
  const asked = []
  const files = new Set(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p12"])
  const assets = { bytes: async path => { asked.push(path); return files.has(path) ? new Uint8Array(1024) : undefined } }
  const count = paletteCounter(assets)
  assert.equal(await count("hair", number => `p${number}`), 10, "colour 11 is missing, so 12 is not offered")
  const before = asked.length
  assert.equal(await count("hair", number => `p${number}`), 10)
  assert.equal(asked.length, before, "a list is counted once")
  assert.equal(await count("none", () => undefined), 0, "no palette path means no colours")
})

test("reads hairstyle numbers by race and sex from head sprite names", () => {
  const human = String.fromCodePoint(0xc778, 0xac04, 0xc871)
  const head = String.fromCodePoint(0xba38, 0xb9ac, 0xd1b5)
  const male = String.fromCodePoint(0xb0a8)
  const female = String.fromCodePoint(0xc5ec)
  const styles = readHairStyles([
    `data/sprite/${human}/${head}/${male}/1_${male}.spr`,
    `data/sprite/${human}/${head}/${male}/43_${male}.spr`,
    `data/sprite/${human}/${head}/${male}/2_${male}.spr`,
    `data/sprite/${human}/${head}/${male}/2_${male}.act`,
    `data/sprite/${human}/${head}/${female}/5_${female}.spr`,
  ])
  assert.deepEqual(styles.human, { male: [1, 2, 43], female: [5] })
  assert.deepEqual(styles.doram, { male: [], female: [] })
})
