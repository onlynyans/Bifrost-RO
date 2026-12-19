// @ts-check
// The fork's living world (spec 01, "Start-up, settings and content" and "Heard memory and play time"): the lock
// that keeps the layer's files to one writer (store.mjs), play time and its 10-second cap (clock.mjs), settings that
// are missing, broken or out of range (settings.mjs), the install's names (install.mjs) and the layer's own running
// time (meter.mjs).
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { createClock, longestStep } from "../server/society/clock.mjs"
import { loadNames, nearbyMonsters } from "../server/society/install.mjs"
import { createMeter } from "../server/society/meter.mjs"
import { areaSizeFrom, checkSettings, createSettings, defaultAreaSize, hearingOf, settingsDefaults } from "../server/society/settings.mjs"
import { createStore, lockStale } from "../server/society/store.mjs"
import { tempRoot, writeLocale } from "./society-fakes.mjs"

test("the lock: one process holds it, a second is refused, and a lock left by a dead or silent process is taken over", async () => {
  const root = tempRoot()
  let now = 1000000
  const alive = new Set([11, 22])
  const options = (/** @type {number} */ pid) => ({ pid, alive: (/** @type {number} */ other) => alive.has(other), now: () => now })
  const first = createStore(root, options(11))
  const second = createStore(root, options(22))
  assert.equal(await first.takeLock(), true)
  assert.equal(await second.takeLock(), false, "a running process holds a fresh lock")
  assert.equal(second.held(), false)
  assert.equal(await second.writeJson("clock.json", { a: 1 }), false, "without the lock nothing is written")
  assert.equal(await second.append("talk/prontera/2026-12-10.jsonl", "x\n"), false)
  assert.ok(!existsSync(first.path("clock.json")) && !existsSync(first.path("talk")))
  assert.equal(await first.takeLock(), true, "taking it again is harmless")
  // The holder ended without letting go (the host kills the bot process on Windows).
  alive.delete(11)
  assert.equal(await second.takeLock(), true, "a dead process's lock is taken over")
  assert.equal(JSON.parse(readFileSync(first.path("lock.json"), "utf8")).pid, 22)
  assert.equal(await first.renew(), false, "the first finds the other's id at its next renewal and lets go")
  assert.equal(first.held(), false)
  assert.equal(await first.writeJson("clock.json", { a: 1 }), false)
  // A holder that is running but stopped renewing (its process id reused by something else).
  const third = createStore(root, options(33))
  assert.equal(await third.takeLock(), false)
  now += lockStale + 1
  assert.equal(await third.takeLock(), true, "a lock not renewed for two minutes is stale")
  await third.release()
  assert.ok(!existsSync(first.path("lock.json")))
})

test("the store: whole files are replaced, half-written ones are cleared at start, and a damaged file reads as missing", async () => {
  const root = tempRoot()
  const store = createStore(root)
  assert.equal(await store.readJson("heard.json", "none"), "none")
  assert.equal(await store.readText(store.path("settings.json")), undefined)
  await store.takeLock()
  writeFileSync(store.path("live.json.1234.tmp"), "{\"half\":")
  await store.release()
  await store.takeLock()
  assert.deepEqual(readdirSync(store.folder), ["lock.json"], "a temporary file a killed process left is removed")
  assert.equal(await store.writeJson("heard.json", { version: 1 }), true)
  assert.deepEqual(await store.readJson("heard.json"), { version: 1 })
  writeFileSync(store.path("heard.json"), "{\"version\":")
  assert.equal(await store.readJson("heard.json", "none"), "none", "a cut-off file must not stop the layer")
  await store.append("talk/prontera/2026-12-10.jsonl", "one\ntwo\nthr")
  assert.deepEqual(await store.lines("talk/prontera/2026-12-10.jsonl"), { count: 2, cutOff: true })
  assert.deepEqual(await store.lines("talk/prontera/none.jsonl"), { count: 0, cutOff: false })
  assert.deepEqual((await store.talkFiles()).map(file => [file.map, file.day, file.bytes]), [["prontera", "2026-12-10", 11]])
  assert.ok(store.folder.endsWith(path.join(".bifrost", "world", "society")), "everything lives in the layer's own folder")
  await store.release()
  // A temporary file left by a failed rename is swept once it is over a minute old.
  let now = Date.now()
  const later = createStore(root, { now: () => now })
  await later.takeLock()
  writeFileSync(later.path("live.json.5678.tmp"), "{}")
  await later.sweep()
  assert.ok(existsSync(later.path("live.json.5678.tmp")), "a fresh one may be a write under way")
  now += 61000
  await later.sweep()
  assert.ok(!existsSync(later.path("live.json.5678.tmp")))
  assert.equal(await later.age("heard.json") > 60000, true)
  assert.equal(await later.age("nothing.json"), Infinity)
  await later.release()
})

test("play time: each step adds the wall time passed, at most 10 seconds, and never goes back", () => {
  const clock = createClock(undefined, 5000)
  assert.equal(clock.now(), 0)
  assert.equal(clock.step(7000), 2000)
  assert.equal(clock.step(7000 + 8 * 3600000), 2000 + longestStep, "a PC asleep for eight hours counts as one step")
  assert.equal(longestStep, 10000)
  const before = clock.now()
  assert.equal(clock.step(1000), before, "a wall clock set back adds nothing")
  assert.equal(clock.step(4000), before + 3000, "and counts on from there")
  const saved = JSON.parse(JSON.stringify(clock))
  assert.deepEqual(saved, { version: 1, playTime: before + 3000 })
  assert.equal(createClock(saved, 99).now(), before + 3000, "a restart carries it on")
  for (const bad of [null, "x", { version: 2, playTime: 5 }, { version: 1, playTime: -1 }, { version: 1, playTime: "9" }, { version: 1 }]) assert.equal(createClock(bad, 0).now(), 0)
})

test("settings: the spec's defaults, with Town talk off, when the file is missing", () => {
  assert.deepEqual(settingsDefaults, { townTalk: false, fixedGapSeconds: 0, shortestGapSeconds: 15, noRepeatMinutes: 60, exchangeShare: 0.25, askedShare: 0.5, castVisitors: true, playUnreviewed: false, logDays: 7, logMegabytes: 200, siegeSchedule: "tuesday 18-21, tuesday 21-23, thursday 18-21, thursday 21-23, saturday 16-18, saturday 21-23", siegeTimeZone: "UTC", struck: [], understood: { on: false, crowd: true, requestsPer10Minutes: 6, perMinute: 10, perHour: 120, spReserve: 0.25, hint: true, playUnreviewed: false, links: true, greetings: true }, noticed: { on: false, sitting: true } })
  const settings = createSettings()
  assert.deepEqual(settings.get(), settingsDefaults)
  assert.equal(settings.read(undefined), true)
  assert.deepEqual([settings.get(), settings.problems()], [settingsDefaults, []])
  assert.equal(settings.read(undefined), false, "nothing changed")
})

test("settings: a broken file keeps the settings read before it, and a bad value falls back to its default", () => {
  const settings = createSettings()
  settings.read(JSON.stringify({ version: 1, townTalk: true, noRepeatMinutes: 30, fixedGapSeconds: 45 }))
  assert.deepEqual(settings.get(), { ...settingsDefaults, townTalk: true, noRepeatMinutes: 30, fixedGapSeconds: 45 })
  assert.equal(settings.read("{\"townTalk\": fal"), true)
  assert.equal(settings.get().townTalk, true, "a file cut off mid-save doesn't flip the switch")
  assert.match(settings.problems()[0], /not complete JSON/)
  settings.read(JSON.stringify({ townTalk: "yes", noRepeatMinutes: 0, fixedGapSeconds: 5, exchangeShare: 2, logDays: 1.5, logMegabytes: -1, playUnreviewed: 1, townTalkk: true }))
  assert.deepEqual(settings.get(), settingsDefaults, "each bad value gives that setting's default")
  assert.equal(settings.problems().length, 8)
  assert.ok(settings.problems().includes("unknown setting townTalkk"))
  for (const raw of [null, [], "on", 3]) assert.deepEqual(checkSettings(raw), { settings: settingsDefaults, problems: ["the settings file holds a map of settings"] })
  assert.deepEqual(checkSettings({ fixedGapSeconds: 0, exchangeShare: 0, logDays: 365 }).problems, [])
})

test("settings: the shortest gap when matching the writing, 15 to 3600 whole seconds, 15 by default (IDEA-002)", () => {
  assert.deepEqual(checkSettings({ shortestGapSeconds: 30 }), { settings: { ...settingsDefaults, shortestGapSeconds: 30, struck: [] }, problems: [] })
  assert.equal(checkSettings({ shortestGapSeconds: 3600 }).settings.shortestGapSeconds, 3600)
  for (const bad of [7, 14, 30.5, 3601, 0, "30", null]) {
    const checked = checkSettings({ shortestGapSeconds: bad })
    assert.equal(checked.settings.shortestGapSeconds, 15, String(bad))
    assert.deepEqual(checked.problems, ["shortestGapSeconds is a whole number from 15 to 3600; using 15"], String(bad))
  }
})

test("hearing comes from the game server's area_size, which the host sets in its custom battle_conf", () => {
  assert.equal(areaSizeFrom(undefined), defaultAreaSize)
  assert.equal(areaSizeFrom("{ not json"), defaultAreaSize)
  assert.equal(areaSizeFrom(JSON.stringify({ customBattleConf: "" })), 14)
  assert.equal(areaSizeFrom(JSON.stringify({ customBattleConf: "// view\narea_size: 20\nitem_rate: 100\n  Area_Size : 24 // wider\n" })), 24, "the last line wins, as rAthena reads them")
  assert.equal(areaSizeFrom(JSON.stringify({ customBattleConf: "//area_size: 30" })), 14, "a commented line is not a setting")
  assert.deepEqual([hearingOf(14), hearingOf(24)], [9, 19], "chat reaches area_size - 5 cells (rAthena clif_send, AREA_CHAT_WOC)")
})

test("the install's names: maps, items, monsters, and the monsters near a town", async () => {
  const root = tempRoot()
  const none = await loadNames(root, { towns: ["prontera"] })
  assert.deepEqual([none.map?.("prontera"), none.item?.(909), none.monster?.(1002), none.nearbyMonsters?.("prontera")], [undefined, undefined, undefined, undefined], "an install without text tables names nothing")
  writeLocale(root)
  const names = await loadNames(root, { towns: ["prontera", "louyang", "alberta"] })
  assert.equal(names.map?.("prontera"), "Prontera, the Capital of Somewhere")
  assert.deepEqual([names.item?.(909), names.item?.(501)], ["Jellopy", undefined])
  assert.deepEqual([names.monster?.(1002), names.monster?.(9999)], ["Poring", undefined], "the leveling table's name comes first")
  assert.equal(names.monster?.(1157), "Pharaoh", "a boss no leveling spot lists is named from the entities table")
  assert.equal(names.monster?.(4001), undefined, "a player's view id is no monster")
  assert.deepEqual(names.nearbyMonsters?.("prontera"), [1002, 1063], "a field one walk from Prontera, where his routes start")
  assert.deepEqual(names.nearbyMonsters?.("louyang"), [1517], "a dungeon one step past the last town on its route; three steps past is not near")
  assert.equal(names.nearbyMonsters?.("alberta"), undefined)
  assert.deepEqual([...nearbyMonsters("not a list", ["prontera"])], [])
})

test("the meter adds up the layer's own time, by part and over the last minute, and times JSON it doesn't write itself", () => {
  let now = 0
  const meter = createMeter(() => now)
  meter.time("wrapper", () => (now += 2))
  assert.throws(() => meter.time("tick", () => {
    now += 3
    throw new Error("x")
  }))
  now = 30000
  let report = meter.report()
  assert.deepEqual(report.parts, { wrapper: { ms: 2, calls: 1 }, tick: { ms: 3, calls: 1 } })
  assert.deepEqual([report.totalMs, report.lastMinuteMs, report.upMs], [5, 5, 30000])
  assert.equal(report.share, 5 / 30000)
  now = 100000
  meter.add("files", 1)
  report = meter.report()
  assert.deepEqual([report.totalMs, report.lastMinuteMs], [6, 1], "what ran more than a minute ago has left the last minute")
  const value = meter.timedJson("live", { a: 1, list: [1, 2] })
  const text = JSON.stringify(value)
  assert.equal(text, "{\"a\":1,\"list\":[1,2]}", "the two stopwatch keys never reach the file")
  assert.equal(meter.report().parts.live.calls, 1)
})
