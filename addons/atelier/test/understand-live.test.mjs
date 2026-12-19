// @ts-check
// Being understood (spec 02, phase 2b) through the layer as the bot process runs it: the society layer's start(),
// the observer's `understand` on each bot, the claims, the line built at claim time and said after the typing delay,
// the per-player budget, the flood rule, the whisper hint, the busy line, the fallback, the slice's own fault counter,
// and the switch. Bots are fakes with his Bot's public fields; the install's names are the synthetic tables in
// data/understand-install, copied into a temporary checkout, never a host's .bifrost.
import assert from "node:assert/strict"
import { cpSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { buildTravelGraph } from "../../../server/bots/travel.mjs"
import { installFixture, readCorpus } from "../scripts/understand-harness.mjs"
import { start } from "../server/society/index.mjs"
import { understandDir } from "../server/society/understand/content.mjs"
import { createUnderstanding } from "../server/society/understand/index.mjs"
import { understoodDefaults } from "../server/society/understand/settings.mjs"
import { FakeBot, handClock, tempRoot, writeSettings } from "./society-fakes.mjs"
import { splitLinks } from "../web/item-link.mjs"
import { createLife, remember } from "../../../server/world/life.mjs"
import { greetingOf, rosterOf } from "../server/society/understand/greet.mjs"

// Gear links: a bot's answer names its gear as item links. These tests read what it said, so its whispers and party
// lines are kept with the links read back as words (the synthetic install's names); `sent` keeps them as sent.
const itemsDir = new URL("./data/understand-install/items/", import.meta.url)
/** @type {Map<number, string>} */
const itemNames = new Map(readdirSync(itemsDir).filter(file => /^\d+\.json$/.test(file))
  .flatMap(file => Object.entries(JSON.parse(readFileSync(new URL(file, itemsDir), "utf8"))).map(([id, entry]) => [Number(id), entry.name])))
const asWords = (/** @type {string} */ text) => splitLinks(text).map(part => (typeof part === "string" ? part : `${part.item.refine ? `+${part.item.refine} ` : ""}${itemNames.get(part.item.id)}`)).join("")

/** A fake bot with what an answer reads: gear, skills, its class, its map's size, and his session's whisper and party speech. */
class AnswerBot extends FakeBot {
  /** @type {string[]} */ whispers = []
  /** @type {string[]} */ partyLines = []
  /** @type {string[]} */ sent = []
  inventory = new Map([[1, { id: 1171, equipped: 34, refine: 10, cards: [4140, 4140, 0, 0], count: 1 }], [2, { id: 501, count: 30 }]])
  learnedSkills = new Map([[34, 10], [29, 10], [28, 10]])
  look = { job: 7 }
  job = { id: 7, jobLevel: 50 }
  grid = { width: 312, height: 392 }
  /** @type {number | undefined} */ target = undefined
  lastHitAt = 0
  /** @type {any} */ party = undefined
  /** @type {any} his world life (server/world/life.mjs), for a remembered player's whispers */ life = undefined
  sp = 500
  maxSp = 600
  /** @param {ConstructorParameters<typeof FakeBot>} args */
  constructor(...args) {
    super(...args)
    const session = /** @type {any} */ (this.session)
    session.whisper = (/** @type {string} */ to, /** @type {string} */ text) => {
      this.sent.push(text)
      this.whispers.push(`${to}: ${asWords(text)}`)
    }
  }
  /** @param {string} text */
  partySay(text) {
    this.sent.push(text)
    this.partyLines.push(asWords(text))
  }
  /** The fork's `understand`, which the observer puts on the bot. @returns {(...args: any[]) => boolean} */
  get ask() {
    return /** @type {any} */ (this).understand
  }
}

const warps = JSON.parse(readFileSync(path.join(installFixture, "warps.json"), "utf8"))
/** @param {AnswerBot[]} bots @param {Record<string, unknown>} [understood] */
async function world(bots, understood = {}, llm = false) {
  const root = tempRoot()
  cpSync(installFixture, path.join(root, ".bifrost", "locale", "en"), { recursive: true })
  writeSettings(root, { understood: { on: true, playUnreviewed: true, ...understood } })
  const clock = handClock()
  /** @type {string[]} */
  const logged = []
  const layer = await start({
    bots, humanMaps: new Set(["prontera"]), names: new Set(bots.map(bot => bot.plan.name)), root, log: message => logged.push(message),
    timers: false, wall: clock.now, schedule: clock.schedule, travelGraph: buildTravelGraph(warps), admin: () => ({ llm, warper: { enabled: true, mode: "all" } }),
  })
  return { root, clock, layer, logged }
}
const said = (/** @type {AnswerBot[]} */ bots) => bots.flatMap(bot => [...bot.spoken, ...bot.whispers, ...bot.partyLines])

test("off by default: every hook answers false for every corpus message, and nothing is said", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const root = tempRoot()
  const clock = handClock()
  const layer = await start({ bots: [bot], humanMaps: new Set(["prontera"]), names: new Set(["Mira"]), root, timers: false, wall: clock.now, schedule: clock.schedule })
  const corpus = await readCorpus()
  const id = bot.sees("Tester", 151, 180)
  for (const entry of corpus.messages) {
    assert.equal(bot.ask("whisper", { from: "Tester", text: entry.say }), false, entry.say)
    assert.equal(bot.ask("public", { id, text: `Tester : ${entry.say}` }, bot.units.get(id)), false, entry.say)
    bot.party = { name: "pt", members: new Map([[1, { name: "Tester", accountId: 1, online: true, leader: true }], [bot.accountId, { name: "Mira", accountId: bot.accountId, online: true }]]) }
    assert.equal(bot.ask("party", { accountId: 1, text: `Tester : ${entry.say}` }), false, entry.say)
    bot.party = undefined
  }
  clock.pass(10000)
  assert.deepEqual(said([bot]), [])
  await layer.stop()
})

test("a whispered question is taken, and answered from the bot's real state after the typing delay", async () => {
  const bot = new AnswerBot({ name: "Mira", level: 92 }, "prontera", 150, 180)
  const { clock, layer } = await world([bot])
  assert.equal(bot.ask("whisper", { from: "Tester", text: "what lvl are you" }), true)
  assert.deepEqual(bot.whispers, [], "nothing yet: the line waits its typing delay")
  clock.pass(3000)
  assert.equal(bot.whispers.length, 1)
  assert.match(bot.whispers[0], /^Tester: .*level 92 Knight/)
  assert.equal(bot.ask("whisper", { from: "Other", text: "what are you using" }), true)
  clock.pass(3000)
  assert.match(bot.whispers[1], /^Other: .*a \+10 Zweihander with two Abysmal Knight Cards in it/)
  // The Zweihander was sent as its link, the exact piece, and the record of what was said keeps the words.
  assert.deepEqual(splitLinks(bot.sent[1]).filter(part => typeof part !== "string").map(part => typeof part !== "string" && part.item), [{ id: 1171, refine: 10, cards: [4140, 4140], location: 34, gear: true }])
  const record = layer.live().maps.prontera.filter((/** @type {any} */ line) => line.kind === "answer")
  assert.deepEqual(record.map((/** @type {any} */ line) => line.intent), ["level", "gear"])
  for (const line of record) assert.ok(!/Tester|Other/.test(JSON.stringify(line)), "no player's name or words are kept")
  assert.ok(!JSON.stringify(record).includes("<ITEML>"))
  // A player's own item link is read as the words it shows: the question is understood as the one typed out.
  assert.equal(bot.ask("whisper", { from: "Third", text: "is that a <ITEML>0000y1iT%0a&00'00)00)00)00)00</ITEML>" }), true)
  clock.pass(3000)
  assert.match(bot.whispers[2], /^Third: .*Zweihander/)
  await layer.stop()
})

test("a crowd of thirty bots near the fountain gives one answer, and every bot skips his reply", async () => {
  const bots = Array.from({ length: 30 }, (_, n) => new AnswerBot({ name: `Bot${String.fromCharCode(97 + (n % 26))}${n}` }, "prontera", 155 + (n % 6), 185 + Math.floor(n / 6)))
  const { clock, layer } = await world(bots)
  const answers = bots.map(bot => {
    const id = bot.sees("Tester", 157, 187)
    return bot.ask("public", { id, text: "Tester : where is the kafra?" }, bot.units.get(id))
  })
  assert.deepEqual(answers, bots.map(() => true), "all of them leave it to the fork")
  clock.pass(6000)
  const speakers = bots.filter(bot => bot.spoken.length)
  assert.equal(speakers.length, 1, "one bot answers")
  assert.match(speakers[0].spoken.join(" "), /Kafra/)
  await layer.stop()
})

test("a bot reacting for Being noticed is left out of a crowd answer, so it never answers and reacts at once (the lead's review of 2f, item 6)", async () => {
  const near = new AnswerBot({ name: "Nearest" }, "prontera", 151, 180)
  const other = new AnswerBot({ name: "Other" }, "prontera", 154, 180)
  const root = tempRoot()
  cpSync(installFixture, path.join(root, ".bifrost", "locale", "en"), { recursive: true })
  writeSettings(root, { understood: { on: true, playUnreviewed: true }, noticed: { on: true } })
  const clock = handClock()
  const layer = await start({
    bots: [near, other], humanMaps: new Set(["prontera"]), names: new Set(["Nearest", "Other"]), root,
    timers: false, wall: clock.now, schedule: clock.schedule, travelGraph: buildTravelGraph(warps), admin: () => ({ llm: false, warper: { enabled: true, mode: "all" } }),
  })
  // One player, one unit id, as the game gives it to every bot that sees them.
  const id = near.sees("Tester", 150, 180)
  other.units.set(id, { id, kind: 0, name: "Tester", position: { x: 150, y: 180 } })
  const ids = [id, id]
  await layer.run("noticed")
  // A Blessing from the player on the nearest bot: it is about to thank them.
  near.event({ type: "skillEffect", skill: 34, amount: 10, target: near.accountId, source: ids[0], ok: true })
  const answers = [near, other].map((bot, index) => bot.ask("public", { id: ids[index], text: "Tester : where is the kafra?" }, bot.units.get(ids[index])))
  assert.deepEqual(answers, [true, true])
  clock.pass(6000)
  assert.ok(other.spoken.some(line => /Kafra/.test(line)), "the other bot answers")
  assert.ok(!near.spoken.some(line => /Kafra/.test(line)), "the reacting bot doesn't")
  assert.ok(near.spoken.length >= 1, "it thanked the player")
  await layer.stop()
})

test("a public question addressed to one bot is answered by that bot; a you-question to the crowd needs one bot near", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const galen = new AnswerBot({ name: "Galen" }, "prontera", 152, 180)
  const { clock, layer } = await world([mira, galen])
  const asked = (/** @type {AnswerBot} */ bot, /** @type {string} */ text) => {
    const id = bot.sees("Tester", 151, 181)
    return bot.ask("public", { id, text: `Tester : ${text}` }, bot.units.get(id))
  }
  assert.equal(asked(mira, "Galen, what level are you"), true)
  assert.equal(asked(galen, "Galen, what level are you"), true)
  clock.pass(4000)
  assert.equal(mira.spoken.length, 0)
  assert.match(galen.spoken.join(" "), /level 50 Knight/)
  // Two bots within 3 cells: "you" is not clear, so his code answers.
  clock.pass(10000)
  assert.equal(asked(mira, "what level are you"), false)
  await layer.stop()
})

test("a party question is answered in party chat when one player is with one bot", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([bot])
  bot.party = { name: "pt", members: new Map([[1, { name: "Tester", accountId: 1, online: true, leader: true }], [bot.accountId, { name: "Mira", accountId: bot.accountId, online: true }]]) }
  assert.equal(bot.ask("party", { accountId: 1, text: "Tester : what are you using" }), true)
  clock.pass(3000)
  assert.match(bot.partyLines.join(" "), /Zweihander/)
  await layer.stop()
})

test("a buff request is left to his code on every channel, with no line of ours, since his bots cast it (spec 02 rule 3)", async () => {
  // On the code before 2026-12-17 each of these was taken and answered "I can't do that for you right now", so his
  // casting never saw the request.
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const galen = new AnswerBot({ name: "Galen" }, "prontera", 151, 180)
  const { clock, layer } = await world([mira, galen])
  for (const text of ["bless pls", "agi?", "can you buff me", "kyrie me please", "buffs please"]) {
    assert.equal(mira.ask("whisper", { from: "Tester", text }), false, `whispered: ${text}`)
    clock.pass(5000)
  }
  // In public: to the crowd, addressed by name, and to the one bot near, in a fight or not.
  const id = mira.sees("Other", 151, 181)
  const asked = (/** @type {string} */ text) => mira.ask("public", { id, text: `Other : ${text}` }, mira.units.get(id))
  assert.equal(asked("can someone bless me"), false)
  clock.pass(5000)
  assert.equal(asked("Mira, can i get blessing and agi"), false)
  clock.pass(5000)
  mira.target = 1
  assert.equal(asked("Mira bless pls"), false)
  mira.target = undefined
  clock.pass(5000)
  // In party chat: addressed, and with no one bot meant.
  const members = new Map([[1, { name: "Tester", accountId: 1, online: true, leader: true }], [mira.accountId, { name: "Mira", accountId: mira.accountId, online: true }], [galen.accountId, { name: "Galen", accountId: galen.accountId, online: true }]])
  mira.party = galen.party = { name: "pt", members }
  assert.equal(mira.ask("party", { accountId: 1, text: "Tester : can you bless me" }), false)
  assert.equal(galen.ask("party", { accountId: 1, text: "Tester : can you bless me" }), false)
  clock.pass(5000)
  assert.equal(mira.ask("party", { accountId: 1, text: "Tester : Galen, agi please" }), false)
  clock.pass(10000)
  assert.deepEqual(said([mira, galen]), [], "no line of ours: his code casts and answers")
  const tally = layer.live().understood.tally
  assert.equal(tally.declined.buffRequest, 10)
  assert.equal(tally.intents.buff, 10, "still counted by intent")
  assert.equal(tally.taken, 0)
  await layer.stop()
})

test("a question about having a buff stays Being understood's, answered from the bot's real skills", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([mira])
  assert.equal(mira.ask("whisper", { from: "Tester", text: "do you have blessing?" }), true)
  clock.pass(3000)
  assert.match(mira.whispers[0], /Blessing/)
  assert.doesNotMatch(mira.whispers[0], /don't|can't/)
  clock.pass(5000)
  assert.equal(mira.ask("whisper", { from: "Tester", text: "do you know assumptio?" }), true)
  clock.pass(3000)
  assert.match(mira.whispers[1], /don't have Assumptio/)
  // In public, which his code leaves to the hook when no bot near can cast what was named.
  clock.pass(60000)
  const id = mira.sees("Other", 151, 181)
  assert.equal(mira.ask("public", { id, text: "Other : Mira, do you have kyrie?" }, mira.units.get(id)), true)
  clock.pass(3000)
  assert.match(mira.spoken.join(" "), /Kyrie Eleison/)
  await layer.stop()
})

test("the limits: every answer counts once against the player's budget; one answer in 4 seconds; the same question gets 'I just told you' once", async () => {
  const bots = ["Mira", "Galen", "Juno"].map(name => new AnswerBot({ name }, "prontera", 150, 180))
  const { clock, layer } = await world(bots, { perMinute: 2 })
  assert.equal(bots[0].ask("whisper", { from: "Tester", text: "what level are you" }), true)
  assert.equal(bots[0].ask("whisper", { from: "Tester", text: "are you a bot" }), false, "under 4 seconds from the last answer")
  clock.pass(5000)
  assert.equal(bots[0].ask("whisper", { from: "Tester", text: "what level are you" }), true, "the same question again: I just told you")
  clock.pass(5000)
  assert.match(bots[0].whispers[1], /answered that a moment ago/i)
  assert.equal(bots[1].ask("whisper", { from: "Tester", text: "what level are you" }), false, "two answers in this minute: the budget is spent, across bots")
  clock.pass(61000)
  assert.equal(bots[1].ask("whisper", { from: "Tester", text: "what level are you" }), true)
  assert.equal(bots[2].ask("whisper", { from: "Someone", text: "what level are you" }), true, "another player has a budget of their own")
  await layer.stop()
})

test("the whisper hint: once in 10 minutes, only when his code would say nothing", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([bot])
  assert.equal(bot.ask("whisper", { from: "Tester", text: "the weather is strange today" }), true)
  clock.pass(3000)
  assert.match(bot.whispers[0], /not sure what you mean/i)
  clock.pass(60000)
  assert.equal(bot.ask("whisper", { from: "Tester", text: "the weather is strange today" }), false, "not again within 10 minutes")
  // A greeting is Atelier's to answer now (greetings, 2026-12-18); with greetings off his social reply answers it.
  assert.equal(bot.ask("whisper", { from: "Other", text: "hello there" }), true, "a greeting is answered")
  await layer.stop()
  const quiet = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const off = await world([quiet], { greetings: false })
  assert.equal(quiet.ask("whisper", { from: "Other", text: "hello there" }), false, "his social reply answers a greeting")
  await off.layer.stop()
})

test("a fight: a public question is left to his code; a whisper gets the busy line", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([bot])
  bot.target = 12345
  const id = bot.sees("Tester", 151, 180)
  assert.equal(bot.ask("public", { id, text: "Tester : Mira, what level are you" }, bot.units.get(id)), false)
  assert.equal(bot.ask("whisper", { from: "Tester", text: "what level are you" }), true)
  clock.pass(3000)
  assert.match(bot.whispers[0], /busy/)
  await layer.stop()
})

test("a line promised is said even when the switch goes off meanwhile; a send that throws gets the fallback once", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { root, clock, layer } = await world([bot])
  assert.equal(bot.ask("whisper", { from: "Tester", text: "what level are you" }), true)
  writeSettings(root, { understood: { on: false } })
  await layer.run("settings")
  clock.pass(3000)
  assert.equal(bot.whispers.length, 1, "the pending line went")
  assert.equal(bot.ask("whisper", { from: "Tester", text: "are you a bot" }), false, "and nothing new is taken")
  writeSettings(root, { understood: { on: true, playUnreviewed: true } })
  await layer.run("settings")
  const session = /** @type {any} */ (bot.session)
  const whisper = session.whisper
  let thrown = 0
  session.whisper = (/** @type {string} */ to, /** @type {string} */ text) => {
    if (thrown++ === 0) throw new Error("the session closed")
    whisper(to, text)
  }
  clock.pass(10000)
  assert.equal(bot.ask("whisper", { from: "Other", text: "are you a bot" }), true)
  clock.pass(3000)
  assert.equal(bot.whispers.length, 2)
  assert.match(bot.whispers[1], /^Other: (Sorry, )?[Ww]hat was that\?$/)
  assert.equal(layer.live().understood.tally.fallbacks, 1)
  // The fallback asked again, so the repeat is answered, not met with "I just told you".
  clock.pass(5000)
  assert.equal(bot.ask("whisper", { from: "Other", text: "are you a bot" }), true)
  clock.pass(3000)
  assert.match(bot.whispers[2], /^Other: .*bot/)
  assert.equal(layer.live().understood.tally.toldYou, 0)
  await layer.stop()
})

test("the slice's own fault counter: twenty errors switch Being understood off, and never Town talk", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer, logged } = await world([bot])
  Object.defineProperty(bot, "inventory", { get: () => { throw new Error("broken inventory") } })
  for (let n = 0; n < 20; n++) {
    assert.equal(bot.ask("whisper", { from: `Player${n}`, text: "what are you using" }), false)
    clock.pass(5000)
  }
  const live = layer.live()
  assert.equal(live.understood.mode, "switchedOff")
  assert.equal(live.understood.errors.total, 20)
  assert.equal(live.errors.total, 0, "Town talk counted none of them")
  assert.equal(live.mode === "switchedOff", false)
  assert.ok(logged.some(line => /Being understood switched itself off/.test(line)))
  await layer.stop()
})

test("stopping the layer takes the hook off every bot, so his handlers run as his", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { layer } = await world([bot])
  assert.equal(typeof bot.ask, "function")
  await layer.stop()
  assert.equal(bot.ask, undefined)
})

// The review of 2b: each test below fails on the code it reviewed.

test("review 2: a hired bot whispered where something is keeps where it is to itself, unless the asker named the town", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  mira.companion = /** @type {any} */ ({ owner: { accountId: 999999 } })
  const { clock, layer } = await world([mira])
  assert.equal(mira.ask("whisper", { from: "Tester", text: "where is the kafra" }), true)
  clock.pass(3000)
  assert.match(mira.whispers[0], /out with someone/)
  assert.doesNotMatch(mira.whispers[0], /Prontera|south|north|Kafra/)
  clock.pass(10000)
  assert.equal(mira.ask("whisper", { from: "Tester", text: "how do i get to geffen from izlude" }), true)
  clock.pass(6000)
  assert.doesNotMatch(mira.whispers[1], /out with someone/)
  await layer.stop()
})

test("review 4: a crowd answer handed to the next bot is measured from where the asker stands now", async () => {
  // Asked at (150,200): the nearest Kafra is the south one; at (150,214) it is the north one.
  const first = new AnswerBot({ name: "Mira" }, "prontera", 150, 194)
  const second = new AnswerBot({ name: "Galen" }, "prontera", 150, 207)
  const { clock, layer } = await world([first, second])
  const id = first.sees("Tester", 150, 200)
  second.units.set(id, { id, kind: 0, name: "Tester", position: { x: 150, y: 200 } })
  assert.equal(first.ask("public", { id, text: "Tester : where is the kafra?" }, first.units.get(id)), true)
  assert.equal(second.ask("public", { id, text: "Tester : where is the kafra?" }, second.units.get(id)), true)
  for (const bot of [first, second]) bot.units.get(id).position = { x: 150, y: 214 }
  clock.pass(8000)
  assert.equal(first.spoken.length, 0, "the first bot lost the asker")
  assert.match(second.spoken.join(" "), /north of you/)
  await layer.stop()
})

test("review 5: a second question whispered during a fight gets the busy line again, never 'I answered that'", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([mira])
  mira.target = 1
  assert.equal(mira.ask("whisper", { from: "Tester", text: "what level are you" }), true)
  clock.pass(5000)
  assert.equal(mira.ask("whisper", { from: "Tester", text: "are you a bot" }), true)
  clock.pass(5000)
  assert.equal(mira.whispers.length, 2)
  for (const line of mira.whispers) assert.match(line, /busy/)
  // After the fight the question gets its answer, not "I answered that".
  mira.target = undefined
  mira.lastHitAt = 0
  assert.equal(mira.ask("whisper", { from: "Tester", text: "what level are you" }), true)
  clock.pass(3000)
  assert.match(mira.whispers[2], /level 50 Knight/)
  await layer.stop()
})

test("review 6: the hirer is not refused, asking in public by account or by whisper by name", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([mira])
  const id = mira.sees("Tester", 151, 181)
  mira.companion = /** @type {any} */ ({ owner: { accountId: id } })
  assert.equal(mira.ask("public", { id, text: "Tester : Mira, wanna party?" }, mira.units.get(id)), true)
  clock.pass(3000)
  assert.doesNotMatch(mira.spoken.join(" "), /hired/)
  clock.pass(10000)
  assert.equal(mira.ask("whisper", { from: "Tester", text: "wanna party?" }), true)
  clock.pass(3000)
  assert.doesNotMatch(mira.whispers.join(" "), /hired/)
  await layer.stop()
})

test("review 7: switched off, his chat event is never read; NPC sightings are looked up once for answers close together", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { root, clock, layer } = await world([mira])
  let looked = 0
  const units = mira.units
  const values = units.values.bind(units)
  units.values = () => {
    looked++
    return values()
  }
  assert.equal(mira.ask("whisper", { from: "Tester", text: "what level are you" }), true)
  clock.pass(5000)
  assert.equal(mira.ask("whisper", { from: "Tester", text: "are you a bot" }), true)
  clock.pass(3000)
  assert.ok(looked <= 1, `the units were walked ${looked} times`)
  writeSettings(root, { understood: { on: false } })
  await layer.run("settings")
  let read = 0
  const event = { from: "Tester", get text() { return void read++, "what level are you" } }
  assert.equal(mira.ask("whisper", event), false)
  assert.equal(read, 0)
  await layer.stop()
})

test("review 3: the slice's own jobs count faults on its own counter; an answer file gone between listing and reading is skipped", async () => {
  const root = tempRoot()
  const dir = path.join(root, "understand")
  cpSync(understandDir, dir, { recursive: true })
  // A folder named like an answer file: listed, but reading it fails, as a file removed after the listing would.
  mkdirSync(path.join(dir, "answers", "zz-gone.yaml"))
  /** @type {string[]} */
  const told = []
  const understanding = createUnderstanding(/** @type {any} */ ({
    observer: {}, performer: {}, stage: { speaking: () => false, endFor: () => false }, talk: { note() {} }, heard: { heardAt: () => undefined, record() {} },
    settings: () => ({ ...understoodDefaults, on: true }), window: () => 0, held: () => true, admin: () => ({ llm: false }), places: () => undefined,
    names: new Set(), wall: () => 0, playNow: () => 0, schedule: () => () => {}, tell: (/** @type {string} */ line) => void told.push(line), contentDir: dir,
  }))
  await understanding.load()
  assert.ok(understanding.status().content.cards > 0, "the unit loaded without the missing file")
  assert.equal(understanding.status().errors.total, 0)
  // Tables that break the matcher's build: counted here, and nothing thrown into Town talk's job.
  assert.doesNotThrow(() => understanding.install(/** @type {any} */ ({ items: 5 })))
  assert.equal(understanding.status().errors.total, 1)
  assert.match(String(understanding.status().errors.last?.where), /install/)
})

test("a gear question that opens with a compliment is thanked first; with no armor on, 'what are you wearing' names the weapon", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([mira])
  assert.equal(mira.ask("whisper", { from: "Tester", text: "hihi! your outfit's so cute!! can i ask what you're wearing?" }), true)
  clock.pass(8000)
  assert.match(mira.whispers.join(" | "), /^Tester: (Thanks|Aw, thank you|Oh, thank you|Thanks, that's really sweet).*Zweihander/)
  await layer.stop()
})

test("his own replies read a player's item links as words while Being understood or his AI is on", async () => {
  // Gear links: his handlers go on with the same message after the hook, so his AI and social replies get the words.
  // With both off the message is not read at all (review 7), and keeps its code.
  const code = "<ITEML>0000y1iT%0a&00'00)00)00)00)00</ITEML>"
  for (const [on, llm] of [[false, true], [true, false], [false, false]]) {
    const bot = new AnswerBot({ name: "Mira", level: 92 }, "prontera", 150, 180)
    const { layer } = await world([bot], { on }, llm)
    const event = { from: "Tester", text: `hello, look at my ${code}!` }
    assert.equal(bot.ask("whisper", event), false, "not a question: left to his reply")
    assert.equal(event.text, on || llm ? "hello, look at my +10 Zweihander!" : `hello, look at my ${code}!`)
    const plain = { from: "Tester", text: "hello there" }
    bot.ask("whisper", plain)
    assert.equal(plain.text, "hello there")
    await layer.stop()
  }
})

// Atelier's greetings (the host's request of 2026-12-18), Atelier's change to Bifrost's behaviour: a greeting is
// answered by the bot it names, or the nearest bot that can, in public, party chat and whispers.
// A bot answers in its own voice (greeting-voices.yaml and greeting-voices-gemini.yaml), so the tests read which moment
// answered from the talk log the layer keeps, never the line's opening words.
/** The moments of the answers said so far, from the layer's record. @param {any} layer */
const moments = layer => layer.live().maps.prontera.filter((/** @type {any} */ line) => line.kind === "answer").map((/** @type {any} */ line) => line.moment)

test("greetings: the shapes players type, and what only looks like one", () => {
  const roster = rosterOf(["Noel", "Marco"])
  for (const text of ["hi", "Tester : hi", "hii", "heyyy", "hiya", "heya", "howdy", "hai", "helo", "hellooo", "hey there", "yo", "sup",
    "how are you?", "how r u", "good morning!", "good evening all", "morning", "o/", "hi :)", "whats up", "hows it going", "hi everyone!!", "hello again"]) {
    assert.deepEqual(greetingOf(text, roster), { addressedTo: undefined }, text)
  }
  assert.deepEqual(greetingOf("hi Noel", roster), { addressedTo: "Noel" })
  assert.deepEqual(greetingOf("Noel, hi", roster), { addressedTo: "Noel" })
  assert.deepEqual(greetingOf("hey noel and marco", roster), { addressedTo: "Noel" })
  // A greeting with anything else in it is left to the matcher; a name that isn't a bot's is a player greeting a player.
  for (const text of ["hi, where is the kafra?", "hi, buff pls", "hey, want to party?", "this hit hard", "you there?", "lol", "thanks", "hi Elise", "hi Greeta", "good"]) {
    assert.equal(greetingOf(text, roster), undefined, text)
  }
})

test("greetings in public: the nearest bot answers one naming nobody, and every bot skips his reply", async () => {
  const bots = [new AnswerBot({ name: "Far" }, "prontera", 156, 180), new AnswerBot({ name: "Near" }, "prontera", 151, 180), new AnswerBot({ name: "Mid" }, "prontera", 153, 180)]
  const { clock, layer } = await world(bots)
  // One player, one unit id for every bot, as in the game (his unit id is the player's account id).
  const id = 900001
  for (const bot of bots) {
    bot.units.set(id, { id, kind: 0, name: "Tester", position: { x: 150, y: 180 } })
    assert.equal(bot.ask("public", { id, text: "Tester : hii" }, bot.units.get(id)), true, bot.plan.name)
  }
  clock.pass(3000)
  assert.deepEqual(bots.map(bot => bot.spoken.length), [0, 1, 0], "the nearest, alone")
  assert.deepEqual(moments(layer), ["answer.greeting"])
  await layer.stop()
})

test("greetings in public: the bot it names answers, never a bystander, and nobody when it isn't in hearing", async () => {
  const far = new AnswerBot({ name: "Noel" }, "prontera", 156, 180)
  const near = new AnswerBot({ name: "Marco" }, "prontera", 151, 180)
  const away = new AnswerBot({ name: "Jaina" }, "prontera", 190, 180)
  const { clock, layer } = await world([far, near, away])
  for (const bot of [far, near]) {
    const id = bot.sees("Tester", 150, 180)
    assert.equal(bot.ask("public", { id, text: "Tester : hi Noel" }, bot.units.get(id)), true)
  }
  clock.pass(3000)
  assert.equal(far.spoken.length, 1)
  assert.deepEqual(near.spoken, [], "the bystander stays quiet")
  // Jaina is 40 cells away: the bot beside the player hears her name and leaves it, and his code is skipped too.
  const id = near.sees("Tester", 150, 180)
  assert.equal(near.ask("public", { id, text: "Tester : hey Jaina" }, near.units.get(id)), true)
  clock.pass(3000)
  assert.deepEqual([near.spoken, away.spoken], [[], []])
  await layer.stop()
})

test("greetings in public: a bot in a party with a player answers a greeting, and only a greeting", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
  bot.party = { name: "pt", members: new Map([[1, { name: "Leader", accountId: 1, online: true, leader: true }], [bot.accountId, { name: "Mira", accountId: bot.accountId, online: true }]]) }
  const { clock, layer } = await world([bot])
  const id = bot.sees("Tester", 150, 180)
  assert.equal(bot.ask("public", { id, text: "Tester : hello" }, bot.units.get(id)), true)
  clock.pass(3000)
  assert.deepEqual(moments(layer), ["answer.greeting"])
  // A question still stops at his party check, as in his code: Being understood leaves it, and so does he.
  assert.equal(bot.ask("public", { id, text: "Tester : where is the kafra?" }, bot.units.get(id)), false)
  clock.pass(3000)
  assert.equal(bot.spoken.length, 1)
  await layer.stop()
})

test("greetings: one answer per bot and player in 30 seconds, then the 'again' lines within ten minutes", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
  const { clock, layer } = await world([bot])
  const id = bot.sees("Tester", 150, 180)
  const hi = () => bot.ask("public", { id, text: "Tester : hi" }, bot.units.get(id))
  assert.equal(hi(), true)
  clock.pass(3000)
  clock.pass(10000)
  assert.equal(hi(), true, "taken, with nothing said")
  clock.pass(3000)
  assert.equal(bot.spoken.length, 1)
  clock.pass(60000)
  assert.equal(hi(), true)
  clock.pass(3000)
  assert.equal(bot.spoken.length, 2)
  assert.deepEqual(moments(layer), ["answer.greeting", "answer.greeting.again"])
  await layer.stop()
})

test("greetings in party chat: the bot it names, else the one that heard it, answers in party chat", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
  bot.party = { name: "pt", members: new Map([[1, { name: "Tester", accountId: 1, online: true, leader: true }], [bot.accountId, { name: "Mira", accountId: bot.accountId, online: true }]]) }
  const { clock, layer } = await world([bot])
  assert.equal(bot.ask("party", { accountId: 1, text: "Tester : hey all" }), true)
  clock.pass(3000)
  assert.equal(bot.partyLines.length, 1)
  assert.deepEqual(moments(layer), ["answer.greeting"])
  await layer.stop()
})

test("greetings in whispers: a remembered player gets the memory once, as a greeting, and a stranger's answers otherwise", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
  bot.life = createLife("Mira")
  remember(bot.life, { kind: "party", who: "Tester", map: "prontera" }, 1)
  const { clock, layer } = await world([bot])
  const whisper = (/** @type {string} */ text) => {
    const taken = bot.ask("whisper", { from: "Tester", text })
    clock.pass(3000)
    return taken
  }
  assert.equal(whisper("hi"), true)
  assert.equal(bot.whispers.at(-1), "Tester: Tester, shall we travel together again?")
  // His fallback would say the memory line to each of these; Atelier answers as for a stranger.
  assert.equal(whisper("thanks"), true)
  assert.match(bot.whispers.at(-1) ?? "", /^Tester: (?:No problem!|Anytime!|Glad to help!)$/)
  const before = bot.whispers.length
  assert.equal(whisper("asdfgh"), true, "taken from his memory line")
  assert.equal(whisper("lol"), true)
  assert.equal(bot.whispers.length, before + 1, "the hint once, then nothing")
  clock.pass(60000)
  assert.equal(whisper("hello"), true)
  assert.equal(moments(layer).at(-1), "answer.greeting.again", "an ordinary greeting, its 'again' lines a minute after the first: the memory waits four hours")
  assert.doesNotMatch(bot.whispers.at(-1) ?? "", /travel together/)
  await layer.stop()
})

test("greetings in whispers: never the memory line while the player is in the bot's party", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
  bot.life = createLife("Mira")
  remember(bot.life, { kind: "party", who: "Tester", map: "prontera" }, 1)
  bot.party = { name: "pt", members: new Map([[1, { name: "Tester", accountId: 1, online: true, leader: true }], [bot.accountId, { name: "Mira", accountId: bot.accountId, online: true }]]) }
  const { clock, layer } = await world([bot])
  assert.equal(bot.ask("whisper", { from: "Tester", text: "hi" }), true)
  clock.pass(3000)
  assert.doesNotMatch(bot.whispers[0], /travel together/)
  await layer.stop()
})

test("greetings: off, his code answers as before; on, the voiced cards the host approved play in a world that plays only reviewed cards", async () => {
  {
    // A bot's voice comes from its life (voices.mjs castVoice), which his world worker gives every bot at its first pulse.
    const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
    bot.life = createLife("Mira")
    const { clock, layer } = await world([bot], { playUnreviewed: false })
    const id = bot.sees("Tester", 150, 180)
    assert.equal(bot.ask("public", { id, text: "Tester : hi" }, bot.units.get(id)), true)
    clock.pass(3000)
    assert.deepEqual(moments(layer), ["answer.greeting"])
    await layer.stop()
  }
  for (const understood of [{ greetings: false }]) {
    const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
    bot.life = createLife("Mira")
    remember(bot.life, { kind: "party", who: "Tester", map: "prontera" }, 1)
    const { layer } = await world([bot], understood)
    const id = bot.sees("Tester", 150, 180)
    assert.equal(bot.ask("public", { id, text: "Tester : hi" }, bot.units.get(id)), false, JSON.stringify(understood))
    assert.equal(bot.ask("whisper", { from: "Tester", text: "lol" }), false, JSON.stringify(understood))
    await layer.stop()
  }
})

// The lead's review of greetings (2026-12-19): each test below failed on 8b47e943.
test("greetings, review 1: a remembered player's whisper Being understood takes and can't answer never reaches his memory line", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
  bot.life = createLife("Mira")
  remember(bot.life, { kind: "party", who: "Tester", map: "prontera" }, 1)
  const { clock, layer } = await world([bot], { perMinute: 1 })
  const whisper = (/** @type {string} */ text) => {
    const taken = bot.ask("whisper", { from: "Tester", text })
    clock.pass(3000)
    return taken
  }
  assert.equal(whisper("what lvl are you"), true)
  // The flood rule and the spent budget both decline these; his fallback would say the memory line to each.
  assert.equal(whisper("what lvl are you"), true, "taken: never left to his memory line")
  assert.equal(whisper("hi"), true, "the budget is spent, so the memory can't be said; his own hello is said instead")
  assert.ok(!bot.whispers.some(line => /travel together/.test(line)), JSON.stringify(bot.whispers))
  assert.match(bot.whispers.at(-1) ?? "", /^Tester: (?:Hey there!|Hi! Need a hand with anything\?|Hello! Good to see you around\.)$/)
  await layer.stop()
})

test("greetings, review 2: a bot that gave his own greeting answers the player first, and his greeting is held after ours", async () => {
  const near = new AnswerBot({ name: "Nearer" }, "prontera", 151, 180)
  const greeter = new AnswerBot({ name: "Greeter" }, "prontera", 155, 180)
  for (const bot of [near, greeter]) bot.life = createLife(bot.plan.name)
  const { clock, layer } = await world([near, greeter])
  const id = 900002
  for (const bot of [near, greeter]) bot.units.set(id, { id, kind: 0, name: "Tester", position: { x: 150, y: 180 } })
  // His #greet: "Hi, Tester!" from the bot further away, through the say wrapper.
  greeter.say("Hi, Tester!")
  assert.deepEqual(greeter.spoken, ["Hi, Tester!"])
  for (const bot of [near, greeter]) bot.ask("public", { id, text: "Tester : hi" }, bot.units.get(id))
  clock.pass(3000)
  assert.equal(greeter.spoken.length, 2, "the bot that greeted answers")
  assert.deepEqual(near.spoken, [])
  // The other way round: the nearer bot answers a greeting, then his greeting from it comes; it is held.
  for (const bot of [near, greeter]) bot.ask("public", { id, text: "Tester : hi Nearer" }, bot.units.get(id))
  clock.pass(3000)
  assert.equal(near.spoken.length, 1)
  near.say("Hello, Tester!")
  assert.equal(near.spoken.length, 1, "his greeting held: one bot never greets one player twice within a minute")
  await layer.stop()
})

test("greetings, review 3: a greeting handed over uses the next bot's 'again' lines and records that bot as the one that answered", async () => {
  const near = new AnswerBot({ name: "Nearer" }, "prontera", 151, 180)
  const other = new AnswerBot({ name: "Other" }, "prontera", 153, 180)
  for (const bot of [near, other]) bot.life = createLife(bot.plan.name)
  const { clock, layer } = await world([near, other])
  const id = 900003
  const at = { x: 150, y: 180 }
  for (const bot of [near, other]) bot.units.set(id, { id, kind: 0, name: "Tester", position: at })
  const say = (/** @type {string} */ text) => { for (const bot of [near, other]) bot.ask("public", { id, text: `Tester : ${text}` }, bot.units.get(id)) }
  say("hi Other")
  clock.pass(3000)
  clock.pass(60000)
  // The nearest bot takes the greeting, then loses sight of the player before it speaks: Other takes over.
  say("hello")
  near.units.delete(id)
  // The bot taking over waits its own typing delay after the first's: up to 2.5 s each.
  clock.pass(6000)
  assert.deepEqual(near.spoken, [])
  assert.equal(other.spoken.length, 2)
  assert.deepEqual(moments(layer), ["answer.greeting", "answer.greeting.again"])
  // Nearer never spoke, so it greets the player with its first lines, and Other, within 30 seconds, says nothing more.
  near.units.set(id, { id, kind: 0, name: "Tester", position: at })
  clock.pass(5000)
  say("hi Nearer")
  clock.pass(3000)
  assert.equal(near.spoken.length, 1)
  assert.deepEqual(moments(layer).at(-1), "answer.greeting")
  await layer.stop()
})

test("greetings, review 4: a fighting bot greeted in a whisper or party chat gives its busy line", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 151, 180)
  bot.life = createLife("Mira")
  bot.party = { name: "pt", members: new Map([[1, { name: "Tester", accountId: 1, online: true, leader: true }], [bot.accountId, { name: "Mira", accountId: bot.accountId, online: true }]]) }
  const { clock, layer } = await world([bot])
  bot.target = 12345
  assert.equal(bot.ask("whisper", { from: "Other", text: "hi" }), true)
  clock.pass(3000)
  assert.equal(bot.ask("party", { accountId: 1, text: "Tester : hey all" }), true)
  clock.pass(3000)
  assert.deepEqual(moments(layer), ["answer.busy", "answer.busy"])
  await layer.stop()
})

test("greetings, review 5: a filler word never names a bot, whatever the roster holds", () => {
  const roster = rosterOf(["Friend", "There", "Guys", "Noel"])
  for (const text of ["hi friend", "hi there", "hey guys", "hello there friend"]) assert.deepEqual(greetingOf(text, roster), { addressedTo: undefined }, text)
  assert.deepEqual(greetingOf("hi Noel", roster), { addressedTo: "Noel" })
})
