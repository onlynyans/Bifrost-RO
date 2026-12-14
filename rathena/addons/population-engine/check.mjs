// Bifrost fork: checks the Population Engine's data against Pre-Renewal's own databases, as Bifrost installs it
// (install.sh: the mod's files, its prerenewal_4000 preset for engine, spawn and pvp, then this folder's pre-re/
// files as db/import overrides). The map server reports only item names it cannot find; this also reports items a
// job cannot wear, items in the wrong slot, gear above the shells' levels, and skill rules for skills that are not in
// the job's Pre-Renewal skill tree. Run it on an rAthena tree at RATHENA_REF with population-engine.patch applied:
//
//   node rathena/addons/population-engine/check.mjs <rathena-tree> [--json <file>]
//
// It exits 1 when it finds an error (something the server would skip or a shell could not use), 0 when it finds only
// warnings. Nothing here runs in the game; it reads YAML.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { parse } from "yaml"

const here = import.meta.dirname

// Pre-Renewal's jobs as the mod numbers them (src/map/population_engine/population_config.cpp kJobNameMap), with the
// names rAthena's item_db uses in Jobs and Classes (doc/item_db.txt) and in db/pre-re/skill_tree.yml.
const jobs = new Map(Object.entries({
  0: ["Novice", "Novice", "Normal", "Novice"], 1: ["Swordsman", "Swordman", "Normal", "Swordman"],
  2: ["Mage", "Mage", "Normal", "Mage"], 3: ["Archer", "Archer", "Normal", "Archer"],
  4: ["Acolyte", "Acolyte", "Normal", "Acolyte"], 5: ["Merchant", "Merchant", "Normal", "Merchant"],
  6: ["Thief", "Thief", "Normal", "Thief"], 7: ["Knight", "Knight", "Normal", "Knight"],
  8: ["Priest", "Priest", "Normal", "Priest"], 9: ["Wizard", "Wizard", "Normal", "Wizard"],
  10: ["Blacksmith", "Blacksmith", "Normal", "Blacksmith"], 11: ["Hunter", "Hunter", "Normal", "Hunter"],
  12: ["Assassin", "Assassin", "Normal", "Assassin"], 14: ["Crusader", "Crusader", "Normal", "Crusader"],
  15: ["Monk", "Monk", "Normal", "Monk"], 16: ["Sage", "Sage", "Normal", "Sage"],
  17: ["Rogue", "Rogue", "Normal", "Rogue"], 18: ["Alchemist", "Alchemist", "Normal", "Alchemist"],
  19: ["Bard", "BardDancer", "Normal", "Bard"], 20: ["Dancer", "BardDancer", "Normal", "Dancer"],
  23: ["SuperNovice", "SuperNovice", "Normal", "Supernovice"], 24: ["Gunslinger", "Gunslinger", "Normal", "Gunslinger"],
  25: ["Ninja", "Ninja", "Normal", "Ninja"],
  4001: ["HighNovice", "Novice", "Upper", "Novice_High"], 4002: ["HighSwordsman", "Swordman", "Upper", "Swordman_High"],
  4003: ["HighMage", "Mage", "Upper", "Mage_High"], 4004: ["HighArcher", "Archer", "Upper", "Archer_High"],
  4005: ["HighAcolyte", "Acolyte", "Upper", "Acolyte_High"], 4006: ["HighMerchant", "Merchant", "Upper", "Merchant_High"],
  4007: ["HighThief", "Thief", "Upper", "Thief_High"], 4008: ["LordKnight", "Knight", "Upper", "Lord_Knight"],
  4009: ["HighPriest", "Priest", "Upper", "High_Priest"], 4010: ["HighWizard", "Wizard", "Upper", "High_Wizard"],
  4011: ["Whitesmith", "Blacksmith", "Upper", "Whitesmith"], 4012: ["Sniper", "Hunter", "Upper", "Sniper"],
  4013: ["AssassinCross", "Assassin", "Upper", "Assassin_Cross"], 4015: ["Paladin", "Crusader", "Upper", "Paladin"],
  4016: ["Champion", "Monk", "Upper", "Champion"], 4017: ["Professor", "Sage", "Upper", "Professor"],
  4018: ["Stalker", "Rogue", "Upper", "Stalker"], 4019: ["Creator", "Alchemist", "Upper", "Creator"],
  4020: ["Clown", "BardDancer", "Upper", "Clown"], 4021: ["Gypsy", "BardDancer", "Upper", "Gypsy"],
  4046: ["Taekwon", "Taekwon", "Normal", "Taekwon"], 4047: ["StarGladiator", "StarGladiator", "Normal", "Star_Gladiator"],
  4048: ["StarGladiatorUnion", "StarGladiator", "Normal", "Star_Gladiator2"], 4049: ["SoulLinker", "SoulLinker", "Normal", "Soul_Linker"],
}).map(([id, [name, itemJob, tier, tree]]) => [Number(id), { id: Number(id), name, itemJob, tier, tree }]))
const jobByName = new Map([...jobs.values()].map(job => [job.name.toLowerCase(), job]))

// Gear set slots (population_config.cpp parseEquipSlotPool) and the item Locations each accepts.
const slots = {
  Weapon: ["Right_Hand", "Both_Hand"], Shield: ["Left_Hand"], HeadTop: ["Head_Top", "Costume_Head_Top"],
  HeadMid: ["Head_Mid", "Costume_Head_Mid"], HeadBottom: ["Head_Low", "Costume_Head_Low"], Armor: ["Armor"],
  Garment: ["Garment", "Costume_Garment"], Shoes: ["Shoes"], AccL: ["Left_Accessory", "Both_Accessory"],
  AccR: ["Right_Accessory", "Both_Accessory"],
}

const readYaml = file => parse(readFileSync(file, "utf8"), { uniqueKeys: false })?.Body ?? []
const range = value => (Array.isArray(value) ? [Number(value[0]), Number(value[1] ?? value[0])] : value === undefined ? undefined : [Number(value), Number(value)])

/** The files as install.sh leaves them for Pre-Renewal: [base, ...overrides] per database; `overrides` is this folder's pre-re/ unless a test gives its own. */
function layers(tree, overrides) {
  const preset = path.join(tree, "db", "population_presets", "prerenewal_4000")
  const file = name => {
    const replaced = ["population_engine.yml", "population_spawn.yml", "population_pvp.yml"].includes(name) ? path.join(preset, name) : path.join(tree, "db", name)
    const override = path.join(overrides, name)
    return [replaced, ...(existsSync(override) ? [override] : [])]
  }
  return Object.fromEntries(["engine", "pvp", "vendor_pop", "gear_sets", "skill_db", "vendors", "spawn"].map(key => [key, file(`population_${key}.yml`)]))
}

export function check(tree, { overrides = path.join(here, "pre-re") } = {}) {
  const problems = []
  const say = (level, where, text) => problems.push({ level, where, text })

  // Pre-Renewal's items, skills and skill trees.
  const items = new Map()
  for (const name of ["item_db_equip.yml", "item_db_usable.yml", "item_db_etc.yml"]) {
    for (const item of readYaml(path.join(tree, "db", "pre-re", name))) items.set(item.AegisName, item)
  }
  const itemById = new Map([...items.values()].map(item => [item.Id, item]))
  const skills = new Map(readYaml(path.join(tree, "db", "pre-re", "skill_db.yml")).map(skill => [skill.Name, skill]))
  const treeByJob = new Map(readYaml(path.join(tree, "db", "pre-re", "skill_tree.yml")).map(entry => [entry.Job, entry]))
  const treeSkills = (name, seen = new Set()) => {
    const entry = treeByJob.get(name)
    if (!entry || seen.has(name)) return new Map()
    seen.add(name)
    const out = new Map()
    for (const parent of Object.keys(entry.Inherit ?? {})) for (const [skill, max] of treeSkills(parent, seen)) out.set(skill, max)
    for (const skill of entry.Tree ?? []) out.set(skill.Name, skill.MaxLevel)
    return out
  }
  const mapIndex = new Set(readFileSync(path.join(tree, "db", "map_index.txt"), "utf8").split(/\r?\n/).map(line => line.split(/\s/)[0]).filter(line => line && !line.startsWith("//")))

  const findItem = value => (/^\d+$/.test(String(value)) ? itemById.get(Number(value)) : items.get(String(value)))
  const canWear = (item, job) => {
    const jobsField = item.Jobs ?? { All: true }
    const allowedJob = jobsField[job.itemJob] ?? jobsField.All ?? false
    const classes = item.Classes ?? { All: true }
    const allowedClass = classes[job.tier] ?? (job.tier === "Upper" ? classes.All_Upper : undefined) ?? classes.All ?? false
    return Boolean(allowedJob && allowedClass)
  }

  // Gear sets: the mod's, replaced whole by name by an override's entry (population_config.cpp: m_gear_sets[name]).
  const files = layers(tree, overrides)
  const gearSets = new Map()
  for (const file of files.gear_sets) for (const entry of readYaml(file)) if (entry.GearSetName) gearSets.set(entry.GearSetName, { entry, file })

  // Who wears each set, at which levels: Profile Jobs maps and Job entries with GearSet, in engine, pvp and vendor_pop.
  // An override's Profile or Job entry replaces the base's of the same name (population_store_shell_profile erases
  // the jobs a profile defined before), so only the last definition of each counts.
  const wearers = new Map()
  const inline = []
  for (const key of ["engine", "pvp", "vendor_pop"]) {
    const latest = new Map()
    for (const file of files[key]) {
      for (const entry of readYaml(file)) {
        const name = entry.Profile !== undefined && entry.Job === undefined ? `profile:${entry.Profile}` : entry.Job !== undefined ? `job:${entry.Job}:${entry.Profile ?? ""}` : undefined
        if (name) latest.set(name, { entry, file })
      }
    }
    const kept = new Map()
    for (const { entry, file } of latest.values()) {
      if (!kept.has(file)) kept.set(file, [])
      kept.get(file).push(entry)
    }
    for (const [file, entries] of kept) {
      for (const entry of entries) {
        const levels = range(entry.BaseLevel)
        const add = (jobName, set) => {
          const job = jobByName.get(String(jobName).replace(/\s+/g, "").toLowerCase())
          if (!job) return jobName && say("warning", path.basename(file), `job "${jobName}" is not a Pre-Renewal job; the mod skips it`)
          if (!set || typeof set !== "string") return
          if (!wearers.has(set)) wearers.set(set, [])
          wearers.get(set).push({ job, levels, file: path.basename(file), profile: entry.Profile ?? entry.Job })
        }
        if (entry.Jobs && typeof entry.Jobs === "object") for (const [jobName, set] of Object.entries(entry.Jobs)) add(jobName, set)
        if (entry.Job !== undefined) {
          const jobName = /^\d+$/.test(String(entry.Job)) ? jobs.get(Number(entry.Job))?.name : entry.Job
          add(jobName ?? entry.Job, entry.GearSet)
          if (Object.keys(slots).some(slot => entry[slot] !== undefined)) inline.push({ entry, job: jobByName.get(String(jobName ?? "").replace(/\s+/g, "").toLowerCase()), levels, file: path.basename(file) })
        }
      }
    }
  }

  const checkPools = (where, entry, wearing) => {
    for (const [slot, locations] of Object.entries(slots)) {
      const value = entry[slot]
      if (value === undefined || value === 0 || value === "0") continue
      for (const name of Array.isArray(value) ? value : [value]) {
        const item = findItem(name)
        if (!item) { say("error", where, `${slot} ${name}: no such item in Pre-Renewal's item_db`); continue }
        if (!Object.keys(item.Locations ?? {}).some(location => locations.includes(location))) say("error", where, `${slot} ${name}: worn in ${Object.keys(item.Locations ?? {}).join("/") || "no slot"}, not ${slot}`)
        for (const { job, levels } of wearing) {
          if (!job) continue
          if (!canWear(item, job)) say("error", where, `${slot} ${name}: a ${job.name} cannot wear it`)
          if (levels && item.EquipLevelMin > levels[1]) say("error", where, `${slot} ${name}: needs level ${item.EquipLevelMin}, but ${job.name} shells are ${levels[0]}-${levels[1]}`)
          else if (levels && item.EquipLevelMin > levels[0]) say("warning", where, `${slot} ${name}: needs level ${item.EquipLevelMin}; ${job.name} shells start at ${levels[0]}`)
        }
      }
    }
  }
  for (const [name, { entry, file }] of gearSets) {
    const wearing = wearers.get(name) ?? []
    if (!wearing.length) say("info", `gear set ${name}`, "no Pre-Renewal profile uses it")
    checkPools(`gear set ${name} (${path.basename(file)})`, entry, wearing)
  }
  for (const set of wearers.keys()) if (!gearSets.has(set)) say("error", `gear set ${set}`, `used by ${wearers.get(set).map(w => w.job.name).join(", ")} but not defined`)
  for (const { entry, job, levels, file } of inline) checkPools(`${file} job ${entry.Job}`, entry, [{ job, levels }])

  // Skill rules: the skill exists in Pre-Renewal and is in the job's tree at that level.
  // An override's JobId replaces that job's whole list (population_config.cpp: jobs_[job_id] = skills).
  const ruleLists = new Map()
  for (const file of files.skill_db) for (const entry of readYaml(file)) ruleLists.set(Number(entry.JobId), { entry, file })
  for (const { entry, file } of ruleLists.values()) {
    {
      const job = jobs.get(Number(entry.JobId))
      if (!job) { say("info", path.basename(file), `JobId ${entry.JobId} is not a Pre-Renewal job; its ${entry.Skills?.length ?? 0} rules never run`); continue }
      const tree = treeSkills(job.tree)
      for (const rule of entry.Skills ?? []) {
        const where = `skills ${job.name}`
        if (!skills.has(rule.SkillId)) { say("error", where, `${rule.SkillId}: no such skill in Pre-Renewal's skill_db`); continue }
        if (!tree.has(rule.SkillId)) say("warning", where, `${rule.SkillId}: not in the ${job.name} skill tree (a shell gets it only as a granted skill)`)
        else if (rule.Level > tree.get(rule.SkillId)) say("warning", where, `${rule.SkillId} level ${rule.Level}: the tree's most is ${tree.get(rule.SkillId)}`)
        if (rule.Condition === "after_skill" && !skills.has(rule.CondValue)) say("error", where, `after_skill ${rule.CondValue}: no such skill`)
      }
    }
  }

  // Vendors' stock and maps, and the spawn maps.
  // An override's VendorKey replaces the base's whole (PopulationVendorDatabase::parseBodyNode builds a fresh entry).
  const vendors = new Map()
  for (const file of files.vendors) for (const entry of readYaml(file)) vendors.set(entry.VendorKey, entry)
  for (const entry of vendors.values()) {
    {
      const placed = entry.VendorPlacement?.Map
      if (placed && !mapIndex.has(placed)) say("error", `vendors ${entry.VendorKey}`, `placed on ${placed}, which is not in map_index`)
      if (placed === "prt_mk") say("error", `vendors ${entry.VendorKey}`, "placed on prt_mk, the later Market place map no warp reaches")
      for (const stock of entry.Stock ?? entry.Items ?? []) {
        const name = stock.Item ?? stock.Name ?? stock
        if (typeof name !== "object" && !findItem(name)) say("error", `vendors ${entry.VendorKey}`, `stock ${name}: no such item`)
      }
      for (const map of [...(entry.SourceMaps ?? []), ...(entry.Maps ?? [])]) if (typeof map === "string" && !mapIndex.has(map)) say("error", `vendors ${entry.VendorKey}`, `map ${map}: not in map_index`)
    }
  }
  for (const file of files.spawn) {
    for (const entry of readYaml(file)) {
      for (const key of ["Towns", "Fields", "Dungeons"]) for (const map of entry[key] ?? []) if (!mapIndex.has(map)) say("error", `spawn ${entry.Profile}`, `${key} ${map}: not in map_index`)
      // Bifrost's TownShells (bifrost-population.patch): its keys are towns.
      for (const [map, count] of Object.entries(entry.TownShells ?? {})) {
        if (!mapIndex.has(map)) say("error", `spawn ${entry.Profile}`, `TownShells ${map}: not in map_index`)
        if (!Number.isInteger(count) || count < 0) say("error", `spawn ${entry.Profile}`, `TownShells ${map}: ${count} is not a whole number of shells`)
      }
    }
  }
  return problems
}

if (import.meta.filename === path.resolve(process.argv[1] ?? "")) {
  const [tree] = process.argv.slice(2)
  if (!tree || !existsSync(path.join(tree, "db", "population_gear_sets.yml"))) {
    console.error("Usage: node check.mjs <rathena-tree with population-engine.patch applied> [--json <file>]")
    process.exit(2)
  }
  const problems = check(tree)
  const jsonAt = process.argv.indexOf("--json")
  if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1], `${JSON.stringify(problems, null, 2)}\n`)
  for (const level of ["error", "warning", "info"]) {
    const list = problems.filter(problem => problem.level === level)
    if (!list.length) continue
    console.log(`\n${level.toUpperCase()}S (${list.length})`)
    for (const problem of list) console.log(`  ${problem.where}: ${problem.text}`)
  }
  process.exitCode = problems.some(problem => problem.level === "error") ? 1 : 0
}
