// @ts-check
// The fork's living world, spec 07 phase A1: the fixes from A1's code review (road-a1-review.md in the group's
// notes), each tested so it would fail on the code as first committed. These records will drive lines that blame
// and credit real players, so a false, doubled or missing record is the worst defect.
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { createEventLog, dayOf, parseLines, requestForget } from "../server/society/eventlog.mjs"
import { createEvents, outOfViewAfter } from "../server/society/events.mjs"
import { startRecording } from "../server/society/record.mjs"
import { createRegistry } from "../server/society/registry.mjs"
import { FakeBot, handClock, tempRoot } from "./society-fakes.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const player = 2002003
const priest = 2000001
const key = `${player}/Heimdall`
const body = { x: 150, y: 150 }

/** The events module over a registry that knows a player and a bot priest, writing into a list. */
function world() {
  const registry = createRegistry()
  registry.setWorld([{ accountId: priest, username: "botbrynn", name: "Brynn", party: undefined }], new Map())
  registry.seeName(player, "Heimdall", 0)
  /** @type {Record<string, any>[]} */
  const records = []
  let next = 0
  const events = createEvents({ registry, emit: record => void records.push(record), newId: () => `r${next++}`, areaSize: () => 14 })
  return { registry, events, records }
}
/** @param {ReturnType<typeof world>["events"]} events @param {Partial<{ who: number, map: string, died: boolean, watcher: string, wall: number, at: any }>} [seen] */
const see = (events, seen = {}) => {
  const { who = player, map = "prt_fild08", died = true, watcher = "botbrynn", wall = 1000 } = seen
  return events.died({ who, map, at: "at" in seen ? seen.at : body, watcher, died, near: () => ["botbrynn", "botgalen"], wall, play: wall })
}

/** A record over fake bots with a hand clock, as record.mjs runs in the bot process. */
async function recordOver({ record = true, bots = /** @type {any[]} */ ([]) } = {}) {
  const folder = tempRoot()
  mkdirSync(path.join(folder, ".bifrost", "world", "society"), { recursive: true })
  writeFileSync(path.join(folder, ".bifrost", "world", "society", "road.json"), JSON.stringify({ record }))
  const clock = handClock()
  /** @type {string[]} */
  const said = []
  const recording = await startRecording({
    bots, root: folder, playNow: () => clock.now(), held: () => true, timers: false, wall: clock.now,
    groundData: { spots: [{ map: "prt_fild08" }] }, log: message => void said.push(message),
  })
  const records = () => ["players", "bots"].flatMap(name => {
    const file = path.join(folder, ".bifrost", "world", "society", "events", name, `${dayOf(clock.now())}.jsonl`)
    return existsSync(file) ? parseLines(readFileSync(file, "utf8")) : []
  })
  return { folder, clock, recording, records, said }
}
/** Moves the clock in steps and runs the record's tick and flush, as its timers would. */
async function pass(/** @type {any} */ run, /** @type {ReturnType<typeof handClock>} */ clock, /** @type {number} */ ms) {
  for (let left = ms; left > 0; left -= 60000) {
    clock.pass(Math.min(left, 60000))
    await run.recording.run("tick")
  }
  await run.recording.run("flush")
}

test("1. a player forgotten while their death is open is never written, and their name leaves `by` in the rest", async () => {
  const hunter = new FakeBot({ name: "Brynn" }, "prt_fild08", 150, 150)
  const run = await recordOver({ bots: [hunter] })
  const id = hunter.sees("Heimdall", 150, 151)
  hunter.event({ type: "entity", kind: 0, id, name: "Heimdall", to: { x: 150, y: 151 } })
  hunter.units.get(id).dead = true
  hunter.event({ type: "vanish", id, reason: 1 })
  await requestForget(run.folder, `${id}/Heimdall`, "forget-one")
  await run.recording.run("flush")
  hunter.map = "prontera"
  await run.recording.run("look")
  await pass(run, run.clock, outOfViewAfter + 120000)
  assert.equal(run.records().length, 0)
  await run.recording.stop()

  const { events, records } = world()
  events.died({ who: priest, map: "prt_fild08", at: body, watcher: "botgalen", died: true, near: () => [], wall: 1000, play: 1000 })
  const open = events.openDeaths()[0]
  open.by = { player: key }
  events.forget(key)
  events.revived(priest, "prt_fild08", 3000, 3000)
  assert.deepEqual(records[0].by, { player: "forgotten" })
})

test("2. a body seen again after ten minutes is the same death; an hour unwatched is outOfView", () => {
  const { events, records } = world()
  see(events, { wall: 1000 })
  events.watcherLeft("botbrynn", 2000)
  events.tick(2000 + 30 * 60000, 0)
  assert.equal(records.length, 0, "not written at ten minutes")
  see(events, { died: false, watcher: "botgalen", wall: 2000 + 30 * 60000 })
  events.revived(player, "prt_fild08", 2000 + 31 * 60000, 0)
  assert.deepEqual(records.filter(record => record.kind === "death").map(record => record.ended), ["revived"], "one death, not two")

  const lost = world()
  see(lost.events, { wall: 1000 })
  lost.events.watcherLeft("botbrynn", 2000)
  lost.events.tick(2000 + outOfViewAfter - 1, 0)
  assert.equal(lost.records.length, 0)
  lost.events.tick(2000 + outOfViewAfter, 0)
  assert.equal(lost.records[0].ended, "outOfView")
})

test("3. a death on another map never ends the open one as savePoint; one only seen dead is dropped", () => {
  const seen = world()
  see(seen.events, { died: false, wall: 1000 })
  see(seen.events, { map: "pay_dun02", wall: 90000 })
  seen.events.revived(player, "pay_dun02", 92000, 0)
  assert.deepEqual(seen.records.filter(record => record.kind === "death").map(record => [record.map, record.ended]), [["pay_dun02", "revived"]], "Play Dead seen as a body writes nothing")

  const real = world()
  see(real.events, { wall: 1000 })
  see(real.events, { map: "pay_dun02", wall: 90000 })
  assert.deepEqual(real.records.map(record => [record.map, record.ended]), [["prt_fild08", "outOfView"]])

  const twice = world()
  see(twice.events, { wall: 1000 })
  see(twice.events, { watcher: "botgalen", wall: 1500 })
  see(twice.events, { wall: 60000 })
  assert.deepEqual(twice.records.map(record => record.ended), ["outOfView"], "a second death packet much later is a second death")
})

test("4. near never lists the dead one", () => {
  const { events, records } = world()
  events.died({ who: priest, map: "prt_fild08", at: body, watcher: "botbrynn", died: true, near: () => ["botbrynn", "botgalen"], wall: 1000, play: 1000 })
  events.revived(priest, "prt_fild08", 2000, 2000)
  assert.deepEqual(records[0].near, ["botgalen"])
})

test("5. a bot's level-up is written from its own event, with its own level, never from another bot's look", async () => {
  const climber = new FakeBot({ name: "Climber", level: 50 }, "prt_fild08", 150, 150)
  const watcher = new FakeBot({ name: "Watcher" }, "prt_fild08", 152, 150)
  const run = await recordOver({ bots: [climber, watcher] })
  climber.plan.level = 51
  watcher.event({ type: "levelUp", id: climber.accountId, job: false })
  climber.event({ type: "levelUp", id: climber.accountId, job: false })
  await run.recording.run("flush")
  assert.deepEqual(run.records().map(record => [record.kind, record.level]), [["level", 51]])
  await run.recording.stop()
})

test("6. leaf needs a level-1 effect and an itemUsed within seconds; a failed effect names nobody", async () => {
  const fourWithLeaf = world()
  see(fourWithLeaf.events, { wall: 1000 })
  fourWithLeaf.events.leafUsed(priest, 2000)
  fourWithLeaf.events.revived(player, "prt_fild08", 3000, 0)
  fourWithLeaf.events.resurrectionEffect(player, priest, 4, 3000)
  assert.equal(fourWithLeaf.records[1].how, "resurrection")

  const oldLeaf = world()
  see(oldLeaf.events, { wall: 1000 })
  oldLeaf.events.leafUsed(priest, 2000)
  oldLeaf.events.revived(player, "prt_fild08", 30000, 0)
  oldLeaf.events.resurrectionEffect(player, priest, 1, 30000)
  assert.equal(oldLeaf.records[1].how, "unknown")

  const hunter = new FakeBot({ name: "Brynn" }, "prt_fild08", 150, 150)
  const run = await recordOver({ bots: [hunter] })
  const id = hunter.sees("Heimdall", 150, 151)
  hunter.event({ type: "entity", kind: 0, id, name: "Heimdall", to: { x: 150, y: 151 } })
  hunter.units.get(id).dead = true
  hunter.event({ type: "vanish", id, reason: 1 })
  hunter.event({ type: "skillEffect", skill: 54, amount: 4, target: id, source: 777, ok: false })
  hunter.event({ type: "revive", id })
  await pass(run, run.clock, 2000)
  const revive = run.records().find(record => record.kind === "revive")
  assert.deepEqual([revive?.by, revive?.how], ["unknown", "unknown"])
  await run.recording.stop()
})

test("7. when the switch goes off, open deaths are dropped, not written later", async () => {
  const hunter = new FakeBot({ name: "Brynn" }, "prt_fild08", 150, 150)
  const run = await recordOver({ bots: [hunter] })
  const id = hunter.sees("Heimdall", 150, 151)
  hunter.event({ type: "entity", kind: 0, id, name: "Heimdall", to: { x: 150, y: 151 } })
  hunter.units.get(id).dead = true
  hunter.event({ type: "vanish", id, reason: 1 })
  writeFileSync(path.join(run.folder, ".bifrost", "world", "society", "road.json"), JSON.stringify({ record: false }))
  await run.recording.run("settings")
  await run.recording.run("look")
  await pass(run, run.clock, outOfViewAfter + 120000)
  assert.equal(run.records().length, 0)
  await run.recording.stop()
})

test("8. the measurement probe is not in the merged code", () => {
  for (const name of ["witness.mjs", "record.mjs"]) {
    const text = readFileSync(path.join(root, "addons", "atelier", "server", "society", name), "utf8")
    assert.ok(!/road-probe\.json|createProbe/.test(text.replace(/^\/\/.*$/gm, "")), `${name} has no probe`)
  }
})

test("9. reason 0 is a release only with the watcher's live cell clearly inside the area; an unknown cell never is", async () => {
  const near = world()
  see(near.events, { wall: 1000 })
  near.events.vanished(player, 0, "botbrynn", { x: 162, y: 150 }, 5000, 0)
  assert.equal(near.records.length, 0, "12 cells away is too close to the edge to claim a release")

  const unknown = world()
  see(unknown.events, { wall: 1000, at: undefined })
  unknown.events.vanished(player, 0, "botbrynn", { x: 150, y: 150 }, 5000, 0)
  assert.equal(unknown.records.length, 0, "a body whose cell isn't known")

  // A bot walking away: his `position` is where the walk ends, next to the body, but it is already 13 cells off.
  const walker = new FakeBot({ name: "Walker" }, "prt_fild08", 150, 150)
  const run = await recordOver({ bots: [walker] })
  const id = walker.sees("Heimdall", 150, 151)
  walker.event({ type: "entity", kind: 0, id, name: "Heimdall", to: { x: 150, y: 151 } })
  walker.units.get(id).dead = true
  walker.event({ type: "vanish", id, reason: 1 })
  const now = run.clock.now()
  Object.assign(walker, { walkFrom: { x: 170, y: 151 }, walkTo: { x: 150, y: 151 }, walkStart: now - 1000, walkEnd: now + 6000, position: { x: 150, y: 151 } })
  walker.event({ type: "vanish", id, reason: 0 })
  await run.recording.run("flush")
  assert.equal(run.records().length, 0, "his position said beside the body; its live cell says 17 cells off")
  await run.recording.stop()
})

test("cheap: appended batches start on a line of their own, and a batch that fails waits for the next flush", async () => {
  const folder = tempRoot()
  const log = createEventLog({ root: folder })
  const dir = path.join(folder, ".bifrost", "world", "society", "events", "bots")
  mkdirSync(dir, { recursive: true })
  const day = Date.UTC(2026, 11, 11)
  writeFileSync(path.join(dir, `${dayOf(day)}.jsonl`), "{\"v\":1,\"id\":\"cut")
  log.add({ v: 1, id: "whole", kind: "level", at: day, play: 0, map: "prt_fild08", x: 1, y: 1, who: { bot: "botbrynn" } })
  await log.flush()
  assert.deepEqual(parseLines(readFileSync(path.join(dir, `${dayOf(day)}.jsonl`), "utf8")).map(record => record.id), ["whole"], "a cut-off line never swallows the next record")

  const blocked = tempRoot()
  const blockedLog = createEventLog({ root: blocked })
  mkdirSync(path.join(blocked, ".bifrost", "world", "society", "events"), { recursive: true })
  writeFileSync(path.join(blocked, ".bifrost", "world", "society", "events", "bots"), "not a folder")
  blockedLog.add({ v: 1, id: "kept", kind: "level", at: day, play: 0, map: "prt_fild08", x: 1, y: 1, who: { bot: "botbrynn" } })
  await assert.rejects(blockedLog.flush())
  rmSync(path.join(blocked, ".bifrost", "world", "society", "events", "bots"))
  await blockedLog.flush()
  assert.deepEqual(readdirSync(path.join(blocked, ".bifrost", "world", "society", "events", "bots")), [`${dayOf(day)}.jsonl`])
})

test("cheap: with the switch off the MVP catalogue is never read, and the road actions load without a static import", async () => {
  const folder = tempRoot()
  /** @type {string[]} */
  const said = []
  const recording = await startRecording({ bots: [], root: folder, playNow: () => 0, held: () => true, timers: false, log: message => void said.push(message) })
  assert.ok(!said.some(line => /MVP catalogue|leveling data/.test(line)), said.join(" | "))
  assert.equal(recording.status().grounds, 0)
  await recording.stop()
  const talk = readFileSync(path.join(root, "addons", "atelier", "admin", "talk-actions.mjs"), "utf8")
  assert.ok(!/^import .*road-actions/m.test(talk) && /import\("\.\/road-actions\.mjs"\)/.test(talk))
})
