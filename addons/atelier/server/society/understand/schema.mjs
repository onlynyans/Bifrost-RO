// @ts-check
// Atelier (spec 02, "Slots and moments" and "Content"): schema 1 for answer and reaction cards,
// the answer unit's own. It takes spec 01's card shape (id, tier, moment, reviewed, retired, cast, needs, beats with
// who, say and emote, each variant one to three messages) with tiers `answer` and `notice`, the moments and slots
// spec 02 lists, and a closed list of answer facts for needs. Voices are written as Town talk writes them since its
// phase 1e (the lead's decision for 2b): one card per answer, a variant written as a map names the voices or
// leanings that say it, or says `neutral: true` for one the ten newer voices may say too (../lines.mjs). It reuses
// Town talk's limits and reserved keys and his emote names, and changes none of them. A line may not hold a digit
// outside a slot, and every message stays under the chat limit at its longest fill, but a gear phrase: those are split
// at sentence ends when filled (answer.mjs). Called by content.mjs; it must not read files or reach into bots.
import { emotes } from "../../../../../server/bots/builds.mjs"
import { cityDistricts } from "../../../../../server/bots/cities.mjs"
import { lineLimit, messagesMost, nameLongest } from "../lines.mjs"
import { reservedKeys } from "../schema.mjs"
import { leaningIds, voices as voiceIds } from "../voices.mjs"

/** The voices and leanings a variant may name: Town talk's (voices.mjs). */
export const voiceNames = Object.freeze(new Set([...voiceIds, ...leaningIds]))

export const tiers = Object.freeze(["answer", "notice"])
/** Every moment of spec 02, "Slots and moments". */
export const moments = Object.freeze([
  "answer.gear", "answer.level", "answer.where", "answer.going", "answer.here", "answer.party", "answer.bot", "answer.hasBuff",
  "answer.buff.accept", "answer.buff.fresh", "answer.buff.cannot", "answer.buff.partyOnly", "answer.buff.lowSp",
  "answer.buff.notNow", "answer.buff.withSomeone", "answer.buff.comeCloser", "answer.buff.comeFind",
  "answer.buff.oneAtATime", "answer.buff.justDid", "answer.buff.leaving",
  "answer.party.no", "answer.party.hired", "answer.party.follow",
  "answer.withSomeone", "answer.unknown", "answer.hint", "answer.busy", "answer.toldYou", "answer.fallback", "answer.thanks",
  "notice.thanks", "notice.level", "notice.job", "notice.sit", "notice.emote", "notice.remembered", "notice.remembered.private",
  // Atelier's greetings (2026-12-18): a greeting answered, again within ten minutes, and his own line said for him.
  "answer.greeting", "answer.greeting.again", "answer.his",
])
/** The moments phase 2b plays: each needs an ordinary variant every bot of the first voices may say, and a neutral one for the newer voices. */
export const requiredMoments = Object.freeze([
  "answer.gear", "answer.level", "answer.where", "answer.going", "answer.here", "answer.party", "answer.bot", "answer.hasBuff",
  "answer.party.no", "answer.party.hired", "answer.party.follow", "answer.withSomeone",
  "answer.unknown", "answer.hint", "answer.busy", "answer.toldYou", "answer.fallback", "answer.thanks",
])
/**
 * The moments Being noticed plays in phases 2f and 2g (spec 02): each needs an ordinary variant and a neutral one, as
 * the answers do, so every bot can react. The remembered greeting (2h) joins when it is built.
 */
export const noticeMoments = Object.freeze(["notice.thanks", "notice.level", "notice.job", "notice.emote", "notice.sit"])

/**
 * The longest each slot can be filled, for the length check (spec 02, "Content": a slot's longest fill keeps each
 * message under the chat limit). Names are rAthena's lengths: a character 23, an item 50, a monster 24, a map's
 * English name up to its first comma 40. A gear phrase holds a refine, a name and up to four named cards, so 250 at
 * its very longest: a message with one is never refused here but split at its sentence ends when filled, and a card
 * that can't be split into three messages is skipped (answer.mjs). A list of buffs names up to three of the longest
 * (Impositio Manus, Increase AGI, Kyrie Eleison) with their joins. A place's whole phrase holds its preposition and
 * article ("at the North Caravan Gate", "in the south-west of town").
 */
export const slotLongest = Object.freeze({
  asker: nameLongest, a: nameLongest, level: 2, job: 24, jobLevel: 2,
  // His own line, for answer.his (greetings): his memory greeting or his social reply, a name and a map name at most.
  his: 100,
  "gear.weapon": 250, "gear.shield": 250, "gear.armor": 250, "gear.garment": 250, "gear.shoes": 250,
  "gear.accessories": 250, "gear.headgear": 250, "gear.cards": 250, "gear.costume": 90, "gear.pieceCostume": 60, "gear.pieceHidden": 250, "gear.pieceShown": 250, "gear.spot": 17,
  "buff.list": 85, "buff.fresh": 85, "buff.left": 24, "buff.missing": 85, "buff.name": 24,
  "pointer.who": 24, "pointer.where": 48,
  "place.name": 45, "place.direction": 10, "place.distance": 16, "place.where": 48, "place.town": 40,
  "place.needs": 50, "place.others": 12, "route.first": 36, "route.to": 40,
  "going.place": 20, "going.giver": 24, "going.monster": 24, "going.map": 40,
  "here.town": 40, "here.where": 48,
  town: 20, district: Math.max(...Object.values(cityDistricts).flat().map(district => district.name.length)),
})
export const slotNames = Object.freeze(Object.keys(slotLongest))

/**
 * The facts an answer card may need, besides "this slot can be filled" (any slot name, true or false): the closed
 * vocabulary of the answer unit (CONVENTIONS, "The vocabulary of needs is closed").
 * @type {Readonly<Record<string, readonly string[] | "yesno">>}
 */
export const answerFacts = Object.freeze({
  "ask.part": ["weapon", "shield", "armor", "garment", "shoes", "accessory", "headgear", "upper", "middle", "lower", "face", "costume", "cards", "all", "unspecified"],
  "ask.what": ["level", "job", "jobLevel", "trans", "going", "doing", "here"],
  "ask.polarity": ["bot", "human", "either"],
  "ask.follow": "yesno",
  "ask.crowd": "yesno",
  "level.trans": "yesno",
  "place.kind": ["here", "door", "route", "town", "already", "unknown"],
  "place.type": ["service", "helper", "job", "dungeon", "town"],
  "route.kind": ["walk", "kafra", "boat", "warper"],
  "route.arrives": "yesno",
  "route.fromHere": "yesno",
  "place.fromPlayer": "yesno",
  "going.kind": ["shop", "storage", "save", "quest", "mvp", "hunt", "explore", "travel", "home", "rest", "nothing", "unknown"],
  "party.answer": ["yes", "inParty", "withYou", "hired", "battleground"],
  "hasBuff.has": "yesno",
  "hasBuff.nobody": "yesno",
  "buff.some": "yesno",
  // Being noticed (phase 2f): what was cast on the bot, which level went up, and which emote is answered with a line.
  "notice.got": ["heal", "buff"],
  "notice.level": ["base", "job"],
  "notice.emote": ["thanks", "anger"],
  // Sitting together (phase 2g): the bot was sitting already, or sits down beside the player.
  "notice.sit": ["already", "joins"],
})

const cardKeys = new Set(["id", "tier", "moment", "reviewed", "retired", "cast", "needs", "beats"])
const beatKeys = new Set(["who", "say", "emote"])
const idPattern = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/
const slotPattern = /\{([^{}]*)\}/g

/**
 * @typedef {{ text: string } | { slot: string }} Part
 * @typedef {{ text: string, parts: Part[], longest: number }} Message
 * @typedef {Message[] & { voices?: readonly string[], neutral?: boolean }} Variant  one thought in one to three
 *   messages; `voices`: only a speaker of one of those voices or leanings says it; `neutral`: the newer voices may too
 * @typedef {{ fact: string, op: "is", value: boolean } | { fact: string, op: "all" | "any" | "none", values: string[] }} Need
 * @typedef {object} AnswerCard
 * @property {string} id
 * @property {string} file
 * @property {string} tier
 * @property {string} moment
 * @property {boolean} reviewed
 * @property {string} [retired]
 * @property {Need[]} needs
 * @property {{ who: string, say: Variant[], emote?: string }[]} beats
 * @property {Set<string>} slots  every slot its lines use
 */

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)

/**
 * One message: text and slots, plain ASCII, no digit outside a slot, under the limit at its longest fill.
 * @param {unknown} text
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 * @returns {Message}
 */
export function checkAnswerLine(text, where, error) {
  if (typeof text !== "string" || !text.trim()) {
    error(where, "a line is some text")
    return { text: "", parts: [], longest: 0 }
  }
  if (text !== text.trim()) error(where, `"${text}" has spaces at an end`)
  if (/[^\x20-\x7e]/.test(text)) error(where, `"${text}" is not plain ASCII: chat travels as Latin-1, so curly quotes, dashes and ellipses arrive as "?"`)
  /** @type {Part[]} */
  const parts = []
  let last = 0
  for (const match of text.matchAll(slotPattern)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) })
    last = match.index + match[0].length
    if (Object.hasOwn(slotLongest, match[1])) parts.push({ slot: match[1] })
    else {
      error(where, `unknown slot {${match[1]}}: ${slotNames.map(name => `{${name}}`).join(", ")}`)
      parts.push({ text: match[0] })
    }
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  const literal = parts.map(part => ("text" in part ? part.text : " ")).join("")
  if (/[{}]/.test(literal)) error(where, `"${text}" has a { or } that opens or closes no slot`)
  // Every number in an answer is a fact, so it comes through a slot (spec 02, "How a line can't go beyond its facts").
  if (/\d/.test(literal)) error(where, `"${text}" has a digit outside a slot: numbers come from the bot's state, through slots`)
  const longest = parts.reduce((sum, part) => sum + ("text" in part ? part.text.length : slotLongest[/** @type {keyof typeof slotLongest} */ (part.slot)]), 0)
  if (longest > lineLimit && !parts.some(part => "slot" in part && part.slot.startsWith("gear."))) {
    error(where, `"${text}" runs to ${longest} characters at its longest fill; the limit is ${lineLimit}`)
  }
  return { text, parts, longest }
}

/**
 * A card's needs: an answer fact with `all`, `any` or `none` of its values, or true or false for a yes-or-no fact or
 * for whether a slot can be filled.
 * @param {unknown} raw
 * @param {string} where
 * @param {(where: string, message: string) => void} error
 * @returns {Need[]}
 */
function checkNeeds(raw, where, error) {
  if (raw === undefined) return []
  if (!isMap(raw)) {
    error(where, "needs: a map of facts and their conditions")
    return []
  }
  /** @type {Need[]} */
  const needs = []
  for (const [fact, value] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    const kind = answerFacts[fact] ?? (Object.hasOwn(slotLongest, fact) ? "yesno" : undefined)
    if (!kind) {
      error(`${where}.${fact}`, `unknown fact ${fact}: ${[...Object.keys(answerFacts), ...slotNames].join(", ")}`)
      continue
    }
    if (kind === "yesno") {
      if (typeof value === "boolean") needs.push({ fact, op: "is", value })
      else error(`${where}.${fact}`, `${fact} is yes or no: write true or false`)
      continue
    }
    if (!isMap(value)) {
      error(`${where}.${fact}`, "write { all: [...] }, { any: [...] } or { none: [...] }")
      continue
    }
    for (const [op, list] of Object.entries(/** @type {Record<string, unknown>} */ (value))) {
      if (op !== "all" && op !== "any" && op !== "none") {
        error(`${where}.${fact}`, `unknown operator ${op}: all, any or none`)
        continue
      }
      if (!Array.isArray(list) || !list.length || list.some(item => typeof item !== "string")) {
        error(`${where}.${fact}.${op}`, `${op} takes a list of values`)
        continue
      }
      const unknown = list.filter(item => !kind.includes(item))
      if (unknown.length) error(`${where}.${fact}.${op}`, `unknown value for ${fact}: ${unknown.join(", ")}`)
      needs.push({ fact, op, values: [...new Set(list)] })
    }
  }
  return needs
}

/**
 * One variant: a message, a list of one to three, or a map naming the voices or leanings that say it, or saying
 * `neutral: true` (Town talk's schema since phase 1e, ../schema.mjs `checkVariant`).
 * @param {unknown} raw
 * @param {string} where
 * @param {ReadonlySet<string>} voices
 * @param {(where: string, message: string) => void} error
 * @returns {Variant}
 */
function checkVariant(raw, where, voices, error) {
  if (isMap(raw)) {
    const given = /** @type {Record<string, unknown>} */ (raw)
    for (const key of Object.keys(given)) if (key !== "voices" && key !== "say" && key !== "neutral") error(where, `unknown key ${key}: a variant written as a map has voices or neutral, and say`)
    if (given.neutral !== undefined && given.neutral !== true) error(`${where}.neutral`, "neutral: true, or leave it out")
    if (given.neutral === true && given.voices !== undefined) error(where, "a variant is written for some voices or neutral, not both")
    if (given.voices === undefined && given.neutral !== true) error(where, "a variant written as a map names its voices, or says neutral: true")
    else if (given.voices !== undefined && (!Array.isArray(given.voices) || !given.voices.length || given.voices.some(id => typeof id !== "string"))) error(`${where}.voices`, "voices: a list of voice or leaning ids")
    else if (Array.isArray(given.voices)) for (const id of given.voices) if (!voices.has(id)) error(`${where}.voices`, `unknown voice or leaning ${id}`)
    if (given.say === undefined || isMap(given.say)) error(`${where}.say`, "say: one message, or a list of one to three")
    const variant = checkVariant(given.say ?? "", `${where}.say`, voices, error)
    if (Array.isArray(given.voices)) variant.voices = [...new Set(given.voices.filter(id => typeof id === "string"))]
    if (given.neutral === true) variant.neutral = true
    return variant
  }
  const messages = Array.isArray(raw) ? raw : [raw]
  if (!messages.length || messages.length > messagesMost) error(where, `a variant is one message, or a list of one to ${messagesMost} said in a row`)
  return messages.slice(0, messagesMost).map((text, m) => checkAnswerLine(text, `${where}[${m}]`, error))
}

/**
 * Answer and reaction cards (spec 02, "Content").
 * @param {unknown} list
 * @param {string} file
 * @param {{ voices?: ReadonlySet<string> } | undefined} context  the voice and leaning ids a variant may name; Town talk's by default
 * @param {(where: string, message: string) => void} error
 * @returns {AnswerCard[]}
 */
export function checkAnswerCards(list, file, context, error) {
  if (!Array.isArray(list)) {
    error("cards", "a list of cards")
    return []
  }
  const voices = context?.voices ?? voiceNames
  /** @type {AnswerCard[]} */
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
    if (typeof raw.id !== "string" || !idPattern.test(raw.id)) error(where, "id: lowercase words joined by dots, such as answer.gear.weapon.plain.1")
    else if (seen.has(raw.id)) error(where, "id used twice in this file")
    seen.add(raw.id)
    if (!tiers.includes(raw.tier)) error(`${where}.tier`, `tier: ${tiers.join(" or ")}`)
    if (!moments.includes(raw.moment)) error(`${where}.moment`, `moment: ${moments.join(", ")}`)
    else if (typeof raw.tier === "string" && !raw.moment.startsWith(`${raw.tier}.`)) error(`${where}.moment`, `a ${raw.tier} card plays at a ${raw.tier}.* moment`)
    if (typeof raw.reviewed !== "boolean") error(`${where}.reviewed`, "reviewed: true once the host has read it, false until then")
    if (raw.retired !== undefined && (typeof raw.retired !== "string" || !raw.retired.trim())) error(`${where}.retired`, "retired: why it is never chosen")
    if (!isMap(raw.cast) || Object.keys(raw.cast).join() !== "a" || !isMap(raw.cast.a) || Object.keys(raw.cast.a).length) {
      error(`${where}.cast`, "cast: { a: {} }: an answer is said by the bot asked")
    }
    const needs = checkNeeds(raw.needs, `${where}.needs`, error)
    /** @type {AnswerCard["beats"]} */
    const beats = []
    if (!Array.isArray(raw.beats) || raw.beats.length !== 1) error(`${where}.beats`, "beats: one beat, said by a")
    for (const [at, beat] of (Array.isArray(raw.beats) ? raw.beats : []).entries()) {
      const place = `${where}.beats[${at}]`
      if (!isMap(beat)) {
        error(place, "a beat is a map: who, say, emote")
        continue
      }
      for (const key of Object.keys(beat)) if (!beatKeys.has(key)) error(place, `unknown key ${key}`)
      if (beat.who !== "a") error(`${place}.who`, "who: a")
      if (beat.emote !== undefined && !Object.hasOwn(emotes, beat.emote)) error(`${place}.emote`, `unknown emote ${beat.emote}: ${Object.keys(emotes).join(", ")}`)
      if (!Array.isArray(beat.say) || !beat.say.length) {
        error(`${place}.say`, "say: a list of variants, one picked each time")
        continue
      }
      const say = beat.say.map((/** @type {unknown} */ variant, /** @type {number} */ n) => checkVariant(variant, `${place}.say[${n}]`, voices, error))
      beats.push({ who: "a", say, emote: beat.emote })
    }
    const slots = new Set(beats.flatMap(beat => beat.say.flat().flatMap(message => message.parts.flatMap(part => ("slot" in part ? [part.slot] : [])))))
    found.push({
      id: raw.id, file, tier: raw.tier, moment: raw.moment, reviewed: raw.reviewed === true,
      retired: raw.retired, needs, beats, slots,
    })
  }
  return found
}

/**
 * Install names written outside a slot (spec 02, "How a line can't go beyond its facts"): a card's text may not name
 * an item, skill, monster, map or job outright. The install's tables live on the host, so this runs when content
 * loads there, and in tests against a synthetic table. A name counts only as a whole word with its capitals, so
 * "the church" is not the map "Church".
 * @param {readonly AnswerCard[]} cards
 * @param {Iterable<string>} names  the install's names, as written
 * @returns {{ file: string, where: string, message: string }[]}
 */
export function installNamesOutsideSlots(cards, names) {
  const pattern = installNamePattern(names)
  if (!pattern) return []
  /** @type {{ file: string, where: string, message: string }[]} */
  const problems = []
  for (const card of cards) {
    for (const message of card.beats.flatMap(beat => beat.say.flat())) {
      const literal = message.parts.map(part => ("text" in part ? part.text : " ")).join("")
      const hit = pattern.exec(literal)
      if (hit) problems.push({ file: card.file, where: `card ${card.id}`, message: `"${message.text}" names ${hit[1]} outside a slot: names come from the install, through slots` })
    }
  }
  return problems
}

/**
 * The install's names a line may not write out, as one pattern: a name up to its first comma, of four letters or more,
 * starting with a capital, standing as a word. Undefined when there are none.
 * @param {Iterable<string>} names
 */
export function installNamePattern(names) {
  const list = [...new Set([...names].map(name => name.split(",")[0].trim()).filter(name => name.length >= 4 && /^[A-Z]/.test(name)))]
  if (!list.length) return undefined
  const escape = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`(?<![A-Za-z])(${list.map(escape).sort((a, b) => b.length - a.length).join("|")})(?![A-Za-z])`)
}

/**
 * A card without the lines that write out an install name, so one bad line never silences the rest of its card (the
 * lead's review of greetings, 2026-12-19; until then the whole card was refused). Undefined when no line is left in a
 * beat. The lines taken out are still reported by `installNamesOutsideSlots`.
 * @param {AnswerCard} card
 * @param {RegExp | undefined} pattern  `installNamePattern`'s
 * @returns {AnswerCard | undefined}
 */
export function withoutNamedLines(card, pattern) {
  if (!pattern) return card
  const named = (/** @type {Variant} */ variant) => variant.some(message => pattern.test(message.parts.map(part => ("text" in part ? part.text : " ")).join("")))
  const beats = card.beats.map(beat => ({ ...beat, say: beat.say.filter(variant => !named(variant)) }))
  return beats.some(beat => !beat.say.length) ? undefined : { ...card, beats }
}
