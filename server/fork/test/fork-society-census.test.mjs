// @ts-check
// The fork's living world (the cast-anyone-in-town spec, phase 0): the census of what kind of bot stands in a town
// (server/fork/society/census.mjs), and the kind the observer gives each bot (observe.mjs `kindOf`). It counts and
// names; it changes nothing a bot does or the director casts.
import assert from "node:assert/strict"
import test from "node:test"
import { createCensus } from "../society/census.mjs"
import { createObserver } from "../society/observe.mjs"
import { FakeBot } from "./fork-society-fakes.mjs"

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
    make("Resting", field, { sitting: true, life: { goal: "rest" } }),
    make("Stranded", field, { homeUnreachableUntil: now + 60000 }),
    make("Passing", field),
    make("Homeward", elsewhere, { walkEnd: now + 5000, walkStart: now - 100, walkFrom: { x: 100, y: 100 }, walkTo: { x: 105, y: 100 } }),
    make("Shopper", field, { errand: { kind: "town" } }),
    make("Vendor", {}, { marketOpen: true }),
    make("Member", {}, { party: { name: "P", members: new Map() } }),
    make("Hired", {}, { companion: { owner: { accountId: 1 } } }),
    make("Talking", {}, { busyDialog: true }),
    make("Fallen", {}, { dead: true }),
  ]
  bots[0].sees("Player", 101, 101)
  const observer = createObserver({ bots, humanMaps: new Set(["prontera"]), names: new Set(bots.map(bot => bot.plan.name)) })
  observer.wrapNew(text => text, () => {})
  const scene = /** @type {import("../society/observe.mjs").Scene} */ (observer.scenes(now).get("prontera"))
  assert.deepEqual(Object.fromEntries(scene.speakers.map(one => [one.name, one.kind])), {
    Local: "routine", Sitting: "routine", Stroller: "walking", Tourist: "visitor", Leaving: "travelling", Resting: "resting", Stranded: "idleHunter", Passing: "travelling",
    Homeward: "travelling", Shopper: "errand", Vendor: "vendor", Member: "party", Hired: "companion", Talking: "busy", Fallen: "busy",
  })
  // Naming changes nothing about who may be cast: only the bots at home in their routine are settled, as before.
  assert.deepEqual(scene.speakers.filter(one => one.settled && one.free).map(one => one.name), ["Local", "Sitting"])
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
  // A bot with no kind (a stand-in that names none) is counted as unknown, not dropped.
  census.sample("izlude", [{ username: "e", at: { x: 1, y: 1 } }], [], 9, 0)
  assert.deepEqual(census.tally().maps.izlude.onMap, { unknown: 1 })
})
