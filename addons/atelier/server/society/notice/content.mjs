// @ts-check
// Atelier (spec 02, "Content"; Being noticed, phase 2f): loads and checks Being noticed's content on its own, from
// content/understand/notice/: the reaction cards (every file but the two tables, with spec 01's card shape as the
// answer unit checks it, tier `notice`), the allow-list of advancements (advances.yaml) and the table of emotes given
// back (emotes.yaml). The answer unit reads only its own files and answers/, so a broken reaction card refuses only
// its own file, and a broken table refuses only noticing's tables: the caller keeps the last good set. Only
// loadNoticeContent reads files; nothing here reaches into bots.
import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseDocument } from "yaml"
import { checkAnswerCards, noticeMoments } from "../understand/schema.mjs"
import { readAdvances, readEmoteTable } from "./react.mjs"

/** Where the content lives. */
export const noticeDir = fileURLToPath(new URL("../content/understand/notice/", import.meta.url))
export const schema = 1
const tableFiles = Object.freeze(["advances.yaml", "emotes.yaml"])

/**
 * @typedef {{ file: string, where: string, message: string }} Problem
 * @typedef {object} NoticeUnit
 * @property {{ advances: Map<number, Set<number>>, emotes: Map<number, import("./react.mjs").EmoteRow> } | undefined} tables  undefined when a table failed
 * @property {Map<string, import("../understand/schema.mjs").AnswerCard[]>} byMoment  playable cards (retired ones left out)
 * @property {Map<string, import("../understand/schema.mjs").AnswerCard>} cards
 * @property {Problem[]} errors
 * @property {string[]} refused  files refused whole
 * @property {Problem[]} coverage  moments with no ordinary or no neutral variant
 */

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)

/** What the files are now, by name, time and size: the bot process reloads when this changes. @param {string} [dir] */
export async function noticeStamp(dir = noticeDir) {
  const marks = []
  for (const name of (await readdir(dir).catch(() => [])).filter(file => file.endsWith(".yaml")).sort()) {
    const info = await stat(path.join(dir, name)).catch(() => undefined)
    if (info) marks.push(`${name}:${info.mtimeMs}:${info.size}`)
  }
  return marks.join("|")
}

/**
 * Reads the files and checks them.
 * @param {string} [dir]
 * @param {{ voices?: ReadonlySet<string> }} [context]
 */
export async function loadNoticeContent(dir = noticeDir, context = {}) {
  /** @type {{ name: string, text: string }[]} */
  const files = []
  for (const name of (await readdir(dir).catch(() => [])).filter(file => file.endsWith(".yaml")).sort()) {
    // A file removed between the listing and the read is skipped, as if it was never listed.
    const text = await readFile(path.join(dir, name), "utf8").catch(() => undefined)
    if (text !== undefined) files.push({ name, text })
  }
  return checkNoticeContent(files, context)
}

/**
 * Checks the files and indexes what passes.
 * @param {{ name: string, text: string }[]} files
 * @param {{ voices?: ReadonlySet<string> }} [context]
 * @returns {NoticeUnit}
 */
export function checkNoticeContent(files, context = {}) {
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

  // The tables.
  /** @type {NoticeUnit["tables"]} */
  let tables
  const advances = parsed["advances.yaml"]
  const emotes = parsed["emotes.yaml"]
  if (advances) {
    for (const key of Object.keys(advances)) if (!["schema", "source", "advances"].includes(key)) errors.push({ file: "advances.yaml", where: key, message: `unknown key ${key}` })
    if (typeof advances.source !== "string" || !advances.source.trim()) errors.push({ file: "advances.yaml", where: "source", message: "source: where the list comes from" })
  }
  if (emotes) {
    for (const key of Object.keys(emotes)) if (!["schema", "source", "emotes"].includes(key)) errors.push({ file: "emotes.yaml", where: key, message: `unknown key ${key}` })
    if (typeof emotes.source !== "string" || !emotes.source.trim()) errors.push({ file: "emotes.yaml", where: "source", message: "source: where the numbers come from" })
  }
  const readA = advances ? readAdvances(advances.advances) : undefined
  const readE = emotes ? readEmoteTable(emotes.emotes) : undefined
  for (const problem of readA?.problems ?? []) errors.push({ file: "advances.yaml", where: "advances", message: problem })
  for (const problem of readE?.problems ?? []) errors.push({ file: "emotes.yaml", where: "emotes", message: problem })
  if (readA && readE && !tableFiles.some(name => errors.some(problem => problem.file === name))) tables = { advances: readA.table, emotes: readE.table }

  // The cards.
  /** @type {Map<string, import("../understand/schema.mjs").AnswerCard>} */
  const cards = new Map()
  for (const name of Object.keys(parsed).filter(file => !tableFiles.includes(file))) {
    const error = (/** @type {string} */ where, /** @type {string} */ message) => errors.push({ file: name, where, message })
    const data = parsed[name]
    for (const key of Object.keys(data)) if (key !== "schema" && key !== "cards") error(key, `unknown key ${key}`)
    const found = checkAnswerCards(data.cards, name, context, error)
    for (const card of found) {
      if (card.tier !== "notice") error(`card ${card.id}`, "a card here is a reaction: tier notice")
      else if (!noticeMoments.includes(card.moment)) error(`card ${card.id}`, `Being noticed plays ${noticeMoments.join(", ")}`)
      const earlier = cards.get(card.id)
      if (earlier && earlier.file !== name) error(`card ${card.id}`, `id already used in ${earlier.file}`)
    }
    if (!errors.some(problem => problem.file === name)) for (const card of found) cards.set(card.id, card)
  }
  const refused = [...new Set(errors.map(problem => problem.file))].filter(file => !tableFiles.includes(file))
  /** @type {Map<string, import("../understand/schema.mjs").AnswerCard[]>} */
  const byMoment = new Map(noticeMoments.map(moment => [moment, []]))
  for (const card of cards.values()) if (!card.retired) byMoment.get(card.moment)?.push(card)
  // Every moment needs a way for every bot to say it: an ordinary variant for the first seventeen voices, and a
  // neutral one for the ten newer voices (as the answers' coverage, ../understand/content.mjs).
  /** @type {Problem[]} */
  const coverage = []
  for (const moment of noticeMoments) {
    const variants = (byMoment.get(moment) ?? []).flatMap(card => card.beats.flatMap(beat => beat.say))
    if (!variants.some(variant => !variant.voices)) coverage.push({ file: "notice", where: moment, message: "no ordinary variant: a bot of the first voices could not react" })
    if (!variants.some(variant => variant.neutral)) coverage.push({ file: "notice", where: moment, message: "no neutral variant: a bot of the newer voices could not react" })
  }
  return { tables, byMoment, cards, errors, refused, coverage }
}
