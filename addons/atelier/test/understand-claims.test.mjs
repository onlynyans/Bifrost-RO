// @ts-check
// Being understood (spec 02, phase 2b): the pure parts of answering in the game. Claims (one decision per message,
// kept 3 seconds), the per-player budget across bots by character name, the flood rule, the public map cap, the
// hint's spacing and the caps on memory; the settings section and its checks; and a district said with its
// preposition by its name and kind (the lead's decision for 2b), with the compass words where a cell has none.
import assert from "node:assert/strict"
import test from "node:test"
import { claimFor, createClaims, hintGap, mapGap, playersMost } from "../server/society/understand/claims.mjs"
import { wherePhrase, whereInTown } from "../server/society/understand/places.mjs"
import { checkUnderstood, understoodDefaults } from "../server/society/understand/settings.mjs"

test("a claim: the first bot decides, the others read what it decided for 3 seconds", () => {
  const claims = createClaims()
  const first = claims.claim("public|prontera|Tester|where is the kafra", 1000)
  assert.equal(first.first, true)
  first.claim.state = "taken"
  const second = claims.claim("public|prontera|Tester|where is the kafra", 1500)
  assert.deepEqual([second.first, second.claim.state], [false, "taken"])
  assert.equal(claims.claim("public|prontera|Tester|where is the kafra", 1000 + claimFor).first, true, "a new message after 3 seconds")
})

test("the budget counts every answer to a player, from every bot, a minute and an hour", () => {
  const claims = createClaims()
  const limits = { perMinute: 3, perHour: 5 }
  claims.spend("Tester", 0)
  claims.spend("Tester", 500)
  assert.equal(claims.room("Tester", 1000, limits), 1)
  claims.spend("Tester", 1000)
  assert.equal(claims.room("Tester", 2000, limits), 0)
  assert.equal(claims.room("Tester", 61000, limits), 2, "the minute has passed; the hour holds 3 of 5")
  assert.equal(claims.room("Someone", 0, limits), 3)
})

test("the flood rule: once in 4 seconds; the same question within 30 seconds gets 'I just told you' once, then quiet", () => {
  const claims = createClaims()
  claims.answered("Tester", "bot_mira", "level", 0)
  assert.equal(claims.flood("Tester", "bot_mira", "gear", 3000), "wait")
  assert.equal(claims.flood("Tester", "bot_galen", "gear", 3000), "ok", "another bot")
  assert.equal(claims.flood("Tester", "bot_mira", "level", 5000), "toldYou")
  claims.answered("Tester", "bot_mira", "level", 5000, true)
  assert.equal(claims.flood("Tester", "bot_mira", "level", 10000), "quiet")
  assert.equal(claims.flood("Tester", "bot_mira", "gear", 10000), "ok")
})

test("one public answer per map in 2 seconds, one hint per player and bot in 10 minutes", () => {
  const claims = createClaims()
  claims.mapUsed("prontera", 0)
  assert.equal(claims.mapFree("prontera", mapGap - 1), false)
  assert.equal(claims.mapFree("prontera", mapGap), true)
  assert.equal(claims.mapFree("geffen", 0), true)
  claims.hintUsed("Tester", "bot_mira", 0)
  assert.equal(claims.hintFree("Tester", "bot_mira", hintGap - 1), false)
  assert.equal(claims.hintFree("Tester", "bot_galen", 0), true)
})

test("pruning forgets what is past its time and keeps at most 500 players", () => {
  const claims = createClaims()
  for (let n = 0; n < playersMost + 20; n++) claims.spend(`P${n}`, n)
  claims.claim("x", 0)
  claims.prune(10000)
  assert.deepEqual([claims.sizes().players, claims.sizes().claims], [playersMost, 0])
  claims.prune(3600000 + 1000)
  assert.equal(claims.sizes().players, 0)
})

test("the settings section: off by default, each value checked, unknown keys named", () => {
  assert.equal(understoodDefaults.on, false)
  assert.deepEqual(checkUnderstood(undefined), { settings: { ...understoodDefaults }, problems: [] })
  const checked = checkUnderstood({ on: true, perMinute: 0, spReserve: 0.5, crowd: "yes", chirp: 1 })
  assert.deepEqual([checked.settings.on, checked.settings.perMinute, checked.settings.spReserve, checked.settings.crowd], [true, 10, 0.5, true])
  assert.equal(checked.problems.length, 3)
})

test("a district said with its preposition, by its name, then its kind; the compass words where none covers the cell", () => {
  assert.equal(wherePhrase({ name: "West Street", kind: "avenue" }), "on West Street")
  assert.equal(wherePhrase({ name: "Central Square", kind: "plaza" }), "in Central Square")
  assert.equal(wherePhrase({ name: "North Caravan Gate", kind: "gate" }), "at the North Caravan Gate")
  assert.equal(wherePhrase({ name: "South Gate Road", kind: "gate" }), "on South Gate Road", "the name's last word first")
  assert.equal(wherePhrase({ name: "Southwest Quarter", kind: "quarter" }), "in the Southwest Quarter")
  assert.equal(wherePhrase({ name: "Central Fountain", kind: "plaza" }), "by the Central Fountain")
  assert.equal(wherePhrase({ name: "Byalan Pier", kind: "docks" }), "at the Byalan Pier")
  assert.equal(wherePhrase({ name: "Chivalry", kind: "landmark" }), "at the Chivalry", "the kind when the name says nothing")
  assert.equal(whereInTown(undefined, { x: 20, y: 380 }, { width: 312, height: 392 }), "in the north-west of town")
  assert.equal(whereInTown(undefined, { x: 20, y: 380 }, undefined), undefined)
})
