// @ts-check
// The fork's living world (spec 01, "The talk log"): addons/atelier/server/society/log.mjs. The live feed keeps the last 200
// lines of each map; the lasting record keeps what players heard, within its caps (5,000 records for each map and
// day, a size in all with the oldest days removed first, a number of days, never today's file); a reader skips a
// last line cut off by a kill; and no player's words are kept in either.
import assert from "node:assert/strict"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import test from "node:test"
import { createTalkLog, dayOf, logDefaults, parseRecords, recordVersion } from "../server/society/log.mjs"
import { createStore } from "../server/society/store.mjs"
import { tempRoot } from "./society-fakes.mjs"

const noon = Date.UTC(2026, 11, 10, 12)
/** @param {Partial<import("../server/society/log.mjs").Line>} [line] @returns {import("../server/society/log.mjs").Line} */
const lineOf = line => ({ at: noon, play: 5000, map: "prontera", username: "bot_ann", name: "Ann", kind: "card", moment: "idle", card: "sample.plans", beat: 0, text: "Heading out today?", heard: 1, ...line })
async function lockedStore() {
  const store = createStore(tempRoot())
  await store.takeLock()
  return store
}

test("the caps are the spec's", () => {
  assert.deepEqual(logDefaults, { perMap: 200, perMapDay: 5000, megabytes: 200, days: 7 })
  assert.equal(dayOf(Date.UTC(2026, 11, 10, 23, 59, 59)), "2026-12-10", "days are UTC days")
})

test("the live feed keeps the last 200 lines for each map, from every bot", () => {
  const log = createTalkLog()
  for (let count = 1; count <= 205; count++) log.note(lineOf({ text: `line ${count}`, heard: 0 }))
  log.note(lineOf({ map: "louyang", heard: 0, dropped: "place" }))
  const feed = log.feed()
  assert.equal(feed.prontera.length, 200)
  assert.equal(feed.prontera[0].text, "line 6", "oldest first, the oldest dropped")
  assert.equal(feed.louyang[0].dropped, "place", "a dropped line is shown too, with why")
  assert.equal(log.takeChanged(), true)
  assert.equal(log.takeChanged(), false)
})

test("no player's words are kept: greetings, replies and other lines are noted by kind, without their text", async () => {
  const store = await lockedStore()
  const log = createTalkLog()
  for (const kind of ["greeting", "reply", "other"]) log.note(lineOf({ kind, card: undefined, text: "Hi, Ann! You said: my password is hunter2" }))
  for (const kind of ["idle", "errand", "card"]) log.note(lineOf({ kind, text: "Kafra run, brb." }))
  assert.deepEqual(log.feed().prontera.map(line => [line.kind, line.text]), [["greeting", undefined], ["reply", undefined], ["other", undefined], ["idle", "Kafra run, brb."], ["errand", "Kafra run, brb."], ["card", "Kafra run, brb."]])
  await log.flush(store)
  const text = readFileSync(store.path(`talk/prontera/${dayOf(noon)}.jsonl`), "utf8")
  assert.ok(!text.includes("hunter2") && !text.includes("Hi, Ann"))
  assert.deepEqual(parseRecords(text).map(record => [record.kind, record.text]), [["greeting", undefined], ["reply", undefined], ["other", undefined], ["idle", "Kafra run, brb."], ["errand", "Kafra run, brb."], ["card", "Kafra run, brb."]])
  await store.release()
})

test("the record keeps only what a player heard, and \"nothing fit\" near a player, each with a version and why", async () => {
  const store = await lockedStore()
  const log = createTalkLog()
  log.note(lineOf({ heard: 0 }))
  log.note(lineOf({ heard: 2, district: "Central Plaza", why: { tier: "ambient", matched: ["place.inTown yes"], candidates: 4 } }))
  log.note(lineOf({ heard: 1, kind: "idle", dropped: "nothingFit", text: "his line", why: { candidates: 0 } }))
  log.note(lineOf({ heard: 0, kind: "idle", dropped: "nothingFit" }))
  log.note(lineOf({ heard: 3, kind: "idle", dropped: "place" }))
  log.note(lineOf({ heard: 3, kind: "idle", dropped: "notDue" }))
  await log.flush(store)
  const records = parseRecords(readFileSync(store.path(`talk/prontera/${dayOf(noon)}.jsonl`), "utf8"))
  assert.deepEqual(records, [
    { v: recordVersion, play: 5000, at: noon, map: "prontera", district: "Central Plaza", username: "bot_ann", name: "Ann", kind: "card", moment: "idle", card: "sample.plans", beat: 0, text: "Heading out today?", heard: 2, why: { tier: "ambient", matched: ["place.inTown yes"], candidates: 4 } },
    { v: recordVersion, play: 5000, at: noon, map: "prontera", username: "bot_ann", name: "Ann", kind: "idle", moment: "idle", card: "sample.plans", beat: 0, heard: 1, nothingFit: true, why: { candidates: 0 } },
  ])
  assert.deepEqual(log.tally(), { lines: 6, recorded: 2, capped: 0 })
  await store.release()
})

test("the record's cap for each map and day: what is over it is left out, and a restart counts what the file holds", async () => {
  const store = await lockedStore()
  const log = createTalkLog({ perMapDay: 5 })
  for (let count = 1; count <= 4; count++) log.note(lineOf({ text: `line ${count}` }))
  await log.flush(store)
  for (let count = 5; count <= 9; count++) log.note(lineOf({ text: `line ${count}` }))
  log.note(lineOf({ map: "louyang", text: "elsewhere" }))
  log.note(lineOf({ at: noon + 86400000, text: "tomorrow" }))
  await log.flush(store)
  const file = store.path(`talk/prontera/${dayOf(noon)}.jsonl`)
  assert.deepEqual(parseRecords(readFileSync(file, "utf8")).map(record => record.text), ["line 1", "line 2", "line 3", "line 4", "line 5"])
  assert.deepEqual(log.tally(), { lines: 11, recorded: 7, capped: 4 })
  assert.ok(existsSync(store.path(`talk/louyang/${dayOf(noon)}.jsonl`)) && existsSync(store.path(`talk/prontera/${dayOf(noon + 86400000)}.jsonl`)), "other maps and days have their own files and caps")
  const restarted = createTalkLog({ perMapDay: 5 })
  restarted.note(lineOf({ text: "after the restart" }))
  await restarted.flush(store)
  assert.equal(parseRecords(readFileSync(file, "utf8")).length, 5, "the cap holds across a restart")
  assert.equal(restarted.tally().capped, 1)
  await store.release()
})

test("a last line cut off by a kill is skipped by the reader, and the next record starts a line of its own", async () => {
  const store = await lockedStore()
  const log = createTalkLog()
  log.note(lineOf({ text: "one" }))
  log.note(lineOf({ text: "two" }))
  await log.flush(store)
  const name = `talk/prontera/${dayOf(noon)}.jsonl`
  const whole = readFileSync(store.path(name), "utf8")
  // The host ends the bot process mid-write: the last record is cut off, with no line break.
  writeFileSync(store.path(name), whole + JSON.stringify({ v: 1, text: "three" }).slice(0, 14))
  assert.deepEqual(parseRecords(readFileSync(store.path(name), "utf8")).map(record => record.text), ["one", "two"])
  const restarted = createTalkLog()
  restarted.note(lineOf({ text: "four" }))
  await restarted.flush(store)
  assert.deepEqual(parseRecords(readFileSync(store.path(name), "utf8")).map(record => record.text), ["one", "two", "four"])
  assert.deepEqual(parseRecords("\n\n{\"v\":1,\"text\":\"a\"}\nnot json\n[1]\n{\"text\":\"no version\"}\n"), [{ v: 1, text: "a" }])
  await store.release()
})

test("old days are removed past the host's limit, then the oldest while the record is over its size, never today's", async () => {
  const store = await lockedStore()
  const today = "2026-12-10"
  const kilobyte = "x".repeat(1023) + "\n"
  for (const [map, day, kilobytes] of /** @type {[string, string, number][]} */ ([["prontera", "2026-12-01", 1], ["prontera", "2026-12-03", 1], ["prontera", "2026-12-04", 300], ["louyang", "2026-12-04", 300], ["prontera", "2026-12-08", 300], ["prontera", "2026-12-09", 300], ["prontera", today, 600]])) {
    await store.append(`talk/${map}/${day}.jsonl`, kilobyte.repeat(kilobytes))
  }
  const log = createTalkLog()
  const days = async () => (await store.talkFiles()).map(file => `${file.map} ${file.day}`).sort()
  let pruned = await log.prune(store, { days: 7, megabytes: 200, today })
  assert.deepEqual(await days(), ["louyang 2026-12-04", "prontera 2026-12-04", "prontera 2026-12-08", "prontera 2026-12-09", `prontera ${today}`], "seven days are kept: today and the six before it")
  assert.deepEqual([pruned.removed, pruned.full], [2, false])
  pruned = await log.prune(store, { days: 7, megabytes: 1, today })
  assert.deepEqual(await days(), ["prontera 2026-12-09", `prontera ${today}`], "over a megabyte, the oldest days go first, on every map")
  assert.equal(pruned.full, false)
  pruned = await log.prune(store, { days: 7, megabytes: 0.5, today })
  assert.deepEqual(await days(), [`prontera ${today}`], "today's file is never removed")
  assert.equal(pruned.full, true, "but with today alone over the size, nothing more is recorded")
  log.note(lineOf({ at: Date.parse(`${today}T12:00:00Z`) }))
  await log.flush(store)
  assert.deepEqual(log.tally(), { lines: 1, recorded: 0, capped: 1 })
  await store.release()
})

test("a write that fails loses nothing: its records, and those of the files after it, wait for the next try", async () => {
  const store = await lockedStore()
  const log = createTalkLog()
  log.note(lineOf({ text: "one" }))
  log.note(lineOf({ map: "louyang", text: "two" }))
  let failed = false
  const flaky = { ...store, append: async (/** @type {string} */ name, /** @type {string} */ text) => {
    if (!failed) {
      failed = true
      throw new Error("EBUSY")
    }
    return store.append(name, text)
  } }
  await assert.rejects(log.flush(flaky), /EBUSY/)
  log.note(lineOf({ text: "three" }))
  await log.flush(flaky)
  assert.deepEqual(parseRecords(readFileSync(store.path(`talk/prontera/${dayOf(noon)}.jsonl`), "utf8")).map(record => record.text), ["one", "three"])
  assert.deepEqual(parseRecords(readFileSync(store.path(`talk/louyang/${dayOf(noon)}.jsonl`), "utf8")).map(record => record.text), ["two"])
  assert.deepEqual(log.tally(), { lines: 3, recorded: 3, capped: 0 })
  await store.release()
})
