// @ts-check
// The fork's living world, spec 07 phase A2: the fixes from the lead's review of the kill judgement
// (docs/atelier/notes/road-a2-review.md on atelier-docs), each tested so it fails on the code reviewed (ba13429f).
// A false `taken` blames a real player for a kill they didn't take, so these cases are the ones that matter most.
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { startRecording } from "../server/society/record.mjs"
import * as tallyModule from "../server/society/tally.mjs"
import { FakeBot, handClock, tempRoot } from "./society-fakes.mjs"

const { createTally } = tallyModule
// Read from the module, so this file still loads on the code reviewed, where these didn't exist, and fails there.
const judgeAfter = /** @type {any} */ (tallyModule).judgeAfter ?? 1000
const hitsKept = /** @type {any} */ (tallyModule).hitsKept

const map = "prt_fild08"
const unit = 9001
const otherUnit = 9002
const job = 1023
const mvpJob = 1039
/** A bot party (two bots), a lone player, and a bot of its own (a wizard, say). */
const people = {
  knight: { id: 2000000, person: { bot: "botaldric" }, side: { party: "Hunters" }, sideKey: "party:Hunters", personKey: "bot:botaldric" },
  priest: { id: 2000001, person: { bot: "botbrynn" }, side: { party: "Hunters" }, sideKey: "party:Hunters", personKey: "bot:botbrynn" },
  player: { id: 2002003, person: { player: "2002003/Heimdall" }, side: { lone: "2002003/Heimdall" }, sideKey: "lone:2002003/Heimdall", personKey: "player:2002003/Heimdall" },
  solo: { id: 2000007, person: { bot: "bothestia" }, side: { bot: "bothestia" }, sideKey: "bot:bothestia", personKey: "bot:bothestia" },
  rider: { id: 2002009, person: { player: "2002009/Rider" }, side: { lone: "2002009/Rider" }, sideKey: "lone:2002009/Rider", personKey: "player:2002009/Rider" },
}
/** @typedef {keyof typeof people} Who */
const byId = new Map(Object.values(people).map(entry => [entry.id, entry]))

/**
 * A tally whose witness is the knight. Times are given in full: when a packet came and when its hit lands.
 * @param {{ knownHp?: any, changedAt?: Record<number, number>, stalls?: [number, number][] }} [options]  stalls: [from, to]
 */
function world({ knownHp, changedAt = {}, stalls = [] } = {}) {
  /** @type {Record<string, any>[]} */
  const records = []
  let next = 0
  const tally = createTally({
    isBoss: id => id === mvpJob,
    monsterRef: (_, id) => ({ mob: job, unit: id, seen: 5 }),
    personOf: id => byId.get(id)?.person,
    emit: record => void records.push(record),
    newId: () => `k${next++}`,
    countsOwn: id => id === people.solo.id,
    knownHp: () => knownHp,
    ...{
      sideChangedAt: (/** @type {number} */ id) => changedAt[id],
      stalled: (/** @type {number} */ from, /** @type {number} */ to) => stalls.some(([start, end]) => end >= from && start <= to),
    },
  })
  /** @param {Who} who */
  const sourceOf = who => ({ kind: /** @type {const} */ ("person"), ...people[who], accountId: people[who].id })
  /** @param {Who} who @param {number} damage @param {number} wall @param {number} land @param {number} [on] */
  const hit = (who, damage, wall, land, on = unit) => tally.hit({
    map, unit: on, observer: who === "solo" ? people.solo.id : people.knight.id, sourceId: people[who].id, sourceOf: () => sourceOf(who), damage, wall, land,
  })
  const start = (/** @type {number} */ maxHp = 1000, /** @type {number} */ on = unit) => {
    tally.engage(map, on, people.knight.id, 0)
    tally.hp(map, on, maxHp, maxHp, 1)
  }
  /** The death, then the judgement a second later, as the record's tick makes it. */
  const die = (/** @type {number} */ wall, /** @type {number} */ mob = job, /** @type {number} */ on = unit) => {
    tally.died({ map, unit: on, job: mob, at: { x: 1, y: 1 }, wall, play: wall })
    tally.prune(wall + judgeAfter)
  }
  return { tally, records, hit, start, die }
}

test("1: a player's swing still in the air when something uncounted kills the monster is no last hit", () => {
  // The party did 900 of 1,000. The player's swing was sent at 9.5 s and is estimated to land at 10.2 s, but the
  // monster died at 10.1 s to a blow nobody counted (a slave dying with its master, a trap, a stall).
  const run = world()
  run.start()
  run.hit("knight", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("player", 5000, 9500, 10200)
  run.die(10100)
  const [kill] = run.records
  assert.equal(kill.last, "unclear")
  assert.equal(kill.taken, false)
})

test("1: the death read before the killing packet: a ground spell's tick read late through another bot's connection", () => {
  // The wizard's Storm Gust tick killed it; its packet reached the wizard's connection 50 ms after the knight read the
  // death. The player's swing, sent before, is estimated to land after both.
  const run = world()
  run.start()
  run.hit("knight", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("player", 5000, 9500, 10200)
  run.tally.died({ map, unit, job, at: { x: 1, y: 1 }, wall: 10100, play: 10100 })
  run.hit("solo", 600, 10150, 10150)
  run.tally.prune(10100 + judgeAfter)
  const [kill] = run.records
  assert.equal(kill.taken, false)
  assert.equal(kill.last, "unclear", "neither landed before the death")
  assert.ok(kill.shares.people.some((/** @type {any} */ entry) => entry.who.bot === "bothestia"), "the tick read after the death is counted")
})

test("2: another side's hit landing just after the last hit makes it unclear: the order between connections is a guess", () => {
  const run = world()
  run.start()
  run.hit("knight", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  // The player's blow is estimated to land 100 ms before the priest's; either could have been first.
  run.hit("player", 150, 9300, 9900)
  run.hit("priest", 300, 9500, 10000)
  run.die(10050)
  const [kill] = run.records
  assert.equal(kill.last, "unclear")
  assert.equal(kill.taken, false)
})

test("2: a stalled player's earlier hit, already in the HP packet, isn't taken off the HP the killing hit must reach", () => {
  // The party did 1,840 of 2,000; the player's 60 landed too, and the HP packet says 100. A stall read the player's
  // attack packet just before the HP packet, so its estimated landing is after it. The player's 70 can't kill 100.
  const run = world()
  run.start(2000)
  run.hit("knight", 1840, 4800, 5000)
  run.hit("player", 60, 5040, 5540)
  run.tally.hp(map, unit, 100, 2000, 5045)
  run.hit("player", 70, 9000, 9200)
  run.die(9300)
  const kill = run.records[0]
  assert.notEqual(kill?.taken, true, "the 70 never reached the 100 left")
  assert.equal(kill?.last ?? "unclear", "unclear")
})

test("3: a person whose side changed just before the death is no clear last hit", () => {
  // The player joined the party a second before the kill; the hit may still carry the old side.
  const run = world({ changedAt: { [people.player.id]: 9000 } })
  run.start()
  run.hit("knight", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("player", 5000, 9700, 9900)
  run.die(10000)
  const [kill] = run.records
  assert.equal(kill.last, "unclear")
  assert.equal(kill.taken, false)
})

test("4: a player's hit before any bot is in the fight makes it partial, though it was under 5% (alreadyHurt)", () => {
  // Seen at full HP before the fight. The player's 40 was seen, but nobody counted it: no bot was in the fight yet.
  const seen = world({ knownHp: { hp: undefined, maxHp: undefined, unhurtAt: 0 } })
  seen.tally.counts(map, unit, people.knight.id, people.player.id, 500, 40)
  seen.tally.engage(map, unit, people.knight.id, 600)
  seen.hit("knight", 900, 800, 1000)
  seen.tally.hp(map, unit, 60, 1000, 1100)
  seen.tally.prune(3000)
  assert.deepEqual([...(seen.tally.fight(map, unit)?.why ?? [])], ["alreadyHurt"])
  // The same without the player's hit seen at all: the first HP packet allows nothing.
  const unseen = world({ knownHp: { hp: undefined, maxHp: undefined, unhurtAt: 0 } })
  unseen.tally.engage(map, unit, people.knight.id, 600)
  unseen.hit("knight", 900, 800, 1000)
  unseen.tally.hp(map, unit, 60, 1000, 1100)
  unseen.tally.prune(3000)
  assert.deepEqual([...(unseen.tally.fight(map, unit)?.why ?? [])], ["alreadyHurt"])
})

test("7: copies of one banner are one, so a second boss dying soon after gets no winner from the first's", () => {
  const run = world()
  run.start(50000)
  run.start(50000, otherUnit)
  run.hit("knight", 50000, 800, 1000)
  run.hit("knight", 50000, 800, 1000, otherUnit)
  // Three bots saw the banner.
  for (const at of [1000, 1001, 1002]) run.tally.banner(map, people.knight.id, at)
  run.die(1250, mvpJob)
  run.die(1600, mvpJob, otherUnit)
  assert.deepEqual(run.records.map(record => record.mvp), [people.knight.person, null])
})

test("7: a banner is never matched to a boss its winner wasn't counted hitting", () => {
  const run = world()
  run.start(50000)
  run.hit("knight", 50000, 800, 1000)
  run.tally.banner(map, people.player.id, 1000)
  run.die(1250, mvpJob)
  assert.equal(run.records[0].mvp, null)
})

test("8: a long boss fight keeps a bounded window of single hits, and its checks stay quick", () => {
  const run = world()
  const maxHp = 20000 * 90
  run.start(maxHp)
  let hp = maxHp
  const began = performance.now()
  for (let index = 0; index < 20000; index++) {
    const wall = 1000 + index * 60
    run.hit(index % 2 ? "knight" : "priest", 90, wall, wall + 300)
    hp -= 90
    if (index % 5 === 0) run.tally.hp(map, unit, hp, maxHp, wall + 320)
    if (index % 20 === 0) run.tally.prune(wall)
  }
  const fight = run.tally.fight(map, unit)
  assert.ok(typeof hitsKept === "number" && (fight?.hits.length ?? Infinity) <= hitsKept, `kept ${fight?.hits.length} hits one by one`)
  run.tally.hp(map, unit, 0, maxHp, 1000 + 20000 * 60)
  run.die(1000 + 20000 * 60 + 100, mvpJob)
  assert.ok(performance.now() - began < 3000, "20,000 hits and 4,000 HP packets in under 3 s")
  assert.equal(run.records[0].partial, false, "the sums still match the HP")
})

test("9: the classic one-hit steal is written: a certain last hit from outside the side that did the most, whatever its share", () => {
  const run = world()
  run.start()
  run.hit("knight", 970, 4800, 5000)
  run.tally.hp(map, unit, 30, 1000, 5050)
  run.hit("player", 40, 9700, 9900)
  run.die(10000)
  assert.equal(run.records.length, 1, "3% that took the last hit is recorded")
  assert.deepEqual([run.records[0].contested, run.records[0].last], [true, people.player.person])
  // Not when the last hit is uncertain: the priest's blow lands 200 ms after the player's.
  const unsure = world()
  unsure.start()
  unsure.hit("knight", 970, 4800, 5000)
  unsure.tally.hp(map, unit, 30, 1000, 5050)
  unsure.hit("player", 40, 9700, 9900)
  unsure.hit("priest", 300, 9900, 10100)
  unsure.die(10150)
  assert.equal(unsure.records.length, 0)
})

/** The record over stand-ins for his bots, with a hand clock. @param {FakeBot[]} bots */
async function recordOver(bots) {
  const folder = tempRoot()
  mkdirSync(path.join(folder, ".bifrost", "world", "society"), { recursive: true })
  writeFileSync(path.join(folder, ".bifrost", "world", "society", "road.json"), JSON.stringify({ record: true }))
  const clock = handClock()
  /** @type {Record<string, any>[]} */
  const kills = []
  const recording = await startRecording({ bots, root: folder, playNow: () => clock.now(), held: () => true, timers: false, wall: clock.now, groundData: { spots: [{ map: "prt_fild08" }] } })
  return { clock, recording, kills }
}

test("3: a player who joins the bots' party is on its side at once, not lone until the next look", async () => {
  const aldric = new FakeBot({ name: "Aldric" }, "prt_fild08", 150, 150)
  const brynn = new FakeBot({ name: "Brynn" }, "prt_fild08", 151, 150)
  const party = { name: "Hunters", members: new Map([[aldric.accountId, { accountId: aldric.accountId, name: "Aldric" }], [brynn.accountId, { accountId: brynn.accountId, name: "Brynn" }]]) }
  Object.assign(aldric, { party })
  Object.assign(brynn, { party })
  const run = await recordOver([aldric, brynn])
  const player = aldric.sees("Roadtwo", 152, 150)
  brynn.units.set(player, { id: player, kind: 0, name: "Roadtwo", position: { x: 152, y: 150 } })
  await run.recording.run("look")
  for (const bot of [aldric, brynn]) bot.event({ type: "entity", kind: 0, id: player, name: "Roadtwo", to: { x: 152, y: 150 } })
  const mob = 110000011
  for (const bot of [aldric, brynn]) {
    bot.units.set(mob, { id: mob, kind: 5, job, position: { x: 151, y: 151 } })
    bot.event({ type: "entity", kind: 5, id: mob, job, to: { x: 151, y: 151 }, hp: -1, maxHp: -1 })
  }
  aldric.event({ type: "attack", source: aldric.accountId, target: mob, damage: 900, attackMotion: 0 })
  aldric.event({ type: "health", id: mob, hp: 100, maxHp: 1000 })
  run.clock.pass(2000)
  // The player joins; both bots get the party packet at once. No look runs before the kill.
  for (const bot of [aldric, brynn]) bot.event({ type: "partyMember", name: "Hunters", member: { accountId: player, name: "Roadtwo", online: true, map: "prt_fild08" } })
  run.clock.pass(300)
  aldric.event({ type: "attack", source: player, target: mob, damage: 500, attackMotion: 0 })
  aldric.event({ type: "vanish", id: mob, reason: 1 })
  run.clock.pass(judgeAfter)
  await run.recording.run("tick")
  const kills = run.recording.status().kills
  assert.equal(kills.latest.length, 1)
  assert.deepEqual(/** @type {any} */ (kills.latest[0]).sides, [["party:Hunters", 1]], "the player's blow counted for the party")
  assert.equal(kills.taken, 0, "the player was in the party that did the work")
  await run.recording.stop()
})

test("5: a witness that signs out leaves its fights without one, so they are partial", async () => {
  const hunter = new FakeBot({ name: "Hunter" }, "prt_fild08", 150, 150)
  const run = await recordOver([hunter])
  await run.recording.run("look")
  const mob = 110000012
  hunter.units.set(mob, { id: mob, kind: 5, job, position: { x: 151, y: 150 } })
  hunter.event({ type: "entity", kind: 5, id: mob, job, to: { x: 151, y: 150 }, hp: -1, maxHp: -1 })
  hunter.event({ type: "attack", source: hunter.accountId, target: mob, damage: 300, attackMotion: 0 })
  hunter.session.idle = true
  await run.recording.run("look")
  const fight = run.recording.parts.tally.fight(map, mob)
  assert.ok(fight?.why.has("witnessChanged"), `why: ${[...(fight?.why ?? [])]}`)
  assert.equal(fight?.witness, undefined)
  await run.recording.stop()
})

test("3: party packets change a side at once, joins, full lists and leaves, and say when", async () => {
  const { createRegistry } = await import("../server/society/registry.mjs")
  const registry = createRegistry()
  const bot = { accountId: 2000000, username: "botaldric", name: "Aldric", party: "Hunters", map, at: undefined, level: 50, dead: false }
  registry.setWorld([bot], new Map([["Hunters", [{ accountId: 2000000, name: "Aldric" }]]]), 0)
  registry.seeName(2002003, "Roadtwo", 0)
  assert.deepEqual(registry.sideOf(2002003), { lone: "2002003/Roadtwo" })
  registry.partyPacket({ joined: { accountId: 2002003, party: "Hunters" } }, 100)
  assert.deepEqual([registry.sideOf(2002003), registry.sideChangedAt(2002003)], [{ party: "Hunters" }, 100])
  registry.partyPacket({ left: 2002003 }, 200)
  assert.deepEqual([registry.sideOf(2002003), registry.sideChangedAt(2002003)], [{ lone: "2002003/Roadtwo" }, 200])
  registry.partyPacket({ list: { party: "Hunters", members: [2000000, 2002003] } }, 300)
  assert.deepEqual(registry.sideOf(2002003), { party: "Hunters" })
  registry.partyPacket({ list: { party: "Hunters", members: [2000000] } }, 400)
  assert.deepEqual([registry.sideOf(2002003), registry.sideChangedAt(2002003)], [{ lone: "2002003/Roadtwo" }, 400])
  // A look that agrees changes nothing; one that disagrees notes the time.
  registry.setWorld([bot], new Map([["Hunters", [{ accountId: 2000000, name: "Aldric" }]]]), 500)
  assert.equal(registry.sideChangedAt(2002003), 400)
  registry.setWorld([bot], new Map([["Hunters", [{ accountId: 2000000, name: "Aldric" }, { accountId: 2002003, name: "Roadtwo" }]]]), 600)
  assert.equal(registry.sideChangedAt(2002003), 600)
})

test("1: a tick right after the death judges nothing yet, so a killing tick read late still counts", () => {
  // The player's swing is estimated to land before the death; the Storm Gust tick that really killed it landed on the
  // server before it too, but its packet was read 50 ms after the death, after the record's tick had run.
  const run = world()
  run.start()
  run.hit("knight", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("player", 5000, 9400, 10050)
  run.tally.died({ map, unit, job, at: { x: 1, y: 1 }, wall: 10100, play: 10100 })
  run.tally.prune(10100)
  assert.equal(run.records.length, 0, "not judged at the death")
  run.hit("solo", 600, 10150, 10150)
  run.tally.prune(10100 + judgeAfter)
  const [kill] = run.records
  assert.equal(kill.last, "unclear", "the tick read late lands within the margin after the player's swing")
  assert.equal(kill.taken, false)
})

test("4: a hit seen before any bot is in the fight is marked even when the HP packets after it would pass", () => {
  // The monster was known at full HP with its HP shown (a full \`entity\` packet), so that first packet is the fight's
  // first; the player's uncounted 40 is under the 5% later packets allow.
  const run = world({ knownHp: { hp: 1000, maxHp: 1000 } })
  run.tally.counts(map, unit, people.knight.id, people.player.id, 500, 40)
  run.tally.engage(map, unit, people.knight.id, 600)
  run.hit("knight", 900, 800, 1000)
  run.tally.hp(map, unit, 60, 1000, 1100)
  run.tally.prune(3000)
  assert.deepEqual([...(run.tally.fight(map, unit)?.why ?? [])], ["alreadyHurt"])
})

test("1: through the whole record, a ground spell's tick read after another bot saw the death is counted", async () => {
  const knight = new FakeBot({ name: "Knight" }, "prt_fild08", 150, 150)
  const wizard = new FakeBot({ name: "Wizard" }, "prt_fild08", 152, 150)
  const scout = new FakeBot({ name: "Scout" }, "prt_fild08", 149, 150)
  const run = await recordOver([knight, wizard, scout])
  const mob = 110000013
  for (const bot of [knight, wizard, scout]) {
    bot.units.set(mob, { id: mob, kind: 5, job, position: { x: 151, y: 150 } })
    bot.event({ type: "entity", kind: 5, id: mob, job, to: { x: 151, y: 150 }, hp: -1, maxHp: -1 })
  }
  // The knight hit first: it is the witness, and counts the wizard's ground spell.
  knight.event({ type: "attack", source: knight.accountId, target: mob, damage: 600, attackMotion: 0 })
  knight.event({ type: "health", id: mob, hp: 400, maxHp: 1000 })
  wizard.event({ type: "skillUnit", id: 7770013, creator: wizard.accountId })
  run.clock.pass(2000)
  // The scout's connection reads the death first; the knight's reads the Storm Gust tick that killed it, then the death.
  scout.event({ type: "vanish", id: mob, reason: 1 })
  run.clock.pass(50)
  knight.event({ type: "attack", source: 7770013, target: mob, damage: 700, attackMotion: 0 })
  knight.event({ type: "vanish", id: mob, reason: 1 })
  run.clock.pass(judgeAfter)
  await run.recording.run("tick")
  const [judgement] = /** @type {any[]} */ (run.recording.status().kills.latest)
  assert.deepEqual(judgement.sides, [["bot:bot_knight", 0.6], ["bot:bot_wizard", 0.4]], "the wizard's tick is in, capped at the 400 left")
  await run.recording.stop()
})

test("4: a hit seen after the witness left, before another bot takes over, is the witness change's, not already hurt", () => {
  const run = world({ knownHp: { hp: 1000, maxHp: 1000 } })
  run.tally.engage(map, unit, people.knight.id, 600)
  run.hit("knight", 300, 800, 1000)
  run.tally.observerLeft(people.knight.id, "died")
  run.tally.counts(map, unit, people.priest.id, people.player.id, 1200, 40)
  assert.deepEqual([...(run.tally.fight(map, unit)?.why ?? [])], ["witnessChanged"])
})

// The second round of the review (re-review of 65221986): each case fails on that commit.

test("second round 1: a stall puts the HP packet a swing caused ahead of the swing; the bot's real killing blow, later, keeps it unclear", () => {
  // The re-review's probe: the party did 9,300 of 10,000. After a stall longer than the player's attackMotion, the HP
  // packet from the player's own swing (300 left) is read 2 ms before the swing's attack packet; the priest's real
  // killing blow lands 578 ms after the swing's estimated landing, past the half second.
  for (const withHpZero of [true, false]) {
    const run = world()
    run.start(10000)
    run.hit("knight", 9300, -3500, -3000)
    run.tally.hp(map, unit, 700, 10000, -3000)
    run.tally.hp(map, unit, 300, 10000, 520)
    run.hit("player", 400, 522, 1022)
    run.hit("priest", 1000, 1100, 1600)
    if (withHpZero) run.tally.hp(map, unit, 0, 10000, 1600)
    run.die(1600)
    const kill = run.records[0]
    assert.notEqual(kill?.taken, true, `with the HP-0 packet: ${withHpZero}`)
    assert.equal(kill?.last ?? "unclear", "unclear")
  }
})

test("second round 1: no certain last hit with a stall of the event loop in the fight's last seconds", () => {
  // Every other condition of a taken kill holds; the event loop was held from 9.2 s to 9.6 s.
  const run = world({ stalls: [[9200, 9600]] })
  run.start()
  run.hit("knight", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("player", 5000, 9700, 9900)
  run.die(10000)
  assert.deepEqual([run.records[0].last, run.records[0].taken], ["unclear", false])
  // The same with the stall long before: taken.
  const calm = world({ stalls: [[1000, 1400]] })
  calm.start()
  calm.hit("knight", 900, 4800, 5000)
  calm.tally.hp(map, unit, 100, 1000, 5050)
  calm.hit("player", 5000, 9700, 9900)
  calm.die(10000)
  assert.equal(calm.records[0].taken, true)
})

test("second round 1: the record watches the event loop and reports a stall", async () => {
  const folder = tempRoot()
  mkdirSync(path.join(folder, ".bifrost", "world", "society"), { recursive: true })
  writeFileSync(path.join(folder, ".bifrost", "world", "society", "road.json"), JSON.stringify({ record: true }))
  const recording = await startRecording({ bots: [], root: folder, playNow: () => Date.now(), held: () => true, timers: true, groundData: { spots: [{ map: "prt_fild08" }] } })
  await new Promise(done => setTimeout(done, 250))
  const until = performance.now() + 450
  while (performance.now() < until) { /* hold the event loop */ }
  await new Promise(done => setTimeout(done, 250))
  const stalls = /** @type {any} */ (recording.status()).stalls
  await recording.stop()
  assert.ok(stalls?.count >= 1 && stalls.longest >= 300, JSON.stringify(stalls))
})

test("second round 2: every player outside the bots' sides counts together for the taker's share", () => {
  // A lone bot did 55%; two players, possibly in one party bots can't see, did 35% and 10%; the 10% took the last hit.
  const run = world()
  run.start()
  run.hit("solo", 550, 4800, 5000)
  run.hit("rider", 350, 5800, 6000)
  run.tally.hp(map, unit, 100, 1000, 6050)
  run.hit("player", 100, 9300, 9500)
  run.die(10000)
  const kill = run.records[0]
  assert.deepEqual(kill?.last, people.player.person, "the last hit is clear; only the share test decides")
  assert.equal(kill?.taken, false, "the players together had 45%")
})

test("second round 3: a respawn under the same id closes the dead monster's fight to the new one's hits", () => {
  const run = world()
  run.start()
  run.hit("knight", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("player", 5000, 9700, 9900)
  run.tally.died({ map, unit, job, at: { x: 1, y: 1 }, wall: 10000, play: 10000 })
  // The monster respawns 1 s after its death, under its id, and the priest hits the new one before the judgement.
  const respawned = /** @type {any} */ (run.tally)
  respawned.seen?.(map, unit)
  run.tally.engage(map, unit, people.knight.id, 10850)
  run.hit("priest", 700, 10900, 11000)
  run.tally.prune(10000 + judgeAfter)
  const kill = run.records[0]
  assert.deepEqual(kill.shares.sides.map((/** @type {any} */ entry) => entry.share), [0.9, 0.1], "the new monster's hit isn't in the dead one's shares")
  assert.equal(kill.taken, true)
  assert.equal(run.tally.fight(map, unit)?.counted, 700, "the respawn has a fight of its own")
})

test("second round 4: hits let go of the window while an HP packet waits make the fight partial (capped)", () => {
  // 10,000 of 100,000 dealt by the HP packet, only 4,000 counted: 6,000 missed. 600 hits that land after the packet
  // push 88 out of the window, and counted as landed they would hide the missed damage.
  const run = world()
  run.start(100000)
  run.hit("knight", 4000, 800, 1000)
  run.tally.hp(map, unit, 90000, 100000, 1100)
  for (let index = 0; index < 600; index++) run.hit("priest", 100, 1110 + index, 1500 + index)
  run.tally.prune(2500)
  assert.ok(run.tally.fight(map, unit)?.why.has("capped"), `why: ${[...(run.tally.fight(map, unit)?.why ?? [])]}`)
})

test("second round 3: through the whole record, a respawn's entity packet closes the dead monster's fight", async () => {
  const hunter = new FakeBot({ name: "Hunter" }, "prt_fild08", 150, 150)
  const run = await recordOver([hunter])
  await run.recording.run("look")
  const mob = 110000014
  hunter.units.set(mob, { id: mob, kind: 5, job, position: { x: 151, y: 150 } })
  hunter.event({ type: "entity", kind: 5, id: mob, job, to: { x: 151, y: 150 }, hp: -1, maxHp: -1 })
  hunter.event({ type: "attack", source: hunter.accountId, target: mob, damage: 1000, attackMotion: 0 })
  hunter.event({ type: "vanish", id: mob, reason: 1 })
  // A second later it respawns under its id, and the hunter hits the new one before the judgement.
  run.clock.pass(judgeAfter - 1)
  hunter.event({ type: "entity", kind: 5, id: mob, job, to: { x: 160, y: 150 }, hp: -1, maxHp: -1 })
  hunter.event({ type: "attack", source: hunter.accountId, target: mob, damage: 250, attackMotion: 0 })
  const fight = run.recording.parts.tally.fight(map, mob)
  assert.equal(fight?.death, undefined, "the new monster's fight")
  assert.equal(fight?.counted, 250)
  await run.recording.stop()
})

test("second round 2: a bot's last hit on a monster a lone player did most of is no kill taken: D must be a known party or bot", () => {
  // With the players' shares pooled, a player taking from a player can't pass the share test; a bot taking from one
  // still could, and only the rule on D stops it.
  const run = world()
  run.start()
  run.hit("player", 900, 4800, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("solo", 5000, 9700, 9900)
  run.die(10000)
  const kill = run.records[0]
  assert.deepEqual(kill.last, people.solo.person)
  assert.equal(kill.taken, false)
})
