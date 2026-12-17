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
  const settings = { on, sitting: true }
  /** Whether this process holds the society's files (the lock). */
  const lock = { held: true }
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
  const fighting = new Set()
  /** Where each bot stands now, when not Prontera (it left town). @type {Map<string, string>} */
  const movedTo = new Map()
  /** What the pass sees of a bot sitting with a player, over the default (seated, the player seated beside it). @type {Map<string, Record<string, unknown>>} */
  const views = new Map()
  const answering = new Set()
  const observer = {
    ears: (/** @type {any} */ town, /** @type {number} */ reach) => (ears.push({ town, reach }), town ? 7 : 0),
    around: (/** @type {string} */ map, /** @type {{ x: number, y: number }} */ cell, /** @type {number} */ reach) => ({ bots: near.filter(one => Math.hypot(one.at.x - cell.x, one.at.y - cell.y) <= reach), players: [] }),
    stand: (/** @type {string} */ username) => (gone.has(username) ? undefined : { map: movedTo.get(username) ?? "prontera", name: username.slice(4), at: { x: 100, y: 102 }, busy: false }),
    fightingNow: (/** @type {string} */ username) => fighting.has(username),
    sittingView: (/** @type {string} */ username) => (gone.has(username) ? undefined : {
      map: movedTo.get(username) ?? "prontera", at: { x: 101, y: 100 }, busy: false, fighting: false, sitting: true, resting: false,
      player: { at: { x: 100, y: 100 }, sitting: true }, ...views.get(username),
    }),
    voicesOf: () => undefined,
    within: (/** @type {string} */ username, /** @type {number} */ id, /** @type {number} */ reach) => reach === 9 && !away.has(id),
    earCost: () => ({ calls: 0, kept: 0, sampled: 0, sampledMs: 0, estimatedMs: 0 }),
  }
  const performer = /** @type {any} */ ({
    face: (/** @type {string} */ username) => (acts.push(["face", username]), true),
    emote: (/** @type {string} */ username, /** @type {string} */ emote) => (acts.push(["emote", username, emote]), true),
    say: (/** @type {string} */ username, /** @type {string} */ text) => (said.push([username, text]), true),
    sit: (/** @type {string} */ username, /** @type {boolean} */ sitting) => (acts.push(["sit", username, sitting]), true),
    hold: (/** @type {string} */ username, /** @type {number} */ ms) => (acts.push(["hold", username, ms]), true),
    release: (/** @type {string} */ username) => (acts.push(["release", username]), true),
  })
  const noticing = createNoticing({
    observer, performer, stage: { speaking: username => speaking.has(username) }, talk: { note: line => void notes.push(line) },
    heard: { heardAt: () => undefined, record: () => {} }, settings: () => settings, playUnreviewed: () => true, window: () => 3600000,
    held: () => lock.held, towns: () => new Set(["prontera"]), hearing: () => 9, answering: username => answering.has(username),
    wall: clock.now, playNow: clock.now, random, schedule: clock.schedule, tell: () => {},
  })
  await noticing.load()
  noticing.install({ jobs: new Map([[1, "Swordman"], [7, "Knight"], [13, "Knight"]]) })
  /** Hands an event over as a listener would, stamped now. @param {Omit<Noticed, "at">} seen */
  const hear = seen => noticing.hear(/** @type {Noticed} */ ({ ...seen, at: clock.now() }))
  return { clock, settings, lock, views, ears, said, acts, notes, gone, away, fighting, movedTo, speaking, answering, noticing, hear, emotesGiven: () => acts.filter(act => act[0] === "emote") }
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

// The lead's review of 2f (docs/atelier/notes/noticed-2f-review.md on atelier-docs), each failing on 7fada0a5.

test("review 1: a reaction already decided is dropped when the switch goes off, the slice switches itself off, or the lock is lost", async () => {
  for (const off of /** @type {const} */ (["switch", "faults", "lock", "pass"])) {
    const { hear, said, clock, settings, lock, noticing, emotesGiven } = await world()
    hear(blessing(noticer("Brynn")))
    if (off === "switch") settings.on = false
    if (off === "faults") for (let count = 0; count < faultLimit; count++) noticing.fault("a test", new Error("boom"))
    if (off === "lock") lock.held = false
    if (off === "pass") {
      settings.on = false
      noticing.look()
      settings.on = true
    }
    clock.pass(5000)
    assert.deepEqual([said.length, emotesGiven().length], [0, 0], off)
  }
})

test("review 2: the nearest bot whose gap allows it congratulates; with none, the others still emote", async () => {
  const bot = (/** @type {string} */ name, /** @type {number} */ x) => ({ username: `bot_${name.toLowerCase()}`, name, at: { x, y: 100 }, free: true, fighting: false, busy: false, casting: false })
  const near = [bot("A", 101), bot("B", 102), bot("C", 103)]
  const { hear, said, clock, emotesGiven } = await world({ near })
  const level = () => hear({ type: "levelUp", noticer: noticer("A"), unit: player(), jobLevel: false })
  level()
  clock.pass(3000)
  assert.deepEqual(said.map(([who]) => who), ["bot_a"])
  // Two minutes on, A has its 30-minute gap for this player: B, the next nearest, says it.
  clock.pass(caps.line)
  level()
  clock.pass(3000)
  assert.deepEqual(said.map(([who]) => who), ["bot_a", "bot_b"])
  clock.pass(caps.line)
  level()
  clock.pass(3000)
  assert.deepEqual(said.map(([who]) => who), ["bot_a", "bot_b", "bot_c"])
  // Every bot near has its gap now: nobody says it, and two of them still emote.
  clock.pass(caps.line)
  const before = emotesGiven().length
  level()
  clock.pass(3000)
  assert.equal(said.length, 3)
  assert.equal(emotesGiven().length - before, 2, "one congratulation, then emotes")
})

test("review 4: a bot outside a town notices nothing, and a bot that left the map before it reacts says nothing", async () => {
  const { hear, said, clock, movedTo, noticing } = await world()
  hear(blessing(noticer("Brynn", { map: "prt_fild08" })))
  hear(blessing(noticer("Cato", { map: "prtg_cas01" }), { name: "B2" }))
  clock.pass(3000)
  assert.equal(said.length, 0)
  assert.equal(noticing.status().tally.seen.skillEffect, undefined, "not even counted as seen")
  hear(blessing(noticer("Dara"), { name: "B3" }))
  movedTo.set("bot_dara", "prt_fild08")
  clock.pass(3000)
  assert.equal(said.length, 0)
  assert.equal(noticing.status().tally.held.leftTown, 1)
})

test("review 5: a Kyrie after its caster's cast was cancelled, after the bot's own cast, or a second time is credited to nobody", async () => {
  const kyrie = (/** @type {ReturnType<typeof noticer>} */ who) => /** @type {Omit<Noticed, "at">} */ ({ ...blessing(who), skill: skills.kyrie, self: true, unit: undefined })
  const cast = (/** @type {ReturnType<typeof noticer>} */ who) => /** @type {Omit<Noticed, "at">} */ ({ type: "cast", noticer: who, unit: player({ name: "Priestly" }), skill: skills.kyrie, duration: 2000 })
  const { hear, said, clock, noticing } = await world()
  // Cancelled: the cast record goes with it.
  const brynn = noticer("Brynn", { accountId: 1 })
  hear(cast(brynn))
  hear({ type: "castCancel", noticer: brynn, unit: player({ name: "Priestly" }) })
  clock.pass(1000)
  hear(kyrie(brynn))
  // The bot's own Kyrie after a player's cast was seen: the bot's cast clears it.
  const cato = noticer("Cato", { accountId: 2 })
  hear(cast(cato))
  hear({ type: "cast", noticer: cato, skill: skills.kyrie, duration: 2000, self: true })
  clock.pass(1000)
  hear(kyrie(cato))
  clock.pass(3000)
  assert.equal(said.length, 0)
  // Used once: the cast thanked, a second Kyrie effect on the same bot has no caster left.
  const dara = noticer("Dara", { accountId: 3 })
  hear(cast(dara))
  clock.pass(1000)
  hear(kyrie(dara))
  clock.pass(7000)
  hear(kyrie(dara))
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.equal(noticing.status().tally.held.thanksPair, undefined, "the second was nobody's, so no gap held it")
})

test("review 6: a bot that has started fighting, speaking in Town talk or answering by the time it would react says nothing", async () => {
  for (const what of /** @type {const} */ (["fighting", "speaking", "answering"])) {
    const state = await world()
    state.hear(blessing(noticer("Brynn")))
    state[what].add("bot_brynn")
    state.clock.pass(5000)
    assert.deepEqual([state.said.length, state.emotesGiven().length], [0, 0], what)
    assert.equal(state.noticing.status().tally.held[`${what}Later`], 1, what)
  }
})

test("review 7: a class change that isn't an advancement is counted under one key, whatever the classes", async () => {
  const { hear, clock, noticing } = await world()
  hear({ type: "look", noticer: noticer("Near"), unit: player({ job: 7 }), value: 8 })
  clock.pass(3000)
  hear({ type: "look", noticer: noticer("Near"), unit: player({ job: 8 }), value: 22 })
  const held = noticing.status().tally.held
  assert.equal(held.notAdvance, 2)
  assert.deepEqual(Object.keys(held).filter(key => key.startsWith("notAdvance")), ["notAdvance"])
})

// Phase 2g: sitting together (spec 02, reaction 3).

/** A bot near a cell, as the observer's `around` gives it. @param {string} name @param {number} x @param {Record<string, unknown>} [over] */
const nearBot = (name, x, over = {}) => ({ username: `bot_${name.toLowerCase()}`, name, at: { x, y: 100 }, free: true, fighting: false, busy: false, casting: false, sitting: false, settled: true, ...over })
/** A player sitting down or standing up beside the bots. @param {boolean} sitting @param {Partial<SeenUnit>} [over] */
const posture = (sitting, over = {}) => /** @type {Omit<Noticed, "at">} */ ({ type: "posture", noticer: noticer("Hugo"), unit: player(over), sitting })
const sits = (/** @type {any[][]} */ acts) => acts.filter(act => act[0] === "sit").map(act => `${act[1]} ${act[2] ? "sits" : "stands"}`)

test("2g: a player sitting beside a standing bot: it turns, sits down and is held there; when the player stands, it stands", async () => {
  const { hear, acts, clock, noticing } = await world({ near: [nearBot("Hugo", 101)] })
  hear(posture(true))
  assert.deepEqual(acts.slice(0, 3).map(act => act[0]), ["face", "sit", "hold"])
  assert.deepEqual(sits(acts), ["bot_hugo sits"])
  assert.equal(noticing.reacting("bot_hugo"), true, "the director and Being understood leave it alone meanwhile")
  clock.pass(20000)
  noticing.look()
  hear(posture(false))
  assert.deepEqual(sits(acts), ["bot_hugo sits", "bot_hugo stands"])
  assert.ok(acts.some(act => act[0] === "release" && act[1] === "bot_hugo"))
  assert.equal(noticing.reacting("bot_hugo"), false)
  assert.deepEqual(noticing.status().sittings, { now: 0, began: 1, ended: { playerStood: 1 } })
})

test("2g: a bot sitting already says a word and is left as it is", async () => {
  const { hear, said, acts, clock } = await world({ near: [nearBot("Hugo", 101, { sitting: true, free: false })] })
  hear(posture(true))
  clock.pass(3000)
  assert.equal(said.length, 1)
  assert.deepEqual(sits(acts), [], "it was sitting: nothing to sit or stand")
})

test("2g: only the nearest bot within 2 cells, and only if it is free and settled", async () => {
  for (const [label, first] of /** @type {const} */ ([["busy", { busy: true }], ["casting", { casting: true }], ["walking", { free: false }], ["away from home", { settled: false }], ["fighting", { fighting: true }]])) {
    const { hear, acts, said, clock, noticing } = await world({ near: [nearBot("Near", 101, first), nearBot("Next", 102)] })
    hear(posture(true))
    clock.pass(3000)
    assert.deepEqual([sits(acts), said.length], [[], 0], `${label}: a nearer bot that can't react means nobody does`)
    assert.equal(Object.keys(noticing.status().tally.held).filter(key => key.startsWith("sit ")).length, 1, label)
  }
  const { hear, acts } = await world({ near: [nearBot("Far", 103)] })
  hear(posture(true))
  assert.deepEqual(sits(acts), [], "3 cells away is not beside it")
})

test("2g: the pass renews the hold, and ends the sitting at 3 minutes, when the player leaves, or when the bot is taken", async () => {
  for (const [label, change, reason] of /** @type {const} */ ([
    ["cap", undefined, "cap"], ["player left", { player: undefined }, "playerLeft"], ["player walked off", { player: { at: { x: 100, y: 105 }, sitting: true } }, "playerLeft"],
    ["errand", { busy: true }, "busy"], ["fight", { fighting: true }, "fighting"], ["left town", { map: "prt_fild08" }, "leftTown"],
  ])) {
    const { hear, acts, clock, views, noticing } = await world({ near: [nearBot("Hugo", 101)] })
    hear(posture(true))
    for (let pass = 0; pass < 5; pass++) {
      clock.pass(2000)
      noticing.look()
    }
    assert.ok(acts.filter(act => act[0] === "hold").length >= 2, `${label}: the hold is renewed while it lasts`)
    assert.equal(noticing.status().sittings.now, 1, label)
    if (change) views.set("bot_hugo", change)
    else clock.pass(3 * 60000)
    noticing.look()
    assert.deepEqual(noticing.status().sittings.ended, { [reason]: 1 }, label)
    assert.equal(sits(acts).at(-1), "bot_hugo stands", `${label}: the fork stands up the bot it sat down`)
  }
})

test("2g: a bot its rest goal keeps seated is not stood up, and one that stood by itself is let go", async () => {
  const one = await world({ near: [nearBot("Hugo", 101)] })
  one.hear(posture(true))
  one.views.set("bot_hugo", { resting: true, player: undefined })
  one.noticing.look()
  assert.deepEqual(sits(one.acts), ["bot_hugo sits"])
  const two = await world({ near: [nearBot("Hugo", 101)] })
  two.hear(posture(true))
  two.clock.pass(4000)
  two.views.set("bot_hugo", { sitting: false })
  two.noticing.look()
  assert.deepEqual(two.noticing.status().sittings.ended, { botStood: 1 })
  assert.deepEqual(sits(two.acts), ["bot_hugo sits"], "it stood up already")
})

test("2g: switching Being noticed or sitting together off stands the bot up; and the same bot sits with the same player once in 30 minutes", async () => {
  for (const key of /** @type {const} */ (["on", "sitting"])) {
    const { hear, acts, settings, noticing } = await world({ near: [nearBot("Hugo", 101)] })
    hear(posture(true))
    settings[key] = false
    noticing.look()
    assert.equal(sits(acts).at(-1), "bot_hugo stands", key)
    assert.equal(noticing.status().sittings.now, 0, key)
  }
  const { hear, acts, clock, noticing } = await world({ near: [nearBot("Hugo", 101)] })
  hear(posture(true))
  hear(posture(false))
  clock.pass(60000)
  hear(posture(true))
  assert.deepEqual(sits(acts), ["bot_hugo sits", "bot_hugo stands"])
  assert.equal(noticing.status().tally.held.sitPair, 1)
  clock.pass(caps.sit)
  hear(posture(false))
  hear(posture(true))
  assert.equal(sits(acts).at(-1), "bot_hugo sits", "after 30 minutes it may again")
})

test("2g: nothing happens beside a bot outside a town", async () => {
  const { hear, acts } = await world({ near: [nearBot("Hugo", 101)] })
  hear({ ...posture(true), noticer: noticer("Hugo", { map: "prt_fild08" }) })
  assert.deepEqual(sits(acts), [])
})

// The lead's review of 2g (docs/atelier/notes/noticed-2g-review.md on atelier-docs), each failing on 137d628d.

test("2g review 1: a town Priest is never sat, even in the moment its queue of buffs is empty, and says nothing either", async () => {
  for (const sitting of [false, true]) {
    const { hear, acts, said, clock, noticing } = await world({ near: [nearBot("Priest", 101, { role: "buffer", sitting, free: !sitting })] })
    hear(posture(true))
    clock.pass(3000)
    assert.deepEqual([sits(acts), said.length], [[], 0], sitting ? "seated" : "standing, between two buffs")
    assert.equal(noticing.status().tally.held["sit buffer"], 1)
  }
})

test("2g review 2: a sitting that ends without the pass's view still leaves a bot its rest goal keeps seated", async () => {
  for (const end of /** @type {const} */ (["playerStood", "switch"])) {
    const { hear, acts, views, settings, noticing } = await world({ near: [nearBot("Hugo", 101)] })
    hear(posture(true))
    views.set("bot_hugo", { resting: true })
    if (end === "playerStood") hear(posture(false))
    else {
      settings.on = false
      noticing.look()
    }
    assert.deepEqual(sits(acts), ["bot_hugo sits"], end)
    assert.equal(noticing.status().sittings.now, 0, end)
  }
})

test("2g review 3: a sitter standing between its walk and its own sitting is not sat; one seated already gets a word", async () => {
  const standing = await world({ near: [nearBot("Sitter", 101, { role: "sitter" })] })
  standing.hear(posture(true))
  standing.clock.pass(3000)
  assert.deepEqual([sits(standing.acts), standing.said.length], [[], 0])
  assert.equal(standing.noticing.status().tally.held["sit sitter"], 1)
  const seated = await world({ near: [nearBot("Sitter", 101, { role: "sitter", sitting: true, free: false })] })
  seated.hear(posture(true))
  seated.clock.pass(3000)
  assert.deepEqual([sits(seated.acts), seated.said.length], [[], 1])
})

test("2g review 4: a sitting that ends before the server says the bot sat still stands it up", async () => {
  const { hear, acts, views, clock, noticing } = await world({ near: [nearBot("Hugo", 101)] })
  hear(posture(true))
  // Within the first 3 seconds the bot's sit hasn't come back from the server, and the player has gone.
  views.set("bot_hugo", { sitting: false, player: undefined })
  clock.pass(1000)
  noticing.look()
  assert.deepEqual(noticing.status().sittings.ended, { playerLeft: 1 })
  assert.deepEqual(sits(acts), ["bot_hugo sits", "bot_hugo stands"])
})
