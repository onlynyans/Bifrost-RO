// @ts-check
// The fork's living world (the cast-anyone-in-town spec, phase 0): the census of what kind of bot stands in a town
// (addons/atelier/server/society/census.mjs), and the kind the observer gives each bot (observe.mjs `kindOf`). It counts and
// names; it changes nothing a bot does or the director casts.
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { stringify } from "yaml"
import { contentDir } from "../server/society/cards.mjs"
import { start } from "../server/society/index.mjs"
import { createCensus, gapMost } from "../server/society/census.mjs"
import { createObserver } from "../server/society/observe.mjs"
import { FakeBot, handClock, tempRoot, writeLocale, writeSettings } from "./society-fakes.mjs"

test("the observer names what each bot is doing in the town it stands in, in the order the upstream's loop decides it", () => {
  const now = Date.now()
  const make = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ plan = {}, /** @type {Record<string, unknown>} */ fields = {}) =>
    Object.assign(new FakeBot({ name, home: { map: "prontera" }, ...plan }, "prontera", 100 + name.length, 100), fields)
  const elsewhere = { home: { map: "geffen" } }
  const field = { role: "hunter", home: { map: "prt_fild08" } }
  const bots = [
    make("Local"),
    make("Sitting", {}, { sitting: true, life: { goal: "rest" } }),
    make("Stroller", {}, { walkEnd: now + 5000, walkStart: now - 100, walkFrom: { x: 100, y: 100 }, walkTo: { x: 105, y: 100 } }),
    make("Tourist", elsewhere, { worldExplore: { zone: { map: "prontera", x: 100, y: 100 }, until: now + 60000 } }),
    make("Leaving", {}, { worldExplore: { zone: { map: "geffen", x: 100, y: 100 }, until: now + 60000 } }),
    make("Resting", field, { sitting: true, life: { goal: "rest", goalUntil: now + 120000 } }),
    make("Stranded", field, { homeUnreachableUntil: now + 60000 }),
    // Three whose life goal is "rest" and who aren't resting: travelling on, on an errand, and in a party.
    make("Passing", field, { life: { goal: "rest", goalUntil: now + 120000 } }),
    make("Homeward", elsewhere, { walkEnd: now + 5000, walkStart: now - 100, walkFrom: { x: 100, y: 100 }, walkTo: { x: 105, y: 100 } }),
    make("Shopper", field, { errand: { kind: "town" }, sitting: true, life: { goal: "rest", goalUntil: now + 120000 } }),
    make("Vendor", {}, { marketOpen: true }),
    make("Member", field, { party: { name: "P", members: new Map() }, life: { goal: "rest", goalUntil: now + 120000 } }),
    make("Hired", {}, { companion: { owner: { accountId: 1 } } }),
    make("Talking", {}, { busyDialog: true }),
    make("Fallen", {}, { dead: true }),
  ]
  bots[0].sees("Player", 101, 101)
  const observer = createObserver({ bots, humanMaps: new Set(["prontera"]), names: new Set(bots.map(bot => bot.plan.name)) })
  observer.wrapNew(text => text, () => {})
  const scene = /** @type {import("../server/society/observe.mjs").Scene} */ (observer.scenes(now).get("prontera"))
  assert.deepEqual(Object.fromEntries(scene.speakers.map(one => [one.name, one.kind])), {
    Local: "routine", Sitting: "routine", Stroller: "walking", Tourist: "visitor", Leaving: "travelling", Resting: "resting", Stranded: "idleHunter", Passing: "travelling",
    Homeward: "travelling", Shopper: "errand", Vendor: "vendor", Member: "party", Hired: "companion", Talking: "busy", Fallen: "busy",
  })
  // Naming changes nothing about who may be cast: only the bots at home in their routine are settled, as before.
  assert.deepEqual(scene.speakers.filter(one => one.settled && one.free).map(one => one.name), ["Local", "Sitting"])
  assert.deepEqual(scene.speakers.filter(one => one.spell).map(one => [one.name, one.spell?.what]), [["Tourist", "tour"], ["Resting", "rest"]], "the tour a visitor is on, and a rest only for a bot that is resting: a traveller, a bot on an errand and one in a party have the same life goal and are on no rest")
  assert.deepEqual([observer.stand("bot_tourist", now)?.free, observer.stand("bot_resting", now)?.free], [false, true], "a bot on a trip isn't free, as before")

  // The host's setting on: a visitor in the town its tour is to, and a bot resting away from home, may be cast.
  // Castable is by kind and nothing wider: a traveller standing still (Passing) stays out, as do the rest.
  let setting = true
  const casting = createObserver({ bots, humanMaps: new Set(["prontera"]), names: new Set(bots.map(bot => bot.plan.name)), castVisitors: () => setting })
  casting.wrapNew(text => text, () => {})
  const castable = () => /** @type {import("../server/society/observe.mjs").Scene} */ (casting.scenes(now).get("prontera")).speakers.filter(one => one.settled && one.free).map(one => one.name)
  assert.deepEqual(castable(), ["Local", "Sitting", "Tourist", "Resting"])
  assert.deepEqual([casting.stand("bot_tourist", now)?.free, casting.stand("bot_passing", now)?.free, casting.stand("bot_leaving", now)?.free], [true, true, false], "the stage finds the visitor free at each step; a bot leaving on a trip is not")
  const passing = /** @type {import("../server/society/observe.mjs").Scene} */ (casting.scenes(now).get("prontera")).speakers.find(one => one.name === "Passing")
  assert.deepEqual([passing?.kind, passing?.free, passing?.settled], ["travelling", true, false], "a traveller between two walks is still and not busy, and is not cast")
  // A visitor that strolls is walking for a moment, and not cast for that moment; a resting bot that stands up is a traveller again.
  Object.assign(bots[3], { walkEnd: now + 3000 })
  Object.assign(bots[5], { sitting: false })
  assert.deepEqual(castable(), ["Local", "Sitting"])
  Object.assign(bots[3], { walkEnd: 0 })
  Object.assign(bots[5], { sitting: true })
  // A tour that has run out isn't cleared until the bot's next tick, and then it walks home at once: not a visitor.
  const tour = /** @type {any} */ (bots[3]).worldExplore
  Object.assign(bots[3], { worldExplore: { ...tour, until: now - 1000 } })
  const lapsed = /** @type {import("../server/society/observe.mjs").Scene} */ (casting.scenes(now).get("prontera")).speakers.find(one => one.name === "Tourist")
  assert.deepEqual([lapsed?.kind, lapsed?.settled, lapsed?.free, lapsed?.spell, casting.stand("bot_tourist", now)?.free], ["travelling", false, false, undefined, false], "a lapsed tour reads as travelling")
  Object.assign(bots[3], { worldExplore: tour })
  // A hunter-role bot with a trip to a town would run the hunting loop there, so it is no visitor either.
  Object.assign(bots[3].plan, { role: "hunter" })
  const hunting = /** @type {import("../server/society/observe.mjs").Scene} */ (casting.scenes(now).get("prontera")).speakers.find(one => one.name === "Tourist")
  assert.deepEqual([hunting?.kind, hunting?.settled, hunting?.free], ["travelling", false, false], "a hunter-role bot is never a visitor")
  Object.assign(bots[3].plan, { role: "wanderer" })
  assert.deepEqual(castable(), ["Local", "Sitting", "Tourist", "Resting"])
  // The setting is read at every look: off, it is exactly as before.
  setting = false
  assert.deepEqual(castable(), ["Local", "Sitting"])
  assert.equal(casting.stand("bot_tourist", now)?.free, false)
})

test("a visitor and a resting bot are cast in an exchange with the setting on, through the real stage, and not with it off", async () => {
  const pairCard = { id: "test.pair", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: {}, b: { near: "a", within: 7 } }, needs: { "place.inTown": true },
    beats: [{ who: "a", say: ["Busy day, {b}?"] }, { who: "b", say: ["Not really."], wait: 2 }] }
  const soloCard = { id: "test.solo", tier: "ambient", moment: "idle", reviewed: true, cast: { a: {} }, needs: { "place.inTown": true }, beats: [{ who: "a", say: ["Quiet today."] }] }
  /** A layer over a local sitter and one other bot three cells off in Payon, with a player in sight of both. */
  const town = async (/** @type {FakeBot} */ other, /** @type {boolean | undefined} */ castVisitors, /** @type {((world: { other: FakeBot, clock: ReturnType<typeof handClock>, root: string, layer: any }) => Promise<void> | void) | undefined} */ during = undefined) => {
    const clock = handClock()
    const root = tempRoot()
    writeSettings(root, { townTalk: true, fixedGapSeconds: 15, exchangeShare: 1, ...(castVisitors === undefined ? {} : { castVisitors }) })
    writeLocale(root)
    const local = new FakeBot({ name: "Local", role: "sitter", home: { map: "payon" } }, "payon", 150, 100)
    local.sitting = true
    const bots = [local, other]
    for (const bot of bots) bot.units.set(900001, { id: 900001, kind: 0, name: "Player", position: { x: 152, y: 104 } })
    const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-content-"))
    for (const name of ["towns.yaml", "upstream.yaml"]) writeFileSync(path.join(folder, name), readFileSync(path.join(contentDir, name)))
    writeFileSync(path.join(folder, "test.yaml"), stringify({ schema: 1, cards: [pairCard, soloCard] }))
    const layer = await start({ bots, humanMaps: new Set(["payon"]), names: new Set(bots.map(bot => bot.plan.name)), root, log: () => {}, contentDir: folder, timers: false, wall: clock.now, schedule: clock.schedule, random: () => 0 })
    await layer.run("director")
    await during?.({ other, clock, root, layer })
    clock.pass(2000)
    const said = [local.spoken, other.spoken]
    const live = layer.live()
    await layer.stop()
    return { said, exchanges: live.director.exchanges, castWith: live.director.castWith, holds: [local.townTalkHold ?? 0, other.townTalkHold ?? 0], held: [local.townTalkHold ?? 0, other.townTalkHold ?? 0].map(until => until > 0) }
  }
  const tourist = () => Object.assign(new FakeBot({ name: "Tourist", role: "wanderer", home: { map: "geffen" } }, "payon", 153, 100), { worldExplore: { zone: { map: "payon", x: 150, y: 100 }, until: Date.now() + 600000 } })
  const resting = () => Object.assign(new FakeBot({ name: "Resting", role: "hunter", home: { map: "pay_fild01" } }, "payon", 153, 100), { sitting: true, life: { goal: "rest", goalUntil: Date.now() + 120000 } })
  const passing = () => new FakeBot({ name: "Passing", role: "hunter", home: { map: "pay_fild01" } }, "payon", 153, 100)
  for (const [who, make] of /** @type {const} */ ([["Tourist", tourist], ["Resting", resting]])) {
    const on = await town(make(), undefined)
    // The sitter is cast first; a resting bot sits too, so either of the two may be the first speaker.
    assert.deepEqual([on.said.flat().length, on.said.flat().some(line => line === `Busy day, ${who}?` || line === "Busy day, Local?"), on.said.flat().includes("Not really.")], [2, true, true], `${who}: both spoke`)
    assert.deepEqual([on.exchanges, on.held], [{ started: 1, finished: 1, cutOff: 0, reasons: {} }, [true, true]], `${who}: on by default, cast, held, and the exchange plays to its end`)
    // The live count the host reads: one exchange with this kind of bot in it; the local sitter opened it.
    assert.deepEqual(on.castWith, who === "Tourist" ? { visitor: 1, resting: 0, first: 0 } : { visitor: 0, resting: 1, first: on.said[1].some(line => line.startsWith("Busy day")) ? 1 : 0 }, who)
    const off = await town(make(), false)
    assert.deepEqual([off.exchanges.started, off.said.flat()], [0, ["Quiet today."]], `${who}: with the setting off only the local speaks, alone`)
  }
  const traveller = await town(passing(), true)
  assert.deepEqual([traveller.exchanges.started, traveller.said.flat(), traveller.castWith], [0, ["Quiet today."], { visitor: 0, resting: 0, first: 0 }], "a traveller standing between two walks is never cast")
  // A rest that ends in the middle of the exchange: the bot stands up and walks on (nothing holds a resting bot), and
  // the stage's next check ends the exchange quietly, with both holds lifted.
  const stoodUp = await town(resting(), true, ({ other, clock }) => {
    Object.assign(other, { sitting: false, life: { goal: "hunt", goalUntil: clock.now() + 120000 }, walkFrom: { x: 153, y: 100 }, walkTo: { x: 160, y: 100 }, walkStart: clock.now(), walkEnd: clock.now() + 5000 })
  })
  assert.deepEqual([stoodUp.exchanges, stoodUp.holds, stoodUp.said.flat().length], [{ started: 1, finished: 0, cutOff: 1, reasons: { walkedOff: 1 } }, [0, 0], 1], "one line was said, and nothing after the bot walked off")
  // A tour that has run out, and a hunter-role bot on a trip to the town: neither is cast.
  const lapsed = await town(Object.assign(tourist(), { worldExplore: { zone: { map: "payon", x: 150, y: 100 }, until: 0 } }), true)
  assert.deepEqual([lapsed.exchanges.started, lapsed.said.flat()], [0, ["Quiet today."]])
  const hunterTourist = /** @type {FakeBot} */ (/** @type {unknown} */ (tourist()))
  Object.assign(hunterTourist.plan, { role: "hunter" })
  assert.equal((await town(hunterTourist, true)).exchanges.started, 0)
})

test("the setting is read live: switched on in the settings file, the next moment may cast a visitor, with no restart", async () => {
  const pairCard = { id: "test.pair", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: {}, b: { near: "a", within: 7 } }, needs: { "place.inTown": true },
    beats: [{ who: "a", say: ["Busy day, {b}?"] }, { who: "b", say: ["Not really."], wait: 2 }] }
  const soloCard = { id: "test.solo", tier: "ambient", moment: "idle", reviewed: true, cast: { a: {} }, needs: { "place.inTown": true }, beats: [{ who: "a", say: ["Quiet today."] }] }
  const clock = handClock()
  const root = tempRoot()
  const settings = { townTalk: true, fixedGapSeconds: 15, exchangeShare: 1 }
  writeSettings(root, { ...settings, castVisitors: false })
  writeLocale(root)
  const local = new FakeBot({ name: "Local", role: "sitter", home: { map: "payon" } }, "payon", 150, 100)
  local.sitting = true
  const visitor = new FakeBot({ name: "Tourist", role: "wanderer", home: { map: "geffen" } }, "payon", 153, 100)
  Object.assign(visitor, { worldExplore: { zone: { map: "payon", x: 150, y: 100 }, until: Date.now() + 3600000 } })
  const bots = [local, visitor]
  for (const bot of bots) bot.units.set(900001, { id: 900001, kind: 0, name: "Player", position: { x: 152, y: 104 } })
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-content-"))
  for (const name of ["towns.yaml", "upstream.yaml"]) writeFileSync(path.join(folder, name), readFileSync(path.join(contentDir, name)))
  writeFileSync(path.join(folder, "test.yaml"), stringify({ schema: 1, cards: [pairCard, soloCard] }))
  const layer = await start({ bots, humanMaps: new Set(["payon"]), names: new Set(bots.map(bot => bot.plan.name)), root, log: () => {}, contentDir: folder, timers: false, wall: clock.now, schedule: clock.schedule, random: () => 0 })
  const pass = async (/** @type {number} */ ms) => {
    for (let left = ms; left > 0; left -= 2000) {
      clock.pass(2000)
      await layer.run("bots")
      await layer.run("director")
    }
  }
  await layer.run("director")
  await pass(60000)
  assert.deepEqual([layer.live().director.exchanges.started, visitor.spoken], [0, []], "off: the visitor is given no line and joins nothing")
  writeSettings(root, { ...settings, castVisitors: true })
  await layer.run("settings")
  await pass(60000)
  const live = layer.live()
  assert.deepEqual([live.director.exchanges.started, live.director.castWith.visitor], [1, 1], "on: within a minute it is in a conversation")
  assert.ok([...local.spoken, ...visitor.spoken].includes("Not really."))
  await layer.stop()
})

test("the census times a tour and a rest from the trip and the goal themselves, which a stroll doesn't break", () => {
  const census = createCensus()
  const tour = { what: "tour", until: 999 }
  const at = { x: 100, y: 100 }
  // A visitor strolls (its kind is walking for a look), then its tour ends; a second tour by the same bot is a new span.
  census.sample("prontera", [{ username: "v", at, kind: "visitor", spell: tour }], [], 9, 0)
  census.sample("prontera", [{ username: "v", at, kind: "walking", spell: tour }], [], 9, 2000)
  census.sample("prontera", [{ username: "v", at, kind: "visitor", spell: tour }, { username: "r", at, kind: "resting", spell: { what: "rest", until: 5 } }], [], 9, 4000)
  census.sample("prontera", [{ username: "v", at, kind: "travelling" }, { username: "r", at, kind: "resting", spell: { what: "rest", until: 5 } }], [], 9, 6000)
  census.sample("prontera", [{ username: "v", at, kind: "visitor", spell: { what: "tour", until: 5000 } }], [], 9, 8000)
  const { spans, stays } = census.tally()
  assert.deepEqual(spans, { tour: { count: 1, ms: 4000, longest: 4000 }, rest: { count: 1, ms: 2000, longest: 2000 } })
  assert.equal(stays.visitor.count, 2, "where the stays, by kind, were broken by the stroll")
})

test("the census sums the bots of each kind on a map and within hearing of a player, and times each stay that has ended", () => {
  const census = createCensus()
  const bot = (/** @type {string} */ username, /** @type {number} */ x, /** @type {string} */ kind) => ({ username, at: { x, y: 100 }, kind })
  const players = [{ at: { x: 100, y: 100 } }]
  census.sample("prontera", [bot("a", 101, "routine"), bot("b", 105, "visitor"), bot("c", 150, "resting")], players, 9, 0)
  census.sample("prontera", [bot("a", 101, "routine"), bot("b", 105, "visitor"), bot("c", 150, "resting")], players, 9, 2000)
  // b's visit ends (it walks off), and c leaves the map.
  census.sample("prontera", [bot("a", 101, "routine"), bot("b", 106, "travelling")], players, 9, 4000)
  census.sample("geffen", [bot("d", 300, "errand")], [], 9, 4000)
  const tally = census.tally()
  assert.deepEqual(tally.maps.prontera, { samples: 3, onMap: { routine: 3, visitor: 2, resting: 2, travelling: 1 }, inHearing: { routine: 3, visitor: 2, travelling: 1 } })
  assert.deepEqual(tally.maps.geffen, { samples: 1, onMap: { errand: 1 }, inHearing: {} })
  assert.deepEqual(tally.stays, { visitor: { count: 1, ms: 4000, longest: 4000 }, resting: { count: 1, ms: 4000, longest: 4000 } }, "a's routine and b's walk are still going on, so they are not in it")
  census.sample("prontera", [bot("b", 106, "travelling")], players, 9, 10000)
  assert.deepEqual(census.tally().stays.routine, { count: 1, ms: 10000, longest: 10000 })
  // A gap in the looks (the player left the map, or Town talk was off): what the bots were doing before is forgotten,
  // so no stay runs across it.
  const gapped = createCensus()
  gapped.sample("prontera", [bot("a", 101, "party")], players, 9, 0)
  gapped.sample("prontera", [bot("a", 101, "party")], players, 9, 2000)
  gapped.sample("prontera", [bot("a", 101, "party")], players, 9, 2000 + gapMost + 2000)
  gapped.sample("prontera", [bot("a", 101, "routine")], players, 9, 2000 + gapMost + 6000)
  assert.deepEqual(gapped.tally().stays, { party: { count: 1, ms: 4000, longest: 4000 } }, "the stay counted is the one after the gap, 4 seconds, not the 20 across it")
  // A bot with no kind (a stand-in that names none) is counted as unknown, not dropped.
  census.sample("izlude", [{ username: "e", at: { x: 1, y: 1 } }], [], 9, 0)
  assert.deepEqual(census.tally().maps.izlude.onMap, { unknown: 1 })
})
