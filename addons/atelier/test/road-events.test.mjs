// @ts-check
// The fork's living world, spec 07 phase A1: deaths, their ends, revives, levels and drops, one record per
// happening (addons/atelier/server/society/events.mjs), on plain values as the witness passes them.
import assert from "node:assert/strict"
import test from "node:test"
import { createEvents, outOfViewAfter, settleAfter } from "../server/society/events.mjs"
import { createRegistry } from "../server/society/registry.mjs"

const player = 2002003
const priest = 2000001
const knight = 2000000
const monster = 110016321

/** A registry with two bots in a party with the player, and an event module writing into a list. */
function world() {
  const registry = createRegistry()
  registry.setWorld([
    { accountId: priest, username: "botbrynn", name: "Brynn", party: "RoadTest" },
    { accountId: knight, username: "botaldric", name: "Aldric", party: undefined },
  ], new Map([["RoadTest", [{ accountId: player, name: "Heimdall" }, { accountId: priest, name: "Brynn" }]]]))
  /** @type {Record<string, any>[]} */
  const records = []
  let next = 0
  const events = createEvents({ registry, emit: record => void records.push(record), newId: () => `r${next++}`, areaSize: () => 14 })
  return { registry, events, records }
}

const body = { x: 150, y: 150 }
/** @param {ReturnType<typeof world>["events"]} events @param {string} watcher @param {number} wall */
const die = (events, watcher, wall, who = player) => events.died({ who, map: "prt_fild08", at: body, watcher, died: true, near: () => ["botbrynn"], wall, play: wall - 1000 })

test("a death seen by six bots is one record, named by the monster's last hit, and a priest's revive says who and how", () => {
  const { registry, events, records } = world()
  registry.seeMonster("prt_fild08", monster, 1023, { x: 149, y: 151 }, undefined, undefined, 900, () => 900)
  registry.hitPerson(player, monster, 4719)
  for (const watcher of ["botbrynn", "botaldric", "a", "b", "c", "d"]) die(events, watcher, 5600)
  assert.equal(records.length, 0, "a death is written at its end")
  events.revived(player, "prt_fild08", 7531, 6531)
  events.resurrectionEffect(player, priest, 4, 7531)
  assert.deepEqual(records.map(record => record.kind), ["death", "revive"])
  const [death, revive] = records
  assert.deepEqual(death.who, { player: "2002003/Heimdall" })
  assert.deepEqual(death.side, { party: "RoadTest" })
  assert.deepEqual(death.by, { mob: 1023, unit: monster, seen: 900 })
  assert.equal(death.ended, "revived")
  assert.equal(death.watchers.length, 6)
  assert.deepEqual([revive.death, revive.how, revive.by], [death.id, "resurrection", { bot: "botbrynn" }])
  assert.equal(revive.after, 2)
})

test("a hit more than 3 seconds before the death names nobody", () => {
  const { registry, events, records } = world()
  registry.hitPerson(player, knight, 1000)
  die(events, "botbrynn", 4500)
  events.revived(player, "prt_fild08", 6000, 5000)
  events.tick(8000, 7000)
  assert.equal(records[0].by, "unknown")
  assert.deepEqual([records[1].how, records[1].by], ["unknown", "unknown"], "no effect within its second: unknown")
})

test("a leaf is told by the reviver's itemUsed after the death; a level-1 effect without one is unknown; a Token is self", () => {
  const leafed = world()
  die(leafed.events, "botbrynn", 66806)
  leafed.events.leafUsed(priest, 67014)
  leafed.events.revived(player, "prt_fild08", 71431, 70000)
  leafed.events.resurrectionEffect(player, priest, 1, 71431)
  assert.equal(leafed.records[1].how, "leaf")

  const unseen = world()
  die(unseen.events, "botbrynn", 10000)
  unseen.events.leafUsed(priest, 9000)
  unseen.events.revived(player, "prt_fild08", 14000, 13000)
  unseen.events.resurrectionEffect(player, priest, 1, 14000)
  assert.equal(unseen.records[1].how, "unknown", "a leaf used before the death isn't this revive's")

  const token = world()
  die(token.events, "botbrynn", 206049)
  token.events.resurrectionEffect(player, player, 4, 217372)
  token.events.revived(player, "prt_fild08", 217372, 210000)
  assert.deepEqual([token.records[1].how, token.records[1].by], ["self", { player: "2002003/Heimdall" }], "an effect before its revive is matched too")
})

test("two deaths at one spot with a revive between are two records; Kaizel's revive with no death is none", () => {
  const { events, records } = world()
  die(events, "botbrynn", 1000)
  events.revived(player, "prt_fild08", 3000, 2000)
  events.resurrectionEffect(player, priest, 4, 3000)
  die(events, "botbrynn", 6000)
  events.revived(player, "prt_fild08", 8000, 7000)
  events.resurrectionEffect(player, priest, 4, 8000)
  assert.deepEqual(records.map(record => record.kind), ["death", "revive", "death", "revive"])
  assert.notEqual(records[0].id, records[2].id)
  events.revived(knight, "prt_fild08", 9000, 8000)
  events.resurrectionEffect(knight, knight, 1, 9000)
  assert.equal(records.length, 4, "a revive that ends no open death writes nothing")
})

test("reason 0 is a release only while the watcher stands in range of the body; otherwise the body is only out of its view", () => {
  const released = world()
  die(released.events, "botbrynn", 1000)
  released.events.vanished(player, 0, "botbrynn", { x: 154, y: 152 }, 5000, 4000)
  assert.equal(released.records[0].ended, "savePoint")

  const walkedOff = world()
  die(walkedOff.events, "botbrynn", 1000)
  walkedOff.events.vanished(player, 0, "botbrynn", { x: 126, y: 168 }, 5000, 4000)
  assert.equal(walkedOff.records.length, 0, "a watcher that walked away only stops watching")
  walkedOff.events.tick(5000 + outOfViewAfter - 1, 0)
  assert.equal(walkedOff.records.length, 0)
  walkedOff.events.tick(5000 + outOfViewAfter, 0)
  assert.equal(walkedOff.records[0].ended, "outOfView")
})

test("a body seen again before ten minutes reopens the same death", () => {
  const { events, records } = world()
  const first = die(events, "botbrynn", 1000)
  events.vanished(player, 0, "botbrynn", { x: 130, y: 168 }, 2000, 1000)
  const again = events.died({ who: player, map: "prt_fild08", at: body, watcher: "botaldric", died: false, near: () => [], wall: 60000, play: 0 })
  assert.equal(again, first)
  events.tick(2000 + outOfViewAfter + 1, 0)
  assert.equal(records.length, 0, "it is watched again")
})

test("a sign-out is reason 2; a known party's (-1, -1) is a release after its settling time, its offline a sign-out", () => {
  const out = world()
  die(out.events, "botbrynn", 1000)
  out.events.vanished(player, 2, "botbrynn", { x: 150, y: 150 }, 3000, 2000)
  assert.equal(out.records[0].ended, "signedOut")

  const gone = world()
  die(gone.events, "botbrynn", 1000)
  gone.events.partyGone(player, 5000)
  gone.events.tick(5000 + settleAfter - 1, 0)
  assert.equal(gone.records.length, 0)
  gone.events.tick(5000 + settleAfter, 0)
  assert.equal(gone.records[0].ended, "savePoint")

  const offline = world()
  die(offline.events, "botbrynn", 1000)
  offline.events.partyGone(player, 5000)
  offline.events.partyOffline(player, 5200, 0)
  assert.equal(offline.records[0].ended, "signedOut")
})

test("a bot's own map change while dead is its save point", () => {
  const { events, records } = world()
  die(events, "botbrynn", 348106, priest)
  events.ownMapChange(priest, 350050, 0)
  assert.deepEqual([records[0].who, records[0].ended], [{ bot: "botbrynn" }, "savePoint"])
})

test("standing up within a minute writes nothing; a body only seen dead is written only if revived or released", () => {
  const quick = world()
  die(quick.events, "botbrynn", 1000)
  quick.events.alive(player, 30000, 0)
  assert.equal(quick.records.length, 0)

  const late = world()
  die(late.events, "botbrynn", 1000)
  late.events.alive(player, 120000, 0)
  assert.equal(late.records[0].ended, "stoodUp")

  const playDead = world()
  playDead.events.died({ who: player, map: "prt_fild08", at: body, watcher: "botgalen", died: false, near: () => [], wall: 1000, play: 0 })
  playDead.events.alive(player, 10 * 60000, 0)
  assert.equal(playDead.records.length, 0, "Play Dead looks like a body and never sends reason 1")

  const seenDead = world()
  seenDead.events.died({ who: player, map: "prt_fild08", at: body, watcher: "botgalen", died: false, near: () => [], wall: 1000, play: 0 })
  seenDead.events.revived(player, "prt_fild08", 9000, 0)
  seenDead.events.resurrectionEffect(player, priest, 4, 9000)
  assert.deepEqual([seenDead.records[0].ended, seenDead.records[0].seenDead, seenDead.records[0].by], ["revived", true, "unknown"])
})

test("a level-up is one record within ten seconds, with the level for a bot only", () => {
  const { events, records } = world()
  for (const at of [100, 200, 300]) events.levelUp({ who: player, job: false, level: undefined, map: "prt_fild08", at: body, wall: at, play: at })
  events.levelUp({ who: player, job: true, level: undefined, map: "prt_fild08", at: body, wall: 400, play: 400 })
  events.levelUp({ who: priest, job: false, level: 91, map: "prt_fild08", at: body, wall: 500, play: 500 })
  events.levelUp({ who: player, job: false, level: undefined, map: "prt_fild08", at: body, wall: 20000, play: 20000 })
  assert.deepEqual(records.map(record => [record.who.player ?? record.who.bot, record.job, record.level]), [
    ["2002003/Heimdall", false, undefined], ["2002003/Heimdall", true, undefined], ["botbrynn", false, 91], ["2002003/Heimdall", false, undefined],
  ])
})

test("a card announcement naming someone bots saw is one drop, looted and a card; a stranger's is none", () => {
  const { events, records } = world()
  const where = () => ({ map: "prt_fild08", at: body })
  for (let copy = 0; copy < 5; copy++) events.announced({ name: "Brynn", item: 4003, monster: "Pupa", source: "monster", where, wall: 1000 + copy, play: 0 })
  events.announced({ name: "Somebody", item: 4001, monster: "Poring", source: "monster", where, wall: 2000, play: 0 })
  assert.equal(records.length, 1)
  assert.deepEqual([records[0].who, records[0].item, records[0].card, records[0].looted, records[0].monster], [{ bot: "botbrynn" }, 4003, true, true, "Pupa"])
})
