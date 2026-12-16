// Bifrost's look patches: the headgear and garment looks another Ragnarok install has (jRO, an older kRO, an
// unencrypted custom server) and the host's own install lacks, copied into .bifrost/patch/<name>/ and offered as
// look-only costumes. Everything is worked out here, on the host: which looks are new, their names, their look
// ids and item ids. Nothing of it is committed; the game files stay on the host (AGENTS.md), and the host sends
// them to players like any other game file. This is Bifrost's own; the original game has no such patches.
//
// A patch folder holds data/... (the copied sprites and icons), the host's own names.json (addons/look-patches/server/names.mjs)
// and looks.json:
//   { name, source, block, accessories: { view: "_sprite" }, robes: { view: folder }, icons: { itemId: resource },
//     items: [rAthena item rows], palettes: [job names whose clothes colours it copies], paletteFiles: n,
//     replaces: [the host's palette files it replaces, because they do not fit the host's own body sprites],
//     hairstyles: { male: [numbers], female: [numbers] } (hairstyles the host lacks, with their hair colours), hairFiles: n,
//     layerEntries: n (how many of the client's headgear layer entries layer-priority.json holds; addons/look-patches/server/layers.mjs),
//     looks: [{ kind, sprite, view, id, name, slots, origin: { file, view, items: [{ id, name }] } }] }
// `origin` is where a look came from: its file name and look id in the other install, and that install's items that
// wear it (their ids and, where the install has English item tables, their names).
// addons/look-patches/server/assets.mjs reads the files after the host's install, addons/look-patches/server/locale.mjs adds the looks and
// items to the English text tables, and addons/look-patches/server/server.mjs hands the items to the game server. The rest of
// Bifrost reaches patches only through those three.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { openAssets } from "../../../server/assets.mjs"
import { buildEquipment } from "../../../server/locale/equipment.mjs"
import { loadLua } from "../../../server/lua/index.mjs"
import { readNamedLayers, layersFile } from "./layers.mjs"
import { applyChoices, applyNames, choicesFile, fitName, namesFile, readChoices, readNames } from "./names.mjs"

// The game's folder names, spelled with escapes as the text audit asks: accessories, robes, male, female and the
// interface folder.
const accessories = "\uc545\uc138\uc0ac\ub9ac"
const robes = "\ub85c\ube0c"
const sexes = ["\ub0a8", "\uc5ec"]
const ui = "\uc720\uc800\uc778\ud130\ud398\uc774\uc2a4"
// The clothes palette folder ("body"): a job's colours are data/palette/<body>/<its body sprite's file>_<n>.pal,
// as client/render/look.mjs looks them up.
const bodyPalettes = "\ubab8"
// The human heads' folder (a hairstyle is data/sprite/<heads>/<sex>/<n>_<sex>) and the hair palette folder (its
// colours are data/palette/<hair>/<hair><n>_<sex>_<colour>.pal), as client/render/look.mjs looks them up.
const humanHeads = "\uc778\uac04\uc871/\uba38\ub9ac\ud1b5"
const hairPalettes = "\uba38\ub9ac"
// The human job bodies' folder, whose sprites the clothes palettes recolour.
const humanBodies = "\uc778\uac04\uc871/\ubab8\ud1b5"

// Each patch takes one block of ids, the nth patch the nth block: item ids from 100000 (far from Bifrost's own
// items at 32101 and up and from the ids Gravity gives official items) and look ids from 30001 (far above the
// iRO client's, 2895 headgear and 333 garments in the Oct 2026 client). Look ids travel as 16-bit numbers, so
// there is room for 35 blocks.
const blockSize = 1000
const firstItem = 100000
const firstLook = 30001
const lastLook = 65535

/**
 * The host's lasting record of patch ids (.bifrost/patch-ids.json), kept outside the patch folders so it survives
 * deleting one: which block each patch name holds, and the item id and look id every look was ever given, by
 * "<kind>|<sprite>". A look made again, by any patch and in any order, gets its recorded ids back, so a character's
 * costume never turns into another; ids and blocks once given are never given to anything else.
 */
export const idRecordFile = root => path.join(root, ".bifrost", "patch-ids.json")

async function readIdRecord(root) {
  const record = await readFile(idRecordFile(root), "utf8").then(JSON.parse).catch(() => ({}))
  return { patches: record.patches ?? {}, looks: record.looks ?? {} }
}

const lookKey = look => `${look.kind}|${String(look.sprite).toLowerCase()}`

// Adds a patch's block and looks to the record, keeping whatever the record already holds.
function recordPatch(record, name, looks) {
  if (looks.block !== undefined) record.patches[name] ??= { block: looks.block }
  for (const look of looks.looks ?? []) record.looks[lookKey(look)] ??= { id: look.id, view: look.view, patch: name }
}

/** Where the host keeps its patches. */
export const patchRoot = root => path.join(root, ".bifrost", "patch")

/**
 * Every patch folder the host has made (each with a looks.json), by name: `looks` as the host uses it (the host's
 * names.json and choose.json applied), and `raw` with every look it holds, names applied, for working out which
 * looks, ids and blocks are taken.
 */
export async function listPatches(root) {
  const folders = await readdir(patchRoot(root), { withFileTypes: true }).catch(() => [])
  const patches = []
  for (const entry of folders) {
    if (!entry.isDirectory()) continue
    const folder = path.join(patchRoot(root), entry.name)
    const looks = await readFile(path.join(folder, "looks.json"), "utf8").then(JSON.parse).catch(() => undefined)
    if (!looks) continue
    const raw = applyNames(looks, await readNames(folder))
    patches.push({ name: entry.name, folder, raw, looks: applyChoices(raw, await readChoices(folder)) })
  }
  return patches.sort((a, b) => (a.raw.block ?? 0) - (b.raw.block ?? 0))
}

// The headgear sprite names (without the sex prefix) and garment folders in a set of file names.
// With `drawable`, only sprites the install can draw count: a picture file (.spr) with its motion file (.act) beside
// it. An install that never finished patching can hold a look's .act files alone, which draw nothing.
function looksIn(names, { drawable = false } = {}) {
  const headgear = new Set()
  const garments = new Set()
  const all = drawable ? new Set(names) : undefined
  const prefixes = sexes.map(sex => `data/sprite/${accessories}/${sex}/${sex}_`)
  const robePrefix = `data/sprite/${robes}/`
  for (const name of names) {
    if (!name.endsWith(".spr") || (all && !all.has(`${name.slice(0, -4)}.act`))) continue
    const prefix = prefixes.find(start => name.startsWith(start))
    if (prefix) headgear.add(name.slice(prefix.length, -4))
    else if (name.startsWith(robePrefix)) garments.add(name.slice(robePrefix.length).split("/")[0])
  }
  return { headgear, garments }
}

// What the colour codes at the end of sprite names mean ("_lpp" Light Purple), learnt from rAthena's Renewal
// items, whose names give the colour in brackets. A code counts only when one colour names more than half of its
// items and the code is never a word of an item's name, so an ordinary word ("_hat") or a code that means many
// colours ("_tw") is left as it is.
function colourCodes(renewal) {
  const words = new Set(renewal.flatMap(item => String(item.Name ?? "").toLowerCase().split(/[^a-z]+/)))
  const counts = new Map()
  for (const item of renewal) {
    const code = /_([a-z]{2,3})$/i.exec(item.AegisName ?? "")?.[1]?.toLowerCase()
    const colour = /\(([^)]+)\)\s*$/.exec(item.Name ?? "")?.[1]
    if (!code || !colour || words.has(code)) continue
    if (!counts.has(code)) counts.set(code, new Map())
    counts.get(code).set(colour, (counts.get(code).get(colour) ?? 0) + 1)
  }
  const codes = new Map()
  for (const [code, colours] of counts) {
    const ranked = [...colours].sort((a, b) => b[1] - a[1])
    const total = ranked.reduce((sum, [, count]) => sum + count, 0)
    if (ranked[0][1] >= 2 && ranked[0][1] * 2 > total) codes.set(code, ranked[0][0])
  }
  return codes
}

const titleWord = word => (/^\d/.test(word) ? word : word[0].toUpperCase() + word.slice(1))

/**
 * A look's English name and slots, from the first of: rAthena's item with the same id as one of the other install's
 * items that wear it (`byId`), rAthena's Renewal item with the sprite's name (`renewal`, by aegis name), the other
 * install's own English item name (`origin`), the sprite's file name ("c_wanderer_curl_jbl" is "Costume Wanderer
 * Curl (Jet Black)"), or a plain numbered name for a sprite named in Korean. The slot is rAthena's where it has
 * the item, else guessed from the words of the name.
 */
export function nameLook({ kind, sprite, view, origin }, { renewal, byId = new Map(), colours }) {
  const key = sprite.toLowerCase()
  const match = (origin?.items ?? []).map(item => byId.get(item.id)).find(item => item && String(item.Type).toLowerCase() === "armor")
    ?? renewal.get(key) ?? renewal.get(key.replace(/^c_/, "")) ?? renewal.get(`c_${key}`)
  const english = (origin?.items ?? []).map(item => item.name).filter(name => typeof name === "string" && /^[\x20-\x7e]+$/.test(name) && name.trim())
  const ownName = english.find(name => /costume/i.test(name)) ?? english[0]
  const costumeSlots = locations => {
    const keys = Object.keys(locations ?? {}).join(" ")
    return ["top", "mid", "low"].filter(slot => new RegExp(`Head_${slot === "low" ? "Low" : slot === "mid" ? "Mid" : "Top"}`).test(keys))
  }
  const guess = guessSlot(`${key} ${(ownName ?? "").toLowerCase()}`)
  const slots = kind === "garment" ? ["garment"] : (match && costumeSlots(match.Locations).length ? costumeSlots(match.Locations) : [guess])
  const costume = name => `Costume ${String(name).replace(/^Costume:?\s*/i, "").replace(/[\u2018\u2019]/g, "'").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim()}`
  if (match && costume(match.Name) !== "Costume ") return { name: costume(match.Name), slots }
  if (ownName && costume(ownName) !== "Costume ") return { name: costume(ownName), slots }
  if (/[^\x20-\x7e]/.test(sprite)) return { name: `Costume ${kind === "garment" ? "Garment" : "Headgear"} #${view}`, slots }
  const words = key.replace(/^c_/, "").split(/[_\s]+/).filter(Boolean)
  const colour = words.length > 1 && colours.get(words.at(-1))
  if (colour) words.pop()
  return { name: `Costume ${words.map(titleWord).join(" ")}${colour ? ` (${colour})` : ""}`, slots }
}

// The other install's item tables, English first (an English patch's System tables), then its own.
const itemTables = ["systemen/luafiles514/iteminfo.lua", "systemen/iteminfo.lua", "system/luafiles514/iteminfo.lua", "system/iteminfo.lua", "system/iteminfo.lub", "data/luafiles514/lua files/datainfo/iteminfo.lub"]

/**
 * Where each look of an install came from, by sprite (lower case): its look id in that install's own tables and the
 * install's items that wear it ({ id, name }; names only where they are English). Items rAthena knows as anything
 * but armor (`byId`) are left out, since a weapon's look number is counted apart from headgear's.
 */
export async function readOrigins(source, names, byId = new Map()) {
  const all = new Set(names)
  const read = name => source.read(name).catch(() => undefined)
  const equipment = await buildEquipment({ read, catalog: { hasAsset: name => all.has(name.toLowerCase()) }, names })
  const looks = new Map()
  for (const [view, name] of Object.entries(equipment.accessories)) looks.set(`headgear|${name.slice(1).toLowerCase()}`, { view: Number(view), items: [] })
  for (const [view, folder] of Object.entries(equipment.robes)) looks.set(`garment|${folder.toLowerCase()}`, { view: Number(view), items: [] })
  const byView = { headgear: new Map(), garment: new Map() }
  for (const [key, origin] of looks) byView[key.split("|")[0]].set(origin.view, origin)
  const seen = new Set()
  for (const file of itemTables) {
    const bytes = all.has(file) ? await read(file) : undefined
    if (!bytes) continue
    let table
    try { table = loadLua(bytes, { decode: raw => Buffer.from(raw).toString("utf8") }).get("tbl") } catch { continue }
    if (!table?.entries) continue
    for (const [id, entry] of table.entries()) {
      if (typeof id !== "number" || !entry?.get || seen.has(id)) continue
      const view = entry.get("ClassNum")
      if (typeof view !== "number" || !view) continue
      const known = byId.get(id)
      if (known && String(known.Type).toLowerCase() !== "armor") continue
      const name = entry.get("identifiedDisplayName")
      for (const kind of ["headgear", "garment"]) {
        const origin = byView[kind].get(view)
        if (!origin) continue
        // Garments and headgear share item look numbers; rAthena's locations tell them apart where it knows the item.
        const locations = Object.keys(known?.Locations ?? {}).join(" ")
        if (known && (kind === "garment") !== /Garment/.test(locations)) continue
        origin.items.push({ id, name: typeof name === "string" && /^[\x20-\x7e]+$/.test(name) ? name : null })
        seen.add(id)
      }
    }
  }
  return looks
}

// Which headgear slot a look most likely sits in, by the words of its name. A wrong guess changes which other
// headgear it blocks, not how it is drawn.
function guessSlot(name) {
  if (/eye|glass|mask|monocle/.test(name)) return "mid"
  if (/mouth|scarf|muffler|aura|pendant|rose|hair|curl|wave|short|braid|tail|pony|beard|pipe/.test(name)) return "low"
  return "top"
}

const locationKeys = { top: "Costume_Head_Top", mid: "Costume_Head_Mid", low: "Costume_Head_Low", garment: "Costume_Garment" }

/** A look's costume row in rAthena's item database form (ITEM_DB version 3), with no stats. */
export function costumeRow({ id, view, name, slots, patch, sprite }) {
  const stem = sprite.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || String(view)
  return {
    Id: id,
    AegisName: `Bifrost_${patch}_${stem}_${id}`.slice(0, 50),
    Name: fitName(name),
    Type: "Armor",
    ArmorLevel: 1,
    Weight: 0,
    Locations: Object.fromEntries(slots.map(slot => [locationKeys[slot], true])),
    Refineable: false,
    View: view,
  }
}

// The files one look needs from the install: its sprites (male and female; a garment's folder holds one per job),
// only where both the .spr and the .act are there, and its inventory and collection pictures.
function filesFor(look, names, all) {
  const paired = stem => all.has(`${stem}.spr`) && all.has(`${stem}.act`)
  const files = look.kind === "headgear"
    ? sexes.map(sex => `data/sprite/${accessories}/${sex}/${sex}_${look.sprite}`).filter(paired).flatMap(stem => [`${stem}.spr`, `${stem}.act`])
    : names.filter(name => name.startsWith(`data/sprite/${robes}/${look.sprite}/`) && /[.](spr|act)$/.test(name) && paired(name.slice(0, -4)))
  files.push(`data/texture/${ui}/item/${look.sprite}.bmp`, `data/texture/${ui}/collection/${look.sprite}.bmp`)
  return files
}

/**
 * How many of a body sprite's 256 colours `palette` leaves as they are. A dye recolours only the clothes, so a
 * palette made for the sprite keeps most of its colours, and one made for an older drawing of it keeps almost none.
 * The sprite's own palette is its last 1024 bytes (SPR 1.1 and later); undefined without one.
 */
export function paletteFit(sprite, palette) {
  if (!sprite || !palette || palette.length < 1024 || sprite.length < 1030 || sprite[0] !== 0x53 || sprite[1] !== 0x50 || sprite[2] + (sprite[3] << 8) < 0x101) return undefined
  const own = sprite.subarray(sprite.length - 1024)
  let kept = 0
  for (let i = 0; i < 1024; i += 4) if (own[i] === palette[i] && own[i + 1] === palette[i + 1] && own[i + 2] === palette[i + 2]) kept++
  return kept
}

/**
 * The clothes palette stems ("<body sprite file>") of the jobs whose names contain one of `wanted` (case aside),
 * from the host's job table (.bifrost/locale/en/jobs.json): "Royal Guard" takes every Royal Guard body, the
 * gryphon and lion ones too.
 */
export function paletteStems(jobs, wanted) {
  const stems = new Set()
  const terms = wanted.map(term => term.trim().toLowerCase()).filter(Boolean)
  for (const job of Object.values(jobs ?? {})) {
    if (!terms.some(term => String(job.name ?? "").toLowerCase().includes(term))) continue
    for (const body of Object.values(job.bodySprite ?? {})) if (typeof body === "string") stems.add(body.slice(body.lastIndexOf("/") + 1))
  }
  return stems
}

/**
 * Makes (or remakes) the patch `name` from the install at `from`. The host's own install (`host`, a folder) and
 * the host's other patches decide which looks are new. `renewal` is rAthena's Renewal equipment database (for
 * names), `taken` the item ids already used (rAthena's database and Bifrost's item table). A look the patch had
 * before keeps its look id and item id, so characters keep what they own. `palettes` names jobs whose clothes
 * colours the patch copies where the host lacks them (`jobs` is the host's job table); without it a remake keeps the
 * patch's earlier choice.
 */
export async function makePatch({ root, name, from, host, renewal = [], taken = new Set(), palettes, jobs = {}, log = () => {} }) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`A patch name is lower-case letters, digits and dashes: ${name}`)
  const folder = path.join(patchRoot(root), name)
  const others = (await listPatches(root)).filter(patch => patch.name !== name)
  const previous = await readFile(path.join(folder, "looks.json"), "utf8").then(JSON.parse).catch(() => undefined)

  const hostAssets = await openAssets(host)
  const hostNames = [...hostAssets.names()]
  const have = looksIn(hostNames)
  const hostPalettes = new Set(hostNames.filter(file => file.startsWith(`data/palette/${bodyPalettes}/`)))
  for (const patch of others) {
    for (const sprite of Object.values(patch.raw.accessories ?? {})) have.headgear.add(sprite.replace(/^_/, ""))
    for (const folderName of Object.values(patch.raw.robes ?? {})) have.garments.add(folderName)
  }

  const source = await openAssets(from, { log })
  try {
    const names = [...source.names()]
    const all = new Set(names)
    const offered = looksIn(names, { drawable: true })
    const fresh = [
      ...[...offered.headgear].filter(sprite => !have.headgear.has(sprite)).sort().map(sprite => ({ kind: "headgear", sprite })),
      ...[...offered.garments].filter(sprite => !have.garments.has(sprite)).sort().map(sprite => ({ kind: "garment", sprite })),
    ]

    // The lasting id record, filled in first from every patch the host has, so patches made before it existed count.
    const record = await readIdRecord(root)
    for (const patch of others) recordPatch(record, patch.name, patch.raw)
    if (previous) recordPatch(record, name, previous)
    // The patch's block: the one recorded for its name, or the first one no other name holds.
    const usedBlocks = new Set([...others.map(patch => patch.raw.block), ...Object.entries(record.patches).filter(([owner]) => owner !== name).map(([, held]) => held.block)])
    let block = record.patches[name]?.block ?? previous?.block
    if (block === undefined || usedBlocks.has(block)) for (block = 0; usedBlocks.has(block); block++);
    if (firstLook + (block + 1) * blockSize - 1 > lastLook) throw new Error("There is no room for another patch: every block of look ids is taken.")
    const byAegis = new Map(renewal.map(item => [String(item.AegisName).toLowerCase(), item]))
    const byId = new Map(renewal.map(item => [item.Id, item]))
    const origins = await readOrigins(source, names, byId)
    const colours = colourCodes(renewal)
    // Every look keeps the ids the record gave it, whichever patch it was in; nothing reuses a recorded id.
    const keep = new Map(Object.entries(record.looks))
    const usedIds = new Set([...taken, ...others.flatMap(patch => (patch.raw.items ?? []).map(item => item.Id))])
    const usedViews = { headgear: new Set(), garment: new Set() }
    for (const [key, held] of keep) {
      usedIds.add(held.id)
      usedViews[key.split("|")[0]]?.add(held.view)
    }
    const nextId = () => {
      for (let id = firstItem + block * blockSize; id < firstItem + (block + 1) * blockSize; id++) if (!usedIds.has(id)) return usedIds.add(id), id
      throw new Error(`Patch ${name} has more looks than its block of ${blockSize} item ids.`)
    }
    const nextView = kind => {
      for (let view = firstLook + block * blockSize; view < firstLook + (block + 1) * blockSize; view++) if (!usedViews[kind].has(view)) return usedViews[kind].add(view), view
      throw new Error(`Patch ${name} has more ${kind} looks than its block of ${blockSize} look ids.`)
    }

    // The host's own files (names.json, choose.json) outlive the remake.
    const own = await Promise.all([namesFile(folder), choicesFile(folder)].map(async file => [file, await readFile(file, "utf8").catch(() => undefined)]))
    await rm(folder, { recursive: true, force: true })
    for (const [file, text] of own) {
      if (text === undefined) continue
      await mkdir(folder, { recursive: true })
      await writeFile(file, text)
    }
    const looks = []
    const usedNames = new Set()
    const result = { name, source: path.resolve(from), block, accessories: {}, robes: {}, icons: {}, looks, items: [] }
    let copied = 0
    for (const look of fresh) {
      const known = keep.get(lookKey(look))
      let drawn = false
      let icon = false
      for (const file of filesFor(look, names, all)) {
        const bytes = await source.read(file).catch(() => undefined)
        if (!bytes) continue
        const target = path.join(folder, ...file.split("/"))
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, bytes)
        copied++
        if (file.endsWith(".spr")) drawn = true
        if (file.includes("/item/")) icon = true
      }
      if (!drawn) continue
      const view = known?.view ?? nextView(look.kind)
      const id = known?.id ?? nextId()
      const found = origins.get(`${look.kind}|${look.sprite.toLowerCase()}`)
      const origin = { file: look.sprite, view: found?.view ?? null, items: found?.items ?? [] }
      let { name: itemName, slots } = nameLook({ ...look, view, origin }, { renewal: byAegis, byId, colours })
      // Two sprites can earn the same name (jRO has "c_x" and "x" copies of some looks); later ones are numbered.
      for (let variant = 2, base = itemName; usedNames.has(itemName); variant++) itemName = `${base} (Variant ${variant})`
      usedNames.add(itemName)
      looks.push({ ...look, view, id, name: itemName, slots, origin })
      if (look.kind === "headgear") result.accessories[view] = `_${look.sprite}`
      else result.robes[view] = look.sprite
      if (icon) result.icons[id] = look.sprite
      result.items.push(costumeRow({ id, view, name: itemName, slots, patch: name, sprite: look.sprite }))
    }
    // Clothes colours for the jobs asked for, where the host lacks them.
    result.palettes = palettes ?? previous?.palettes ?? []
    result.paletteFiles = 0
    const stems = paletteStems(jobs, result.palettes)
    if (result.palettes.length && !stems.size) log(`No job of this host is called ${result.palettes.join(" or ")}; no palettes copied.`)
    for (const file of names) {
      const match = new RegExp(`^data/palette/${bodyPalettes}/(.+)_\\d+\\.pal$`).exec(file)
      if (!match || !stems.has(match[1]) || hostPalettes.has(file)) continue
      const bytes = await source.read(file).catch(() => undefined)
      if (!bytes) continue
      const target = path.join(folder, ...file.split("/"))
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, bytes)
      copied++
      result.paletteFiles++
    }
    // The host's palettes that were made for an older drawing of its body sprite (the iRO Dancer's keep 3 of 256
    // colours), where this install's copy fits the host's sprite: the patch carries this install's copy and the host
    // reads it in place of its own (addons/look-patches/server/assets.mjs). Only clear cases count.
    result.replaces = []
    const sprites = new Map()
    const replacedElsewhere = new Set(others.flatMap(patch => patch.raw.replaces ?? []))
    for (const file of names) {
      const match = new RegExp(`^data/palette/${bodyPalettes}/(.+_(${sexes.join("|")}))_\\d+\\.pal$`).exec(file)
      if (!match || !hostPalettes.has(file) || replacedElsewhere.has(file)) continue
      const [, stem, sex] = match
      if (!sprites.has(stem)) sprites.set(stem, await hostAssets.read(`data/sprite/${humanBodies}/${sex}/${stem}.spr`).catch(() => undefined))
      const sprite = sprites.get(stem)
      const ours = await source.read(file).catch(() => undefined)
      const theirs = await hostAssets.read(file).catch(() => undefined)
      const fitsOurs = paletteFit(sprite, ours)
      const fitsTheirs = paletteFit(sprite, theirs)
      if (fitsOurs === undefined || fitsTheirs === undefined || fitsOurs < 128 || fitsTheirs >= 32) continue
      const target = path.join(folder, ...file.split("/"))
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, ours)
      copied++
      result.replaces.push(file)
      log(`Replacing the host's ${file}: it keeps ${fitsTheirs} of its body's 256 colours, this install's keeps ${fitsOurs}.`)
    }
    // Hairstyles the host lacks (kRO has 43 to 45 beyond iRO's 42), each with its hair colours, where the install
    // can draw them and no other patch already brings them.
    result.hairstyles = { male: [], female: [] }
    result.hairFiles = 0
    const sexNames = { [sexes[0]]: "male", [sexes[1]]: "female" }
    const hairElsewhere = new Set(others.flatMap(patch => Object.entries(patch.raw.hairstyles ?? {}).flatMap(([sex, list]) => list.map(n => `${sex}|${n}`))))
    for (const file of names) {
      const match = new RegExp(`^data/sprite/${humanHeads}/(${sexes.join("|")})/(\\d+)_(${sexes.join("|")})\\.spr$`).exec(file)
      if (!match || match[1] !== match[3]) continue
      const [, sex, number] = match
      const stem = file.slice(0, -4)
      if (hostNames.includes(file) || !all.has(`${stem}.act`) || hairElsewhere.has(`${sexNames[sex]}|${number}`)) continue
      const colours = names.filter(name => name.startsWith(`data/palette/${hairPalettes}/${hairPalettes}${number}_${sex}_`) && name.endsWith(".pal"))
      for (const part of [file, `${stem}.act`, ...colours]) {
        const bytes = await source.read(part).catch(() => undefined)
        if (!bytes) continue
        const target = path.join(folder, ...part.split("/"))
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, bytes)
        copied++
        result.hairFiles++
      }
      result.hairstyles[sexNames[sex]].push(Number(number))
    }
    for (const list of Object.values(result.hairstyles)) list.sort((a, b) => a - b)
    // Written last: a patch without its looks.json is not read, so an interrupted run leaves nothing half-made.
    await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, "looks.json"), `${JSON.stringify(result, null, 1)}\n`)
    // The client's headgear layer order, by accessory name, for the locale build to fill the install's gaps with
    // (addons/look-patches/server/layers.mjs).
    const spritesByView = Object.fromEntries([...origins].filter(([key]) => key.startsWith("headgear|")).map(([key, origin]) => [origin.view, key.slice("headgear|".length)]))
    const layers = await readNamedLayers({ read: file => source.read(file).catch(() => undefined), sprites: spritesByView, log })
    if (layers) await writeFile(layersFile(folder), `${JSON.stringify(layers, null, 1)}\n`)
    result.layerEntries = Object.keys(layers?.entries ?? {}).length
    recordPatch(record, name, result)
    await writeFile(idRecordFile(root), `${JSON.stringify(record, null, 1)}\n`)
    const named = applyNames(result, await readNames(folder))
    return { folder, block, palettes: result.palettes, paletteFiles: result.paletteFiles, replaces: result.replaces, layerEntries: result.layerEntries, hairstyles: result.hairstyles, hairFiles: result.hairFiles, looks: looks.map(look => ({ ...look, name: named.items.find(item => item.Id === look.id)?.Name ?? look.name })), copied }
  } finally {
    await source.close()
    await hostAssets.close()
  }
}
