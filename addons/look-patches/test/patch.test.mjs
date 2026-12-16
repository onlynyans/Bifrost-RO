// Bifrost's look patches (addons/look-patches/server/make.mjs, addons/look-patches/server/server.mjs): a patch takes only the looks the host
// lacks, keeps its ids when made again, gets its own block of ids beside other patches, names its looks, and its
// costumes reach the look tables and the game server's import. The installs here are synthetic files, not game data.
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import YAML from "yaml"
import { openAssets } from "../../../server/assets.mjs"
import { buildEquipment } from "../../../server/locale/equipment.mjs"
import { withPatches } from "../server/assets.mjs"
import { addPatchLooks } from "../server/locale.mjs"
import { listPatches, makePatch, nameLook } from "../server/make.mjs"
import { serverItemsFile, writeServerItems } from "../server/server.mjs"

const accessories = "\uc545\uc138\uc0ac\ub9ac"
const robes = "\ub85c\ube0c"
const [male, female] = ["\ub0a8", "\uc5ec"]
const ui = "\uc720\uc800\uc778\ud130\ud398\uc774\uc2a4"

async function put(root, name, text = "x") {
  await mkdir(path.dirname(path.join(root, name)), { recursive: true })
  await writeFile(path.join(root, name), text)
}
const hat = (root, sprite, sex = male) => Promise.all(["spr", "act"].map(ext => put(root, `data/sprite/${accessories}/${sex}/${sex}_${sprite}.${ext}`, `${sprite}.${ext}`)))
const garment = (root, folder, exts = ["spr", "act"]) => Promise.all(exts.map(ext => put(root, `data/sprite/${robes}/${folder}/${male}/job_${male}.${ext}`, `${folder}.${ext}`)))

async function world(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "bifrost-patch-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const host = path.join(directory, "iro")
  await hat(host, "old_hat")
  return { directory, root: path.join(directory, "bifrost"), host }
}

const renewal = [
  { AegisName: "C_Lots_Braided_Hair", Name: "Costume Lots Braided Hair", Locations: { Costume_Head_Low: true } },
  { AegisName: "C_Wanderer_Curl_JBL", Name: "Costume Wanderer Curl (Jet Black)", Locations: { Costume_Head_Low: true } },
  { AegisName: "C_Nyar_JBL", Name: "Costume Nyar (Jet Black)", Locations: { Costume_Head_Top: true } },
]

test("a patch takes only the looks the host lacks, with their files, ids and costume rows", async t => {
  const { directory, root, host } = await world(t)
  const jro = path.join(directory, "jro")
  await hat(jro, "old_hat")
  await hat(jro, "c_lots_braided_hair")
  await hat(jro, "c_lots_braided_hair", female)
  await put(jro, `data/texture/${ui}/item/c_lots_braided_hair.bmp`)
  await garment(jro, "big_bag")
  const made = await makePatch({ root, name: "jro", from: jro, host, renewal, taken: new Set([100000]) })
  assert.deepEqual(made.looks.map(look => [look.kind, look.sprite, look.view, look.id, look.name, look.slots]), [
    ["headgear", "c_lots_braided_hair", 30001, 100001, "Costume Lots Braided Hair", ["low"]],
    ["garment", "big_bag", 30001, 100002, "Costume Big Bag", ["garment"]],
  ])
  assert.equal(made.copied, 7, "both sexes' sprites, the icon and the garment's two files")
  const looks = JSON.parse(await readFile(path.join(root, ".bifrost", "patch", "jro", "looks.json"), "utf8"))
  assert.equal(looks.accessories[30001], "_c_lots_braided_hair")
  assert.equal(looks.robes[30001], "big_bag")
  assert.equal(looks.icons[100001], "c_lots_braided_hair")
  assert.deepEqual(looks.items[0], {
    Id: 100001, AegisName: "Bifrost_jro_c_lots_braided_hair_100001", Name: "Costume Lots Braided Hair", Type: "Armor",
    ArmorLevel: 1, Weight: 0, Locations: { Costume_Head_Low: true }, Refineable: false, View: 30001,
  })

  // Made again with a new look: the old ones keep their ids.
  await hat(jro, "a_new_hat")
  const again = await makePatch({ root, name: "jro", from: jro, host, renewal })
  assert.deepEqual(again.looks.map(look => [look.sprite, look.view, look.id]), [["a_new_hat", 30002, 100000], ["c_lots_braided_hair", 30001, 100001], ["big_bag", 30001, 100002]])

  // A second patch gets the next block and leaves out what the first already offers.
  const kro = path.join(directory, "kro")
  await hat(kro, "c_lots_braided_hair")
  await hat(kro, "kro_only")
  const second = await makePatch({ root, name: "kro", from: kro, host, renewal })
  assert.deepEqual(second.looks.map(look => [look.sprite, look.view, look.id]), [["kro_only", 31001, 101000]])
  assert.deepEqual((await listPatches(root)).map(patch => [patch.name, patch.looks.block]), [["jro", 0], ["kro", 1]])

  // The host reads both after its own install, and the look tables gain their looks.
  const assets = await withPatches(await openAssets(host), (await listPatches(root)).map(patch => patch.folder))
  t.after(() => assets.close())
  assert.equal(String(await assets.read(`data/sprite/${accessories}/${male}/${male}_kro_only.spr`)), "kro_only.spr")
  assert.equal(String(await assets.read(`data/sprite/${robes}/big_bag/${male}/job_${male}.spr`)), "big_bag.spr")
  assert.equal(assets.patchLooks.items.length, 4)
  const names = new Set(assets.names())
  const catalog = { hasAsset: name => names.has(name.toLowerCase()) }
  const equipment = addPatchLooks(await buildEquipment({ read: async () => undefined, catalog, names }), assets, catalog, names)
  assert.equal(equipment.accessories[31001], "_kro_only")
  assert.equal(equipment.robes[30001], "big_bag")
})

test("the game server's import holds every patch's costumes, leaving out ids already taken", async t => {
  const { directory, root, host } = await world(t)
  const jro = path.join(directory, "jro")
  await hat(jro, "one_hat")
  await hat(jro, "two_hat")
  await makePatch({ root, name: "jro", from: jro, host, renewal })
  const messages = []
  const items = await writeServerItems({ root, taken: new Map([[100001, "Bifrost_New_Item (bifrost_item_db.yml)"]]), log: message => messages.push(message) })
  assert.deepEqual(items.map(item => item.Id), [100000])
  assert.match(messages[0], /item 100001.*Bifrost_New_Item/)
  const imported = YAML.parse(await readFile(serverItemsFile(root), "utf8"))
  assert.deepEqual(imported.Header, { Type: "ITEM_DB", Version: 3 })
  assert.deepEqual(imported.Body.map(item => item.Id), [100000])
})

test("looks are named after rAthena's Renewal item, or else after the sprite's file name", () => {
  const byAegis = new Map(renewal.map(item => [item.AegisName.toLowerCase(), item]))
  const colours = new Map([["jbl", "Jet Black"], ["om", "Brown"]])
  const name = (sprite, kind = "headgear") => nameLook({ kind, sprite, view: 30005 }, { renewal: byAegis, colours })
  assert.deepEqual(name("c_wanderer_curl_jbl"), { name: "Costume Wanderer Curl (Jet Black)", slots: ["low"] })
  assert.deepEqual(name("c_rocking_short_om"), { name: "Costume Rocking Short (Brown)", slots: ["low"] })
  assert.deepEqual(name("bar_death_circlet"), { name: "Costume Bar Death Circlet", slots: ["top"] })
  assert.deepEqual(name("c_wh_cat_eyes"), { name: "Costume Wh Cat Eyes", slots: ["mid"] })
  assert.deepEqual(name("\ucd95\uc81c\uba38\ub9ac\ub760"), { name: "Costume Headgear #30005", slots: ["top"] })
  assert.deepEqual(name("fluffywing", "garment"), { name: "Costume Fluffywing", slots: ["garment"] })
})

test("the host's names.json renames a patch's costumes and outlives making the patch again", async t => {
  const { directory, root, host } = await world(t)
  const jro = path.join(directory, "jro")
  await hat(jro, "c_usa_pis")
  await makePatch({ root, name: "jro", from: jro, host, renewal })
  const folder = path.join(root, ".bifrost", "patch", "jro")
  await writeFile(path.join(folder, "names.json"), JSON.stringify({ c_usa_pis: { name: "Costume Rabbit Hairpin", slots: ["mid"] } }))
  const [patch] = await listPatches(root)
  assert.deepEqual([patch.looks.items[0].Name, patch.looks.items[0].Locations], ["Costume Rabbit Hairpin", { Costume_Head_Mid: true }])
  const again = await makePatch({ root, name: "jro", from: jro, host, renewal })
  assert.equal(again.looks[0].name, "Costume Rabbit Hairpin")
  const assets = await withPatches(await openAssets(host), [folder])
  t.after(() => assets.close())
  assert.equal(assets.patchLooks.items[0].Name, "Costume Rabbit Hairpin")
})

test("names longer than rAthena keeps lose their bracket first, then their end", async () => {
  const { fitName } = await import("../server/names.mjs")
  assert.equal(fitName("Costume Ace of Diamonds in Mouth (Long Ranged Physical)"), "Costume Ace of Diamonds in Mouth")
  assert.equal(fitName("Costume Short Name (Red)"), "Costume Short Name (Red)")
  assert.equal(fitName(`Costume ${"x".repeat(60)}`).length, 49)
})

test("--palettes copies the named jobs' clothes colours the host lacks, and a remake keeps the choice", async t => {
  const { directory, root, host } = await world(t)
  const body = "몸"
  const guard = "가드"
  const jobs = {
    4066: { id: 4066, name: "Royal Guard", bodySprite: { male: `x/y/${male}/${guard}_${male}`, female: `x/y/${female}/${guard}_${female}` } },
    4: { id: 4, name: "Acolyte", bodySprite: { male: `x/y/${male}/acolyte_${male}` } },
  }
  await put(host, `data/palette/${body}/${guard}_${male}_1.pal`, "host")
  const jro = path.join(directory, "jro")
  await hat(jro, "a_hat")
  for (const file of [`${guard}_${male}_1`, `${guard}_${male}_2`, `${guard}_${female}_2`, `acolyte_${male}_2`]) await put(jro, `data/palette/${body}/${file}.pal`, file)
  const made = await makePatch({ root, name: "jro", from: jro, host, renewal, palettes: ["royal guard"], jobs })
  assert.equal(made.paletteFiles, 2, "Royal Guard's colours 2, not the host's 1 or the Acolyte's")
  const folder = path.join(root, ".bifrost", "patch", "jro")
  assert.equal(String(await readFile(path.join(folder, "data", "palette", body, `${guard}_${female}_2.pal`))), `${guard}_${female}_2`)
  const again = await makePatch({ root, name: "jro", from: jro, host, renewal, jobs })
  assert.deepEqual([again.palettes, again.paletteFiles], [["royal guard"], 2])
  const assets = await withPatches(await openAssets(host), [folder])
  t.after(() => assets.close())
  assert.equal(String(await assets.read(`data/palette/${body}/${guard}_${male}_2.pal`)), `${guard}_${male}_2`)
  assert.equal(String(await assets.read(`data/palette/${body}/${guard}_${male}_1.pal`)), "host")
})

test("a look an install cannot draw (motion files without pictures) is left for a later patch that can", async t => {
  const { directory, root, host } = await world(t)
  const jro = path.join(directory, "jro")
  await hat(jro, "fine_hat")
  await garment(jro, "pitaya_bag", ["act"])
  await put(jro, `data/sprite/${accessories}/${male}/${male}_half_hat.act`)
  const first = await makePatch({ root, name: "jro", from: jro, host, renewal })
  assert.deepEqual(first.looks.map(look => look.sprite), ["fine_hat"])
  const kro = path.join(directory, "kro")
  await hat(kro, "fine_hat")
  await garment(kro, "pitaya_bag")
  const second = await makePatch({ root, name: "kro", from: kro, host, renewal })
  assert.deepEqual(second.looks.map(look => [look.sprite, look.id]), [["pitaya_bag", 101000]])
  // jRO made again from the same install still leaves it to kRO: no costume twice.
  const again = await makePatch({ root, name: "jro", from: jro, host, renewal })
  assert.deepEqual(again.looks.map(look => look.sprite), ["fine_hat"])
})

test("a look is named after rAthena's item with an original item id, or else the original client's English name", () => {
  const byId = new Map([[20206, { Id: 20206, Name: "Costume Chicken Hat", Type: "Armor", Locations: { Costume_Head_Top: true } }], [1101, { Id: 1101, Name: "Sword", Type: "Weapon" }]])
  const look = (sprite, items) => ({ kind: "headgear", sprite, view: 31005, origin: { file: sprite, view: 1296, items } })
  const korean = "\uaf2c\uaf2c\ub2ed\ubaa8\uc7901"
  assert.deepEqual(nameLook(look(korean, [{ id: 1101, name: "Sword" }, { id: 20206, name: null }]), { renewal: new Map(), byId, colours: new Map() }), { name: "Costume Chicken Hat", slots: ["top"] })
  assert.deepEqual(nameLook(look(korean, [{ id: 99999, name: "Costume Waltz of Flowers" }]), { renewal: new Map(), byId, colours: new Map() }), { name: "Costume Waltz of Flowers", slots: ["top"] })
  assert.deepEqual(nameLook(look(korean, []), { renewal: new Map(), byId, colours: new Map() }), { name: "Costume Headgear #31005", slots: ["top"] })
})

test("a host palette made for an older drawing of its body is replaced by one that fits, and only then", async t => {
  const { directory, root, host } = await world(t)
  const body = "몸", bodies = "인간족/몸통", stem = `무희_${female}`
  const colours = seed => Buffer.from(Array.from({ length: 1024 }, (_, i) => (i * seed + 7) % 251))
  const own = colours(3)
  // An SPR 2.1 header, some picture bytes, then the sprite's own palette.
  const sprite = Buffer.concat([Buffer.from([0x53, 0x50, 0x01, 0x02]), Buffer.alloc(16), own])
  const dyed = Buffer.from(own); for (let i = 0; i < 40; i++) dyed[i] = 255 - dyed[i]
  await put(host, `data/sprite/${bodies}/${female}/${stem}.spr`, sprite)
  await put(host, `data/palette/${body}/${stem}_2.pal`, colours(5))
  await put(host, `data/palette/${body}/${stem}_3.pal`, dyed)
  const kro = path.join(directory, "kro")
  await hat(kro, "a_hat")
  await put(kro, `data/palette/${body}/${stem}_2.pal`, dyed)
  await put(kro, `data/palette/${body}/${stem}_3.pal`, colours(9))
  const { paletteFit } = await import("../server/make.mjs")
  assert.ok(paletteFit(sprite, dyed) >= 240 && paletteFit(sprite, colours(5)) < 32)
  const made = await makePatch({ root, name: "kro", from: kro, host, renewal })
  assert.deepEqual(made.replaces, [`data/palette/${body}/${stem}_2.pal`], "the host's 3 already fits, so it stays")
  const assets = await withPatches(await openAssets(host), [path.join(root, ".bifrost", "patch", "kro")])
  t.after(() => assets.close())
  assert.deepEqual(Buffer.from(await assets.read(`data/palette/${body}/${stem}_2.pal`)), dyed)
  assert.deepEqual(Buffer.from(await assets.read(`data/palette/${body}/${stem}_3.pal`)), dyed)
})

test("a patch copies hairstyles the host lacks with their hair colours, once across patches", async t => {
  const { directory, root, host } = await world(t)
  const heads = "인간족/머리통", hair = "머리"
  const head = (where, n, sex, exts = ["spr", "act"]) => Promise.all(exts.map(ext => put(where, `data/sprite/${heads}/${sex}/${n}_${sex}.${ext}`, `${n}.${ext}`)))
  await head(host, 42, male)
  const kro = path.join(directory, "kro")
  await hat(kro, "a_hat")
  await head(kro, 42, male)
  await head(kro, 43, male)
  await head(kro, 43, female)
  await head(kro, 44, female, ["act"])
  for (const c of [0, 1]) await put(kro, `data/palette/${hair}/${hair}43_${male}_${c}.pal`, `colour ${c}`)
  const made = await makePatch({ root, name: "kro", from: kro, host, renewal })
  assert.deepEqual(made.hairstyles, { male: [43], female: [43] }, "42 the host has, 44 has no picture")
  assert.equal(made.hairFiles, 6)
  const assets = await withPatches(await openAssets(host), [path.join(root, ".bifrost", "patch", "kro")])
  t.after(() => assets.close())
  assert.equal(String(await assets.read(`data/palette/${hair}/${hair}43_${male}_1.pal`)), "colour 1")
  const other = path.join(directory, "other")
  await hat(other, "b_hat")
  await head(other, 43, male)
  const second = await makePatch({ root, name: "other", from: other, host, renewal })
  assert.deepEqual(second.hairstyles, { male: [], female: [] })
})

test("choose.json leaves costumes and hairstyles out, keeps their ids, and outlives making the patch again", async t => {
  const { directory, root, host } = await world(t)
  const heads = "인간족/머리통"
  const kro = path.join(directory, "kro")
  for (const sprite of ["one_hat", "two_hat", "three_hat"]) await hat(kro, sprite)
  for (const ext of ["spr", "act"]) await put(kro, `data/sprite/${heads}/${male}/43_${male}.${ext}`, `43.${ext}`)
  const made = await makePatch({ root, name: "kro", from: kro, host, renewal })
  const idOf = sprite => made.looks.find(look => look.sprite === sprite).id
  const folder = path.join(root, ".bifrost", "patch", "kro")
  await writeFile(path.join(folder, "choose.json"), JSON.stringify({ skip: ["two_hat", "hairstyle 43"] }))
  let [patch] = await listPatches(root)
  assert.deepEqual(patch.looks.looks.map(look => look.sprite), ["one_hat", "three_hat"])
  assert.deepEqual(patch.looks.items.map(item => item.Id), [idOf("one_hat"), idOf("three_hat")])
  assert.equal(patch.raw.items.length, 3, "the raw patch still holds every look")
  assert.deepEqual(patch.looks.hairstyles.male, [])
  const assets = await withPatches(await openAssets(host), [folder])
  t.after(() => assets.close())
  assert.equal(await assets.read(`data/sprite/${heads}/${male}/43_${male}.spr`), undefined, "a left-out hairstyle is not served")
  assert.deepEqual(Object.values(assets.patchLooks.accessories).sort(), ["_one_hat", "_three_hat"])
  // only narrows the list; made again, the file stays and a costume taken back has its old id.
  await writeFile(path.join(folder, "choose.json"), JSON.stringify({ only: ["three_hat", "two_hat"], skip: ["three_hat"] }))
  ;[patch] = await listPatches(root)
  assert.deepEqual(patch.looks.looks.map(look => look.sprite), ["two_hat"])
  const again = await makePatch({ root, name: "kro", from: kro, host, renewal })
  assert.equal(again.looks.find(look => look.sprite === "two_hat").id, idOf("two_hat"))
  assert.match(await readFile(path.join(folder, "choose.json"), "utf8"), /three_hat/)
})

test("the id record gives every look its ids back after patches are deleted and made again in another order", async t => {
  const { directory, root, host } = await world(t)
  const jro = path.join(directory, "jro")
  const kro = path.join(directory, "kro")
  for (const sprite of ["shared_hat", "jro_hat"]) await hat(jro, sprite)
  for (const sprite of ["shared_hat", "kro_hat"]) await hat(kro, sprite)
  await garment(kro, "kro_cape")
  const ids = made => Object.fromEntries(made.looks.map(look => [look.sprite, [look.id, look.view]]))
  const first = { ...ids(await makePatch({ root, name: "jro", from: jro, host, renewal })), ...ids(await makePatch({ root, name: "kro", from: kro, host, renewal })) }
  await rm(path.join(root, ".bifrost", "patch"), { recursive: true, force: true })
  // kRO first this time: it takes the shared look (jRO's before) with its jRO ids, and keeps its own block.
  const kroAgain = await makePatch({ root, name: "kro", from: kro, host, renewal })
  assert.equal(kroAgain.block, 1)
  assert.deepEqual(ids(kroAgain), { shared_hat: first.shared_hat, kro_hat: first.kro_hat, kro_cape: first.kro_cape })
  const jroAgain = await makePatch({ root, name: "jro", from: jro, host, renewal })
  assert.deepEqual([jroAgain.block, ids(jroAgain)], [0, { jro_hat: first.jro_hat }])
  // A new patch gets a block and ids no one ever held.
  const other = path.join(directory, "other")
  await hat(other, "new_hat")
  const third = await makePatch({ root, name: "other", from: other, host, renewal })
  assert.deepEqual([third.block, third.looks[0].id], [2, 102000])
})
