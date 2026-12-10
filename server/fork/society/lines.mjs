// @ts-check
// Bifrost fork, living world (spec 01, "Overheard in town"): a card's lines and their slots. Splits a message into
// text and slots, checks it (plain ASCII, known slots, no longer than the game's chat allows at the longest fill)
// and fills it in the install's own words, so items, monsters and maps are named by id (CONVENTIONS, "Content is
// data"). A variant of a beat's `say` is one thought: one to three messages, said in a row by the same speaker.
// Used by schema.mjs and cards.mjs, which check whole cards and files. It must not reach into bots, read files or
// say anything.
import { cityDistricts } from "../../bots/cities.mjs"

/** The game's limit for one public chat message, in bytes of "name : text" (`chatMessage` in client/protocol.mjs throws past it). */
export const chatLimit = 200
/** The longest a character's name can be: rAthena's NAME_LENGTH is 24 with its terminator. */
export const nameLongest = 23
/**
 * The longest a message may be once its slots are filled at their longest: what the game's limit leaves beside the
 * longest name and the " : " between them, 174 characters. The host lifted the earlier cap of 110 (spec 01, "The
 * voice", 2026-12-10).
 */
export const lineLimit = chatLimit - nameLongest - " : ".length
/** One thought may take up to this many messages in a row from the same speaker. */
export const messagesMost = 3

/**
 * The longest each slot can be filled, for the length check. Character names are at most 23 characters (rAthena's
 * NAME_LENGTH, 24 with its terminator) and item names 50 (ITEM_NAME_LENGTH); monsters get a name's length and one
 * more; towns and maps are cut at the first comma, and the English names before it are short. Districts are his,
 * measured.
 */
export const slotLongest = Object.freeze({
  cast: nameLongest,
  town: 20,
  map: 40,
  item: 50,
  monster: 24,
  nearbyMonster: 24,
  district: Math.max(...Object.values(cityDistricts).flat().map(district => district.name.length)),
})

/**
 * @typedef {{ text: string } | { slot: "town" | "district" | "nearbyMonster" } | { slot: "cast", name: string }
 *   | { slot: "item" | "monster", id: number } | { slot: "map", id: string }} Part
 * @typedef {{ text: string, parts: Part[], longest: number }} Message  one chat message
 * @typedef {Message[]} Variant  one way to say a beat: one thought, in one to three messages
 * @typedef {{ say: Variant[] }} Spoken  a beat, as far as filling goes
 */

const slotPattern = /\{([^{}]*)\}/g
const slotHelp = "{town}, {district}, {a}, {b}, {item:ID}, {monster:ID}, {map:ID} or {nearbyMonster}"

/**
 * One slot by its name, or undefined when there is no such slot.
 * @param {string} name
 * @param {string[]} parts  the card's cast names
 * @returns {Part | undefined}
 */
function slotPart(name, parts) {
  if (name === "town" || name === "district" || name === "nearbyMonster") return { slot: name }
  if (parts.includes(name)) return { slot: "cast", name }
  const byId = /^(item|monster):(\d{1,7})$/.exec(name)
  if (byId) return { slot: /** @type {"item" | "monster"} */ (byId[1]), id: Number(byId[2]) }
  const map = /^map:([a-z0-9_@-]+)$/.exec(name)
  return map ? { slot: "map", id: map[1] } : undefined
}

/**
 * Splits a message into text and slots and checks it (spec 01, "Checks on every file").
 * @param {unknown} text
 * @param {string[]} parts  the card's cast names, which are slots too ({a}, {b})
 * @param {string} where
 * @param {(where: string, message: string) => void} report
 * @param {{ literal?: boolean }} [options]  literal: his own text, which has no slots
 * @returns {Message}
 */
export function checkLine(text, parts, where, report, { literal = false } = {}) {
  if (typeof text !== "string" || !text.trim()) {
    report(where, "a line is some text")
    return { text: "", parts: [], longest: 0 }
  }
  if (text !== text.trim()) report(where, `"${text}" has spaces at an end`)
  const foreign = [...new Set(text.replace(/[\x20-\x7e]/g, ""))]
  if (foreign.length) {
    const codes = foreign.map(char => `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`)
    report(where, `"${text}" has ${codes.join(", ")}: plain ASCII only, since chat travels as Latin-1 and curly quotes, dashes and ellipses arrive as "?"`)
  }
  /** @type {Part[]} */
  const split = []
  if (literal) split.push({ text })
  else {
    let last = 0
    for (const match of text.matchAll(slotPattern)) {
      if (match.index > last) split.push({ text: text.slice(last, match.index) })
      last = match.index + match[0].length
      const part = slotPart(match[1], parts)
      if (part) split.push(part)
      else {
        report(where, /^[a-z]$/.test(match[1]) ? `{${match[1]}} names ${match[1]}, who is not in this card's cast` : `unknown slot {${match[1]}}: ${slotHelp}`)
        split.push({ text: match[0] })
      }
    }
    if (last < text.length) split.push({ text: text.slice(last) })
    if (/[{}]/.test(text.replace(slotPattern, ""))) report(where, `"${text}" has a { or } that opens or closes no slot`)
  }
  const longest = split.reduce((sum, part) => sum + ("text" in part ? part.text.length : slotLongest[part.slot]), 0)
  if (longest > lineLimit) report(where, `"${text}" runs to ${longest} characters at its longest fill; the limit is ${lineLimit}`)
  return { text, parts: split, longest }
}

/** A message's own words, with a space for each slot: what the feature-word check reads. @param {Message} message */
export const literalText = message => message.parts.map(part => ("text" in part ? part.text : " ")).join("")

/**
 * How an install names things, for slots; each returns undefined when it has no name (spec 01: a card whose slot
 * can't be filled on this install is skipped).
 * @typedef {object} Names
 * @property {(map: string) => string | undefined} [map]  a map's name in the install's words (maps.json)
 * @property {(id: number) => string | undefined} [item]
 * @property {(id: number) => string | undefined} [monster]
 * @property {(town: string) => readonly number[] | undefined} [nearbyMonsters]  monsters of hunting grounds near a town
 * @typedef {object} Fill  where and by whom a line is said
 * @property {string} [town]  the town's map id
 * @property {string} [district]  his district the first speaker stands in
 * @property {Record<string, string>} [cast]  the speakers' names, by part
 * @property {Names} [names]
 */

/** A name up to its first comma: "Prontera" for "Prontera, the Capital of Rune-Midgarts Kingdom". */
const beforeComma = (/** @type {string | undefined} */ name) => name?.split(",")[0].trim() || undefined

/**
 * One part's words, or undefined when this install or place can't fill the slot.
 * @param {Part} part
 * @param {Fill} fill
 * @param {() => number} random
 * @returns {string | undefined}
 */
function partText(part, fill, random) {
  if ("text" in part) return part.text
  const names = fill.names ?? {}
  switch (part.slot) {
    case "town": return fill.town ? beforeComma(names.map?.(fill.town)) : undefined
    case "district": return fill.district
    case "cast": return fill.cast?.[part.name]
    case "item": return names.item?.(part.id)
    case "monster": return names.monster?.(part.id)
    case "map": return beforeComma(names.map?.(part.id))
    case "nearbyMonster": {
      const named = (fill.town ? names.nearbyMonsters?.(fill.town) ?? [] : []).filter(id => names.monster?.(id))
      return named.length ? names.monster?.(named[Math.floor(random() * named.length)]) : undefined
    }
  }
}

/**
 * A message with its slots filled, or undefined when one can't be.
 * @param {Message} message
 * @param {Fill} fill
 * @param {() => number} [random]  picks the nearby monster
 */
export function fillLine(message, fill, random = () => 0) {
  let line = ""
  for (const part of message.parts) {
    const words = partText(part, fill, random)
    if (words === undefined) return undefined
    line += words
  }
  return line
}

/**
 * A variant's messages with their slots filled, in order, or undefined when one can't be.
 * @param {Variant} variant
 * @param {Fill} fill
 * @param {() => number} [random]
 * @returns {string[] | undefined}
 */
export function fillVariant(variant, fill, random = () => 0) {
  /** @type {string[]} */
  const filled = []
  for (const message of variant) {
    const line = fillLine(message, fill, random)
    if (line === undefined) return undefined
    filled.push(line)
  }
  return filled
}

/**
 * Whether every beat that speaks has a variant this place and install can fill.
 * @param {readonly Spoken[]} beats
 * @param {Fill} fill
 */
export function canFill(beats, fill) {
  return beats.every(beat => !beat.say.length || beat.say.some(variant => fillVariant(variant, fill) !== undefined))
}

/**
 * One beat's messages: a variant picked at random among those that fill, filled. Undefined when none fills, or
 * when the beat says nothing.
 * @param {Spoken} beat
 * @param {Fill} fill
 * @param {() => number} random
 * @returns {string[] | undefined}
 */
export function linesFor(beat, fill, random) {
  /** @type {string[][]} */
  const filled = []
  for (const variant of beat.say) {
    const messages = fillVariant(variant, fill, random)
    if (messages) filled.push(messages)
  }
  return filled.length ? filled[Math.floor(random() * filled.length)] : undefined
}
