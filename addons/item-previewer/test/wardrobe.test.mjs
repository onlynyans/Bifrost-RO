// The previewer's wardrobe (wardrobe.mjs): saved outfits and favourites kept in a storage like localStorage, and a
// page that keeps working when storage is refused.
import assert from "node:assert/strict"
import test from "node:test"
import { openWardrobe } from "../web/wardrobe.mjs"

const memory = () => {
  const items = new Map()
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)) }
}

test("keeps outfits, newest first, with the look and not the view", () => {
  const storage = memory()
  const wardrobe = openWardrobe(storage)
  wardrobe.saveOutfit("  Knight  ", { sex: "Male", job: 7, hair: 3, hairColor: 2, clothesColor: 1, headTop: 17, headMid: 0, headBottom: 0, robe: 1, weapon: 1101, shield: 2101, direction: 4, zoom: 2 })
  wardrobe.saveOutfit("Priest", { sex: "Female", job: 8, hair: 1, hairColor: 0, clothesColor: 0, headTop: 0, headMid: 0, headBottom: 0, robe: 0, weapon: 0, shield: 0 })
  const again = openWardrobe(storage)
  assert.deepEqual(again.outfits().map(outfit => outfit.name), ["Priest", "Knight"])
  assert.equal(again.outfits()[1].look.weapon, 1101)
  assert.equal(again.outfits()[1].look.direction, undefined, "the facing is not part of an outfit")
  again.deleteOutfit(0)
  assert.deepEqual(openWardrobe(storage).outfits().map(outfit => outfit.name), ["Knight"])
})

test("keeps favourites per slot and piece", () => {
  const storage = memory()
  const wardrobe = openWardrobe(storage)
  assert.equal(wardrobe.toggleFavourite("headTop", "item 5105"), true)
  assert.equal(openWardrobe(storage).isFavourite("headTop", "item 5105"), true)
  assert.equal(openWardrobe(storage).isFavourite("headMid", "item 5105"), false)
  assert.equal(openWardrobe(storage).toggleFavourite("headTop", "item 5105"), false)
  assert.equal(openWardrobe(storage).isFavourite("headTop", "item 5105"), false)
})

test("works without storage, and ignores broken saved data", () => {
  const refusing = { getItem: () => { throw new Error("refused") }, setItem: () => { throw new Error("refused") } }
  const wardrobe = openWardrobe(refusing)
  wardrobe.saveOutfit("Kept until the page closes", { sex: "Male", job: 0 })
  assert.equal(wardrobe.outfits().length, 1)
  const broken = memory()
  broken.setItem("bifrost.previewer.wardrobe", "{not json")
  assert.deepEqual(openWardrobe(broken).outfits(), [])
})
