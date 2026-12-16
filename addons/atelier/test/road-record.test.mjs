// @ts-check
// The fork's living world, spec 07 phase A1: the record of events in the bot process (addons/atelier/server/society/record.mjs
// and witness.mjs) over stand-ins for his bots, and the seams in his code it relies on.
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { decodeMapPacket } from "../../../client/map-events.mjs"
import { loadMvpCatalog } from "../../../server/bots/mvps.mjs"
import { isInstanceMap, isTowerMap } from "../../../server/bots/navigation.mjs"
import { isCastleMap } from "../../../server/bots/siege.mjs"
import { townZones } from "../../../server/bots/world.mjs"
import { dayOf } from "../server/society/eventlog.mjs"
import { faultLimit, startRecording } from "../server/society/record.mjs"
import { usedTypes } from "../server/society/witness.mjs"
import { FakeBot, handClock, tempRoot } from "./society-fakes.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const source = readFileSync(path.join(root, "server", "bots.mjs"), "utf8").replace(/\r\n/g, "\n")
const groundData = { spots: [{ map: "prt_fild08", kind: "field" }], mvpMaps: ["moc_pryd04"] }

/** @param {string} folder @param {unknown} settings */
function roadSettings(folder, settings) {
  mkdirSync(path.join(folder, ".bifrost", "world", "society"), { recursive: true })
  writeFileSync(path.join(folder, ".bifrost", "world", "society", "road.json"), JSON.stringify(settings))
}

/** A record over two bots, one on a ground and one in town, with a hand-moved clock. */
async function recordOver({ record = true } = {}) {
  const folder = tempRoot()
  roadSettings(folder, { record })
  const clock = handClock()
  const hunter = new FakeBot({ name: "Brynn", job: "Priest" }, "prt_fild08", 150, 150)
  const townie = new FakeBot({ name: "Aldric" }, "prontera", 150, 150)
  /** @type {string[]} */
  const said = []
  const recording = await startRecording({ bots: [hunter, townie], root: folder, playNow: () => clock.now() - Date.UTC(2026, 11, 10), held: () => true, timers: false, wall: clock.now, groundData, log: message => void said.push(message) })
  return { folder, clock, hunter, townie, recording, said }
}

test("with the switch off no bot carries a listener and nothing is written", async () => {
  const { hunter, townie, recording, folder } = await recordOver({ record: false })
  assert.deepEqual([hunter.waiters.length, townie.waiters.length], [0, 0])
  hunter.event({ type: "vanish", id: 1, reason: 1 })
  await recording.run("flush")
  assert.equal(existsSync(path.join(folder, ".bifrost", "world", "society", "events")), false)
  await recording.stop()
})

test("a listener goes on bots on a ground only, and comes off when the bot leaves it or the switch goes off", async () => {
  const { hunter, townie, recording, folder } = await recordOver()
  assert.deepEqual([hunter.waiters.length, townie.waiters.length], [1, 0])
  hunter.map = "prontera"
  await recording.run("look")
  assert.equal(hunter.waiters.length, 0)
  hunter.map = "prt_fild08"
  await recording.run("look")
  assert.equal(hunter.waiters.length, 1)
  roadSettings(folder, { record: false })
  await recording.run("settings")
  await recording.run("look")
  assert.equal(hunter.waiters.length, 0)
  await recording.stop()
})

test("a player's death and a party priest's revive, seen through the listener, are written with who, by and how", async () => {
  const { hunter, recording, folder, clock } = await recordOver()
  const player = hunter.sees("Heimdall", 151, 150)
  hunter.event({ type: "entity", kind: 0, id: player, name: "Heimdall", to: { x: 151, y: 150 } })
  hunter.event({ type: "entity", kind: 5, id: 9001, job: 1023, to: { x: 152, y: 150 } })
  hunter.event({ type: "attack", source: 9001, target: player, damage: 107 })
  clock.pass(900)
  hunter.units.get(player).dead = true
  hunter.event({ type: "vanish", id: player, reason: 1 })
  clock.pass(2000)
  hunter.event({ type: "cast", source: hunter.accountId, target: player, skill: 54 })
  hunter.event({ type: "revive", id: player })
  hunter.event({ type: "skillEffect", skill: 54, amount: 4, target: player, source: hunter.accountId })
  await recording.run("flush")
  const file = path.join(folder, ".bifrost", "world", "society", "events", "players", `${dayOf(clock.now())}.jsonl`)
  const records = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line))
  assert.deepEqual(records.map(record => record.kind), ["death", "revive"])
  assert.deepEqual(records[0].who, { player: `${player}/Heimdall` })
  assert.deepEqual(records[0].by, { mob: 1023, unit: 9001, seen: records[0].by.seen })
  assert.deepEqual(records[0].near, ["bot_brynn"])
  assert.deepEqual([records[1].how, records[1].by], ["resurrection", { bot: "bot_brynn" }])
  await recording.stop()
})

test("event types the record doesn't use return at once, and a throw inside the listener never reaches his code", async () => {
  const { hunter, recording } = await recordOver()
  for (let index = 0; index < 1000; index++) hunter.event({ type: "stop", id: index, position: { x: 1, y: 1 } })
  hunter.event({ type: "look", id: 1 })
  const bad = { type: "attack", damage: 5, get target() { throw new Error("a field his code renamed") } }
  assert.doesNotThrow(() => hunter.event(bad))
  assert.equal(recording.status().errors.total, 1)
  assert.equal(recording.status().cost.used, 1, "stop counts only while a death is open, and look never")
  await recording.stop()
})

test(`after ${faultLimit} errors the record switches itself off, takes its listeners away, and says so once`, async () => {
  const { hunter, recording, said } = await recordOver()
  const bad = { type: "attack", damage: 5, get target() { throw new Error("broken") } }
  for (let index = 0; index < faultLimit; index++) hunter.event(bad)
  assert.equal(hunter.waiters.length, 0)
  assert.ok(recording.status().switchedOff)
  assert.equal(said.filter(line => line.includes("switched itself off")).length, 1)
  await recording.stop()
})

test("seams: his vanish keeps a dead player's unit and drops it for any other reason; his party is a name and members by account id", () => {
  assert.match(source, /if \(event\.reason === 1 && \(unit\?\.kind === 0 \|\| member\)\) \{[\s\S]{0,400}unit\.dead = true[\s\S]{0,600}\} else \{\n\s+this\.units\.delete\(event\.id\)/)
  assert.match(source, /this\.party = \{ name: event\.name, members \}/)
  assert.match(source, /members\.set\(m\.accountId, \{/)
  assert.match(source, /case "map":\n\s+this\.accountId = event\.accountId/)
  assert.match(source, /this\.plan\.level = event\.values\.baseLevel/)
  assert.match(source, /for \(const waiter of \[\.\.\.this\.waiters\]\) waiter\(event\)/)
  assert.match(readFileSync(path.join(root, "client", "session.mjs"), "utf8"), /type: "map", map: this\.#map, position, accountId/)
})

test("seams: his decoder still gives the event types and fields the record reads", () => {
  const packet = (/** @type {number[]} */ bytes) => decodeMapPacket(bytes[0] | (bytes[1] << 8), new Uint8Array(bytes))
  const le32 = (/** @type {number} */ value) => [value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >>> 24) & 255]
  assert.deepEqual(packet([0x48, 0x01, ...le32(77)]), { type: "revive", id: 77 })
  assert.deepEqual(packet([0x80, 0x00, ...le32(77), 1]), { type: "vanish", id: 77, reason: 1 })
  for (const type of ["entity", "vanish", "attack", "revive", "skillEffect", "itemUsed", "levelUp", "itemAnnounce", "partyPosition", "party", "partyMember", "map"]) assert.ok(usedTypes.has(type))
})

test("seams: the exports the ground test uses", () => {
  assert.equal(isCastleMap("prtg_cas01"), true)
  assert.equal(isInstanceMap("1@nyd"), true)
  assert.equal(isTowerMap("1@tower"), true)
  assert.ok(townZones.some(zone => zone.map === "prontera"))
  assert.equal(typeof loadMvpCatalog, "function")
})
