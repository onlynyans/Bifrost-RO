// @ts-check
// Atelier (spec 02, "Being noticed", phase 2f): the slice (addons/atelier/server/society/notice/index.mjs) on a hand
// clock, with a stand-in observer and performer. Switched off it asks for no listener and acts on nothing; on, it
// thanks once for a buff, keeps the caps however many bots are blessed, congratulates a level up or an advancement
// from one bot with at most two emotes beside it, keeps each player's last class itself, answers only an emote aimed
// at a bot, and never reacts from a bot that is busy, casting, speaking or answering. Each test fails on a wrong
// version of the rule it names.
import assert from "node:assert/strict"
import test from "node:test"
import { skills } from "../../../server/bots/builds.mjs"
import { caps } from "../server/society/notice/limits.mjs"
import { createNoticing, faultLimit, listenReach } from "../server/society/notice/index.mjs"
import { handClock } from "./society-fakes.mjs"

/** @typedef {import("../server/society/observe.mjs").Noticed} Noticed */
/** @typedef {import("../server/society/observe.mjs").SeenUnit} SeenUnit */

/** A player a bot sees. @param {Partial<SeenUnit>} [over] @returns {SeenUnit} */
const player = (over = {}) => ({ id: 2000001, kind: 0, name: "Ann", at: { x: 100, y: 100 }, facing: 0, job: 0, party: false, bot: false, ...over })
/** A bot that noticed something. @param {string} name @param {Partial<Noticed["noticer"]>} [over] */
const noticer = (name, over = {}) => ({ username: `bot_${name.toLowerCase()}`, name, accountId: 150000 + name.length, map: "prontera", at: { x: 100, y: 102 }, busy: false, fighting: false, casting: false, walking: false, ...over })

/**
 * The slice with stand-ins: `near` are the bots round a cell (the observer's `around`), `gone` the bots that left.
 * @param {{ on?: boolean, near?: any[], random?: () => number }} [options]
 */
async function world({ on = true, near = [], random = () => 0 } = {}) {
  const clock = handClock()
  const settings = { on }
  /** @type {{ town: ((map: string) => boolean) | undefined, reach: number }[]} */
  const ears = []
  /** @type {[string, string][]} */
  const said = []
  /** @type {any[][]} */
  const acts = []
  /** @type {any[]} */
  const notes = []
  const gone = new Set()
  /** Players that walked out of the bots' hearing. @type {Set<number>} */
  const away = new Set()
  const speaking = new Set()
  const answering = new Set()
  const observer = {
    ears: (/** @type {any} */ town, /** @type {number} */ reach) => (ears.push({ town, reach }), town ? 7 : 0),
    around: (/** @type {string} */ map, /** @type {{ x: number, y: number }} */ cell, /** @type {number} */ reach) => ({ bots: near.filter(one => Math.hypot(one.at.x - cell.x, one.at.y - cell.y) <= reach), players: [] }),
    stand: (/** @type {string} */ username) => (gone.has(username) ? undefined : { map: "prontera", name: username.slice(4), at: { x: 100, y: 102 }, busy: false }),
    voicesOf: () => undefined,
    within: (/** @type {string} */ username, /** @type {number} */ id, /** @type {number} */ reach) => reach === 9 && !away.has(id),
    earCost: () => ({ calls: 0, kept: 0, sampled: 0, sampledMs: 0, estimatedMs: 0 }),
  }
  const performer = /** @type {any} */ ({
    face: (/** @type {string} */ username) => (acts.push(["face", username]), true),
    emote: (/** @type {string} */ username, /** @type {string} */ emote) => (acts.push(["emote", username, emote]), true),
    say: (/** @type {string} */ username, /** @type {string} */ text) => (said.push([username, text]), true),
  })
  const noticing = createNoticing({
    observer, performer, stage: { speaking: username => speaking.has(username) }, talk: { note: line => void notes.push(line) },
    heard: { heardAt: () => undefined, record: () => {} }, settings: () => settings, playUnreviewed: () => true, window: () => 3600000,
    held: () => true, towns: () => new Set(["prontera"]), hearing: () => 9, answering: username => answering.has(username),
    wall: clock.now, playNow: clock.now, random, schedule: clock.schedule, tell: () => {},
  })
  await noticing.load()
  noticing.install({ jobs: new Map([[1, "Swordman"], [7, "Knight"], [13, "Knight"]]) })
  /** Hands an event over as a listener would, stamped now. @param {Omit<Noticed, "at">} seen */
  const hear = seen => noticing.hear(/** @type {Noticed} */ ({ ...seen, at: clock.now() }))
  return { clock, settings, ears, said, acts, notes, gone, away, speaking, answering, noticing, hear, emotesGiven: () => acts.filter(act => act[0] === "emote") }
}

/** A Blessing on a bot from a player. @param {ReturnType<typeof noticer>} who @param {Partial<SeenUnit>} [from] */
const blessing = (who, from = {}) => /** @type {Omit<Noticed, "at">} */ ({ type: "skillEffect", noticer: who, unit: player(from), skill: skills.blessing, amount: 10, ok: true, self: false })

test("switched off: no listener is asked for, and an event reaches nothing", async () => {
  const { noticing, ears, hear, said, clock, emotesGiven } = await world({ on: false })
  noticing.look()
  assert.deepEqual(ears, [{ town: undefined, reach: listenReach }], "the pass takes every listener away")
  assert.equal(noticing.status().listeners, 0)
  hear(blessing(noticer("Brynn")))
  clock.pass(10000)
  assert.deepEqual([said, emotesGiven()], [[], []])
  assert.equal(noticing.status().mode, "off")
})

test("switched on: listeners only on town maps with a fact sheet, within 14 cells of a player", async () => {
  const { noticing, ears, settings } = await world()
  noticing.look()
  const town = /** @type {(map: string) => boolean} */ (ears[0].town)
  assert.equal(ears[0].reach, 14)
  assert.equal(town("prontera"), true)
  assert.equal(town("prt_fild08"), false, "a field is On the road's")
  assert.equal(noticing.status().listeners, 7)
  settings.on = false
  noticing.look()
  assert.equal(ears[1].town, undefined, "switched off again, every listener goes")
  assert.equal(noticing.status().listeners, 0)
})

test("a Blessing is thanked once, facing the player, and the record keeps the line without the player's name", async () => {
  const { hear, said, acts, notes, clock, noticing } = await world()
  const brynn = noticer("Brynn")
  hear(blessing(brynn))
  assert.equal(said.length, 0, "not at once: a person takes a moment")
  assert.equal(noticing.reacting("bot_brynn"), true, "the director leaves a reacting bot alone")
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.equal(said[0][0], "bot_brynn")
  assert.deepEqual(acts[0], ["face", "bot_brynn"], "it turns to the player first")
  assert.equal(notes[0].kind, "notice")
  assert.equal(notes[0].moment, "notice.thanks")
  assert.ok(!notes[0].text.includes("Ann"), notes[0].text)
  // A burst: casting again within 6 seconds is the same event.
  hear(blessing(brynn))
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.equal(noticing.status().tally.held.burst, 1)
  // Past the burst, inside 10 minutes: held by the bot's gap for this player.
  clock.pass(4000)
  hear(blessing(brynn))
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.equal(noticing.status().tally.held.thanksPair, 1)
})

test("a recast at the same level, which starts no new status, is thanked once the gap allows", async () => {
  const { hear, said, clock } = await world()
  const brynn = noticer("Brynn")
  hear(blessing(brynn))
  clock.pass(caps.thanks + 1000)
  // The server sends `ok` for a recast though the status was already on: the thanks are for the cast.
  hear({ ...blessing(brynn), ok: true })
  clock.pass(3000)
  assert.equal(said.length, 2)
})

test("six bots blessed within a minute: one line, the rest only the thanks emote", async () => {
  const { hear, said, clock, emotesGiven } = await world({ random: () => 0.9 })
  for (const name of ["Brynn", "Cato", "Dara", "Edda", "Finn", "Gale"]) {
    hear(blessing(noticer(name)))
    clock.pass(8000)
  }
  assert.equal(said.length, 1, "one noticing line a player every 2 minutes, from every bot together")
  assert.equal(emotesGiven().length, 5)
  assert.ok(emotesGiven().every(act => act[2] === "thanks"))
})

test("a heal with an amount is thanked, one without is not, and a roster bot's or a party member's cast is not", async () => {
  const { hear, said, clock } = await world()
  hear({ ...blessing(noticer("Brynn")), skill: skills.heal, amount: 0 })
  hear(blessing(noticer("Cato"), { bot: true, name: "Bot Ann" }))
  hear(blessing(noticer("Dara"), { party: true }))
  clock.pass(3000)
  assert.equal(said.length, 0)
  hear({ ...blessing(noticer("Edda")), skill: skills.heal, amount: 900 })
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.match(said[0][1], /heal/i)
})

test("a Kyrie Eleison is thanked to the player whose cast came before it, though its effect names the bot", async () => {
  const { hear, said, clock } = await world()
  const brynn = noticer("Brynn")
  hear({ ...blessing(brynn), skill: skills.kyrie, self: true, unit: undefined })
  clock.pass(3000)
  assert.equal(said.length, 0, "no cast seen, so no caster")
  hear({ type: "cast", noticer: brynn, unit: player({ name: "Priestly" }), skill: skills.kyrie, duration: 2000 })
  clock.pass(2000)
  hear({ ...blessing(brynn), skill: skills.kyrie, self: true, unit: undefined })
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.match(said[0][1], /Kyrie Eleison|Thanks|thank/i)
})

test("a level up seen by five bots: one congratulates, the nearest free one, and at most two others emote", async () => {
  const near = [
    { username: "bot_busy", name: "Busy", at: { x: 100, y: 101 }, free: true, fighting: false, busy: false, casting: true },
    { username: "bot_near", name: "Near", at: { x: 101, y: 101 }, free: true, fighting: false, busy: false, casting: false },
    { username: "bot_b", name: "B", at: { x: 102, y: 102 }, free: true, fighting: false, busy: false, casting: false },
    { username: "bot_c", name: "C", at: { x: 103, y: 102 }, free: true, fighting: false, busy: false, casting: false },
    { username: "bot_d", name: "D", at: { x: 103, y: 103 }, free: true, fighting: false, busy: false, casting: false },
    { username: "bot_far", name: "Far", at: { x: 110, y: 110 }, free: true, fighting: false, busy: false, casting: false },
  ]
  const { hear, said, clock, emotesGiven } = await world({ near })
  for (const name of ["B", "C", "D", "Near", "Far"]) hear({ type: "levelUp", noticer: noticer(name), unit: player(), jobLevel: false })
  clock.pass(3000)
  assert.deepEqual(said.map(([who]) => who), ["bot_near"], "a bot casting for someone is passed over")
  assert.match(said[0][1], /level/i)
  assert.ok(!/\d/.test(said[0][1]), "the packet carries no level, so no number is said")
  assert.equal(emotesGiven().length, 2, "two others at most")
  assert.ok(emotesGiven().every(act => act[1] !== "bot_far" && act[1] !== "bot_busy"))
  // The same player levels again a minute later: the line is held for 2 minutes, and that bot's level gap is 30.
  clock.pass(60000)
  hear({ type: "levelUp", noticer: noticer("Near"), unit: player(), jobLevel: true })
  clock.pass(3000)
  assert.equal(said.length, 1)
})

test("a class change is congratulated with the class named, from the fork's own record; a mount is not", async () => {
  const near = [{ username: "bot_near", name: "Near", at: { x: 101, y: 101 }, free: true, fighting: false, busy: false, casting: false }]
  const { hear, said, clock } = await world({ near })
  // His `units` keep the class from the `entity` packet (a Novice here) and never change it on a look.
  const ann = player({ job: 0 })
  hear({ type: "look", noticer: noticer("Near"), unit: ann, value: 1 })
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.match(said[0][1], /Swordman/)
  clock.pass(caps.line)
  // Swordman to Knight: only the fork's record knows the class was Swordman; from the entity's Novice it isn't one.
  hear({ type: "look", noticer: noticer("Near"), unit: ann, value: 7 })
  clock.pass(3000)
  assert.equal(said.length, 2)
  assert.match(said[1][1], /Knight/)
  clock.pass(caps.line)
  hear({ type: "look", noticer: noticer("Near"), unit: ann, value: 13 })
  clock.pass(3000)
  hear({ type: "look", noticer: noticer("Near"), unit: ann, value: 7 })
  clock.pass(3000)
  assert.equal(said.length, 2, "mounting a Peco Peco and getting down are not advancements")
})

test("a level up or a class change first seen by a bot in a party with the player is still decided for the bots beside it", async () => {
  const near = [{ username: "bot_near", name: "Near", at: { x: 101, y: 101 }, free: true, fighting: false, busy: false, casting: false }]
  const { hear, said, clock } = await world({ near })
  // A party member's listener hands it over first: in its party, the player's unit says so.
  hear({ type: "levelUp", noticer: noticer("Member", { busy: true }), unit: player({ party: true }), jobLevel: false })
  hear({ type: "levelUp", noticer: noticer("Near"), unit: player(), jobLevel: false })
  clock.pass(3000)
  assert.deepEqual(said.map(([who]) => who), ["bot_near"])
  clock.pass(caps.line)
  hear({ type: "look", noticer: noticer("Member", { busy: true }), unit: player({ party: true, job: 0 }), value: 1 })
  clock.pass(3000)
  assert.deepEqual(said.map(([who]) => who), ["bot_near", "bot_near"])
  assert.match(said[1][1], /Swordman/)
})

test("an emote aimed at a bot is answered; one facing away, the muted mark, and a burst are not", async () => {
  const { hear, said, clock, emotesGiven } = await world()
  const brynn = noticer("Brynn", { at: { x: 100, y: 102 } })
  hear({ type: "emote", noticer: brynn, unit: player({ facing: 4 }), emote: 18, others: [] })
  clock.pass(3000)
  assert.equal(emotesGiven().length, 0, "facing away")
  hear({ type: "emote", noticer: brynn, unit: player({ name: "Cid", id: 3 }), emote: 34, others: [] })
  clock.pass(3000)
  assert.equal(emotesGiven().length, 0, "34 is the server's mark over a muted character")
  hear({ type: "emote", noticer: brynn, unit: player(), emote: 18, others: [] })
  clock.pass(3000)
  assert.deepEqual(emotesGiven(), [["emote", "bot_brynn", "smile"]])
  hear({ type: "emote", noticer: noticer("Cato"), unit: player({ name: "Dee", id: 4 }), emote: 7, others: [] })
  clock.pass(3000)
  assert.equal(said.length, 1, "the anger emote gets a line")
  assert.match(said[0][1], /what|wrong|do/i)
  // Four emotes in 10 seconds from one player, each aimed at another bot: the fourth gets nothing.
  for (const [index, name] of ["Edda", "Finn", "Gale", "Hild"].entries()) {
    hear({ type: "emote", noticer: noticer(name), unit: player({ name: "Eve", id: 5 }), emote: [18, 2, 21, 33][index], others: [] })
    clock.pass(1000)
  }
  clock.pass(3000)
  assert.equal(emotesGiven().filter(act => ["bot_edda", "bot_finn", "bot_gale", "bot_hild"].includes(act[1])).length, 3)
})

test("never from a bot that is busy, fighting, casting, speaking in Town talk or answering a player", async () => {
  const { hear, said, clock, speaking, answering, noticing, emotesGiven } = await world()
  hear(blessing(noticer("Brynn", { busy: true })))
  hear(blessing(noticer("Cato", { fighting: true }), { name: "B2" }))
  hear(blessing(noticer("Dara", { casting: true }), { name: "B3" }))
  speaking.add("bot_edda")
  hear(blessing(noticer("Edda"), { name: "B4" }))
  answering.add("bot_finn")
  hear(blessing(noticer("Finn"), { name: "B5" }))
  clock.pass(5000)
  assert.deepEqual([said.length, emotesGiven().length], [0, 0])
  assert.deepEqual(Object.keys(noticing.status().tally.held).sort(), ["answering", "busy", "casting", "fighting", "speaking"])
})

test("a bot gone before it reacts says nothing, and the limit it took stays spent", async () => {
  const { hear, said, clock, gone, noticing } = await world()
  gone.add("bot_brynn")
  hear(blessing(noticer("Brynn")))
  clock.pass(3000)
  assert.equal(said.length, 0)
  assert.equal(noticing.status().tally.lost, 1)
})

test("a player who walked out of hearing before the bot reacts is told nothing, and sees nothing", async () => {
  const { hear, said, clock, away, noticing, emotesGiven } = await world()
  hear(blessing(noticer("Brynn")))
  away.add(player().id)
  clock.pass(3000)
  assert.deepEqual([said.length, emotesGiven().length], [0, 0])
  assert.equal(noticing.status().tally.held.outOfHearing, 1)
})

test("its own faults switch Being noticed off, and nothing else; changing the switch tries again", async () => {
  const { noticing, settings, hear, said, clock } = await world()
  for (let count = 0; count < faultLimit; count++) noticing.fault("a test", new Error("boom"))
  assert.equal(noticing.status().mode, "switchedOff")
  hear(blessing(noticer("Brynn")))
  clock.pass(3000)
  assert.equal(said.length, 0)
  settings.on = false
  noticing.settingsChanged()
  settings.on = true
  assert.equal(noticing.status().mode, "on")
})
