// The fork's living world (spec 01, "The harness"): a short run of the talk harness (scripts/fork/talk-harness.mjs)
// over a generated crowd. It must show no line out of place and no card repeated to a listener within the hour, and
// choose a card in under 50 microseconds; the rest of its report (pool depth, lines an hour, cards never chosen) is
// for tuning, and phase 1e's lines meet the depth. It never reads .bifrost, which holds every bot's password.
import assert from "node:assert/strict"
import path from "node:path"
import test from "node:test"
import { contentDir, loadContent } from "../fork/society/cards.mjs"
import { formatReport, runHarness } from "../../scripts/fork/talk-harness.mjs"
import { crowdOf, outOfPlace, outsideBifrost, rawSheets, spots } from "../../scripts/fork/talk-crowd.mjs"

const root = path.resolve(import.meta.dirname, "../..")

test("a short run: no line out of place, no card repeated within the hour, choosing under 50 us", async () => {
  const report = await runHarness({ bots: 400, hours: 2, seed: 1 })
  assert.deepEqual(report.outOfPlace, [])
  assert.deepEqual(report.repeats, [])
  assert.deepEqual(report.overheard, [])
  assert.ok(report.lines > 1000, `${report.lines} lines checked`)
  assert.ok(report.choosing.meanMicros < 50, `${report.choosing.meanMicros.toFixed(1)} us a choice`)
  assert.deepEqual(report.spots.map(spot => spot.name), spots.map(spot => spot.name))
  for (const spot of report.spots) assert.ok(spot.fitting > 0, `${spot.name} has cards that fit`)
  assert.ok(report.spots.some(spot => spot.heard > 0))
  assert.ok(report.his.fixDropped > 0 && report.his.fixKept > 0, "his lines in fields went through the fix")
  assert.ok(report.exchanges.started > 0, "exchanges were tried")
  assert.match(formatReport(report), /Lines out of place: 0/)
})

test("at this host's area_size of 24, hearing 19 cells, the same holds", async () => {
  const report = await runHarness({ bots: 300, hours: 1, seed: 2, areaSize: 24 })
  assert.equal(report.options.hearing, 19)
  assert.deepEqual(report.outOfPlace, [])
  assert.deepEqual(report.repeats, [])
})

test("the harness sees repeats and lines out of place when there are some", async () => {
  const report = await runHarness({ bots: 300, hours: 2, seed: 3, window: 10 * 60000, checkWindow: 60 * 60000 })
  assert.ok(report.repeats.length > 0, "choosing to a ten-minute window repeats within the hour")
  const sheets = rawSheets(contentDir)
  const { cards } = await loadContent()
  const fountainLine = /** @type {import("../fork/society/cards.mjs").Card} */ (cards.get("upstream.wanderer.the-fountain-is-busy-today"))
  assert.equal(outOfPlace(sheets, fountainLine, "The fountain is busy today.", "prontera", { x: 60, y: 330 }), undefined)
  assert.match(String(outOfPlace(sheets, fountainLine, "The fountain is busy today.", "louyang", { x: 217, y: 100 })), /needs place\.features all fountain/)
  const careless = { ...fountainLine, place: [] }
  assert.match(String(outOfPlace(sheets, careless, "The fountain is busy today.", "louyang", { x: 217, y: 100 })), /names a fountain louyang lacks/, "the words are checked apart from the needs")
})

test("the crowd is the same for the same seed, and carries no passwords", () => {
  const first = crowdOf(60, 5)
  const second = crowdOf(60, 5)
  assert.deepEqual(first.map(member => [member.username, member.map, member.at]), second.map(member => [member.username, member.map, member.at]))
  assert.ok(first.every(member => !("password" in member)))
  assert.ok(new Set(first.map(member => member.role)).size >= 3)
})

test("the harness never reads .bifrost: its paths are checked, and one pointing in is refused", async () => {
  assert.throws(() => outsideBifrost(path.join(root, ".bifrost", "bots.json")), /never reads \.bifrost/)
  assert.equal(outsideBifrost(contentDir), contentDir)
  await assert.rejects(runHarness({ bots: 20, hours: 0.01, contentDir: path.join(root, ".bifrost", "society") }), /never reads \.bifrost/)
})
