// @ts-check
// The fork's living world, spec 07 phase A1: the record of events on disk (addons/atelier/server/society/eventlog.mjs), the
// hunting-ground test (grounds.mjs) and the admin actions roadTalk.events and roadTalk.forget (admin/road-actions.mjs).
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { withRoadTalk } from "../admin/road-actions.mjs"
import { createEventLog, dayOf, peopleIn, strike } from "../server/society/eventlog.mjs"
import { createGrounds } from "../server/society/grounds.mjs"
import { tempRoot } from "./society-fakes.mjs"

const day = Date.UTC(2026, 11, 11, 10)
/** @param {string} id @param {Record<string, any>} fields */
const record = (id, fields) => ({ v: 1, id, kind: "death", at: day, play: 5000, map: "prt_fild08", x: 1, y: 2, ...fields })
const society = (/** @type {string} */ root) => path.join(root, ".bifrost", "world", "society")

test("the ground test takes the leveling spots and the MVP maps, never a town, castle, arena, instance or the Tower", () => {
  const grounds = createGrounds({
    spots: [{ map: "prt_fild08", kind: "field" }, { map: "prontera", kind: "field" }, { map: "bat_a01" }, { map: "pay_dun02", kind: "dungeon" }],
    mvpMaps: ["moc_pryd04", "prtg_cas01", "1@tower", "2@nyd", "prt_fild08"],
  })
  assert.deepEqual([...grounds.maps].sort(), ["moc_pryd04", "pay_dun02", "prt_fild08"])
  assert.equal(grounds.kindOf("pay_dun02"), "dungeon")
  assert.equal(grounds.isGround(undefined), false)
})

test("records go to players or bots by whom they name, and every record keeps its version", async () => {
  const root = tempRoot()
  const log = createEventLog({ root })
  log.add(record("a", { who: { bot: "botbrynn" }, by: { mob: 1023, unit: 5, seen: 1 } }))
  log.add(record("b", { who: { player: "2002003/Heimdall" } }))
  log.add(record("c", { who: { bot: "botaldric" }, side: { lone: "7/Someone" } }))
  await log.flush()
  const read = (/** @type {string} */ folder) => readFileSync(path.join(society(root), "events", folder, `${dayOf(day)}.jsonl`), "utf8").trim().split("\n").map(line => JSON.parse(line))
  assert.deepEqual(read("bots").map(entry => entry.id), ["a"])
  assert.deepEqual(read("players").map(entry => entry.id), ["b", "c"])
  assert.ok([...read("bots"), ...read("players")].every(entry => entry.v === 1))
})

test("without the lock nothing is written", async () => {
  const root = tempRoot()
  const log = createEventLog({ root, held: () => false })
  log.add(record("a", { who: { bot: "botbrynn" } }))
  await log.flush()
  assert.equal(existsSync(path.join(society(root), "events")), false)
})

test("pruning drops days past each folder's cap and the oldest days over its megabytes, never today", async () => {
  const root = tempRoot()
  const dir = path.join(society(root), "events", "bots")
  mkdirSync(dir, { recursive: true })
  for (const name of ["2026-11-01", "2026-12-05", "2026-12-09", "2026-12-10", "2026-12-11"]) writeFileSync(path.join(dir, `${name}.jsonl`), "x".repeat(600000))
  const log = createEventLog({ root })
  await log.prune({ "events/bots": { days: 7, megabytes: 1 } }, "2026-12-11")
  assert.deepEqual(readdirSync(dir).sort(), ["2026-12-11.jsonl"], "past seven days first, then the oldest until it fits, and today stays")
  writeFileSync(path.join(dir, "2026-12-11.jsonl"), "x".repeat(3000000))
  await log.prune({ "events/bots": { days: 7, megabytes: 1 } }, "2026-12-11")
  assert.deepEqual(readdirSync(dir), ["2026-12-11.jsonl"], "today's file is never deleted, even over the cap")
})

test("the index keeps the last 24 hours of play time by person, and is rebuilt from the files", async () => {
  const root = tempRoot()
  const log = createEventLog({ root })
  log.add(record("old", { play: 1000, who: { bot: "botbrynn" } }))
  log.add(record("new", { play: 90000000, who: { bot: "botbrynn" }, by: { bot: "botaldric" } }))
  log.add({ ...record("lvl", { who: { bot: "botbrynn" } }), kind: "level" })
  await log.flush()
  const again = createEventLog({ root })
  await again.rebuildIndex(90000000 + 1000)
  assert.deepEqual(again.recent("botbrynn").map(entry => entry.id), ["new"])
  assert.deepEqual(again.recent("botaldric").map(entry => entry.id), ["new"], "everyone a record names")
})

test("striking a player removes the records they are the subject of and renames them in the rest", () => {
  const key = "2002003/Heimdall"
  assert.equal(strike(record("a", { who: { player: key } }), key), undefined)
  const kept = strike(record("b", { who: { bot: "botbrynn" }, by: { player: key }, side: { lone: key } }), key)
  assert.deepEqual([kept?.by, kept?.side], [{ player: "forgotten" }, { lone: "forgotten" }])
  assert.deepEqual([...peopleIn(kept)], ["botbrynn"])
})

test("roadTalk.forget queues a request; the bot process applies it, strikes the player and scrubs the request", async () => {
  const root = tempRoot()
  const log = createEventLog({ root })
  const key = "2002003/Heimdall"
  log.add(record("own", { who: { player: key } }))
  log.add(record("theirs", { who: { bot: "botbrynn" }, by: { player: key } }))
  log.add(record("other", { who: { player: "9/Other" } }))
  await log.flush()
  const world = withRoadTalk({ admin: async () => "his" }, { root })
  assert.equal(await world.admin("GET", { action: "roadTalk.events" }), "his", "only POSTs with the prefix are ours")
  await assert.rejects(world.admin("POST", { action: "roadTalk.forget", player: "Heimdall" }), /account id/)
  const queued = await world.admin("POST", { action: "roadTalk.forget", player: key })
  assert.equal(queued.state, "queued")
  const before = await world.admin("POST", { action: "roadTalk.events", day: dayOf(day) })
  assert.deepEqual(before.forgetting.map((/** @type {any} */ entry) => entry.state), ["queued"])
  /** @type {string[]} */
  const struckHeard = []
  const done = await log.applyForgets(forgotKey => void struckHeard.push(forgotKey))
  assert.deepEqual(done.map(entry => [entry.removed, entry.struck]), [[1, 1]])
  assert.deepEqual(struckHeard, [key], "heard memory is struck too")
  const after = await world.admin("POST", { action: "roadTalk.events", day: dayOf(day) })
  assert.deepEqual(after.records.map((/** @type {any} */ entry) => entry.id).sort(), ["other", "theirs"])
  assert.deepEqual(after.records.find((/** @type {any} */ entry) => entry.id === "theirs").by, { player: "forgotten" })
  assert.deepEqual(after.forgetting, [])
  const files = readdirSync(path.join(society(root), "forget"))
  assert.ok(files.every(file => !readFileSync(path.join(society(root), "forget", file), "utf8").includes("Heimdall")), "no file keeps whom it forgot")
})

test("roadTalk.events filters by kind, map and person, pages with after, and lists the days", async () => {
  const root = tempRoot()
  const log = createEventLog({ root })
  for (let index = 0; index < 5; index++) log.add(record(`d${index}`, { at: day + index, who: { bot: index % 2 ? "botbrynn" : "botaldric" } }))
  log.add({ ...record("l", { at: day + 10, who: { bot: "botbrynn" } }), kind: "level" })
  await log.flush()
  const world = withRoadTalk({ admin: async () => undefined }, { root, now: () => day })
  const first = await world.admin("POST", { action: "roadTalk.events", limit: 2 })
  assert.deepEqual([first.records.map((/** @type {any} */ entry) => entry.id), first.next, first.days], [["d0", "d1"], "d1", [dayOf(day)]])
  const second = await world.admin("POST", { action: "roadTalk.events", limit: 2, after: first.next })
  assert.deepEqual(second.records.map((/** @type {any} */ entry) => entry.id), ["d2", "d3"])
  const brynn = await world.admin("POST", { action: "roadTalk.events", person: "botbrynn", kind: "death" })
  assert.deepEqual(brynn.records.map((/** @type {any} */ entry) => entry.id), ["d1", "d3"])
  await assert.rejects(world.admin("POST", { action: "roadTalk.events", limit: 5000 }), /limit/)
  await assert.rejects(world.admin("POST", { action: "roadTalk.events", day: "yesterday" }), /day/)
})
