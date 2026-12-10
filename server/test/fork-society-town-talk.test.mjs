// @ts-check
// The fork's living world (spec 01, phase 1d): the director, exchanges and the performer through the whole layer as
// the upstream's `runBots` starts it (server/fork/society/index.mjs), over stand-in bots. With Town talk on, the
// director's job adds a line near a listener who is due, casts an exchange and holds its bots, and a cast bot's own
// idle lines are dropped meanwhile; with it off nothing is added and nobody is held. A struck card stops playing
// when the settings are next read; the longest line with the longest name still fits the game's chat; and whatever
// throws on the way is counted, never thrown into the upstream's code.
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { stringify } from "yaml"
import { chatMessage } from "../../client/protocol.mjs"
import { contentDir as liveContent } from "../fork/society/cards.mjs"
import { paces, start } from "../fork/society/index.mjs"
import { lineLimit, nameLongest } from "../fork/society/lines.mjs"
import { parseRecords } from "../fork/society/log.mjs"
import { holdLimit } from "../fork/society/perform.mjs"
import { FakeBot, handClock, tempRoot, writeLocale, writeSettings } from "./fork-society-fakes.mjs"

const playing = { townTalk: true, playUnreviewed: true, fixedGapSeconds: 15, exchangeShare: 1 }
const hisIdle = "Good luck with your refines, everyone!"

/** A content folder with the live fact sheets and tagged lines, and `cards` in place of the samples. @param {object[]} cards */
function contentWith(cards) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-content-"))
  for (const name of ["towns.yaml", "upstream.yaml"]) writeFileSync(path.join(folder, name), readFileSync(path.join(liveContent, name)))
  writeFileSync(path.join(folder, "test.yaml"), stringify({ schema: 1, cards }))
  return folder
}
const pairCard = { id: "test.pair", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: { "speaker.sitting": true }, b: { near: "a", within: 5 } }, needs: { "place.inTown": true },
  beats: [{ who: "a", say: ["Sit down if you like, {b}."] }, { who: "b", say: [["In a moment.", "I want to look round first."]], wait: 3 }, { who: "a", say: ["As you wish."], emote: "ok", wait: 3 }] }
const soloCard = { id: "test.solo", tier: "ambient", moment: "idle", reviewed: true, cast: { a: {} }, needs: { "place.inTown": true }, beats: [{ who: "a", say: ["Quiet today."] }] }

/**
 * A layer over a sitter and a wanderer three cells apart in Payon, with a player in sight of both.
 * @param {{ settings?: Record<string, unknown>, cards?: object[], names?: [string, string], random?: () => number }} [options]
 */
async function town({ settings = playing, cards = [pairCard, soloCard], names: [first, second] = ["Sitter", "Walker"], random = () => 0 } = {}) {
  const clock = handClock()
  const root = tempRoot()
  writeSettings(root, settings)
  writeLocale(root)
  const a = new FakeBot({ name: first, role: "sitter" }, "payon", 150, 100)
  a.sitting = true
  const b = new FakeBot({ name: second, role: "wanderer" }, "payon", 153, 100)
  const bots = [a, b]
  for (const bot of bots) bot.units.set(900001, { id: 900001, kind: 0, name: "Player", position: { x: 152, y: 104 } })
  /** @type {string[]} */
  const logged = []
  const layer = await start({ bots, humanMaps: new Set(["payon"]), names: new Set(bots.map(bot => bot.plan.name)), root, log: message => logged.push(message),
    contentDir: contentWith(cards), timers: false, wall: clock.now, schedule: clock.schedule, random })
  /** Passes time in steps the play clock counts in full, running the director when its 2 seconds are up. @param {number} ms */
  const pass = async ms => {
    for (let left = ms; left > 0; left -= paces.director) {
      clock.pass(Math.min(left, paces.director))
      await layer.run("bots")
      await layer.run("director")
    }
  }
  return { layer, clock, root, a, b, logged, pass, held: () => bots.map(bot => Math.max(0, (bot.townTalkHold ?? 0) - Date.now())) }
}

test("the director's job runs every 2 seconds", () => {
  assert.equal(paces.director, 2000)
})

test("Town talk on: the director adds an exchange near a due listener, holds both bots, and drops their own idle lines meanwhile", async () => {
  const { layer, clock, root, a, b, pass, held } = await town()
  assert.equal(layer.live().mode, "on")
  await layer.run("director")
  assert.deepEqual([a.spoken, b.spoken], [["Sit down if you like, Walker."], []], "the sitter is cast first and speaks at once")
  for (const ms of held()) assert.ok(ms > 0 && ms <= holdLimit, `held, 12 seconds at most (${ms})`)
  assert.deepEqual([a.acts[0], b.acts[0]], [["turn", 6], ["turn", 2]], "facing each other")
  // Their own routines speak during the exchange: an idle line is dropped, and any other line of his passes.
  a.say(hisIdle)
  b.say(hisIdle)
  b.say("Thanks for the buff!")
  assert.deepEqual([a.spoken.length, b.spoken], [1, ["Thanks for the buff!"]])
  assert.equal(layer.live().tally.inExchange, 2)
  await pass(4000)
  assert.deepEqual(b.spoken.slice(1), ["In a moment."])
  await pass(2000)
  assert.deepEqual(b.spoken.slice(1), ["In a moment.", "I want to look round first."], "a beat of two messages, in order, a second or two apart")
  await pass(4000)
  assert.deepEqual([a.spoken, a.acts.at(-1)], [["Sit down if you like, Walker.", "As you wish."], ["emote", 21]])
  assert.deepEqual(held(), [0, 0], "released when it ends")
  assert.equal(a.waiters.length + b.waiters.length, 0)
  const live = layer.live()
  assert.deepEqual([live.director.exchanges, live.director.holds.set, live.director.playing], [{ started: 1, finished: 1, cutOff: 0, reasons: {} }, 2, 0])
  assert.ok(live.cpu.parts.director.calls >= 4, "the director's own time is measured")
  const feed = live.maps.payon.filter((/** @type {any} */ line) => line.card === "test.pair")
  assert.deepEqual(feed.map((/** @type {any} */ line) => [line.name, line.beat, line.part, line.text, line.heard, line.added]), [
    ["Sitter", 0, undefined, "Sit down if you like, Walker.", 1, true], ["Walker", 1, 0, "In a moment.", 1, true], ["Walker", 1, 1, "I want to look round first.", 1, true], ["Sitter", 2, undefined, "As you wish.", 1, true],
  ])
  // The listener heard the card, so it doesn't come again within the hour; solo lines fill the gaps, 40 seconds apart for each bot.
  // The upstream's own tagged lines are cards too, so the director adds those as well.
  await pass(120000)
  const later = layer.live()
  assert.equal(later.director.exchanges.started, 1)
  assert.deepEqual([a.spoken.filter(line => line === "Quiet today.").length, b.spoken.filter(line => line === "Quiet today.").length].sort(), [0, 1], "the solo card, heard once")
  const added = later.maps.payon.filter((/** @type {any} */ line) => line.added && !line.dropped && line.moment === "idle")
  assert.ok(added.length >= 4 && new Set(added.map((/** @type {any} */ line) => line.card)).size === added.length, `solo lines were added, no card twice (${added.length})`)
  for (const name of ["Sitter", "Walker"]) {
    const times = added.filter((/** @type {any} */ line) => line.name === name).map((/** @type {any} */ line) => line.play)
    assert.ok(times.every((/** @type {number} */ at, /** @type {number} */ index) => index === 0 || at - times[index - 1] >= 40000), `${name}'s fork lines are 40 seconds apart: ${times}`)
  }
  await layer.stop()
  const day = new Date(clock.now()).toISOString().slice(0, 10)
  const records = parseRecords(readFileSync(path.join(root, ".bifrost", "world", "society", "talk", "payon", `${day}.jsonl`), "utf8"))
  assert.deepEqual(records.filter(record => record.card === "test.pair").map(record => [record.beat, record.part, record.added]), [[0, undefined, true], [1, 0, true], [1, 1, true], [2, undefined, true]])
})

test("an interruption through the layer: the exchange ends, both are released, and the bots are cast again only after 40 seconds", async () => {
  const { layer, a, b, pass, held } = await town({ cards: [pairCard] })
  await layer.run("director")
  assert.equal(a.spoken.length, 1)
  b.event({ type: "partyInvite", partyId: 3, name: "Party" })
  assert.deepEqual(held(), [0, 0])
  await pass(20000)
  assert.deepEqual([a.spoken.length, b.spoken.length], [1, 0], "nothing more is said")
  const live = layer.live()
  assert.deepEqual(live.director.exchanges, { started: 1, finished: 0, cutOff: 1, reasons: { partyInvite: 1 } })
  assert.equal(live.maps.payon.at(-1).cut, "partyInvite")
  await layer.stop()
})

test("Town talk off: the director adds nothing, holds nobody, and bots speak as the upstream's do", async () => {
  const { layer, a, b, pass, held } = await town({ settings: { ...playing, townTalk: false } })
  assert.equal(layer.live().mode, "off")
  await pass(120000)
  assert.deepEqual([a.spoken, b.spoken, a.acts, b.acts, held(), a.waiters.length], [[], [], [], [], [0, 0], 0])
  assert.deepEqual([a.townTalkHold, b.townTalkHold], [undefined, undefined], "the hold's property is never set")
  a.say(hisIdle)
  assert.deepEqual(a.spoken, [hisIdle])
  const live = layer.live()
  assert.deepEqual([live.director.ticks, live.director.solo, live.director.exchanges.started], [0, 0, 0])
  await layer.stop()
})

test("switching Town talk off during an exchange ends it at its next beat", async () => {
  const { layer, root, a, b, pass, held } = await town({ cards: [pairCard] })
  await layer.run("director")
  writeSettings(root, { ...playing, townTalk: false })
  await layer.run("settings")
  await pass(10000)
  assert.deepEqual([a.spoken.length, b.spoken, held()], [1, [], [0, 0]])
  assert.deepEqual(layer.live().director.exchanges.reasons, { switchedOff: 1 })
  await layer.stop()
})

test("a struck card stops playing when the settings are next read", async () => {
  const { layer, root, a, b, pass } = await town({ settings: { ...playing, noRepeatMinutes: 1 } })
  await layer.run("director")
  assert.equal(a.spoken[0], "Sit down if you like, Walker.")
  writeSettings(root, { ...playing, noRepeatMinutes: 1, struck: ["test.pair"] })
  await layer.run("settings")
  assert.deepEqual(layer.live().settings.struck, ["test.pair"])
  await pass(6 * 60000)
  const live = layer.live()
  assert.deepEqual(live.director.exchanges, { started: 1, finished: 0, cutOff: 1, reasons: { struck: 1 } }, "the exchange stopped before its next beat and was never cast again")
  const said = live.maps.payon.filter((/** @type {any} */ line) => !line.dropped).map((/** @type {any} */ line) => line.card)
  assert.deepEqual(said.filter((/** @type {string} */ id) => id === "test.pair").length, 1, "only its first beat was ever said")
  assert.ok(said.filter((/** @type {string} */ id) => id === "test.solo").length >= 3, "while a card that isn't struck plays on, each time the minute's window has passed")
  await layer.stop()
})

test("the longest message with the longest name is said, and one byte more is never sent", async () => {
  const names = /** @type {[string, string]} */ (["S".repeat(nameLongest), "W".repeat(nameLongest)])
  const longest = "x".repeat(lineLimit)
  const full = { ...soloCard, id: "test.full", beats: [{ who: "a", say: [[longest, longest, longest]] }] }
  const { layer, a, b, pass } = await town({ settings: { ...playing, exchangeShare: 0 }, cards: [full], names })
  await pass(10000)
  const spoken = [...a.spoken, ...b.spoken]
  assert.deepEqual(spoken, [longest, longest, longest], "a thought of three messages, each as long as the game allows")
  const speaker = a.spoken.length ? names[0] : names[1]
  assert.equal(`${speaker} : ${longest}`.length, 200)
  assert.doesNotThrow(() => chatMessage(speaker, longest))
  await layer.stop()
  // The content checks let a slot's longest fill count; an install whose own name runs longer still can't push a line past the limit.
  const slotted = { ...soloCard, id: "test.item", beats: [{ who: "a", say: [`${"y".repeat(lineLimit - 50)}{item:909}`] }] }
  const over = await town({ settings: { ...playing, exchangeShare: 0 }, cards: [slotted], names })
  const items = path.join(over.root, ".bifrost", "locale", "en", "items", "0.json")
  writeFileSync(items, JSON.stringify({ 909: { id: 909, name: "J".repeat(51) } }))
  writeFileSync(path.join(over.root, ".bifrost", "world", "society", "settings.json"), JSON.stringify({ ...playing, exchangeShare: 0, noRepeatMinutes: 2 }))
  await over.layer.run("settings")
  await over.layer.run("content")
  await over.pass(10000)
  const live = over.layer.live()
  if (live.director.tooLong) assert.deepEqual([...over.a.spoken, ...over.b.spoken], [], "the line that would run to 201 bytes is not said")
  else assert.ok([...over.a.spoken, ...over.b.spoken].every(line => `${names[0]} : ${line}`.length <= 200))
  await over.layer.stop()
})

test("what throws on the way is counted and never reaches the upstream's code", async () => {
  const { layer, a, b, pass, held } = await town()
  a.session.turn = () => {
    throw new Error("the socket closed")
  }
  b.session.emote = () => {
    throw new Error("no such emote")
  }
  await layer.run("director")
  assert.equal(a.spoken.length, 1, "the exchange starts though one of them couldn't turn")
  await pass(10000)
  assert.equal(a.spoken.length, 2, "and plays to its end")
  assert.equal(layer.live().errors.total, 1)
  assert.match(layer.live().errors.last.where, /the performer \(face\)/)
  // A bot whose fields are broken makes the director's look throw: the job is caught, and the bots stay as they were.
  b.units = /** @type {any} */ (null)
  await assert.doesNotReject(pass(4000))
  b.units = new Map()
  const live = layer.live()
  assert.match(live.errors.last.where, /the director job/)
  assert.deepEqual(held(), [0, 0])
  assert.equal(live.mode, "on", "a few errors don't switch the layer off")
  await layer.stop()
})
