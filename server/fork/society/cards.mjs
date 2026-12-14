// @ts-check
// Bifrost fork, living world (spec 01, "Overheard in town"): loads the content (content/*.yaml), checks it against
// schema 1 and the closed list of facts (facts.mjs), and indexes the cards for choosing. A file is one of three
// kinds: the fact sheets (`towns`), the tagged copy of his idle and errand lines (`upstream`), or written cards
// (`cards`). A file that fails a check is refused whole, and every reason is kept for the Town talk page; the
// caller keeps the last good content (spec 01, "Start-up, settings and content"). Schema 1 for written cards is in
// schema.mjs, and a line's slots in lines.mjs. Only loadContent reads files; nothing here reaches into bots.
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseDocument } from "yaml"
import { roles } from "../../bots/builds.mjs"
import { features, featuresNamed, placesFrom, placeTags, vocabulary, weatherKinds } from "./facts.mjs"
import { checkLine, pluralOf } from "./lines.mjs"
import { checkCards, checkNeeds, moments, tiers } from "./schema.mjs"
import { holdLimit, longestRun } from "./script.mjs"
import { exchangeWords, voiceWords, voiceWordsSlack } from "./voices.mjs"

/** At most this share of written variants may open with I, I'm, I'll, I'd or I've: a third did in the first batch. */
export const iOpeningsMost = 0.2
/** Phrases counted across the written content, so repetition shows (the lead's review of phase 1e). */
export const countedPhrases = Object.freeze(["I always", "always", "I'd rather", "Every time", "honestly", "Ha!", "I-I", "Oh good"])

export { moments, partnerReach, reservedKeys, tiers } from "./schema.mjs"

/** Where the content lives. */
export const contentDir = fileURLToPath(new URL("./content/", import.meta.url))
export const schema = 1
/** His errand pools (server/bots/social.mjs `lines`) and the moment each is said at. */
export const errandPools = Object.freeze({ errandShop: "errand.shop", errandStorage: "errand.storage", errandSave: "errand.save", backToTown: "errand.back" })

const mapIdPattern = /^[a-z0-9_@-]+$/
/** Kafras and Tool Dealers come from his errand tables at run time, so a sheet never lists them. */
const sheetFeatures = new Set(Object.keys(features).filter(id => id !== "kafra" && id !== "tool-dealer"))

/**
 * @typedef {import("./schema.mjs").Card} Card
 * @typedef {{ file: string, where: string, message: string }} Problem
 * @typedef {object} Content
 * @property {Map<string, Card>} cards  every card that passed, his lines included, by id
 * @property {Map<string, Card[]>} byMoment  the cards that may be chosen, by moment (retired ones left out)
 * @property {Map<string, Card>} upstreamByText  his lines, by their exact text
 * @property {import("./facts.mjs").Places} places
 * @property {Problem[]} errors  each refuses its file
 * @property {Problem[]} warnings
 * @property {string[]} refused
 * @property {number} longestRepeat  the longest window any card asks for, ms
 * @property {{ variants: number, iOpenings: number, phrases: Record<string, number> }} style  counts over the written
 *   cards that play (not his lines, not the samples, not retired ones), for the Town talk page and the content check
 */

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)
/** @param {Problem} problem */
export const describe = problem => `${problem.file}: ${problem.where}: ${problem.message}`

/**
 * The held file: every line the host asked to keep that may never play, all retired (a test keeps it so). It is
 * about two thirds of the content, so the bot process leaves it out: checking it stalled the bot process's one
 * thread for some 0.4 s at start and on every content change (the 1e merge review, D4). The tests and the Town talk
 * page still read it, so its ids are still checked against the rest.
 */
export const heldFiles = Object.freeze(["held.yaml"])

/**
 * Reads every `.yaml` file in `dir`, in name order, but the ones named in `skip`.
 * @param {string} [dir]
 * @param {{ skip?: readonly string[] }} [options]
 * @returns {Promise<{ name: string, text: string }[]>}
 */
export async function readContentFiles(dir = contentDir, { skip = [] } = {}) {
  const names = (await readdir(dir)).filter(name => name.endsWith(".yaml") && !skip.includes(name)).sort()
  return Promise.all(names.map(async name => ({ name, text: await readFile(path.join(dir, name), "utf8") })))
}

/**
 * Reads every `.yaml` file in `dir` (but the ones named in `skip`) and checks it.
 * @param {string} [dir]
 * @param {{ skip?: readonly string[] }} [options]
 */
export async function loadContent(dir = contentDir, options) {
  return checkContent(await readContentFiles(dir, options))
}

/**
 * Checks content files and indexes what passes. The fact sheets are checked first, since the others are checked
 * against them; a card id met twice refuses the later file.
 * @param {{ name: string, text: string }[]} files
 * @returns {Content}
 */
export function checkContent(files) {
  /** @type {Problem[]} */
  const errors = []
  /** @type {Problem[]} */
  const warnings = []
  /** @type {{ name: string, kind: string, data: any }[]} */
  const parsed = []
  for (const { name, text } of files) {
    const error = (/** @type {string} */ where, /** @type {string} */ message) => errors.push({ file: name, where, message })
    const document = parseDocument(text, { prettyErrors: true })
    if (document.errors.length) {
      for (const problem of document.errors) error("yaml", problem.message.split("\n")[0])
      continue
    }
    const data = document.toJS()
    if (!isMap(data)) {
      error("file", "a content file is a map: schema, then towns, upstream or cards")
      continue
    }
    if (data.schema !== schema) error("schema", `this layer reads schema ${schema}`)
    const kinds = ["towns", "upstream", "cards"].filter(key => key in data)
    for (const key of Object.keys(data)) if (key !== "schema" && !kinds.includes(key)) error(key, `unknown key ${key}`)
    if (kinds.length !== 1) error("file", "a content file holds one of towns, upstream or cards")
    else parsed.push({ name, kind: kinds[0], data: data[kinds[0]] })
  }
  const failed = (/** @type {string} */ name) => errors.some(problem => problem.file === name)
  const townFiles = parsed.filter(file => file.kind === "towns")
  /** @type {Record<string, import("./facts.mjs").Sheet>} */
  let sheets = {}
  for (const [index, file] of townFiles.entries()) {
    const error = (/** @type {string} */ where, /** @type {string} */ message) => errors.push({ file: file.name, where, message })
    if (index > 0) error("towns", `the fact sheets are all in one file (${townFiles[0].name})`)
    const checked = checkSheets(file.data, error)
    if (index === 0 && !failed(file.name)) sheets = checked
  }
  const places = placesFrom(sheets)
  const context = { places, vocab: vocabulary(places) }
  /** @type {Map<string, Card>} */
  const cards = new Map()
  for (const file of parsed.filter(entry => entry.kind !== "towns")) {
    const error = (/** @type {string} */ where, /** @type {string} */ message) => errors.push({ file: file.name, where, message })
    const warn = (/** @type {string} */ where, /** @type {string} */ message) => warnings.push({ file: file.name, where, message })
    const found = file.kind === "upstream" ? checkUpstream(file.data, file.name, context, error, warn) : checkCards(file.data, file.name, context, error, warn)
    for (const card of found) {
      const earlier = cards.get(card.id)
      if (earlier && earlier.file !== file.name) error(`card ${card.id}`, `id already used in ${earlier.file}`)
    }
    if (!failed(file.name)) for (const card of found) cards.set(card.id, card)
  }
  for (const problem of checkUnreachable(cards, places)) warnings.push(problem)
  const style = styleOf(cards, warnings)
  for (const card of cards.values()) {
    const longest = card.moment === "exchange" ? longestRun(card) : 0
    if (longest > holdLimit) {
      warnings.push({ file: card.file, where: `card ${card.id}`, message: `can take ${Math.round(longest / 1000)} seconds to play, and its bots are held in place for ${holdLimit / 1000} at most, so its last beats may be cut off` })
    }
  }
  /** @type {Map<string, Card[]>} */
  const byMoment = new Map(moments.map(moment => [moment, []]))
  const upstreamByText = new Map()
  let longestRepeat = 0
  for (const card of cards.values()) {
    if (!card.retired) byMoment.get(card.moment)?.push(card)
    if (card.pool) upstreamByText.set(card.beats[0].say[0][0].text, card)
    longestRepeat = Math.max(longestRepeat, card.repeat)
  }
  const refused = [...new Set(errors.map(problem => problem.file))]
  return { cards, byMoment, upstreamByText, places, errors, warnings, refused, longestRepeat, style }
}

/** The words of a message, slots counted as one word. @param {string} text */
const wordsOf = text => text.replace(/\{[^}]*\}/g, "X").split(/\s+/).filter(word => /[A-Za-z0-9]/.test(word)).length

/**
 * Every beat of a card that has words: its own, then each lead-in another bot may say to its speaker and the replies
 * to it (asked.mjs), each with where it is, for the warnings below. Retired lead-ins are left out, as retired cards are.
 * `lead` is set for a lead-in's own words, which are said where the asker stands, and `reply` for a reply to one.
 * @param {Card} card
 * @returns {{ beat: import("./schema.mjs").Beat, where: string, lead?: import("./schema.mjs").Lead, reply?: boolean }[]}
 */
function spokenBeats(card) {
  return [
    ...card.beats.map(beat => ({ beat, where: `card ${card.id}` })),
    ...(card.asked ?? []).filter(lead => !lead.retired).flatMap(lead => [
      { beat: lead.beat, where: `card ${card.id}.asked.${lead.id}`, lead },
      { beat: lead.reply, where: `card ${card.id}.asked.${lead.id}.reply`, reply: true },
    ]),
  ]
}

/**
 * Counts over the written cards that play, and warnings for what the review of phase 1e asked the check to flag: a
 * variant written for a voice that runs outside its length, and too many variants opening on "I".
 *
 * A voice's length depends on where the line is said (voices.mjs). A solo line keeps the ten newer voices'
 * conversation-turn ranges. A beat of a two-bot exchange gets the wider exchange ranges, for the same ten voices.
 * A lead-in and a reply get the exchange ranges for every voice that has one, the formal and the short voices of the
 * first seventeen included; a reply is held only to the longest, since "Good." is a whole answer. Replies are left
 * out of the share that opens on "I": an answer to "who goes in first?" opens that way by nature.
 * @param {Map<string, Card>} cards
 * @param {Problem[]} warnings
 */
function styleOf(cards, warnings) {
  let variants = 0
  let iOpenings = 0
  /** @type {Record<string, number>} */
  const phrases = Object.fromEntries(countedPhrases.map(phrase => [phrase, 0]))
  for (const card of cards.values()) {
    if (card.pool || card.retired || card.file === "samples.yaml") continue
    for (const { beat, where, lead, reply } of spokenBeats(card)) for (const variant of beat.say) {
      const text = variant.map(message => message.text).join(" ")
      if (!reply) {
        variants++
        if (/^(I|I'm|I'll|I'd|I've)(?![A-Za-z])/.test(text)) iOpenings++
      }
      for (const phrase of countedPhrases) phrases[phrase] += text.split(phrase).length - 1
      const asked = Boolean(lead || reply)
      const exchanged = asked || card.moment === "exchange"
      // An exchange card's beats were only ever held to the ten newer voices' ranges, and stay so: the reviewed
      // exchanges of the first seventeen voices were written before those had any.
      const ranges = (variant.voices ?? []).map(id => id.split(".")[0]).map(voice => (!exchanged ? voiceWords[voice] : asked || voiceWords[voice] ? exchangeWords[voice] : undefined))
      if (!ranges.length || ranges.some(range => !range)) continue
      const least = reply ? 0 : Math.min(...ranges.map(range => /** @type {readonly [number, number]} */ (range)[0])) - voiceWordsSlack
      const most = Math.max(...ranges.map(range => /** @type {readonly [number, number]} */ (range)[1])) + voiceWordsSlack
      const range = reply ? `at most ${most - voiceWordsSlack} in a reply` : `${least + voiceWordsSlack} to ${most - voiceWordsSlack}${exchanged ? " in an exchange" : ""}`
      for (const message of variant) {
        const words = wordsOf(message.text)
        if (words < least || words > most) warnings.push({ file: card.file, where, message: `"${message.text}" runs ${words} words; ${variant.voices?.join(", ")} talks in ${range}` })
      }
    }
  }
  if (variants && iOpenings / variants > iOpeningsMost) {
    warnings.push({ file: "(all written cards)", where: "style", message: `${iOpenings} of ${variants} variants (${Math.round((100 * iOpenings) / variants)}%) open with I, I'm, I'll, I'd or I've; at most ${iOpeningsMost * 100}%` })
  }
  return { variants, iOpenings, phrases }
}

/**
 * Checks the fact sheets (spec 01, "Fact sheets") and returns them as given.
 * @param {any} towns
 * @param {(where: string, message: string) => void} error
 */
function checkSheets(towns, error) {
  if (!isMap(towns)) {
    error("towns", "a map of fact sheets by map id")
    return {}
  }
  for (const [town, sheet] of Object.entries(towns)) {
    const at = `towns.${town}`
    if (!mapIdPattern.test(town)) error(at, "a town is keyed by its map id, such as prontera or xmas")
    if (sheet === null) continue
    if (!isMap(sheet)) {
      error(at, "a fact sheet is a map")
      continue
    }
    for (const key of Object.keys(sheet)) if (!["complete", "tags", "weather", "everywhere", "features"].includes(key)) error(at, `unknown key ${key}`)
    // complete: true says the whole town was checked in game (spec 01, phase 1e), so a card may rest on a feature
    // being absent there; until then the sheet lists only what someone checked.
    if (sheet.complete !== undefined && typeof sheet.complete !== "boolean") error(`${at}.complete`, "complete: true once the whole town was checked, false or left out until then")
    checkWords(sheet.tags, new Set(placeTags), `${at}.tags`, "tag", error)
    if (sheet.weather !== undefined && !weatherKinds.includes(sheet.weather)) error(`${at}.weather`, `unknown weather ${sheet.weather}: ${weatherKinds.join(", ")}`)
    checkWords(sheet.everywhere, sheetFeatures, `${at}.everywhere`, "feature", error)
    if (sheet.features !== undefined && !Array.isArray(sheet.features)) error(`${at}.features`, "a list of features")
    for (const [index, feature] of (Array.isArray(sheet.features) ? sheet.features : []).entries()) {
      const where = `${at}.features[${index}]`
      if (!isMap(feature)) {
        error(where, "a feature is a map: id, x, y, radius, checked")
        continue
      }
      for (const key of Object.keys(feature)) if (!["id", "x", "y", "radius", "checked"].includes(key)) error(where, `unknown key ${key}`)
      if (feature.id === "kafra" || feature.id === "tool-dealer") error(where, `${feature.id} comes from his errand tables, not the sheets`)
      else if (!sheetFeatures.has(feature.id)) error(where, `unknown feature ${feature.id}`)
      for (const axis of ["x", "y"]) if (!Number.isInteger(feature[axis]) || feature[axis] < 0 || feature[axis] > 1023) error(where, `${axis}: a cell on the map`)
      if (!Number.isInteger(feature.radius) || feature.radius < 1 || feature.radius > 40) error(where, "radius: 1 to 40 cells")
      if (typeof feature.checked !== "string" || !feature.checked.trim()) error(where, "checked: how and when the feature was checked")
    }
  }
  return /** @type {Record<string, import("./facts.mjs").Sheet>} */ (Object.fromEntries(Object.entries(towns).map(([town, sheet]) => [town, sheet ?? {}])))
}

/**
 * @param {unknown} list
 * @param {Set<string>} allowed
 * @param {string} where
 * @param {string} noun
 * @param {(where: string, message: string) => void} error
 */
function checkWords(list, allowed, where, noun, error) {
  if (list === undefined) return
  if (!Array.isArray(list)) return error(where, `a list of ${noun}s`)
  for (const word of list) if (!allowed.has(word)) error(where, `unknown ${noun} ${word}: ${[...allowed].join(", ")}`)
}

/**
 * His idle and errand lines, tagged (spec 01, "The out-of-place fix"): each is a card for his pool's moment, said by
 * a bot of that pool's role. His text must match his pools exactly, so a text problem is only a warning here.
 * @param {any} pools
 * @param {string} file
 * @param {{ places: import("./facts.mjs").Places, vocab: Map<string, Set<string> | RegExp | undefined> }} context
 * @param {(where: string, message: string) => void} error
 * @param {(where: string, message: string) => void} warn
 * @returns {Card[]}
 */
function checkUpstream(pools, file, context, error, warn) {
  if (!isMap(pools)) {
    error("upstream", "a map of his pools, each a list of his lines")
    return []
  }
  /** @type {Map<string, string>} */
  const moments = new Map(Object.entries(errandPools))
  for (const role of roles) moments.set(role, "idle")
  /** @type {Card[]} */
  const found = []
  const tagsByText = new Map()
  for (const [pool, entries] of Object.entries(pools)) {
    const moment = moments.get(pool)
    if (!moment) error(`upstream.${pool}`, `not one of his idle or errand pools: ${[...moments.keys()].join(", ")}`)
    if (!Array.isArray(entries)) {
      error(`upstream.${pool}`, "a list of his lines")
      continue
    }
    for (const [index, entry] of entries.entries()) {
      const where = `upstream.${pool}[${index}]`
      if (!isMap(entry) || typeof entry.say !== "string" || !entry.say) {
        error(where, "a line of his: say, then needs or retired if it has them")
        continue
      }
      for (const key of Object.keys(entry)) if (!["say", "needs", "retired"].includes(key)) error(where, `unknown key ${key}`)
      if (entry.retired !== undefined && (typeof entry.retired !== "string" || !entry.retired.trim())) error(`${where}.retired`, "retired: why it is never chosen")
      checkLine(entry.say, [], where, warn, { literal: true })
      const needs = checkNeeds(entry.needs, [], `${where}.needs`, context, error)
      const tags = JSON.stringify(needs.place)
      if (tagsByText.has(entry.say) && tagsByText.get(entry.say) !== tags) error(where, "the same line in another pool carries other tags; his lines are recognised by text")
      tagsByText.set(entry.say, tags)
      const slug = entry.say.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48).replace(/-$/, "")
      found.push({
        id: `upstream.${pool.toLowerCase()}.${slug}`, file, pool, tier: tiers[0], rank: 0, moment: moment ?? "idle", reviewed: true,
        retired: entry.retired, repeat: 0, place: needs.place,
        cast: { a: moment === "idle" ? [{ fact: "speaker.role", op: "any", values: [pool] }] : [] }, within: 0,
        preferPlace: [], preferCast: {}, specificity: needs.place.filter(condition => condition.op !== "none").length,
        beats: [{ who: "a", say: [[{ text: entry.say, parts: [{ text: entry.say }], longest: entry.say.length }]] }], slotted: false, voiced: false, named: { a: new Set() },
      })
    }
  }
  return found
}

/**
 * Cards that pass every check but can't fit any town today, because no sheet has a feature they need: a warning,
 * since the sheets grow town by town in phase 1e.
 * @param {Map<string, Card>} cards
 * @param {import("./facts.mjs").Places} places
 * @returns {Problem[]}
 */
function checkUnreachable(cards, places) {
  const anywhere = new Set([...places.towns.values()].flatMap(place => [...place.featureIds]))
  /** @type {Problem[]} */
  const found = []
  for (const card of cards.values()) {
    for (const condition of card.place) {
      if ((condition.fact !== "place.here" && condition.fact !== "place.features") || !("values" in condition) || condition.op === "none") continue
      const missing = condition.values.filter(feature => !anywhere.has(feature))
      if (condition.op === "all" ? missing.length : missing.length === condition.values.length) {
        found.push({ file: card.file, where: `card ${card.id}`, message: `no fact sheet lists ${missing.join(" or ")} yet, so it fits nowhere` })
      }
    }
  }
  return found
}

/**
 * The cards whose map, item or monster slots this install's names can't fill as the line asks: no name, a name that
 * holds a feature word, or a plural the spelling rules can't be sure of ("Baphomet Jr.", a name ending in s). The
 * engine skips such a line rather than guess; this says which cards, as warnings, once the install's names are known
 * (the content check alone can't see them). Retired cards and his own lines are left out.
 * @param {Content} content
 * @param {import("./lines.mjs").Names} names
 * @returns {Problem[]}
 */
export function nameProblems(content, names) {
  /** The towns a card can play in: its place.town need, or every town. */
  const townsOf = (/** @type {Card} */ card, /** @type {Content} */ held) => {
    const need = card.place.find(condition => condition.fact === "place.town" && condition.op === "any")
    return need && "values" in need ? need.values.map(String) : [...held.places.towns.keys()]
  }
  /** @type {Problem[]} */
  const problems = []
  for (const card of content.cards.values()) {
    if (card.retired || card.pool) continue
    // Each problem is said once for the card's own beats together, and once for each lead-in it is in.
    /** @type {Set<string>} */
    const said = new Set()
    for (const { beat, where, lead, reply } of spokenBeats(card)) {
      // A lead-in is said where its asker stands: in the towns its own needs name, when it names any.
      const towns = lead?.place.some(condition => condition.fact === "place.town" && condition.op === "any") ? townsOf({ ...card, place: lead.place }, content) : townsOf(card, content)
      for (const variant of beat.say) for (const message of variant) for (const part of message.parts) {
        if (!("slot" in part) || (part.slot !== "item" && part.slot !== "monster" && part.slot !== "map")) continue
        const raw = part.slot === "map" ? names.map?.(part.id) : names[part.slot]?.(part.id)
        const name = raw?.split(",")[0].trim()
        const slot = `{${part.slot}:${part.id}}`
        const lacking = name === undefined ? [] : featuresNamed(name).filter(id => !towns.every(town => content.places.towns.get(town)?.featureIds.has(id)))
        const why = name === undefined ? `${slot} has no name in this install`
          : lacking.length ? `${slot} is "${name}" here, which names a ${lacking.join(", ")} some town it plays in lacks`
          : "plural" in part && part.plural && pluralOf(name) === undefined ? `${slot}s: the plural of "${name}" can't be written for sure`
          : undefined
        if (why && !said.has(`${where}: ${why}`)) {
          said.add(`${where}: ${why}`)
          problems.push({ file: card.file, where, message: `${why}, so ${reply ? "this reply is never given" : lead ? "the lead-in is never said" : "the line is skipped"}` })
        }
      }
    }
  }
  return problems
}
