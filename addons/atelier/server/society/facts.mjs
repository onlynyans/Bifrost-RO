// @ts-check
// Atelier (spec 01, "Overheard in town"): the closed list of facts a card may ask about, and how
// each is worked out from plain data: a view of a place (a map and a cell) and a view of a speaker (its plan, level
// and life record). The upstream's values (his jobs, roles, city districts, Kafras, Tool Dealers, temperaments) are
// read from his exports at run time, never copied; the fork's own tables (class families, features and the words
// that name them, place tags, the fork's names for parts of towns his districts leave out) live here or in the
// fork's town layout, and the voices in voices.mjs. It must not reach into bots, read files or read a clock:
// callers pass plain data and the time.
import { jobs, roles } from "../../../../server/bots/builds.mjs"
import { cityDistricts } from "../../../../server/bots/cities.mjs"
import { kafras, toolDealers } from "../../../../server/bots/errands.mjs"
import { createLife } from "../../../../server/world/life.mjs"
import { forkAreas } from "../towns.mjs"
import { castVoice, leaningIds, voices as voiceIds } from "./voices.mjs"

/**
 * Every fact, by name: whose it is (`place`, `speaker`, or `world` for what holds everywhere at once, such as the
 * War of Emperium) and what it holds (`one` value, a `set` of values, or `yesno`). A card may use only these; the
 * content checks refuse any other name (spec 01, "Facts"). A card names place and world facts as they are, and
 * speaker facts with the part they belong to.
 * @type {Readonly<Record<string, { scope: "place" | "speaker" | "world", kind: "one" | "set" | "yesno" }>>}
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
  "speaker.leaning": { scope: "speaker", kind: "one" },
  "speaker.sitting": { scope: "speaker", kind: "yesno" },
  "speaker.recent": { scope: "speaker", kind: "set" },
  "speaker.carries": { scope: "speaker", kind: "set" },
  "speaker.reborn": { scope: "speaker", kind: "yesno" },
  "siege.on": { scope: "world", kind: "yesno" },
  "siege.today": { scope: "world", kind: "yesno" },
  "siege.yesterday": { scope: "world", kind: "yesno" },
  "siege.endedToday": { scope: "world", kind: "yesno" },
})

/** Reborn: the transcendent jobs, High Novice to Gypsy, riding forms included (rAthena's e_job, 4001 to 4022). */
export const isReborn = (/** @type {number | undefined} */ jobId) => jobId !== undefined && jobId >= 4001 && jobId <= 4022

/**
 * The towns a bot has certainly been to because of its class: where its first class and its class change job, and
 * Juno for a reborn bot, whose rebirth begins there (docs/living-world/world/classes.md, "Summary", sure for
 * Bifrost's server). A first visit to one of them would be false. The Archer guild is in the Archer Village, reached
 * through Payon; the Thief guild is under the Pyramids, reached through Morroc. Job changes outside any town (the
 * Monk's abbey, the Assassin's and the Rogue's guilds) add none.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const jobTowns = Object.freeze({
  Knight: ["izlude", "prontera"], Crusader: ["izlude", "prontera"],
  Wizard: ["geffen"], Sage: ["geffen", "yuno"],
  Hunter: ["payon", "hugel"], Bard: ["payon", "comodo"], Dancer: ["payon", "comodo"],
  Priest: ["prontera"], Monk: ["prontera"],
  Blacksmith: ["alberta", "einbroch"], Alchemist: ["alberta", "aldebaran"],
  Assassin: ["morocc"], Rogue: ["morocc"],
  "Lord Knight": ["izlude", "prontera", "yuno"], Paladin: ["izlude", "prontera", "yuno"],
  "High Wizard": ["geffen", "yuno"], Professor: ["geffen", "yuno"],
  Sniper: ["payon", "hugel", "yuno"], Clown: ["payon", "comodo", "yuno"], Gypsy: ["payon", "comodo", "yuno"],
  "High Priest": ["prontera", "yuno"], Champion: ["prontera", "yuno"],
  Whitesmith: ["alberta", "einbroch", "yuno"], Creator: ["alberta", "aldebaran", "yuno"],
  "Assassin Cross": ["morocc", "yuno"], Stalker: ["morocc", "yuno"],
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
/**
 * The Novice and the six first classes, with their High and Baby forms (rAthena's job ids 0 to 6, 4001 to 4007 and
 * 4023 to 4029): jobs a character passes through on its way to the class it will play.
 */
const beginnerJobs = new Set([0, 4001, 4023].flatMap(novice => [0, 1, 2, 3, 4, 5, 6].map(step => novice + step)))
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
  // Not "sanctuary": Sanctuary is also a Priest's skill, said anywhere. Not "castle": War of Emperium castles are
  // talked about in every town, so a castle line needs a district or a town instead (phase 1e).
  church: ["church", "churches", "cathedral", "chapel"],
  inn: ["inn", "inns"],
  // Phase 1e, batch 4: each listed only where the test world showed it plainly (towns.yaml names the picture).
  "christmas-tree": ["christmas tree", "christmas trees"],
  casino: ["casino", "casinos"],
  pond: ["pond", "ponds"],
  moat: ["moat", "moats"],
  bridge: ["bridge", "bridges"],
  blossom: ["cherry blossom", "cherry blossoms", "cherry tree", "cherry trees", "blossom", "blossoms"],
  kafra: [],
  "tool-dealer": [],
})
const featurePatterns = Object.entries(features)
  .filter(([, words]) => words.length)
  .map(([id, words]) => /** @type {const} */ ([id, new RegExp(`\\b(?:${words.map(word => word.replace(/ /g, "\\s+")).join("|")})\\b`, "i")]))

/** Climate and culture a sheet may give a town; phase 1e adds to the list as it fills the sheets. */
export const placeTags = Object.freeze(["capital", "snowy", "desert", "eastern", "seaside", "jungle", "dead", "festive", "sky", "industrial", "canyon"])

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

/** The 27 voices lines are written in, and the leanings inside ten of them (voices.mjs). */
export const voices = voiceIds
export const leanings = leaningIds

/** An item id as a card names one in `speaker.carries`: rAthena's ids are whole numbers. */
const itemIdPattern = /^[1-9]\d{0,6}$/

/**
 * @typedef {Set<string> | boolean | undefined} FactValue  undefined while the fact is unknown, which meets no need
 * @typedef {Record<string, FactValue>} Facts
 * @typedef {{ fact: string, op: "all" | "any" | "none", values: string[] } | { fact: string, op: "is", value: boolean }} Condition
 * @typedef {{ x: number, y: number }} Cell
 * @typedef {{ id: string, x: number, y: number, radius: number }} Feature
 * @typedef {{ name: string, kind: string, x: number, y: number, radius: number }} District
 * @typedef {{ complete?: boolean, tags?: string[], weather?: string, everywhere?: string[], features?: Feature[] }} Sheet
 * @typedef {object} Place
 * @property {string} town  the map id
 * @property {Set<string> | undefined} tags  undefined while the sheet records none
 * @property {string | undefined} weather
 * @property {Set<string>} everywhere  features true anywhere in the town
 * @property {Feature[]} features  those on the sheet, then the Kafras and Tool Dealer from his errand tables
 * @property {Set<string>} featureIds  every feature anywhere in the town
 * @property {boolean} complete  whether the whole town was checked, so a card may rest on a feature being absent
 * @property {District[]} districts  his, for this town, then the fork's names for what his leave out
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
      complete: sheet.complete === true,
      districts: districtsOf(town),
    })
  }
  return { towns }
}

/**
 * The districts that name parts of a town: his (with the fork's renames, addons/atelier/server/towns.mjs), then the fork's own
 * names for the parts his leave out, which only Town talk reads.
 * @param {string} town
 * @returns {District[]}
 */
export const districtsOf = town => [...(cityDistricts[town] ?? []), ...(forkAreas[town] ?? [])]

/** @type {Set<string>} An empty fact, shared: callers never change a fact's set. */
const nothing = new Set()

/**
 * The district round `at` in `town` (spec 01: by position): the nearest whose circle covers it, if any, his or the
 * fork's.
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
 * Outside a town the place facts are known and empty, except tags and weather, which only a sheet knows. The world
 * facts (the War of Emperium's) are the same everywhere and come with the place's; unknown when not given.
 * @param {Places} places
 * @param {string} map
 * @param {Cell} at
 * @param {number} [reach]
 * @param {WorldFacts} [world]
 * @returns {Facts}
 */
export function placeFacts(places, map, at, reach = 0, world = unknownWorld) {
  const place = places.towns.get(map)
  if (!place) {
    return {
      "place.town": nothing, "place.inTown": false, "place.district": nothing, "place.districtKind": nothing,
      "place.here": nothing, "place.features": nothing, "place.tags": undefined, "place.weather": undefined, ...world,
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
    ...world,
  }
}

/**
 * The world facts: whether a War of Emperium is on, starts later today, or ran yesterday (siege.mjs `siegeAt`).
 * @typedef {{ "siege.on"?: boolean, "siege.today"?: boolean, "siege.yesterday"?: boolean, "siege.endedToday"?: boolean }} WorldFacts
 */
/** @type {WorldFacts} World facts nobody has worked out: unknown, so they meet no need. */
const unknownWorld = Object.freeze({ "siege.on": undefined, "siege.today": undefined, "siege.yesterday": undefined, "siege.endedToday": undefined })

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
 * @property {Iterable<number>} [carries]  the ids of the items in its bag, worn ones left out; undefined when not known
 * @property {{ voice: string, leaning?: string }} [cast]  its voice from the layer's book (voices.mjs `createVoiceBook`);
 *   without it the voice is picked afresh, as the harness and tests do
 */

const jobByName = new Map(jobs.map(job => [job.name, job]))
const jobById = new Map(jobs.map(job => [job.id, job]))
const one = (/** @type {string | undefined} */ value) => (value === undefined ? undefined : new Set([value]))

/** The band of a Base Level, or undefined. @param {number | undefined} level */
export function levelBand(level) {
  if (!Number.isInteger(level)) return undefined
  return levelBands.find(([low, high]) => /** @type {number} */ (level) >= low && /** @type {number} */ (level) <= high)?.[2]
}

/**
 * A bot's voice and leaning (voices.mjs): a weighted pick from a hash of its username, by its temperament,
 * aspiration and class, so it never changes. Undefined until its life record says its temperament and aspiration.
 * @param {SpeakerView} view
 */
export function voiceOf(view) {
  if (view.cast) return view.cast
  const job = view.job ?? (view.jobId !== undefined ? jobById.get(view.jobId)?.name : undefined)
  return castVoice({ username: view.username, job, temperament: view.life?.temperament, aspiration: view.life?.aspiration })
}

/**
 * What a speaker has just done, from his life memories, which keep wall-clock times. His `quest` memory is written
 * for every quest news line (setting out, giving up, leading a party, handing in), so it can't say a quest was
 * done: `questDone` comes from `questDoneAt`, which the observer sets. A first visit leaves out the bot's home town
 * and the first map it ever recorded, where every bot notes a discovery on its first world pulse, and the towns its
 * class has been to for its job changes (`jobTowns`).
 * @param {SpeakerView} view
 * @param {number} now  wall clock, ms
 */
function recentOf(view, now) {
  const recent = new Set()
  const fresh = (/** @type {number | undefined} */ at) => typeof at === "number" && now >= at && now - at <= recentFor
  if (fresh(view.questDoneAt)) recent.add("questDone")
  const firstMap = Object.keys(view.life?.visits ?? {})[0]
  const known = jobTowns[view.job ?? ""] ?? []
  for (const memory of view.life?.memories ?? []) {
    if (!fresh(memory.at)) continue
    if (memory.kind === "died") recent.add("died")
    else if (memory.kind === "trade") recent.add("traded")
    else if (memory.kind === "discovery" && memory.map === view.map && memory.map !== view.home && memory.map !== firstMap && !known.includes(memory.map ?? "")) recent.add("firstVisit")
  }
  return recent
}

/** The class family of a job by its name in the upstream's `jobs`, or undefined for a name he doesn't have. @param {string} name */
export const familyOfJobName = name => {
  const job = jobByName.get(name)
  return job ? familyOfJob.get(job.id) : undefined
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
  const cast = voiceOf(view)
  /** @type {Facts} */
  const facts = {
    // A Novice or a first class has no family here, though the table knows one. The class cards were written and
    // checked for bots of a second class or beyond; an apprentice of his v0.11.0 (a Novice, Swordsman or Thief on its
    // way up, bots/careers.mjs) has none of the skills and years they speak of, so it is left with the cards that
    // ask for no class.
    "speaker.family": one(jobId === undefined || beginnerJobs.has(jobId) ? undefined : familyOfJob.get(jobId)),
    "speaker.job": one(view.job ?? job?.name),
    "speaker.archetype": one(job?.archetype),
    "speaker.role": one(view.role),
    "speaker.level": one(levelBand(view.level)),
    "speaker.temperament": one(life?.temperament),
    "speaker.aspiration": one(life?.aspiration),
    "speaker.voice": one(cast?.voice),
    // A voice without leanings has none, which is known: a card asking for a leaning doesn't fit it.
    "speaker.leaning": cast ? (cast.leaning ? new Set([cast.leaning]) : nothing) : undefined,
    "speaker.sitting": typeof view.sitting === "boolean" ? view.sitting : undefined,
    "speaker.recent": life ? recentOf(view, now) : undefined,
    "speaker.reborn": jobId === undefined ? undefined : isReborn(jobId),
  }
  // What a bot carries is read from its bag only when a card asks: most cards don't, and a bag holds dozens of items.
  /** @type {Set<string> | undefined | null} */
  let carries = null
  Object.defineProperty(facts, "speaker.carries", {
    enumerable: true,
    get: () => (carries === null ? (carries = view.carries ? new Set(Array.from(view.carries, String)) : undefined) : carries),
  })
  return facts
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
 * The values each fact may take in a card, for the content checks; undefined for yes-or-no facts, and a pattern for
 * `speaker.carries`, which takes any item id. Towns are those with a fact sheet; the rest come from his exports and
 * the fork's tables above.
 * @param {Places} places
 * @returns {Map<string, Set<string> | RegExp | undefined>}
 */
export function vocabulary(places) {
  const districts = [...Object.values(cityDistricts).flat(), ...Object.values(forkAreas).flat()]
  const life = lifeValues()
  return new Map(/** @type {[string, Set<string> | RegExp | undefined][]} */ ([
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
    ["speaker.leaning", new Set(leanings)],
    ["speaker.sitting", undefined],
    ["speaker.recent", new Set(recentKinds)],
    ["speaker.carries", itemIdPattern],
    ["siege.on", undefined],
    ["siege.today", undefined],
    ["siege.yesterday", undefined],
    ["siege.endedToday", undefined],
    ["speaker.reborn", undefined],
  ]))
}
