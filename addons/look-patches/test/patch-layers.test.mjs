// The look patches' headgear layer backfill (addons/look-patches/server/layers.mjs): another client's layer entries, recorded by
// accessory name, fill only the gaps in the install's own table. Synthetic data, plus a check against real installs
// when BIFROST_GAME_ASSETS (the host's install) and BIFROST_PATCH_ASSETS (another client) point at them.
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { openAssets } from "../../../server/assets.mjs"
import { withPatches } from "../server/assets.mjs"
import { backfillLayers, readAccessoryNames, readNamedLayers } from "../server/layers.mjs"

test("patch entries fill only the looks the install's table leaves out, first patch first, by name or by the patch's own look", () => {
  const table = { defaults: { headMid: 100, headTop: 200, headBottom: 300, robe: 400 }, items: { 2396: { d: 300 } } }
  const installNames = { 2299: "ACCESSORY_C_2022Cosutama_Imp_JP", 2396: "ACCESSORY_C_Consecrate_F_Aureola", 17: "ACCESSORY_Ribbon" }
  const kro = { accessories: { 31005: "_c_new_hat" }, layers: { entries: {
    ACCESSORY_C_2022Cosutama_Imp_JP: { d: 301 },
    ACCESSORY_C_Consecrate_F_Aureola: { d: 50 },
    ACCESSORY_C_New_Hat: { d: -5, dir: { 4: 250 }, sprite: "c_new_hat" },
    ACCESSORY_Unknown_Elsewhere: { d: 999 },
  } } }
  const jro = { accessories: {}, layers: { entries: { ACCESSORY_C_2022Cosutama_Imp_JP: { d: 120 }, ACCESSORY_Ribbon: { dir: { 2: 210 } } } } }
  assert.equal(backfillLayers(table, [kro, jro], installNames), 3)
  assert.deepEqual(table.items, {
    2299: { d: 301 }, // kRO's, listed first; jRO's 120 does not replace it
    2396: { d: 300 }, // the install's own entry wins
    31005: { d: -5, dir: { 4: 250 } }, // the patch's own look, by its sprite
    17: { dir: { 2: 210 } },
  })
  assert.deepEqual(table.defaults, { headMid: 100, headTop: 200, headBottom: 300, robe: 400 })
  assert.equal(backfillLayers(undefined, [kro], installNames), 0, "an install without a table is left alone")
})

test("an entry reaches both the install's look of that name and the patch's own copy of it", () => {
  // iRO names ACCESSORY_C_Long_Wave_SV (look 2030) but has no entry for it, while the kRO patch carries its own copy of
  // the sprite as look 31093, which the patch's costume (Costume Long Wave(Silver)) draws. Both get kRO's 143.
  const table = { defaults: { headMid: 100, headTop: 200, headBottom: 300, robe: 400 }, items: { 2029: { d: 143 } } }
  const installNames = { 2029: "ACCESSORY_C_Long_Wave_BD", 2030: "ACCESSORY_C_Long_Wave_SV" }
  const kro = { accessories: { 31093: "_c_long_wave_sv" }, layers: { entries: {
    ACCESSORY_C_Long_Wave_BD: { d: 143, sprite: "c_long_wave_bd" },
    ACCESSORY_C_Long_Wave_SV: { d: 143, sprite: "c_long_wave_sv" },
  } } }
  assert.equal(backfillLayers(table, [kro], installNames), 2)
  assert.deepEqual(table.items, { 2029: { d: 143 }, 2030: { d: 143 }, 31093: { d: 143 } })
  table.items[2030].d = 1
  assert.equal(table.items[31093].d, 143, "each look gets its own copy of the entry")
})

test("the host reads each patch's recorded layer entries with its chosen looks", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "bifrost-layers-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const host = path.join(directory, "iro")
  await mkdir(path.join(host, "data"), { recursive: true })
  await writeFile(path.join(host, "data", "x.txt"), "x")
  const folder = path.join(directory, "patch")
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, "looks.json"), JSON.stringify({ accessories: { 31005: "_c_new_hat" }, looks: [{ kind: "headgear", sprite: "c_new_hat", view: 31005, id: 101000 }] }))
  await writeFile(path.join(folder, "layer-priority.json"), JSON.stringify({ entries: { ACCESSORY_C_New_Hat: { d: 7, sprite: "c_new_hat" } } }))
  const assets = await withPatches(await openAssets(host), [folder])
  t.after(() => assets.close())
  assert.deepEqual(assets.patchLooks.layers, [{ accessories: { 31005: "_c_new_hat" }, layers: { entries: { ACCESSORY_C_New_Hat: { d: 7, sprite: "c_new_hat" } } } }])
})

const hostDir = process.env.BIFROST_GAME_ASSETS
const patchDir = process.env.BIFROST_PATCH_ASSETS
test("a real client's entries fill a real install's gaps without touching its own", { skip: !(hostDir && patchDir) && "BIFROST_GAME_ASSETS and BIFROST_PATCH_ASSETS are not both set" }, async () => {
  const [host, other] = await Promise.all([openAssets(hostDir), openAssets(patchDir)])
  try {
    const { readLayerPriority } = await import("../../../server/locale/layer-priority.mjs")
    const readHost = name => host.read(name).catch(() => undefined)
    const table = await readLayerPriority({ read: readHost })
    const own = structuredClone(table.items)
    const layers = await readNamedLayers({ read: name => other.read(name).catch(() => undefined) })
    const added = backfillLayers(table, [{ accessories: {}, layers }], await readAccessoryNames({ read: readHost }))
    assert.ok(added > 0, "the other client fills some gaps")
    for (const [view, entry] of Object.entries(own)) assert.deepEqual(table.items[view], entry, `look ${view} keeps the install's own entry`)
  } finally {
    await Promise.all([host.close(), other.close()])
  }
})
