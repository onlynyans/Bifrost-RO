// @ts-check
// Atelier (spec 01, "Cards"): schema 1 for written cards. One shape for every beat (who, say,
// emote, wait), where each variant of `say` is one thought in one to three messages; the operators all, any and
// none, and true or false for yes-or-no facts; the cast, a and an
// exchange's b standing near it; needs and preferences in the closed list of facts (facts.mjs); the reserved keys
// later schemas define, refused; and the rule that a line naming a feature needs it. Split from cards.mjs, which
// loads the files, checks the fact sheets and his lines, and indexes what passes. A solo card may also carry asker
// lead-ins (`asked`): what another bot says first, each with the replies the card's speaker gives (asked.mjs plays them).
// It must not read files or reach into bots.
import { emotes } from "../../../../server/bots/builds.mjs"
import { factList, familyOfJobName, featuresNamed } from "./facts.mjs"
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

const cardKeys = new Set(["id", "tier", "moment", "reviewed", "cast", "needs", "prefer", "beats", "elsewhere", "repeat", "retired", "asked"])
/**
 * A card carries at most this many lead-ins. A lead-in is one thing said, with the replies to it, so one remark in
 * three tempers that each want their own reply is three lead-ins.
 */
export const leadsMost = 6
/** A lead-in and a reply are one message or two each: the whole moment is a few seconds long. */
export const leadMessagesMost = 2
/**
 * The reply comes this many seconds after the lead-in. A fixed, short wait, so the longest moment the schema allows
 * (two messages, the wait, two more) runs 6 seconds, well inside the 12-second hold.
 */
export const answerWait = 2
const leadKeys = new Set(["id", "reviewed", "by", "needs", "say", "reply", "retired"])
const leadIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const beatKeys = new Set(["who", "say", "emote", "wait"])
const idPattern = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/

/**
 * @typedef {import("./facts.mjs").Condition} Condition
 * @typedef {import("./lines.mjs").Variant} Variant
 * @typedef {{ who: string, say: Variant[], emote?: string, wait?: number, gate?: import("./lines.mjs").Gate }} Beat  `say`: the
 *   variants, one picked each time; `gate`, worked out once here, lets choosing decide a beat without slots by its voices
 * @typedef {object} Card
 * @property {string} id
 * @property {string} file
 * @property {string} [pool]  his pool, for one of his own lines
 * @property {string} tier
 * @property {number} rank  the tier's place in `tiers`
 * @property {string} moment
 * @property {boolean} reviewed  whether the checker agent has passed it and the host has approved its batch's sample;
 *   cards not yet reviewed play only where the setting allows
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
 * @property {boolean} voiced  whether a variant is written for some voices only, or marked neutral
 * @property {Record<string, ReadonlySet<string>>} named  by part, the voices and leanings the card has a variant for:
 *   choosing prefers a card in the speaker's own voice
 * @property {Lead[]} [asked]  its asker lead-ins: what another bot may say to its speaker, and what the speaker answers
 *
 * One asker lead-in: one thing another bot says first, in as many voices as it has variants, and the replies the
 * card's speaker gives to it. Every reply answers every variant of the lead-in; a wording that needs a reply of its
 * own is a lead-in of its own.
 * @typedef {object} Lead
 * @property {string} id  unique within its card
 * @property {boolean} reviewed  its own mark: the card was read long before its lead-ins
 * @property {string} [retired]  why it is never played
 * @property {Condition[]} by  what the asker must be
 * @property {Condition[]} place  place and world needs, checked where the asker stands
 * @property {Beat} beat  the lead-in itself, said by part b
 * @property {Beat} reply  what the card's speaker, part a, answers a moment later, by its own voice
 */

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)

/**
 * The conditions of one fact (spec 01: `all`, `any` and `none`, or true or false for yes-or-no facts).
 * @param {string} fact
 * @param {any} raw
 * @param {string} where
 * @param {{ vocab: Map<string, Set<string> | RegExp | undefined> }} context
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
  // Item ids may be written as numbers, as YAML reads 909; facts hold them as text.
  const ids = allowed instanceof RegExp
  /** @type {Condition[]} */
  const conditions = []
  for (const [op, given] of Object.entries(raw)) {
    if (op !== "all" && op !== "any" && op !== "none") {
      error(where, `unknown operator ${op}: all, any or none`)
      continue
    }
    const list = Array.isArray(given) && ids ? given.map(value => (Number.isInteger(value) ? String(value) : value)) : given
    if (!Array.isArray(list) || !list.length || list.some(value => typeof value !== "string")) {
      error(where, `${op} takes a list of values`)
      continue
    }
    const unknown = list.filter(value => (ids ? !allowed.test(value) : !allowed.has(value)))
    if (unknown.length) error(where, ids ? `${fact} takes item ids: ${unknown.join(", ")} is not one` : `unknown value for ${fact}: ${unknown.join(", ")}`)
    if (op === "all" && spec.kind === "one" && new Set(list).size > 1) error(where, `${fact} holds one value, so all of ${list.join(", ")} is never met`)
    if (op === "none" && fact === "speaker.carries") error(where, "a line can say what a bot carries, not what it lacks: its bag isn't known before its first look")
    conditions.push({ fact, op, values: [...new Set(list)] })
  }
  return conditions
}

/**
 * Spec 01 (as changed after phase 1a): a card may rest on a feature being absent (`none` on place.here or
 * place.features) only in towns whose fact sheet is marked complete, since the sheets list only what someone
 * checked. So such a card must also need place.town, naming complete towns only.
 * @param {Condition[]} place  the card's place needs
 * @param {import("./facts.mjs").Places} places
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 */
function checkAbsence(place, places, where, error) {
  if (!place.some(condition => (condition.fact === "place.here" || condition.fact === "place.features") && condition.op === "none")) return
  const towns = place.find(condition => condition.fact === "place.town" && condition.op !== "none" && "values" in condition)
  const values = towns && "values" in towns ? towns.values : []
  const open = values.filter(town => !places.towns.get(town)?.complete)
  if (!values.length) error(where, "rests on a feature being absent, which only a complete fact sheet can say: also need place.town, naming towns whose sheet is complete")
  else if (open.length) error(where, `rests on a feature being absent, but the fact sheet of ${open.join(", ")} isn't marked complete`)
}

/**
 * `needs` or `prefer`: place and world facts as they are, speaker facts named with their part
 * (`a.speaker.temperament`). World facts are kept with the place's, which carry them (facts.mjs `placeFacts`).
 * @param {any} raw
 * @param {string[]} parts
 * @param {string} where
 * @param {{ vocab: Map<string, Set<string> | RegExp | undefined> }} context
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
 * @param {{ vocab: Map<string, Set<string> | RegExp | undefined> }} context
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
        error(`${where}.${part}.${key}`, factList[key] ? `a part needs speaker facts; ${factList[key].scope} facts go in needs` : `unknown fact ${key}`)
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
 * "The voice": one thought may take up to three messages, the way people type in chat). Written as a map, it names
 * the voices or leanings that say it, `{ voices: [gloomy, direct.bare-reason], say: ... }`: a speaker of one of those
 * says such a variant instead of the ones that name no voice (lines.mjs `variantsFor`), so one card can carry a
 * subject in several voices (the fe-dialogue skill's casting page).
 * @param {unknown} raw
 * @param {string[]} parts
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 * @param {{ vocab: Map<string, Set<string> | RegExp | undefined> }} context
 * @returns {Variant}
 */
function checkVariant(raw, parts, where, error, context) {
  if (isMap(raw)) {
    const given = /** @type {Record<string, unknown>} */ (raw)
    for (const key of Object.keys(given)) if (key !== "voices" && key !== "say" && key !== "neutral") error(where, `unknown key ${key}: a variant written as a map has voices or neutral, and say`)
    const known = new Set([...(/** @type {Set<string>} */ (context.vocab.get("speaker.voice")) ?? []), ...(/** @type {Set<string>} */ (context.vocab.get("speaker.leaning")) ?? [])])
    const voices = given.voices
    // neutral: true marks an ordinary variant flat enough that the ten newer voices may say it too (lines.mjs).
    if (given.neutral !== undefined && given.neutral !== true) error(`${where}.neutral`, "neutral: true, or leave it out")
    if (given.neutral === true && voices !== undefined) error(where, "a variant is written for some voices or neutral, not both")
    if (voices === undefined && given.neutral !== true) error(where, "a variant written as a map names its voices, or says neutral: true")
    else if (voices !== undefined && (!Array.isArray(voices) || !voices.length || voices.some(id => typeof id !== "string"))) error(`${where}.voices`, "voices: a list of voice or leaning ids")
    else if (Array.isArray(voices)) for (const id of voices) if (!known.has(id)) error(`${where}.voices`, `unknown voice or leaning ${id}`)
    if (isMap(given.say) || given.say === undefined) error(`${where}.say`, "say: one message, or a list of one to three")
    const variant = /** @type {Variant} */ (checkVariant(given.say, parts, `${where}.say`, error, context))
    if (Array.isArray(voices)) variant.voices = [...new Set(voices.filter(id => typeof id === "string"))]
    if (given.neutral === true) variant.neutral = true
    return variant
  }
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
 * @param {{ vocab: Map<string, Set<string> | RegExp | undefined> }} context
 * @returns {Beat[]}
 */
/**
 * What choosing needs to know about a beat's variants without reading them: the voices they name, whether one is
 * neutral or ordinary, and whether any has a slot (then the slots must be tried, and canFill reads the variants).
 * @param {Variant[]} say
 * @returns {import("./lines.mjs").Gate}
 */
function gateOf(say) {
  return {
    named: new Set(say.flatMap(variant => variant.voices ?? [])),
    neutral: say.some(variant => !variant.voices && variant.neutral === true),
    ordinary: say.some(variant => !variant.voices),
    slotted: say.some(variant => variant.some(message => message.parts.some(part => "slot" in part && part.slot !== "cast"))),
  }
}

function checkBeats(raw, moment, parts, where, error, context) {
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
    const say = Array.isArray(beat.say) ? beat.say.map((variant, index) => checkVariant(variant, parts, `${at}.say[${index}]`, error, context)) : []
    if (!say.length && beat.emote === undefined) error(at, "a beat says something, emotes, or both")
    // What a listener heard is noted when a line is said: an exchange that opened with an emote alone would leave
    // them due, and a second moment would start over the first.
    if (!solo && index === 0 && !say.length) error(at, "an exchange opens with a line: its first beat says something")
    if (solo && !say.length) error(at, "a solo line says something")
    beats.push({ who: beat.who, say, emote: beat.emote, wait: beat.wait, gate: gateOf(say) })
  }
  for (const part of solo ? [] : parts) if (!beats.some(beat => beat.who === part && beat.say.length)) error(where, `${part} never speaks`)
  return beats
}

/**
 * Written cards (spec 01, "Cards").
 * @param {any} list
 * @param {string} file
 * @param {{ places: import("./facts.mjs").Places, vocab: Map<string, Set<string> | RegExp | undefined> }} context
 * @param {(where: string, message: string) => void} error
 * @param {(where: string, message: string) => void} [warn]  where a retired card's problems go
 * @returns {Card[]}
 */
export function checkCards(list, file, context, error, warn = error) {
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
    // A retired card never plays: anything else wrong with it is a warning, so a later rename of a district, voice,
    // slot or fact can't refuse held.yaml and switch Town talk off. Its id stays an error, since two cards can't share one.
    const retiredCard = typeof raw.retired === "string" && raw.retired.trim() !== ""
    const cardError = retiredCard ? (/** @type {string} */ at, /** @type {string} */ message) => warn(at, `in a retired card: ${message}`) : error
    seen.add(raw.id)
    if (!tiers.includes(raw.tier)) cardError(`${where}.tier`, `tier: ${tiers.join(" or ")}`)
    if (!moments.includes(raw.moment)) cardError(`${where}.moment`, `moment: ${moments.join(", ")}`)
    if (typeof raw.reviewed !== "boolean") cardError(`${where}.reviewed`, "reviewed: true once the checker agent has passed it and the host has approved its batch's sample, false until then")
    if (raw.retired !== undefined && (typeof raw.retired !== "string" || !raw.retired.trim())) cardError(`${where}.retired`, "retired: why it is never chosen")
    if (raw.repeat !== undefined && (!Number.isInteger(raw.repeat) || raw.repeat < 1)) cardError(`${where}.repeat`, "repeat: its own no-repeat window, in whole minutes")
    if (raw.elsewhere !== undefined && !context.places.towns.has(raw.elsewhere)) cardError(`${where}.elsewhere`, `elsewhere names a town with a fact sheet; ${raw.elsewhere} has none`)
    const { parts, cast, within } = checkCast(raw.cast, raw.moment, `${where}.cast`, context, cardError)
    const needs = checkNeeds(raw.needs, parts, `${where}.needs`, context, cardError)
    const prefer = checkNeeds(raw.prefer, parts, `${where}.prefer`, context, cardError)
    // A retired card never plays, so its length at the longest fill doesn't matter: its words are kept as written.
    const beatError = raw.retired === undefined ? error : (/** @type {string} */ at, /** @type {string} */ message) => { if (!/at its longest fill; the limit is/.test(message)) cardError(at, message) }
    const beats = checkBeats(raw.beats, raw.moment, parts, `${where}.beats`, beatError, context)
    for (const part of parts) cast[part].push(...needs.cast[part])
    const place = [...needs.place]
    if (typeof raw.elsewhere === "string") place.push({ fact: "place.town", op: "none", values: [raw.elsewhere] })
    // A retired card keeps its original words, so a feature word added after it was written doesn't refuse it.
    if (raw.retired === undefined) checkFeatureWords(beats, needs.place, raw.elsewhere, context.places, where, cardError)
    checkAbsence(needs.place, context.places, `${where}.needs`, cardError)
    checkSiegeWords(beats, where, cardError)
    const positive = [...needs.place, ...Object.values(cast).flat()].filter(condition => condition.op !== "none").length
    const asked = raw.asked === undefined ? undefined : checkAsked(raw, cast.a ?? [], needs.place, where, context, cardError, warn)
    found.push({
      id: raw.id, file, tier: raw.tier, rank: tiers.indexOf(raw.tier), moment: raw.moment, reviewed: raw.reviewed === true,
      retired: raw.retired, elsewhere: raw.elsewhere, repeat: (raw.repeat ?? 0) * 60000, place, cast, within,
      preferPlace: prefer.place, preferCast: prefer.cast, specificity: positive, beats,
      slotted: beats.some(beat => beat.say.some(variant => variant.some(message => message.parts.some(part => "slot" in part && part.slot !== "cast")))),
      voiced: beats.some(beat => beat.say.some(variant => variant.voices !== undefined || variant.neutral === true)),
      named: Object.fromEntries(parts.map(part => [part, new Set(beats.filter(beat => beat.who === part).flatMap(beat => beat.say.flatMap(variant => variant.voices ?? [])))])),
      asked,
    })
  }
  return found
}

/**
 * The families a part is pinned to, and the jobs when it is pinned by job: what `speaker.family` or `speaker.job`
 * with `any` or `all` leave it (both hold one value, so `all: [swordman]` pins as `any` does). Undefined when it
 * names neither. The listing of lead-ins (addons/atelier/scripts/asked-pairs.mjs) reads classes the same way.
 * @param {readonly Condition[]} conditions
 * @returns {{ families: Set<string>, jobs?: Set<string> } | undefined}
 */
export function pinnedClass(conditions) {
  const any = (/** @type {string} */ fact) => {
    const found = conditions.find(condition => condition.fact === fact && (condition.op === "any" || condition.op === "all"))
    return found && "values" in found ? found.values : undefined
  }
  const jobs = any("speaker.job")
  if (jobs) return { families: new Set(jobs.map(name => familyOfJobName(name) ?? "")), jobs: new Set(jobs) }
  const families = any("speaker.family")
  return families ? { families: new Set(families) } : undefined
}

/**
 * Whether a lead-in's `by` keeps the asker out of the class the card's own speaker is pinned to, so nobody asks about
 * their own class: it leaves those families out, or pins families or jobs that are none of them. A card pinned by job
 * may be asked by another job of the same family (a Wizard asks a Sage).
 * @param {readonly Condition[]} by
 * @param {{ families: Set<string>, jobs?: Set<string> }} pinned
 */
function asksFromOutside(by, pinned) {
  const left = by.find(condition => condition.fact === "speaker.family" && condition.op === "none")
  if (left && "values" in left && [...pinned.families].every(family => left.values.includes(family))) return true
  const asker = pinnedClass(by)
  if (!asker) return false
  if (pinned.jobs && asker.jobs) return [...asker.jobs].every(job => !pinned.jobs?.has(job))
  return [...asker.families].every(family => !pinned.families.has(family))
}

/**
 * A card's asker lead-ins (`asked`): one to six, on a solo idle card, each with its written replies. Only what is
 * mechanical and rests on the fork's own lists is checked here, since a refused file leaves Town talk off on a first
 * start: the shape, the conditions, the lines of both speakers, and that nobody asks about their own class. Whether
 * each reply answers each variant of its lead-in, and whether a class word is fair, is read by the checker
 * (addons/atelier/scripts/asked-pairs.mjs lists them).
 * @param {any} raw  the card as written
 * @param {readonly Condition[]} answerer  what the card's own speaker must be
 * @param {readonly Condition[]} cardPlace  the card's own place needs: where its speaker stands, so where a reply is said
 * @param {string} where
 * @param {{ places: import("./facts.mjs").Places, vocab: Map<string, Set<string> | RegExp | undefined> }} context
 * @param {(where: string, message: string) => void} error
 * @param {(where: string, message: string) => void} warn  where a retired lead-in's problems go
 * @returns {Lead[] | undefined}
 */
function checkAsked(raw, answerer, cardPlace, where, context, error, warn) {
  const at = `${where}.asked`
  const given = raw.asked
  if (raw.moment !== "idle") error(at, "only a solo idle card can be asked about: an exchange has its own beats, and a bot on an errand is busy")
  if (!Array.isArray(given) || !given.length || given.length > leadsMost) {
    error(at, `asked: a list of one to ${leadsMost} lead-ins, each with id, reviewed, say and reply${isMap(given) ? " (read and leads are gone: list the lead-ins straight under asked)" : ""}`)
    if (!Array.isArray(given)) return undefined
  }
  const pinned = pinnedClass(answerer)
  const seen = new Set()
  /** @type {Lead[]} */
  const leads = []
  for (const [index, lead] of given.entries()) {
    const spot = isMap(lead) && typeof lead.id === "string" ? `${at}.${lead.id}` : `${at}[${index}]`
    if (!isMap(lead)) {
      error(spot, "a lead-in is a map: id, reviewed, by, needs, say, reply")
      continue
    }
    const retired = typeof lead.retired === "string" && lead.retired.trim() !== ""
    const leadError = retired ? (/** @type {string} */ place, /** @type {string} */ message) => warn(place, `in a retired lead-in: ${message}`) : error
    for (const key of Object.keys(lead)) {
      if (key === "answers") leadError(spot, "answers is gone: a lead-in carries its own replies now. Write reply, with a variant for each voice that answers in its own way")
      else if (key === "read") leadError(spot, "read is gone: a reply no longer follows the card's own line, so there is no fingerprint to keep. Leave it out")
      else if (!leadKeys.has(key)) leadError(spot, `unknown key ${key}`)
    }
    if (typeof lead.id !== "string" || !leadIdPattern.test(lead.id)) error(spot, "id: lowercase words joined by hyphens, such as what-like")
    else if (seen.has(lead.id)) error(spot, "id used twice on this card")
    seen.add(lead.id)
    if (typeof lead.reviewed !== "boolean") leadError(`${spot}.reviewed`, "reviewed: true once the checker has read every reply against every variant of the lead-in and the host has approved its sample, false until then")
    if (lead.retired !== undefined && !retired) error(`${spot}.retired`, "retired: why it is never played")
    /** @type {Condition[]} */
    const by = []
    if (lead.by !== undefined && !isMap(lead.by)) leadError(`${spot}.by`, "by: a map of the speaker facts the asker must meet")
    for (const [key, value] of Object.entries(isMap(lead.by) ? lead.by : {})) {
      if (factList[key]?.scope !== "speaker") leadError(`${spot}.by.${key}`, factList[key] ? `by takes speaker facts; ${factList[key].scope} facts go in the lead-in's needs` : `unknown fact ${key}`)
      else by.push(...checkCondition(key, value, `${spot}.by.${key}`, context, leadError))
    }
    for (const key of Object.keys(isMap(lead.needs) ? lead.needs : {})) {
      if (/(^|\.)speaker\./.test(key)) leadError(`${spot}.needs.${key}`, "a lead-in's needs are place facts, checked where the asker stands; what the asker must be goes in by")
    }
    const place = checkNeeds(isMap(lead.needs) ? Object.fromEntries(Object.entries(lead.needs).filter(([key]) => !/(^|\.)speaker\./.test(key))) : lead.needs, [], `${spot}.needs`, context, leadError).place
    // A lead-in may rest on a feature being absent only where the fact sheet is complete, as a card may: its own
    // town need says where, or else the card's (the asker stands within 7 cells of the card's speaker).
    checkAbsence(place.some(condition => condition.fact === "place.town") ? place : [...place, ...cardPlace.filter(condition => condition.fact === "place.town")], context.places, `${spot}.needs`, leadError)
    if (pinned && !asksFromOutside(by, pinned)) {
      leadError(`${spot}.by`, `nobody asks about their own class: this card's speaker is ${[...(pinned.jobs ?? pinned.families)].join(" or ")}, so by leaves that out (speaker.family: { none: [${[...pinned.families].join(", ")}] }) or names another class`)
    }
    if (!Array.isArray(lead.say) || !lead.say.length) leadError(`${spot}.say`, "say: a list of variants, one picked each time")
    const say = Array.isArray(lead.say) ? lead.say.map((/** @type {unknown} */ variant, /** @type {number} */ order) => checkVariant(variant, ["a", "b"], `${spot}.say[${order}]`, leadError, context)) : []
    for (const variant of say) {
      if (variant.length > leadMessagesMost) leadError(`${spot}.say`, `a lead-in is one message or two: "${variant[0].text}" opens a thought of ${variant.length}`)
      // {district} fills from where the card's own speaker stands, and the lead-in is said from the asker's cell.
      for (const message of variant) if (message.parts.some(part => "slot" in part && part.slot === "district")) leadError(`${spot}.say`, `"${message.text}" names {district}, which is the answerer's and not the asker's; need a district in the lead-in's needs and write its name`)
    }
    // The reply is required: there is no falling back to the card's own line, which was written to be said unprompted.
    if (!Array.isArray(lead.reply) || !lead.reply.length) leadError(`${spot}.reply`, "reply: what the card's speaker answers, as a list of variants like say. A lead-in without a reply is not played")
    const answer = Array.isArray(lead.reply) ? lead.reply.map((/** @type {unknown} */ variant, /** @type {number} */ order) => checkVariant(variant, ["a", "b"], `${spot}.reply[${order}]`, leadError, context)) : []
    for (const variant of answer) if (variant.length > leadMessagesMost) leadError(`${spot}.reply`, `a reply is one message or two: "${variant[0].text}" opens a thought of ${variant.length}`)
    /** @type {Beat} */
    const beat = { who: "b", say, emote: undefined, wait: undefined, gate: gateOf(say) }
    /** @type {Beat} */
    const reply = { who: "a", say: answer, emote: undefined, wait: answerWait, gate: gateOf(answer) }
    // The lead-in is said where the asker stands, so its feature words rest on its own needs; the reply where the
    // card's speaker stands, so on the card's.
    if (!retired) checkFeatureWords([beat], place, raw.elsewhere, context.places, spot, leadError)
    if (!retired) checkFeatureWords([reply], [...cardPlace], raw.elsewhere, context.places, `${spot}.reply`, leadError)
    checkSiegeWords([beat, reply], spot, leadError)
    leads.push({ id: String(lead.id), reviewed: lead.reviewed === true, retired: retired ? lead.retired : undefined, by, place, beat, reply })
  }
  return leads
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

/**
 * Words that mark a line as about the War of Emperium, a weekday, and a clock time, as the fe-dialogue skill's
 * checker has them (scripts/check-lines.mjs), so the two agree on what fails: a weekday or a clock time beside a
 * siege is written outright where it must be a slot (spec 01, "The siege day is a slot"). "gate" and "stairs" are
 * left out here: every town has gates, so "meet me at the south gate at nine" is no siege time (the lead's review of
 * phase 1e); the skill's checker is to drop them too.
 */
export const siegeWords = /\b(siege|sieges|woe|war of emperium|emperium|castle|castles|defen[cs]e|defend|attack(ing)?|guild war)\b/i
export const weekdayWords = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/i
export const clockWords = /\b(o'clock|(at|before|by|until|after|from) (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2}(:\d\d)?))\b/i

/**
 * A line never names a siege day or hour outright; it says {siege.day}, {siege.last} or {siege.hour}, which the
 * layer fills from the world's schedule. Each variant is read whole, its messages together, as the skill's checker
 * reads a line and its " | " parts, slots and all.
 * @param {Beat[]} beats
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 */
function checkSiegeWords(beats, where, error) {
  for (const variant of beats.flatMap(beat => beat.say)) {
    const text = variant.map(message => message.text).join(" | ")
    if (!siegeWords.test(text)) continue
    const day = weekdayWords.exec(text)
    if (day) error(where, `"${text}" names a siege day ("${day[0]}"): say {siege.day}, or {siege.last} for one that is over`)
    const hour = clockWords.exec(text)
    if (hour) error(where, `"${text}" names a clock time ("${hour[0]}") beside a siege: say {siege.hour}`)
  }
}
