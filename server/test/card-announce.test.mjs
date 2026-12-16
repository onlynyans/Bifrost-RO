// Bifrost's card-drop announcement on the game server: rathena/card-announce.py gives every card DropAnnounce
// in an item_db import that Bifrost's own import loads, and the game image runs it when it is built.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import YAML from "yaml"
const run = promisify(execFile)

const root = path.resolve(import.meta.dirname, "../..")
const script = path.join(root, "rathena", "card-announce.py")
// The rAthena database the host copied out of its game image (server/locale/rathena-data.mjs).
const cached = path.join(root, ".bifrost", "rathena")

async function findPython() {
  for (const [cmd, args] of [["python3", ["--version"]], ["python", ["--version"]], ["py", ["-3", "--version"]]]) {
    try {
      const { stdout, stderr } = await run(cmd, args)
      if (/Python 3\./i.test(`${stdout} ${stderr}`)) return { cmd, prefix: cmd === "py" ? ["-3"] : [] }
    } catch { /* try next */ }
  }
  return undefined
}

async function announce(t, py, rathenaRoot) {
  const dir = await mkdtemp(path.join(tmpdir(), "bifrost-cards-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const out = path.join(dir, "cards.yml")
  await run(py.cmd, [...py.prefix, script, rathenaRoot, out])
  return { out, db: YAML.parse(await readFile(out, "utf8")) }
}

test("the game image gives every card DropAnnounce, loaded from Bifrost's item import", async () => {
  const dockerfile = await readFile(path.join(root, "rathena", "Dockerfile"), "utf8")
  assert.match(dockerfile, /^COPY card-announce\.py \/tmp\/$/m)
  assert.match(dockerfile, /^RUN python3 \/tmp\/card-announce\.py \/rathena db\/import\/bifrost_card_announce\.yml$/m)
  const imported = YAML.parse(await readFile(path.join(root, "rathena", "db", "bifrost_item_db.yml"), "utf8"))
  assert.deepEqual(imported.Footer?.Imports, [{ Path: "db/import/bifrost_card_announce.yml" }, { Path: "db/import/bifrost_patch_items.yml" }]) // Atelier: the look patches.
  // A card Bifrost adds itself is not in rAthena's files the script reads, so it must carry the flag.
  for (const item of imported.Body.filter(entry => entry.Type === "Card" || (entry.Id >= 4001 && entry.Id <= 4699))) {
    assert.equal(item.Flags?.DropAnnounce, true, `${item.AegisName ?? item.Id} announces its drop`)
  }
  // rAthena hides the end of the finder's name unless told not to (conf/battle/items.conf).
  const start = await readFile(path.join(root, "rathena", "start.sh"), "utf8")
  assert.match(start, /^broadcast_hide_name: 0$/m)
})

test("card-announce.py flags items of type Card and the card ids, and nothing else", async t => {
  const py = await findPython()
  if (!py) return t.skip("Python 3 is not installed on this host")
  const fake = await mkdtemp(path.join(tmpdir(), "bifrost-rathena-"))
  t.after(() => rm(fake, { recursive: true, force: true }))
  await mkdir(path.join(fake, "db", "pre-re"), { recursive: true })
  await writeFile(path.join(fake, "db", "pre-re", "item_db_etc.yml"), [
    "Header:", "  Type: ITEM_DB", "  Version: 3", "", "Body:",
    "  - Id: 909", "    AegisName: Jellopy", "    Name: Jellopy", "    Type: Etc",
    "  - Id: 4001", "    AegisName: Poring_Card", "    Name: Poring Card", "    Type: Card", "    Flags:", "      BuyingStore: true",
    "  - Id: 4120", "    AegisName: Hydra_Card", "    Name: Hydra Card", "    Type: Card",
    "  - Id: 4700", "    AegisName: Strength1", "    Name: STR+1", "    Type: Card",
    "  - Id: 7001", "    AegisName: Mould_Powder", "    Name: Mould Powder", "    Type: Etc",
    "",
  ].join("\r\n"))
  const { db } = await announce(t, py, fake)
  assert.equal(db.Header.Type, "ITEM_DB")
  assert.deepEqual(db.Body, [4001, 4120, 4700].map(Id => ({ Id, Flags: { DropAnnounce: true } })),
    "only the flag: rAthena keeps every other field of an item that exists")
})

test("every card of the host's rAthena database announces its drop", async t => {
  const etc = path.join(cached, "db", "pre-re", "item_db_etc.yml")
  if (!existsSync(etc)) return t.skip("no cached rAthena db (.bifrost/rathena)")
  const py = await findPython()
  if (!py) return t.skip("Python 3 is not installed on this host")
  const { db } = await announce(t, py, cached)
  const flagged = new Set(db.Body.map(entry => entry.Id))
  const items = YAML.parse(await readFile(etc, "utf8")).Body
  const cards = items.filter(item => item.Type === "Card" || (item.Id >= 4001 && item.Id <= 4699))
  assert.ok(cards.length > 400, `rAthena's Pre-Renewal database has its cards (${cards.length})`)
  for (const card of cards) assert.ok(flagged.has(card.Id), `${card.AegisName} announces its drop`)
  assert.equal(flagged.size, cards.length, "nothing but cards announces")
})
