// Writes the tables the standalone item previewer ships beside its page: every weapon, shield, headgear and garment
// rAthena defines (name, slot and look), and every job with its sprite locations. They are made with the host's own
// locale builders (server/locale/items.mjs and jobs.mjs) from rAthena's database, so the standalone page lists what
// the host lists. They hold rAthena's data, not the game's: the pictures and the look tables come from the visitor's
// own data.grf in the browser (standalone.mjs). The Pages workflow (.github/workflows/pages.yml) runs this.
//
//   node addons/item-previewer/standalone/build-tables.mjs --rathena <dir> --out <dir>
//
// <dir> for --rathena holds db/pre-re/item_db_equip.yml and, for Bifrost's own items, db/import/item_db.yml (a copy
// of rathena/db/bifrost_item_db.yml), the layout rAthena itself uses.
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { buildItems, loadItemDatabase } from "../../../server/locale/items.mjs"
import { buildJobs } from "../../../server/locale/jobs.mjs"

// The slots the previewer draws (addons/item-previewer/preview.mjs's slotLocations), as the host names them.
const drawn = /^(?:Costume )?(?:Upper|Middle|Lower) Headgear$|^(?:Costume )?Garment$|^Shield$/

/** The previewer's item table from rAthena's item entries: id -> { id, name, category, locations, view }. */
export function previewItems(entries) {
  // No game files here: descriptions, icons and resource names are left out, and come from the data.grf instead.
  const { items } = buildItems({ entries, itemInfo: new Map(), resources: new Map(), cardArt: new Map(), catalog: { hasAsset: () => false } })
  const table = {}
  for (const item of items.values()) {
    if (!item.view) continue
    if (item.category !== "weapon" && !item.locations.some(location => drawn.test(location))) continue
    table[item.id] = { id: item.id, name: item.name, category: item.category, locations: item.locations, view: item.view }
  }
  return table
}

/** Every job, with each sprite path as if the install had it; the page drops those the data.grf lacks. */
export function previewJobs() {
  return buildJobs({ catalog: { hasAsset: () => true } }).jobs
}

async function main(args) {
  const flag = name => args[args.indexOf(name) + 1]
  const rathena = args.includes("--rathena") ? flag("--rathena") : undefined
  const out = args.includes("--out") ? flag("--out") : undefined
  if (!rathena || !out) throw new Error("Usage: node build-tables.mjs --rathena <dir> --out <dir>")
  const items = previewItems(await loadItemDatabase(rathena))
  if (!Object.keys(items).length) throw new Error(`No equipment found under ${rathena}; expected db/pre-re/item_db_equip.yml.`)
  await mkdir(out, { recursive: true })
  await writeFile(path.join(out, "items.json"), JSON.stringify(items))
  await writeFile(path.join(out, "jobs.json"), JSON.stringify(previewJobs()))
  await writeFile(path.join(out, "manifest.json"), JSON.stringify({ generatedAt: new Date().toISOString(), items: Object.keys(items).length }))
  console.log(`Wrote ${Object.keys(items).length} items and the job table to ${out}.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
