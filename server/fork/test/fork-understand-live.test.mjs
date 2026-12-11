// @ts-check
// Being understood (spec 02, phase 2b) through the layer as the bot process runs it: the society layer's start(),
// the observer's `understand` on each bot, the claims, the line built at claim time and said after the typing delay,
// the per-player budget, the flood rule, the whisper hint, the busy line, the fallback, the slice's own fault counter,
// and the switch. Bots are fakes with his Bot's public fields; the install's names are the synthetic tables in
// data/understand-install, copied into a temporary checkout, never a host's .bifrost.
import assert from "node:assert/strict"
import { cpSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { buildTravelGraph } from "../../bots/travel.mjs"
import { installFixture, readCorpus } from "../../../scripts/fork/understand-harness.mjs"
import { start } from "../society/index.mjs"
import { FakeBot, handClock, tempRoot, writeSettings } from "./fork-society-fakes.mjs"

/** A fake bot with what an answer reads: gear, skills, its class, its map's size, and his session's whisper and party speech. */
class AnswerBot extends FakeBot {
  /** @type {string[]} */ whispers = []
  /** @type {string[]} */ partyLines = []
  inventory = new Map([[1, { id: 1171, equipped: 34, refine: 10, cards: [4140, 4140, 0, 0], count: 1 }], [2, { id: 501, count: 30 }]])
  learnedSkills = new Map([[34, 10], [29, 10], [28, 10]])
  look = { job: 7 }
  job = { id: 7, jobLevel: 50 }
  grid = { width: 312, height: 392 }
  /** @type {number | undefined} */ target = undefined
  lastHitAt = 0
  /** @type {any} */ party = undefined
  sp = 500
  maxSp = 600
  /** @param {ConstructorParameters<typeof FakeBot>} args */
  constructor(...args) {
    super(...args)
    const session = /** @type {any} */ (this.session)
    session.whisper = (/** @type {string} */ to, /** @type {string} */ text) => void this.whispers.push(`${to}: ${text}`)
  }
  /** @param {string} text */
  partySay(text) {
    this.partyLines.push(text)
  }
  /** The fork's `understand`, which the observer puts on the bot. @returns {(...args: any[]) => boolean} */
  get ask() {
    return /** @type {any} */ (this).understand
  }
}

const warps = JSON.parse(readFileSync(path.join(installFixture, "warps.json"), "utf8"))
/** @param {AnswerBot[]} bots @param {Record<string, unknown>} [understood] */
async function world(bots, understood = {}) {
  const root = tempRoot()
  cpSync(installFixture, path.join(root, ".bifrost", "locale", "en"), { recursive: true })
  writeSettings(root, { understood: { on: true, playUnreviewed: true, ...understood } })
  const clock = handClock()
  /** @type {string[]} */
  const logged = []
  const layer = await start({
    bots, humanMaps: new Set(["prontera"]), names: new Set(bots.map(bot => bot.plan.name)), root, log: message => logged.push(message),
    timers: false, wall: clock.now, schedule: clock.schedule, travelGraph: buildTravelGraph(warps), admin: () => ({ llm: false, warper: { enabled: true, mode: "all" } }),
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
  const record = layer.live().maps.prontera.filter((/** @type {any} */ line) => line.kind === "answer")
  assert.deepEqual(record.map((/** @type {any} */ line) => line.intent), ["level", "gear"])
  for (const line of record) assert.ok(!/Tester|Other/.test(JSON.stringify(line)), "no player's name or words are kept")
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

test("a public question addressed to one bot is answered by that bot; a you-question to the crowd needs one bot near", async () => {
  const mira = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const galen = new AnswerBot({ name: "Galen" }, "prontera", 152, 180)
  const { clock, layer } = await world([mira, galen])
  const asked = (/** @type {AnswerBot} */ bot, /** @type {string} */ text) => {
    const id = bot.sees("Tester", 151, 181)
    return bot.ask("public", { id, text: `Tester : ${text}` }, bot.units.get(id))
  }
  assert.equal(asked(mira, "@Galen what level are you"), true)
  assert.equal(asked(galen, "@Galen what level are you"), true)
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

test("a buff request is answered without a cast, never left to his code, which would promise one", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([bot])
  assert.equal(bot.ask("whisper", { from: "Tester", text: "bless pls" }), true)
  clock.pass(3000)
  assert.equal(bot.whispers.length, 1)
  assert.doesNotMatch(bot.whispers[0], /coming|right up|sure|here you go/i)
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
  assert.equal(bot.ask("whisper", { from: "Other", text: "hello there" }), false, "his social reply answers a greeting")
  await layer.stop()
})

test("a fight: a public question is left to his code; a whisper gets the busy line", async () => {
  const bot = new AnswerBot({ name: "Mira" }, "prontera", 150, 180)
  const { clock, layer } = await world([bot])
  bot.target = 12345
  const id = bot.sees("Tester", 151, 180)
  assert.equal(bot.ask("public", { id, text: "Tester : @Mira what level are you" }, bot.units.get(id)), false)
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
