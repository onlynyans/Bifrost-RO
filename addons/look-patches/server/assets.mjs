// The host's install with its look patches (addons/look-patches/server/make.mjs) read after it: an opened install
// (server/assets.mjs) wrapped so that a file the install lacks is looked for in the patch folders, which lists their
// files too and carries their looks. The install's own files win, except the few a patch says it replaces (a
// palette made for an older drawing of a body). The asset reader itself knows nothing of
// patches; this wrapper is the only way they reach it.
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import { normalizeName } from "../../../server/grf.mjs"
import { readPatchLayers } from "./layers.mjs"
import { applyChoices, applyNames, leftOutFile, readChoices, readNames } from "./names.mjs"

async function indexFolder(directory, prefix, files) {
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const name = `${prefix}/${entry.name}`
    const location = path.join(directory, entry.name)
    if (entry.isDirectory()) await indexFolder(location, name, files)
    else if (entry.isFile()) files.set(normalizeName(name), location)
  }
}

/**
 * `assets` with the patches in `folders` read after it. A folder without a looks.json is skipped. The result has
 * `patchFolders` (the folders read) and `patchLooks` ({ accessories, robes, icons, items }, every patch's looks
 * with the host's names.json applied).
 */
export async function withPatches(assets, folders = []) {
  const files = new Map()
  // `layers`: each patch's recorded headgear layer entries with its own (chosen) looks, in the folders' order.
  const patchLooks = { accessories: {}, robes: {}, icons: {}, items: [], layers: [] }
  const patchFolders = []
  // The host's files a patch replaces (looks.json's replaces): read from the patch first.
  const replaced = new Set()
  for (const folder of folders) {
    const read = await readFile(path.join(folder, "looks.json"), "utf8").then(JSON.parse).catch(() => undefined)
    if (!read) continue
    const choices = await readChoices(folder)
    const looks = applyChoices(applyNames(read, await readNames(folder)), choices)
    const found = new Map()
    await indexFolder(path.join(folder, "data"), "data", found)
    // A hairstyle the host's choose.json leaves out is not served at all.
    for (const [name, location] of found) if (!leftOutFile(name, choices)) files.set(name, location)
    for (const part of ["accessories", "robes", "icons"]) Object.assign(patchLooks[part], looks[part] ?? {})
    patchLooks.items.push(...(looks.items ?? []))
    const layers = await readPatchLayers(folder)
    if (layers) patchLooks.layers.push({ accessories: looks.accessories ?? {}, layers })
    for (const file of looks.replaces ?? []) replaced.add(normalizeName(file))
    patchFolders.push(folder)
  }
  const wrapped = Object.assign(Object.create(assets), { patchFolders, patchLooks })
  if (!files.size) return wrapped
  return Object.assign(wrapped, {
    async read(name, options) {
      const own = replaced.has(normalizeName(name)) && !options?.from ? files.get(normalizeName(name)) : undefined
      if (own) return readFile(own)
      let failure
      const bytes = await assets.read(name, options).catch(error => { failure = error })
      if (bytes) return bytes
      const location = !options?.from || options.from === "patch" ? files.get(normalizeName(name)) : undefined
      if (location) return readFile(location)
      if (failure) throw failure
      return undefined
    },
    *names() {
      const seen = new Set()
      for (const name of assets.names()) if (!seen.has(name)) { seen.add(name); yield name }
      for (const name of files.keys()) if (!seen.has(name)) { seen.add(name); yield name }
    },
  })
}
