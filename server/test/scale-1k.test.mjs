// Scale & performance verification for 1,000 live bots:
//   - 1,000 unique names disjoint from battleground rosters
//   - Balanced world-wide distribution & fast SQL batching
//   - Shared map walkability cache (zero duplicate Uint8Array buffers across bots on the same map)
//   - Human-presence adaptive tick scaling (1.0x around players & active events, calm on empty maps)
import assert from "node:assert/strict"
import test from "node:test"
import {
  batchAccountStatements, batchCharacterStatements, batchLoadoutStatements,
  botNames, huntZones, planRoster, townZones,
} from "../bots/builds.mjs"
import { battlegroundNames } from "../bots/world.mjs"
import {
  MAX_BOT_COUNT, adaptiveTickScale, createBotIndex, createSharedGridCache, loginWaveTuning, pruneTimedMap,
} from "../bots/scale.mjs"

test("indexed candidates and active errands match roster scans after sign-ins, warps and party changes", () => {
  const towns = new Set(["prontera", "payon"])
  const maps = [...towns, "field", "cave"]
  const index = createBotIndex(towns)
  const bots = Array.from({ length: 1000 }, (_, i) => ({ id: i, map: maps[i % 4], errand: i % 25 ? undefined : { kind: "party" } }))
  const check = () => {
    assert.deepEqual(index.towns, bots.filter(bot => towns.has(bot.map)))
    for (const map of maps) {
      const local = bots.filter(bot => bot.map === map)
      assert.deepEqual(index.onMap(map), local)
      for (const kind of ["party", "adventure", "mvp"]) {
        assert.equal(index.count(kind), bots.filter(bot => bot.errand?.kind === kind).length)
        assert.equal(index.activeOnMap(kind, map), local.some(bot => bot.errand?.kind === kind))
      }
    }
  }
  index.move({ map: "field" }, "")
  for (const bot of bots) index.add(bot)
  check()
  for (let i = bots.length - 1; i >= 0; i--) {
    const bot = bots[i]
    const old = bot.map
    bot.map = maps[i % 3]
    index.move(bot, old)
    const previous = bot.errand?.kind
    bot.errand = i === 0 ? { kind: "mvp" } : i % 13 ? undefined : { kind: "adventure" }
    index.changeErrand(bot, previous)
  }
  check()
})

test("1,000-bot roster builds cleanly with unique names disjoint from battlegrounds and spans all 80+ maps", () => {
  // Bifrost's own limit is 2,000 world bots (upstream: 1,000).
  assert.equal(MAX_BOT_COUNT, 2000)
  assert.ok(botNames.length >= 2000, `botNames has ${botNames.length} unique names`)

  const started = performance.now()
  const roster = planRoster(1000)
  const elapsedMs = performance.now() - started

  assert.equal(roster.length, 1000)
  assert.ok(elapsedMs < 500, `planRoster(1000) completed in ${elapsedMs.toFixed(1)}ms`)

  const worldNames = new Set(roster.map(b => b.name.toLowerCase()))
  assert.equal(worldNames.size, 1000, "all 1,000 world bots have unique character names")
  const usernames = new Set(roster.map(b => b.username.toLowerCase()))
  assert.equal(usernames.size, 1000, "all 1,000 world bots have unique account usernames")

  const bgNames = battlegroundNames(120)
  assert.equal(bgNames.length, 120)
  for (const name of bgNames) {
    assert.equal(worldNames.has(name.toLowerCase()), false, `BG bot ${name} does not collide with 1,000 world bots`)
  }

  const byMap = new Map()
  for (const bot of roster) byMap.set(bot.home.map, (byMap.get(bot.home.map) ?? 0) + 1)
  const allMaps = new Set([...townZones.map(z => z.map), ...huntZones.map(z => z.map)])
  assert.equal(byMap.size, allMaps.size, "all 80+ towns, fields, and dungeons are populated at 1,000 bots")
  // Prontera, the capital, holds about a quarter of the town bots (Bifrost's own layout, world.mjs).
  const townBots = roster.filter(bot => bot.role !== "hunter").length
  assert.ok(byMap.get("prontera") <= townBots / 3, `Prontera stays balanced at 1,000 bots (${byMap.get("prontera")} of ${townBots} town bots)`)

  // Verify batch SQL builds cleanly for 1,000 bots.
  const accSql = batchAccountStatements(roster)
  assert.ok(accSql.length > 10000)
  const charSql = batchCharacterStatements(
    roster.slice(0, 20).map((bot, i) => ({ bot, accountId: 3000000 + i, spawn: { map: bot.home.map, x: bot.home.x, y: bot.home.y } })),
    [],
  )
  assert.match(charSql, /INSERT INTO `char`/)
  const loadoutSql = batchLoadoutStatements(roster.slice(0, 20).map((bot, i) => ({ bot, charId: 400000 + i })))
  assert.match(loadoutSql, /INSERT INTO skill/)
})

test("shared map grid cache reuses one Uint8Array pair across concurrent bots on the same map", async () => {
  let loads = 0
  const cache = createSharedGridCache(
    async map => {
      loads++
      return { width: 20, height: 20, cells: new Uint8Array(400).fill(1), map }
    },
    () => [[5, 5, 1, 1]],
  )
  const [a, b, c] = await Promise.all([cache.get("prontera"), cache.get("prontera"), cache.get("prontera")])
  assert.equal(loads, 1, "concurrent bots on prontera trigger only one map load")
  assert.strictEqual(a.raw, b.raw)
  assert.strictEqual(a.walk, c.walk)
  assert.equal(a.walk.cells[5 * 20 + 5], 0, "portal area is masked unwalkable on shared walk grid")
  assert.equal(a.raw.cells[5 * 20 + 5], 1, "raw grid stays untouched walkable")
})

test("adaptive tick scheduler keeps human maps & active events at 1.0x and throttles empty maps at 1,000 bots", () => {
  assert.equal(adaptiveTickScale({ hasHuman: true, isTown: true, totalBots: 1000 }), 1)
  assert.equal(adaptiveTickScale({ inHumanParty: true, totalBots: 1000 }), 1)
  assert.equal(adaptiveTickScale({ inActiveEvent: true, totalBots: 1000 }), 1)
  assert.ok(adaptiveTickScale({ hasHuman: false, isTown: true, totalBots: 1000 }) >= 3.0)
  assert.ok(adaptiveTickScale({ hasHuman: false, isTown: false, totalBots: 1000 }) >= 2.0)

  const wave1k = loginWaveTuning(1000)
  assert.ok(wave1k.concurrency >= 10 && wave1k.staggerMs <= 100)

  const m = new Map([[1, 500], [2, 1500], [3, 2500]])
  pruneTimedMap(m, 1000, v => v, 2)
  assert.equal(m.has(1), false)
  assert.equal(m.size, 2)
})

test("upgrading a 500-bot or duplicate-containing saved roster to 1,000 bots heals duplicates and yields 1,000 unique usernames", () => {
  const saved500 = planRoster(500)
  // Simulate a saved file that already contains duplicate usernames (e.g. from an earlier name-order shift).
  const corrupted = [...saved500, ...saved500.slice(470, 495).map(b => ({ ...b }))]
  const upgraded = planRoster(1000, corrupted)
  assert.equal(upgraded.length, 1000)
  assert.equal(new Set(upgraded.map(b => b.username.toLowerCase())).size, 1000, "zero duplicate usernames after upgrade")
  assert.equal(new Set(upgraded.map(b => b.name.toLowerCase())).size, 1000, "zero duplicate character names after upgrade")
})

test("a 1,500-bot world keeps the first thousand as they were, about 900 in town, and names apart from battlegrounds", () => {
  const thousand = planRoster(1000)
  const roster = planRoster(1500, thousand)
  assert.equal(roster.length, 1500)
  assert.ok(roster.slice(0, 1000).every((bot, index) => bot.name === thousand[index].name && bot.role === thousand[index].role))
  assert.equal(new Set(roster.map(bot => bot.name.toLowerCase())).size, 1500)
  assert.equal(new Set(roster.map(bot => bot.username.toLowerCase())).size, 1500)
  const town = roster.filter(bot => bot.role !== "hunter").length
  assert.ok(town >= 850 && town <= 950, `town bots: ${town}`)
  const world = new Set(roster.map(bot => bot.name.toLowerCase()))
  for (const name of battlegroundNames(120)) assert.equal(world.has(name.toLowerCase()), false, `${name} is a battleground name`)
  // Bards are men and Dancers women among the new names too.
  for (const bot of roster) {
    if (bot.job === "Bard") assert.equal(bot.sex, "M")
    if (bot.job === "Dancer") assert.equal(bot.sex, "F")
  }
})
