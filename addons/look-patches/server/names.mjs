// A look patch's own names (addons/look-patches/server/make.mjs): names.json beside its looks.json, which the host writes by
// hand to rename costumes the patch could only name from a file name. It is keyed by sprite name:
//   { "c_usa_pis": "Costume Rabbit Hairpin", "c_kanahei_fam": { "name": "Costume Kanahei Family", "slots": ["top"] } }
// It is applied whenever the patch is read, so an edit takes effect at the next host start, and making the patch
// again keeps the file.
import { readFile } from "node:fs/promises"
import path from "node:path"

export const namesFile = folder => path.join(folder, "names.json")

const locationKeys = { top: "Costume_Head_Top", mid: "Costume_Head_Mid", low: "Costume_Head_Low", garment: "Costume_Garment" }

/**
 * `name` cut to the 49 characters rAthena keeps of an item's name (ITEM_NAME_LENGTH, src/map/itemdb.hpp at
 * RATHENA_REF): a trailing bracket goes first, then the end of the name.
 */
export function fitName(name) {
  if (name.length <= 49) return name
  const bare = name.replace(/\s*\([^)]*\)\s*$/, "")
  return (bare.length <= 49 ? bare : bare.slice(0, 49)).trim()
}

/** The patch's names.json, or an empty one. */
export async function readNames(folder) {
  return readFile(namesFile(folder), "utf8").then(JSON.parse).catch(() => ({}))
}

/** `looks` (a patch's looks.json) with `names` applied to its looks and costume rows. */
export function applyNames(looks, names) {
  const byId = new Map()
  for (const look of looks.looks ?? []) {
    const entry = names[look.sprite]
    if (!entry) continue
    const name = typeof entry === "string" ? entry : entry.name
    const slots = look.kind === "headgear" && Array.isArray(entry.slots) ? entry.slots.filter(slot => locationKeys[slot] && slot !== "garment") : undefined
    byId.set(look.id, { name: typeof name === "string" && name.trim() ? name.trim() : undefined, slots: slots?.length ? slots : undefined })
  }
  if (!byId.size) return looks
  const items = (looks.items ?? []).map(item => {
    const change = byId.get(item.Id)
    if (!change) return item
    return {
      ...item,
      ...(change.name ? { Name: fitName(change.name) } : {}),
      ...(change.slots ? { Locations: Object.fromEntries(change.slots.map(slot => [locationKeys[slot], true])) } : {}),
    }
  })
  return { ...looks, items }
}

// A patch's own choices (choose.json beside its looks.json), which the host writes by hand to leave looks out:
//   { "skip": ["c_usa_pis", "hairstyle 44"], "only": [] }
// Entries are costume file names (looks.json's `sprite`) or "hairstyle <number>" (both sexes). With a non-empty
// `only`, everything not listed is left out; `skip` then removes from what remains. A left-out costume keeps its
// item id in looks.json, so taking it back later gives it the same id. Applied whenever the patch is read.
export const choicesFile = folder => path.join(folder, "choose.json")

/** The patch's choose.json, or an empty one. */
export async function readChoices(folder) {
  const read = await readFile(choicesFile(folder), "utf8").then(JSON.parse).catch(() => ({}))
  const list = value => (Array.isArray(value) ? value.filter(entry => typeof entry === "string").map(entry => entry.trim().toLowerCase()) : [])
  return { skip: new Set(list(read.skip)), only: new Set(list(read.only)) }
}

const keeps = (choices, key) => (!choices.only.size || choices.only.has(key)) && !choices.skip.has(key)

/** `looks` (a patch's looks.json) without what `choices` leaves out. */
export function applyChoices(looks, choices) {
  if (!choices?.skip.size && !choices?.only.size) return looks
  const kept = (looks.looks ?? []).filter(look => keeps(choices, String(look.sprite).toLowerCase()))
  const ids = new Set(kept.map(look => look.id))
  const views = { headgear: new Set(), garment: new Set() }
  for (const look of kept) views[look.kind]?.add(String(look.view))
  const pick = (table, set) => Object.fromEntries(Object.entries(table ?? {}).filter(([key]) => set.has(String(key))))
  const hairstyles = Object.fromEntries(Object.entries(looks.hairstyles ?? {}).map(([sex, list]) => [sex, list.filter(number => keeps(choices, `hairstyle ${number}`))]))
  return {
    ...looks,
    looks: kept,
    items: (looks.items ?? []).filter(item => ids.has(item.Id)),
    accessories: pick(looks.accessories, views.headgear),
    robes: pick(looks.robes, views.garment),
    icons: pick(looks.icons, new Set([...ids].map(String))),
    hairstyles,
  }
}

/**
 * Whether a patch file belongs to a hairstyle `choices` leaves out (its head sprites or hair colours), so the host
 * reads the install's own file, or none, in its place.
 */
export function leftOutFile(name, choices) {
  if (!choices?.skip.size && !choices?.only.size) return false
  const number = /^data\/sprite\/\uc778\uac04\uc871\/\uba38\ub9ac\ud1b5\/[^/]+\/(\d+)_/.exec(name)?.[1] ?? /^data\/palette\/\uba38\ub9ac\/\uba38\ub9ac(\d+)_/.exec(name)?.[1]
  return number !== undefined && !keeps(choices, `hairstyle ${number}`)
}
