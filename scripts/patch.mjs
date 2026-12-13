// Makes a look patch (server/patch/make.mjs): the headgear and garment looks another Ragnarok install has and
// this host's install lacks, offered as costumes after the next start.
//
//   node scripts/patch.mjs --from <folder> [--name <name>]     (npm run patch -- --from <folder>)
//   node scripts/patch.mjs --list
//
// The name defaults to the folder's name ("RagnarokJP" is "ragnarokjp"). Making a patch again with the same name
// keeps the ids of the looks it already had. Restart the host afterwards.
import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import YAML from "yaml"
import { readConfig } from "../server/launcher.mjs"
import { listPatches, makePatch } from "../server/patch/make.mjs"
import { takenItemIds } from "../server/patch/server.mjs"

const root = path.resolve(import.meta.dirname, "..")
const args = process.argv.slice(2)
const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

if (args.includes("--list")) {
  const patches = await listPatches(root)
  if (!patches.length) console.log("No look patches yet. Make one with: npm run patch -- --from <folder>")
  for (const patch of patches) console.log(`${patch.name}: ${patch.looks.items?.length ?? 0} costumes from ${patch.looks.source}`)
  process.exit(0)
}

const from = flag("--from")
if (!from) {
  console.error("Name the install to take looks from: npm run patch -- --from <folder with its GRF>")
  process.exit(1)
}
const name = flag("--name") ?? path.basename(path.resolve(from)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
const host = flag("--host") ?? process.env.BIFROST_GAME_ASSETS ?? (await readConfig(root)).assets
if (!host) {
  console.error("This host has no game folder yet. Start it once with npm start, or pass --host <folder>.")
  process.exit(1)
}

// rAthena's Renewal equipment, for names: the game image has rAthena's whole source. Without a game server the
// names come from the sprites' file names.
async function renewalItems() {
  const folder = await mkdtemp(path.join(tmpdir(), "bifrost-patch-"))
  try {
    const file = path.join(folder, "item_db_equip.yml")
    await promisify(execFile)("docker", ["compose", "cp", "game:/rathena/db/re/item_db_equip.yml", file], { cwd: root, windowsHide: true })
    return YAML.parse(await readFile(file, "utf8"))?.Body ?? []
  } catch {
    console.log("  The game server's rAthena database is not reachable, so names come from the sprites' file names.")
    return []
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

console.log(`Making look patch "${name}" from ${from}…`)
const result = await makePatch({
  root, name, from, host,
  renewal: await renewalItems(),
  taken: new Set((await takenItemIds(root)).keys()),
  log: message => /Skipped|No readable/.test(message) && console.log(`  ${message}`),
})
const headgear = result.looks.filter(look => look.kind === "headgear").length
console.log(`Found ${result.looks.length} looks this host lacks (${headgear} headgear, ${result.looks.length - headgear} garments) and copied ${result.copied} files into ${path.relative(root, result.folder)}.`)
if (result.looks.length) console.log(`Their costumes are items ${Math.min(...result.looks.map(look => look.id))} to ${Math.max(...result.looks.map(look => look.id))}. Restart the host to use them.`)
