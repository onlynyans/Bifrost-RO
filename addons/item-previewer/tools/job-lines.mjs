// Writes the item previewer's job-lines.json: which job each job comes from (Knight from Swordman, Lord Knight from
// Knight, Rune Knight from Knight ...), as the game client records it in
// data/luafiles514/lua files/skillinfoz/jobinheritlist.lub, the JOB_INHERIT_LIST tables its skill window uses to
// show inherited skills. Job ids there are the client's JT_ ids, which are rAthena's job ids. The table is only job
// id numbers, kept in the addon so the previewer needs nothing from the host's locale build; run this again when a
// newer client adds jobs. Mounted jobs are not in the client's table; the previewer places them by rAthena's names.
//
//   node addons/item-previewer/tools/job-lines.mjs <data.grf>
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { openGrf } from "../../../server/grf.mjs"
import { LuaTable, loadLua, toJS } from "../../../server/lua/index.mjs"

export const jobInheritFile = "data/luafiles514/lua files/skillinfoz/jobinheritlist.lub"

/** Job id -> the id of the job it comes from, from the client's inheritance table (empty without one). */
export function readJobParents(bytes) {
  if (!bytes?.length) return {}
  const globals = new LuaTable()
  loadLua(bytes, { globals })
  const parents = {}
  for (const name of ["JOB_INHERIT_LIST", "JOB_INHERIT_LIST2"]) {
    // toJS makes a table keyed exactly 1, 2, 3 ... an array, which would shift every id by one.
    const table = toJS(globals.get(name)) ?? {}
    const entries = Array.isArray(table) ? table.map((parent, index) => [String(index + 1), parent]) : Object.entries(table)
    for (const [id, parent] of entries) {
      if (/^\d+$/.test(id) && typeof parent === "number" && parents[id] === undefined) parents[id] = parent
    }
  }
  return parents
}

async function main([grfPath]) {
  if (!grfPath) throw new Error("Usage: node addons/item-previewer/tools/job-lines.mjs <data.grf>")
  const grf = await openGrf(grfPath)
  const parents = readJobParents(await grf.read(jobInheritFile))
  if (!Object.keys(parents).length) throw new Error(`${grfPath} has no ${jobInheritFile}.`)
  const sorted = Object.fromEntries(Object.entries(parents).sort(([a], [b]) => a - b))
  const out = path.join(import.meta.dirname, "..", "web", "job-lines.json")
  await writeFile(out, `${JSON.stringify(sorted, null, 1)}\n`)
  console.log(`Wrote ${Object.keys(sorted).length} job lines to ${out}.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
