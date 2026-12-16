// @ts-check
// The world's roster with the fork loaded: its town layout, roles, names and 2,000-bot limit through the owner's
// planRoster (bots/builds.mjs). These checks were in his tests (bots.test.mjs, cities.test.mjs, scale-1k.test.mjs)
// until the fork became removable; his tests now hold his own checks again and skip, with a marked line, the few
// that its layout changes, and the removal test (removal.test.mjs) runs them without the fork.
import assert from "node:assert/strict"
import test from "node:test"
import {
  batchAccountStatements, batchCharacterStatements, batchLoadoutStatements, botNames, huntZones, planRoster, townZones,
} from "../../../server/bots/builds.mjs"
import { battlegroundNames } from "../../../server/bots/world.mjs"
import { MAX_BOT_COUNT } from "../../../server/bots/scale.mjs"
import { maxBots } from "../server/roster.mjs"

test("a host may run 2,000 bots, with names for all of them", () => {
  assert.equal(MAX_BOT_COUNT, maxBots)
  assert.equal(maxBots, 2000)
  assert.ok(botNames.length >= 2000, `botNames has ${botNames.length} unique names`)
})

test("rosters of 500, 1,000 and 2,000 keep his checks: unique names and accounts apart from the battlegrounds', every map populated, SQL that builds", () => {
  const allMaps = new Set([...townZones.map(zone => zone.map), ...huntZones.map(zone => zone.map)])
  const bgNames = battlegroundNames(120)
  for (const count of [500, 1000, 2000]) {
    const roster = planRoster(count)
    assert.equal(roster.length, count)
    const names = new Set(roster.map(bot => bot.name.toLowerCase()))
    assert.equal(names.size, count, `${count}: unique names`)
    assert.equal(new Set(roster.map(bot => bot.username.toLowerCase())).size, count, `${count}: unique accounts`)
    for (const bot of roster) {
      assert.match(bot.username, /^[a-z0-9]{4,23}$/)
      assert.ok(bot.home.map.length <= 11, `${bot.home.map} fits in char.last_map VARCHAR(11)`)
    }
    for (const name of bgNames) assert.equal(names.has(name.toLowerCase()), false, `${name} is a battleground name`)
    assert.equal(new Set(roster.map(bot => bot.home.map)).size, allMaps.size, `${count}: every town, field and dungeon is populated`)
    // Prontera, the capital, holds about a quarter of the town bots.
    const town = roster.filter(bot => bot.role !== "hunter").length
    const prontera = roster.filter(bot => bot.home.map === "prontera").length
    assert.ok(prontera >= town * 0.2 && prontera <= town / 3, `${count}: Prontera holds ${prontera} of ${town} town bots`)
  }
  const roster = planRoster(1000)
  assert.ok(batchAccountStatements(roster).length > 10000)
  const charSql = batchCharacterStatements(
    roster.slice(0, 20).map((bot, i) => ({ bot, accountId: 3000000 + i, spawn: { map: bot.home.map, x: bot.home.x, y: bot.home.y } })),
    [{ bot: { ...roster[1], level: 99 }, charId: 150002 }],
  )
  assert.match(charSql, /INSERT INTO `char`/)
  assert.match(charSql, /UPDATE `char` SET/)
  assert.match(batchLoadoutStatements(roster.slice(0, 20).map((bot, i) => ({ bot, charId: 400000 + i }))), /INSERT INTO skill/)
})

test("seven in ten world bots live in a town, Prontera's Priests at the Sanctuary and its knights by the castle", () => {
  const roster = planRoster(1000)
  const town = roster.filter(bot => bot.role !== "hunter")
  assert.ok(town.length >= 650 && town.length <= 750, `town bots: ${town.length}`)
  const sitters = town.filter(bot => bot.role === "sitter").length
  assert.ok(sitters >= 200, `sitters: ${sitters}`)
  const prontera = town.filter(bot => bot.home.map === "prontera")
  const at = (x, y) => prontera.filter(bot => bot.home.x === x && bot.home.y === y)
  // The four hubs round the fountain together are the biggest crowd, about 24 at 1,000 bots and 32 at 1,500.
  const ring = [[156, 219], [156, 189], [139, 204], [173, 204]]
  const fountain = ring.reduce((sum, [x, y]) => sum + at(x, y).length, 0)
  for (const hub of townZones.filter(zone => zone.hub && !ring.some(([x, y]) => zone.x === x && zone.y === y))) assert.ok(at(hub.x, hub.y).length <= fountain)
  assert.ok(fountain >= 18 && fountain <= 40, `fountain crowd: ${fountain}`)
  // The Sanctuary's three spots before the church are each mostly Priests.
  for (const [x, y] of [[226, 311], [205, 309], [217, 295]]) {
    const sanctuary = at(x, y)
    assert.ok(sanctuary.length > 0, `${x},${y} has bots`)
    assert.ok(sanctuary.filter(bot => ["Priest", "High Priest"].includes(bot.job)).length > sanctuary.length / 2, `${x},${y} is mostly Priests`)
  }
  const castle = at(156, 280)
  assert.ok(castle.filter(bot => ["Knight", "Lord Knight", "Crusader", "Paladin"].includes(bot.job)).length > castle.length / 2, "the castle avenue is mostly knights")
  // A roster saved under the old layout takes the new split, keeping each bot's job and level.
  const old = planRoster(200).map(bot => ({ ...bot, layout: 3, role: "hunter" }))
  const again = planRoster(200, old)
  assert.ok(again.filter(bot => bot.role !== "hunter").length > 120)
  assert.ok(again.every((bot, index) => bot.job === old[index].job && bot.level === old[index].level))
})

test("Prontera bots in 500-bot and 1,000-bot rosters spread across every Prontera hub, most round the fountain", () => {
  const hubs = townZones.filter(zone => zone.hub)
  const ring = ["156,219", "156,189", "139,204", "173,204"]
  for (const count of [500, 1000]) {
    const prt = planRoster(count).filter(bot => bot.home.map === "prontera")
    const districts = new Map()
    for (const bot of prt) {
      const key = `${bot.home.x},${bot.home.y}`
      districts.set(key, (districts.get(key) ?? 0) + 1)
    }
    assert.equal(districts.size, hubs.length, `at ${count} bots, Prontera homes span all ${hubs.length} hubs`)
    const fountain = ring.reduce((sum, key) => sum + (districts.get(key) ?? 0), 0)
    for (const [key, n] of districts) if (!ring.includes(key)) assert.ok(n <= fountain, `the fountain's ring outnumbers ${key}`)
    // Each side of the fountain gets its share, so the crowd stands all round it.
    for (const key of ring) assert.ok((districts.get(key) ?? 0) >= fountain / 6, `${key} has its share of the fountain crowd`)
    assert.ok(fountain <= Math.ceil(prt.length / 3), `the fountain holds no more than a third of the capital (${fountain}/${prt.length})`)
  }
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

test("more bots than names: the names come round again with a number, after any a Bard or Dancer took", () => {
  const last = planRoster(botNames.length + 1).at(-1).name
  assert.match(last, /^[A-Za-z]+2$/)
  assert.ok(botNames.includes(last.slice(0, -1)))
})

test("a full saved roster of 22 jobs takes in his four new ones: the bots he adds never reuse a saved or benched bot's account, and a Clown or Gypsy gets a name of its sex", async () => {
  const { jobOf } = await import("../../../server/bots/builds.mjs")
  const { nameSex } = await import("../server/names.mjs")
  const newJobs = ["Whitesmith", "Stalker", "Clown", "Gypsy"]
  // A roster planned before his four jobs existed, as every other host of the fork has one, made ready and full.
  for (const size of [132, 1000]) {
    const saved = planRoster(size).filter(bot => !newJobs.includes(bot.job)).map(bot => ({ ...bot, ready: true }))
    const roster = planRoster(saved.length, saved, {})
    const savedUsers = new Set(saved.map(bot => bot.username.toLowerCase()))
    const savedNames = new Set(saved.map(bot => bot.name.toLowerCase()))
    const added = roster.filter(bot => !savedUsers.has(bot.username.toLowerCase()))
    assert.equal(roster.length, saved.length)
    assert.deepEqual(added.map(bot => bot.job).sort(), [...newJobs].sort(), "his planner adds one of each new job")
    assert.equal(saved.filter(bot => !roster.some(plan => plan.username === bot.username)).length, 4, "and benches four")
    for (const bot of added) {
      assert.ok(!savedNames.has(bot.name.toLowerCase()), `${bot.name} is not a saved bot's name`)
      const sex = jobOf(bot.job)?.sex
      if (sex) assert.ok([sex, undefined].includes(nameSex(bot.name)), `${bot.job} ${bot.name} has a name of its sex`)
    }
  }
})

test("an apprentice keeps its hunter's role when the home layout changes, while the bots beside it are dealt the layout's roles", async () => {
  const { fitSavedBots } = await import("../server/roster.mjs")
  const jobOf = () => ({})
  const kept = /** @type {any[]} */ (Array.from({ length: 10 }, (_, index) => ({ name: `Bot${index}`, username: `botbot${index}`, job: "Knight", sex: "M", role: "hunter", layout: 3 })))
  kept[4] = { ...kept[4], career: "sturdy", level: 1 }
  fitSavedBots(kept, { homeLayout: 317, jobOf })
  assert.equal(kept[4].role, "hunter", "his apprentice stays a hunter")
  assert.ok(kept.some(bot => bot.role !== "hunter"), "the others take the fork's town roles")
})
