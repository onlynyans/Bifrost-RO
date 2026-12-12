// @ts-check
// Atelier (spec 07, phase A1, "The cost at 2,000 bots"): a synthetic stream of game events for
// stand-ins of his bots on hunting grounds, run through the real record of events (record.mjs, witness.mjs,
// registry.mjs, events.mjs and eventlog.mjs into a throwaway folder), with no server. The stream's rate and mix are
// what phase A1 measured in the test world at 1,000 bots: 11.5 events a second for a bot on a ground at
// area_size 24, half of them `entity`, and about 2.6 deaths an hour for each bot on a ground. It prints the
// listener's own time and its share of one core at the given number of bots on grounds.
//
//   node addons/atelier/scripts/road-harness.mjs [--bots 760] [--seconds 60] [--rate 11.5] [--burst]
//
// --burst adds the storm seen after a game server restart at area_size 24: 1,000 `stop` packets a second for each
// of 64 bots on one map.
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { startRecording } from "../server/society/record.mjs"

/** The measured mix at area_size 24 (road-a1-measurements.md, measurement 13), as shares of all events. */
export const mix = Object.freeze({
  entity: 0.49, vanish: 0.1, skillUnit: 0.08, skillUnitGone: 0.06, turn: 0.06, name: 0.034, parameter: 0.028, selfWalk: 0.026,
  statusEffect: 0.021, attack: 0.02, stop: 0.017, partyPosition: 0.015, cast: 0.011, skillEffect: 0.006, other: 0.032,
})

/** A small seeded random, so two runs see the same stream. @param {number} seed */
function seeded(seed) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

/**
 * Runs the stream and returns what the listener cost.
 * @param {{ bots?: number, seconds?: number, rate?: number, burst?: boolean, maps?: number }} [options]
 */
export async function runHarness({ bots: count = 760, seconds = 60, rate = 11.5, burst = false, maps = 40 } = {}) {
  const random = seeded(7)
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-road-harness-"))
  mkdirSync(path.join(folder, ".bifrost", "world", "society"), { recursive: true })
  writeFileSync(path.join(folder, ".bifrost", "world", "society", "road.json"), JSON.stringify({ record: true }))
  const mapNames = Array.from({ length: maps }, (_, index) => `field${index}`)
  let wall = Date.UTC(2026, 11, 11)
  /** Stand-ins with the public fields the witness reads. @type {any[]} */
  const crowd = Array.from({ length: count }, (_, index) => ({
    plan: { username: `harness${index}`, name: `Harness${index}`, level: 80 },
    accountId: 3000000 + index, map: mapNames[index % maps], position: { x: 100 + (index % 20), y: 100 + Math.floor(index / 20) % 20 },
    dead: false, units: new Map(), party: undefined, waiters: [], session: { idle: false },
  }))
  const recording = await startRecording({
    bots: crowd, root: folder, playNow: () => wall - Date.UTC(2026, 11, 11), held: () => true, timers: false, wall: () => wall,
    groundData: { spots: mapNames.map(map => ({ map, kind: "field" })) },
  })
  const types = Object.entries(mix)
  /** Picks a type by the mix. */
  const pick = () => {
    let roll = random()
    for (const [type, share] of types) if ((roll -= share) < 0) return type
    return "other"
  }
  let nextMonster = 110000000
  /** Another bot coming into view, named as his packets name it. */
  const other = () => {
    const seen = crowd[Math.floor(random() * count)]
    return { id: seen.accountId, name: seen.plan.name }
  }
  let events = 0
  let spent = 0
  const deathsPerSecond = (count * 2.6) / 3600
  for (let second = 0; second < seconds; second++) {
    wall += 1000
    for (const member of crowd) {
      const listeners = member.waiters
      const here = Math.round(rate * (0.5 + random()))
      for (let index = 0; index < here; index++) {
        const type = pick()
        const monster = nextMonster + Math.floor(random() * 200)
        /** @type {Record<string, any>} */
        let event = { type }
        if (type === "entity") event = random() < 0.85 ? { type, kind: 5, id: monster, job: 1002 + (monster % 30), to: { x: 100, y: 100 }, hp: 0, maxHp: 0 } : { type, kind: 0, ...other(), to: { x: 100, y: 100 } }
        else if (type === "vanish") event = { type, id: monster, reason: random() < 0.3 ? 1 : 0 }
        else if (type === "attack") event = random() < 0.5 ? { type, source: member.accountId, target: monster, damage: 300 } : { type, source: monster, target: member.accountId, damage: 120 }
        else if (type === "stop") event = { type, id: monster, position: { x: 1, y: 1 } }
        else if (type === "skillEffect") event = { type, skill: 28, amount: 1000, source: member.accountId, target: member.accountId }
        else if (type === "partyPosition") event = { type, accountId: member.accountId, x: 100, y: 100 }
        const started = performance.now()
        for (const listener of listeners) listener(event)
        spent += performance.now() - started
        events++
      }
    }
    // Deaths, at the rate measured, each seen by the bots that stand on its map, with a revive now and then.
    for (let death = 0; death < deathsPerSecond * (1 + random()); death++) {
      const dead = crowd[Math.floor(random() * count)]
      const watchers = crowd.filter(member => member.map === dead.map).slice(0, 8)
      const started = performance.now()
      for (const member of watchers) for (const listener of member.waiters) listener({ type: "vanish", id: dead.accountId, reason: 1 })
      for (const member of watchers) for (const listener of member.waiters) listener({ type: "map", map: member.map })
      spent += performance.now() - started
      events += watchers.length * 2
    }
    if (burst && second < 180) {
      const storm = crowd.filter(member => member.map === mapNames[0]).slice(0, 64)
      const started = performance.now()
      for (const member of storm) for (let index = 0; index < 1000; index++) for (const listener of member.waiters) listener({ type: "stop", id: 5, position: { x: 1, y: 1 } })
      spent += performance.now() - started
      events += storm.length * 1000
    }
    if (second % 2 === 1) await recording.run("look")
    await recording.run("tick")
    if (second % 5 === 4) await recording.run("flush")
  }
  await recording.stop()
  const status = recording.status()
  return {
    bots: count, seconds, events, perBotSecond: +(events / count / seconds).toFixed(2),
    listenerMs: +spent.toFixed(1), usPerEvent: +((spent * 1000) / events).toFixed(3), shareOfCore: +((spent / (seconds * 1000)) * 100).toFixed(3),
    records: status.log.records, events_: status.events, kills: status.kills, registry: status.registry,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const argument = (/** @type {string} */ name, /** @type {number} */ fallback) => {
    const at = process.argv.indexOf(name)
    return at === -1 ? fallback : Number(process.argv[at + 1])
  }
  const result = await runHarness({ bots: argument("--bots", 760), seconds: argument("--seconds", 60), rate: argument("--rate", 11.5), burst: process.argv.includes("--burst") })
  console.log(JSON.stringify(result, null, 1))
}
