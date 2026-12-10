// @ts-check
// Bifrost fork, living world (spec 01, "Cards"): schema 1 for written cards. One shape for every beat (who, say,
// emote, wait), where each variant of `say` is one thought in one to three messages; the operators all, any and
// none, and true or false for yes-or-no facts; the cast, a and an
// exchange's b standing near it; needs and preferences in the closed list of facts (facts.mjs); the reserved keys
// later schemas define, refused; and the rule that a line naming a feature needs it. Split from cards.mjs, which
// loads the files, checks the fact sheets and his lines, and indexes what passes. It must not read files or reach
// into bots.
import { emotes } from "../../bots/builds.mjs"
import { factList, featuresNamed } from "./facts.mjs"
import { checkLine, literalText, messagesMost } from "./lines.mjs"

/** Tiers, lowest first: a fitting card of a higher tier always wins (spec 01, "Choosing a card"). */
export const tiers = Object.freeze(["ambient", "contextual"])
export const moments = Object.freeze(["idle", "errand.shop", "errand.storage", "errand.save", "errand.back", "exchange"])
/** Keys later schemas define (the catalogue's relationship scenes); schema 1 refuses them, so no file means two things. */
export const reservedKeys = Object.freeze(["requires", "effects", "llm", "branches"])
/**
 * How far an exchange's second speaker may stand from its first, in cells: the director's reach. The spec began at
 * 5; the upstream's town routine keeps bots about 6 cells apart (`pickUncrowdedCell` in server/bots/cities.mjs
 * rewards up to 6 cells of room), so at 5 a small host saw almost no exchanges, and the lead set 7 on 2026-12-10.
 */
export const partnerReach = 7

const cardKeys = new Set(["id", "tier", "moment", "reviewed", "cast", "needs", "prefer", "beats", "elsewhere", "repeat", "retired"])
const beatKeys = new Set(["who", "say", "emote", "wait"])
const idPattern = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/

/**
 * @typedef {import("./facts.mjs").Condition} Condition
 * @typedef {import("./lines.mjs").Variant} Variant
 * @typedef {{ who: string, say: Variant[], emote?: string, wait?: number }} Beat  `say`: the variants, one picked each time
 * @typedef {object} Card
 * @property {string} id
 * @property {string} file
 * @property {string} [pool]  his pool, for one of his own lines
 * @property {string} tier
 * @property {number} rank  the tier's place in `tiers`
 * @property {string} moment
 * @property {boolean} reviewed  whether the host has read it; unread cards play only where the setting allows
 * @property {string} [retired]  why it is never chosen
 * @property {string} [elsewhere]  the other town its lines talk about
 * @property {number} repeat  its own no-repeat window in ms, 0 for the host's; the longer of the two applies
 * @property {Condition[]} place  its place needs, `elsewhere` included
 * @property {Record<string, Condition[]>} cast  what each part needs of its speaker
 * @property {number} within  for an exchange, how many cells from a its b may stand
 * @property {Condition[]} preferPlace
 * @property {Record<string, Condition[]>} preferCast
 * @property {number} specificity  how many needs it has, leaving out exclusions (`none`)
 * @property {Beat[]} beats
 * @property {boolean} slotted  whether a line has a slot only the place or the install can fill
 */

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)

/**
 * The conditions of one fact (spec 01: `all`, `any` and `none`, or true or false for yes-or-no facts).
 * @param {string} fact
 * @param {any} raw
 * @param {string} where
 * @param {{ vocab: Map<string, Set<string> | undefined> }} context
 * @param {(where: string, message: string) => void} error
 * @returns {Condition[]}
 */
function checkCondition(fact, raw, where, context, error) {
  const spec = factList[fact]
  if (spec.kind === "yesno") {
    if (typeof raw === "boolean") return [{ fact, op: "is", value: raw }]
    error(where, `${fact} is yes or no: write true or false`)
    return []
  }
  if (!isMap(raw) || !Object.keys(raw).length) {
    error(where, "write { all: [...] }, { any: [...] } or { none: [...] }")
    return []
  }
  const allowed = context.vocab.get(fact) ?? new Set()
  /** @type {Condition[]} */
  const conditions = []
  for (const [op, list] of Object.entries(raw)) {
    if (op !== "all" && op !== "any" && op !== "none") {
      error(where, `unknown operator ${op}: all, any or none`)
      continue
    }
    if (!Array.isArray(list) || !list.length || list.some(value => typeof value !== "string")) {
      error(where, `${op} takes a list of values`)
      continue
    }
    const unknown = list.filter(value => !allowed.has(value))
    if (unknown.length) error(where, `unknown value for ${fact}: ${unknown.join(", ")}`)
    if (op === "all" && spec.kind === "one" && new Set(list).size > 1) error(where, `${fact} holds one value, so all of ${list.join(", ")} is never met`)
    if (op === "none" && (fact === "place.here" || fact === "place.features")) {
      error(where, "the sheets list only the features someone checked, so a line can't rest on one being absent")
    }
    conditions.push({ fact, op, values: [...new Set(list)] })
  }
  return conditions
}

/**
 * `needs` or `prefer`: place facts as they are, speaker facts named with their part (`a.speaker.temperament`).
 * @param {any} raw
 * @param {string[]} parts
 * @param {string} where
 * @param {{ vocab: Map<string, Set<string> | undefined> }} context
 * @param {(where: string, message: string) => void} error
 */
export function checkNeeds(raw, parts, where, context, error) {
  /** @type {{ place: Condition[], cast: Record<string, Condition[]> }} */
  const found = { place: [], cast: Object.fromEntries(parts.map(part => [part, []])) }
  if (raw === undefined) return found
  if (!isMap(raw)) {
    error(where, "a map of facts and their conditions")
    return found
  }
  for (const [key, value] of Object.entries(raw)) {
    const named = /^([a-z]+)\.(speaker\..+)$/.exec(key)
    const fact = named ? named[2] : key
    if (!factList[fact]) error(`${where}.${key}`, `unknown fact ${fact}`)
    else if (named && !parts.includes(named[1])) error(`${where}.${key}`, `${named[1]} is not in this card's cast`)
    else if (named) found.cast[named[1]].push(...checkCondition(fact, value, `${where}.${key}`, context, error))
    else if (factList[fact].scope === "speaker") error(`${where}.${key}`, `a speaker fact names its part: a.${fact}`)
    else found.place.push(...checkCondition(fact, value, `${where}.${key}`, context, error))
  }
  return found
}

/**
 * The cast: `a`, and for an exchange `b`, standing near a, each with the speaker facts it needs.
 * @param {any} raw
 * @param {string} moment
 * @param {string} where
 * @param {{ vocab: Map<string, Set<string> | undefined> }} context
 * @param {(where: string, message: string) => void} error
 */
function checkCast(raw, moment, where, context, error) {
  const parts = moment === "exchange" ? ["a", "b"] : ["a"]
  /** @type {Record<string, Condition[]>} */
  const cast = Object.fromEntries(parts.map(part => [part, []]))
  let within = 0
  if (!isMap(raw)) {
    error(where, "cast: who plays which part (a, and b for an exchange)")
    return { parts, cast, within }
  }
  for (const name of Object.keys(raw)) if (!parts.includes(name)) error(`${where}.${name}`, `unknown cast name ${name} for a moment of ${moment}`)
  for (const part of parts) {
    if (!(part in raw)) error(where, `${moment} needs a part ${part}`)
    const body = raw[part] ?? {}
    if (!isMap(body)) {
      error(`${where}.${part}`, "a part is a map of speaker facts")
      continue
    }
    for (const [key, value] of Object.entries(body)) {
      if (key === "near" || key === "within") {
        if (part !== "b") error(`${where}.${part}.${key}`, "only b stands near another part")
      } else if (factList[key]?.scope !== "speaker") {
        error(`${where}.${part}.${key}`, factList[key] ? "a part needs speaker facts; place facts go in needs" : `unknown fact ${key}`)
      } else cast[part].push(...checkCondition(key, value, `${where}.${part}.${key}`, context, error))
    }
    if (part !== "b") continue
    if (body.near !== "a") error(`${where}.b.near`, `b stands near a (write near: a)${body.near === undefined ? "" : `; ${body.near} is not a part before it`}`)
    if (Number.isInteger(body.within) && body.within >= 1 && body.within <= partnerReach) within = body.within
    else error(`${where}.b.within`, `within: 1 to ${partnerReach} cells`)
  }
  return { parts, cast, within }
}

/**
 * One variant of a beat's `say`: one message, or a list of one to three messages the speaker says in a row (spec 01,
 * "The voice": one thought may take up to three messages, the way people type in chat).
 * @param {unknown} raw
 * @param {string[]} parts
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 * @returns {Variant}
 */
function checkVariant(raw, parts, where, error) {
  if (!Array.isArray(raw)) return [checkLine(raw, parts, where, error)]
  if (!raw.length || raw.length > messagesMost) error(where, `a variant is one message, or a list of one to ${messagesMost} messages said in a row`)
  return raw.slice(0, messagesMost).map((text, index) => checkLine(text, parts, `${where}[${index}]`, error))
}

/**
 * The beats (spec 01: one shape for every beat): a solo line has one, an exchange 2 to 4 in which both parts speak.
 * @param {any} raw
 * @param {string} moment
 * @param {string[]} parts
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 * @returns {Beat[]}
 */
function checkBeats(raw, moment, parts, where, error) {
  if (!Array.isArray(raw) || !raw.length) {
    error(where, "beats: a list of beats")
    return []
  }
  const solo = moment !== "exchange"
  if (solo && raw.length !== 1) error(where, "a solo line has one beat")
  if (!solo && (raw.length < 2 || raw.length > 4)) error(where, "an exchange has 2 to 4 beats")
  /** @type {Beat[]} */
  const beats = []
  for (const [index, beat] of raw.entries()) {
    const at = `${where}[${index}]`
    if (!isMap(beat)) {
      error(at, "a beat is a map: who, say, emote, wait")
      continue
    }
    for (const key of Object.keys(beat)) {
      if (reservedKeys.includes(key)) error(at, `${key} is reserved for a later schema`)
      else if (!beatKeys.has(key)) error(at, `unknown key ${key}`)
    }
    if (!parts.includes(beat.who)) error(`${at}.who`, `${beat.who} is not in this card's cast`)
    if (beat.emote !== undefined && !Object.hasOwn(emotes, beat.emote)) error(`${at}.emote`, `unknown emote ${beat.emote}: ${Object.keys(emotes).join(", ")}`)
    if (beat.wait !== undefined && (index === 0 || typeof beat.wait !== "number" || beat.wait < 1 || beat.wait > 10)) {
      error(`${at}.wait`, "wait: 1 to 10 seconds before a beat after the first")
    }
    if (beat.say !== undefined && (!Array.isArray(beat.say) || !beat.say.length)) error(`${at}.say`, "say: a list of variants, one picked each time")
    const say = Array.isArray(beat.say) ? beat.say.map((variant, index) => checkVariant(variant, parts, `${at}.say[${index}]`, error)) : []
    if (!say.length && beat.emote === undefined) error(at, "a beat says something, emotes, or both")
    // What a listener heard is noted when a line is said: an exchange that opened with an emote alone would leave
    // them due, and a second moment would start over the first.
    if (!solo && index === 0 && !say.length) error(at, "an exchange opens with a line: its first beat says something")
    if (solo && !say.length) error(at, "a solo line says something")
    beats.push({ who: beat.who, say, emote: beat.emote, wait: beat.wait })
  }
  for (const part of solo ? [] : parts) if (!beats.some(beat => beat.who === part && beat.say.length)) error(where, `${part} never speaks`)
  return beats
}

/**
 * Written cards (spec 01, "Cards").
 * @param {any} list
 * @param {string} file
 * @param {{ places: import("./facts.mjs").Places, vocab: Map<string, Set<string> | undefined> }} context
 * @param {(where: string, message: string) => void} error
 * @returns {Card[]}
 */
export function checkCards(list, file, context, error) {
  if (!Array.isArray(list)) {
    error("cards", "a list of cards")
    return []
  }
  /** @type {Card[]} */
  const found = []
  const seen = new Set()
  for (const [index, raw] of list.entries()) {
    if (!isMap(raw)) {
      error(`cards[${index}]`, "a card is a map")
      continue
    }
    const where = typeof raw.id === "string" ? `card ${raw.id}` : `cards[${index}]`
    for (const key of Object.keys(raw)) {
      if (reservedKeys.includes(key)) error(where, `${key} is reserved for a later schema; schema 1 refuses it`)
      else if (!cardKeys.has(key)) error(where, `unknown key ${key}`)
    }
    if (typeof raw.id !== "string" || !idPattern.test(raw.id)) error(where, "id: lowercase words joined by dots, such as plaza.fountain.coins")
    else if (seen.has(raw.id)) error(where, "id used twice in this file")
    seen.add(raw.id)
    if (!tiers.includes(raw.tier)) error(`${where}.tier`, `tier: ${tiers.join(" or ")}`)
    if (!moments.includes(raw.moment)) error(`${where}.moment`, `moment: ${moments.join(", ")}`)
    if (typeof raw.reviewed !== "boolean") error(`${where}.reviewed`, "reviewed: true once the host has read it, false until then")
    if (raw.retired !== undefined && (typeof raw.retired !== "string" || !raw.retired.trim())) error(`${where}.retired`, "retired: why it is never chosen")
    if (raw.repeat !== undefined && (!Number.isInteger(raw.repeat) || raw.repeat < 1)) error(`${where}.repeat`, "repeat: its own no-repeat window, in whole minutes")
    if (raw.elsewhere !== undefined && !context.places.towns.has(raw.elsewhere)) error(`${where}.elsewhere`, `elsewhere names a town with a fact sheet; ${raw.elsewhere} has none`)
    const { parts, cast, within } = checkCast(raw.cast, raw.moment, `${where}.cast`, context, error)
    const needs = checkNeeds(raw.needs, parts, `${where}.needs`, context, error)
    const prefer = checkNeeds(raw.prefer, parts, `${where}.prefer`, context, error)
    const beats = checkBeats(raw.beats, raw.moment, parts, `${where}.beats`, error)
    for (const part of parts) cast[part].push(...needs.cast[part])
    const place = [...needs.place]
    if (typeof raw.elsewhere === "string") place.push({ fact: "place.town", op: "none", values: [raw.elsewhere] })
    checkFeatureWords(beats, needs.place, raw.elsewhere, context.places, where, error)
    const positive = [...needs.place, ...Object.values(cast).flat()].filter(condition => condition.op !== "none").length
    found.push({
      id: raw.id, file, tier: raw.tier, rank: tiers.indexOf(raw.tier), moment: raw.moment, reviewed: raw.reviewed === true,
      retired: raw.retired, elsewhere: raw.elsewhere, repeat: (raw.repeat ?? 0) * 60000, place, cast, within,
      preferPlace: prefer.place, preferCast: prefer.cast, specificity: positive, beats,
      slotted: beats.some(beat => beat.say.some(variant => variant.some(message => message.parts.some(part => "slot" in part && part.slot !== "cast")))),
    })
  }
  return found
}

/**
 * Spec 01: a line naming a feature must need it, unless the card talks about another town that has it.
 * @param {Beat[]} beats
 * @param {Condition[]} needs
 * @param {string | undefined} elsewhere
 * @param {import("./facts.mjs").Places} places
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 */
function checkFeatureWords(beats, needs, elsewhere, places, where, error) {
  const needed = (/** @type {string} */ feature) => needs.some(condition => (condition.fact === "place.here" || condition.fact === "place.features")
    && "values" in condition && (condition.op === "all" ? condition.values.includes(feature) : condition.op === "any" && condition.values.length === 1 && condition.values[0] === feature))
  for (const message of beats.flatMap(beat => beat.say.flat())) {
    for (const feature of featuresNamed(literalText(message))) {
      if (needed(feature)) continue
      if (elsewhere && places.towns.get(elsewhere)?.featureIds.has(feature)) continue
      error(where, elsewhere
        ? `"${message.text}" names a ${feature}, which ${elsewhere}'s fact sheet doesn't list`
        : `"${message.text}" names a ${feature} but doesn't need one (place.here or place.features), nor talk about another town (elsewhere)`)
    }
  }
}
