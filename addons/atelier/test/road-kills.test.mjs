// @ts-check
// The fork's living world, spec 07 phase A2: kills through the whole record (record.mjs, witness.mjs, tally.mjs) over
// stand-ins for his bots: who the witness is, ground spells counted to their casters, a bot's own homunculus to the
// bot, another's to `other`, and the kill record written with its MVP banner.
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { dayOf, parseLines } from "../server/society/eventlog.mjs"
import { startRecording } from "../server/society/record.mjs"
import { judgeAfter } from "../server/society/tally.mjs"
import { FakeBot, handClock, tempRoot } from "./society-fakes.mjs"

/** A record over the given bots on prt_fild08, with a hand clock. @param {any[]} bots */
async function recordOver(bots) {
  const folder = tempRoot()
  mkdirSync(path.join(folder, ".bifrost", "world", "society"), { recursive: true })
  writeFileSync(path.join(folder, ".bifrost", "world", "society", "road.json"), JSON.stringify({ record: true }))
  const clock = handClock()
  const recording = await startRecording({ bots, root: folder, playNow: () => clock.now(), held: () => true, timers: false, wall: clock.now, groundData: { spots: [{ map: "prt_fild08" }] } })
  const records = () => ["players", "bots"].flatMap(name => {
    const file = path.join(folder, ".bifrost", "world", "society", "events", name, `${dayOf(clock.now())}.jsonl`)
    return existsSync(file) ? parseLines(readFileSync(file, "utf8")) : []
  })
  return { clock, recording, records }
}

/** A death is judged a second later, on the record's tick; then the day files are written. @param {{ clock: ReturnType<typeof handClock>, recording: any }} run */
async function judged(run) {
  run.clock.pass(judgeAfter)
  await run.recording.run("tick")
  await run.recording.run("flush")
}

/** A monster in sight of a bot, and its HP. @param {FakeBot} bot @param {number} id @param {number} job @param {number} hp @param {number} maxHp */
function monster(bot, id, job, hp, maxHp) {
  bot.units.set(id, { id, kind: 5, job, position: { x: 151, y: 150 } })
  bot.event({ type: "entity", kind: 5, id, job, to: { x: 151, y: 150 }, hp, maxHp })
}

test("the bot a monster hits is its witness; a ground spell counts to its caster, a bot's homunculus to the bot", async () => {
  const wizard = new FakeBot({ name: "Wizard" }, "prt_fild08", 150, 150)
  const keeper = new FakeBot({ name: "Keeper" }, "prt_fild08", 152, 150)
  Object.assign(keeper, { homun: { gid: 5550001 } })
  const run = await recordOver([wizard, keeper])
  const mob = 110000001
  monster(wizard, mob, 1023, 1000, 1000)
  monster(keeper, mob, 1023, 1000, 1000)
  wizard.event({ type: "attack", source: mob, target: wizard.accountId, damage: 50, attackMotion: 500 })
  // A Storm Gust's unit hits: the wizard made it.
  wizard.event({ type: "skillUnit", id: 7770001, creator: wizard.accountId })
  wizard.event({ type: "attack", source: 7770001, target: mob, damage: 600, attackMotion: 0 })
  keeper.event({ type: "attack", source: 7770001, target: mob, damage: 600, attackMotion: 0 })
  wizard.event({ type: "health", id: mob, hp: 400, maxHp: 1000 })
  // The keeper's homunculus, seen by both; the wizard is the witness and counts it once, to the keeper.
  keeper.units.set(5550001, { id: 5550001, kind: 8, position: { x: 152, y: 151 } })
  wizard.units.set(5550001, { id: 5550001, kind: 8, position: { x: 152, y: 151 } })
  run.clock.pass(3000)
  wizard.event({ type: "attack", source: 5550001, target: mob, damage: 100, attackMotion: 0 })
  keeper.event({ type: "attack", source: 5550001, target: mob, damage: 100, attackMotion: 0 })
  wizard.event({ type: "health", id: mob, hp: 300, maxHp: 1000 })
  run.clock.pass(2000)
  wizard.event({ type: "attack", source: 7770001, target: mob, damage: 600, attackMotion: 0 })
  wizard.event({ type: "vanish", id: mob, reason: 1 })
  keeper.event({ type: "vanish", id: mob, reason: 1 })
  await judged(run)
  const kills = run.records().filter(record => record.kind === "kill")
  assert.equal(kills.length, 1, "one record, though both bots saw the death")
  const [kill] = kills
  assert.deepEqual(kill.shares.people.map((/** @type {any} */ entry) => [entry.who.bot, entry.share]), [["bot_wizard", 0.9], ["bot_keeper", 0.1]])
  assert.deepEqual(kill.last, { bot: "bot_wizard" })
  assert.equal(kill.partial, false)
  await run.recording.stop()
})

test("another's homunculus is other, and over a tenth of the damage makes the fight partial", async () => {
  const hunter = new FakeBot({ name: "Hunter" }, "prt_fild08", 150, 150)
  const run = await recordOver([hunter])
  const mob = 110000002
  monster(hunter, mob, 1023, 1000, 1000)
  hunter.units.set(6660001, { id: 6660001, kind: 8, position: { x: 152, y: 151 } })
  const player = hunter.sees("Somebody", 153, 150)
  hunter.event({ type: "entity", kind: 0, id: player, name: "Somebody", to: { x: 153, y: 150 } })
  hunter.event({ type: "attack", source: hunter.accountId, target: mob, damage: 500, attackMotion: 0 })
  hunter.event({ type: "attack", source: 6660001, target: mob, damage: 200, attackMotion: 0 })
  hunter.event({ type: "health", id: mob, hp: 300, maxHp: 1000 })
  run.clock.pass(2000)
  hunter.event({ type: "attack", source: player, target: mob, damage: 300, attackMotion: 0 })
  hunter.event({ type: "vanish", id: mob, reason: 1 })
  await judged(run)
  const [kill] = run.records().filter(record => record.kind === "kill")
  assert.equal(kill.partial, true)
  assert.ok(kill.partialWhy.includes("otherDealt"))
  assert.equal(kill.last, "unclear")
  assert.equal(kill.taken, false)
  await run.recording.stop()
})

test("an MVP's kill carries the banner's winner, matched to the boss that dies just after it", async () => {
  const lord = new FakeBot({ name: "Lord" }, "prt_fild08", 150, 150)
  const run = await recordOver([lord])
  const mob = 110000003
  monster(lord, mob, 1087, 58570, 58570)
  lord.event({ type: "attack", source: lord.accountId, target: mob, damage: 58570, attackMotion: 244 })
  lord.event({ type: "mvp", id: lord.accountId })
  run.clock.pass(251)
  lord.event({ type: "vanish", id: mob, reason: 1 })
  await judged(run)
  const [kill] = run.records().filter(record => record.kind === "kill")
  assert.deepEqual([kill.boss, kill.mvp, kill.mob.mob], [true, { bot: "bot_lord" }, 1087])
  await run.recording.stop()
})

test("a player who was in sight before a bot's listener came is still named, from the name server/bots.mjs keeps on the unit", async () => {
  const hunter = new FakeBot({ name: "Late" }, "prontera", 150, 150)
  const run = await recordOver([hunter])
  // The bot arrives on the ground; the player's entity comes before the next look attaches the listener.
  hunter.map = "prt_fild08"
  const player = hunter.sees("Roadtwo", 152, 150)
  const mob = 110000004
  hunter.units.set(mob, { id: mob, kind: 5, job: 1692, position: { x: 151, y: 150 } })
  await run.recording.run("look")
  hunter.event({ type: "entity", kind: 5, id: mob, job: 1692, to: { x: 151, y: 150 }, hp: -1, maxHp: -1 })
  hunter.event({ type: "attack", source: hunter.accountId, target: mob, damage: 4000, attackMotion: 0 })
  run.clock.pass(2000)
  hunter.event({ type: "attack", source: player, target: mob, damage: 1099, attackMotion: 0 })
  hunter.event({ type: "health", id: mob, hp: 0, maxHp: 5099 })
  hunter.event({ type: "vanish", id: mob, reason: 1 })
  await judged(run)
  const [kill] = run.records().filter(record => record.kind === "kill")
  assert.ok(kill.shares.people.some((/** @type {any} */ entry) => entry.who.player === `${player}/Roadtwo`), JSON.stringify(kill.shares.people))
  await run.recording.stop()
})
