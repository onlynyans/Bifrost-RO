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
import { features, placesFrom, placeTags, vocabulary, weatherKinds } from "./facts.mjs"
import { checkLine } from "./lines.mjs"
import { checkCards, checkNeeds, moments, tiers } from "./schema.mjs"
import { holdLimit, longestRun } from "./script.mjs"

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
 */

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)
/** @param {Problem} problem */
export const describe = problem => `${problem.file}: ${problem.where}: ${problem.message}`

/**
 * Reads every `.yaml` file in `dir` and checks it.
 * @param {string} [dir]
 */
export async function loadContent(dir = contentDir) {
  const names = (await readdir(dir)).filter(name => name.endsWith(".yaml")).sort()
  return checkContent(await Promise.all(names.map(async name => ({ name, text: await readFile(path.join(dir, name), "utf8") }))))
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
    const found = file.kind === "upstream" ? checkUpstream(file.data, file.name, context, error, warn) : checkCards(file.data, file.name, context, error)
    for (const card of found) {
      const earlier = cards.get(card.id)
      if (earlier && earlier.file !== file.name) error(`card ${card.id}`, `id already used in ${earlier.file}`)
    }
    if (!failed(file.name)) for (const card of found) cards.set(card.id, card)
  }
  for (const problem of checkUnreachable(cards, places)) warnings.push(problem)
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
  return { cards, byMoment, upstreamByText, places, errors, warnings, refused, longestRepeat }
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
    for (const key of Object.keys(sheet)) if (!["tags", "weather", "everywhere", "features"].includes(key)) error(at, `unknown key ${key}`)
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
 * @param {{ places: import("./facts.mjs").Places, vocab: Map<string, Set<string> | undefined> }} context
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
        beats: [{ who: "a", say: [[{ text: entry.say, parts: [{ text: entry.say }], longest: entry.say.length }]] }], slotted: false,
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
