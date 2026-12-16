// @ts-check
// The fork's living world (spec 01, phase 1b): the wrapper round each bot's `say`, through the whole layer as the
// upstream's `runBots` starts it (addons/atelier/server/society/index.mjs), over stand-in bots. With Town talk off every line
// of his passes unchanged except the place-bound ones where their place isn't; with it on, his idle and errand
// lines are swapped for fitting cards in towns, nothing repeats to a listener within the window, and fields get
// only the fix. Lines always go through the `say` the wrapper captured, and never over the chat limit.
import assert from "node:assert/strict"
import fs, { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import path from "node:path"
import test from "node:test"
import { roles } from "../../../server/bots/builds.mjs"
import { lines } from "../../../server/bots/social.mjs"
import { errandPools, loadContent } from "../server/society/cards.mjs"
import { createFix } from "../server/society/fix.mjs"
import { start } from "../server/society/index.mjs"
import { parseRecords } from "../server/society/log.mjs"
import { seeded } from "../../../server/bots/builds.mjs"
import { contentCopy, FakeBot, handClock, hisCardIds, namedCards, namedCardTexts, samplesOnly, tempRoot, writeLocale, writeSettings } from "./society-fakes.mjs"

const content = await loadContent()
const fountain = { x: 156, y: 191 }
const spots = /** @type {const} */ ([["prontera", 156, 191], ["prontera", 226, 311], ["louyang", 217, 100], ["geffen", 119, 59], ["payon", 152, 230], ["izlude", 128, 114], ["prt_fild08", 200, 200]])
/** Every line of his, in every pool, with what his code fills in. */
const everyLine = Object.entries(lines).flatMap(([pool, list]) => (Array.isArray(list) ? list : [list]).map(text => ({ pool, text: String(text).replace(/%[a-z]/g, "Someone") })))

/**
 * A layer over `bots` in a fresh folder.
 * @param {FakeBot[]} bots
 * @param {{ settings?: unknown, humanMaps?: string[], contentDir?: string, root?: string, wall?: () => number, locale?: boolean,
 *   schedule?: (work: () => void, ms: number) => (() => void), random?: () => number }} [options]
 */
async function layerOver(bots, { settings, humanMaps = [], contentDir, root = tempRoot(), wall, locale = true, schedule, random } = {}) {
  if (settings !== undefined) writeSettings(root, settings)
  if (locale) writeLocale(root)
  /** @type {string[]} */
  const logged = []
  const layer = await start({ bots, humanMaps: new Set(humanMaps), names: new Set(bots.map(bot => bot.plan.name)), root, log: message => logged.push(message), contentDir, timers: false, wall, schedule, random })
  return { layer, logged, root }
}
const playing = { townTalk: true, playUnreviewed: true, fixedGapSeconds: 15 }
/** Passes play time in steps the clock counts in full (clock.mjs caps a step at 10 seconds). */
async function pass(/** @type {{ run(name: any): Promise<void> }} */ layer, /** @type {ReturnType<typeof handClock>} */ clock, /** @type {number} */ ms) {
  for (let left = ms; left > 0; left -= 10000) {
    clock.pass(Math.min(left, 10000))
    await layer.run("bots")
  }
}

test("Town talk is off by default, and then every line of his passes unchanged except the out-of-place ones", async () => {
  const fix = createFix({ lines, roles, content })
  for (const [map, x, y] of spots) {
    for (const role of roles) {
      const bot = new FakeBot({ name: `Off${role}`, role }, map, x, y)
      bot.sees("Player", x + 2, y)
      const { layer } = await layerOver([bot], { humanMaps: [map] })
      assert.equal(layer.live().mode, "off")
      let expected = 0
      for (const { text } of everyLine) {
        const before = bot.spoken.length
        bot.say(text)
        const said = bot.spoken.slice(before)
        if (fix.check(text, map, { x, y }).keep) assert.deepEqual(said, [text], `${text} on ${map} passes as his`)
        else assert.deepEqual(said, [], `${text} is out of place on ${map} at ${x},${y}`)
        expected += said.length
      }
      assert.equal(bot.spoken.length, expected)
      const live = layer.live()
      assert.equal(live.tally.swapped, 0)
      assert.deepEqual(live.heard, { listeners: 0, entries: 0 }, "with Town talk off nothing is remembered as heard")
      await layer.stop()
    }
  }
})

test("the fix alone: the fountain line plays in the towns with a fountain (Prontera, Geffen) and no other, and the other four where they fit", async () => {
  /** @type {Record<string, string[]>} */
  const keptOn = {}
  for (const [map, x, y] of spots) {
    const bot = new FakeBot({ name: "Fixer" }, map, x, y)
    const { layer } = await layerOver([bot])
    for (const text of ["The fountain is busy today.", "Free Blessing and Increase AGI by the fountain!", "Which way is Geffen from here?", "Heading to Payon after this, anyone coming?", "Anyone else hunting down here?"]) {
      bot.say(text)
      if (bot.spoken.includes(text)) (keptOn[text] ??= []).push(`${map} ${x},${y}`)
    }
    await layer.stop()
  }
  assert.deepEqual(keptOn["The fountain is busy today."], ["prontera 156,191", "prontera 226,311", "geffen 119,59"])
  assert.deepEqual(keptOn["Free Blessing and Increase AGI by the fountain!"], ["prontera 156,191", "geffen 119,59"], "Geffen's crowd stands within its fountain's reach")
  assert.ok(!keptOn["Which way is Geffen from here?"].some(place => place.startsWith("geffen")) && keptOn["Which way is Geffen from here?"].length === 6)
  assert.ok(!keptOn["Heading to Payon after this, anyone coming?"].some(place => place.startsWith("payon")) && keptOn["Heading to Payon after this, anyone coming?"].length === 6)
  assert.deepEqual(keptOn["Anyone else hunting down here?"], ["prt_fild08 200,200"])
})

test("the wrapper is the bot's own say over his class's, speaks through the one it captured, and stop gives it back", async () => {
  const bot = new FakeBot({ name: "Own" }, "louyang", 217, 100)
  const late = new FakeBot({ name: "Late" }, "louyang", 210, 100)
  const bots = [bot]
  const { layer } = await layerOver(bots)
  assert.ok(Object.hasOwn(bot, "say") && bot.say !== FakeBot.prototype.say, "wrapped at start")
  bots.push(late)
  assert.ok(!Object.hasOwn(late, "say"), "a bot that joins later is not wrapped yet")
  await layer.run("bots")
  assert.ok(Object.hasOwn(late, "say"), "and is at the next look at his list")
  bot.say("Looking for a party, I can help clear.")
  assert.deepEqual(bot.spoken, ["Looking for a party, I can help clear."], "said once, not passed through the wrapper again")
  assert.equal(layer.live().bots.wrapped, 2)
  await layer.stop()
  assert.ok(!Object.hasOwn(bot, "say") && bot.say === FakeBot.prototype.say)
})

test("Town talk on: his idle line is swapped for a fitting card, and a listener never hears a card twice in the window", async () => {
  const clock = handClock()
  const bot = new FakeBot({ name: "Swapper", role: "wanderer" }, "prontera", fountain.x, fountain.y)
  bot.sees("Listener", 160, 195)
  // The samples alone, so the listener can hear every card that fits within the test.
  const contentDir = samplesOnly()
  const { layer, root } = await layerOver([bot], { settings: playing, humanMaps: ["prontera"], wall: clock.now, schedule: clock.schedule, contentDir })
  assert.equal(layer.live().mode, "on")
  /** @type {string[]} */
  const cards = []
  /** The thoughts of several messages, as the card's line said them. @type {string[][]} */
  const thoughts = []
  let nothingFit = 0
  for (let turn = 0; turn < 40; turn++) {
    // The further messages of a thought play while the clock passes.
    const from = bot.spoken.length
    await pass(layer, clock, 20000)
    if (bot.spoken.length > from) thoughts[thoughts.length - 1].push(...bot.spoken.slice(from))
    const before = bot.spoken.length
    bot.say("Good luck with your refines, everyone!")
    const feed = layer.live().maps.prontera
    const last = feed[feed.length - 1]
    if (bot.spoken.length === before) {
      assert.equal(last.dropped, "nothingFit")
      nothingFit++
      continue
    }
    assert.equal(last.kind, "card")
    assert.equal(last.text, bot.spoken[before])
    assert.equal(last.heard, 1)
    thoughts.push([bot.spoken[before]])
    const card = content.cards.get(last.card)
    assert.ok(card && card.moment === "idle" && !card.retired, `${last.card} is an idle card`)
    assert.ok(!card?.pool || card.pool === "wanderer", "one of his lines only from his own role's pool")
    cards.push(last.card)
  }
  assert.ok(cards.length >= 8, `several cards fit a wanderer at the fountain (${cards.length})`)
  assert.equal(new Set(cards).size, cards.length, "no card twice within the window")
  assert.ok(nothingFit > 0, "and once the listener has heard them all, nothing fits and his line is dropped")
  assert.ok(cards.includes("sample.fountain.coins"), "a written card with an item's name plays where it fits")
  assert.ok(bot.spoken.some(line => /Jellopy in the fountain/.test(line)), "with the install's own name for the item")
  assert.ok(!bot.spoken.includes("Just topped off my pots, ready to head out."), "a retired line of his is never chosen")
  // A thought of several messages: the first takes his line's place, and the rest follow it in order.
  const bag = /** @type {import("../server/society/cards.mjs").Card} */ (content.cards.get("sample.thought.bag"))
  const written = bag.beats[0].say.map(variant => variant.map(message => message.text.replace("{town}", "Prontera")))
  const said = thoughts.find(thought => thought.length > 1)
  assert.ok(said && written.some(variant => JSON.stringify(variant) === JSON.stringify(said)), `the whole thought, in order: ${JSON.stringify(said)}`)
  assert.ok(thoughts.filter(thought => thought.length > 1).length === 1, "and only that card has several messages")
  // The record keeps what the player heard, and why; heard memory is saved for the next start.
  await layer.stop()
  const day = new Date(clock.now()).toISOString().slice(0, 10)
  const records = parseRecords(readFileSync(path.join(root, ".bifrost", "world", "society", "talk", "prontera", `${day}.jsonl`), "utf8"))
  assert.equal(records.filter(record => !record.nothingFit && !(record.part > 0)).length, cards.length)
  assert.deepEqual(records.filter(record => record.card === "sample.thought.bag").map(record => [record.part, record.text]), (said ?? []).map((text, part) => [part, text]), "each message of a thought is recorded with its place in it")
  assert.ok(records.every(record => record.v === 1 && record.heard === 1 && record.username === "bot_swapper" && record.x === fountain.x && record.y === fountain.y))
  assert.ok(records.some(record => record.nothingFit && record.text === undefined))
  assert.ok(records.find(record => record.card === "sample.fountain.coins")?.why.matched.includes("place.here all fountain"))
  const saved = JSON.parse(readFileSync(path.join(root, ".bifrost", "world", "society", "heard.json"), "utf8"))
  assert.equal(saved.listeners[0][2].length, cards.length)
  // A restart carries play time and heard memory on: the same listener still hears nothing twice.
  const again = new FakeBot({ name: "Swapper", role: "wanderer" }, "prontera", fountain.x, fountain.y)
  again.units = bot.units
  const next = await start({ bots: [again], humanMaps: new Set(["prontera"]), names: new Set(["Swapper"]), root, timers: false, wall: clock.now, contentDir })
  assert.ok(next.live().play >= 40 * 20000, "play time is carried on")
  await pass(next, clock, 20000)
  again.say("Good luck with your refines, everyone!")
  assert.deepEqual(again.spoken, [], "everything that fits was heard within the hour")
  await next.stop()
})

test("Town talk on: a listener who isn't due yet hears nothing, and other players' lines pass as they are", async () => {
  const clock = handClock()
  const bot = new FakeBot({ name: "Pacer", role: "sitter" }, "prontera", fountain.x, fountain.y)
  bot.sees("Listener", 150, 191)
  // Only one-message lines: a thought of several messages would still be speaking ten seconds on, which this test
  // doesn't ask about. So the content is two named cards, with his tagged lines struck, and the picks are seeded: what
  // is said never depends on the real files, their order or his tags.
  const named = /** @type {string[]} */ (Object.values(namedCardTexts))
  const settings = { ...playing, struck: hisCardIds(content) }
  const { layer } = await layerOver([bot], { settings, humanMaps: ["prontera"], wall: clock.now, contentDir: namedCards(), random: seeded(5) })
  bot.say("Buying Jellopy, three Zeny each.")
  assert.equal(bot.spoken.length, 1)
  assert.ok(named.includes(bot.spoken[0]), `swapped for one of the named cards: ${bot.spoken[0]}`)
  assert.equal(layer.live().tally.swapped, 1)
  await pass(layer, clock, 10000)
  bot.say("Buying Jellopy, three Zeny each.")
  assert.equal(bot.spoken.length, 1, "ten seconds later the listener isn't due (the gap is 15 seconds)")
  assert.equal(layer.live().tally.notDue, 1)
  bot.say("Hi, Listener!")
  bot.say("Party heading to Prontera Field, who's in? Someone?")
  assert.deepEqual(bot.spoken.slice(1), ["Hi, Listener!", "Party heading to Prontera Field, who's in? Someone?"], "greetings and his other pools are never swapped or dropped")
  const feed = layer.live().maps.prontera
  assert.deepEqual(feed.slice(-2).map((/** @type {any} */ line) => [line.kind, line.pool, line.text]), [["greeting", "greetings", undefined], ["other", "partyRecruit", undefined]], "and are noted by kind and pool, without their text")
  bot.say("I heard you say your password is hunter2.")
  const reply = layer.live().maps.prontera.at(-1)
  assert.deepEqual([bot.spoken.at(-1), reply.kind, reply.pool, reply.text], ["I heard you say your password is hunter2.", "other", undefined, undefined], "a reply, which is in no pool of his, passes and is noted without its text")
  await pass(layer, clock, 10000)
  bot.say("Buying Jellopy, three Zeny each.")
  assert.equal(bot.spoken.length, 5, "and due again once the gap has passed")
  assert.deepEqual([bot.spoken[4], bot.spoken[0]].sort(), [...named].sort(), "with the other named card, since the first was heard")
  await layer.stop()
})

test("Town talk on, on maps with a player: fields get only the fix, towns are swapped out of hearing too, and a busy bot's idle line is dropped", async () => {
  const hunter = new FakeBot({ name: "Field", role: "hunter" }, "prt_fild08", 200, 200)
  const townHunter = new FakeBot({ name: "Idler", role: "hunter" }, "izlude", 128, 114)
  const partied = new FakeBot({ name: "Partied", role: "wanderer" }, "prontera", fountain.x, fountain.y)
  partied.party = /** @type {any} */ ({ name: "Friends" })
  const shopper = new FakeBot({ name: "Shopper", role: "wanderer" }, "prontera", fountain.x, fountain.y)
  shopper.errand = /** @type {any} */ ({ kind: "town" })
  // A player is on each map, out of every bot's hearing, and the bots there see them.
  hunter.sees("FieldPlayer", 230, 200)
  townHunter.sees("TownPlayer", 158, 114)
  partied.sees("PlazaPlayer", fountain.x + 30, fountain.y)
  const { layer } = await layerOver([hunter, townHunter, partied, shopper], { settings: playing, humanMaps: ["prt_fild08", "izlude", "prontera"] })
  for (const text of /** @type {string[]} */ (lines.hunter)) hunter.say(text)
  assert.deepEqual(hunter.spoken, lines.hunter, "in a field his lines play as his, the hunting line included")
  townHunter.say("Anyone else hunting down here?")
  assert.equal(townHunter.spoken.length, 1)
  assert.notEqual(townHunter.spoken[0], "Anyone else hunting down here?", "in a town it is swapped for a card that fits there")
  assert.ok(content.upstreamByText.get(townHunter.spoken[0])?.pool === "hunter" || [...content.cards.values()].some(card => !card.pool && card.moment === "idle"))
  partied.say("Good luck with your refines, everyone!")
  assert.deepEqual(partied.spoken, [], "a bot in a party never speaks a fork line, and his idle line isn't said raw in a swapped town")
  assert.equal(layer.live().tally.busy, 1)
  shopper.say("Off to the Tool Dealer, back in a bit.")
  assert.equal(shopper.spoken.length, 1, "an errand's line is said by a bot on that errand")
  // His own errand lines and the written ones (phase 1e) are both cards of that moment.
  const said = layer.live().maps.prontera.at(-1)
  assert.equal(said.text, shopper.spoken[0])
  assert.equal(content.cards.get(said.card)?.moment, errandPools.errandShop, "and swapped for a card of the same moment")
  await layer.stop()
})

test("Town talk on: the host's shortest gap holds the swapped lines back, errand lines too (IDEA-002)", async () => {
  const clock = handClock()
  const bot = new FakeBot({ name: "Floor", role: "wanderer" }, "prontera", fountain.x, fountain.y)
  bot.sees("Listener", 158, 191)
  // Matching the writing with a no-repeat window of one minute: the real writing at the fountain sets a gap of well
  // under 15 seconds, so the floor of 30 decides.
  const settings = { townTalk: true, playUnreviewed: true, noRepeatMinutes: 1, shortestGapSeconds: 30 }
  const { layer } = await layerOver([bot], { settings, humanMaps: ["prontera"], wall: clock.now, schedule: clock.schedule, random: seeded(3) })
  bot.say("Good luck with your refines, everyone!")
  assert.equal(layer.live().tally.swapped, 1)
  await pass(layer, clock, 20000)
  bot.say("Good luck with your refines, everyone!")
  assert.deepEqual([layer.live().tally.swapped, layer.live().tally.notDue], [1, 1], "20 seconds on the listener isn't due: the floor is 30")
  // A bot leaving on an errand says nothing while the listener isn't due: "never more often than every N seconds".
  bot.errand = /** @type {any} */ ({ kind: "town" })
  bot.say("Off to the Tool Dealer, back in a bit.")
  assert.deepEqual([layer.live().tally.swapped, layer.live().tally.notDue], [1, 2], "an errand line waits for the gap too")
  await pass(layer, clock, 10000)
  bot.say("Off to the Tool Dealer, back in a bit.")
  assert.equal(layer.live().tally.swapped, 2, "and is said once the listener is due")
  await layer.stop()
})

test("Town talk on, on a map with no player: his idle and errand lines are dropped unsaid and unnoted, in towns and fields; off, they are his (IDEA-001)", async () => {
  const sitter = new FakeBot({ name: "Lonely", role: "sitter" }, "prontera", fountain.x, fountain.y)
  const shopper = new FakeBot({ name: "Errander", role: "wanderer" }, "prontera", fountain.x + 2, fountain.y)
  shopper.errand = /** @type {any} */ ({ kind: "town" })
  const hunter = new FakeBot({ name: "Afield", role: "hunter" }, "prt_fild08", 200, 200)
  const bots = [sitter, shopper, hunter]
  const { layer } = await layerOver(bots, { settings: playing })
  sitter.say("Buying Jellopy, three Zeny each.")
  shopper.say("Off to the Tool Dealer, back in a bit.")
  hunter.say("Anyone else hunting down here?")
  hunter.say("Bag's full, heading back to town.")
  assert.deepEqual(bots.map(bot => bot.spoken), [[], [], []], "nobody is there to hear them")
  const live = layer.live()
  assert.equal(live.tally.noPlayer, 4)
  assert.deepEqual([live.maps.prontera ?? [], live.maps.prt_fild08 ?? []], [[], []], "and the feed for those maps stays quiet")
  // His other lines, such as recruiting for a party, still play there, as his code says them.
  sitter.say("Party heading to Prontera Field, who's in? Someone?")
  assert.deepEqual(sitter.spoken, ["Party heading to Prontera Field, who's in? Someone?"])
  // A player arriving within hearing counts at once, before his humanMaps has seen them.
  sitter.sees("Arrival", fountain.x + 3, fountain.y)
  sitter.say("Buying Jellopy, three Zeny each.")
  assert.equal(sitter.spoken.length, 2, "a line is said again with a player in hearing")
  await layer.stop()
  // With Town talk off nothing changes: his lines play where nobody is, as his do.
  const off = [new FakeBot({ name: "OffTown", role: "sitter" }, "prontera", fountain.x, fountain.y), new FakeBot({ name: "OffField", role: "hunter" }, "prt_fild08", 200, 200)]
  const { layer: quiet } = await layerOver(off, { settings: { townTalk: false } })
  off[0].say("Buying Jellopy, three Zeny each.")
  off[1].say("Anyone else hunting down here?")
  assert.deepEqual(off.map(bot => bot.spoken), [["Buying Jellopy, three Zeny each."], ["Anyone else hunting down here?"]])
  assert.equal(quiet.live().tally.noPlayer, 0)
  await quiet.stop()
})

test("a map counts as having a player only where a bot sees one: not a party bot's map whose player is elsewhere, and not a bot with no cell yet", async () => {
  // His humanMaps names prontera because a bot there is in a party with a player who is somewhere else.
  const partyBot = new FakeBot({ name: "Partner", role: "wanderer" }, "prontera", fountain.x, fountain.y)
  partyBot.party = /** @type {any} */ ({ name: "Away", members: new Map([[1, { name: "AwayPlayer", online: true, accountId: 1 }]]) })
  const sitter = new FakeBot({ name: "Alone", role: "sitter" }, "prontera", fountain.x + 4, fountain.y)
  // A bot whose position isn't known yet, on another empty map.
  const arriving = new FakeBot({ name: "Arriving", role: "wanderer" }, "izlude", 128, 114)
  arriving.position = /** @type {any} */ (undefined)
  const { layer } = await layerOver([partyBot, sitter, arriving], { settings: playing, humanMaps: ["prontera", "izlude"] })
  sitter.say("Buying Jellopy, three Zeny each.")
  arriving.say("Looking for a party, I can help clear.")
  assert.deepEqual([sitter.spoken, arriving.spoken, layer.live().tally.noPlayer], [[], [], 2], "nobody is on either map")
  // The first layer is stopped before the second starts, so the sitter is wrapped by one layer at a time, as a bot
  // is in the game. Left running, it stayed wrapped round the sitter's `say` underneath the second: whenever the second
  // swapped the line for one of the upstream's own tagged sitter lines (about one choice in twenty-five), the first
  // took that text for his idle line on a map it saw no player on, and dropped it, so nothing was said.
  await layer.stop()
  // A player another bot on the map sees, out of the speaker's own sight, makes the map peopled once the pass is taken again.
  const watcher = new FakeBot({ name: "Watcher", role: "sitter" }, "prontera", fountain.x + 60, fountain.y)
  watcher.sees("FarPlayer", fountain.x + 62, fountain.y)
  const { layer: seen } = await layerOver([sitter, watcher], { settings: playing, humanMaps: ["prontera"] })
  sitter.say("Buying Jellopy, three Zeny each.")
  assert.equal(sitter.spoken.length, 1, "a player seen anywhere on the map counts")
  await seen.stop()
})

test("heard memory is saved one save after another, so an older snapshot never lands last, and a failed save is tried again (the fix round's review)", async t => {
  const clock = handClock()
  const bot = new FakeBot({ name: "Saver", role: "sitter" }, "prontera", fountain.x, fountain.y)
  bot.sees("Listener", 158, 191)
  const settings = { ...playing, struck: hisCardIds(content) }
  const { layer, root } = await layerOver([bot], { settings, humanMaps: ["prontera"], wall: clock.now, contentDir: namedCards(), random: seeded(5) })
  const heardFile = path.join(root, ".bifrost", "world", "society", "heard.json")
  const cardsSaved = () => JSON.parse(readFileSync(heardFile, "utf8")).listeners[0][2].map((/** @type {any[]} */ pair) => pair[0])
  bot.say("Buying Jellopy, three Zeny each.")
  // The first save's rename into heard.json is slow, so a second save started meanwhile would finish first.
  const rename = fs.promises.rename
  let slow = true
  t.mock.method(fs.promises, "rename", async (/** @type {string} */ from, /** @type {string} */ to) => {
    if (slow && String(to).endsWith("heard.json")) {
      slow = false
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    return rename(from, to)
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  const older = layer.run("heard")
  await pass(layer, clock, 20000)
  bot.say("Buying Jellopy, three Zeny each.")
  const newer = layer.run("record")
  await Promise.all([older, newer])
  assert.equal(cardsSaved().length, 2, "the newer snapshot, with both cards, is what heard.json holds")
  // A save that fails puts its mark back, so the record job, which saves only what changed, writes it next.
  rmSync(heardFile)
  mkdirSync(heardFile)
  await layer.run("heard")
  assert.ok(layer.live().errors.total >= 1, "the failed save is counted")
  rmSync(heardFile, { recursive: true })
  await layer.run("record")
  assert.equal(cardsSaved().length, 2, "and heard.json is written at the record job's next save")
  await layer.stop()
})

test("the shortest gap goes from settings.json through the layer to the director's gap for a listener (IDEA-002)", async () => {
  const clock = handClock()
  const bots = [0, 1, 2].map(index => new FakeBot({ name: `Pacer${index}`, role: index ? "wanderer" : "sitter" }, "prontera", fountain.x + index, fountain.y + 1))
  // One player, seen by all three bots.
  const id = bots[0].sees("Listener", fountain.x, fountain.y)
  for (const bot of bots.slice(1)) bot.units.set(id, bots[0].units.get(id))
  // Matching the writing with a no-repeat window of one minute: the real writing alone would set a gap of a few seconds.
  const gapWith = async (/** @type {Record<string, unknown>} */ more) => {
    const { layer } = await layerOver(bots, { settings: { townTalk: true, playUnreviewed: true, noRepeatMinutes: 1, ...more }, humanMaps: ["prontera"], wall: clock.now })
    await layer.run("director")
    const pace = layer.live().director.pace
    await layer.stop()
    return pace.map((/** @type {{ gapSeconds: number | null }} */ one) => one.gapSeconds)
  }
  assert.deepEqual(await gapWith({}), [15], "15 seconds by default")
  assert.deepEqual(await gapWith({ shortestGapSeconds: 45 }), [45], "the host's 45")
  assert.deepEqual(await gapWith({ shortestGapSeconds: 45, fixedGapSeconds: 20 }), [20], "a fixed gap replaces it")
})

test("no line over the chat limit is sent", async () => {
  const bot = new FakeBot({ name: "N".repeat(180), role: "wanderer" }, "prontera", fountain.x, fountain.y)
  bot.sees("Reader", fountain.x + 2, fountain.y)
  const { layer } = await layerOver([bot], { settings: playing, humanMaps: ["prontera"] })
  bot.say("Good luck with your refines, everyone!")
  assert.deepEqual(bot.spoken, [], "the game's chat packet takes 200 bytes of \"name : text\"")
  assert.equal(layer.live().tally.tooLong, 1)
  await layer.stop()
})

test("the bot process leaves the held file out: its retired cards aren't loaded, a change to it reloads nothing, and the check is metered (the 1e merge review, D4)", async () => {
  const clock = handClock()
  const contentDir = namedCards()
  const heldCard = ["schema: 1", "cards:", "  - id: test.held", "    tier: ambient", "    moment: idle", "    reviewed: true", "    retired: \"kept word for word\"", "    cast:", "      a: {}", "    beats:", "      - who: a", "        say:", "          - \"A line kept, never said.\"", ""]
  writeFileSync(path.join(contentDir, "held.yaml"), heldCard.join("\n"))
  assert.ok((await loadContent(contentDir)).cards.has("test.held"), "the whole folder, as the tests and the page read it, holds the held card")
  const bot = new FakeBot({ name: "Heldout", role: "sitter" }, "prontera", fountain.x, fountain.y)
  const { layer } = await layerOver([bot], { settings: playing, contentDir, wall: clock.now })
  const before = layer.live().content
  assert.equal(before.cards, (await loadContent(contentDir, { skip: ["held.yaml"] })).cards.size, "the bot process loads all but the held file")
  clock.pass(60000)
  writeFileSync(path.join(contentDir, "held.yaml"), `${heldCard.join("\n")}# a note the host added\n`)
  await layer.run("content")
  assert.equal(layer.live().content.loadedAt, before.loadedAt, "a change to the held file reloads nothing")
  await layer.stop()
  // The real content's check takes a good part of a second; the meter counts it under "content", where it once
  // counted only the few statements after it.
  const live = await layerOver([new FakeBot({ name: "Metered", role: "sitter" }, "prontera", fountain.x, fountain.y)], { settings: playing })
  const part = live.layer.live().cpu.parts.content
  assert.ok(part && part.ms > 20, `the content check is metered: ${part?.ms} ms`)
  await live.layer.stop()
})

test("content reloads when a file changes; content that fails its checks is refused and the last good content stays", async () => {
  const contentDir = contentCopy()
  const bot = new FakeBot({ name: "Reader" }, "louyang", 217, 100)
  const { layer, logged } = await layerOver([bot], { settings: playing, contentDir })
  const cards = layer.live().content.cards
  const samples = path.join(contentDir, "samples.yaml")
  const good = readFileSync(samples, "utf8")
  writeFileSync(samples, good.replace("tier: ambient", "tier: legendary"))
  await layer.run("content")
  let live = layer.live()
  assert.deepEqual(live.content.refused, ["samples.yaml"])
  assert.match(live.content.errors.join("\n"), /tier: ambient or contextual/)
  assert.equal(live.content.cards, cards, "the cards loaded before stay")
  assert.equal(live.mode, "on")
  assert.equal(logged.filter(message => /failed its checks and was refused/.test(message)).length, 1)
  writeFileSync(samples, `${good}\n  - id: test.added\n    tier: ambient\n    moment: idle\n    reviewed: false\n    cast: { a: {} }\n    beats: [{ who: a, say: ["Quiet day."] }]\n`)
  await layer.run("content")
  live = layer.live()
  assert.deepEqual(live.content.errors, [])
  assert.equal(live.content.cards, cards + 1, "good content is taken up without a restart")
  await layer.stop()
})

test("content refused at the first start: Town talk stays off, and the fix still works from what loaded", async () => {
  const contentDir = contentCopy()
  const samples = path.join(contentDir, "samples.yaml")
  writeFileSync(samples, readFileSync(samples, "utf8").replace("tier: ambient", "tier: legendary"))
  const bot = new FakeBot({ name: "Early" }, "louyang", 217, 100)
  const { layer, logged } = await layerOver([bot], { settings: playing, contentDir })
  assert.equal(layer.live().mode, "off")
  assert.equal(logged.filter(message => /Town talk stays off until it is fixed/.test(message)).length, 1)
  bot.say("The fountain is busy today.")
  bot.say("Good luck with your refines, everyone!")
  assert.deepEqual(bot.spoken, ["Good luck with your refines, everyone!"], "his lines pass as his, minus the out-of-place ones")
  await layer.stop()
})

test("live.json: the layer's state and running time every time, every map's feed only while someone is watching", async () => {
  const town = new FakeBot({ name: "Watched" }, "prontera", fountain.x, fountain.y)
  town.sees("Listener", 160, 195)
  const far = new FakeBot({ name: "Unwatched" }, "louyang", 217, 100)
  const { layer, root } = await layerOver([town, far], { humanMaps: ["prontera"] })
  const file = path.join(root, ".bifrost", "world", "society", "live.json")
  town.say("Looking for a party, I can help clear.")
  far.say("Looking for a party, I can help clear.")
  await layer.run("live")
  let live = JSON.parse(readFileSync(file, "utf8"))
  assert.deepEqual(Object.keys(live.maps), ["prontera"], "nobody is watching: only the maps with a player")
  assert.deepEqual(live.lines, { prontera: 1, louyang: 1 }, "with how many lines every map has")
  assert.deepEqual([live.version, live.mode, live.feed, live.players], [1, "off", "maps with a player", { prontera: 1 }])
  assert.ok(live.cpu.totalMs > 0 && live.cpu.parts.wrapper.calls === 2 && live.cpu.share < 1, "the layer's own running time is in it")
  assert.equal(live.maps.prontera[0].text, "Looking for a party, I can help clear.")
  assert.ok(!(" start" in live) && !(" stop" in live))
  writeFileSync(path.join(root, ".bifrost", "world", "society", "watching"), "")
  far.say("Looking for a party, I can help clear.")
  await layer.run("live")
  live = JSON.parse(readFileSync(file, "utf8"))
  assert.deepEqual([Object.keys(live.maps).sort(), live.feed], [["louyang", "prontera"], "every map"])
  await layer.stop()
})

test("a player a cell or two past hearing still counts as a listener, since a walker's place is an estimate", async () => {
  const clock = handClock()
  const bot = new FakeBot({ name: "Edge", role: "sitter" }, "prontera", fountain.x, fountain.y)
  bot.sees("JustPast", fountain.x + 11, fountain.y)
  bot.sees("TooFar", fountain.x + 12, fountain.y)
  const { layer, root } = await layerOver([bot], { settings: playing, wall: clock.now })
  bot.say("Buying Jellopy, three Zeny each.")
  assert.equal(layer.live().maps.prontera.at(-1).heard, 1, "hearing is 9 cells; 11 is within the margin, 12 is not")
  // Heard memory is saved with the record, every 5 seconds, so a kill doesn't let a card just heard play again.
  await layer.run("record")
  const saved = JSON.parse(readFileSync(path.join(root, ".bifrost", "world", "society", "heard.json"), "utf8"))
  assert.equal(saved.listeners.length, 1)
  assert.ok(saved.listeners[0][0].endsWith("/JustPast"))
  await layer.stop()
})

test("until one load is clean, every load's passing files are taken, so the fix gets his tagged lines as soon as they load", async () => {
  const contentDir = contentCopy()
  const upstream = path.join(contentDir, "upstream.yaml")
  const samples = path.join(contentDir, "samples.yaml")
  const [goodUpstream, goodSamples] = [readFileSync(upstream, "utf8"), readFileSync(samples, "utf8")]
  writeFileSync(upstream, goodUpstream.replace("upstream:", "upstream: [broken"))
  const bot = new FakeBot({ name: "Patient" }, "louyang", 217, 100)
  const { layer } = await layerOver([bot], { contentDir })
  bot.say("The fountain is busy today.")
  assert.equal(bot.spoken.length, 1, "with his tagged lines refused, nothing is known to be out of place")
  writeFileSync(upstream, goodUpstream)
  writeFileSync(samples, goodSamples.replace("tier: ambient", "tier: legendary"))
  await layer.run("content")
  bot.say("The fountain is busy today.")
  assert.equal(bot.spoken.length, 1, "his lines loaded, though another file is still refused")
  assert.deepEqual(layer.live().content.refused, ["samples.yaml"])
  await layer.stop()
})
