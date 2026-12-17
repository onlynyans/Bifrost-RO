// @ts-check
// Atelier (spec 02, "The checks that prove it works"): runs the matcher over the corpus of player
// messages (addons/atelier/test/data/understand-corpus.yaml, written for the purpose, never taken from players) and
// reports, by intent, the messages understood, missed and misread, and the near misses wrongly taken, against the
// spec's thresholds: no act on a message that asks for none, at most 1% misread, at least 85% understood. It also
// times reading a message, and choosing and filling an answer, which must take under 0.3 ms. It runs without a
// server and without .bifrost: the install's names come from the synthetic tables the tests use.
//
//   node addons/atelier/scripts/understand-harness.mjs [--corpus <file>] [--json] [--show misses|wrong|all]
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { parse } from "yaml"
import { buildTravelGraph } from "../../../server/bots/travel.mjs"
import { chooseAnswer, composeAnswer } from "../server/society/understand/answer.mjs"
import { loadUnderstandContent, lexiconFrom } from "../server/society/understand/content.mjs"
import { gameWords, installNames, readInstallTables } from "../server/society/understand/install.mjs"
import { createMatcher } from "../server/society/understand/match.mjs"
import { createRoutes } from "../server/society/understand/places.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
export const corpusFile = path.join(root, "addons", "atelier", "test", "data", "understand-corpus.yaml")
export const installFixture = path.join(root, "addons", "atelier", "test", "data", "understand-install")
/** The spec's thresholds (spec 02, "The corpus"). */
export const thresholds = Object.freeze({ actedWrongly: 0, misread: 0.01, understood: 0.85 })

/**
 * @typedef {{ say: string, in?: "whisper" | "public" | "party", want: string, buffs?: string[], place?: string,
 *   from?: string, part?: string, ask?: string, polarity?: string, follow?: boolean, note?: string, smith?: boolean }} Entry
 *   `smith`: whispered to a Blacksmith or Whitesmith, to whom "ar" is Adrenaline Rush
 * @typedef {{ roster: string[], hearing: string[], whisperedTo: string }} CorpusContext
 */

/**
 * Builds the matcher the way the bot process will: the unit's tables, the install's town names and game words.
 * @param {{ roster: Iterable<string> }} options
 */
export async function buildMatcher({ roster }) {
  const unit = await loadUnderstandContent()
  if (!unit.tables) throw new Error(`the unit's tables are refused: ${unit.errors.map(problem => `${problem.file}: ${problem.where}: ${problem.message}`).join("; ")}`)
  const install = await readInstallTables(installFixture)
  const names = installNames(install)
  const matcher = createMatcher(lexiconFrom(unit.tables, names.map), { roster, gameWords: gameWords(install, unit.tables.properNouns) })
  return { unit, install, names, matcher }
}

/**
 * The entities a reading gives, in the corpus's terms.
 * @param {import("../server/society/understand/match.mjs").Understood} reading
 */
function entitiesOf(reading) {
  switch (reading.intent) {
    case "buff":
    case "hasBuff": return { buffs: reading.buffs }
    case "where": return { place: reading.place, from: reading.from }
    case "gear": return { part: reading.ask }
    case "level":
    case "going": return { ask: reading.ask }
    case "bot": return { polarity: reading.ask }
    case "party": return { follow: reading.follow }
    default: return {}
  }
}

/**
 * Whether the entities read match the corpus's labels, where it gives them.
 * @param {Entry} entry
 * @param {Record<string, unknown>} got
 */
function entitiesAgree(entry, got) {
  const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) => JSON.stringify(a) === JSON.stringify(b)
  if (entry.buffs && !same([...entry.buffs].sort(), [.../** @type {string[]} */ (got.buffs ?? [])].sort())) return false
  if (entry.place && entry.place !== got.place) return false
  if (entry.from && entry.from !== got.from) return false
  if (entry.part && entry.part !== got.part) return false
  if (entry.ask && entry.ask !== got.ask) return false
  if (entry.polarity && entry.polarity !== got.polarity) return false
  if (entry.want === "party" && Boolean(entry.follow) !== Boolean(got.follow)) return false
  return true
}

/**
 * Reads every corpus message and scores it.
 * @param {{ messages: Entry[], context: CorpusContext }} corpus
 * @param {ReturnType<typeof createMatcher>} matcher
 */
export function scoreCorpus(corpus, matcher) {
  const { context } = corpus
  /** @type {Record<string, { total: number, hits: number, misses: number, misread: number, entities: number }>} */
  const byIntent = {}
  const none = { total: 0, taken: 0, byIntent: /** @type {Record<string, number>} */ ({}) }
  /** @type {{ entry: Entry, got: string, reason?: string, entities?: Record<string, unknown> }[]} */
  const wrong = []
  /** @type {{ entry: Entry, reason: string }[]} */
  const missed = []
  let actedWrongly = 0
  const started = process.hrtime.bigint()
  for (const entry of corpus.messages) {
    const channel = entry.in ?? "whisper"
    const text = channel === "whisper" ? entry.say : `Tester : ${entry.say}`
    const reading = matcher.understand(text, {
      channel, self: channel === "whisper" ? context.whisperedTo : undefined,
      hearing: channel === "whisper" ? [context.whisperedTo] : context.hearing,
      smith: entry.smith === true,
    })
    const got = reading.understood ? reading.intent : "none"
    // An act is a buff cast: the only act the first version takes on its own (spec 02, "Requests that act").
    if (got === "buff" && entry.want !== "buff") actedWrongly++
    if (entry.want === "none") {
      none.total++
      if (got !== "none") {
        none.taken++
        none.byIntent[got] = (none.byIntent[got] ?? 0) + 1
        wrong.push({ entry, got })
      }
      continue
    }
    const row = byIntent[entry.want] ??= { total: 0, hits: 0, misses: 0, misread: 0, entities: 0 }
    row.total++
    if (got === entry.want && reading.understood) {
      row.hits++
      const entities = entitiesOf(reading)
      if (entitiesAgree(entry, entities)) row.entities++
      else wrong.push({ entry, got, entities })
    } else if (got === "none") {
      row.misses++
      missed.push({ entry, reason: reading.understood ? "" : reading.reason })
    } else {
      row.misread++
      wrong.push({ entry, got })
    }
  }
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6
  const positives = Object.values(byIntent).reduce((sum, row) => sum + row.total, 0)
  const hits = Object.values(byIntent).reduce((sum, row) => sum + row.hits, 0)
  const misread = Object.values(byIntent).reduce((sum, row) => sum + row.misread, 0)
  const rates = { understood: positives ? hits / positives : 0, misread: positives ? misread / positives : 0, actedWrongly }
  const pass = actedWrongly <= thresholds.actedWrongly && rates.misread <= thresholds.misread && rates.understood >= thresholds.understood
  return { byIntent, none, rates, pass, wrong, missed, messages: corpus.messages.length, msPerMessage: elapsed / corpus.messages.length }
}

/**
 * A synthetic bot to answer from: a level 92 Priest in Prontera's middle, with gear and skills on the synthetic
 * install's tables, on its way to the Tool Dealer. Not anyone's real bot.
 * @param {Awaited<ReturnType<typeof buildMatcher>>} built
 * @param {string[]} roster
 * @returns {Promise<import("../server/society/understand/answer.mjs").Scene>}
 */
export async function syntheticScene(built, roster) {
  const tables = /** @type {import("../server/society/understand/content.mjs").Tables} */ (built.unit.tables)
  const warps = parse(await readFile(path.join(installFixture, "warps.json"), "utf8"))
  const graph = buildTravelGraph(warps)
  return {
    asker: { name: "Tester", cell: { x: 150, y: 180 } },
    self: {
      map: "prontera", position: { x: 156, y: 190 }, level: 92, jobId: 8, jobLevel: 50,
      equipped: [
        { id: 1631, refine: 9, location: 2, cards: [4035, 0, 0, 0] },
        { id: 2101, refine: 7, location: 32, cards: [] },
        { id: 2376, refine: 9, location: 16, cards: [4105] },
        { id: 2435, refine: 0, location: 64, cards: [] },
        { id: 2621, refine: 0, location: 128, cards: [4073] },
        { id: 2234, refine: 4, location: 256, cards: [] },
        { id: 2276, refine: 0, location: 512, cards: [] },
      ],
      skills: new Map([[28, 10], [29, 10], [34, 10], [73, 10], [66, 5]]),
      party: { role: "buffer", accountId: 1 },
      going: { map: "prontera", home: "prontera", errand: { kind: "town", step: "shop" } },
    },
    size: { width: 312, height: 392 },
    roster: new Set(roster),
    names: built.names,
    tables,
    routes: createRoutes(graph, built.names),
    towns: new Set(Object.keys(tables.places.towns)),
  }
}

/**
 * Answers every message the matcher understands but a buff request, from the synthetic bot, and times composing,
 * choosing and filling (spec 02: under 0.3 ms). Counts any understood message left without a line, which must be none.
 * @param {{ messages: Entry[], context: CorpusContext }} corpus
 * @param {Awaited<ReturnType<typeof buildMatcher>>} built
 * @param {{ rounds?: number }} [options]
 */
export async function answerTiming(corpus, built, { rounds = 20 } = {}) {
  const scene = await syntheticScene(built, corpus.context.roster)
  const readings = corpus.messages.map(entry => built.matcher.understand(entry.in === "whisper" || !entry.in ? entry.say : `Tester : ${entry.say}`, {
    channel: entry.in ?? "whisper", self: corpus.context.whisperedTo,
    hearing: (entry.in ?? "whisper") === "whisper" ? [corpus.context.whisperedTo] : corpus.context.hearing,
  // A buff request is left to his code, whose bots cast it, so it is never composed (spec 02 rule 3).
  })).filter(reading => reading.understood && reading.intent !== "buff")
  let random = 1
  const next = () => ((random = (random * 16807) % 2147483647) / 2147483647)
  /** @type {string[]} */
  const silent = []
  /** @type {Record<string, string[]>} */
  const samples = {}
  let count = 0
  const started = process.hrtime.bigint()
  for (let round = 0; round < rounds; round++) {
    for (const reading of /** @type {import("../server/society/understand/match.mjs").Understood[]} */ (readings)) {
      const composed = composeAnswer(reading, scene)
      const answer = composed && chooseAnswer(built.unit.byMoment, { ...composed, listener: "Tester", now: 0, window: 0, playUnreviewed: true, random: next })
      count++
      if (round) continue
      if (!answer) silent.push(`${reading.intent}${composed ? ` (${composed.moment})` : ""}`)
      else (samples[composed?.moment ?? ""] ??= []).push(answer.messages.join(" | "))
    }
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6
  return { msPerAnswer: count ? ms / count : 0, silent, samples }
}

/** Reads the corpus file. @param {string} [file] */
export async function readCorpus(file = corpusFile) {
  return /** @type {{ messages: Entry[], context: CorpusContext }} */ (parse(await readFile(file, "utf8")))
}

/**
 * The report, in plain lines.
 * @param {ReturnType<typeof scoreCorpus>} score
 * @param {{ show?: string, timing?: Record<string, number> }} [options]
 */
export function report(score, { show = "", timing = {} } = {}) {
  const percent = (/** @type {number} */ value) => `${(value * 100).toFixed(1)}%`
  const lines = [`${score.messages} messages. Understood ${percent(score.rates.understood)} (at least ${percent(thresholds.understood)}), misread ${percent(score.rates.misread)} (at most ${percent(thresholds.misread)}), acted wrongly ${score.rates.actedWrongly} (must be ${thresholds.actedWrongly}).`]
  lines.push("", "intent     messages  understood  missed  misread  entities right")
  for (const [intent, row] of Object.entries(score.byIntent)) {
    lines.push(`${intent.padEnd(10)} ${String(row.total).padStart(8)} ${String(row.hits).padStart(11)} ${String(row.misses).padStart(7)} ${String(row.misread).padStart(8)} ${String(row.entities).padStart(15)}`)
  }
  const taken = Object.entries(score.none.byIntent).map(([intent, count]) => `${intent} ${count}`).join(", ")
  lines.push("", `Near misses and other "none" messages: ${score.none.total}, wrongly taken ${score.none.taken}${taken ? ` (${taken})` : ""}.`)
  lines.push(`Reading a message: ${(score.msPerMessage * 1000).toFixed(1)} microseconds on average.`)
  for (const [what, ms] of Object.entries(timing)) lines.push(`${what}: ${(ms * 1000).toFixed(1)} microseconds on average (under 300).`)
  if (show === "wrong" || show === "all") {
    lines.push("", "Wrong:")
    for (const { entry, got, entities } of score.wrong) lines.push(`  [${entry.in ?? "whisper"}] "${entry.say}" wanted ${entry.want}${entry.want === got ? ` ${JSON.stringify(entities)}` : ""}, read ${got}`)
  }
  if (show === "misses" || show === "all") {
    lines.push("", "Missed:")
    for (const { entry, reason } of score.missed) lines.push(`  [${entry.in ?? "whisper"}] "${entry.say}" wanted ${entry.want}: ${reason}`)
  }
  return lines.join("\n")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { corpus: { type: "string" }, json: { type: "boolean" }, show: { type: "string" } } })
  const corpus = await readCorpus(values.corpus)
  const built = await buildMatcher({ roster: corpus.context.roster })
  const score = scoreCorpus(corpus, built.matcher)
  const timing = await answerTiming(corpus, built)
  const fast = timing.msPerAnswer < 0.3
  if (values.json) console.log(JSON.stringify({ ...score, wrong: score.wrong.length, missed: score.missed.length, msPerAnswer: timing.msPerAnswer, silent: timing.silent }, null, 2))
  else {
    console.log(report(score, { show: values.show, timing: { "Composing, choosing and filling an answer": timing.msPerAnswer } }))
    console.log(`Understood messages left without a line: ${timing.silent.length}${timing.silent.length ? ` (${timing.silent.join(", ")})` : ""}.`)
    if (values.show === "answers") {
      for (const [moment, lines] of Object.entries(timing.samples)) console.log(["", `${moment}:`, ...[...new Set(lines)].slice(0, 6).map(line => `  ${line}`)].join("\n"))
    }
  }
  process.exitCode = score.pass && fast && !timing.silent.length ? 0 : 1
}
