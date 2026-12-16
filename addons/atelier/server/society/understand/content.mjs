// @ts-check
// Atelier (spec 02, "Content"): loads and checks the answer unit on its own, from
// content/understand/: the matcher's tables (words.yaml, intents.yaml, propernouns.yaml), the checked facts
// (buffs.yaml, places.yaml) and the answer cards (answers/*.yaml, schema.mjs). Town talk reads its content folder
// flat, so this folder sits outside what it reads, and a broken answer card refuses only its own file, never Town
// talk's content. A broken table refuses the tables, since the matcher can't run on half of them; the caller keeps
// the last good set. It also builds the matcher's lexicon from the tables and the install's town names. Only
// loadUnderstandContent reads files; nothing here reaches into bots.
import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseDocument } from "yaml"
import { skills } from "../../../../../server/bots/builds.mjs"
import { allCityMaps } from "../../../../../server/bots/cities.mjs"
import { warperDungeonMenus, warperTownPatterns } from "../../../../../server/bots/travel.mjs"
import { checkAnswerCards, moments, requiredMoments } from "./schema.mjs"

/** Where the unit lives. */
export const understandDir = fileURLToPath(new URL("../content/understand/", import.meta.url))
export const schema = 1
/** The eight intents of spec 02, in its order. */
export const intentIds = Object.freeze(["buff", "party", "where", "level", "gear", "going", "bot", "hasBuff"])
/** The gear parts the matcher knows, with "all" for the whole outfit. */
export const partIds = Object.freeze(["weapon", "shield", "armor", "garment", "shoes", "accessory", "headgear", "upper", "middle", "lower", "face", "costume", "cards", "all"])
const tableFiles = Object.freeze(["words.yaml", "intents.yaml", "propernouns.yaml", "buffs.yaml", "places.yaml"])
/** The towns a place may be reached from: his city maps and his Warper's towns. */
const townMaps = new Set([...allCityMaps, ...Object.keys(warperTownPatterns)])
const kinds = new Set(["buff", "place", "part", "refine"])
/** Placeholders a group may hold besides entity kinds: a number on its own ("need 99 agi"). */
const placeholders = new Set(["number"])

/**
 * @typedef {{ file: string, where: string, message: string }} Problem
 * @typedef {import("./truth.mjs").Buff & { names: string[], seconds: number[], notSelf: boolean, source: string }} BuffRow
 * @typedef {{ id: string, name: string, town: string, map?: string, door?: [number, number], cell?: [number, number],
 *   needs: { jobLevel?: number, job?: number, baseLevel?: number }, names: string[], job?: number, source: string }} JobPlace
 * @typedef {{ id: string, name: string, maps: string[], town: string, names: string[], source: string, locked?: string }} Dungeon
 * @typedef {object} Places
 * @property {{ id: string, name: string, names: string[] }[]} services
 * @property {{ id: string, name: string, shows: string[], names: string[] }[]} helpers
 * @property {JobPlace[]} jobs
 * @property {Dungeon[]} dungeons
 * @property {Record<string, string[]>} towns
 * @typedef {object} Tables
 * @property {{ shorthand: Record<string, string>, lists: Record<string, string[]>, parts: Record<string, string[]>, ar?: { to: string, when: string[] } }} words
 * @property {import("./match.mjs").Intent[]} intents
 * @property {string[]} properNouns
 * @property {BuffRow[]} buffs
 * @property {string[]} standard  the buffs "buff me" asks for, in order
 * @property {Places} places
 * @typedef {object} Unit
 * @property {Tables | undefined} tables  undefined when a table failed
 * @property {Map<string, import("./schema.mjs").AnswerCard[]>} byMoment  playable cards (retired ones left out)
 * @property {Map<string, import("./schema.mjs").AnswerCard>} cards
 * @property {Problem[]} errors
 * @property {string[]} refused  files refused whole
 * @property {Problem[]} coverage  moments with no any-voice card
 */

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)
const isWord = (/** @type {unknown} */ value) => typeof value === "string" && /^[a-z0-9+?]+$/.test(value)
const isPhrase = (/** @type {unknown} */ value) => typeof value === "string" && /^[a-z0-9 +&'.-]+$/.test(value) && value === value.trim()
const stringList = (/** @type {unknown} */ value) => Array.isArray(value) && value.every(item => typeof item === "string")
const cell = (/** @type {unknown} */ value) => Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n >= 0 && n < 1000)

/**
 * What the unit's files are now, by name, time and size: the bot process reloads the unit when this changes.
 * @param {string} [dir]
 */
export async function unitStamp(dir = understandDir) {
  const marks = []
  for (const folder of [dir, path.join(dir, "answers")]) {
    for (const name of (await readdir(folder).catch(() => [])).filter(file => file.endsWith(".yaml")).sort()) {
      const info = await stat(path.join(folder, name)).catch(() => undefined)
      if (info) marks.push(`${folder === dir ? "" : "answers/"}${name}:${info.mtimeMs}:${info.size}`)
    }
  }
  return marks.join("|")
}

/**
 * Reads the unit's files and checks them.
 * @param {string} [dir]
 * @param {{ voices?: ReadonlySet<string> }} [context]
 */
export async function loadUnderstandContent(dir = understandDir, context = {}) {
  /** @type {{ name: string, text: string }[]} */
  const files = []
  for (const name of tableFiles) {
    const text = await readFile(path.join(dir, name), "utf8").catch(() => undefined)
    if (text !== undefined) files.push({ name, text })
  }
  const answers = await readdir(path.join(dir, "answers")).catch(() => [])
  for (const name of answers.filter(file => file.endsWith(".yaml")).sort()) {
    // A file removed between the listing and the read is skipped, as if it was never listed (the review of 2b).
    const text = await readFile(path.join(dir, "answers", name), "utf8").catch(() => undefined)
    if (text !== undefined) files.push({ name: `answers/${name}`, text })
  }
  return checkUnderstandContent(files, context)
}

/**
 * Checks the unit's files and indexes what passes.
 * @param {{ name: string, text: string }[]} files
 * @param {{ voices?: ReadonlySet<string> }} [context]
 * @returns {Unit}
 */
export function checkUnderstandContent(files, context = {}) {
  /** @type {Problem[]} */
  const errors = []
  /** @type {Record<string, any>} */
  const parsed = {}
  for (const { name, text } of files) {
    const error = (/** @type {string} */ where, /** @type {string} */ message) => errors.push({ file: name, where, message })
    const document = parseDocument(text, { prettyErrors: true })
    if (document.errors.length) {
      for (const problem of document.errors) error("yaml", problem.message.split("\n")[0])
      continue
    }
    const data = document.toJS()
    if (!isMap(data)) error("file", "a content file is a map, starting with schema")
    else if (data.schema !== schema) error("schema", `this unit reads schema ${schema}`)
    else parsed[name] = data
  }
  for (const name of tableFiles) if (!files.some(file => file.name === name)) errors.push({ file: name, where: "file", message: "missing" })
  const tables = checkTables(parsed, errors)
  const tablesFailed = tableFiles.some(name => errors.some(problem => problem.file === name))
  /** @type {Map<string, import("./schema.mjs").AnswerCard>} */
  const cards = new Map()
  for (const name of Object.keys(parsed).filter(file => file.startsWith("answers/"))) {
    const error = (/** @type {string} */ where, /** @type {string} */ message) => errors.push({ file: name, where, message })
    const data = parsed[name]
    for (const key of Object.keys(data)) if (key !== "schema" && key !== "cards") error(key, `unknown key ${key}`)
    const found = checkAnswerCards(data.cards, name, context, error)
    for (const card of found) {
      const earlier = cards.get(card.id)
      if (earlier && earlier.file !== name) error(`card ${card.id}`, `id already used in ${earlier.file}`)
    }
    if (!errors.some(problem => problem.file === name)) for (const card of found) cards.set(card.id, card)
  }
  /** @type {Map<string, import("./schema.mjs").AnswerCard[]>} */
  const byMoment = new Map(moments.map(moment => [moment, []]))
  for (const card of cards.values()) if (!card.retired) byMoment.get(card.moment)?.push(card)
  // Every moment phase 2b plays needs a way for every bot to say it: an ordinary variant for the first seventeen
  // voices and a neutral one for the ten newer voices, which say no ordinary variant otherwise (../lines.mjs).
  /** @type {Problem[]} */
  const coverage = []
  for (const moment of requiredMoments) {
    const variants = (byMoment.get(moment) ?? []).flatMap(card => card.beats.flatMap(beat => beat.say))
    if (!variants.some(variant => !variant.voices)) coverage.push({ file: "answers", where: moment, message: "no ordinary variant: a bot of the first voices could not answer" })
    if (!variants.some(variant => variant.neutral)) coverage.push({ file: "answers", where: moment, message: "no neutral variant: a bot of the newer voices could not answer" })
  }
  return { tables: tablesFailed ? undefined : tables, byMoment, cards, errors, refused: [...new Set(errors.map(problem => problem.file))], coverage }
}

/**
 * The tables, checked. Problems go to `errors` under each file's name.
 * @param {Record<string, any>} parsed
 * @param {Problem[]} errors
 * @returns {Tables}
 */
function checkTables(parsed, errors) {
  const reporter = (/** @type {string} */ file) => (/** @type {string} */ where, /** @type {string} */ message) => errors.push({ file, where, message })
  // words.yaml
  const w = parsed["words.yaml"] ?? {}
  const wordError = reporter("words.yaml")
  /** @type {Record<string, string>} */
  const shorthand = {}
  for (const [key, value] of Object.entries(isMap(w.shorthand) ? w.shorthand : {})) {
    if (!isPhrase(key) || typeof value !== "string" || !isPhrase(value)) wordError(`shorthand.${key}`, "lowercase words to lowercase words")
    else shorthand[key] = value
  }
  if (!isMap(w.shorthand)) wordError("shorthand", "a map of what players type to what it means")
  /** @type {Record<string, string[]>} */
  const lists = {}
  for (const [key, value] of Object.entries(isMap(w.lists) ? w.lists : {})) {
    if (!Array.isArray(value) || !value.every(isWord)) wordError(`lists.${key}`, "a list of single lowercase words")
    else lists[key] = value
  }
  for (const needed of ["question", "request"]) if (!lists[needed]) wordError(`lists.${needed}`, "missing")
  /** @type {Record<string, string[]>} */
  const parts = {}
  for (const [key, value] of Object.entries(isMap(w.parts) ? w.parts : {})) {
    if (!partIds.includes(key)) wordError(`parts.${key}`, `unknown part: ${partIds.join(", ")}`)
    else if (!Array.isArray(value) || !value.every(isPhrase)) wordError(`parts.${key}`, "a list of lowercase words")
    else parts[key] = value
  }
  const arRule = w.conditional?.ar
  // buffs.yaml
  const b = parsed["buffs.yaml"] ?? {}
  const buffError = reporter("buffs.yaml")
  /** @type {BuffRow[]} */
  const buffs = []
  for (const [index, row] of (Array.isArray(b.buffs) ? b.buffs : []).entries()) {
    const where = `buffs[${index}]${typeof row?.id === "string" ? ` ${row.id}` : ""}`
    const skill = /** @type {Record<string, number>} */ (skills)[row?.id]
    if (!Number.isInteger(skill)) buffError(where, "id: his skill's key in `skills` (server/bots/builds.mjs)")
    if (!Array.isArray(row?.names) || !row.names.length || !row.names.every(isPhrase)) buffError(`${where}.names`, "the names players type, lowercase")
    if (typeof row?.anyone !== "boolean") buffError(`${where}.anyone`, "whether it reaches a player outside the caster's party: true or false")
    if (!Array.isArray(row?.sp) || !row.sp.length || !row.sp.every((/** @type {unknown} */ n) => Number.isInteger(n) && Number(n) > 0)) buffError(`${where}.sp`, "SP by level, level 1 first")
    if (!Array.isArray(row?.seconds) || !row.seconds.every((/** @type {unknown} */ n) => Number.isInteger(n) && Number(n) > 0)) buffError(`${where}.seconds`, "seconds by level, level 1 first, or [] for one with no duration")
    if (typeof row?.source !== "string" || !row.source.trim()) buffError(`${where}.source`, "where it was checked")
    if (Number.isInteger(skill)) buffs.push({ id: row.id, skill, anyone: row.anyone === true, sp: row.sp ?? [], seconds: row.seconds ?? [], names: row.names ?? [], notSelf: row.notSelf === true, source: row.source })
  }
  if (!Array.isArray(b.buffs) || !b.buffs.length) buffError("buffs", "a list of buffs")
  const buffIds = new Set(buffs.map(buff => buff.id))
  const standard = Array.isArray(b.standard) ? b.standard : []
  for (const id of standard) if (!buffIds.has(id)) buffError("standard", `${id} is not a buff here`)
  if (arRule !== undefined && (!buffIds.has(arRule?.to) || !stringList(arRule?.when))) wordError("conditional.ar", "to: a buff id; when: buffWord, addressed or smith")
  // propernouns.yaml
  const p = parsed["propernouns.yaml"] ?? {}
  const nounError = reporter("propernouns.yaml")
  /** @type {string[]} */
  const properNouns = []
  for (const [index, row] of (Array.isArray(p.nouns) ? p.nouns : []).entries()) {
    if (typeof row?.word !== "string" || !/^[A-Z][A-Za-z'-]+$/.test(row.word)) nounError(`nouns[${index}]`, "word: one capitalised word")
    else if (typeof row.source !== "string" || !row.source.trim()) nounError(`nouns[${index}]`, "source: where the fact docs name it")
    else properNouns.push(row.word)
  }
  // places.yaml
  const places = checkPlaces(parsed["places.yaml"] ?? {}, reporter("places.yaml"))
  // intents.yaml
  const intents = checkIntents(parsed["intents.yaml"] ?? {}, lists, places, reporter("intents.yaml"))
  return { words: { shorthand, lists, parts, ar: arRule ? { to: arRule.to, when: arRule.when } : undefined }, intents, properNouns, buffs, standard, places }
}

/**
 * places.yaml: services and helpers by name, job change places and dungeons with the town each is reached from,
 * dungeons keyed to his Warper's map ids, and town aliases.
 * @param {any} data
 * @param {(where: string, message: string) => void} error
 * @returns {Places}
 */
function checkPlaces(data, error) {
  const named = (/** @type {any} */ row, /** @type {string} */ where) => {
    if (typeof row?.id !== "string" || !/^[a-z0-9]+$/.test(row.id)) error(where, "id: lowercase letters and digits")
    if (typeof row?.name !== "string" || !row.name.trim()) error(`${where}.name`, "the place's name, as an answer says it")
    if (!Array.isArray(row?.names) || !row.names.every(isPhrase)) error(`${where}.names`, "the names players type, lowercase")
  }
  const services = (Array.isArray(data.services) ? data.services : []).map((/** @type {any} */ row, /** @type {number} */ i) => {
    named(row, `services[${i}]`)
    return { id: row?.id, name: row?.name, names: row?.names ?? [] }
  })
  const helpers = (Array.isArray(data.helpers) ? data.helpers : []).map((/** @type {any} */ row, /** @type {number} */ i) => {
    named(row, `helpers[${i}]`)
    if (!stringList(row?.shows) || !row.shows.length) error(`helpers[${i}].shows`, "the names the NPC shows in the game")
    return { id: row?.id, name: row?.name, shows: row?.shows ?? [], names: row?.names ?? [] }
  })
  const towns = /** @type {Record<string, string[]>} */ ({})
  for (const [map, list] of Object.entries(isMap(data.towns) ? data.towns : {})) {
    if (!townMaps.has(map)) error(`towns.${map}`, "not one of his town maps")
    else if (!Array.isArray(list) || !list.every(isPhrase)) error(`towns.${map}`, "the names players type, lowercase")
    else towns[map] = list
  }
  /** @type {JobPlace[]} */
  const jobs = []
  for (const [i, row] of (Array.isArray(data.jobs) ? data.jobs : []).entries()) {
    const where = `jobs[${i}]`
    named(row, where)
    if (!townMaps.has(row?.town)) error(`${where}.town`, "the town it is reached from: one of his town maps")
    if (row?.map !== undefined && (typeof row.map !== "string" || townMaps.has(row.map))) error(`${where}.map`, "map: the place's own map, when it is not on the town's map")
    if (row?.door !== undefined && !cell(row.door)) error(`${where}.door`, "door: [x, y] on the town map")
    if (row?.cell !== undefined && !cell(row.cell)) error(`${where}.cell`, "cell: [x, y] on the town map")
    if (row?.door === undefined && row?.cell === undefined && row?.map === undefined) error(where, "a door, a cell or a map")
    if (!isMap(row?.needs)) error(`${where}.needs`, "needs: the job level, and the job it is had in")
    if (typeof row?.source !== "string") error(`${where}.source`, "where it was checked")
    jobs.push({ id: row?.id, name: row?.name, town: row?.town, map: row?.map, door: row?.door, cell: row?.cell, needs: row?.needs ?? {}, names: row?.names ?? [], job: row?.job, source: row?.source })
  }
  /** @type {Dungeon[]} */
  const dungeons = []
  for (const [i, row] of (Array.isArray(data.dungeons) ? data.dungeons : []).entries()) {
    const where = `dungeons[${i}]`
    named(row, where)
    if (!townMaps.has(row?.town)) error(`${where}.town`, "the town it is reached from: one of his town maps")
    if (!stringList(row?.maps) || !row.maps.length) error(`${where}.maps`, "its maps, first floor first")
    else for (const map of row.maps) if (!Object.hasOwn(warperDungeonMenus, map)) error(`${where}.maps`, `${map} is not in his warperDungeonMenus`)
    if (typeof row?.source !== "string") error(`${where}.source`, "where it was checked")
    dungeons.push({ id: row?.id, name: row?.name, maps: row?.maps ?? [], town: row?.town, names: row?.names ?? [], source: row?.source, locked: row?.locked })
  }
  const ids = [...services, ...helpers].map(row => row.id)
  for (const id of ["kafra", "tooldealer"]) if (!ids.includes(id)) error("services", `${id} is missing`)
  for (const id of ["warper", "healer", "jobmaster"]) if (!ids.includes(id)) error("helpers", `${id} is missing`)
  return { services, helpers, jobs, dungeons, towns }
}

/**
 * intents.yaml: the eight intents, each with known forms, entity kinds, groups of words or `{kind}` entities, and
 * blocked words with `@lists` expanded.
 * @param {any} data
 * @param {Record<string, string[]>} lists
 * @param {Places} places
 * @param {(where: string, message: string) => void} error
 * @returns {import("./match.mjs").Intent[]}
 */
function checkIntents(data, lists, places, error) {
  /** @type {import("./match.mjs").Intent[]} */
  const intents = []
  const placeIds = new Set([...places.services, ...places.helpers].map(row => row.id))
  const groupWord = (/** @type {unknown} */ word) => isWord(word) || (typeof word === "string" && /^\{([a-z]+)\}$/.test(word) && (kinds.has(word.slice(1, -1)) || placeholders.has(word.slice(1, -1))))
  for (const [index, raw] of (Array.isArray(data.intents) ? data.intents : []).entries()) {
    const where = `intents[${index}]${typeof raw?.id === "string" ? ` ${raw.id}` : ""}`
    if (!intentIds.includes(raw?.id)) error(where, `id: ${intentIds.join(", ")}`)
    if (!["question", "request", "either"].includes(raw?.form)) error(`${where}.form`, "question, request or either")
    const entities = isMap(raw?.entities) ? raw.entities : {}
    for (const [kind, rule] of Object.entries(entities)) {
      if (!kinds.has(kind) || !["one", "many", "optional"].includes(String(rule))) error(`${where}.entities.${kind}`, "a kind (buff, place, part, refine): one, many or optional")
    }
    /** @type {import("./match.mjs").Group[]} */
    const groups = []
    for (const [n, group] of (Array.isArray(raw?.groups) ? raw.groups : []).entries()) {
      const body = Array.isArray(group) ? { words: group } : group
      if (!isMap(body) || !Array.isArray(body.words) || !body.words.length || !body.words.every(groupWord)) {
        error(`${where}.groups[${n}]`, "a list of words, or { words, ask, place }")
        continue
      }
      if (body.place !== undefined && !placeIds.has(body.place)) error(`${where}.groups[${n}].place`, `${body.place} is not a service or helper in places.yaml`)
      if (body.ordered !== undefined && typeof body.ordered !== "boolean") error(`${where}.groups[${n}].ordered`, "true or false")
      if (body.adjacent !== undefined && typeof body.adjacent !== "boolean") error(`${where}.groups[${n}].adjacent`, "true or false")
      groups.push({ words: body.words, ask: body.ask, place: body.place, ordered: body.ordered === true, adjacent: body.adjacent === true })
    }
    if (!groups.length) error(`${where}.groups`, "at least one group")
    // "@lists" veto the intent outright; its own words block it but still count it as asked.
    /** @type {string[]} */
    const veto = []
    /** @type {string[]} */
    const block = []
    for (const word of Array.isArray(raw?.block) ? raw.block : []) {
      if (typeof word === "string" && word.startsWith("@")) {
        const list = lists[word.slice(1)]
        if (list) veto.push(...list)
        else error(`${where}.block`, `no list ${word} in words.yaml`)
      } else if (isWord(word)) block.push(word)
      else error(`${where}.block`, `${word}: a lowercase word or an @list`)
    }
    for (const word of Array.isArray(raw?.veto) ? raw.veto : []) {
      if (isWord(word)) veto.push(word)
      else error(`${where}.veto`, `${word}: a lowercase word`)
    }
    /** @type {import("./match.mjs").NotWhen[]} */
    const notWhen = []
    for (const [n, rule] of (Array.isArray(raw?.notWhen) ? raw.notWhen : []).entries()) {
      if (!isMap(rule) || !Array.isArray(rule.words) || !rule.words.length || !rule.words.every(groupWord)) {
        error(`${where}.notWhen[${n}]`, "{ words, unless, ordered }")
        continue
      }
      if (rule.unless !== undefined && (!Array.isArray(rule.unless) || !rule.unless.every(isWord))) error(`${where}.notWhen[${n}].unless`, "a list of words")
      notWhen.push({ words: rule.words, unless: Array.isArray(rule.unless) ? rule.unless : [], ordered: rule.ordered === true })
    }
    if (raw?.bare !== undefined && !kinds.has(raw.bare)) error(`${where}.bare`, "a kind of entity")
    /** @type {{ text: string, ask?: string }[]} */
    const whole = []
    for (const entry of Array.isArray(raw?.whole) ? raw.whole : []) {
      if (typeof entry === "string") whole.push({ text: entry })
      else if (isMap(entry) && typeof entry.text === "string" && (entry.ask === undefined || typeof entry.ask === "string")) whole.push({ text: entry.text, ask: entry.ask })
      else error(`${where}.whole`, "a whole message, or { text, ask }")
    }
    if (raw?.whole !== undefined && !Array.isArray(raw.whole)) error(`${where}.whole`, "a list of whole messages")
    intents.push({
      id: raw?.id, form: raw?.form, markers: stringList(raw?.markers) ? raw.markers : [], you: raw?.you === true,
      entities: /** @type {Record<string, "one" | "many" | "optional">} */ (entities), ask: typeof raw?.ask === "string" ? raw.ask : undefined,
      groups, whole, bare: raw?.bare, veto: [...new Set(veto)], block: [...new Set(block)], notWhen, forSelf: raw?.forSelf === true,
    })
  }
  for (const id of intentIds) if (!intents.some(intent => intent.id === id)) error("intents", `${id} is missing`)
  return intents
}

/**
 * The matcher's lexicon: the tables, with every place a player can ask for (services, helpers, job change places,
 * dungeons, towns) and their names. A town is named by the install's own map name beside the aliases.
 * @param {Tables} tables
 * @param {(map: string) => string | undefined} [townName]  the install's name for a town map, up to its first comma
 * @returns {import("./match.mjs").Lexicon}
 */
export function lexiconFrom(tables, townName = () => undefined) {
  const lower = (/** @type {string[]} */ list) => list.map(name => name.toLowerCase())
  const places = [
    ...[...tables.places.services, ...tables.places.helpers].map(row => ({ id: row.id, aliases: lower([row.id, ...row.names]) })),
    ...tables.places.jobs.map(row => ({ id: `job:${row.id}`, aliases: lower(row.names) })),
    ...tables.places.dungeons.map(row => ({ id: `dungeon:${row.id}`, aliases: lower(row.names) })),
    ...Object.entries(tables.places.towns).map(([map, names]) => {
      const own = townName(map)
      return { id: `town:${map}`, aliases: lower(own ? [...names, own] : names) }
    }),
  ]
  return {
    shorthand: tables.words.shorthand, lists: tables.words.lists, parts: tables.words.parts, ar: tables.words.ar,
    intents: tables.intents, buffs: tables.buffs.map(buff => ({ id: buff.id, aliases: lower(buff.names) })), places,
  }
}
