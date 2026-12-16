// The fork's living world (spec 01, "The harness"): short runs of the talk harness (addons/atelier/scripts/talk-harness.mjs)
// over a generated crowd, through the real wrapper decision, director and exchanges. It must show no line out of
// place and no card repeated to a listener within the hour, choose a card in under 50 microseconds, and with the
// short hold cut off at most 15% of exchanges; the rest of its report (pool depth, lines an hour, cards never
// chosen) is for tuning, and phase 1e's lines meet the depth. It never reads .bifrost, which holds every bot's
// password.
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { parse, stringify } from "yaml"
import { contentDir, loadContent } from "../server/society/cards.mjs"
import { formatReport, runHarness } from "../scripts/talk-harness.mjs"
import { crowdOf, outOfPlace, outsideBifrost, rawSheets, spots } from "../scripts/talk-crowd.mjs"

const root = path.resolve(import.meta.dirname, "../../..")

test("a short run: no line out of place, no card repeated within the hour, a typical choice under 50 us", async () => {
  const report = await runHarness({ bots: 400, hours: 2, seed: 1 })
  assert.deepEqual(report.outOfPlace, [])
  assert.deepEqual(report.repeats, [])
  assert.deepEqual(report.overheard, [])
  assert.ok(report.lines > 1000, `${report.lines} lines checked`)
  // A regression ceiling, the same on every machine: spec 01's 50-microsecond budget is a promise about a host's PC,
  // and this test's job is to catch a breakage. The typical choice is the median of the quietest tenth of the run's
  // choices, since a shared machine only ever adds time (`npm run test:server` runs every test file at once). On this
  // project's PC it is about 25 us; on CI's slower runner even the quietest tenth was 54.7 us (run 48840268800), so
  // the budget itself is checked where it means something: the harness script's own report says whether the quiet
  // median is within 50 us, and the lead runs it on the host's PC at every Town talk merge. The mean also counts
  // garbage-collection pauses, and is held to a ceiling of its own.
  assert.ok(report.choosing.quietMedianMicros < 100, `${report.choosing.quietMedianMicros.toFixed(1)} us a typical choice (median ${report.choosing.medianMicros.toFixed(1)} us over the whole run); the ceiling is 100 us`)
  assert.ok(report.choosing.meanMicros < 250, `${report.choosing.meanMicros.toFixed(1)} us a choice on average`)
  assert.deepEqual(report.spots.map(spot => spot.name), spots.map(spot => spot.name))
  for (const spot of report.spots) assert.ok(spot.fitting > 0, `${spot.name} has cards that fit`)
  assert.ok(report.spots.some(spot => spot.heard > 0))
  // With Town talk on, his lines on maps with no player are dropped unsaid (IDEA-001); on the one field the harness
  // gives a player, they go through the always-on fix.
  assert.ok(report.his.noPlayer > 0, "his lines on maps with no player were dropped")
  assert.ok(report.fieldWithPlayer, "a field holds a player")
  assert.ok(report.his.fixDropped > 0 && report.his.fixKept > 0, `his lines on ${report.fieldWithPlayer} went through the fix`)
  assert.ok(report.exchanges.started > 0, "exchanges were tried")
  assert.ok(report.solos.started > 0 && report.longest.messages >= 2, "thoughts of several messages were said whole")
  assert.ok(report.his.swapped > 0 && report.director.solo > 0, "his lines were swapped, and the director added more")
  assert.match(formatReport(report), /Lines out of place: 0/)
})

test("exchanges with the short hold: at most 15% cut off, no hold over 12 seconds, and far fewer cut off than without it", async () => {
  // A no-repeat window of 5 minutes and half of all moments as exchanges, to play many exchanges from the few samples.
  // Only a town's own bots are cast here (castVisitors off): every one of them is held.
  const busy = { bots: 800, hours: 3, seed: 1, fixedGap: 15000, window: 5 * 60000, exchangeShare: 0.5, castVisitors: false }
  const held = await runHarness(busy)
  assert.ok(held.exchanges.started >= 200, `${held.exchanges.started} exchanges played`)
  assert.equal(held.exchanges.started, held.exchanges.finished + held.exchanges.cutOff)
  assert.ok(held.exchanges.cutOffShare <= 0.15, `${(held.exchanges.cutOffShare * 100).toFixed(1)}% cut off with the hold: ${JSON.stringify(held.exchanges.reasons)}`)
  assert.ok(!held.exchanges.reasons.walkedOff && !held.exchanges.reasons.apart, "a held bot never walks off")
  assert.equal(held.holds.set, 2 * held.exchanges.started)
  assert.ok(held.holds.longestMs <= 12000 && held.holds.liftedEarly === held.exchanges.cutOff, "every hold is 12 seconds at most, and lifted when its exchange is cut off")
  assert.deepEqual([held.outOfPlace, held.repeats], [[], []])
  assert.ok(held.staging.faced === 2 * held.exchanges.started && held.staging.emoted > 0)
  const loose = await runHarness({ ...busy, hold: false })
  assert.ok(loose.exchanges.cutOffShare > 2 * held.exchanges.cutOffShare, `${(loose.exchanges.cutOffShare * 100).toFixed(1)}% without it`)
  assert.ok(loose.exchanges.reasons.walkedOff > 0)
  assert.match(formatReport(held), /Exchanges: \d+ started, \d+ finished, \d+ cut off \(\d+\.\d%, at most 15% wanted\)/)
  assert.deepEqual(held.exchanges.outsiders, { visitor: 0, resting: 0, first: 0 }, "with the setting off no visitor and no resting bot is cast")
  // With visitors and resting bots cast (the default): a visitor runs the town routine, so the hold reaches it; a
  // bot resting away from home sits by itself and is not held, so now and then its rest ends mid-exchange and it
  // walks off. That is the one new way an exchange is cut, and it stays rare.
  const wider = await runHarness({ ...busy, castVisitors: true })
  assert.ok(wider.exchanges.outsiders.visitor > 0 && wider.exchanges.outsiders.resting > 0, JSON.stringify(wider.exchanges.outsiders))
  assert.deepEqual(wider.director.castWith, wider.exchanges.outsiders, "the director's own count, which the live state shows, agrees with the harness's")
  assert.ok(wider.exchanges.started > held.exchanges.started, `${wider.exchanges.started} exchanges against ${held.exchanges.started}`)
  assert.ok(wider.exchanges.cutOffShare <= 0.15 && (wider.exchanges.reasons.walkedOff ?? 0) <= 0.1 * wider.exchanges.outsiders.resting + 1, `${JSON.stringify(wider.exchanges.reasons)} of ${wider.exchanges.started}, ${wider.exchanges.outsiders.resting} with a resting bot`)
  assert.deepEqual([wider.outOfPlace, wider.repeats], [[], []])
  // The crowd itself: about half a town's bots are in its routine, as the test world's census found, and a town with only its own bots is still on offer.
  const kinds = (/** @type {typeof held} */ report) => {
    /** @type {Record<string, number>} */
    const sums = {}
    for (const map of Object.values(report.census.maps)) for (const [kind, sum] of Object.entries(map.onMap)) sums[kind] = (sums[kind] ?? 0) + sum / map.samples
    const all = Object.values(sums).reduce((total, sum) => total + sum, 0)
    return Object.fromEntries(Object.entries(sums).map(([kind, sum]) => [kind, sum / all]))
  }
  const mix = kinds(wider)
  assert.ok(mix.routine > 0.4 && mix.routine < 0.6 && mix.party > 0.2 && mix.party < 0.35 && mix.travelling > 0.03 && mix.travelling < 0.11 && mix.resting > 0.005 && mix.resting < 0.04, JSON.stringify(mix))
  const plain = kinds(await runHarness({ ...busy, hours: 1, outsiders: false }))
  assert.ok(plain.party === undefined && plain.travelling === undefined && plain.routine > 0.75, JSON.stringify(plain))
})

test("lines that are asked about: none out of place, few cut off, and finding the asker stays cheap", async () => {
  // Every time a bot that can ask stands near, so the three sample cards are asked about often enough to count.
  const report = await runHarness({ bots: 800, hours: 3, seed: 1, areaSize: 24, askedShare: 1 })
  assert.ok(report.asked.started >= 10, `${report.asked.started} lines asked about`)
  assert.equal(report.asked.started, report.asked.finished + report.asked.cutOff)
  assert.ok(report.asked.cutOffShare <= 0.15, `${(report.asked.cutOffShare * 100).toFixed(1)}% of asked lines cut off`)
  assert.deepEqual([report.outOfPlace, report.repeats], [[], []], "a lead-in is checked where its asker stands; a card chosen twice within the window would show here")
  assert.ok(report.asked.bySpot.some(spot => spot.heard > 0))
  // A regression ceiling, as for choosing: the budget of 200 us is judged from the harness script's own report on
  // the host's PC, where the search took about 7 us and, with all 8 bots looked at, about 19 us.
  assert.ok(report.asked.finding.calls > 1000 && report.asked.finding.quietMedianMicros < 200, `${report.asked.finding.quietMedianMicros.toFixed(1)} us to find the asker`)
  assert.ok(report.asked.findingWorst.quietMedianMicros < 400, `${report.asked.findingWorst.quietMedianMicros.toFixed(1)} us with every bot near looked at`)
  assert.match(formatReport(report), /Lines asked about: \d+ tried, \d+ started/)
  const off = await runHarness({ bots: 800, hours: 1, seed: 1, areaSize: 24, askedShare: 0 })
  assert.deepEqual([off.asked.tried, off.asked.started], [0, 0], "at 0 nothing is asked about")
})

test("choosing a card is timed the same with lead-ins on hundreds of cards: the search for the asker is probed apart from it", async () => {
  // The written content with a lead-in put on every solo line that any bot may say. With 62 cards carrying lead-ins
  // the choosing probe once read a fifth slower (107 us against this test's ceiling of 100 in a full run), because the
  // asker probe ran over every such card right before each timed choice; choosing itself never reads a lead-in.
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-asked-"))
  let added = 0
  for (const name of readdirSync(contentDir).filter(file => file.endsWith(".yaml") && file !== "held.yaml")) {
    const data = parse(readFileSync(path.join(contentDir, name), "utf8"))
    for (const card of data.cards ?? []) {
      const pinned = Object.keys(card.cast?.a ?? {}).some(fact => fact === "speaker.family" || fact === "speaker.job")
      if (card.moment !== "idle" || card.retired || card.asked || pinned) continue
      card.asked = [{ id: "probe", reviewed: false, say: [{ neutral: true, say: "What do you make of that, then?" }], reply: [{ neutral: true, say: "Not much, to be honest." }] }]
      added++
    }
    writeFileSync(path.join(folder, name), stringify(data))
  }
  assert.ok(added >= 300, `${added} cards given a lead-in`)
  const plain = await runHarness({ bots: 400, hours: 2, seed: 1 })
  const asked = await runHarness({ bots: 400, hours: 2, seed: 1, contentDir: folder })
  assert.deepEqual([asked.outOfPlace, asked.repeats], [[], []])
  assert.ok(asked.asked.started >= 20 && asked.asked.started > plain.asked.started, `${asked.asked.started} lines asked about, against ${plain.asked.started} with the content as written`)
  assert.ok(asked.asked.finding.calls > 500 && asked.asked.finding.calls <= 3 * 6 * 360, "the search is probed on a few cards a time, however many carry lead-ins")
  // The same ceiling as the short run above, with the lead-ins present; and close to the run without them. Other
  // work on the machine only adds time, so the comparison is loose: half as slow again would be a real change.
  assert.ok(asked.choosing.quietMedianMicros < 100, `${asked.choosing.quietMedianMicros.toFixed(1)} us a typical choice with lead-ins on ${added} cards; the ceiling is 100 us`)
  assert.ok(asked.choosing.quietMedianMicros < 1.5 * plain.choosing.quietMedianMicros + 5, `${asked.choosing.quietMedianMicros.toFixed(1)} us with the lead-ins against ${plain.choosing.quietMedianMicros.toFixed(1)} us without`)
})

test("a player who heard a card walks up between its lead-in and its answer: the stage ends the moment, and the harness would see the repeat if it didn't", async () => {
  const walking = { bots: 800, hours: 2, seed: 1, areaSize: 24, askedShare: 1, walkIn: true }
  const checked = await runHarness(walking)
  assert.ok(checked.asked.started >= 5, `${checked.asked.started} lines asked about`)
  // The one walk-in player can be at one moment at a time, so a few asked moments play through without them.
  assert.ok(checked.exchanges.reasons.repeat >= 5 && checked.exchanges.reasons.repeat <= checked.asked.started, `${checked.exchanges.reasons.repeat} of ${checked.asked.started} asked moments ended before their answer`)
  assert.deepEqual(checked.repeats, [], "so nobody heard a card twice within the hour")
  // The same run with the stage unable to ask what a listener heard, which is its check taken out: the answer is said
  // to the player who walked in, and the harness counts it. An asked answer is never excused as overheard.
  const blind = await runHarness({ ...walking, blindStage: true })
  // Every repeat is the walk-in player hearing a card that can be asked about, whichever cards carry lead-ins.
  const askable = new Set([...(await loadContent()).cards.values()].filter(card => card.asked).map(card => card.id))
  const askedRepeat = (/** @type {string} */ line) => askable.has(/^Walk-in: (\S+) again/.exec(line)?.[1] ?? "")
  assert.ok(blind.repeats.length >= 5 && blind.repeats.every(askedRepeat), `${blind.repeats.length} repeats seen: ${blind.repeats.filter(line => !askedRepeat(line)).slice(0, 2).join("; ")}`)
  assert.equal(blind.exchanges.reasons.repeat, undefined)
})

test("struck cards are never played", async () => {
  const struck = ["sample.plans", "sample.thought.bag", "upstream.wanderer.good-luck-with-your-refines-everyone"]
  const report = await runHarness({ bots: 400, hours: 2, seed: 4, fixedGap: 15000, window: 5 * 60000, struck })
  assert.deepEqual(report.struckPlayed, [])
  for (const id of struck) assert.ok(report.cards.neverChosen.includes(id) === false && !report.cards.overChosen.includes(id), `${id} is out of the playable cards`)
  assert.ok(report.lines > 1000)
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
  const fountainLine = /** @type {import("../server/society/cards.mjs").Card} */ (cards.get("upstream.wanderer.the-fountain-is-busy-today"))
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
