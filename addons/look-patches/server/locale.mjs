// The look patches' share of the English text tables (server/locale/build.mjs): their costume items, icons and
// headgear and garment looks, and the files whose change must rebuild the tables. Each function takes the install
// as addons/look-patches/server/assets.mjs wraps it, and does nothing for an install without patches.
import { stat } from "node:fs/promises"
import path from "node:path"
import { backfillLayers, readAccessoryNames } from "./layers.mjs"

/**
 * Bumped when the way patches change the tables changes (as when the layer backfill learned to reach a patch's own
 * copy of a look the install also names), so a host with patches rebuilds its tables once. Kept apart from
 * localeVersion, which follows upstream Bifrost.
 */
export const patchTablesVersion = 2

/** What the tables' fingerprint adds for the patches: each one's looks.json and the host's names.json. */
export async function patchFingerprint(assets) {
  const parts = []
  if (assets.patchFolders?.length) parts.push(`patch-tables-${patchTablesVersion}`)
  for (const folder of assets.patchFolders ?? []) {
    for (const file of ["looks.json", "names.json", "choose.json", "layer-priority.json"]) {
      const location = path.join(folder, file)
      parts.push(await stat(location).then(info => `${location}:${info.size}:${Math.trunc(info.mtimeMs)}`, () => `${location}:missing`))
    }
  }
  return parts
}

/**
 * The item rows with the patches' costumes added. The game server loads those from the host's own import
 * (addons/look-patches/server/server.mjs), not from the database copied out of its image, so the tables add them here.
 */
export function withPatchItems(entries, assets) {
  const known = new Set(entries.map(entry => entry.Id))
  return [...entries, ...(assets.patchLooks?.items ?? []).filter(entry => !known.has(entry.Id))]
}

/** The client's id-to-resource table with the patches' icons added where it names none. */
export function withPatchIcons(resources, assets) {
  for (const [id, resource] of Object.entries(assets.patchLooks?.icons ?? {})) if (!resources.has(Number(id))) resources.set(Number(id), [resource])
  return resources
}

/**
 * Adds the patches' looks to appearance.json's `equipment` (server/locale/equipment.mjs) where the client's own
 * tables leave the look id free and the patch has the sprite.
 */
export function addPatchLooks(equipment, assets, catalog, names) {
  for (const [id, name] of Object.entries(assets.patchLooks?.accessories ?? {})) {
    if (!equipment.accessories[id] && Object.values(equipment.accessoryFolder).some(folder => catalog.hasAsset(`data/sprite/${folder}${name}.spr`))) equipment.accessories[id] = name
  }
  const robePrefix = `data/sprite/${equipment.robeFolder}/`
  const robeFolders = new Set()
  for (const name of names) if (name.startsWith(robePrefix)) robeFolders.add(name.slice(robePrefix.length).split("/")[0])
  for (const [id, folder] of Object.entries(assets.patchLooks?.robes ?? {})) {
    if (!equipment.robes[id] && robeFolders.has(folder.toLowerCase())) equipment.robes[id] = folder.toLowerCase()
  }
  return equipment
}

/**
 * Fills the gaps in the install's headgear layer priorities from the patches' recorded entries
 * (addons/look-patches/server/layers.mjs): the install's own entries and slot defaults always win, then patches in the order the
 * host lists them. `read` reads the install, for its accessory names. Resolves to how many entries were added.
 */
export async function addPatchLayers(layerPriority, assets, read) {
  if (!layerPriority || !assets.patchLooks?.layers?.length) return 0
  return backfillLayers(layerPriority, assets.patchLooks.layers, await readAccessoryNames({ read }))
}
