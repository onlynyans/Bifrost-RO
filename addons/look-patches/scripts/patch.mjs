// Makes a look patch (addons/look-patches/server/make.mjs): the headgear and garment looks another Ragnarok install has and
// this host's install lacks, offered as costumes after the next start.
//
//   node addons/look-patches/scripts/patch.mjs --from <folder> [--name <name>] [--palettes "Royal Guard,Assassin Cross"]
//                                                               (npm run patch -- --from <folder>)
//   node addons/look-patches/scripts/patch.mjs --list
//   node addons/look-patches/scripts/patch.mjs --name <name> --skip "c_usa_pis,hairstyle 44"   leave looks out (the patch's choose.json)
//   node addons/look-patches/scripts/patch.mjs --name <name> --only "c_usa_pis,c_kanahei_fam"  keep only these (an empty "" clears it)
//   node addons/look-patches/scripts/patch.mjs --name <name> --keep "c_usa_pis"                take skipped looks back
//
// The name defaults to the folder's name ("RagnarokJP" is "ragnarokjp"). Making a patch again with the same name
// keeps the ids of the looks it already had. --palettes also copies the clothes colours of the jobs named (as the
// host's job table names them) where the host lacks them; a remake without it keeps the earlier choice. Restart
// the host afterwards.
import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import YAML from "yaml"
import { readConfig } from "../../../server/launcher.mjs"
import { listPatches, makePatch, patchRoot } from "../server/make.mjs"
import { choicesFile } from "../server/names.mjs"
import { takenItemIds } from "../server/server.mjs"

const root = path.resolve(import.meta.dirname, "..", "..", "..")
const args = process.argv.slice(2)
const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

if (args.includes("--list")) {
  const patches = await listPatches(root)
  if (!patches.length) console.log("No look patches yet. Make one with: npm run patch -- --from <folder>")
  for (const patch of patches) {
    const chosen = patch.looks.items?.length ?? 0
    const all = patch.raw.items?.length ?? 0
    console.log(`${patch.name}: ${chosen}${chosen === all ? "" : ` of ${all}`} costumes from ${patch.raw.source}`)
  }
  process.exit(0)
}

// Changing a patch's choices only edits its choose.json; the next host start uses them.
const choiceFlags = ["--skip", "--only", "--keep"].filter(name => args.includes(name))
if (choiceFlags.length) {
  const name = flag("--name")
  if (!name) {
    console.error("Say which patch: --name <name> (npm run patch -- --list shows them).")
    process.exit(1)
  }
  const file = choicesFile(path.join(patchRoot(root), name))
  const choices = await readFile(file, "utf8").then(JSON.parse).catch(() => ({}))
  const entries = value => (value ?? "").split(",").map(entry => entry.trim()).filter(Boolean)
  const skip = new Set(choices.skip ?? [])
  for (const entry of entries(flag("--skip"))) skip.add(entry)
  for (const entry of entries(flag("--keep"))) for (const held of [...skip]) if (held.toLowerCase() === entry.toLowerCase()) skip.delete(held)
  const only = args.includes("--only") ? entries(flag("--only")) : choices.only ?? []
  await writeFile(file, `${JSON.stringify({ skip: [...skip], only }, null, 1)}\n`)
  console.log(`Patch ${name}: leaving out ${skip.size} looks${only.length ? `, keeping only ${only.length}` : ""}. Restart the host to use it.`)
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

const wanted = flag("--palettes")?.split(",").map(job => job.trim()).filter(Boolean)
// The host's job table, built at its last start, maps job names to the body sprites their palettes are named after.
const jobs = await readFile(path.join(root, ".bifrost", "locale", "en", "jobs.json"), "utf8").then(JSON.parse).catch(() => undefined)
if (wanted?.length && !jobs) {
  console.error("--palettes needs the host's job table. Start the host once with npm start, then make the patch.")
  process.exit(1)
}

console.log(`Making look patch "${name}" from ${from}…`)
const result = await makePatch({
  root, name, from, host,
  renewal: await renewalItems(),
  taken: new Set((await takenItemIds(root)).keys()),
  palettes: wanted,
  jobs: jobs ?? {},
  log: message => /Skipped|No readable|No job/.test(message) && console.log(`  ${message}`),
})
const headgear = result.looks.filter(look => look.kind === "headgear").length
console.log(`Found ${result.looks.length} looks this host lacks (${headgear} headgear, ${result.looks.length - headgear} garments) and copied ${result.copied} files into ${path.relative(root, result.folder)}.`)
if (result.looks.length) console.log(`Their costumes are items ${Math.min(...result.looks.map(look => look.id))} to ${Math.max(...result.looks.map(look => look.id))}. Restart the host to use them.`)
if (result.palettes.length) console.log(`Copied ${result.paletteFiles} clothes palettes for ${result.palettes.join(", ")}.`)
const hairs = Object.entries(result.hairstyles ?? {}).filter(([, list]) => list.length).map(([sex, list]) => `${sex} ${list.join(", ")}`)
if (hairs.length) console.log(`Copied hairstyles this host lacks, with their hair colours: ${hairs.join("; ")}.`)
