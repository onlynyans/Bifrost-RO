// @ts-check
// Bifrost fork, living world (spec 01, "Overheard in town"): the closed list of facts a card may ask about, and how
// each is worked out from plain data: a view of a place (a map and a cell) and a view of a speaker (its plan, level
// and life record). The upstream's values (his jobs, roles, city districts, Kafras, Tool Dealers, temperaments) are
// read from his exports at run time, never copied; the fork's own tables (class families, features and the words
// that name them, place tags) live here. It must not reach into bots, read files or read a clock: callers pass
// plain data and the time.
import { jobs, roles } from "../../bots/builds.mjs"
import { cityDistricts } from "../../bots/cities.mjs"
import { kafras, toolDealers } from "../../bots/errands.mjs"
import { createLife } from "../../world/life.mjs"

/**
 * Every fact, by name: whose it is (`place` or `speaker`) and what it holds (`one` value, a `set` of values, or
 * `yesno`). A card may use only these; the content checks refuse any other name (spec 01, "Facts").
 * @type {Readonly<Record<string, { scope: "place" | "speaker", kind: "one" | "set" | "yesno" }>>}
 */
export const factList = Object.freeze({
  "place.town": { scope: "place", kind: "one" },
  "place.inTown": { scope: "place", kind: "yesno" },
  "place.district": { scope: "place", kind: "one" },
  "place.districtKind": { scope: "place", kind: "one" },
  "place.here": { scope: "place", kind: "set" },
  "place.features": { scope: "place", kind: "set" },
  "place.tags": { scope: "place", kind: "set" },
  "place.weather": { scope: "place", kind: "one" },
  "speaker.family": { scope: "speaker", kind: "one" },
  "speaker.job": { scope: "speaker", kind: "one" },
  "speaker.archetype": { scope: "speaker", kind: "one" },
  "speaker.role": { scope: "speaker", kind: "one" },
  "speaker.level": { scope: "speaker", kind: "one" },
  "speaker.temperament": { scope: "speaker", kind: "one" },
  "speaker.aspiration": { scope: "speaker", kind: "one" },
  "speaker.voice": { scope: "speaker", kind: "one" },
  "speaker.sitting": { scope: "speaker", kind: "yesno" },
  "speaker.recent": { scope: "speaker", kind: "set" },
})

/**
 * The class family of every Pre-Renewal job by rAthena's job id (src/common/mmo.hpp, enum e_job): the first class
 * a job grows from, so a Knight, a Lord Knight and a Baby Crusader are all swordmen. The fork's own table, since
 * his `jobs` carry an archetype but no family. 13, 21, 4014, 4022, 4036 and 4044 are jobs riding a Peco Peco.
 */
export const families = Object.freeze({
  novice: [0, 23, 4001, 4023, 4045],
  swordman: [1, 7, 13, 14, 21, 4002, 4008, 4014, 4015, 4022, 4024, 4030, 4036, 4037, 4044],
  mage: [2, 9, 16, 4003, 4010, 4017, 4025, 4032, 4039],
  archer: [3, 11, 19, 20, 4004, 4012, 4020, 4021, 4026, 4034, 4042, 4043],
  acolyte: [4, 8, 15, 4005, 4009, 4016, 4027, 4031, 4038],
  merchant: [5, 10, 18, 4006, 4011, 4019, 4028, 4033, 4041],
  thief: [6, 12, 17, 4007, 4013, 4018, 4029, 4035, 4040],
  taekwon: [4046, 4047, 4048, 4049],
  ninja: [25],
  gunslinger: [24],
})
/** @type {Map<number, string>} */
const familyOfJob = new Map()
for (const [family, ids] of Object.entries(families)) for (const id of ids) familyOfJob.set(id, family)

/**
 * The features a fact sheet may list, each with the words that name it in a line: a line naming one must need it
 * (schema.mjs). Words match whole and in any case. Kafras and Tool Dealers come from his errand tables, not from the
 * sheets, and have no words: his errand lines name them on the way there, not standing by one.
 * @type {Readonly<Record<string, string[]>>}
 */
export const features = Object.freeze({
  fountain: ["fountain", "fountains"],
  river: ["river", "rivers", "riverbank"],
  canal: ["canal", "canals", "gondola", "gondolas"],
  sea: ["sea", "seas", "seaside", "ocean", "beach", "beaches", "shore"],
  harbour: ["harbour", "harbor", "harbours", "harbors", "pier", "piers", "dock", "docks", "wharf", "ship", "ships", "boat", "boats"],
  snow: ["snow", "snowy", "snowfall", "snowman", "snowmen", "snowball", "snowballs", "snowflake", "snowflakes"],
  sand: ["sand", "sands", "sandy", "dune", "dunes", "sandstorm"],
  "clock-tower": ["clock tower", "clocktower"],
  kafra: [],
  "tool-dealer": [],
})
const featurePatterns = Object.entries(features)
  .filter(([, words]) => words.length)
  .map(([id, words]) => /** @type {const} */ ([id, new RegExp(`\\b(?:${words.map(word => word.replace(/ /g, "\\s+")).join("|")})\\b`, "i")]))

/** Climate and culture a sheet may give a town; phase 1e adds to the list as it fills the sheets. */
export const placeTags = Object.freeze(["capital", "snowy", "desert", "eastern", "seaside"])

/**
 * His weather kinds (`weatherForMap` in client/render/weather.mjs), and `none` for a clear town. Named here so the
 * bot process never imports render code; a test checks the list and the sheets against his function.
 */
export const weatherKinds = Object.freeze(["none", "snow", "sakura", "leaves", "rain", "clouds"])

/**
 * Base levels in four bands, so a card can say "a low-level speaker" without naming numbers.
 * @type {readonly (readonly [number, number, string])[]}
 */
export const levelBands = Object.freeze([[1, 30, "1-30"], [31, 60, "31-60"], [61, 80, "61-80"], [81, 99, "81-99"]])

/** What a speaker has just done, from its life record (see `speakerFacts`). */
export const recentKinds = Object.freeze(["questDone", "died", "traded", "firstVisit"])

/** How long "just" lasts for `speaker.recent`, in the wall-clock time his life memories keep. */
export const recentFor = 30 * 60000

/** How far round a Kafra or a Tool Dealer counts as "here", in cells (spec 01, "Fact sheets"). */
export const errandRadius = 8

/**
 * The voices lines are written in, named with phase 1e's first batch of lines. None yet, so `speaker.voice` is
 * unknown and no card may need one.
 * @type {readonly string[]}
 */
export const voices = Object.freeze([])

/**
 * @typedef {Set<string> | boolean | undefined} FactValue  undefined while the fact is unknown, which meets no need
 * @typedef {Record<string, FactValue>} Facts
 * @typedef {{ fact: string, op: "all" | "any" | "none", values: string[] } | { fact: string, op: "is", value: boolean }} Condition
 * @typedef {{ x: number, y: number }} Cell
 * @typedef {{ id: string, x: number, y: number, radius: number }} Feature
 * @typedef {{ name: string, kind: string, x: number, y: number, radius: number }} District
 * @typedef {{ tags?: string[], weather?: string, everywhere?: string[], features?: Feature[] }} Sheet
 * @typedef {object} Place
 * @property {string} town  the map id
 * @property {Set<string> | undefined} tags  undefined while the sheet records none
 * @property {string | undefined} weather
 * @property {Set<string>} everywhere  features true anywhere in the town
 * @property {Feature[]} features  those on the sheet, then the Kafras and Tool Dealer from his errand tables
 * @property {Set<string>} featureIds  every feature anywhere in the town
 * @property {District[]} districts  his, for this town
 * @typedef {{ towns: Map<string, Place> }} Places
 */

/**
 * Whether a condition holds. Facts are sets (a one-value fact is a set of one, or empty when there is none, as
 * outside a town) or yes and no; a fact not known yet meets no condition at all, not even `none`.
 * @param {Condition} condition
 * @param {Facts} facts
 */
export function holds(condition, facts) {
  const value = facts[condition.fact]
  if (value === undefined) return false
  if (condition.op === "is") return value === condition.value
  if (typeof value === "boolean") return false
  if (condition.op === "all") {
    for (const wanted of condition.values) if (!value.has(wanted)) return false
    return true
  }
  for (const wanted of condition.values) if (value.has(wanted)) return condition.op === "any"
  return condition.op === "none"
}

/**
 * @param {readonly Condition[]} conditions
 * @param {Facts} facts
 */
export function holdsAll(conditions, facts) {
  for (const condition of conditions) if (!holds(condition, facts)) return false
  return true
}

/** The features a line names, by the words in `features`. @param {string} text */
export function featuresNamed(text) {
  return featurePatterns.filter(([, pattern]) => pattern.test(text)).map(([id]) => id)
}

/**
 * The Kafras and the Tool Dealer of `town` from his errand tables, as features `errandRadius` cells round. A
 * dealer inside a shop counts at the shop's door on the town map; one on another map (Morocc's, in the ruins north
 * of town) doesn't count at all.
 * @param {string} town
 * @returns {Feature[]}
 */
export function errandFeatures(town) {
  /** @type {Feature[]} */
  const found = (kafras[town]?.spots ?? []).map(spot => ({ id: "kafra", x: spot.x, y: spot.y, radius: errandRadius }))
  const dealer = toolDealers[town]
  const cell = dealer?.map === town ? dealer : dealer?.door
  if (cell) found.push({ id: "tool-dealer", x: cell.x, y: cell.y, radius: errandRadius })
  return found
}

/**
 * The place index from checked fact sheets (towns.yaml), with his districts and errand features joined in.
 * @param {Record<string, Sheet>} sheets
 * @returns {Places}
 */
export function placesFrom(sheets) {
  const towns = new Map()
  for (const [town, sheet] of Object.entries(sheets ?? {})) {
    const listed = (sheet.features ?? []).map(({ id, x, y, radius }) => ({ id, x, y, radius }))
    const all = [...listed, ...errandFeatures(town)]
    const everywhere = new Set(sheet.everywhere ?? [])
    towns.set(town, {
      town,
      tags: sheet.tags ? new Set(sheet.tags) : undefined,
      weather: sheet.weather,
      everywhere,
      features: all,
      featureIds: new Set([...everywhere, ...all.map(feature => feature.id)]),
      districts: cityDistricts[town] ?? [],
    })
  }
  return { towns }
}

/** @type {Set<string>} An empty fact, shared: callers never change a fact's set. */
const nothing = new Set()

/**
 * His district round `at` in `town` (spec 01: by position): the nearest whose circle covers it, if any.
 * @param {Places} places
 * @param {string} map
 * @param {Cell} at
 * @returns {District | undefined}
 */
export function districtAt(places, map, at) {
  let best
  let bestDistance = Infinity
  for (const district of places.towns.get(map)?.districts ?? []) {
    const away = Math.hypot(district.x - at.x, district.y - at.y)
    if (away <= district.radius && away < bestDistance) [best, bestDistance] = [district, away]
  }
  return best
}

/** How far a circle round (x, y) lies from the square of half-width `reach` round `at`. */
const awayFromSquare = (/** @type {Cell} */ point, /** @type {Cell} */ at, /** @type {number} */ reach) =>
  Math.hypot(Math.max(0, Math.abs(point.x - at.x) - reach), Math.max(0, Math.abs(point.y - at.y) - reach))

/**
 * The place facts for a speaker on `map` at `at`; with `reach`, for any cell of the square `reach` cells round
 * `at` instead (a listener's hearing), so `place.here` and the districts are every one that square touches.
 * Outside a town the place facts are known and empty, except tags and weather, which only a sheet knows.
 * @param {Places} places
 * @param {string} map
 * @param {Cell} at
 * @param {number} [reach]
 * @returns {Facts}
 */
export function placeFacts(places, map, at, reach = 0) {
  const place = places.towns.get(map)
  if (!place) {
    return {
      "place.town": nothing, "place.inTown": false, "place.district": nothing, "place.districtKind": nothing,
      "place.here": nothing, "place.features": nothing, "place.tags": undefined, "place.weather": undefined,
    }
  }
  const here = new Set(place.everywhere)
  for (const feature of place.features) if (awayFromSquare(feature, at, reach) <= feature.radius) here.add(feature.id)
  let districts = nothing
  let kinds = nothing
  if (reach > 0) {
    const touched = place.districts.filter(district => awayFromSquare(district, at, reach) <= district.radius)
    districts = new Set(touched.map(district => district.name))
    kinds = new Set(touched.map(district => district.kind))
  } else {
    const district = districtAt(places, map, at)
    if (district) [districts, kinds] = [new Set([district.name]), new Set([district.kind])]
  }
  return {
    "place.town": new Set([place.town]),
    "place.inTown": true,
    "place.district": districts,
    "place.districtKind": kinds,
    "place.here": here,
    "place.features": place.featureIds,
    "place.tags": place.tags,
    "place.weather": place.weather === undefined ? undefined : new Set([place.weather]),
  }
}

/**
 * A plain view of a speaker, made by the observer (phase 1b) or the harness. Never a bot object.
 * @typedef {object} SpeakerView
 * @property {string} username  its account name, which renames leave alone
 * @property {string} [job]  his job name, as the roster keeps it
 * @property {number} [jobId]  rAthena's job id, when the job isn't one of his `jobs`
 * @property {string} [role]  its plan's role
 * @property {number} [level]  its Base Level
 * @property {boolean} [sitting]
 * @property {string} [map]  the map it is on
 * @property {string} [home]  its home map
 * @property {{ temperament?: string, aspiration?: string, memories?: { kind: string, map?: string, at: number }[], visits?: Record<string, number> }} [life]
 *   his life record; undefined until the bot's first world pulse
 * @property {number} [questDoneAt]  when it last handed in or completed a quest, wall clock
 */

const jobByName = new Map(jobs.map(job => [job.name, job]))
const jobById = new Map(jobs.map(job => [job.id, job]))
const one = (/** @type {string | undefined} */ value) => (value === undefined ? undefined : new Set([value]))

/** The band of a Base Level, or undefined. @param {number | undefined} level */
export function levelBand(level) {
  if (!Number.isInteger(level)) return undefined
  return levelBands.find(([low, high]) => /** @type {number} */ (level) >= low && /** @type {number} */ (level) <= high)?.[2]
}

/** FNV-1a, 32 bits: a fixed hash, so a bot's voice is the same in every run and version. @param {string} text */
function fnv1a(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0
  return hash
}

/** A bot's voice, from a hash of its username so it never changes; undefined while no voices are named. @param {string} username */
export function voiceOf(username) {
  if (!voices.length || !username) return undefined
  return voices[fnv1a(`voice:${username.toLowerCase()}`) % voices.length]
}

/**
 * What a speaker has just done, from his life memories, which keep wall-clock times. His `quest` memory is written
 * for every quest news line (setting out, giving up, leading a party, handing in), so it can't say a quest was
 * done: `questDone` comes from `questDoneAt`, which the observer sets. A first visit leaves out the bot's home town
 * and the first map it ever recorded, where every bot notes a discovery on its first world pulse.
 * @param {SpeakerView} view
 * @param {number} now  wall clock, ms
 */
function recentOf(view, now) {
  const recent = new Set()
  const fresh = (/** @type {number | undefined} */ at) => typeof at === "number" && now >= at && now - at <= recentFor
  if (fresh(view.questDoneAt)) recent.add("questDone")
  const firstMap = Object.keys(view.life?.visits ?? {})[0]
  for (const memory of view.life?.memories ?? []) {
    if (!fresh(memory.at)) continue
    if (memory.kind === "died") recent.add("died")
    else if (memory.kind === "trade") recent.add("traded")
    else if (memory.kind === "discovery" && memory.map === view.map && memory.map !== view.home && memory.map !== firstMap) recent.add("firstVisit")
  }
  return recent
}

/**
 * The speaker facts of a plain view.
 * @param {SpeakerView} view
 * @param {number} now  wall clock, ms, for `speaker.recent`
 * @returns {Facts}
 */
export function speakerFacts(view, now) {
  const job = view.jobId !== undefined ? jobById.get(view.jobId) : jobByName.get(view.job ?? "")
  const jobId = view.jobId ?? job?.id
  const life = view.life
  return {
    "speaker.family": one(jobId === undefined ? undefined : familyOfJob.get(jobId)),
    "speaker.job": one(view.job ?? job?.name),
    "speaker.archetype": one(job?.archetype),
    "speaker.role": one(view.role),
    "speaker.level": one(levelBand(view.level)),
    "speaker.temperament": one(life?.temperament),
    "speaker.aspiration": one(life?.aspiration),
    "speaker.voice": one(voiceOf(view.username)),
    "speaker.sitting": typeof view.sitting === "boolean" ? view.sitting : undefined,
    "speaker.recent": life ? recentOf(view, now) : undefined,
  }
}

/** @type {{ temperament: Set<string>, aspiration: Set<string> } | undefined} */
let lifeSample
/**
 * His temperaments and aspirations, found by asking his `createLife` about a fixed list of names: he exports no list,
 * and a copy would go stale (spec 01, "Facts").
 */
export function lifeValues() {
  if (!lifeSample) {
    lifeSample = { temperament: new Set(), aspiration: new Set() }
    for (let index = 0; index < 512; index++) {
      const life = createLife(`sample${index}`)
      lifeSample.temperament.add(life.temperament)
      lifeSample.aspiration.add(life.aspiration)
    }
  }
  return lifeSample
}

/**
 * The values each fact may take in a card, for the content checks; undefined for yes-or-no facts. Towns are those
 * with a fact sheet; the rest come from his exports and the fork's tables above.
 * @param {Places} places
 * @returns {Map<string, Set<string> | undefined>}
 */
export function vocabulary(places) {
  const districts = Object.values(cityDistricts).flat()
  const life = lifeValues()
  return new Map([
    ["place.town", new Set(places.towns.keys())],
    ["place.inTown", undefined],
    ["place.district", new Set(districts.map(district => district.name))],
    ["place.districtKind", new Set(districts.map(district => district.kind))],
    ["place.here", new Set(Object.keys(features))],
    ["place.features", new Set(Object.keys(features))],
    ["place.tags", new Set(placeTags)],
    ["place.weather", new Set(weatherKinds)],
    ["speaker.family", new Set(Object.keys(families))],
    ["speaker.job", new Set(jobs.map(job => job.name))],
    ["speaker.archetype", new Set(jobs.map(job => job.archetype))],
    ["speaker.role", new Set(roles)],
    ["speaker.level", new Set(levelBands.map(([, , band]) => band))],
    ["speaker.temperament", life.temperament],
    ["speaker.aspiration", life.aspiration],
    ["speaker.voice", new Set(voices)],
    ["speaker.sitting", undefined],
    ["speaker.recent", new Set(recentKinds)],
  ])
}
