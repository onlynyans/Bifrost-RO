// @ts-check
// The Population Engine data checker (rathena/addons/population-engine/check.mjs), on a tiny made-up rAthena tree:
// it finds what the map server would skip or a shell could not use, and it lets an override replace the mod's entry
// of the same name the way the mod does (gear sets, profiles, skill lists, vendors).
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"

const root = path.resolve(import.meta.dirname, "../../..")
const { check } = await import(pathToFileURL(path.join(root, "rathena", "addons", "population-engine", "check.mjs")).href)

const body = (/** @type {string} */ type, /** @type {string} */ entries) => `Header:\n  Type: ${type}\n  Version: 1\nBody:\n${entries}`

/** A tree with two swords, a mage staff, a level-90 ring, two skills and one map. */
function makeTree() {
  const dir = mkdtempSync(path.join(tmpdir(), "bifrost-pe-check-"))
  const write = (/** @type {string} */ rel, /** @type {string} */ text) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), text)
  }
  write("db/pre-re/item_db_equip.yml", body("ITEM_DB", `
  - Id: 1101
    AegisName: Sword
    Jobs: { Swordman: true, Knight: true }
    Locations: { Right_Hand: true }
  - Id: 1601
    AegisName: Rod
    Jobs: { Mage: true }
    Locations: { Right_Hand: true }
  - Id: 2621
    AegisName: Ring_
    Locations: { Both_Accessory: true }
    EquipLevelMin: 90
  - Id: 2101
    AegisName: Guard
    Locations: { Left_Hand: true }
`))
  write("db/pre-re/item_db_usable.yml", body("ITEM_DB", "  - Id: 501\n    AegisName: Red_Potion\n"))
  write("db/pre-re/item_db_etc.yml", body("ITEM_DB", ""))
  write("db/pre-re/skill_db.yml", body("SKILL_DB", "  - Id: 5\n    Name: SM_BASH\n  - Id: 66\n    Name: PR_KYRIE\n"))
  write("db/pre-re/skill_tree.yml", body("SKILL_TREE_DB", `
  - Job: Novice
  - Job: Swordman
    Inherit: { Novice: true }
    Tree:
      - Name: SM_BASH
        MaxLevel: 10
`))
  write("db/map_index.txt", "prontera 1\nprt_mk\n")
  const preset = "db/population_presets/prerenewal_4000/"
  write(`${preset}population_engine.yml`, body("POPULATION_ENGINE_DB", `
  - Profile: first
    Jobs: { Swordsman: swords, Mage: swords }
    BaseLevel: [10, 50]
`))
  write(`${preset}population_pvp.yml`, body("POPULATION_ENGINE_DB", ""))
  write(`${preset}population_spawn.yml`, body("POPULATION_SPAWN_DB", "  - Profile: first\n    Towns: [prontera, nowhere]\n"))
  write("db/population_vendor_pop.yml", body("POPULATION_ENGINE_DB", ""))
  write("db/population_gear_sets.yml", body("POPULATION_ENGINE_DB", `
  - GearSetName: swords
    Weapon: [Sword, Eden_Blade]
    Shield: Guard
    AccL: Ring_
    AccR: Sword
`))
  write("db/population_skill_db.yml", body("POPULATION_SKILL_DB", `
  - JobId: 1
    Skills:
      - { SkillId: SM_BASH, Level: 12, Rate: 10000 }
      - { SkillId: PR_KYRIE, Level: 10, Rate: 10000 }
      - { SkillId: NOPE_SKILL, Level: 1, Rate: 10000 }
`))
  write("db/population_vendors.yml", body("POPULATION_VENDORS_DB", `
  - VendorKey: potions
    Stock:
      - Item: Red_Potion
      - Item: Aloevera
    VendorPlacement: { Map: prt_mk }
`))
  return dir
}

const texts = (/** @type {{ level: string, where: string, text: string }[]} */ problems, /** @type {string} */ level) => problems.filter(problem => problem.level === level).map(problem => `${problem.where}: ${problem.text}`)

test("the checker finds missing items, wrong slots, jobs that cannot wear, levels, skills, maps and vendors", () => {
  const tree = makeTree()
  try {
    const problems = check(tree, { overrides: path.join(tree, "no-overrides") })
    const errors = texts(problems, "error").join("\n")
    assert.match(errors, /Weapon Eden_Blade: no such item/)
    assert.match(errors, /Weapon Sword: a Mage cannot wear it/)
    assert.match(errors, /AccL Ring_: needs level 90, but Swordsman shells are 10-50/)
    assert.match(errors, /AccR Sword: worn in Right_Hand, not AccR/)
    assert.match(errors, /NOPE_SKILL: no such skill/)
    assert.match(errors, /Towns nowhere: not in map_index/)
    assert.match(errors, /stock Aloevera: no such item/)
    assert.match(errors, /placed on prt_mk/)
    const warnings = texts(problems, "warning").join("\n")
    assert.match(warnings, /PR_KYRIE: not in the Swordsman skill tree/)
    assert.match(warnings, /SM_BASH level 12: the tree's most is 10/)
  } finally {
    rmSync(tree, { recursive: true, force: true })
  }
})

test("an override replaces the mod's gear set, profile, skill list and vendor of the same name", () => {
  const tree = makeTree()
  const overrides = path.join(tree, "pre-re")
  mkdirSync(overrides)
  writeFileSync(path.join(overrides, "population_gear_sets.yml"), body("POPULATION_ENGINE_DB", `
  - GearSetName: swords
    Weapon: [Sword]
  - GearSetName: rods
    Weapon: [Rod]
`))
  writeFileSync(path.join(overrides, "population_engine.yml"), body("POPULATION_ENGINE_DB", `
  - Profile: first
    Jobs: { Swordsman: swords, Mage: rods }
    BaseLevel: [10, 50]
`))
  writeFileSync(path.join(overrides, "population_skill_db.yml"), body("POPULATION_SKILL_DB", "  - JobId: 1\n    Skills:\n      - { SkillId: SM_BASH, Level: 10, Rate: 10000 }\n"))
  writeFileSync(path.join(overrides, "population_vendors.yml"), body("POPULATION_VENDORS_DB", "  - VendorKey: potions\n    Stock:\n      - Item: Red_Potion\n    VendorPlacement: { Map: prontera }\n"))
  writeFileSync(path.join(tree, "db/population_presets/prerenewal_4000/population_spawn.yml"), body("POPULATION_SPAWN_DB", "  - Profile: first\n    Towns: [prontera]\n"))
  try {
    const problems = check(tree, { overrides })
    assert.deepEqual(texts(problems, "error"), [])
    assert.deepEqual(texts(problems, "warning"), [])
  } finally {
    rmSync(tree, { recursive: true, force: true })
  }
})
