// Bifrost fork: makes Bifrost's town layout for the Population Engine from town-layout.json (the host's request,
// 2026-12-14). Run it after changing that file, on an rAthena tree at RATHENA_REF with population-engine.patch applied
// (the tree cut.sh fetched, once the patch is applied to it):
//
//   node rathena/addons/population-engine/towns.mjs <rathena-tree>
//
// The mod keeps one profile per class: its profile database is keyed by job, so the last profile that names a job
// owns it, and a spawn entry finds its jobs by that owner (PopulationEngineDatabase::jobs_with_profile). Copying the
// preset's profiles per town therefore takes their jobs away from each other (Bifrost tried it: most entries found no
// jobs and the towns stayed empty). Instead each preset profile keeps its jobs, and Bifrost's patch to the mod
// (bifrost-population.patch) lets a spawn entry give each town its own count: TownShells { map: count, ... }. Every
// town's shells are shared out over its mix by largest remainder, so they add up exactly; "general" is the preset's
// own mix for towns, every profile in the proportions its TownsPopulation gives them.
//
// It writes pre-re/population_spawn.yml, whole: every preset profile that has towns, with its TownShells (or
// TownsPopulation 0 when no town wants it), and the novice training grounds. start.sh adds it after the spawn targets
// it scales, counts its shells as fixed, and scales only fields and dungeons into what the shell count leaves. Every
// value is written out in full (aliasDuplicateObjects: false): rAthena's YAML reader does not follow anchors and
// aliases, which the yaml library would otherwise write for repeated values.
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { parse, stringify } from "yaml"

const here = import.meta.dirname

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
 * The spawn entries for a layout: each preset profile's shells per town.
 * @param {{ towns: { map: string, shells: number, mix: { profile: string, share: number }[] }[], noviceGrounds: { profile: string, shells: number } }} layout
 * @param {Record<string, any>[]} spawn the preset's spawn entries
 */
export function buildLayout(layout, spawn) {
  const known = new Set(spawn.map(entry => String(entry.Profile)))
  const generalWeights = spawn
    .filter(entry => (entry.Towns ?? []).length && entry.TownsPopulation > 0 && entry.Profile !== layout.noviceGrounds.profile && !/novice/.test(String(entry.Profile)))
    .map(entry => ({ profile: String(entry.Profile), weight: Number(entry.TownsPopulation) }))
  const generalTotal = generalWeights.reduce((sum, item) => sum + item.weight, 0)
  /** @type {Map<string, Record<string, number>>} */
  const perProfile = new Map()
  for (const town of layout.towns) {
    /** @type {Map<string, number>} */
    const weights = new Map()
    for (const part of town.mix) {
      if (part.profile === "general") for (const { profile, weight } of generalWeights) weights.set(profile, (weights.get(profile) ?? 0) + part.share * weight / generalTotal)
      else {
        if (!known.has(part.profile)) throw new Error(`${town.map}: no preset spawn profile named ${part.profile}`)
        weights.set(part.profile, (weights.get(part.profile) ?? 0) + part.share)
      }
    }
    const names = [...weights.keys()]
    const counts = shareOut(town.shells, names.map(name => /** @type {number} */ (weights.get(name))))
    names.forEach((name, index) => {
      if (!counts[index]) return
      const towns = perProfile.get(name) ?? {}
      towns[town.map] = counts[index]
      perProfile.set(name, towns)
    })
  }
  const entries = []
  for (const entry of spawn) {
    if (!(entry.Towns ?? []).length && !perProfile.has(entry.Profile)) continue
    if (entry.Profile === layout.noviceGrounds.profile) entries.push({ Profile: entry.Profile, TownsPopulation: layout.noviceGrounds.shells })
    else if (perProfile.has(entry.Profile)) entries.push({ Profile: entry.Profile, TownShells: perProfile.get(entry.Profile) })
    else entries.push({ Profile: entry.Profile, TownsPopulation: 0 })
  }
  return entries
}

/** All the shells a layout's entries put in towns. */
export const townTotal = (/** @type {any[]} */ entries) => entries.reduce((sum, entry) => sum + (entry.TownsPopulation ?? Object.values(entry.TownShells ?? {}).reduce((a, b) => a + b, 0)), 0)

if (import.meta.filename === path.resolve(process.argv[1] ?? "")) {
  const [tree] = process.argv.slice(2)
  if (!tree) {
    console.error("Usage: node towns.mjs <rathena-tree with population-engine.patch applied>")
    process.exit(2)
  }
  const layout = JSON.parse(readFileSync(path.join(here, "town-layout.json"), "utf8"))
  const spawn = parse(readFileSync(path.join(tree, "db", "population_presets", "prerenewal_4000", "population_spawn.yml"), "utf8")).Body
  const entries = buildLayout(layout, spawn)
  const fixed = townTotal(entries)
  const header = `# Bifrost fork: the Population Engine's town layout for Pre-Renewal, made by towns.mjs from town-layout.json; edit
# those and run towns.mjs again rather than editing this file. install.sh keeps it aside, and start.sh adds it after the
# spawn targets it scales: every town count here is fixed (${fixed} shells in all), and fields and dungeons share what
# the shell count leaves. TownShells (Bifrost's patch to the mod, bifrost-population.patch) gives each of a profile's
# towns its own count; a profile no town wants stands in no town (TownsPopulation 0).
`
  writeFileSync(path.join(here, "pre-re", "population_spawn.yml"), `${header}\n${stringify({ Header: { Type: "POPULATION_SPAWN_DB", Version: 1 }, Body: entries }, { lineWidth: 0, aliasDuplicateObjects: false })}`)
  console.log(`Wrote ${entries.length} spawn entries: ${fixed} shells in towns.`)
}
