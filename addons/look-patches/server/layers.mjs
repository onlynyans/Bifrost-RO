// The look patches' share of headgear layer order (server/locale/layer-priority.mjs): another client's
// tb_layer_priority entries fill the gaps in the install's own table. Clients keep separate copies of that table,
// and an English install can trail the Korean one (iRO's lists 250 looks, kRO's 500), so a look iRO's table leaves
// out falls back to its slot's default and can be drawn behind something the live game draws it in front of.
//
// A patch records its client's entries by accessory NAME (ACCESSORY_IDs in datainfo/accessoryid.lub, such as
// ACCESSORY_C_2022Cosutama_Imp_JP), not by look id, because look ids differ between clients and the looks a patch
// brings get Bifrost's own ids (30001 and up). The locale build then puts each entry on the install's look of the
// same name, or on the patch's own look for that sprite, only where the install's table has nothing. This is
// Bifrost's own backfill; the original client reads only its own table.
import { readFile } from "node:fs/promises"
import path from "node:path"
import { LuaTable, createLua, isBytecode, parseBytecode, toJS } from "../../../server/lua/index.mjs"
import { readLayerPriority } from "../../../server/locale/layer-priority.mjs"

const accessoryIds = "data/luafiles514/lua files/datainfo/accessoryid.lub"

/** Where a patch keeps its client's layer entries. */
export const layersFile = folder => path.join(folder, "layer-priority.json")

/** A client's accessory names by look id ({ "2299": "ACCESSORY_C_2022Cosutama_Imp_JP" }), from its accessoryid.lub. */
export async function readAccessoryNames({ read }) {
  const bytes = await read(accessoryIds)
  if (!bytes || !isBytecode(bytes)) return {}
  const globals = new LuaTable()
  try {
    createLua({ globals }).runChunk(parseBytecode(bytes).main)
  } catch {
    return {}
  }
  const names = {}
  for (const [name, view] of Object.entries(toJS(globals.get("ACCESSORY_IDs")) ?? {})) if (typeof view === "number") names[view] = name
  return names
}

/**
 * A client's layer entries by accessory name: { entries: { "<name>": { d?, dir?, sprite? } } }, where `sprite` is
 * the look's file name in that client (lower case) when `sprites` (look id to file name) knows it. Undefined when
 * the client has no table.
 */
export async function readNamedLayers({ read, sprites = {}, log }) {
  const table = await readLayerPriority({ read, log })
  if (!table) return undefined
  const names = await readAccessoryNames({ read })
  const entries = {}
  for (const [view, entry] of Object.entries(table.items)) {
    const name = names[view]
    if (!name) continue
    entries[name] = { ...entry, ...(sprites[view] ? { sprite: sprites[view] } : {}) }
  }
  return { entries }
}

/** A patch folder's recorded layer entries, or undefined. */
export async function readPatchLayers(folder) {
  return readFile(layersFile(folder), "utf8").then(JSON.parse).catch(() => undefined)
}

/**
 * Fills the gaps in the install's layer priorities (appearance.json's equipment.layerPriority) from each patch's
 * recorded entries. `installNames` are the install's accessory names by look id. Patches are taken in the order the
 * host lists them (by id block, so the first patch made comes first): an entry goes in only where neither the
 * install nor an earlier patch has one, and the slot defaults are never changed. Each entry lands on the install's
 * look of the same name and on the look id the patch gave the sprite it names: a patch often carries its own copy of
 * a look the install also names (the install lists the name but has no item for it), and the costume made from that
 * copy draws the patch's look id, so both need the entry. Returns how many were added.
 */
export function backfillLayers(layerPriority, patches, installNames) {
  if (!layerPriority?.items) return 0
  const viewOf = Object.fromEntries(Object.entries(installNames ?? {}).map(([view, name]) => [name.toLowerCase(), view]))
  let added = 0
  for (const patch of patches ?? []) {
    const own = Object.fromEntries(Object.entries(patch.accessories ?? {}).map(([view, sprite]) => [String(sprite).replace(/^_/, "").toLowerCase(), view]))
    for (const [name, entry] of Object.entries(patch.layers?.entries ?? {})) {
      const record = {}
      if (typeof entry.d === "number") record.d = entry.d
      if (entry.dir && typeof entry.dir === "object") record.dir = entry.dir
      if (record.d === undefined && !record.dir) continue
      for (const view of new Set([viewOf[name.toLowerCase()], entry.sprite ? own[entry.sprite] : undefined])) {
        if (!view || layerPriority.items[view]) continue
        layerPriority.items[view] = { ...record }
        added++
      }
    }
  }
  return added
}
