// @ts-check
// Bifrost fork, living world (spec 01, "The harness"): the talk harness's world, as plain data. A crowd generated
// with a fixed seed from his planRoster, which deals homes over his townZones as the fork's town layout shapes them
// (server/fork/towns.mjs), with life records from his createLife; the listeners at the spec's named spots; names in
// place of an install's; and a check of each line said, from the raw fact sheets and his tables, apart from
// facts.mjs, so a mistake there can't hide itself. Used by talk-harness.mjs. Nothing here reads .bifrost, which
// holds every bot's password, or reaches into a running bot.
import { readFileSync } from "node:fs"
import path from "node:path"
import { parse } from "yaml"
import { planRoster, seeded } from "../../server/bots/builds.mjs"
import { cityDistricts } from "../../server/bots/cities.mjs"
import { kafras, toolDealers } from "../../server/bots/errands.mjs"
import { huntZones } from "../../server/bots/world.mjs"
import { createLife } from "../../server/world/life.mjs"
import { featuresNamed } from "../../server/fork/society/facts.mjs"
import { forkAreas } from "../../server/fork/towns.mjs"

/** The listeners' spots (spec 01, "The harness"): where players gather, and a town without a fountain. */
export const spots = Object.freeze([
  { name: "Prontera fountain", map: "prontera", x: 156, y: 190 },
  { name: "Prontera church", map: "prontera", x: 218, y: 305 },
  { name: "Prontera south gate", map: "prontera", x: 156, y: 80 },
  { name: "Louyang", map: "louyang", x: 217, y: 100 },
  { name: "Aldebaran cafe", map: "aldebaran", x: 166, y: 105 },
  { name: "Izlude", map: "izlude", x: 128, y: 112 },
])

/** The simulated wall clock at play time 0, for life memories, which his life system keeps in wall-clock time. */
export const wallStart = Date.UTC(2026, 11, 10, 12)

/**
 * Throws when a path points into .bifrost, which holds every bot's password: the harness's fixtures are generated
 * (spec 01, "The harness").
 * @param {string} file
 */
export function outsideBifrost(file) {
  if (path.resolve(file).split(path.sep).includes(".bifrost")) throw new Error(`the talk harness never reads .bifrost: ${file}`)
  return file
}

/**
 * Names in place of an install's, made from ids: the harness has no game install.
 * @type {import("../../server/fork/society/lines.mjs").Names}
 */
export const madeUpNames = {
  map: id => id.charAt(0).toUpperCase() + id.slice(1),
  item: id => `Item ${id}`,
  monster: id => `Monster ${id}`,
  nearbyMonsters: () => [1002, 1007, 1113],
}

/**
 * One bot of the crowd, as plain data: what his roster plans for it, where it stands, and its routine's state.
 * @typedef {object} Member
 * @property {string} username
 * @property {string} name
 * @property {string} job
 * @property {string} role
 * @property {number} level
 * @property {string} home
 * @property {string} map
 * @property {{ x: number, y: number, radius: number }} anchor  where it strolls, sits or hunts
 * @property {{ x: number, y: number }} at
 * @property {boolean} sitting
 * @property {number} busyUntil  on an errand until then
 * @property {number} walkUntil  walking until then; `at` is already where the walk ends, as his `position` is
 * @property {number} nextStroll
 * @property {number} nextSit
 * @property {number} lastHis  play time of its last line of his
 * @property {number} heldUntil  held in place by an exchange until then (the short hold); its errands still start
 * @property {any} life  his life record (server/world/life.mjs)
 * @property {number} [questDoneAt]
 * @property {number} [partyUntil]  in a bot party in town until then: busy, in place (talk-harness.mjs, the measured crowd)
 * @property {number} [nextParty]  when it may next be in one
 * @property {{ restUntil: number, travelUntil: number }} [passer]  a bot of another map passing through this town: it
 *   travels (walking) until `travelUntil`, then rests (sitting) until `restUntil`, and so on
 * @property {any} [cache]
 */

/**
 * A point in a zone, at random.
 * @param {{ x: number, y: number, radius: number }} zone
 * @param {() => number} random
 */
export function pointIn(zone, random) {
  const angle = random() * Math.PI * 2
  const reach = Math.sqrt(random()) * zone.radius
  return { x: Math.round(zone.x + Math.cos(angle) * reach), y: Math.round(zone.y + Math.sin(angle) * reach) }
}

/**
 * The crowd: `count` bots from his planRoster, each at a point of its home. A few have just died, traded, handed in
 * a quest or arrived in a town for the first time, as his life system records it, so every speaker fact is used;
 * a few town bots are out in a field on an outing, where only the fix applies. Passwords are left behind.
 * @param {number} count
 * @param {number} seed
 * @returns {Member[]}
 */
export function crowdOf(count, seed) {
  const random = seeded(seed)
  const towns = Object.keys(cityDistricts)
  const fields = huntZones.filter(zone => zone.kind === "field")
  const ago = (/** @type {number} */ minutes) => wallStart - random() * minutes * 60000
  return planRoster(count).map(plan => {
    const anchor = { x: plan.home.x, y: plan.home.y, radius: plan.home.radius }
    /** @type {Member} */
    const member = {
      username: plan.username, name: plan.name, job: plan.job, role: plan.role, level: plan.level, home: plan.home.map,
      map: plan.home.map, anchor, at: pointIn(anchor, random), sitting: plan.role === "sitter", busyUntil: 0, walkUntil: 0,
      nextStroll: random() * 25000, nextSit: random() * 180000, lastHis: -Infinity, heldUntil: 0,
      life: createLife(plan.name),
    }
    // His first world pulse records a discovery of the map a bot starts on, two days ago here.
    member.life.visits[member.home] = wallStart - 2 * 86400000
    member.life.memories.push({ kind: "discovery", who: "", map: member.home, at: wallStart - 2 * 86400000 })
    const roll = random()
    if (roll < 0.04) member.life.memories.push({ kind: "died", who: "", map: "prt_fild08", at: ago(25) })
    else if (roll < 0.07) member.life.memories.push({ kind: "trade", who: "Someone", map: member.map, at: ago(25) })
    else if (roll < 0.09) member.questDoneAt = ago(25)
    else if (roll < 0.12 && plan.role !== "hunter") {
      const town = towns.filter(name => name !== member.home)[Math.floor(random() * (towns.length - 1))]
      const plaza = cityDistricts[town][0]
      Object.assign(member, { map: town, anchor: { x: plaza.x, y: plaza.y, radius: plaza.radius } })
      member.at = pointIn(member.anchor, random)
      member.life.visits[town] = ago(20)
      member.life.memories.push({ kind: "discovery", who: "", map: town, at: member.life.visits[town] })
    } else if (roll < 0.15 && plan.role !== "hunter") {
      const field = fields[Math.floor(random() * fields.length)]
      Object.assign(member, { map: field.map, anchor: { x: field.x, y: field.y, radius: field.radius }, sitting: false })
      member.at = pointIn(member.anchor, random)
    }
    return member
  })
}

/** The fact sheets as the file has them, read on their own. @param {string} contentDir */
export function rawSheets(contentDir) {
  return parse(readFileSync(outsideBifrost(path.join(contentDir, "towns.yaml")), "utf8")).towns ?? {}
}

/**
 * Whether a line said where it was is out of place, checked from the raw sheets and his tables rather than
 * facts.mjs: each place need of the card holds where the speaker stands, and each feature its words name is in
 * the town, near the speaker when the card needs it here, or in the other town the card talks about. Returns why
 * it is out of place, or undefined.
 * @param {Record<string, any>} sheets
 * @param {import("../../server/fork/society/cards.mjs").Card} card
 * @param {string} words  the line's own words, slots left out
 * @param {string} map
 * @param {{ x: number, y: number }} at
 * @param {Record<string, boolean>} [world]  the War of Emperium's facts when the line was said (siege.mjs `siegeAt`)
 */
export function outOfPlace(sheets, card, words, map, at, world = {}) {
  const town = (/** @type {string} */ name) => {
    const sheet = name in sheets ? sheets[name] ?? {} : undefined
    if (!sheet) return undefined
    const cells = [...(sheet.features ?? [])]
    for (const spot of kafras[name]?.spots ?? []) cells.push({ id: "kafra", x: spot.x, y: spot.y, radius: 8 })
    const dealer = toolDealers[name]
    const door = dealer?.map === name ? dealer : dealer?.door
    if (door) cells.push({ id: "tool-dealer", x: door.x, y: door.y, radius: 8 })
    return { sheet, cells, everywhere: sheet.everywhere ?? [] }
  }
  const here = town(map)
  const near = new Set([...(here?.everywhere ?? []), ...(here?.cells ?? []).filter(cell => Math.hypot(cell.x - at.x, cell.y - at.y) <= cell.radius).map(cell => cell.id)])
  const anywhere = new Set([...(here?.everywhere ?? []), ...(here?.cells ?? []).map(cell => cell.id)])
  // His districts and the fork's names for the parts his leave out (server/fork/towns.mjs `forkAreas`).
  const covering = [...(cityDistricts[map] ?? []), ...(forkAreas[map] ?? [])].filter(district => Math.hypot(district.x - at.x, district.y - at.y) <= district.radius)
    .sort((first, second) => Math.hypot(first.x - at.x, first.y - at.y) - Math.hypot(second.x - at.x, second.y - at.y))[0]
  for (const condition of card.place) {
    /** @type {any} */
    const value = {
      "place.town": here ? [map] : [], "place.inTown": Boolean(here), "place.here": [...near], "place.features": [...anywhere],
      "place.district": covering ? [covering.name] : [], "place.districtKind": covering ? [covering.kind] : [],
      "place.tags": here?.sheet.tags, "place.weather": here?.sheet.weather === undefined ? undefined : [here.sheet.weather],
      ...world,
    }[condition.fact]
    const met = value === undefined ? false
      : !("values" in condition) ? value === condition.value
      : condition.op === "all" ? condition.values.every(wanted => value.includes(wanted))
      : condition.op === "any" ? condition.values.some(wanted => value.includes(wanted))
      : condition.values.every(wanted => !value.includes(wanted))
    if (!met) return `needs ${condition.fact} ${"values" in condition ? `${condition.op} ${condition.values.join("|")}` : condition.value}`
  }
  const neededHere = card.place.flatMap(condition => (condition.fact === "place.here" && "values" in condition ? condition.values : []))
  for (const feature of featuresNamed(words)) {
    if (card.elsewhere) {
      const other = town(card.elsewhere)
      if (map === card.elsewhere || !(other?.everywhere.includes(feature) || other?.cells.some(cell => cell.id === feature))) return `names ${card.elsewhere}'s ${feature}`
    } else if (!anywhere.has(feature) || (neededHere.includes(feature) && !near.has(feature))) return `names a ${feature} ${map} lacks there`
  }
  return undefined
}
