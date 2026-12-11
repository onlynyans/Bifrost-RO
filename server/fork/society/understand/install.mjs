// @ts-check
// Bifrost fork, living world (spec 02, phase 2a): how this install names skills, jobs and every item, beside the map
// and monster names Town talk's install.mjs reads, all from the host's own English text tables in
// .bifrost/locale/en (built by server/locale/build.mjs from the player's game files). Answers name a bot's weapon,
// cards, class and skills in the install's words; the matcher's game-word list (spec 02, step 6) is every map,
// item, monster, skill and job name. Kept apart from ../install.mjs while Town talk's phase 1e changes that file;
// one line there will re-export these readers once 1e lands. It only reads those tables; it must not write anything
// or reach into bots.
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"

/**
 * The install's names, as plain maps.
 * @typedef {object} Tables
 * @property {Map<number, string>} skills  skill id to name (skills.json)
 * @property {Map<number, string>} jobs  job id to name (jobs.json)
 * @property {Map<number, { name: string, card: boolean }>} items  every item, and whether it is a card (items/)
 * @property {Map<string, string>} maps  map id to its English name (maps.json)
 * @property {Map<number, string>} monsters  monster id to name (leveling.json, then entities.json)
 * @property {unknown[]} spots  the leveling table's hunting spots, for Town talk's monsters near a town (../install.mjs)
 */

/**
 * Reads the tables from the install's locale folder. A file that is missing or broken gives an empty table, and
 * the answers that need it are skipped (spec 02: "a slot that can't be filled skips the card").
 * @param {string} root  the checkout, which holds .bifrost
 * @returns {Promise<Tables>}
 */
export async function loadInstallTables(root) {
  return readInstallTables(path.join(root, ".bifrost", "locale", "en"))
}

/**
 * The same, from any folder laid out as the locale build writes it (the tests' synthetic tables use this).
 * @param {string} folder
 * @returns {Promise<Tables>}
 */
export async function readInstallTables(folder) {
  const read = async (/** @type {string} */ name) => {
    try {
      return JSON.parse(await readFile(path.join(folder, name), "utf8"))
    } catch {
      return undefined
    }
  }
  const index = await read("items/index.json")
  // The build lists its chunks in the index; an index without the list (an older build, a test's tables) has its
  // chunk files read as they are found.
  const listed = index?.chunks ? Object.keys(index.chunks) : (await readdir(path.join(folder, "items")).catch(() => [])).filter(name => /^\d+\.json$/.test(name)).map(name => name.slice(0, -5))
  /** @type {Record<string, unknown>[]} */
  const chunks = []
  for (const chunk of listed) {
    if (!/^\d+$/.test(chunk)) continue
    const table = await read(`items/${chunk}.json`)
    if (table && typeof table === "object") chunks.push(table)
  }
  return tablesFrom({
    skills: await read("skills.json"), jobs: await read("jobs.json"), itemChunks: chunks,
    maps: await read("maps.json"), leveling: await read("leveling.json"), entities: await read("entities.json"),
  })
}

/** A non-empty string, or undefined. */
const text = (/** @type {unknown} */ value) => (typeof value === "string" && value.trim() ? value.trim() : undefined)

/**
 * The tables from the locale build's JSON, as it writes them: skills.json and jobs.json keyed by id with a `name`;
 * items in chunks keyed by id with `name` and `category` ("card" for cards); maps.json a map of id to name;
 * leveling.json's `monsters` and entities.json's monster entries with a `name`.
 * @param {{ skills?: any, jobs?: any, itemChunks?: any[], maps?: any, leveling?: any, entities?: any }} raw
 * @returns {Tables}
 */
export function tablesFrom(raw) {
  /** @type {Tables} */
  const tables = { skills: new Map(), jobs: new Map(), items: new Map(), maps: new Map(), monsters: new Map(), spots: Array.isArray(raw.leveling?.spots) ? raw.leveling.spots : [] }
  for (const [id, entry] of Object.entries(raw.skills ?? {})) {
    const name = text(entry?.name)
    if (name && /^\d+$/.test(id)) tables.skills.set(Number(id), name)
  }
  for (const [id, entry] of Object.entries(raw.jobs ?? {})) {
    const name = text(entry?.name)
    if (name && /^\d+$/.test(id)) tables.jobs.set(Number(id), name)
  }
  for (const chunk of raw.itemChunks ?? []) {
    for (const [id, entry] of Object.entries(chunk ?? {})) {
      const name = text(entry?.name)
      if (name && /^\d+$/.test(id)) tables.items.set(Number(id), { name, card: entry?.category === "card" })
    }
  }
  for (const [id, name] of Object.entries(raw.maps ?? {})) if (text(name)) tables.maps.set(id, String(name).trim())
  for (const [id, entry] of Object.entries(raw.leveling?.monsters ?? {})) {
    const name = text(entry?.name)
    if (name && /^\d+$/.test(id)) tables.monsters.set(Number(id), name)
  }
  for (const [id, entry] of Object.entries(raw.entities ?? {})) {
    const name = text(entry?.name)
    if (name && entry?.kind === "monster" && /^\d+$/.test(id) && !tables.monsters.has(Number(id))) tables.monsters.set(Number(id), name)
  }
  return tables
}

/** A name up to its first comma: "Prontera" for "Prontera, the Capital of Rune-Midgarts Kingdom". */
export const beforeComma = (/** @type {string | undefined} */ name) => name?.split(",")[0].trim() || undefined

/**
 * The install's names as lookups, each undefined when the install lacks a name, in the shape of Town talk's
 * `Names` (../lines.mjs) with skills, jobs and cards added.
 * @param {Tables} tables
 */
export function installNames(tables) {
  return {
    map: (/** @type {string} */ id) => beforeComma(tables.maps.get(id)),
    item: (/** @type {number} */ id) => tables.items.get(id)?.name,
    isCard: (/** @type {number} */ id) => tables.items.get(id)?.card === true,
    monster: (/** @type {number} */ id) => tables.monsters.get(id),
    skill: (/** @type {number} */ id) => tables.skills.get(id),
    job: (/** @type {number} */ id) => tables.jobs.get(id),
  }
}

/**
 * The game-word list (spec 02, step 6): a bot name on it is never taken as addressed in the middle of a message.
 * Lowercase, one word each: every map, monster, skill and job name whole and word by word (they are full of proper
 * nouns: "Cecil Damon", "Freyja's Spring"), every item name whole (its words alone are mostly plain English, "Hat",
 * "Red"), and the proper nouns of propernouns.yaml.
 * @param {Tables} tables
 * @param {Iterable<string>} [properNouns]
 * @returns {Set<string>}
 */
export function gameWords(tables, properNouns = []) {
  /** @type {Set<string>} */
  const found = new Set()
  const add = (/** @type {string} */ name, /** @type {boolean} */ split) => {
    const plain = name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(" ").filter(Boolean)
    found.add(plain.join(" "))
    if (split) for (const word of plain) if (word.length >= 3) found.add(word)
  }
  for (const name of tables.maps.values()) add(beforeComma(name) ?? name, true)
  for (const name of tables.monsters.values()) add(name, true)
  for (const name of tables.skills.values()) add(name, true)
  for (const name of tables.jobs.values()) add(name, true)
  for (const { name } of tables.items.values()) add(name, false)
  for (const noun of properNouns) add(noun, true)
  return found
}
