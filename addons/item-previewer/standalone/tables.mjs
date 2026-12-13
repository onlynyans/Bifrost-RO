// The English text tables the previewer reads from a host (/locale/<invite>/en/), made in the browser instead, from
// the visitor's data.grf and the tables shipped beside the standalone page (build-tables.mjs): the item table with
// each item's resource name and inventory icon from the GRF, the job table without the jobs the GRF has no body
// sprite for, and the look tables, built by the host's own builder (server/locale/equipment.mjs) from the GRF's
// Lua tables. Only the parts the previewer uses are made; every other table is empty.
import { buildEquipment } from "../../../server/locale/equipment.mjs"
import { decodeCp949 } from "../../../server/lua/cp949.mjs"

// The game's inventory icon folder, data/texture/<interface>/item/, spelled with code points.
const iconFolder = "\uC720\uC800\uC778\uD130\uD398\uC774\uC2A4/item/"
const chunkSize = 1000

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
  const tables = { manifest: { generatedAt }, "items/index": index, jobs: shown, appearance: { equipment } }
  for (const [chunk, entries] of Object.entries(chunks)) tables[`items/${chunk}`] = entries
  return tables
}
