// @ts-check
// The fork's living world, spec 07 phase A2: the kill judgement (addons/atelier/server/society/tally.mjs). These records drive
// lines that blame real players, so a false `taken` is the worst defect; every rule has a case that fails on a
// version that skips or loosens it.
import assert from "node:assert/strict"
import test from "node:test"
import { createTally, judgeAfter } from "../server/society/tally.mjs"

const map = "prt_fild08"
const unit = 9001
const job = 1023
const mvpJob = 1039
/** Who's who: a bot party (two bots), a lone player, and a bot of its own. */
const people = {
  knight: { id: 2000000, person: { bot: "botaldric" }, side: { party: "Hunters" }, sideKey: "party:Hunters", personKey: "bot:botaldric" },
  priest: { id: 2000001, person: { bot: "botbrynn" }, side: { party: "Hunters" }, sideKey: "party:Hunters", personKey: "bot:botbrynn" },
  player: { id: 2002003, person: { player: "2002003/Heimdall" }, side: { lone: "2002003/Heimdall" }, sideKey: "lone:2002003/Heimdall", personKey: "player:2002003/Heimdall" },
  solo: { id: 2000007, person: { bot: "bothestia" }, side: { bot: "bothestia" }, sideKey: "bot:bothestia", personKey: "bot:bothestia" },
  stranger: { id: 2009999, person: { player: "2009999/Other" }, side: { lone: "2009999/Other" }, sideKey: "lone:2009999/Other", personKey: "player:2009999/Other" },
}
/** @typedef {keyof typeof people} Who */
const byId = new Map(Object.values(people).map(entry => [entry.id, entry]))
const homunculus = 3500001

/**
 * A tally where the given bots count their own hits; `knight` is the witness of every fight by default.
 * @param {{ countsOwn?: number[], knownHp?: { hp: number, maxHp: number } }} [options]
 */
function world({ countsOwn = [], knownHp } = {}) {
  /** @type {Record<string, any>[]} */
  const records = []
  let next = 0
  const tally = createTally({
    isBoss: id => id === mvpJob,
    monsterRef: (_, id) => ({ mob: job, unit: id, seen: 5 }),
    personOf: id => byId.get(id)?.person,
    emit: record => void records.push(record),
    newId: () => `k${next++}`,
    countsOwn: id => countsOwn.includes(id),
    knownHp: () => knownHp,
  })
  /** @param {Who | "other"} who */
  const sourceOf = who => who === "other" ? /** @type {const} */ ({ kind: "other" }) : { kind: /** @type {const} */ ("person"), ...people[who], accountId: people[who].id }
  /** A hit counted by the witness (the knight). @param {Who | "other"} who @param {number} damage @param {number} land @param {number} [observer] */
  const hit = (who, damage, land, observer = people.knight.id) => tally.hit({
    map, unit, observer, sourceId: who === "other" ? homunculus : people[who].id, sourceOf: () => sourceOf(who), damage, wall: land - 200, land,
  })
  const start = (/** @type {number} */ maxHp = 1000) => {
    tally.engage(map, unit, people.knight.id, 0)
    tally.hp(map, unit, maxHp, maxHp, 1)
  }
  // A death is judged `judgeAfter` later, so hits read late through other connections are in.
  const die = (/** @type {number} */ wall, /** @type {number} */ mob = job) => {
    tally.died({ map, unit, job: mob, at: { x: 1, y: 1 }, wall, play: wall })
    return tally.prune(wall + judgeAfter).at(-1)
  }
  return { tally, records, hit, start, die }
}

/**
 * The plain case of a taken kill: the knight's party does 900 of 1,000, then the player, alone, lands the killing
 * blow 2 seconds after the party's last hit and just before the death.
 * @param {Partial<{ partyFirst: number, partyLast: number, killer: Who | "other", killDamage: number, killLand: number, death: number, partyDamage: number, playerScratch: number }>} [change]
 */
function takenCase(change = {}) {
  const { partyFirst = 5000, partyLast = 8000, killer = "player", killDamage = 5000, killLand = 9900, death = 10000, partyDamage = 900, playerScratch = 0 } = change
  const run = world()
  run.start()
  if (playerScratch) run.hit("player", playerScratch, 1000)
  run.hit("knight", partyDamage / 2, partyFirst)
  run.hit("priest", partyDamage / 2, partyLast)
  run.tally.hp(map, unit, 1000 - partyDamage - playerScratch, 1000, partyLast + 50)
  run.hit(killer, killDamage, killLand)
  const judged = run.die(death)
  return { ...run, judged, record: run.records[0] }
}

test("a kill taken: the player finishes a monster the bot party did 90% of", () => {
  const { record } = takenCase()
  assert.equal(record.taken, true)
  assert.deepEqual(record.last, people.player.person)
  assert.deepEqual(record.topSide, { party: "Hunters" })
  assert.equal(record.partial, false)
})

test("the killing hit counts only up to the HP left, so overkill doesn't shift the shares", () => {
  const { record } = takenCase()
  const player = record.shares.sides.find((/** @type {any} */ entry) => "lone" in entry.side)
  assert.equal(player.share, 0.1, "the 5,000 blow counts as the 100 HP it took; uncapped it would be 85% and the kill no longer taken")
  // And the HP packet that comes with the killing blow (HP 0) is not the one read.
  const run = world()
  run.start()
  run.hit("knight", 900, 5000)
  run.tally.hp(map, unit, 100, 1000, 5050)
  run.hit("player", 5000, 9900)
  run.tally.hp(map, unit, 0, 1000, 9950)
  run.die(10000)
  assert.equal(run.records[0].last.player, "2002003/Heimdall", "the last hit reached the 100 HP left")
})

test("partial: a monster first seen already hurt, by its entity or by its first HP packet", () => {
  const seen = world({ knownHp: { hp: 600, maxHp: 1000 } })
  seen.tally.engage(map, unit, people.knight.id, 0)
  seen.hit("knight", 300, 1000)
  seen.hit("player", 400, 2000)
  seen.die(2100)
  assert.equal(seen.records[0].partial, true)
  assert.deepEqual(seen.records[0].partialWhy, ["alreadyHurt"])

  const packet = world()
  packet.tally.engage(map, unit, people.knight.id, 0)
  packet.hit("knight", 100, 1000)
  packet.tally.hp(map, unit, 800, 1000, 1100)
  packet.tally.prune(9000)
  assert.deepEqual([...(packet.tally.fight(map, unit)?.why ?? [])], ["alreadyHurt"], "800 + 100 counted is below 1,000")

  const whole = world()
  whole.tally.engage(map, unit, people.knight.id, 0)
  whole.hit("knight", 100, 1000)
  whole.tally.hp(map, unit, 900, 1000, 1100)
  whole.tally.prune(9000)
  assert.deepEqual([...(whole.tally.fight(map, unit)?.why ?? [])], [], "900 + 100 counted is the whole")
})

test("partial: HP falls more than 5% of its maximum faster than the hits counted", () => {
  const fast = world()
  fast.start()
  fast.hit("knight", 100, 1000)
  fast.tally.hp(map, unit, 840, 1000, 1100)
  fast.tally.prune(9000)
  assert.deepEqual([...(fast.tally.fight(map, unit)?.why ?? [])], ["hitsMissed"], "60 unaccounted for is over 5%")
  const close = world()
  close.start()
  close.hit("knight", 100, 1000)
  close.tally.hp(map, unit, 860, 1000, 1100)
  close.tally.prune(9000)
  assert.deepEqual([...(close.tally.fight(map, unit)?.why ?? [])], [], "40 is within it")
})

test("partial: the witness changed, other dealt over 10%, the monster healed over 10%, or its maximum was never known", () => {
  const lost = world()
  lost.start()
  lost.tally.lost(map, unit, people.knight.id)
  lost.tally.lost(map, unit, people.priest.id)
  assert.deepEqual([...(lost.tally.fight(map, unit)?.why ?? [])], ["witnessChanged"], "only the witness losing sight counts")
  const left = world()
  left.start()
  left.tally.observerLeft(people.knight.id)
  assert.deepEqual([...(left.tally.fight(map, unit)?.why ?? [])], ["witnessChanged"])

  const other = world()
  other.start()
  other.hit("knight", 400, 1000)
  other.hit("other", 120, 1100)
  other.hit("player", 480, 1200)
  other.hit("knight", 1, 1200)
  other.die(1300)
  assert.ok(other.records.length === 0 || other.records[0].partialWhy.includes("otherDealt"))
  assert.equal(other.tally.tally().plain + other.tally.tally().kills, 1)

  const healed = world()
  healed.start()
  healed.hit("knight", 500, 1000)
  healed.tally.hit({ map, unit, observer: people.knight.id, sourceId: unit, sourceOf: () => ({ kind: "other" }), damage: -150, wall: 1100, land: 1100 })
  healed.hit("player", 650, 1500)
  healed.die(1600)
  assert.ok(healed.records[0].partialWhy.includes("healed"))

  const blind = world()
  blind.tally.engage(map, unit, people.knight.id, 0)
  blind.hit("knight", 500, 1000)
  blind.hit("player", 500, 1500)
  blind.die(1600)
  assert.deepEqual(blind.records[0].partialWhy, ["maxHpUnknown"])
  assert.equal(blind.records[0].last, "unclear")
  assert.equal(blind.records[0].topSide, "unclear")
})

test("the last hit: landed within a second of the death, reached the HP left, no other side's hit in the 1.5 s before, a person", () => {
  assert.equal(takenCase({ partyLast: 6000, killLand: 8800, death: 10000 }).record.last, "unclear", "landed 1.2 s before the death")
  assert.deepEqual(takenCase({ partyLast: 6000, killLand: 9100, death: 10000 }).record.last, people.player.person, "0.9 s before is close enough")
  assert.equal(takenCase({ killDamage: 50 }).record.last, "unclear", "50 can't have taken the 100 HP left")
  assert.equal(takenCase({ partyLast: 8500 }).record.last, "unclear", "the party hit 1.4 s before it")
  assert.deepEqual(takenCase({ partyLast: 8350 }).record.last, people.player.person, "1.55 s before is quiet enough")
  // A homunculus's blow: the fight isn't contested, so there is no record, and the judgement names nobody.
  const homunculus = takenCase({ killer: "other" })
  assert.equal(homunculus.judged?.last, "unclear", "side L is always a person, never other")
  assert.equal(homunculus.judged?.taken, false)
})

test("a partial fight names no last hit even when every other condition holds", () => {
  const run = world()
  run.start()
  run.hit("knight", 450, 5000)
  run.hit("priest", 450, 8000)
  run.tally.hp(map, unit, 100, 1000, 8050)
  run.tally.lost(map, unit, people.knight.id)
  run.hit("player", 5000, 9900, people.player.id)
  run.die(10000)
  assert.deepEqual([run.records[0].partial, run.records[0].last, run.records[0].taken], [true, "unclear", false])
})

test("the most damage, by side and by person, needs 1.25 times the next", () => {
  const close = world()
  close.start()
  close.hit("solo", 550, 1000)
  close.hit("player", 450, 3000)
  close.die(3100)
  assert.equal(close.records[0].topSide, "unclear", "550 to 450 is 1.22 times")
  const clear = world()
  clear.start()
  clear.hit("solo", 560, 1000)
  clear.hit("player", 440, 3000)
  clear.die(3100)
  assert.deepEqual(clear.records[0].topSide, { bot: "bothestia" })
  // Inside a side: the party has the most, but neither of its two bots alone is 1.25 times the other.
  const { record } = takenCase()
  assert.deepEqual(record.topSide, { party: "Hunters" })
  assert.equal(record.topPerson, "unclear")
})

test("taken needs every condition; each failing alone leaves it untaken", () => {
  assert.equal(takenCase().record.taken, true)
  assert.equal(takenCase({ killLand: 8800 }).record.taken, false, "no clear last hit")
  assert.equal(takenCase({ partyDamage: 300, playerScratch: 0 }).record.taken, false, "the party's share is under half")
  assert.equal(takenCase({ playerScratch: 100, partyDamage: 800 }).record.taken, false, "the player's own share is 20%, not under it")
  assert.equal(takenCase({ partyFirst: 3000, partyLast: 4000 }).record.taken, false, "the party's last hit was 6 s before the death")
  assert.equal(takenCase({ partyFirst: 3000, partyLast: 5000 }).record.taken, true, "5 s before is still at it")
  // The side that did the work has the most but under half: not taken.
  const thin = world()
  thin.start()
  thin.hit("knight", 480, 5000)
  thin.hit("solo", 350, 7000)
  thin.tally.hp(map, unit, 170, 1000, 7050)
  thin.hit("player", 70, 8000)
  thin.tally.hp(map, unit, 100, 1000, 8050)
  thin.hit("player", 5000, 9900)
  thin.die(10000)
  assert.deepEqual(thin.records[0].shares.sides.map((/** @type {any} */ entry) => entry.share), [0.48, 0.35, 0.17])
  assert.deepEqual(thin.records[0].topSide, { party: "Hunters" })
  assert.equal(thin.records[0].taken, false, "48% did the most, but not half")
  // The side that did the work must be a known party or a bot: a lone player's side could include the killer.
  const lone = world()
  lone.start()
  lone.hit("stranger", 900, 5000)
  lone.tally.hp(map, unit, 100, 1000, 5050)
  lone.hit("player", 5000, 9900)
  lone.die(10000)
  assert.deepEqual(lone.records[0].topSide, { lone: "2009999/Other" })
  assert.equal(lone.records[0].taken, false)
  // A partial record is never taken.
  const hurt = world({ knownHp: { hp: 990, maxHp: 1000 } })
  hurt.tally.engage(map, unit, people.knight.id, 0)
  hurt.hit("knight", 450, 5000)
  hurt.hit("priest", 440, 8000)
  hurt.tally.hp(map, unit, 100, 1000, 8050)
  hurt.hit("player", 5000, 9900)
  hurt.die(10000)
  assert.equal(hurt.records[0].taken, false)
})

test("a bot one-shotting a monster the player scratched: the killing blow counted, and nothing taken from the player", () => {
  const run = world()
  run.start()
  run.hit("player", 100, 1000)
  run.tally.hp(map, unit, 900, 1000, 1050)
  run.hit("solo", 6000, 4000)
  run.die(4100)
  const [record] = run.records
  assert.deepEqual(record.last, people.solo.person)
  assert.deepEqual(record.topSide, { bot: "bothestia" })
  assert.equal(record.taken, false)
  assert.deepEqual(record.shares.sides.map((/** @type {any} */ entry) => entry.share), [0.9, 0.1], "the 6,000 blow counts as the 900 left; uncapped, the scratch would be 2%")
})

test("which hits count: a bot's own always; others' only by the witness, and never a bot's that counts its own", () => {
  const run = world({ countsOwn: [people.priest.id] })
  run.start()
  run.hit("priest", 100, 1000, people.priest.id)
  run.hit("priest", 100, 1000, people.knight.id)
  run.hit("player", 50, 1100, people.priest.id)
  run.hit("player", 50, 1100, people.knight.id)
  assert.equal(run.tally.fight(map, unit)?.counted, 150, "the priest's 100 once, the player's 50 once, by the witness")
})

test("kill records: a boss, or a contested fight; a plain kill is only counted", () => {
  const plain = world()
  plain.start()
  plain.hit("knight", 1000, 1000)
  plain.die(1100)
  assert.equal(plain.records.length, 0)
  assert.equal(plain.tally.tally().plain, 1)
  const boss = world()
  boss.start(50000)
  boss.hit("knight", 50000, 1000)
  boss.die(1100, mvpJob)
  assert.deepEqual([boss.records.length, boss.records[0].boss, boss.records[0].contested], [1, true, false])
  // 4% that isn't the last hit is no contest; the same 4% as a clear last hit is the steal item 9 records.
  const slight = world()
  slight.start()
  slight.hit("player", 40, 1000)
  slight.hit("knight", 960, 3000)
  slight.die(3100)
  assert.equal(slight.records.length, 0, "4% isn't a contest")
})

test("the MVP banner names the winner of the boss that dies within 10 s after it, and only that one", () => {
  const run = world()
  run.start(50000)
  run.hit("knight", 50000, 1000)
  run.tally.banner(map, people.knight.id, 1000)
  run.die(1250, mvpJob)
  assert.deepEqual(run.records[0].mvp, people.knight.person)
  const late = world()
  late.start(50000)
  late.hit("knight", 50000, 1000)
  late.tally.banner(map, people.knight.id, 1000)
  late.die(12000, mvpJob)
  assert.equal(late.records[0].mvp, null, "a banner 11 s before")
  const after = world()
  after.start(50000)
  after.hit("knight", 50000, 1000)
  after.tally.died({ map, unit, job: mvpJob, at: { x: 1, y: 1 }, wall: 1250, play: 1250 })
  after.tally.banner(map, people.knight.id, 1300)
  after.tally.prune(1250 + judgeAfter)
  assert.equal(after.records[0].mvp, null, "a banner after the death belongs to no kill")
})

test("a forgotten player is struck from an open fight before any kill names them", () => {
  const run = world()
  run.start()
  run.hit("knight", 500, 1000)
  run.hit("player", 500, 2000)
  run.tally.forget("2002003/Heimdall")
  run.die(2100)
  assert.ok(!JSON.stringify(run.records).includes("Heimdall"))
})

test("HP packets that lag the counted hits are not missed hits: a Draco Egg as the test world sent it", () => {
  // Measured on 2026-12-12: three bots of one party; each hit is counted when its attack packet comes, and the HP
  // packet comes when the damage lands, its attackMotion later (times in ms within the minute).
  const run = world()
  run.tally.engage(map, unit, people.knight.id, 81000)
  run.tally.hp(map, unit, 9822, 9822, 81000)
  /** @param {Who} who @param {number} damage @param {number} at @param {number} land */
  const hit = (who, damage, at, land) => run.tally.hit({ map, unit, observer: people[who].id, sourceId: people[who].id, sourceOf: () => ({ kind: /** @type {const} */ ("person"), ...people[who] }), damage, wall: at, land })
  hit("knight", 262, 81683, 82195)
  hit("knight", 262, 82609, 83121)
  hit("priest", 1048, 83149, 83601)
  hit("priest", 2458, 83375, 83622)
  run.tally.hp(map, unit, 5792, 9822, 83650)
  hit("priest", 2622, 86121, 86368)
  hit("priest", 2478, 86121, 86368)
  hit("knight", 963, 86183, 86635)
  hit("knight", 755, 86183, 86635)
  run.tally.hp(map, unit, 3314, 9822, 86370)
  run.tally.hp(map, unit, 692, 9822, 86372)
  run.tally.hp(map, unit, 0, 9822, 86640)
  const judged = run.die(86873)
  assert.equal(judged?.partial, false)
})

test("an HP drop is matched against the hits that had landed by then, not those only sent", () => {
  // 300 damage the bots never saw lands at 1,050; the bots' own 300 is sent at 1,000 but lands only at 1,500.
  const run = world()
  run.start()
  run.tally.hit({ map, unit, observer: people.knight.id, sourceId: people.knight.id, sourceOf: () => ({ kind: /** @type {const} */ ("person"), ...people.knight }), damage: 300, wall: 1000, land: 1500 })
  run.tally.hp(map, unit, 700, 1000, 1100)
  run.tally.prune(9000)
  assert.deepEqual([...(run.tally.fight(map, unit)?.why ?? [])], ["hitsMissed"])
})

test("a player who fought as a member of the side that did the work, then left it and finished the monster, took nothing", () => {
  const run = world()
  run.start()
  run.hit("knight", 500, 5000)
  // The player's own hits while in the knight's party count to the party.
  run.tally.hit({ map, unit, observer: people.knight.id, sourceId: people.player.id, sourceOf: () => ({ kind: /** @type {const} */ ("person"), ...people.player, side: people.knight.side, sideKey: people.knight.sideKey }), damage: 400, wall: 6000, land: 6200 })
  run.tally.hp(map, unit, 100, 1000, 6300)
  run.hit("player", 5000, 9900)
  run.die(10000)
  assert.deepEqual(run.records[0].last, people.player.person)
  assert.equal(run.records[0].taken, false)
})

test("a blow that sends two packets: the first that brings HP to 0 is the killing hit, and its twin counts for nothing", () => {
  // Measured on 2026-12-12: the character's Bowling Bash on a Breeze with 1,499 HP left came as two packets of 3,819.
  const run = world()
  run.start(5099)
  run.hit("solo", 3600, 5000)
  run.tally.hp(map, unit, 1499, 5099, 5100)
  run.hit("player", 3819, 9800)
  run.hit("player", 3819, 9800)
  run.die(10000)
  const player = run.records[0].shares.sides.find((/** @type {any} */ entry) => "lone" in entry.side)
  assert.equal(player.share, 0.294, "1,499 of 5,099, not 7,638")
  assert.deepEqual(run.records[0].last, people.player.person)
})

test("a person whose side changed in the fight: each share keeps its own side's name", () => {
  // Measured on 2026-12-12: Kaelin hit as a member of the character's party, then left it when the character did.
  const run = world()
  run.start(5099)
  run.hit("priest", 2000, 1000)
  run.tally.hit({ map, unit, observer: people.knight.id, sourceId: people.priest.id, sourceOf: () => ({ kind: /** @type {const} */ ("person"), ...people.priest, side: { bot: "botbrynn" }, sideKey: "bot:botbrynn" }), damage: 400, wall: 2000, land: 2200 })
  run.hit("player", 3000, 3000)
  run.die(3100)
  assert.deepEqual(run.records[0].shares.sides.map((/** @type {any} */ entry) => entry.side), [{ lone: "2002003/Heimdall" }, { party: "Hunters" }, { bot: "botbrynn" }])
})

test("a monster seen at full HP and killed in one blow: the blow counts as its HP, and the last hit is clear", () => {
  // rAthena puts HP in a monster's entity packet only while it is hurt; the only HP packet is the one that says 0.
  const run = world({ knownHp: /** @type {any} */ ({ hp: undefined, maxHp: undefined, unhurtAt: 500 }) })
  run.tally.engage(map, unit, people.knight.id, 600)
  run.hit("player", 300, 1000)
  run.hit("solo", 6000, 3000)
  run.tally.hp(map, unit, 0, 5099, 3050)
  run.die(3100)
  const [record] = run.records
  assert.deepEqual(record.last, people.solo.person)
  assert.deepEqual(record.shares.sides.map((/** @type {any} */ entry) => entry.share), [0.941, 0.059], "4,799 of the 6,000 blow counted, not all of it")
  assert.equal(record.taken, false)
  assert.equal(record.partial, false)
})

test("fights are kept by the monster's id with its map checked: the same id on another map is a new monster, never added to the old fight", () => {
  // rAthena gives an id to one live monster at a time across the map server, so the same id on another map means the
  // first monster is gone (dead, or moved by a script).
  const run = world()
  run.start()
  run.hit("knight", 400, 1000)
  // A death, HP packet or departure under that id on another map, before anything is fought there, touches nothing.
  assert.equal(run.tally.died({ map: "prt_fild01", unit, job, at: { x: 1, y: 1 }, wall: 1050, play: 1050 }), undefined)
  run.tally.hp("prt_fild01", unit, 1, 1000, 1060)
  run.tally.lost("prt_fild01", unit, people.knight.id)
  const first = run.tally.fight(map, unit)
  if (!first) return assert.fail("the fight on the first map is still open")
  assert.equal(first.counted, 400)
  assert.equal(first.witness, people.knight.id)
  assert.deepEqual([...first.why], [])
  // A hit there opens a fight of its own, which starts from nothing.
  run.tally.hit({ map: "prt_fild01", unit, observer: people.solo.id, sourceId: people.solo.id, sourceOf: () => ({ kind: "person", ...people.solo }), damage: 50, wall: 1100, land: 1100 })
  const second = run.tally.fight("prt_fild01", unit)
  if (!second) return assert.fail("the hit on the other map opened a fight")
  assert.equal(second.counted, 50)
  assert.equal(second.witness, people.solo.id)
  assert.equal(run.tally.fight(map, unit), undefined, "the first monster's fight is not looked up under the other map")
})

test("only the bot that counts a hit is asked to build it: its own, or the witness's for anyone but a bot that counts its own", () => {
  const run = world({ countsOwn: [people.priest.id] })
  run.start()
  assert.equal(run.tally.counts(map, unit, people.priest.id, people.priest.id, 10), true, "a bot's own hit")
  assert.equal(run.tally.counts(map, unit, people.knight.id, people.player.id, 10), true, "the witness, for a player")
  assert.equal(run.tally.counts(map, unit, people.knight.id, people.priest.id, 10), false, "the witness, for a bot that counts its own")
  assert.equal(run.tally.counts(map, unit, people.solo.id, people.player.id, 10), false, "a bot that isn't the witness")
})
