// @ts-check
// Bifrost fork, living world (spec 01, "Overheard in town"): a card's lines and their slots. Splits a message into
// text and slots, checks it (plain ASCII, known slots, no longer than the game's chat allows at the longest fill)
// and fills it in the install's own words, so items, monsters and maps are named by id (CONVENTIONS, "Content is
// data"). A variant of a beat's `say` is one thought: one to three messages, said in a row by the same speaker.
// Used by schema.mjs and cards.mjs, which check whole cards and files. It must not reach into bots, read files or
// say anything.
import { cityDistricts } from "../../bots/cities.mjs"
import { forkAreas } from "../towns.mjs"
import { featuresNamed } from "./facts.mjs"
import { siegeSlotLongest } from "./siege.mjs"
import { leanings } from "./voices.mjs"

/**
 * The ten newer voices (cold-certain, polite-contempt and the rest: those with leanings). They never say an ordinary
 * variant unless it is marked neutral, since the ordinary voice is warm and chatty and theirs are not (the lead's
 * review of phase 1e, 2026-12-10). The first seventeen voices are variations inside the plain tone and may.
 */
export const newerVoices = Object.freeze(new Set(Object.keys(leanings)))

/** The answer for each voice set already asked about: choosing asks it of every card's every beat. */
const newerOf = new WeakMap()

/** Whether a speaker's voice set holds one of the newer voices. @param {ReadonlySet<string> | undefined} own */
export const isNewer = own => {
  if (!own) return false
  let newer = newerOf.get(own)
  if (newer === undefined) {
    newer = false
    for (const id of own) if (newerVoices.has(id)) newer = true
    newerOf.set(own, newer)
  }
  return newer
}

/**
 * Whether a variant is one a speaker of `own` may say, given whether the beat has variants of its own voice: its own
 * variants when there are any; else the ordinary ones, and for a newer voice only the ordinary ones marked neutral.
 * @param {Variant} variant
 * @param {ReadonlySet<string> | undefined} own
 * @param {boolean} named  whether the beat has a variant for this speaker's voice
 * @param {boolean} newer
 */
const mayVariant = (variant, own, named, newer) =>
  named ? Boolean(own && variant.voices?.some(id => own.has(id))) : !variant.voices && (!newer || variant.neutral === true)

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
 * more; towns and maps are cut at the first comma, and the English names before it are short. Districts are his and
 * the fork's, measured. The siege slots are a weekday and an hour in words ("Wednesday", "eleven").
 */
export const slotLongest = Object.freeze({
  cast: nameLongest,
  town: 20,
  map: 40,
  item: 50,
  monster: 24,
  nearbyMonster: 24,
  district: Math.max(...[...Object.values(cityDistricts).flat(), ...Object.values(forkAreas).flat()].map(district => district.name.length)),
  ...siegeSlotLongest,
})

/**
 * @typedef {{ text: string } | { slot: "town" | "district" | "nearbyMonster" | "siege.day" | "siege.last" | "siege.hour", plural?: boolean, article?: "a" | "A" }
 *   | { slot: "cast", name: string } | { slot: "item" | "monster", id: number, plural?: boolean, article?: "a" | "A" } | { slot: "map", id: string }} Part
 *   `plural`: written "{monster:1139}s", filled with the name's plural ("Mantises"); `article`: written "a {item:512}",
 *   filled with the article the name takes ("an Apple"), capitalised when the line wrote "A"
 * @typedef {{ text: string, parts: Part[], longest: number }} Message  one chat message
 * @typedef {Message[] & { voices?: readonly string[], neutral?: boolean }} Variant  one way to say a beat: one thought,
 *   in one to three messages; with `voices`, only a speaker of one of those voices or leanings says it; `neutral`, an
 *   ordinary variant flat enough for the newer voices to say too
 * @typedef {{ named: ReadonlySet<string>, neutral: boolean, ordinary: boolean, slotted: boolean }} Gate  a beat's variants in
 *   brief: the voices and leanings named, whether one is neutral, whether one is ordinary, whether any has a slot
 * @typedef {{ who?: string, say: Variant[], gate?: Gate }} Spoken  a beat, as far as filling goes
 */

const slotPattern = /\{([^{}]*)\}/g
const slotHelp = "{town}, {district}, {a}, {b}, {item:ID}, {monster:ID}, {map:ID}, {nearbyMonster}, {siege.day}, {siege.last} or {siege.hour}"

/**
 * One slot by its name, or undefined when there is no such slot.
 * @param {string} name
 * @param {string[]} parts  the card's cast names
 * @returns {Part | undefined}
 */
function slotPart(name, parts) {
  if (name === "town" || name === "district" || name === "nearbyMonster" || name === "siege.day" || name === "siege.last" || name === "siege.hour") return { slot: name }
  if (parts.includes(name)) return { slot: "cast", name }
  const byId = /^(item|monster):(\d{1,7})$/.exec(name)
  if (byId) return { slot: /** @type {"item" | "monster"} */ (byId[1]), id: Number(byId[2]) }
  const map = /^map:([a-z0-9_@-]+)$/.exec(name)
  return map ? { slot: "map", id: map[1] } : undefined
}

/** The slots whose fill is a common noun's name, which English puts in the plural and gives an article. */
const nounSlots = new Set(["item", "monster", "nearbyMonster"])

/**
 * Takes the English round a name slot into the slot itself: an "s" written right after it makes it plural, and "a" or
 * "an" written right before it becomes the article the name takes. A bare name read wrong for some names: "Mantiss",
 * "a Apple" (phase 1e). Changes `split` in place.
 * @param {Part[]} split
 */
function englishSlots(split) {
  for (let index = 0; index < split.length; index++) {
    const part = split[index]
    if ("text" in part || !nounSlots.has(part.slot)) continue
    const next = split[index + 1]
    if (next && "text" in next && /^s(?![A-Za-z])/.test(next.text)) {
      /** @type {any} */ (part).plural = true
      next.text = next.text.slice(1)
    }
    const before = split[index - 1]
    const article = before && "text" in before ? /(^|[^A-Za-z'])(a|an|A|An) $/.exec(before.text) : null
    if (before && "text" in before && article) {
      /** @type {any} */ (part).article = article[2].startsWith("A") ? "A" : "a"
      before.text = before.text.slice(0, before.text.length - article[2].length - 1)
    }
  }
  for (let index = split.length - 1; index >= 0; index--) {
    const part = split[index]
    if ("text" in part && part.text === "" && split.length > 1) split.splice(index, 1)
  }
}

/** Words ending in f or fe that take -ves in the plural ("Leaf", "Wolf", "Knife"); any other f takes -s ("Chief"). */
const fToVes = new Set(["leaf", "wolf", "knife", "life", "wife", "half", "calf", "elf", "loaf", "shelf", "thief", "scarf", "hoof", "sheaf", "wharf"])
/** Words ending in man whose plural is -mans, not -men ("Human", "Shaman"). */
const manToMans = new Set(["human", "shaman", "german", "talisman", "caiman", "ottoman", "roman", "walkman"])
/** Words the same in the plural; and any word ending in "fish". */
const unchanged = new Set(["sheep", "deer", "fish", "moose", "swine", "aircraft", "series", "species", "salmon", "trout", "bison"])
/** Words ending in o that take -oes ("Potato"); any other o takes -s ("Kappa"... "Piano"). */
const oToOes = new Set(["potato", "tomato", "hero", "echo", "torpedo", "veto"])
/** Words ending in s that are one thing ("Mantis"), and words already plural ("Drops"): any other s is unsure. */
const singularS = new Set(["mantis", "isis", "iris", "cactus", "octopus", "walrus", "bonus", "status", "virus", "lotus", "abacus", "atlas", "canvas", "compass", "cutlass", "grass", "glass", "mass", "bus", "gas", "boss", "moss", "cross", "dress", "harness", "goddess", "princess", "fortress", "chess"])
const pluralS = new Set(["drops", "glasses", "sunglasses", "boots", "shoes", "sandals", "gloves", "mittens", "pants", "trousers", "shorts", "clothes", "goggles", "spectacles", "earrings", "scissors", "tongs"])

/**
 * One English word in the plural, keeping its capitals, or undefined when the spelling rules can't be sure.
 * @param {string} word
 */
function pluralWord(word) {
  const lower = word.toLowerCase()
  const keepCase = (/** @type {string} */ plural) => (word === word.toUpperCase() && word.length > 1 ? plural.toUpperCase() : word[0] + plural.slice(1))
  if (unchanged.has(lower) || lower.endsWith("fish")) return word
  if (pluralS.has(lower)) return word
  if (lower.endsWith("s")) return singularS.has(lower) ? keepCase(`${lower}es`) : undefined
  if (fToVes.has(lower)) return keepCase(lower.endsWith("fe") ? `${lower.slice(0, -2)}ves` : `${lower.slice(0, -1)}ves`)
  if (lower.endsWith("man") && lower.length > 3 && !manToMans.has(lower)) return keepCase(`${lower.slice(0, -3)}men`)
  if (lower === "man") return keepCase("men")
  if (oToOes.has(lower)) return keepCase(`${lower}es`)
  if (/(x|z|ch|sh)$/.test(lower)) return keepCase(`${lower}es`)
  if (/[^aeiou]y$/.test(lower)) return keepCase(`${lower.slice(0, -1)}ies`)
  if (!/[a-z]$/.test(lower)) return undefined
  return keepCase(`${lower}s`)
}

/**
 * A name in the plural, by English spelling, or undefined when the rules can't be sure, so the line isn't said:
 * "Poring" "Porings", "Mantis" "Mantises", "Jellopy" "Jellopies", "Yggdrasil Leaf" "Yggdrasil Leaves", "Snowman"
 * "Snowmen", "Swordfish" unchanged, "Potato" "Potatoes", "Drops" unchanged; the head of "X of Y" ("Feather of Bird" to
 * "Feathers of Bird"); text in brackets kept after it ("Poring (Event)" to "Porings (Event)"). A name ending "Jr.", or
 * in s, or in anything but a letter, isn't guessed at.
 * @param {string} name
 * @returns {string | undefined}
 */
export function pluralOf(name) {
  const bracket = /^(.*?)(\s*[([].*)$/.exec(name)
  const [head, after] = bracket ? [bracket[1], bracket[2]] : [name, ""]
  if (!head.trim() || /\bjr\.?$/i.test(head.trim())) return undefined
  const of = /^(.*?)( of .*)$/i.exec(head)
  const [noun, rest] = of ? [of[1], of[2]] : [head, ""]
  const words = noun.split(" ")
  const last = pluralWord(words[words.length - 1])
  if (last === undefined) return undefined
  return [...words.slice(0, -1), last].join(" ") + rest + after
}

/** Words that start with a vowel letter but a consonant sound, so take "a" ("a Unicorn", "a One-Handed Sword"). */
const vowelLetterConsonantSound = /^(uni|use|usu|uti|ure|uri|ufo|uku|eu|ewe|one\b|one-|once)/i
/** Words that start with an h nobody says, so take "an" ("an Hour", "an Honor"). */
const silentH = /^(hour|honor|honour|honest|heir)/i

/**
 * The article a name takes, by its sound: "an Apple", "a Poring", "a Unicorn", "a One-Handed Sword", "an Hourglass".
 * @param {string} words
 */
export function articleOf(words) {
  if (silentH.test(words)) return "an"
  if (vowelLetterConsonantSound.test(words)) return "a"
  return /^[aeiou]/i.test(words) ? "an" : "a"
}

/**
 * A slot's name with the English the line wrote round it: plural, article, or neither; undefined when the plural can't
 * be written for sure, so the line isn't said.
 * @param {Part} part
 * @param {string | undefined} name
 */
function english(part, name) {
  if (name === undefined || "text" in part) return name
  const words = "plural" in part && part.plural ? pluralOf(name) : name
  if (words === undefined) return undefined
  if (!("article" in part && part.article)) return words
  const an = articleOf(words)
  return `${part.article === "A" ? an[0].toUpperCase() + an.slice(1) : an} ${words}`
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
  if (!literal) englishSlots(split)
  // A plural adds at most "es" (or "ies" for "y"), an article "an ".
  const longest = split.reduce((sum, part) => sum + ("text" in part ? part.text.length : slotLongest[part.slot] + ("plural" in part && part.plural ? 2 : 0) + ("article" in part && part.article ? 3 : 0)), 0)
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
 * @property {ReadonlySet<string>} [features]  the features of the town (its sheet's `featureIds`), so a name that holds a
 *   feature word fills only where the town has it
 * @property {{ day?: string, last?: string, hour?: string }} [siege]  the War of Emperium's slots (siege.mjs `siegeAt`)
 * @property {Record<string, ReadonlySet<string>>} [voices]  each speaker's voice and leaning, by part (`voicesOf`)
 */

/**
 * A speaker's voice and leaning as one set, for the variants written for some voices only.
 * @param {Record<string, unknown>} facts  its speaker facts (facts.mjs `speakerFacts`)
 * @returns {Set<string>}
 */
export function voicesOf(facts) {
  const found = new Set()
  for (const fact of ["speaker.voice", "speaker.leaning"]) {
    const value = facts[fact]
    if (value instanceof Set) for (const id of value) found.add(id)
  }
  return found
}

/**
 * The variants of a beat its speaker may say. A speaker whose voice or leaning a variant names says those variants,
 * and only those. Every other speaker says the variants that name no voice, except that one of the ten newer voices
 * says only those of them marked neutral. So a card carries one ordinary way of saying a thing and, beside it, the
 * ways a gloomy or a mean bot would say it instead. A speaker whose voice isn't known yet says the ordinary ones.
 * @param {Spoken} beat
 * @param {Fill} fill
 * @returns {Variant[]}
 */
export function variantsFor(beat, fill) {
  const own = beat.who === undefined ? undefined : fill.voices?.[beat.who]
  const named = Boolean(own) && beat.say.some(variant => variant.voices?.some(id => /** @type {ReadonlySet<string>} */ (own).has(id)))
  const newer = isNewer(own)
  if (!named && !newer && !beat.say.some(variant => variant.voices)) return beat.say
  return beat.say.filter(variant => mayVariant(variant, own, named, newer))
}

/** A name up to its first comma: "Prontera" for "Prontera, the Capital of Rune-Midgarts Kingdom". */
const beforeComma = (/** @type {string | undefined} */ name) => name?.split(",")[0].trim() || undefined

/** Names from the install, with the feature words each holds. */
const featuresIn = new Map()

/**
 * An install's name for a map, item or monster, or undefined when it holds a feature word the town lacks:
 * "Hvergelmir's Fountain" would put a fountain into a line said in Umbala, which has none, while "Clock Tower Manager"
 * is true in Al De Baran, which has the tower. Such a slot doesn't fill, so its line is skipped (phase 1e).
 * @param {string | undefined} name
 * @param {Fill} fill
 */
function plain(name, fill) {
  if (name === undefined) return undefined
  let named = featuresIn.get(name)
  if (named === undefined) featuresIn.set(name, (named = featuresNamed(name)))
  return named.every((/** @type {string} */ id) => fill.features?.has(id)) ? name : undefined
}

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
    case "item": return plain(names.item?.(part.id), fill)
    case "monster": return plain(names.monster?.(part.id), fill)
    case "map": return plain(beforeComma(names.map?.(part.id)), fill)
    case "siege.day": return fill.siege?.day
    case "siege.last": return fill.siege?.last
    case "siege.hour": return fill.siege?.hour
    case "nearbyMonster": {
      const named = (fill.town ? names.nearbyMonsters?.(fill.town) ?? [] : []).filter(id => writable(part, plain(names.monster?.(id), fill)))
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
    const words = english(part, partText(part, fill, random))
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
 * Whether a slot has words here, without building the line: the same answers as `partText`, for choosing, which asks
 * it of every slotted card at every moment.
 * @param {Part} part
 * @param {Fill} fill
 */
function slotFills(part, fill) {
  if ("text" in part) return true
  const names = fill.names ?? {}
  switch (part.slot) {
    case "town": return Boolean(fill.town) && Boolean(beforeComma(names.map?.(/** @type {string} */ (fill.town))))
    case "district": return fill.district !== undefined
    case "cast": return fill.cast?.[part.name] !== undefined
    case "item": return writable(part, plain(names.item?.(part.id), fill))
    case "monster": return writable(part, plain(names.monster?.(part.id), fill))
    case "map": return Boolean(plain(beforeComma(names.map?.(part.id)), fill))
    case "nearbyMonster": return Boolean(fill.town) && (names.nearbyMonsters?.(/** @type {string} */ (fill.town)) ?? []).some(id => writable(part, plain(names.monster?.(id), fill)))
    case "siege.day": return fill.siege?.day !== undefined
    case "siege.last": return fill.siege?.last !== undefined
    case "siege.hour": return fill.siege?.hour !== undefined
  }
}

/**
 * Whether a name fills a slot with the English it asks for: a plural slot needs a plural the rules are sure of.
 * @param {Part} part
 * @param {string | undefined} name
 */
const writable = (part, name) => name !== undefined && !("plural" in part && part.plural && pluralOf(name) === undefined)

/** Whether every message of a variant fills here. @param {Variant} variant @param {Fill} fill */
const variantFills = (variant, fill) => variant.every(message => message.parts.every(part => slotFills(part, fill)))

/**
 * Whether every beat that speaks has a variant its speaker may say (`variantsFor`) and this place and install can
 * fill. Written without lists or strings, since choosing asks it of every slotted or voiced card.
 * @param {readonly Spoken[]} beats
 * @param {Fill} fill
 */
export function canFill(beats, fill) {
  for (const beat of beats) {
    if (!beat.say.length) continue
    const own = beat.who === undefined ? undefined : fill.voices?.[beat.who]
    // A beat without slots is decided by its gate: its own variants, else a neutral one (newer voices) or an ordinary
    // one (the first seventeen). Choosing asks this of every card for a newer voice, so it must be quick.
    const gate = beat.gate
    if (gate && !gate.slotted) {
      let named = false
      if (own) for (const id of own) if (gate.named.has(id)) named = true
      if (named || (isNewer(own) ? gate.neutral : gate.ordinary)) continue
      return false
    }
    let named = false
    if (own) for (const variant of beat.say) if (variant.voices?.some(id => own.has(id))) {
      named = true
      break
    }
    const newer = isNewer(own)
    let ok = false
    for (const variant of beat.say) if (mayVariant(variant, own, named, newer) && variantFills(variant, fill)) {
      ok = true
      break
    }
    if (!ok) return false
  }
  return true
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
  return pickVariant(beat, fill, random)?.messages
}

/**
 * One beat's messages, as `linesFor`, and whether they are the speaker's own: a variant written for its voice or
 * leaning, which the talk log records so the share of lines heard in a speaker's own voice can be measured.
 * @param {Spoken} beat
 * @param {Fill} fill
 * @param {() => number} random
 * @returns {{ messages: string[], own: boolean } | undefined}
 */
export function pickVariant(beat, fill, random) {
  /** @type {{ messages: string[], own: boolean }[]} */
  const filled = []
  for (const variant of variantsFor(beat, fill)) {
    const messages = fillVariant(variant, fill, random)
    if (messages) filled.push({ messages, own: Boolean(variant.voices) })
  }
  return filled.length ? filled[Math.floor(random() * filled.length)] : undefined
}

/** The voice in a speaker's voice set (its voice and leaning), for the talk log. @param {ReadonlySet<string> | undefined} own */
export function voiceIn(own) {
  if (!own) return undefined
  for (const id of own) if (!id.includes(".")) return id
  return undefined
}
