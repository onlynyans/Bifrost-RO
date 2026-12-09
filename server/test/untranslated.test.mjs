import assert from "node:assert/strict"
import { test } from "node:test"
import { openAssets } from "../assets.mjs"
import { itemTranslations } from "../locale/item-translations.mjs"
import { readItemInfo } from "../locale/items.mjs"
import { questTranslations } from "../locale/quest-translations.mjs"
import { readQuestInfo, untranslated } from "../locale/quests.mjs"
import { clientLine } from "../locale/util.mjs"

const bytes = (...values) => Buffer.from(values).toString("latin1")
const korean = Buffer.from([0xb0, 0xed, 0xb4, 0xeb]).toString("latin1") // two Hangul syllables in CP949

test("single symbol bytes in front of English are dropped, not mistaken for Hangul", () => {
  assert.equal(clientLine(`${bytes(0x95)}Prevents ^663399Confusion^000000 status.`), "*Prevents Confusion status.")
  // 0x81 is undefined in Windows-1252 and used to turn the next letter into a Hangul syllable.
  assert.equal(clientLine(`${bytes(0x81)}Prevents ^663399Confusion^000000 status.`), "Prevents Confusion status.")
  assert.equal(clientLine(`The elephant${bytes(0x92)}s nose is long`), "The elephant's nose is long")
})

test("punctuation pairs and UTF-8 ellipses survive", () => {
  assert.equal(clientLine(`Once upon a time${bytes(0xa1, 0xa6)}`), "Once upon a time...")
  assert.equal(clientLine(`Once upon a time${bytes(0xe2, 0x80, 0xa6)}`), "Once upon a time...")
})

test("real Korean text is still refused so that a translation has to be supplied", () => {
  assert.equal(clientLine(korean), null)
  assert.equal(clientLine(`Shadowdecon 50${bytes(0xb0, 0xb3)}`), null)
})

test("every translation is plain English", () => {
  const lines = [...itemTranslations.values()].flatMap(map => [...map.values()]).filter(Boolean)
  lines.push(...questTranslations.values())
  assert.ok(lines.length > 100)
  for (const line of lines) assert.match(line, /^[\x20-\x7e]+$/, line)
})

test("a translation fills only an untranslated line, so another install's English text stays", () => {
  // The same id and line number hold other text in ROenglishRE's table and in the iRO client's own table.
  const id = 999_991
  itemTranslations.set(id, new Map([[0, "Wrong text from another table."], [1, "A translated line."]]))
  try {
    const lua = Buffer.concat([
      Buffer.from(`tbl = { [${id}] = { identifiedDisplayName = "Test", identifiedDescriptionName = { "Already English.", "`),
      Buffer.from(korean, "latin1"),
      Buffer.from('" } } }\n'),
    ])
    const items = readItemInfo(lua)
    assert.deepEqual(items.get(id).description, ["Already English.", "A translated line."])
    assert.deepEqual(items.dropped.ids, [])
  } finally {
    itemTranslations.delete(id)
  }
})

test("the installed client tables have no untranslated item or quest line left", { skip: !process.env.BIFROST_GAME_ASSETS }, async t => {
  const assets = await openAssets(process.env.BIFROST_GAME_ASSETS)
  t.after(() => assets.close())
  const items = readItemInfo(await assets.read("systemen/luafiles514/iteminfo.lua"))
  assert.deepEqual(items.dropped.ids, [])
  readQuestInfo(await assets.read("systemen/ongoingquests.lub"))
  assert.deepEqual(untranslated, [])
})
