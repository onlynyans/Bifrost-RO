// @ts-check
// Bifrost's town layout for the Population Engine (rathena/addons/population-engine/towns.mjs, town-layout.json and
// bifrost-population.patch): shares add up exactly, each preset profile keeps its jobs and gets its share of every
// town through TownShells, the generated file matches the layout the host asked for, and the start step counts it.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"
import { parse } from "yaml"

const root = path.resolve(import.meta.dirname, "../../..")
const addon = path.join(root, "rathena", "addons", "population-engine")
const { buildLayout, shareOut, townTotal } = await import(pathToFileURL(path.join(addon, "towns.mjs")).href)

test("shares are whole numbers that add up to the total, the largest remainders rounded up", () => {
  assert.deepEqual(shareOut(10, [1, 1, 1]), [4, 3, 3])
  assert.deepEqual(shareOut(7, [0.5, 0.25, 0.25]), [3, 2, 2])
  assert.deepEqual(shareOut(5, [0, 0]), [0, 0])
  for (const total of [11, 30, 300]) assert.equal(shareOut(total, [160, 30, 20, 40, 60, 180]).reduce((a, b) => a + b, 0), total)
})

test("each preset profile gets its share of every town as TownShells; a town's own profile and the general mix add up", () => {
  const spawn = [
    { Profile: "kids", Towns: ["new_1-1"], TownsPopulation: 200 },
    { Profile: "first", Towns: ["prontera", "amatsu"], TownsPopulation: 75, FieldsPopulation: 10 },
    { Profile: "ninja", Towns: ["prontera", "amatsu"], TownsPopulation: 25 },
    { Profile: "fieldonly", Fields: ["prt_fild01"], FieldsPopulation: 9 },
  ]
  const layout = {
    towns: [
      { map: "prontera", shells: 20, mix: [{ profile: "general", share: 1 }] },
      { map: "amatsu", shells: 40, mix: [{ profile: "ninja", share: 0.5 }, { profile: "general", share: 0.5 }] },
    ],
    noviceGrounds: { profile: "kids", shells: 9 },
  }
  const entries = buildLayout(layout, spawn)
  assert.deepEqual(entries, [
    { Profile: "kids", TownsPopulation: 9 },
    // Prontera 20 as 75:25; Amatsu half Ninjas plus a quarter of the general half.
    { Profile: "first", TownShells: { prontera: 15, amatsu: 15 } },
    { Profile: "ninja", TownShells: { prontera: 5, amatsu: 25 } },
  ])
  assert.equal(townTotal(entries), 69)
  assert.throws(() => buildLayout({ ...layout, towns: [{ map: "x", shells: 1, mix: [{ profile: "nobody", share: 1 }] }] }, spawn), /no preset spawn profile named nobody/)
})

test("the generated file gives every town exactly what town-layout.json asks, written out in full", () => {
  const layout = JSON.parse(readFileSync(path.join(addon, "town-layout.json"), "utf8"))
  const text = readFileSync(path.join(addon, "pre-re", "population_spawn.yml"), "utf8")
  // rAthena's YAML reader does not follow anchors and aliases, so the generated file must have none.
  assert.doesNotMatch(text, /^\s*[\w-]+:\s*[&*][A-Za-z]\w*\s*$|:\s*\*[A-Za-z]\w*\s*$/m)
  const entries = parse(text).Body
  /** @type {Record<string, number>} */
  const byTown = {}
  for (const entry of entries) for (const [town, count] of Object.entries(entry.TownShells ?? {})) byTown[town] = (byTown[town] ?? 0) + Number(count)
  assert.deepEqual(byTown, Object.fromEntries(layout.towns.map((/** @type {any} */ town) => [town.map, town.shells])), "towns.mjs was run after the last change to town-layout.json")
  const names = entries.map((/** @type {any} */ entry) => entry.Profile)
  assert.equal(new Set(names).size, names.length, "one entry per profile")
  // The mod keeps one profile per class, so the layout adds no profiles of its own.
  assert.doesNotMatch(readFileSync(path.join(addon, "pre-re", "population_engine.yml"), "utf8"), /Profile: bifrost_[a-z_-]+_pve_|town layout/)
  // The default shell count holds the towns, the shops and some fields and dungeons.
  const count = Number(/population_engine_max_count: (\d+)/.exec(readFileSync(path.join(addon, "bifrost.conf"), "utf8"))?.[1])
  assert.ok(count - townTotal(entries) - 18 >= 500, `${count} shells leave ${count - townTotal(entries) - 18} for fields and dungeons`)
})

test("Bifrost's patch adds TownShells to the mod's spawn entries, and install.sh applies it after the mod", () => {
  const patch = readFileSync(path.join(addon, "bifrost-population.patch"), "utf8")
  assert.match(patch, /"TownShells"/)
  assert.match(patch, /^\+\s*std::vector<int32_t> towns_counts;/m)
  assert.match(patch, /&se\.towns_counts\)\) return 0;/)
  const install = readFileSync(path.join(addon, "install.sh"), "utf8").replace(/\r\n/g, "\n")
  assert.ok(install.indexOf("population-engine.patch") < install.indexOf("bifrost-population.patch"), "the mod first, then Bifrost's change to it")
  assert.match(readFileSync(path.join(addon, "start.sh"), "utf8"), /\/\^    TownShells:\//, "start.sh counts TownShells as fixed shells")
})
