// @ts-check
// The fork's living world (spec 01, phase 1d): the director (addons/atelier/server/society/director.mjs), over plain views of a
// map, with no bots at all. It does nothing while Town talk is off, on a map without a player or outside a town;
// for a listener who is due it picks the moment, the speaker, the partner and the card, in that order; it casts
// sitters first and only bots the hold reaches; it adds written cards only, never the upstream's own lines; it keeps
// a bot's fork lines 40 seconds apart, leaves a player who hasn't moved for an hour alone, and after nothing fit
// tries again within half a minute. The pace counts what the bots near a listener can say, and where that is
// nothing the wrapper still lets the upstream's lines through. Struck cards are never chosen.
import assert from "node:assert/strict"
import test from "node:test"
import { stringify } from "yaml"
import { checkContent } from "../server/society/cards.mjs"
import { chooseCard, countFitting, countSayable } from "../server/society/choose.mjs"
import { createDirector, forkGap, nearestFew, paceKept, paceLeast, retryMost, stillFor, tickEvery } from "../server/society/director.mjs"
import { placeFacts, speakerFacts } from "../server/society/facts.mjs"
import { createFix } from "../server/society/fix.mjs"
import { createObserver } from "../server/society/observe.mjs"
import { createHeard, gapFor } from "../server/society/pace.mjs"
import { partnerReach } from "../server/society/schema.mjs"
import { checkSettings, struckMost } from "../server/society/settings.mjs"
import { createSwap } from "../server/society/swap.mjs"
import { FakeBot } from "./society-fakes.mjs"

const any = { tier: "ambient", reviewed: true }
const cards = [
  { ...any, id: "solo.one", moment: "idle", cast: { a: {} }, beats: [{ who: "a", say: ["One."] }] },
  { ...any, id: "solo.two", moment: "idle", cast: { a: {} }, beats: [{ who: "a", say: ["Two."] }] },
  { ...any, id: "solo.sitter", moment: "idle", cast: { a: { "speaker.role": { any: ["sitter"] } } }, beats: [{ who: "a", say: ["I like it here."] }] },
  { ...any, id: "solo.priest", moment: "idle", cast: { a: { "speaker.role": { any: ["buffer"] } } }, beats: [{ who: "a", say: ["Blessings."] }] },
  { ...any, id: "pair.one", moment: "exchange", cast: { a: {}, b: { near: "a", within: 7 } }, beats: [{ who: "a", say: ["Hello, {b}."] }, { who: "b", say: ["Hello, {a}."] }] },
]
/** One line standing for the upstream's own: a card of his wanderer pool, which the wrapper may say and the director never adds. */
const hisLine = "Anyone seen my party?"
const content = checkContent([
  { name: "towns.yaml", text: stringify({ schema: 1, towns: { prontera: {}, louyang: {} } }) },
  { name: "test.yaml", text: stringify({ schema: 1, cards }) },
  { name: "upstream.yaml", text: stringify({ schema: 1, upstream: { wanderer: [{ say: hisLine }] } }) },
])
assert.deepEqual(content.errors, [])
const hisCard = "upstream.wanderer.anyone-seen-my-party"
assert.equal(content.cards.get(hisCard)?.pool, "wanderer")

const listener = { key: "1/Player", id: 1, name: "Player", at: { x: 100, y: 100 } }
/** A bot's plain view on the map. @param {string} name @param {number} x @param {number} y @param {Partial<import("../server/society/observe.mjs").Stand> & { role?: string }} [more] */
const stand = (name, x, y, more = {}) => ({ username: `bot_${name.toLowerCase()}`, name, at: { x, y }, free: true, sitting: false, settled: true, role: "wanderer", ...more })

/**
 * A director over one map's plain views.
 * @param {ReturnType<typeof stand>[]} speakers
 * @param {{ players?: typeof listener[], map?: string, state?: Record<string, unknown>, rolls?: number[], starts?: boolean }} [options]
 */
function directing(speakers, { players = [listener], map = "prontera", state: changes = {}, rolls = [], starts = true } = {}) {
  let now = 1000000
  /** What the director did, in order. @type {string[]} */
  const did = []
  /** @type {import("../server/society/play.mjs").Playing[]} */
  const started = []
  /** @type {import("../server/society/log.mjs").Line[]} */
  const noted = []
  const speaking = new Set()
  const heard = createHeard()
  const state = /** @type {any} */ ({ content, on: true, logging: true, hearing: 9, window: 3600000, fixedGap: 15000, playUnreviewed: true, struck: new Set(), exchangeShare: 0, names: {}, ...changes })
  let scenes = 0
  const observer = {
    scenes() {
      scenes++
      return new Map([[map, { speakers, players: new Map(players.map(player => [player.key, player])) }]])
    },
    view(/** @type {string} */ username) {
      did.push(`view ${username}`)
      const found = speakers.find(one => one.username === username)
      return found && { username, role: found.role, job: "Knight", level: 50, sitting: found.sitting, map, home: map }
    },
  }
  const stage = {
    speaking: (/** @type {string} */ username) => speaking.has(username),
    start(/** @type {import("../server/society/play.mjs").Playing} */ playing) {
      did.push(`start ${playing.kind} ${playing.card.id} ${Object.values(playing.cast).map(actor => actor.name).join("+")}`)
      if (!starts) return false
      started.push(playing)
      // As the real stage does on the first step: whoever is within hearing has heard the card.
      for (const player of players) heard.record(player.key, playing.card.id, now)
      return true
    },
  }
  let roll = 0
  const random = () => {
    did.push("random")
    return rolls[roll++] ?? 0
  }
  const director = createDirector({ observer, stage, state: () => state, heard, log: { note: line => noted.push(line) }, fits: () => true, playNow: () => now, wallNow: () => now, hearingMargin: 2, random })
  return { director, did, started, noted, heard, state, speaking, scenes: () => scenes, now: () => now, pass: (/** @type {number} */ ms) => (now += ms),
    /** Ticks every 2 seconds for `ms`. @param {number} ms */
    run(ms) {
      for (let left = ms; left > 0; left -= tickEvery) {
        now += tickEvery
        director.tick()
      }
    } }
}

test("the director does nothing while Town talk is off, on a map without a player, or outside a town with a fact sheet", () => {
  const off = directing([stand("Ann", 101, 100)], { state: { on: false } })
  off.director.tick()
  assert.deepEqual([off.scenes(), off.did, off.director.tally().ticks], [0, [], 0], "off: it doesn't even look")
  const empty = directing([stand("Ann", 101, 100)], { players: [] })
  empty.director.tick()
  assert.deepEqual([empty.scenes(), empty.did, empty.director.tally().maps], [1, [], 0], "no player on the map: nothing is asked of any bot")
  const field = directing([stand("Ann", 101, 100)], { map: "prt_fild08" })
  field.director.tick()
  assert.deepEqual([field.did, field.started], [[], []], "a field gets only the fix")
  const town = directing([stand("Ann", 101, 100)])
  town.director.tick()
  assert.equal(town.started.length, 1, "and in a town with a listener who is due, a line is added")
})

test("the observer's scenes: only maps with a player on them, from his humanMaps, with each wrapped bot as plain data", () => {
  const near = new FakeBot({ name: "Near", role: "sitter" }, "prontera", 100, 100)
  near.sitting = true
  const walker = new FakeBot({ name: "Walker" }, "prontera", 110, 100)
  Object.assign(walker, { walkFrom: { x: 100, y: 100 }, walkTo: { x: 110, y: 100 }, walkStart: Date.now() - 1000, walkEnd: Date.now() + 1000 })
  const hunter = new FakeBot({ name: "Hunter", role: "hunter" }, "prontera", 105, 100)
  const visitor = new FakeBot({ name: "Visitor", home: { map: "geffen" } }, "prontera", 106, 100)
  const lonely = new FakeBot({ name: "Lonely" }, "louyang", 50, 50)
  const elsewhere = new FakeBot({ name: "Elsewhere" }, "geffen", 50, 50)
  const out = new FakeBot({ name: "Out" }, "prontera", 107, 100)
  out.session.idle = true
  const fighter = new FakeBot({ name: "Fighter", role: "battleground" }, "prontera", 108, 100)
  const bots = [near, walker, hunter, visitor, lonely, elsewhere, out, fighter]
  near.sees("Player", 103, 103)
  elsewhere.sees("Unseen", 51, 51)
  const observer = createObserver({ bots, humanMaps: new Set(["prontera", "louyang"]), names: new Set(bots.map(bot => bot.plan.name)) })
  observer.wrapNew(text => text, () => {})
  const scenes = observer.scenes(Date.now())
  assert.deepEqual([...scenes.keys()], ["prontera"], "louyang is in his humanMaps with nobody seen on it; geffen isn't in it")
  const scene = /** @type {import("../server/society/observe.mjs").Scene} */ (scenes.get("prontera"))
  assert.deepEqual([...scene.players.values()].map(player => [player.name, player.at]), [["Player", { x: 103, y: 103 }]])
  assert.deepEqual(scene.speakers.map(one => [one.name, one.free, one.sitting, one.settled]), [
    ["Near", true, true, true], ["Walker", false, false, true], ["Hunter", true, false, false], ["Visitor", true, false, false],
  ], "a walking bot isn't free; a hunter and a bot away from home aren't in the town routine the hold reaches; signed-out and battleground bots are left out")
  assert.ok(scene.speakers.every(one => Object.values(one).every(value => typeof value !== "function" && !(value instanceof FakeBot))), "plain data")
  assert.deepEqual(observer.view("bot_near"), { username: "bot_near", job: "Knight", role: "sitter", level: 50, sitting: true, map: "prontera", home: undefined, life: undefined, questDoneAt: undefined, carries: undefined, jobId: undefined, cast: undefined })
  assert.equal(observer.view("nobody"), undefined)
  assert.equal(observer.actor("bot_fighter"), undefined, "a battleground bot is never wrapped, so never cast")
})

test("the order: the moment, then the speaker, then the partner, then the card, asking about no bot but the two it casts", () => {
  const speakers = [stand("Ann", 101, 100), stand("Ben", 103, 100), stand("Cid", 104, 104), stand("Dee", 96, 100), stand("Eve", 100, 105), stand("Far", 100, 108)]
  const pair = directing(speakers, { state: { exchangeShare: 1 } })
  pair.director.tick()
  const views = pair.did.filter(step => step.startsWith("view"))
  assert.deepEqual(views, ["view bot_ann", "view bot_ben"], "of six bots near, only the speaker and the partner are looked at")
  assert.deepEqual(pair.did.slice(0, 2), ["random", "random"], "first the moment is drawn, then the speaker among the nearest few")
  assert.ok(pair.did.indexOf("view bot_ann") > 1 && pair.did.indexOf("view bot_ben") > pair.did.indexOf("view bot_ann"), "then the partner")
  assert.equal(pair.did.at(-1), "start exchange pair.one Ann+Ben", "and the card last")
  assert.ok(pair.did.slice(pair.did.indexOf("view bot_ben")).filter(step => step === "random").length >= 1, "the card is drawn after both are known")
  assert.deepEqual([pair.director.tally().exchangesCast, pair.director.tally().solo], [1, 0])
  const [playing] = pair.started
  assert.deepEqual([playing.kind, playing.moment, playing.added, playing.cast, playing.script.steps.map(step => step.text)], [
    "exchange", "exchange", true, { a: { username: "bot_ann", name: "Ann" }, b: { username: "bot_ben", name: "Ben" } }, ["Hello, Ben.", "Hello, Ann."],
  ])
  // A solo moment looks at one bot.
  const solo = directing(speakers)
  solo.director.tick()
  assert.deepEqual(solo.did.filter(step => step.startsWith("view")), ["view bot_ann"])
  assert.match(solo.did.at(-1) ?? "", /^start solo solo\.(one|two) Ann$/)
})

test("the speaker: a free bot within hearing less one, at random among the nearest few, never one that is speaking", () => {
  const speakers = [stand("N1", 101, 100), stand("N2", 102, 100), stand("N3", 103, 100), stand("N4", 104, 100), stand("N5", 105, 100), stand("N6", 106, 100), stand("Far", 109, 100), stand("Busy", 100, 101, { free: false })]
  const pick = (/** @type {number} */ roll) => {
    const one = directing(speakers, { rolls: [0.9, roll] })
    one.director.tick()
    return one.started[0].cast.a.name
  }
  assert.deepEqual([pick(0), pick(0.21), pick(0.99)], ["N1", "N2", `N${nearestFew}`], "the sixth nearest is never picked")
  const only = directing([stand("Far", 109, 100), stand("Busy", 100, 101, { free: false })])
  only.director.tick()
  assert.deepEqual([only.started, only.director.tally().noSpeaker], [[], 1], "nine cells off is past hearing less one, and a bot that isn't free is never cast")
  const edge = directing([stand("Edge", 108, 108)])
  edge.director.tick()
  assert.equal(edge.started[0]?.cast.a.name, "Edge", "eight cells off, in the square, can be heard")
  const midway = directing([stand("Ann", 101, 100), stand("Ben", 102, 100)])
  midway.speaking.add("bot_ann")
  midway.director.tick()
  assert.equal(midway.started[0].cast.a.name, "Ben", "a bot in the middle of an exchange is passed over")
})

test("an exchange is cast from bots the hold reaches, sitters first, with the nearest partner within 7 cells and within hearing", () => {
  assert.equal(partnerReach, 7, "the upstream's town routine keeps bots about 6 cells apart")
  const exchange = (/** @type {ReturnType<typeof stand>[]} */ speakers, rolls = [0, 0]) => {
    const one = directing(speakers, { state: { exchangeShare: 1 }, rolls })
    one.director.tick()
    return one.did.at(-1)
  }
  // The sitter is cast before the nearer bot standing, and its partner is the sitter beside it rather than the nearer stander.
  assert.equal(exchange([stand("Stander", 101, 100), stand("Sitter", 104, 100, { sitting: true }), stand("Near", 105, 100), stand("Seat", 107, 100, { sitting: true })]), "start exchange pair.one Sitter+Seat")
  // Among partners of one kind, the nearest to the speaker.
  assert.equal(exchange([stand("Ann", 101, 100), stand("Three", 104, 100), stand("Two", 101, 102)]), "start exchange pair.one Ann+Two")
  // Seven cells from the speaker is in reach, eight is too far; the next speaker with someone in reach is taken instead.
  assert.equal(exchange([stand("Ann", 100, 101), stand("Ben", 107, 101)]), "start exchange pair.one Ann+Ben")
  assert.match(String(exchange([stand("Ann", 100, 101), stand("Ben", 108, 101)])), /^start solo /)
  assert.equal(exchange([stand("Alone", 100, 95), stand("Ben", 106, 104), stand("Cid", 106, 107)]), "start exchange pair.one Ben+Cid")
  // A partner must be within hearing of the listener too.
  assert.match(String(exchange([stand("Ann", 108, 100), stand("Out", 111, 100)])), /^start solo /)
  // A hunter passing through, or a bot away from home, can't be held, so neither is cast in an exchange.
  assert.match(String(exchange([stand("Ann", 101, 100), stand("Hunter", 102, 100, { settled: false })])), /^start solo solo\.\w+ (Ann|Hunter)$/)
  assert.match(String(exchange([stand("Hunter", 101, 100, { settled: false }), stand("Other", 102, 100, { settled: false })])), /^start solo /)
  // The host's share of moments: none at 0, all at 1 when a pair stands close enough.
  const never = directing([stand("Ann", 101, 100), stand("Ben", 102, 100)], { state: { exchangeShare: 0 } })
  never.director.tick()
  assert.match(never.did.at(-1) ?? "", /^start solo /)
  // An exchange that can't start falls back to a solo line from its speaker.
  const refused = directing([stand("Ann", 101, 100), stand("Ben", 102, 100)], { state: { exchangeShare: 1 }, starts: false })
  refused.director.tick()
  assert.deepEqual(refused.did.filter(step => step.startsWith("start")).map(step => step.split(" ")[1]), ["exchange", "solo"])
})

test("a line is added only when a listener is due and none came, and every listener within hearing must be due", () => {
  // A no-repeat window of 10 seconds, so that the two lines any bot can say never run out.
  const one = directing([stand("Ann", 101, 100), stand("Ben", 102, 100), stand("Cid", 103, 100)], { state: { window: 10000 } })
  one.run(60000)
  assert.equal(one.started.length, 4, "one line each 15 seconds: the fixed gap")
  // A line of the upstream's that was swapped for a card has been heard: the listener isn't due, and nothing is added.
  const swapped = directing([stand("Ann", 101, 100), stand("Ben", 102, 100), stand("Cid", 103, 100)])
  for (let turn = 0; turn < 10; turn++) {
    swapped.heard.record(listener.key, `swapped.${turn}`, swapped.now())
    swapped.run(10000)
  }
  assert.deepEqual([swapped.started, swapped.did], [[], []], "with a line every 10 seconds from his pacer, the director adds none and asks about no bot")
  swapped.run(6000)
  assert.equal(swapped.started.length, 1, "and adds one as soon as none came for a gap")
  // A second player within hearing of the speaker who heard a line a moment ago keeps the moment from playing.
  const second = { key: "2/Second", id: 2, name: "Second", at: { x: 108, y: 100 } }
  const two = directing([stand("Ann", 101, 100), stand("Ben", 102, 100)], { players: [listener, second] })
  two.director.tick()
  assert.equal(two.started.length, 1)
  two.pass(14000)
  two.heard.record(second.key, "other.line", two.now())
  two.run(4000)
  assert.deepEqual([two.started.length, two.director.tally().notDue > 0], [1, true], "Player is due again, Second isn't")
  two.run(12000)
  assert.equal(two.started.length, 2)
})

test("matching the writing, the director adds no line sooner than the host's shortest gap (IDEA-002)", () => {
  // A no-repeat window of 10 seconds makes the writing's own gap a fraction of a second, so the floor sets the pace.
  const bots = () => [stand("Ann", 101, 100), stand("Ben", 102, 100), stand("Cid", 103, 100)]
  const standard = directing(bots(), { state: { fixedGap: undefined, window: 10000 } })
  standard.run(60000)
  assert.equal(standard.started.length, 4, "15 seconds by default")
  const slower = directing(bots(), { state: { fixedGap: undefined, window: 10000, shortest: 30000 } })
  slower.run(60000)
  assert.deepEqual([slower.started.length, slower.director.gapOf(listener.key)], [2, 30000], "every 30 seconds with the floor at 30")
})

test("a bot says a fork line at most once every 40 seconds outside an exchange, counting the wrapper's lines and an exchange's end", () => {
  const one = directing([stand("Ann", 101, 100)])
  one.run(tickEvery)
  assert.equal(one.started.length, 1)
  one.run(forkGap - tickEvery)
  assert.deepEqual([one.started.length, one.director.tally().noSpeaker > 0], [1, true], "the listener is due again after 15 seconds, but Ann isn't")
  one.run(tickEvery)
  assert.equal(one.started.length, 2, "40 seconds after her line")
  const told = directing([stand("Ann", 101, 100)])
  told.director.spoke("bot_ann", told.now())
  told.run(forkGap - tickEvery)
  assert.equal(told.started.length, 0, "a card the wrapper put in her mouth counts too")
  told.run(tickEvery)
  assert.equal(told.started.length, 1)
})

test("a player who hasn't moved for an hour isn't a listener for the director, until they move again", () => {
  assert.equal(stillFor, 3600000, "a player who stands and listens for an hour is served, as the spec's goal says")
  const speakers = [stand("Ann", 101, 100), stand("Ben", 102, 100), stand("Cid", 103, 100), stand("Dee", 104, 100)]
  const player = { ...listener, at: { x: 100, y: 100 } }
  const one = directing(speakers, { players: [player], state: { window: 10000 } })
  one.run(stillFor - tickEvery)
  const before = one.started.length
  assert.ok(before > 200, `lines for the whole hour they stand there (${before})`)
  one.run(10 * 60000)
  assert.deepEqual([one.started.length, one.director.tally().still], [before, 1], "none once they have stood still for an hour")
  player.at = { x: 101, y: 101 }
  one.run(tickEvery)
  assert.deepEqual([one.started.length, one.director.tally().still], [before + 1, 0], "one step, and they are a listener again")
})

test("after nothing fit, the next try comes a gap later and within half a minute, and the record says so once", () => {
  assert.equal(retryMost, 30000)
  const long = directing([stand("Ann", 101, 100), stand("Ben", 102, 100)], { state: { struck: new Set(cards.map(card => card.id)), fixedGap: 600000 } })
  long.run(retryMost)
  assert.deepEqual([long.started, long.director.tally().nothingFit], [[], 1], "one try, not one every 2 seconds")
  assert.deepEqual(long.noted.map(line => [line.dropped, line.heard, line.added, line.text]), [["nothingFit", 1, true, undefined]])
  long.run(10 * 60000)
  assert.equal(long.director.tally().nothingFit, 21, "then one every half minute, though the gap is ten minutes")
  assert.equal(long.noted.length, 1, "the record says it once, not at every try")
  const short = directing([stand("Ann", 101, 100), stand("Ben", 102, 100)], { state: { struck: new Set(cards.map(card => card.id)) } })
  short.run(60000)
  assert.equal(short.director.tally().nothingFit, 4, "a gap shorter than half a minute is waited as it is: 15 seconds")
  // Once a card can play again, it does, and a later "nothing fit" is recorded anew.
  short.state.struck = new Set(cards.map(card => card.id).filter(id => id !== "solo.one"))
  short.run(16000)
  assert.deepEqual(short.started.map(playing => playing.card.id), ["solo.one"])
  short.run(60000)
  assert.equal(short.noted.length, 2)
})

test("matching the writing: one nothing-fit never silences a listener, who hears a line within seconds of walking to where bots have one", () => {
  // At the gate one Priest stands, with three cards to say: a gap of half an hour. The player heard all three
  // within the hour, the last of them 31 minutes ago, so they are due and nothing fits.
  const gate = stand("Priest", 101, 100, { role: "buffer" })
  const plaza = [stand("Ann", 151, 100), stand("Ben", 153, 100)]
  const player = { ...listener, at: { x: 100, y: 100 } }
  const one = directing([gate, ...plaza], { players: [player], state: { fixedGap: undefined, exchangeShare: 1 } })
  for (const id of ["solo.one", "solo.two", "solo.priest"]) one.heard.record(player.key, id, one.now() - 31 * 60000)
  one.run(tickEvery)
  assert.deepEqual([one.director.gapOf(player.key), one.director.tally().nothingFit, one.noted.length], [30 * 60000, 1, 1])
  one.run(retryMost)
  assert.equal(one.director.tally().nothingFit, 2, "the next try is half a minute on, not half an hour")
  // They walk 50 cells to the plaza, where two bots stand who can play the exchange they haven't heard.
  player.at = { x: 150, y: 100 }
  one.run(paceLeast + tickEvery)
  assert.deepEqual(one.started.map(playing => `${playing.kind} ${playing.card.id}`), ["exchange pair.one"], "a line within seconds of arriving: the new count ended the wait")
})

test("matching the writing: where no bot near has a written card to say, the director tries nothing and records nothing", () => {
  const matching = { fixedGap: undefined }
  // Nobody free in hearing: nothing sayable at all.
  const nobody = directing([stand("Far", 120, 100)], { state: matching })
  nobody.run(60000)
  assert.deepEqual([nobody.director.gapOf(listener.key), nobody.started, nobody.noted], [Infinity, [], []])
  assert.deepEqual(nobody.director.tally().pace, [{ gapSeconds: null, sayable: 0, addable: 0 }])
  // A new player by a hunter who pauses near them: a free bot in reach, a listener who has heard nothing, and no
  // card it could say. Nothing is tried, so no wait is set that could outlast the bots who arrive later.
  const speakers = [stand("Hunter", 101, 100, { role: "hunter", settled: false })]
  const hunter = directing(speakers, { state: { ...matching, struck: new Set(cards.map(card => card.id)) } })
  hunter.run(60000)
  assert.deepEqual([hunter.did.filter(step => step.startsWith("start")), hunter.noted, hunter.director.tally().nothingFit], [[], [], 0])
  assert.ok(hunter.director.tally().nothingToAdd >= 29, "it is asked at every tick, and each time has nothing to add")
  hunter.state.struck = new Set()
  hunter.run(tickEvery)
  assert.equal(hunter.started.length, 1, "as soon as the content has a card for the bot there, a line is added")
  // Only the upstream's own line can be said here: the gap follows it, for the wrapper, but the director adds nothing.
  const his = directing([stand("Wanderer", 101, 100)], { state: { ...matching, struck: new Set(cards.map(card => card.id)) } })
  his.run(60000)
  assert.deepEqual(his.director.tally().pace, [{ gapSeconds: 5400, sayable: 1, addable: 0 }])
  assert.deepEqual([his.started, his.noted], [[], []])
})

test("the director adds written cards only: the upstream's own tagged lines are left to his pacer", () => {
  const one = directing([stand("Ann", 101, 100), stand("Ben", 103, 100), stand("Cid", 105, 100)], { state: { window: 10000 } })
  one.run(10 * 60000)
  assert.ok(one.started.length > 30)
  assert.ok(one.started.every(playing => !playing.card.pool && playing.card.id.startsWith("solo.")), "a wanderer could say his line too, and the director never picks it")
  // Choosing itself: his line is a card for the wrapper, and left out when only written cards are asked for.
  const moment = { place: placeFacts(content.places, "prontera", listener.at), cast: { a: { facts: speakerFacts({ username: "x", role: "wanderer" }, 0), at: listener.at } },
    listeners: [], heard: createHeard(), now: 0, window: 3600000, struck: new Set(["solo.one", "solo.two"]), random: Math.random }
  assert.equal(chooseCard(content, "idle", moment)?.card.id, hisCard)
  assert.equal(chooseCard(content, "idle", { ...moment, written: true }), undefined)
})

test("the wrapper never drops the upstream's line because the director's count found nothing: it falls back to the place", () => {
  const heard = createHeard()
  let now = 5000000
  /** @type {number | undefined} */
  let directed = Infinity
  const state = /** @type {any} */ ({ content, fix: createFix({ lines: { wanderer: [hisLine] }, roles: ["wanderer"], content }), on: true, logging: false, hearing: 9, window: 3600000,
    fixedGap: undefined, playUnreviewed: true, struck: new Set(), exchangeShare: 0.25, names: {} })
  const swap = createSwap({ state: () => state, kindOf: () => ({ kind: "other" }), heard, log: { note() {} }, fits: () => true, playNow: () => now, wallNow: () => now, random: () => 0, gapOf: () => directed })
  // A wanderer 10 cells from the player: heard, though past the bots the director counts (hearing less one).
  const look = () => ({ username: "bot_w", name: "Wanderer", map: "prontera", at: { x: 110, y: 100 }, busy: false, view: { username: "bot_w", role: "wanderer" }, listeners: [{ key: listener.key, at: listener.at }], peopled: true })
  const said = swap.decide(hisLine, look)
  assert.equal(typeof said, "string", "a card is said in place of his line, as after phase 1b")
  assert.deepEqual([swap.tally().swapped, swap.tally().notDue], [1, 0])
  // By the place, five solo cards fit: a gap of 18 minutes. Within it his next line is held back, and after it one plays.
  now += 17 * 60000
  assert.equal(swap.decide(hisLine, look), undefined)
  now += 2 * 60000
  assert.equal(typeof swap.decide(hisLine, look), "string")
  assert.deepEqual([swap.tally().swapped, swap.tally().notDue], [2, 1])
  // A count that found something is the director's to keep: its gap holds.
  directed = 45 * 60000
  now += 30 * 60000
  assert.equal(swap.decide(hisLine, look), undefined, "30 minutes into a gap of 45")
  now += 15 * 60000
  assert.equal(typeof swap.decide(hisLine, look), "string")
  // A listener the director hasn't met yet gets the place count too.
  directed = undefined
  now += 20 * 60000
  assert.equal(typeof swap.decide(hisLine, look), "string")
})

test("the pace counts the cards a free bot near the listener can say, not the cards that fit the place", () => {
  const matching = { fixedGap: undefined }
  const spot = placeFacts(content.places, "prontera", listener.at, 9)
  assert.equal(countFitting(content, spot), 6, "by place alone, every card fits")
  // Only Priests stand here, alone: the two general lines and their own, and no exchange.
  const priests = directing([stand("P1", 101, 100, { role: "buffer" }), stand("P2", 108, 108, { role: "buffer" })], { state: matching })
  priests.director.tick()
  assert.equal(priests.director.tally().pace[0].sayable, 3)
  assert.equal(priests.director.gapOf(listener.key), gapFor(3, { window: 3600000 }), "the window times 1.5 over three cards: half an hour")
  // Two bots within reach of each other can also play the exchange; a sitter adds its own line.
  const crowd = directing([stand("P1", 101, 100, { role: "buffer" }), stand("S1", 103, 100, { role: "sitter", sitting: true })], { state: matching })
  crowd.director.tick()
  assert.equal(crowd.director.tally().pace[0].sayable, 5)
  // A pair the hold can't reach plays no exchange; bots that aren't free, or stand past hearing, say nothing.
  const loose = directing([stand("W1", 101, 100, { settled: false }), stand("W2", 102, 100, { settled: false }), stand("S1", 103, 100, { role: "sitter", free: false }), stand("P9", 115, 100, { role: "buffer" })], { state: matching })
  loose.director.tick()
  assert.deepEqual(loose.director.tally().pace[0], { gapSeconds: 1800, sayable: 3, addable: 2 }, "two written lines and his own, which sets the gap with them")
  // The count is kept half a minute, then taken again; a fixed gap counts nothing.
  const speakers = [stand("P1", 101, 100, { role: "buffer" })]
  const kept = directing(speakers, { state: matching })
  kept.director.tick()
  speakers.push(stand("S1", 103, 100, { role: "sitter" }))
  kept.run(paceKept - tickEvery)
  assert.equal(kept.director.tally().pace[0].sayable, 3)
  kept.run(tickEvery)
  assert.equal(kept.director.tally().pace[0].sayable, 5)
  // A listener who walks is counted again after 4 cells, but at most once in 6 seconds however far they go.
  const walker = { ...listener, at: { x: 100, y: 100 } }
  const walking = directing([stand("P1", 101, 100, { role: "buffer" })], { players: [walker], state: matching })
  for (let step = 0; step < 30; step++) {
    walker.at = { x: 100 + (step % 2) * 5, y: 100 }
    walking.run(tickEvery)
  }
  assert.equal(walking.director.tally().counts, 60000 / paceLeast, "ten counts in a minute of walking, not thirty")
  const fixed = directing(speakers)
  fixed.director.tick()
  assert.deepEqual([fixed.director.gapOf(listener.key), fixed.director.tally().pace, fixed.director.tally().counts], [15000, [{ gapSeconds: 15, sayable: null, addable: null }], 0])
  assert.equal(fixed.director.gapOf("9/Stranger"), undefined, "a listener it hasn't met has no gap yet: the wrapper falls back to the place")
  // countSayable itself, on plain facts.
  const facts = (/** @type {string} */ role) => speakerFacts({ username: "x", role }, 0)
  const place = placeFacts(content.places, "prontera", listener.at)
  assert.deepEqual(countSayable(content, []), { sayable: 0, addable: 0 })
  assert.deepEqual(countSayable(content, [{ place, facts: facts("wanderer"), paired: false }]), { sayable: 3, addable: 2 }, "his own line counts toward the gap, and isn't the director's to add")
  assert.deepEqual(countSayable(content, [{ place, facts: facts("wanderer"), paired: true }]), { sayable: 3, addable: 2 }, "one bot alone plays no exchange")
  assert.deepEqual(countSayable(content, [{ place, facts: facts("wanderer"), paired: true }, { place, facts: facts("sitter"), paired: true }]), { sayable: 5, addable: 4 })
  assert.deepEqual(countSayable(content, [{ place, facts: facts("wanderer"), paired: true }, { place, facts: facts("sitter"), paired: true }], { struck: new Set(["pair.one", "solo.one", hisCard]) }), { sayable: 2, addable: 2 })
})

test("struck cards are never chosen: the settings' list, choosing, both counts and the director", () => {
  assert.deepEqual(checkSettings({ struck: ["solo.one", "pair.one", "solo.one"] }), { settings: { ...checkSettings(undefined).settings, struck: ["solo.one", "pair.one"] }, problems: [] })
  assert.deepEqual(checkSettings({}).settings.struck, [])
  assert.match(checkSettings({ struck: "solo.one" }).problems[0], /struck is a list of card ids/)
  assert.deepEqual([checkSettings({ struck: ["a", 7, "", null] }).settings.struck, checkSettings({ struck: ["a", 7] }).problems.length], [["a"], 1])
  const many = checkSettings({ struck: Array.from({ length: struckMost + 5 }, (_, index) => `card.${index}`) })
  assert.deepEqual([many.settings.struck.length, many.problems.length], [struckMost, 1])
  // Choosing: with every other card struck, the one left is the only one ever picked.
  const place = placeFacts(content.places, "prontera", listener.at)
  const moment = { place, cast: { a: { facts: speakerFacts({ username: "x", role: "sitter" }, 0), at: listener.at } }, listeners: [], heard: createHeard(), now: 0, window: 3600000, random: Math.random }
  for (let turn = 0; turn < 200; turn++) assert.equal(chooseCard(content, "idle", { ...moment, struck: new Set(["solo.one", "solo.sitter"]) })?.card.id, "solo.two")
  assert.equal(chooseCard(content, "idle", { ...moment, struck: new Set(["solo.one", "solo.two", "solo.sitter"]) }), undefined)
  assert.equal(countFitting(content, place, { struck: new Set(["solo.one", "pair.one"]) }), 4)
  // The director: a struck exchange is never cast, and a struck line never added.
  const one = directing([stand("Ann", 101, 100), stand("Ben", 102, 100), stand("Cid", 103, 100)], { state: { exchangeShare: 1, struck: new Set(["pair.one", "solo.two"]), window: 10000 } })
  one.run(120000)
  assert.ok(one.started.length >= 6, `lines were added (${one.started.length})`)
  assert.deepEqual([...new Set(one.started.map(playing => playing.card.id))], ["solo.one"])
})
