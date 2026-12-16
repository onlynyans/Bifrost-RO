// The look patches' costume items on the game server (addons/look-patches/server/make.mjs). Every patch's rows go into one
// item_db import, .bifrost/patch-server/items.yml, which compose.yml mounts at /bifrost-patch and rathena/start.sh
// copies to db/import/bifrost_patch_items.yml (loaded from Bifrost's item table's Footer). The host writes it
// before the game server starts and restarts the server when it changed, so a new patch needs only a restart.
import { execFile } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import YAML from "yaml"
import { listPatches } from "./make.mjs"

const run = promisify(execFile)

/** Where the host keeps the game server's copy of the patches' items. */
export const serverItemsFile = root => path.join(root, ".bifrost", "patch-server", "items.yml")

/**
 * The item ids a patch must not use, by id with a name for messages: Bifrost's item table and rAthena's
 * Pre-Renewal database as the host last copied it from its game image (server/locale/rathena-data.mjs).
 */
export async function takenItemIds(root) {
  const taken = new Map()
  const files = [
    path.join(root, "rathena", "db", "bifrost_item_db.yml"),
    ...["item_db_equip.yml", "item_db_usable.yml", "item_db_etc.yml"].map(file => path.join(root, ".bifrost", "rathena", "db", "pre-re", file)),
  ]
  for (const file of files) {
    const body = await readFile(file, "utf8").then(text => YAML.parse(text)?.Body ?? [], () => [])
    for (const item of body) taken.set(item.Id, `${item.AegisName} (${path.basename(file)})`)
  }
  return taken
}

/** The item_db import holding `items`. */
export function itemImport(items) {
  const header = "# Bifrost's look patches' costumes (addons/look-patches/server/server.mjs), made on this host; not committed.\n"
  return header + YAML.stringify({ Header: { Type: "ITEM_DB", Version: 3 }, ...(items.length ? { Body: items } : {}) }, { lineWidth: 0 })
}

/**
 * Writes every patch's items into the game server's import and resolves to them. Ids that another patch, rAthena's
 * database or Bifrost's item table (`taken`, id to name) already use are left out and reported, so a Bifrost
 * update never loses its item to a patch.
 */
export async function writeServerItems({ root, taken = new Map(), log = () => {} }) {
  const items = []
  const seen = new Map(taken)
  for (const patch of await listPatches(root)) {
    for (const item of patch.looks.items ?? []) {
      if (seen.has(item.Id)) {
        log(`Patch ${patch.name}: ${item.Name} (item ${item.Id}) is left out, because ${seen.get(item.Id)} uses that id. Make the patch again to move it.`)
        continue
      }
      seen.set(item.Id, `${item.Name} (patch ${patch.name})`)
      items.push(item)
    }
  }
  const file = serverItemsFile(root)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, itemImport(items))
  return items
}

/**
 * Restarts the game server when its loaded patch items differ from the host's file, so a patch made since the
 * server started is loaded. Resolves to whether it restarted.
 */
export async function syncServerItems({ root, projectDir = root }) {
  const wanted = await readFile(serverItemsFile(root), "utf8").catch(() => "")
  const loaded = await run("docker", ["compose", "exec", "-T", "game", "cat", "db/import/bifrost_patch_items.yml"], { cwd: projectDir, windowsHide: true })
    .then(({ stdout }) => stdout, () => "")
  if (loaded.replace(/\r/g, "") === wanted.replace(/\r/g, "")) return false
  await run("docker", ["compose", "restart", "game"], { cwd: projectDir, windowsHide: true })
  return true
}
