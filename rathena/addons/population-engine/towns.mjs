// Bifrost fork: makes Bifrost's town layout for the Population Engine from town-layout.json (the host's request,
// 2026-12-14). Run it after changing that file, on an rAthena tree at RATHENA_REF with population-engine.patch applied
// (the tree cut.sh fetched, once the patch is applied to it):
//
//   node rathena/addons/population-engine/towns.mjs <rathena-tree>
//
// The mod spawns shells per spawn profile, and each profile spreads its TownsPopulation evenly over its Towns list
// (population_engine_autosummon_timer, fill_category), so one profile cannot give two towns different numbers or
// mixes. So every town gets profiles of its own: copies of the preset's profiles (their classes, gear sets, stats,
// level bands and scripts, as Bifrost's pre-re/ layer has them), named bifrost_<map>_<profile>, each with only that
// town. A town's shells are shared out over its mix by largest remainder, so they add up exactly; "general" is the
// preset's own mix for towns, every profile in the proportions its TownsPopulation gives them.
//
// Every value is written out in full (aliasDuplicateObjects: false): the yaml library would otherwise write the
// copies' shared Jobs, Hair and level lists once as an anchor (&a1) and then as aliases (*a1), which rAthena's YAML
// reader does not follow; it refused every such profile ("Jobs: must be a YAML map").
//
// It writes:
// - pre-re/population_spawn.yml, whole: the town profiles' towns and counts, the preset's own profiles with no town
//   shells (TownsPopulation 0), and the novice training grounds. start.sh adds it after the spawn targets it scales,
//   counts its shells as fixed, and scales only fields and dungeons into what the shell count leaves.
// - the town profiles, between the two marker lines at the end of pre-re/population_engine.yml. The rest of that
//   file is kept as it is.
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { parse, stringify } from "yaml"

const here = import.meta.dirname
const begin = "# ---- Bifrost town layout: made by towns.mjs from town-layout.json; edit those, not these lines ----"
const end = "# ---- end of Bifrost town layout ----"

/** Shares `total` out over weights so the parts are whole numbers that add up to `total` (largest remainder). */
export function shareOut(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) return weights.map(() => 0)
  const exact = weights.map(weight => (total * weight) / sum)
  const parts = exact.map(Math.floor)
  let left = total - parts.reduce((a, b) => a + b, 0)
  const order = exact.map((value, index) => [value - Math.floor(value), index]).sort((a, b) => b[0] - a[0])
  for (const [, index] of order) {
    if (left <= 0) break
    parts[index] += 1
    left -= 1
  }
  return parts
}

/**
 * The town profiles and spawn entries for a layout.
 * @param {{ towns: { map: string, shells: number, mix: { profile: string, share: number, jobs?: string[] }[] }[], noviceGrounds: { profile: string, shells: number } }} layout
 * @param {Map<string, Record<string, unknown>>} profiles the preset's profiles, Bifrost's overrides applied
 * @param {Record<string, unknown>[]} spawn the preset's spawn entries
 */
export function buildLayout(layout, profiles, spawn) {
  const generalWeights = spawn
    .filter(entry => (entry.Towns ?? []).length && entry.TownsPopulation > 0 && entry.Profile !== layout.noviceGrounds.profile && !/novice/.test(String(entry.Profile)))
    .map(entry => ({ profile: String(entry.Profile), weight: Number(entry.TownsPopulation) }))
  const townProfiles = []
  const spawnEntries = []
  for (const town of layout.towns) {
    // The town's own mix first: each named profile's share, with "general" spread over the preset's town shares.
    const parts = []
    for (const part of town.mix) {
      if (part.profile === "general") for (const { profile, weight } of generalWeights) parts.push({ profile, weight: part.share * weight / generalWeights.reduce((a, b) => a + b.weight, 0) })
      else parts.push({ profile: part.profile, jobs: part.jobs, weight: part.share })
    }
    // A profile named by the mix and also in "general" (Amatsu's Ninjas, Juno's transcendents) is one profile with
    // both weights: two profiles of one name would replace each other.
    const merged = new Map()
    for (const part of parts) {
      const key = `${part.profile}|${part.jobs?.join(",") ?? ""}`
      if (merged.has(key)) merged.get(key).weight += part.weight
      else merged.set(key, { ...part })
    }
    parts.splice(0, parts.length, ...merged.values())
    const counts = shareOut(town.shells, parts.map(part => part.weight))
    parts.forEach((part, index) => {
      if (!counts[index]) return
      const template = profiles.get(part.profile)
      if (!template) throw new Error(`${town.map}: no preset profile named ${part.profile}`)
      const name = `bifrost_${town.map}_${part.profile}${part.jobs ? `_${part.jobs.join("_").toLowerCase()}` : ""}`
      const jobs = part.jobs ? Object.fromEntries(Object.entries(/** @type {Record<string, string>} */ (template.Jobs)).filter(([job]) => part.jobs?.includes(job))) : template.Jobs
      if (!Object.keys(jobs ?? {}).length) throw new Error(`${town.map}: ${part.profile} has none of the jobs ${part.jobs}`)
      townProfiles.push({ ...template, Profile: name, Jobs: jobs })
      spawnEntries.push({ Profile: name, Towns: [town.map], TownsPopulation: counts[index] })
    })
  }
  // The preset's profiles keep their fields and dungeons but stand in no town; the novice grounds keep a fixed count.
  const presetEntries = spawn.filter(entry => (entry.Towns ?? []).length).map(entry => ({
    Profile: entry.Profile,
    TownsPopulation: entry.Profile === layout.noviceGrounds.profile ? layout.noviceGrounds.shells : 0,
  }))
  return { townProfiles, spawnEntries: [...presetEntries, ...spawnEntries] }
}

if (import.meta.filename === path.resolve(process.argv[1] ?? "")) {
  const [tree] = process.argv.slice(2)
  if (!tree) {
    console.error("Usage: node towns.mjs <rathena-tree with population-engine.patch applied>")
    process.exit(2)
  }
  const read = (/** @type {string} */ file) => parse(readFileSync(file, "utf8"))
  const preset = path.join(tree, "db", "population_presets", "prerenewal_4000")
  const enginePath = path.join(here, "pre-re", "population_engine.yml")
  const engineText = readFileSync(enginePath, "utf8").replace(/\r\n/g, "\n")
  const kept = engineText.includes(begin) ? engineText.slice(0, engineText.indexOf(begin)).trimEnd() + "\n" : engineText.trimEnd() + "\n"
  const profiles = new Map()
  for (const entry of read(path.join(preset, "population_engine.yml")).Body) if (entry.Profile && entry.Job === undefined) profiles.set(entry.Profile, entry)
  for (const entry of parse(kept).Body ?? []) if (entry.Profile && entry.Job === undefined) profiles.set(entry.Profile, entry)
  const layout = JSON.parse(readFileSync(path.join(here, "town-layout.json"), "utf8"))
  const { townProfiles, spawnEntries } = buildLayout(layout, profiles, read(path.join(preset, "population_spawn.yml")).Body)

  // The town profiles go into the Body of the engine file, before its Footer if it has one.
  const block = `${begin}\n${stringify(townProfiles, { lineWidth: 0, aliasDuplicateObjects: false }).replace(/^/gm, "  ").trimEnd()}\n  ${end}\n`
  const footerAt = kept.search(/^Footer:/m)
  const engine = footerAt >= 0 ? `${kept.slice(0, footerAt)}  ${block}${kept.slice(footerAt)}` : `${kept}  ${block}`
  writeFileSync(enginePath, engine)

  const fixed = spawnEntries.reduce((sum, entry) => sum + entry.TownsPopulation, 0)
  const header = `# Bifrost fork: the Population Engine's town layout for Pre-Renewal, made by towns.mjs from town-layout.json; edit
# those and run towns.mjs again rather than editing this file. install.sh keeps it aside, and start.sh adds it after the
# spawn targets it scales: every town count here is fixed (${fixed} shells in all), and fields and dungeons share what
# the shell count leaves. The preset's own profiles stand in no town (TownsPopulation 0); each town has profiles of
# its own (bifrost_<map>_<profile>, defined at the end of pre-re/population_engine.yml), because the mod spreads one
# profile's town shells evenly over all its towns.
`
  writeFileSync(path.join(here, "pre-re", "population_spawn.yml"), `${header}\n${stringify({ Header: { Type: "POPULATION_SPAWN_DB", Version: 1 }, Body: spawnEntries }, { lineWidth: 0, aliasDuplicateObjects: false })}`)
  console.log(`Wrote ${townProfiles.length} town profiles and ${spawnEntries.length} spawn entries: ${fixed} shells in towns.`)
}
