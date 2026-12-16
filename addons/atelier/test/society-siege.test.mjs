// The fork's living world (spec 01, "The siege day is a slot"): the War of Emperium's weekly schedule
// (addons/atelier/server/society/siege.mjs), its slots and facts, the setting that replaces rAthena's schedule, and the
// content checks that refuse a siege day or hour written outright.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { stringify } from "yaml"
import { checkContent, contentDir } from "../server/society/cards.mjs"
import { placeFacts } from "../server/society/facts.mjs"
import { fillLine, slotLongest } from "../server/society/lines.mjs"
import { checkSettings } from "../server/society/settings.mjs"
import { knownZone, parseSchedule, rathenaSchedule, siegeAt } from "../server/society/siege.mjs"

const rathena = /** @type {{ windows: import("../server/society/siege.mjs").Window[] }} */ (parseSchedule(rathenaSchedule)).windows
/** A UTC time in the week of 2026-12-13 (a Sunday). @param {number} day 0 Sunday to 6 Saturday @param {number} hour */
const at = (day, hour, minute = 0) => Date.UTC(2026, 11, 13 + day, hour, minute)

test("rAthena's schedule, both editions as the pinned build loads them, with windows that touch joined", () => {
  // agit_controller.txt (Tue, Thu 21-23, Sat 16-18) and guild2/agit_start_se.txt (Tue, Thu 18-21, Sat 21-23).
  assert.deepEqual(rathena, [{ day: 2, start: 18, end: 23 }, { day: 4, start: 18, end: 23 }, { day: 6, start: 16, end: 18 }, { day: 6, start: 21, end: 23 }])
  assert.deepEqual(parseSchedule("none"), { windows: [] })
  assert.deepEqual(parseSchedule("friday 20-22, friday 21-23"), { windows: [{ day: 5, start: 20, end: 23 }] }, "overlapping windows are one siege")
  for (const bad of ["tuesday", "funday 1-2", "tuesday 23-21", "tuesday 21-25", "", 7]) assert.ok("problem" in parseSchedule(bad), String(bad))
})

/** The facts at a moment, as a list to compare: on, today, yesterday, endedToday. @param {number} when */
const factsAt = (when, windows = rathena) => Object.values(siegeAt(windows, "UTC", when).facts)
const fillAt = (/** @type {number} */ when, windows = rathena) => siegeAt(windows, "UTC", when).fill

test("the facts and slots through a siege day, hour by hour, and never a slot naming today", () => {
  // Monday noon: nothing today; the next is Tuesday at six, the last was Saturday.
  assert.deepEqual(factsAt(at(1, 12)), [false, false, false, false])
  assert.deepEqual(fillAt(at(1, 12)), { day: "Tuesday", last: "Saturday", hour: "six" })
  // Tuesday before it starts: today, so {siege.day} is not filled (it would name today); the hour is.
  for (const [hour, minute] of [[0, 0], [12, 0], [17, 59]]) {
    assert.deepEqual(factsAt(at(2, hour, minute)), [false, true, false, false], `Tuesday ${hour}:${minute}`)
    assert.deepEqual(fillAt(at(2, hour, minute)), { last: "Saturday", hour: "six" })
  }
  // 18:00 to 23:00 is one siege, the two editions back to back: on at six, at 20:59 and at nine.
  for (const [hour, minute] of [[18, 0], [20, 59], [21, 0], [22, 59]]) {
    assert.deepEqual(factsAt(at(2, hour, minute)), [true, false, false, false], `Tuesday ${hour}:${minute}`)
    assert.deepEqual(fillAt(at(2, hour, minute)), { day: "Thursday", last: "Saturday", hour: "six" })
  }
  // 23:00: over, and it ended today, so {siege.last} is not filled (it would name today).
  assert.deepEqual(factsAt(at(2, 23)), [false, false, false, true])
  assert.deepEqual(fillAt(at(2, 23)), { day: "Thursday", hour: "six" })
  // Wednesday at midnight: it was yesterday, and the last one is Tuesday again.
  assert.deepEqual(factsAt(at(3, 0)), [false, false, true, false])
  assert.deepEqual(fillAt(at(3, 0)), { day: "Thursday", last: "Tuesday", hour: "six" })
})

test("two sieges on a Saturday, the week's wrap, a one-siege week, and hours 0 and 12", () => {
  assert.deepEqual(factsAt(at(6, 12)), [false, true, false, false])
  assert.deepEqual(fillAt(at(6, 12)), { last: "Thursday", hour: "four" })
  // During the first, the second is still to come today.
  assert.deepEqual(factsAt(at(6, 17)), [true, true, false, false])
  assert.deepEqual(fillAt(at(6, 17)), { last: "Thursday", hour: "nine" })
  // Between them: one ended today and one is still to come.
  assert.deepEqual(factsAt(at(6, 18)), [false, true, false, true])
  assert.deepEqual(fillAt(at(6, 18)), { hour: "nine" })
  // After the second, the week wraps round to Tuesday.
  assert.deepEqual(factsAt(at(6, 23)), [false, false, false, true])
  assert.deepEqual(fillAt(at(6, 23)), { day: "Tuesday", hour: "six" })
  assert.deepEqual(factsAt(at(7, 1)), [false, false, true, false], "Sunday: yesterday's")
  assert.deepEqual(fillAt(at(7, 1)), { day: "Tuesday", last: "Saturday", hour: "six" })
  // One siege a week, at midnight and at noon: both are "twelve".
  const midnight = /** @type {any} */ (parseSchedule("wednesday 0-2")).windows
  assert.deepEqual(fillAt(at(1, 12), midnight), { day: "Wednesday", last: "Wednesday", hour: "twelve" })
  assert.deepEqual(factsAt(at(3, 0), midnight), [true, false, false, false])
  const noon = /** @type {any} */ (parseSchedule("sunday 12-13")).windows
  assert.deepEqual(fillAt(at(3, 9), noon), { day: "Sunday", last: "Sunday", hour: "twelve" })
})

test("one siege a week, on its own weekday: neither {siege.day} nor {siege.last} names today before, during or after it", () => {
  // The 1e merge review's D5: the most recent siege that ended was a week ago on this same weekday, so "the last one
  // was Saturday" was said on a Saturday until that day's siege ended.
  const weekly = /** @type {any} */ (parseSchedule("saturday 16-18")).windows
  for (const hour of [0, 10, 15]) assert.deepEqual(fillAt(at(6, hour), weekly), { hour: "four" }, `Saturday ${hour}:00, before it`)
  assert.deepEqual(fillAt(at(6, 17), weekly), { hour: "four" }, "during it")
  assert.deepEqual(fillAt(at(6, 19), weekly), { hour: "four" }, "after it")
  assert.deepEqual(fillAt(at(7, 1), weekly), { day: "Saturday", last: "Saturday", hour: "four" }, "Sunday names it both ways")
  assert.deepEqual(fillAt(at(5, 12), weekly), { day: "Saturday", last: "Saturday", hour: "four" }, "and Friday too")
})

test("the game server's time zone decides the day and the hour", () => {
  // Tuesday 14:00 UTC is Tuesday 22:00 in Manila: a siege on Manila's clock, none yet on UTC's (it starts at 18:00).
  assert.equal(siegeAt(rathena, "Asia/Manila", at(2, 14)).facts["siege.on"], true)
  assert.equal(siegeAt(rathena, "UTC", at(2, 14)).facts["siege.on"], false)
  assert.ok(knownZone("UTC") && knownZone("Asia/Manila") && !knownZone("Mars/Olympus") && !knownZone(""))
})

test("a practice siege sets siege.on alone; a host with no weekly siege fills no slot", () => {
  const practice = siegeAt(rathena, "UTC", at(1, 12), at(1, 13))
  assert.equal(practice.facts["siege.on"], true)
  assert.deepEqual(practice.fill, siegeAt(rathena, "UTC", at(1, 12)).fill, "the next day and hour don't move")
  assert.deepEqual(siegeAt([], "UTC", at(1, 12)), { facts: { "siege.on": false, "siege.today": false, "siege.yesterday": false, "siege.endedToday": false }, fill: {} })
})

test("the setting: rAthena's schedule and UTC by default, another schedule or zone when the host gives one", () => {
  assert.equal(checkSettings(undefined).settings.siegeSchedule, rathenaSchedule)
  assert.equal(checkSettings(undefined).settings.siegeTimeZone, "UTC")
  assert.deepEqual(checkSettings({ siegeSchedule: "sunday 20-22", siegeTimeZone: "Europe/Berlin" }), { settings: { ...checkSettings(undefined).settings, siegeSchedule: "sunday 20-22", siegeTimeZone: "Europe/Berlin" }, problems: [] })
  assert.equal(checkSettings({ siegeSchedule: "none" }).settings.siegeSchedule, "none")
  const bad = checkSettings({ siegeSchedule: "whenever", siegeTimeZone: "Mars/Olympus" })
  assert.equal(bad.settings.siegeSchedule, rathenaSchedule)
  assert.equal(bad.settings.siegeTimeZone, "UTC")
  assert.equal(bad.problems.length, 2)
})

test("the slots fill from the siege, are skipped without one, and count Wednesday and eleven as their longest", () => {
  assert.equal(slotLongest["siege.day"], "Wednesday".length)
  assert.equal(slotLongest["siege.last"], "Wednesday".length)
  assert.equal(slotLongest["siege.hour"], "eleven".length)
  const towns = { name: "towns.yaml", text: readFileSync(path.join(contentDir, "towns.yaml"), "utf8") }
  const card = {
    id: "test.siege", tier: "ambient", moment: "idle", reviewed: false, cast: { a: {} },
    needs: { "siege.today": true },
    beats: [{ who: "a", say: ["Are you coming tonight? It starts at {siege.hour}, and we lost the gate on {siege.last}, so I want to be early."] }],
  }
  const content = checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards: [card] }) }])
  assert.deepEqual(content.errors, [])
  const checked = /** @type {import("../server/society/cards.mjs").Card} */ (content.cards.get("test.siege"))
  assert.deepEqual(checked.place, [{ fact: "siege.today", op: "is", value: true }])
  assert.ok(checked.slotted)
  const message = checked.beats[0].say[0][0]
  assert.equal(fillLine(message, { siege: siegeAt(rathena, "UTC", at(2, 12)).fill }), "Are you coming tonight? It starts at six, and we lost the gate on Saturday, so I want to be early.")
  assert.equal(fillLine(message, { siege: {} }), undefined)
  // The world facts come with the place's, in town and out.
  const world = siegeAt(rathena, "UTC", at(2, 12)).facts
  assert.equal(placeFacts(content.places, "prontera", { x: 156, y: 191 }, 0, world)["siege.today"], true)
  assert.equal(placeFacts(content.places, "prt_fild08", { x: 100, y: 100 }, 0, world)["siege.today"], true)
  assert.equal(placeFacts(content.places, "prontera", { x: 156, y: 191 })["siege.today"], undefined, "unknown when nobody worked it out")
})

test("a siege day or hour written outright fails, as the fe-dialogue skill's checker fails it", () => {
  const towns = { name: "towns.yaml", text: readFileSync(path.join(contentDir, "towns.yaml"), "utf8") }
  const errorsOf = (/** @type {unknown[]} */ ...say) => checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards: [{ id: "test.day", tier: "ambient", moment: "idle", reviewed: false, cast: { a: {} }, beats: [{ who: "a", say }] }] }) }]).errors.map(problem => problem.message)
  assert.ok(errorsOf("See you at the castle on Saturday?").some(message => /names a siege day \("Saturday"\)/.test(message)))
  assert.ok(errorsOf("The siege starts at nine, right?").some(message => /names a clock time \("at nine"\) beside a siege/.test(message)))
  assert.ok(errorsOf(["We're attacking the castle tonight.", "Be there by nine or we go without you."]).some(message => /clock time/.test(message)), "the messages of a thought are read together")
  assert.ok(errorsOf("Wait, is it {siege.day} or Thursday this week?").some(message => /siege day/.test(message)), "a slot's own name counts as a siege word, as in the skill's checker")
  assert.deepEqual(errorsOf("I always sleep in on Sunday, it's the best day of the week."), [], "a weekday away from a siege is fine")
  assert.deepEqual(errorsOf("See you at the castle on {siege.day}, and don't be late this time."), [])
  assert.deepEqual(errorsOf("Meet me at the south gate at nine, and we'll walk out to the fields together."), [], "a town's gate is no siege")
  assert.ok(errorsOf("See you {siege.week}?").some(message => /unknown slot \{siege\.week\}/.test(message)))
})

test("the layer moves its siege facts and slots when the hour turns", async () => {
  const { start } = await import("../server/society/index.mjs")
  const { handClock, tempRoot, writeSettings } = await import("./society-fakes.mjs")
  // Tuesday 17:59 UTC: the siege is today and starts at six; a minute later it is on.
  const clock = handClock(at(2, 17, 59))
  const root = tempRoot()
  writeSettings(root, { townTalk: true })
  const layer = await start({ bots: [], humanMaps: new Set(), names: new Set(), root, timers: false, wall: clock.now })
  assert.deepEqual([layer.live().siege["siege.on"], layer.live().siege["siege.today"], layer.live().siege.day], [false, true, undefined])
  clock.pass(60000)
  await layer.run("settings")
  assert.deepEqual([layer.live().siege["siege.on"], layer.live().siege.day], [true, "Thursday"], "the settings job looks again, and the hour has turned")
  await layer.stop()
})

test("a fault inside the siege clock is caught: the siege facts are unknown, its slots empty, and the layer goes on", async t => {
  const { start } = await import("../server/society/index.mjs")
  const { handClock, tempRoot, writeSettings } = await import("./society-fakes.mjs")
  const clock = handClock(at(2, 12))
  const root = tempRoot()
  writeSettings(root, { townTalk: true })
  // siege.mjs reads the weekday and hour through a formatter it keeps for each zone; here that read throws.
  t.mock.method(Intl.DateTimeFormat.prototype, "formatToParts", () => {
    throw new Error("no clock")
  })
  const layer = await start({ bots: [], humanMaps: new Set(), names: new Set(), root, timers: false, wall: clock.now })
  const { siege } = layer.live()
  assert.deepEqual([siege["siege.on"], siege["siege.today"], siege.day, siege.last, siege.hour], [undefined, undefined, undefined, undefined, undefined])
  assert.equal(layer.live().errors.total, 0, "it is no error of the layer's: a card needing a siege fact simply doesn't fit")
  await layer.stop()
})
