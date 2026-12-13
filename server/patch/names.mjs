// A look patch's own names (server/patch/make.mjs): names.json beside its looks.json, which the host writes by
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
