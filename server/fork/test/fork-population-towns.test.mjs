// @ts-check
// Bifrost's town layout for the Population Engine (rathena/addons/population-engine/towns.mjs and town-layout.json):
// shares add up exactly, a town's special classes and the general mix merge into one profile per name, the
// preset's own profiles leave the towns, and the files it wrote match the layout the host asked for.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"
import { parse } from "yaml"

const root = path.resolve(import.meta.dirname, "../../..")
const addon = path.join(root, "rathena", "addons", "population-engine")
const { buildLayout, shareOut } = await import(pathToFileURL(path.join(addon, "towns.mjs")).href)

test("shares are whole numbers that add up to the total, the largest remainders rounded up", () => {
  assert.deepEqual(shareOut(10, [1, 1, 1]), [4, 3, 3])
  assert.deepEqual(shareOut(7, [0.5, 0.25, 0.25]), [3, 2, 2])
  assert.deepEqual(shareOut(5, [0, 0]), [0, 0])
  for (const total of [11, 30, 300]) assert.equal(shareOut(total, [160, 30, 20, 40, 60, 180]).reduce((a, b) => a + b, 0), total)
})

test("a town's own profile and the same profile in the general mix become one profile, and job filters narrow it", () => {
  const profiles = new Map([
    ["first", { Profile: "first", Jobs: { Swordsman: "a", Mage: "b" }, BaseLevel: [10, 55] }],
    ["ninja", { Profile: "ninja", Jobs: { Ninja: "c" } }],
    ["tk", { Profile: "tk", Jobs: { Taekwon: "d", StarGladiator: "d", SoulLinker: "e" } }],
    ["kids", { Profile: "kids", Jobs: { Novice: "f" } }],
  ])
  const spawn = [
    { Profile: "kids", Towns: ["new_1-1"], TownsPopulation: 200 },
    { Profile: "first", Towns: ["prontera", "amatsu"], TownsPopulation: 75, FieldsPopulation: 10 },
    { Profile: "ninja", Towns: ["prontera", "amatsu"], TownsPopulation: 25 },
    { Profile: "tk", Towns: ["prontera"], TownsPopulation: 0 },
  ]
  const layout = {
    towns: [
      { map: "amatsu", shells: 40, mix: [{ profile: "ninja", share: 0.5 }, { profile: "general", share: 0.5 }] },
      { map: "gonryun", shells: 10, mix: [{ profile: "tk", jobs: ["Taekwon", "StarGladiator"], share: 1 }] },
    ],
    noviceGrounds: { profile: "kids", shells: 9 },
  }
  const { townProfiles, spawnEntries } = buildLayout(layout, profiles, spawn)
  const amatsu = Object.fromEntries(spawnEntries.filter((/** @type {any} */ entry) => entry.Towns?.[0] === "amatsu").map((/** @type {any} */ entry) => [entry.Profile, entry.TownsPopulation]))
  // Half Ninjas, plus the general mix's quarter of the other half; the rest First jobs.
  assert.deepEqual(amatsu, { bifrost_amatsu_ninja: 25, bifrost_amatsu_first: 15 })
  const tk = townProfiles.find((/** @type {any} */ profile) => profile.Profile === "bifrost_gonryun_tk_taekwon_stargladiator")
  assert.deepEqual(Object.keys(tk.Jobs), ["Taekwon", "StarGladiator"])
  assert.deepEqual(townProfiles.find((/** @type {any} */ profile) => profile.Profile === "bifrost_amatsu_first").BaseLevel, [10, 55], "a copy keeps the preset's settings")
  // The preset's profiles leave the towns; the novice grounds keep their fixed count.
  assert.deepEqual(spawnEntries.filter((/** @type {any} */ entry) => !entry.Towns), [
    { Profile: "kids", TownsPopulation: 9 }, { Profile: "first", TownsPopulation: 0 }, { Profile: "ninja", TownsPopulation: 0 }, { Profile: "tk", TownsPopulation: 0 },
  ])
})

test("the generated files give every town exactly what town-layout.json asks, with one profile per name", () => {
  const layout = JSON.parse(readFileSync(path.join(addon, "town-layout.json"), "utf8"))
  const spawn = parse(readFileSync(path.join(addon, "pre-re", "population_spawn.yml"), "utf8")).Body
  const engine = parse(readFileSync(path.join(addon, "pre-re", "population_engine.yml"), "utf8")).Body
  /** @type {Record<string, number>} */
  const byTown = {}
  for (const entry of spawn) for (const town of entry.Towns ?? []) byTown[town] = (byTown[town] ?? 0) + entry.TownsPopulation
  assert.deepEqual(byTown, Object.fromEntries(layout.towns.map((/** @type {any} */ town) => [town.map, town.shells])), "towns.mjs was run after the last change to town-layout.json")
  // rAthena's YAML reader does not follow anchors and aliases, so the generated files must have none.
  for (const file of ["population_spawn.yml", "population_engine.yml"]) {
    assert.doesNotMatch(readFileSync(path.join(addon, "pre-re", file), "utf8"), /^\s*[\w-]+:\s*[&*][A-Za-z]\w*\s*$|:\s*\*[A-Za-z]\w*\s*$/m, `${file} has a YAML anchor or alias`)
  }
  const names = spawn.map((/** @type {any} */ entry) => entry.Profile)
  assert.equal(new Set(names).size, names.length)
  const profiles = new Set(engine.map((/** @type {any} */ entry) => entry.Profile))
  for (const entry of spawn) if (entry.Towns) assert.ok(profiles.has(entry.Profile), `${entry.Profile} is defined in pre-re/population_engine.yml`)
  // The default shell count holds the towns, the shops and some fields and dungeons.
  const fixed = spawn.reduce((/** @type {number} */ sum, /** @type {any} */ entry) => sum + (entry.TownsPopulation ?? 0), 0)
  const count = Number(/population_engine_max_count: (\d+)/.exec(readFileSync(path.join(addon, "bifrost.conf"), "utf8"))?.[1])
  assert.ok(count - fixed - 18 >= 500, `${count} shells leave ${count - fixed - 18} for fields and dungeons`)
})
