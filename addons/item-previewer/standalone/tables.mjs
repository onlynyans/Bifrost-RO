// The English text tables the previewer reads from a host (/locale/<invite>/en/), made in the browser instead, from
// the visitor's data.grf and the tables shipped beside the standalone page (build-tables.mjs): the item table with
// each item's resource name and inventory icon from the GRF, the job table without the jobs the GRF has no body
// sprite for, the hairstyles the GRF has head sprites for, and the look tables, built by the host's own builder (server/locale/equipment.mjs) from the GRF's
// Lua tables. Only the parts the previewer uses are made; every other table is empty.
import { buildEquipment } from "../../../server/locale/equipment.mjs"
import { readGarmentLayers } from "../../../server/locale/garment-layers.mjs"
import { readLayerPriority } from "../../../server/locale/layer-priority.mjs"
import { decodeCp949 } from "../../../server/lua/cp949.mjs"

// The game's inventory icon folder, data/texture/<interface>/item/, spelled with code points.
const iconFolder = "\uC720\uC800\uC778\uD130\uD398\uC774\uC2A4/item/"
const chunkSize = 1000
// The head sprite folders, data/sprite/<race>/<head>/<sex>/, spelled with code points: human and doram races.
const races = { human: "\uC778\uAC04\uC871", doram: "\uB3C4\uB78C\uC871" }
const headFolder = "\uBA38\uB9AC\uD1B5"
const sexMarks = { male: "\uB0A8", female: "\uC5EC" }

/** Hairstyle numbers with head sprites in the GRF, by race and sex, as the host builds them (server/locale/jobs.mjs). */
export function readHairStyles(names) {
  const styles = {}
  for (const [race, raceFolder] of Object.entries(races)) {
    styles[race] = { male: new Set(), female: new Set() }
    for (const [sex, mark] of Object.entries(sexMarks)) {
      const prefix = `data/sprite/${raceFolder}/${headFolder}/${mark}/`
      const pattern = new RegExp(`^(\\d+)_${mark}\\.spr$`)
      for (const name of names) {
        if (!name.startsWith(prefix)) continue
        const match = pattern.exec(name.slice(prefix.length))
        if (match) styles[race][sex].add(Number(match[1]))
      }
    }
    for (const sex of Object.keys(sexMarks)) styles[race][sex] = [...styles[race][sex]].sort((a, b) => a - b)
  }
  return styles
}

// data/idnum2itemresnametable.txt: "<id>#<resource name>#" per line, the name the item's icon and dropped sprite
// are filed under. The host reads the same table (server/locale/items.mjs).
export function readResourceNames(bytes) {
  const names = new Map()
  for (const line of decodeCp949(bytes).split(/\r?\n/)) {
    const match = /^(\d+)#([^#]+)#/.exec(line)
    if (match && !names.has(Number(match[1]))) names.set(Number(match[1]), match[2].trim())
  }
  return names
}

/**
 * The tables, by the name the previewer asks for ("items/index", "items/5", "jobs", "appearance", "manifest").
 * `items` and `jobs` are the shipped tables; `grf` is the opened archive (grf.mjs).
 */
export async function grfTables(grf, { items, jobs, generatedAt }) {
  const resources = readResourceNames((await grf.read("data/idnum2itemresnametable.txt")) ?? new Uint8Array())
  const chunks = {}
  for (const item of Object.values(items)) {
    const resource = resources.get(item.id)
    const icon = resource && grf.has(`data/texture/${iconFolder}${resource}.bmp`) ? `${iconFolder}${resource.toLowerCase()}.bmp` : null
    ;(chunks[Math.floor(item.id / chunkSize)] ??= {})[item.id] = { ...item, resource: resource ?? null, icon }
  }
  const index = { chunkSize, count: Object.keys(items).length, chunks: Object.fromEntries(Object.entries(chunks).map(([chunk, entries]) => [chunk, Object.keys(entries).length])) }

  const shown = {}
  for (const [id, job] of Object.entries(jobs)) {
    const bodySprite = {}
    const equipmentSprite = {}
    for (const gender of ["male", "female"]) {
      const path = job.bodySprite?.[gender]
      bodySprite[gender] = path && grf.has(`data/sprite/${path}.spr`) ? path : null
      equipmentSprite[gender] = bodySprite[gender] ? job.equipmentSprite?.[gender] ?? null : null
    }
    shown[id] = { ...job, bodySprite, equipmentSprite }
  }

  const equipment = await buildEquipment({ read: name => grf.read(name).catch(() => undefined), catalog: { hasAsset: grf.has }, names: grf.names() })
  // Whether each garment is drawn over or under the body, as the host's locale build reads it.
  const garmentLayers = await readGarmentLayers({ read: name => grf.read(name).catch(() => undefined), robes: Object.keys(equipment.robes), jobs: Object.keys(shown), sprites: Object.fromEntries(Object.values(shown).map(job => [job.id, job.bodySprite?.male ?? job.bodySprite?.female])) })
  if (garmentLayers) equipment.garmentLayers = garmentLayers
  const layerPriority = await readLayerPriority({ read: name => grf.read(name).catch(() => undefined) })
  if (layerPriority) equipment.layerPriority = layerPriority
  const tables = { manifest: { generatedAt }, "items/index": index, jobs: shown, appearance: { hairStyles: readHairStyles([...grf.names()]), equipment } }
  for (const [chunk, entries] of Object.entries(chunks)) tables[`items/${chunk}`] = entries
  return tables
}
