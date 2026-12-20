// Draws the Daybook specimen's people and monsters from the host's own game files into PNGs, one art pixel to one
// PNG pixel, through the client's own SPR and ACT readers. Everything here is game data: it stays in .bifrost,
// which git ignores. Needs the mockups' server running.  node docs/mockups/vanilla-damage/extract-sprites.mjs [server] [characters.json ...]
// A characters.json is the bot creator's Export. A character in it named like someone of CAST takes their place, and
// anyone else is added. "Kael=Aster Vale" after the files puts Kael's look on Aster Vale too. The host's
// own (from this folder's parent's parent):  node docs/mockups/vanilla-damage/extract-sprites.mjs http://127.0.0.1:8766
//   <the bot creator's Export>.json "Ivo=Aster Vale" "Kael=Wren Holloway" "Una=Tamsin Reyes" "Rhosyn=Milo Fenn"
// Looks from a look patch need
// the mockups' patched server (docs/mockups/tools/sprite-server.mjs, port 8766) as [server].
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { crc32, deflateSync } from "node:zlib"
import { Assets } from "../../../client/assets.mjs"
import { parseAct } from "../../../client/formats/act.mjs"
import { parseSpr } from "../../../client/formats/spr.mjs"
import { Locale } from "../../../client/i18n.mjs"
import { layerOrder } from "../../../client/render/actor.mjs"
import { lookPalettes, lookSprites } from "../../../client/render/look.mjs"

const given = process.argv.slice(2)
const server = given.find(each => each.startsWith("http")) ?? "http://127.0.0.1:8767"
const plainFetch = globalThis.fetch
globalThis.fetch = (url, options) => plainFetch(new URL(url, server), options)
// The pictures go to .bifrost/specimen-sprites/ at the top of the checkout, which git ignores: they are game data.
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../.bifrost/specimen-sprites")
await mkdir(out, { recursive: true })
const assets = new Assets("0".repeat(32))
const locale = await Locale.load("0".repeat(32))

const FACINGS = ["s", "sw", "w", "nw", "n", "ne", "e", "se"]
const PLAYER = { stand: 0, walk: 1, sit: 2, ready: 4, hurt: 6, dead: 8, attack: 10, cast: 12 }
const CREATURE = { stand: 0, walk: 1, attack: 2, hurt: 3, dead: 4 }
const M = "Male", F = "Female"
// Jobs and sexes are sample-data.mjs's. The hair, colours and costumes are the host's taste: cute ones, chosen here.
// `wear` lists costume or headgear item ids; each goes where its own table says (upper, middle, lower, garment).
const CAST = [
  { id: "aster-vale", name: "Aster Vale", look: { job: 7, sex: M, hair: 23, hairColor: 5, weapon: 1108, shield: 2101 }, wear: [5533, 31538, 480310] },
  { id: "wren-holloway", name: "Wren Holloway", look: { job: 8, sex: F, hair: 9, hairColor: 6, weapon: 1501 }, wear: [31389, 410219, 20541] },
  { id: "milo-fenn", name: "Milo Fenn", look: { job: 5, sex: M, hair: 12, hairColor: 2, weapon: 1301 }, wear: [31667, 31296, 20507] },
  { id: "tamsin-reyes", name: "Tamsin Reyes", look: { job: 9, sex: F, hair: 4, hairColor: 1, weapon: 1601 }, wear: [20262, 480521] },
  { id: "oskar-lind", name: "Oskar Lind", look: { job: 11, sex: M, hair: 8, hairColor: 5, weapon: 1701 }, wear: [31158, 31600, 480486] },
  { id: "corin-stroud", name: "Corin Stroud", look: { job: 16, sex: M, hair: 6, hairColor: 7, weapon: 1601 }, wear: [20273, 31616] },
  { id: "ilsa-marwood", name: "Ilsa Marwood", look: { job: 17, sex: F, hair: 7, hairColor: 4, weapon: 1201 }, wear: [20191, 19788, 20521] },
  { id: "hollis-brandt", name: "Hollis Brandt", look: { job: 14, sex: M, hair: 3, hairColor: 1, weapon: 1108, shield: 2101 }, wear: [19848, 20526] },
  { id: "bram-okonkwo", name: "Bram Okonkwo", look: { job: 12, sex: M, hair: 3, hairColor: 2, weapon: 1201 }, wear: [31513, 20618] },
  { id: "liesel-quill", name: "Liesel Quill", look: { job: 20, sex: F, hair: 11, hairColor: 5 }, wear: [19995, 20527] },
  { id: "dov-merriwether", name: "Dov Merriwether", look: { job: 18, sex: M, hair: 7, hairColor: 1, weapon: 1301 }, wear: [20129, 31305, 480108] },
  { id: "pell-garrow", name: "Pell Garrow", look: { job: 10, sex: M, hair: 2, hairColor: 1, weapon: 1301 }, wear: [31166, 20582] },
  { id: "juno-ashby", name: "Juno Ashby", look: { job: 3, sex: F, hair: 14, hairColor: 4, weapon: 1701 }, wear: [31092, 480411] },
  { id: "kafra-employee", name: "Kafra Employee", npc: 117 },
  { id: "baphomet", name: "Baphomet", mob: 1039 }, { id: "orc-warrior", name: "Orc Warrior", mob: 1023 },
  { id: "mistress", name: "Mistress", mob: 1059 }, { id: "hornet", name: "Hornet", mob: 1004 },
  { id: "spore", name: "Spore", mob: 1014 }, { id: "peco-peco", name: "Peco Peco", mob: 1019 }, { id: "poring", name: "Poring", mob: 1002 },
]

const GEAR = ["headTop", "headMid", "headBottom", "robe"]
const SLOTS = [[/Upper/, "headTop"], [/Middle/, "headMid"], [/Lower/, "headBottom"], [/Garment/, "robe"]]
// The host's text tables name an item's slot and look; the client's Locale.item keeps both.
async function worn(ids = []) {
  await locale.prepareItems(ids)
  return Object.fromEntries(ids.map(id => {
    const item = locale.item(id), slot = SLOTS.find(([name]) => item.locations?.some(each => name.test(each)))?.[1]
    if (!slot || !item.view) throw new Error(`Item ${id} (${item.name}) is not something to wear on the head or back.`)
    return [slot, item.view]
  }))
}

const standsFor = new Map(given.filter(each => !each.startsWith("http") && each.includes("=") && !each.endsWith(".json")).map(each => each.split("=")))
for (const file of given.filter(each => each.endsWith(".json"))) {
  const { kind, characters } = JSON.parse(await readFile(file, "utf8"))
  if (kind !== "bifrost-characters") throw new Error(`${file} is not the bot creator's export.`)
  // Someone who stands in for another is drawn under both names.
  for (const each of characters) for (const name of new Set([each.name, standsFor.get(each.name) ?? each.name])) {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    if (!id) throw new Error("A character in the file has no usable name.")
    const at = CAST.findIndex(one => one.id === id), entry = { id, name, look: each.look }
    if (at >= 0) CAST[at] = entry; else CAST.push(entry)
  }
}

async function sheet(paths, palette) {
  for (const each of [paths].flat().filter(Boolean)) {
    const [spr, act, colours] = await Promise.all([assets.bytes(`data/sprite/${each}.spr`), assets.bytes(`data/sprite/${each}.act`), palette && assets.bytes(palette)])
    if (palette && !colours) console.warn(`no palette ${palette}`)
    if (spr && act) return { spr: parseSpr(spr, colours, { fallbackOnMismatch: true }), act: parseAct(act) }
  }
}

// The pictures of one frame, each with its place from the feet, back to front.
function pieces(sheets, action, facing, frame) {
  // Standing or sitting, the body keeps its first frame and three-frame gear turns with the head, so both stay still;
  // gear with more frames moves by itself, as client/render/actor.mjs plays it.
  const frameOf = (each, part) => {
    const frames = (each.act.actions[action * 8 + facing] ?? each.act.actions[facing] ?? each.act.actions[0])?.frames
    if (!frames?.length) return undefined
    return frames[sheets.head && action % 2 === 0 && action <= 2 && (!GEAR.includes(part) || frames.length <= 3) ? 0 : frame % frames.length]
  }
  const anchor = frameOf(sheets.body, "body")?.anchors?.[0]
  const list = []
  for (const part of sheets.head ? layerOrder(facing) : ["body"]) {
    const shown = sheets[part] && frameOf(sheets[part], part)
    const own = shown?.anchors?.[0]
    const [dx, dy] = part !== "body" && anchor && own ? [anchor.x - own.x, anchor.y - own.y] : [0, 0]
    for (const layer of shown?.layers ?? []) {
      if (layer.sprIndex < 0) continue
      const { spr } = sheets[part]
      const image = spr.frames[layer.sprType === 0 ? layer.sprIndex : spr.indexedCount + layer.sprIndex]
      if (image?.width) list.push({ image, layer, x: layer.x + dx, y: layer.y + dy })
    }
  }
  return list
}
// Every screen pixel takes the nearest pixel of the picture, so nothing is blurred. Unscaled pictures are exact copies.
function bounds({ image, layer, x, y }) {
  const w = image.width * Math.abs(layer.scaleX || 1) / 2, h = image.height * Math.abs(layer.scaleY || 1) / 2
  const turn = layer.rotation * Math.PI / 180, c = Math.abs(Math.cos(turn)), s = Math.abs(Math.sin(turn))
  const rx = w * c + h * s, ry = w * s + h * c
  // A picture of even width centres on a pixel's edge and an odd one on its middle; both start on a whole pixel.
  return [Math.floor(x - rx), Math.floor(y - ry), Math.ceil(x + rx), Math.ceil(y + ry)]
}
function paint(list, [left, top, right, bottom]) {
  const width = right - left, height = bottom - top, rgba = new Uint8Array(width * height * 4)
  for (const piece of list) {
    const { image, layer } = piece, [l, t, r, b] = bounds(piece)
    const sx = Math.abs(layer.scaleX || 1), sy = Math.abs(layer.scaleY || 1), turn = layer.rotation * Math.PI / 180
    const cos = Math.cos(turn), sin = Math.sin(turn), plain = sx === 1 && sy === 1 && !layer.rotation
    const cx = plain ? l + image.width / 2 : piece.x, cy = plain ? t + image.height / 2 : piece.y
    for (let y = t; y < b; y++) for (let x = l; x < r; x++) {
      const px = x + 0.5 - cx, py = y + 0.5 - cy
      let u = (px * cos + py * sin) / sx
      const v = (-px * sin + py * cos) / sy
      if (layer.mirrored) u = -u
      const ix = Math.floor(u + image.width / 2), iy = Math.floor(v + image.height / 2)
      if (ix < 0 || iy < 0 || ix >= image.width || iy >= image.height) continue
      const from = (iy * image.width + ix) * 4, to = ((y - top) * width + x - left) * 4
      const a = image.rgba[from + 3] / 255 * (layer.color[3] / 255), under = rgba[to + 3] / 255 * (1 - a), all = a + under
      if (!a) continue
      for (let k = 0; k < 3; k++) rgba[to + k] = Math.round((image.rgba[from + k] * layer.color[k] / 255 * a + rgba[to + k] * under) / all)
      rgba[to + 3] = Math.round(all * 255)
    }
  }
  return { width, height, rgba }
}
const union = boxes => boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])])
function png({ width, height, rgba }) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4)
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body))
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 6, 0, 0, 0], 8)
  const rows = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))])
}

/** How many frames of an action have a picture of the weapon. */
const swings = (weapon, action) => weapon?.act.actions[action * 8 + 1]?.frames.filter(frame => frame.layers.some(layer => layer.sprIndex >= 0)).length ?? 0

const manifest = { pixel: "1 PNG pixel is 1 pixel of art; feet is where the ground point sits in the picture (in a strip, in each frame)", figures: {} }
for (const who of CAST) {
  let sheets
  if (who.look) {
    const look = { hairColor: 0, clothesColor: 0, weapon: 0, shield: 0, headTop: 0, headMid: 0, headBottom: 0, robe: 0, ...who.look, ...await worn(who.wear) }
    const files = await lookSprites(locale, look), palettes = lookPalettes(locale, look)
    sheets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([part, list]) => [part, await sheet(list, palettes[part])])))
    // The install's two-handed spear for a male knight on foot ends before its attacks and has no ready stance, so the
    // one-handed spear, whose animation is whole, stands in for it.
    if (locale.weaponKind(look.weapon) === 5 && ![10, 11, 5].some(action => swings(sheets.weapon, action))) {
      sheets.weapon = await sheet((await lookSprites(locale, { ...look, weapon: 1401 })).weapon)
      console.log(`${who.id}: a one-handed spear in place of the two-handed one`)
    }
    for (const [part, list] of Object.entries(files)) if (list?.length && !sheets[part]) console.warn(`${who.id}: no ${part}`)
  } else sheets = { body: await sheet(locale.entity(who.mob ?? who.npc)?.sprite) }
  if (!sheets.body) { console.warn(`${who.id}: no body`, locale.entity(who.mob ?? who.npc)); continue }
  const folder = path.join(out, who.id)
  await rm(folder, { recursive: true, force: true }); await mkdir(folder, { recursive: true })
  const poses = {}
  // Which of the three attack actions a job swings a weapon in differs, and only that one has the weapon's pictures.
  const swing = [10, 11, 5].reduce((best, action) => (swings(sheets.weapon, action) > swings(sheets.weapon, best) ? action : best))
  for (const [pose, usual] of Object.entries(who.look ? PLAYER : who.npc ? { stand: 0 } : CREATURE)) {
    const action = who.look && pose === "attack" ? swing : usual
    for (let facing = 0; facing < 8; facing++) {
      // All eight facings standing; the two that look toward the camera at an angle for the rest.
      if (pose !== "stand" && facing !== 1 && facing !== 7) continue
      const body = sheets.body.act.actions[action * 8 + facing]
      if (!body?.frames.length) continue
      // A player's standing frames are the head turning, which the game does not play by itself.
      const resting = who.look && (pose === "stand" || pose === "sit")
      const gear = GEAR.map(part => sheets[part]?.act.actions[action * 8 + facing] ?? sheets[part]?.act.actions[facing]).filter(each => each?.frames.length > 3).toSorted((a, b) => b.frames.length - a.frames.length)[0]
      const count = resting ? gear?.frames.length ?? 1 : body.frames.length
      const frames = Array.from({ length: count }, (_, frame) => pieces(sheets, action, facing, frame)).filter(list => list.length)
      if (!frames.length) continue
      const entry = (poses[pose] ??= {})[FACINGS[facing]] = {}
      const save = async (name, lists) => {
        const box = union(lists.flat().map(bounds)), shots = lists.map(list => paint(list, box)), { width, height } = shots[0]
        const rgba = new Uint8Array(width * shots.length * height * 4)
        shots.forEach((shot, n) => { for (let y = 0; y < height; y++) rgba.set(shot.rgba.subarray(y * width * 4, (y + 1) * width * 4), (y * width * shots.length + n * width) * 4) })
        await writeFile(path.join(folder, name), png({ width: width * shots.length, height, rgba }))
        return { file: `${who.id}/${name}`, width, height, feet: [-box[0], -box[1]] }
      }
      // A death is shown by its last frame, an attack by its middle one.
      const still = pose === "dead" ? frames.at(-1) : pose === "attack" ? frames[Math.floor(frames.length / 2)] : frames[0]
      Object.assign(entry, await save(`${pose}-${FACINGS[facing]}.png`, [still]))
      if (frames.length > 1) entry.strip = { ...await save(`${pose}-${FACINGS[facing]}-strip.png`, frames), frames: frames.length, interval: Math.round((resting && gear ? gear : body).interval) }
    }
  }
  manifest.figures[who.id] = { name: who.name, ...(who.made ? { lookMadeHere: true } : {}), poses }
  console.log(who.id, Object.keys(sheets).filter(part => sheets[part]).join(","), Object.entries(poses).map(([pose, each]) => `${pose}:${Object.keys(each).length}`).join(" "))
}
await writeFile(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 1))
// A page to look at them all on.
await writeFile(path.join(out, "index.html"), `<!doctype html><meta charset="utf-8"><title>Specimen sprites</title><style>body{font:13px system-ui;background:#cfc8ba;margin:16px}section{margin:0 0 20px}div{display:flex;flex-wrap:wrap;gap:14px;align-items:end}figure{margin:0;text-align:center}figcaption{font-size:11px;color:#444}h2{font-size:14px;margin:0 0 6px}</style>${Object.values(manifest.figures).map(each => `<section><h2>${each.name}</h2><div>${Object.entries(each.poses).flatMap(([pose, all]) => Object.entries(all).map(([way, it]) => `<figure><img src="${it.file}"><figcaption>${pose} ${way}</figcaption></figure>`)).join("")}</div></section>`).join("")}`)
