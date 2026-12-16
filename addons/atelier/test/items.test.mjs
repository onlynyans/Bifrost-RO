// The fork's own item text (addons/atelier/server/locale/items.mjs) through the upstream's reader (locale/items.mjs): a translation
// only fills a line the installed table left untranslated, and the fork's lines for the iRO client's table are there.
import assert from "node:assert/strict"
import { test } from "node:test"
import { itemTranslations } from "../../../server/locale/item-translations.mjs"
import { readItemInfo } from "../../../server/locale/items.mjs"
import { keptTranslation, replacesEnglish } from "../server/locale/items.mjs"

const korean = Buffer.from([0xb0, 0xed, 0xb4, 0xeb]).toString("latin1") // two Hangul syllables in CP949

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

test("the fork's translations are in the table, and a broken English line is replaced only where marked", () => {
  assert.equal(itemTranslations.get(13202)?.get(4), "Weight : 0.2      Property : Neutral")
  assert.ok(itemTranslations.get(100031)?.size > 5, "kRO's Booster Packs are translated")
  assert.equal(keptTranslation(itemTranslations, 25098, 10, "[Ninja<INFO]>alberta.gat"), "[Ninja]")
  assert.ok(replacesEnglish.get(25098)?.has(10))
  assert.equal(keptTranslation(itemTranslations, 13202, 4, "Weight : 0.2 Property : Neutral"), undefined, "an English line stays")
  assert.equal(keptTranslation(itemTranslations, 13202, 4, null), "Weight : 0.2      Property : Neutral")
})
