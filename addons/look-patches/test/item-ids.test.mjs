// Bifrost's item table (rathena/db/bifrost_item_db.yml) loads as rAthena's item_db import, and an import row
// replaces the rAthena item with the same id without a word. So no Bifrost item may share an id with an item of
// rAthena's own Pre-Renewal database: when a newer RATHENA_REF adds an item at an id Bifrost already uses, this
// fails and names both, instead of the game quietly turning rAthena's item into Bifrost's.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import YAML from "yaml"

const root = path.resolve(import.meta.dirname, "../../..")
// The rAthena database the host copied out of its game image (server/locale/rathena-data.mjs), at RATHENA_REF.
const preRenewal = path.join(root, ".bifrost", "rathena", "db", "pre-re")
const files = ["item_db_equip.yml", "item_db_usable.yml", "item_db_etc.yml"]

const readBody = async file => YAML.parse(await readFile(file, "utf8"))?.Body ?? []

test("Bifrost's item ids are unique in its own table", async () => {
  const items = await readBody(path.join(root, "rathena", "db", "bifrost_item_db.yml"))
  const seen = new Map()
  for (const item of items) {
    assert.ok(!seen.has(item.Id), `${item.AegisName} and ${seen.get(item.Id)} share item id ${item.Id}`)
    seen.set(item.Id, item.AegisName)
  }
})

test("no Bifrost item shares an id with an item of rAthena's Pre-Renewal database", { skip: !files.every(file => existsSync(path.join(preRenewal, file))) && "no copy of rAthena's database in .bifrost/rathena (start a host once)" }, async () => {
  const rathena = new Map()
  for (const file of files) for (const item of await readBody(path.join(preRenewal, file))) rathena.set(item.Id, `${item.AegisName} (${file})`)
  const clashes = (await readBody(path.join(root, "rathena", "db", "bifrost_item_db.yml")))
    .filter(item => rathena.has(item.Id))
    .map(item => `${item.Id}: Bifrost's ${item.AegisName} replaces rAthena's ${rathena.get(item.Id)}`)
  assert.deepEqual(clashes, [], "move these Bifrost items to free ids")
})
