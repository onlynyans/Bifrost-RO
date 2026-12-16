// @ts-check
// The fork's living world (spec 01, phase 1d): two-bot exchanges and the performer, over stand-in bots, with the
// real observer and performer under the module that plays a script (addons/atelier/server/society/play.mjs, perform.mjs).
// An exchange plays its beats in order, the two facing each other; every way it can end early ends it quietly, with
// its holds lifted and its listeners taken off; and the short hold is a time 12 seconds ahead at the most, so it
// ends by itself whatever happens, a moment after the last word when the exchange plays through. A thought of
// several messages plays in order and stops when its speaker is busy.
import assert from "node:assert/strict"
import test from "node:test"
import { stringify } from "yaml"
import { emotes } from "../../../server/bots/builds.mjs"
import { facingDirection } from "../../../server/bots/navigation.mjs"
import { checkContent } from "../server/society/cards.mjs"
import { createObserver } from "../server/society/observe.mjs"
import { createHeard } from "../server/society/pace.mjs"
import { createPerformer, holdLimit, interruptions, replyReach } from "../server/society/perform.mjs"
import { createStage, holdTail } from "../server/society/play.mjs"
import { beatGap, gapAfter, messageGap, scriptOf } from "../server/society/script.mjs"
import { FakeBot, handClock } from "./society-fakes.mjs"

const cards = [
  { id: "test.chat", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: {}, b: { near: "a", within: 5 } }, beats: [
    { who: "a", say: ["Busy day, {b}?"] }, { who: "b", say: ["Not really."], wait: 3 }, { who: "a", say: ["Lucky you."], emote: "smile", wait: 3 }, { who: "b", emote: "ok", wait: 2 },
  ] },
  { id: "test.long", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: {}, b: { near: "a", within: 5 } }, beats: [
    { who: "a", say: [["One.", "Two.", "Three."]] }, { who: "b", say: ["Four."], wait: 8 }, { who: "a", say: ["Five."], wait: 8 },
  ] },
  { id: "test.thought", tier: "ambient", moment: "idle", reviewed: true, cast: { a: {} }, beats: [{ who: "a", say: [["First.", "Second, which runs a good deal longer than the first one did.", "Third."]] }] },
]
const content = checkContent([{ name: "towns.yaml", text: stringify({ schema: 1, towns: { prontera: {} } }) }, { name: "test.yaml", text: stringify({ schema: 1, cards }) }])
assert.deepEqual(content.errors, [])
const card = (/** @type {string} */ id) => /** @type {import("../server/society/cards.mjs").Card} */ (content.cards.get(id))

/**
 * Two bots six cells from a player, a stage over them, and a clock moved by hand.
 * @param {{ aAt?: [number, number], bAt?: [number, number], player?: [number, number] | null }} [where]
 */
function scene({ aAt = [100, 100], bAt = [103, 100], player = [104, 104] } = {}) {
  const clock = handClock()
  const a = new FakeBot({ name: "Ann" }, "prontera", ...aAt)
  const b = new FakeBot({ name: "Ben", role: "sitter" }, "prontera", ...bAt)
  const other = new FakeBot({ name: "Cid" }, "prontera", 102, 101)
  const bots = [a, b, other]
  if (player) for (const bot of bots) bot.units.set(900001, { id: 900001, kind: 0, name: "Player", position: { x: player[0], y: player[1] } })
  const names = new Set(bots.map(bot => bot.plan.name))
  const observer = createObserver({ bots, humanMaps: new Set(["prontera"]), names })
  /** Lines the wrapper was asked about: what the fork says must never come back through it. @type {string[]} */
  const wrapped = []
  observer.wrapNew(text => (wrapped.push(text), text), () => {})
  /** @type {string[]} */
  const faults = []
  const performer = createPerformer({ actor: observer.actor, names, fault: (where, error) => faults.push(`${where}: ${error}`) })
  const heard = createHeard()
  /** @type {import("../server/society/log.mjs").Line[]} */
  const noted = []
  const state = { content, on: true, logging: true, hearing: 9, window: 3600000, fixedGap: undefined, playUnreviewed: true, struck: new Set(), exchangeShare: 0.25, askedShare: 0.5, names: {}, fix: /** @type {any} */ (undefined), world: {}, siege: {} }
  /** @type {[string, string | undefined][]} */
  const ended = []
  const stage = createStage({
    observer, performer, state: () => state, heard, log: { note: line => noted.push(line) }, playNow: clock.now, wallNow: clock.now, schedule: clock.schedule,
    hearingMargin: 2, holdLimit, ended: (playing, reason) => ended.push([playing.card.id, reason]),
  })
  /** Starts an exchange of `id` between a and b. @param {string} id */
  const exchange = id => {
    const fill = { town: "prontera", cast: { a: "Ann", b: "Ben" }, names: {} }
    const script = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(card(id), { fill, random: () => 0.5, fits: () => true }))
    return stage.start({ kind: "exchange", card: card(id), moment: "exchange", map: "prontera", cast: { a: { username: a.plan.username, name: "Ann" }, b: { username: b.plan.username, name: "Ben" } }, script, added: true })
  }
  /** How long each bot is still held, ms; 0 when it isn't. */
  const held = () => [a, b].map(bot => Math.max(0, (bot.townTalkHold ?? 0) - Date.now()))
  return { clock, a, b, other, observer, performer, heard, noted, state, stage, exchange, ended, held, wrapped, faults }
}

test("a script times beats 2 to 4 seconds apart unless the card gives a wait, and a thought's messages a second or two apart", () => {
  const fill = { cast: { a: "Ann", b: "Ben" } }
  const chat = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(card("test.chat"), { fill, random: () => 0, fits: () => true }))
  assert.deepEqual(chat.steps.map(step => [step.at, step.who, step.beat, step.text, step.emote]), [
    [0, "a", 0, "Busy day, Ben?", undefined], [3000, "b", 1, "Not really.", undefined], [6000, "a", 2, "Lucky you.", "smile"], [8000, "b", 3, undefined, "ok"],
  ])
  assert.equal(chat.length, 8000)
  const thought = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(card("test.thought"), { fill, random: () => 0, fits: () => true }))
  assert.deepEqual(thought.steps.map(step => [step.message, step.messages, step.text]), [[0, 3, "First."], [1, 3, "Second, which runs a good deal longer than the first one did."], [2, 3, "Third."]])
  const gaps = thought.steps.slice(1).map((step, index) => step.at - thought.steps[index].at)
  assert.deepEqual(gaps, [gapAfter("First.".length), gapAfter("Second, which runs a good deal longer than the first one did.".length)])
  assert.ok(gaps.every(gap => gap >= messageGap.least && gap <= messageGap.most) && gaps[1] > gaps[0], "longer after a longer message")
  const free = { ...card("test.chat"), beats: card("test.chat").beats.map(beat => ({ ...beat, wait: undefined })) }
  for (const roll of [0, 0.5, 0.999]) {
    const timed = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(free, { fill, random: () => roll, fits: () => true }))
    for (const [index, step] of timed.steps.entries()) if (index) assert.ok(step.at - timed.steps[index - 1].at >= beatGap.least && step.at - timed.steps[index - 1].at <= beatGap.most)
  }
  // A message the game's chat would refuse, or a slot this install can't fill, and there is no script at all.
  assert.deepEqual(scriptOf(card("test.chat"), { fill, random: () => 0, fits: (name, text) => !(name === "Ben" && text === "Not really.") }), { problem: "tooLong" })
  assert.deepEqual(scriptOf(card("test.chat"), { fill: { cast: { a: "Ann" } }, random: () => 0, fits: () => true }), { problem: "unfilled" })
})

test("an exchange plays its beats in order: facing each other, emotes, and speech through the bot's own say", () => {
  const { clock, a, b, other, exchange, stage, noted, heard, ended, wrapped } = scene()
  assert.equal(exchange("test.chat"), true)
  assert.deepEqual(a.spoken, ["Busy day, Ben?"], "the first beat plays at once")
  assert.deepEqual([a.acts[0], b.acts[0]], [["turn", facingDirection({ x: 100, y: 100 }, { x: 103, y: 100 })], ["turn", facingDirection({ x: 103, y: 100 }, { x: 100, y: 100 })]])
  assert.deepEqual([a.acts[0][1], b.acts[0][1]], [6, 2], "a looks east at b, and b west at a")
  assert.ok(stage.speaking(a.plan.username) && stage.speaking(b.plan.username) && !stage.speaking(other.plan.username))
  clock.pass(2999)
  assert.deepEqual(b.spoken, [])
  clock.pass(1)
  assert.deepEqual(b.spoken, ["Not really."])
  clock.pass(3000)
  assert.deepEqual([a.spoken, a.acts.at(-1)], [["Busy day, Ben?", "Lucky you."], ["emote", emotes.smile]])
  clock.pass(2000)
  assert.deepEqual(b.acts.at(-1), ["emote", emotes.ok], "a beat that only emotes")
  assert.deepEqual(ended, [["test.chat", undefined]])
  assert.ok(!stage.speaking(a.plan.username) && !stage.speaking(b.plan.username))
  assert.deepEqual(stage.tally().exchanges, { started: 1, finished: 1, cutOff: 0, reasons: {} })
  assert.deepEqual(wrapped, [], "nothing the fork says goes through the wrapper again")
  assert.deepEqual(noted.map(line => [line.name, line.beat, line.text, line.heard, line.kind, line.moment, line.added]), [
    ["Ann", 0, "Busy day, Ben?", 1, "card", "exchange", true], ["Ben", 1, "Not really.", 1, "card", "exchange", true], ["Ann", 2, "Lucky you.", 1, "card", "exchange", true],
  ])
  assert.equal(heard.heardAt("900001/Player", "test.chat"), clock.now() - 2000, "the listener heard the card, as of its last spoken beat")
  assert.equal(a.waiters.length + b.waiters.length, 0, "the listeners are gone")
})

test("the hold: both bots, for the exchange's length and a moment more, left to run out when it plays through, and never over 12 seconds", () => {
  const { clock, a, b, other, exchange, held, stage, ended } = scene()
  const before = Date.now()
  exchange("test.chat")
  for (const ms of held()) assert.ok(ms > 8000 && ms <= 8000 + holdTail, `held for the exchange's 8 seconds and a moment more (${ms})`)
  assert.equal(other.townTalkHold, undefined, "nobody else is held")
  const set = [a.townTalkHold, b.townTalkHold]
  clock.pass(8000)
  assert.deepEqual(ended, [["test.chat", undefined]])
  // The last beat doesn't lift the hold: it was set for the length and the tail, and that time runs out by itself,
  // so neither bot walks off on the last word. Nothing extends it either.
  assert.deepEqual([a.townTalkHold, b.townTalkHold], set, "the hold set at the start is left as it is")
  for (const until of /** @type {number[]} */ (set)) assert.ok(until >= before + 8000 + holdTail && until <= Date.now() + 8000 + holdTail, "it ends 800 ms after the last beat is due")
  assert.equal(stage.tally().holds.liftedEarly, 0)
  // An exchange that runs to 20 seconds holds its bots for 12, and plays on.
  const long = scene()
  long.exchange("test.long")
  for (const ms of long.held()) assert.ok(ms > holdLimit - 100 && ms <= holdLimit, `capped at 12 seconds (${ms})`)
  assert.equal(long.stage.tally().holds.longestMs, holdLimit)
  // The hold is a time, so it ends by itself: nothing has to lift it.
  assert.equal(typeof long.a.townTalkHold, "number")
  assert.ok(/** @type {number} */ (long.a.townTalkHold) <= Date.now() + holdLimit)
  for (const ms of [1e6, Infinity, -5, NaN]) {
    long.performer.hold(long.a.plan.username, ms)
    assert.ok(!(/** @type {number} */ (long.a.townTalkHold) > Date.now() + holdLimit), `a hold of ${ms} ms asked for is still 12 seconds at the most`)
  }
  assert.equal(stage.tally().holds.set, 2)
})

test("every interruption ends an exchange at once: its holds are lifted, its listeners taken off, and nothing more is said", () => {
  /** @type {Record<string, (bots: { a: FakeBot, b: FakeBot }) => Record<string, unknown>>} */
  const events = {
    partyInvite: () => ({ type: "partyInvite", partyId: 7, name: "Party" }),
    // A trade request: his code declines it unless it is the bot's hirer's, and a bot someone wants to trade with is not left held.
    trade: () => ({ type: "tradeRequest", name: "Player", accountId: 900001 }),
    whisper: () => ({ type: "whisper", from: "Player", text: "hello" }),
    attack: ({ a }) => ({ type: "attack", source: 5555, target: a.accountId, damage: 10 }),
    mapChange: () => ({ type: "changeMap", map: "prt_fild08", x: 10, y: 10 }),
    death: ({ a }) => ({ type: "vanish", id: a.accountId, reason: 1 }),
    playerSpoke: () => ({ type: "chat", id: 900001, text: "Player : hi there" }),
  }
  assert.deepEqual(Object.keys(events).sort(), [...interruptions].sort(), "one for each reason the performer knows")
  for (const [reason, make] of Object.entries(events)) {
    for (const which of /** @type {const} */ (["a", "b"])) {
      const { clock, a, b, exchange, held, ended, stage, noted } = scene()
      exchange("test.chat")
      clock.pass(1000)
      const event = make(which === "a" ? { a, b } : { a: b, b: a })
      ;(which === "a" ? a : b).event(event)
      assert.deepEqual(ended, [["test.chat", reason]], `${reason} on ${which}`)
      assert.deepEqual(held(), [0, 0], `${reason}: both holds lifted at once`)
      assert.equal(a.waiters.length + b.waiters.length, 0, `${reason}: listeners gone`)
      assert.ok(!stage.speaking(a.plan.username) && !stage.speaking(b.plan.username))
      clock.pass(20000)
      assert.deepEqual([a.spoken, b.spoken], [["Busy day, Ben?"], []], `${reason}: it ends quietly`)
      assert.deepEqual(stage.tally().exchanges, { started: 1, finished: 0, cutOff: 1, reasons: { [reason]: 1 } })
      assert.equal(stage.tally().holds.liftedEarly, 1)
      const cut = noted.at(-1)
      assert.deepEqual([cut?.dropped, cut?.cut, cut?.beat, cut?.text], ["cutOff", reason, 1, undefined], "the live feed says where it stopped and why")
    }
  }
  // "map" is his other map event, on signing in again after the game server restarted.
  const again = scene()
  again.exchange("test.chat")
  again.a.event({ type: "map", map: "prontera", position: { x: 1, y: 1 } })
  assert.deepEqual(again.ended, [["test.chat", "mapChange"]])
})

test("what doesn't end an exchange: a roster bot's whisper or chat, a player speaking far off, an attack on someone else", () => {
  const { clock, a, b, other, exchange, ended } = scene()
  for (const bot of [a, b]) {
    bot.units.set(other.accountId, { id: other.accountId, kind: 0, name: "Cid", position: { x: 102, y: 101 } })
    bot.units.set(900002, { id: 900002, kind: 0, name: "Far", position: { x: 100 + replyReach + 4, y: 100 } })
    bot.units.set(77, { id: 77, kind: 1, name: "Kafra", position: { x: 101, y: 100 } })
  }
  exchange("test.chat")
  for (const event of [
    { type: "whisper", from: "Cid", text: "psst" }, { type: "chat", id: other.accountId, text: "Cid : hello" }, { type: "chat", id: 900002, text: "Far : hello" },
    { type: "chat", id: 77, text: "Kafra : welcome" }, { type: "chat", self: true, text: "Ann : Busy day, Ben?" }, { type: "chat", id: 123456, text: "Nobody : seen" },
    { type: "attack", source: 5555, target: other.accountId, damage: 9 }, { type: "attack", source: a.accountId, target: a.accountId, damage: 0 },
    { type: "vanish", id: other.accountId, reason: 1 }, { type: "vanish", id: a.accountId, reason: 0 }, { type: "parameter", values: { hp: 10 } },
  ]) a.event(event)
  assert.deepEqual(ended, [])
  // A player eight cells from b but six from a: only a's listener is within reply reach, and that is enough.
  a.units.set(900003, { id: 900003, kind: 0, name: "Near", position: { x: 94, y: 100 } })
  b.units.set(900003, { id: 900003, kind: 0, name: "Near", position: { x: 94, y: 100 } })
  b.event({ type: "chat", id: 900003, text: "Near : hello" })
  assert.deepEqual(ended, [], "nine cells from b")
  a.event({ type: "chat", id: 900003, text: "Near : hello" })
  assert.deepEqual(ended, [["test.chat", "playerSpoke"]], "six cells from a")
  clock.pass(20000)
  assert.deepEqual(b.spoken, [])
})

test("before each beat both bots are checked again, and an exchange that can't go on ends quietly", () => {
  /** @type {[string, (parts: ReturnType<typeof scene>) => void][]} */
  const turns = [
    ["busy", ({ b }) => void (b.errand = /** @type {any} */ ({ kind: "town" }))],
    ["busy", ({ a }) => void (a.busyDialog = true)],
    ["busy", ({ b }) => void (b.party = /** @type {any} */ ({ name: "p" }))],
    ["busy", ({ a }) => void (a.dead = true)],
    ["busy", ({ b }) => void (b.session.idle = true)],
    ["walkedOff", ({ b }) => void Object.assign(b, { walkFrom: { x: 103, y: 100 }, walkTo: { x: 104, y: 100 }, walkStart: Date.now(), walkEnd: Date.now() + 60000, position: { x: 104, y: 100 } })],
    ["walkedOff", ({ a }) => void (a.worldExplore = /** @type {any} */ ({ zone: {} }))],
    ["apart", ({ b }) => void (b.position = { x: 108, y: 100 })],
    ["gone", ({ a }) => void (a.map = "prt_fild08")],
    ["noListener", ({ a, b }) => void [a, b].forEach(bot => bot.units.clear())],
    ["switchedOff", ({ state }) => void (state.on = false)],
    ["struck", ({ state }) => void state.struck.add("test.chat")],
  ]
  for (const [reason, turn] of turns) {
    const parts = scene()
    const { clock, a, b, exchange, held, ended, stage } = parts
    exchange("test.chat")
    clock.pass(1500)
    turn(parts)
    clock.pass(1000)
    assert.deepEqual(ended, [], `${reason}: nothing happens between beats`)
    clock.pass(20000)
    assert.deepEqual(ended, [["test.chat", reason]], reason)
    assert.deepEqual([a.spoken, b.spoken], [["Busy day, Ben?"], []], `${reason}: the next beat is never said`)
    assert.deepEqual(held(), [0, 0])
    assert.equal(a.waiters.length + b.waiters.length, 0)
    assert.equal(stage.tally().exchanges.cutOff, 1)
  }
  // A bot that sits down or stands up mid-exchange is still free, and the exchange goes on.
  const sitting = scene()
  sitting.exchange("test.chat")
  sitting.b.sitting = true
  sitting.clock.pass(20000)
  assert.deepEqual(sitting.ended, [["test.chat", undefined]])
})

test("an exchange doesn't start when its bots can't play it, and a bot plays one script at a time", () => {
  const far = scene({ bAt: [108, 100] })
  assert.equal(far.exchange("test.chat"), false, "eight cells apart: the partner reach is 7")
  assert.equal(scene({ bAt: [107, 100] }).exchange("test.chat"), true, "seven is in reach")
  assert.deepEqual([far.a.spoken, far.held(), far.a.waiters.length, far.stage.tally().exchanges.started], [[], [0, 0], 0, 0], "nothing said, held or listened on")
  const alone = scene({ player: null })
  assert.equal(alone.exchange("test.chat"), false, "nobody within hearing")
  const busy = scene()
  busy.b.errand = /** @type {any} */ ({ kind: "town" })
  assert.equal(busy.exchange("test.chat"), false)
  const twice = scene()
  assert.equal(twice.exchange("test.chat"), true)
  assert.equal(twice.exchange("test.long"), false, "a is in an exchange already")
  assert.deepEqual(twice.a.spoken, ["Busy day, Ben?"])
  twice.stage.endAll()
  assert.deepEqual([twice.ended, twice.held(), twice.stage.count()], [[["test.chat", "stopped"]], [0, 0], 0], "the layer stopping ends what is playing")
})

test("a listener who arrives in the middle of an exchange has heard the card", () => {
  const { clock, a, b, exchange, heard } = scene()
  exchange("test.chat")
  clock.pass(3000)
  for (const bot of [a, b]) bot.units.set(900009, { id: 900009, kind: 0, name: "Late", position: { x: 101, y: 103 } })
  assert.equal(heard.heardAt("900009/Late", "test.chat"), undefined)
  clock.pass(3000)
  assert.equal(heard.heardAt("900009/Late", "test.chat"), clock.now(), "from the first beat they heard")
})

test("a solo thought of several messages plays in order, with no hold, and stops when its speaker gets busy", () => {
  const solo = (/** @type {ReturnType<typeof scene>} */ parts, from = 0) => {
    const script = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(card("test.thought"), { fill: { cast: { a: "Ann" } }, random: () => 0, fits: () => true }))
    return parts.stage.start({ kind: "solo", card: card("test.thought"), moment: "idle", map: "prontera", cast: { a: { username: parts.a.plan.username, name: "Ann" } }, script, from })
  }
  const whole = scene()
  assert.equal(solo(whole), true)
  assert.deepEqual(whole.a.spoken, ["First."])
  assert.deepEqual([whole.held(), whole.a.waiters.length, whole.a.acts], [[0, 0], 0, []], "no hold, no listener, no turning")
  whole.clock.pass(gapAfter("First.".length))
  assert.equal(whole.a.spoken.length, 2)
  whole.clock.pass(5000)
  assert.deepEqual(whole.a.spoken, ["First.", "Second, which runs a good deal longer than the first one did.", "Third."])
  assert.deepEqual(whole.noted.map(line => [line.part, line.beat, line.heard]), [[0, 0, 1], [1, 0, 1], [2, 0, 1]])
  assert.deepEqual(whole.stage.tally().solos, { started: 1, finished: 1, cutOff: 0 })
  // The wrapper says the first message itself and hands on the rest.
  const rest = scene()
  assert.equal(solo(rest, 1), true)
  assert.deepEqual(rest.a.spoken, [], "the first message is the wrapper's")
  rest.clock.pass(5000)
  assert.deepEqual(rest.a.spoken, ["Second, which runs a good deal longer than the first one did.", "Third."])
  // A busy bot never speaks a fork line.
  const busy = scene()
  solo(busy)
  busy.a.busyDialog = true
  busy.clock.pass(5000)
  assert.deepEqual([busy.a.spoken, busy.ended], [["First."], [["test.thought", "busy"]]])
  // Walking on between two messages, into the hearing of a player who heard this card within the window, ends it.
  const walked = scene()
  walked.heard.record("900055/Earlier", "test.thought", walked.clock.now() - 600000)
  solo(walked)
  walked.a.units.set(900055, { id: 900055, kind: 0, name: "Earlier", position: { x: 99, y: 99 } })
  walked.clock.pass(5000)
  assert.deepEqual([walked.a.spoken, walked.ended], [["First."], [["test.thought", "repeat"]]])
})

test("the performer answers false and reports, and never throws, when a bot is gone, signed out, or its session fails", () => {
  const { a, performer, faults } = scene()
  for (const act of [() => performer.say("nobody", "Hi."), () => performer.face("nobody", { x: 1, y: 1 }), () => performer.emote("nobody", "ok"), () => performer.hold("nobody", 1000), () => performer.release("nobody")]) assert.equal(act(), false)
  assert.doesNotThrow(() => performer.watch("nobody", () => {})())
  a.session.idle = true
  assert.equal(performer.say(a.plan.username, "Hi."), false, "a signed-out bot says nothing")
  a.session.idle = false
  assert.equal(performer.emote(a.plan.username, "no-such-emote"), false)
  a.session.turn = () => {
    throw new Error("the socket closed")
  }
  assert.equal(performer.face(a.plan.username, { x: 1, y: 1 }), false)
  assert.equal(performer.face(a.plan.username, { x: 100, y: 100 }), true, "facing its own cell is nothing to do")
  assert.equal(faults.length, 2)
  // A listener that throws is caught where it stands: his #event calls the waiters with no catch of its own.
  const off = performer.watch(a.plan.username, () => {
    throw new Error("boom")
  })
  assert.doesNotThrow(() => a.event({ type: "partyInvite" }))
  assert.match(faults.at(-1) ?? "", /an exchange's listener: Error: boom/)
  off()
  assert.equal(a.waiters.length, 0)
})
