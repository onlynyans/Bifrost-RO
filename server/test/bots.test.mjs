import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import {
  ChatPacer, accountStatements, batchAccountStatements, batchCharacterStatements, batchLoadoutStatements, botNames,
  buffs, buildInventory, buildVersion, canReach, cards, consumables, decideAction, decideHomunculus, decideSurvival,
  efst, facingDirection, findDenseCluster, findNamedNpc, findReachablePortal, homunculusSpecFor, homunculusStatements,
  huntZones, isInstanceMap, isTowerMap, jobOf, jobs, kiteCell, lines, nearest, normalizeMapName, parseCommand,
  planRoster, seeded, setupStatements, skills, socialReply, stepToward, towerGateFor, townZones, wanderTarget,
} from "../bots.mjs"
import { buildSkills, startingZeny, statCost, statusPoints, zenyRefillStatement } from "../bots/builds.mjs"
import { damageRates } from "../bots/elements.mjs"
import { createAidPlan, rallyPoint } from "../bots/recovery.mjs"
import { companionRecovery, companionRests, partyAllies, regroupAfterDefeat } from "../bots/combat.mjs"
import { facingAfter } from "../bots/navigation.mjs"
import { identityStatements, planBattlegroundRoster } from "../bots/builds.mjs"
import { fittingName, nameSex, sexedNames } from "../bots/world.mjs"
import { undeadMobs } from "../bots/combat.mjs"

test("a roster is the same every time, with valid account names and a role for each bot", () => {
  const first = planRoster(12)
  const second = planRoster(12)
  assert.deepEqual(first.map(({ password, ...bot }) => bot), second.map(({ password, ...bot }) => bot))
  assert.deepEqual(first.map(bot => bot.name), botNames.slice(0, 12))
  for (const bot of first) {
    assert.match(bot.username, /^[a-z0-9]{4,23}$/)
    assert.match(bot.password, /^[a-f0-9]{20}$/)
    assert.ok(jobOf(bot.job), `${bot.job} is a known job`)
    assert.ok(["wanderer", "buffer", "sitter", "hunter"].includes(bot.role))
    assert.ok(lines[bot.role].length > 0, `${bot.role} has things to say`)
    assert.equal(bot.version, buildVersion)
    assert.ok(bot.clothesColor >= 0 && bot.clothesColor <= 3)
  }
  assert.ok(first.some(bot => bot.role === "buffer") && first.some(bot => bot.role === "hunter"))
  for (const bot of first) if (jobOf(bot.job).buffer) assert.equal(bot.role, "buffer")
  const roster = planRoster(26)
  assert.equal(new Set(roster.map(bot => bot.job)).size, 26)
  for (const bot of roster) {
    if (["Dancer", "Gypsy"].includes(bot.job)) assert.equal(bot.sex, "F")
    if (["Bard", "Clown"].includes(bot.job)) assert.equal(bot.sex, "M")
  }
})

test("new transcendent jobs have valid level 99 stats and their skill prerequisites", () => {
  for (const [name, id, skill, level, prerequisite] of [
    ["Whitesmith", 4011, skills.meltdown, 10, 109], ["Stalker", 4018, skills.fullStrip, 5, 215],
    ["Clown", 4020, skills.arrowVulcan, 10, skills.musicalStrike], ["Gypsy", 4021, skills.arrowVulcan, 10, skills.throwArrow],
  ]) {
    const job = jobOf(name)
    assert.equal(job.id, id)
    assert.equal(job.jobLevel, 70)
    assert.ok(statCost(job.stats) <= statusPoints(99, true))
    const learned = new Map(buildSkills(job))
    assert.equal(learned.get(skill), level)
    assert.ok(learned.has(prerequisite))
    if (job.song) assert.equal(learned.get(skills.arrowShower), 5)
  }
})

test("a full host rotates missing jobs in once, preserving companions and reusing reserves", () => {
  const saved = planRoster(52).filter(bot => !["Whitesmith", "Stalker", "Clown", "Gypsy"].includes(bot.job))
  const companion = saved.at(-1)
  const companions = { [companion.username]: { owner: {} } }
  const active = planRoster(saved.length, saved, companions)
  assert.equal(active.length, saved.length)
  assert.equal(new Set(active.map(bot => bot.job)).size, jobs.length)
  assert.deepEqual(active.find(bot => bot.username === companion.username), companion)
  const benched = saved.filter(old => !active.some(bot => bot.username === old.username))
  assert.equal(benched.length, 4)
  const all = [...active, ...benched]
  assert.equal(new Set(all.map(bot => bot.username)).size, all.length)
  assert.deepEqual(planRoster(saved.length, all, companions), active)
  assert.deepEqual(planRoster(all.length, all, companions), all)
  const returning = planRoster(saved.length, [...saved, ...active.slice(-4)], companions)
  assert.deepEqual(returning, active)
})

test("saved bots keep their accounts and characters, and more are added after them", () => {
  const saved = planRoster(3).map(bot => ({ ...bot, ready: true, name: `${bot.name}2` }))
  const roster = planRoster(5, saved)
  assert.deepEqual(roster.slice(0, 3), saved)
  assert.deepEqual(roster.slice(3).map(bot => bot.name), botNames.slice(3, 5))
  assert.equal(roster[3].ready, false)
  // More bots than names: the names come round again with a number. Bards and Dancers earlier in the roster may
  // have taken the first such names (botNameFor), so the last bot's is one of them, not a fixed one.
  const last = planRoster(botNames.length + 1).at(-1).name
  assert.match(last, /^[A-Za-z]+2$/)
  assert.ok(botNames.includes(last.slice(0, -1)))
})

test("a bot's name reads as its sex: written names by list, syllable names by their ending", () => {
  assert.equal(nameSex("Octavia"), "F")
  assert.equal(nameSex("Omar"), "M")
  assert.equal(nameSex("Lyra2"), "F")
  for (const either of ["Kaelin", "Rowan", "Wren", "Quinn", "Sage", "Robin"]) assert.equal(nameSex(either), undefined, either)
  assert.equal(nameSex("Selira"), "F")
  assert.equal(nameSex("Kalric"), "M")
  assert.equal(nameSex("Torel"), undefined)
  // Every listed name is one the roster really hands out (four letters or more), so no entry is a typo or dead.
  const roster = new Set(botNames.map(name => name.toLowerCase()))
  assert.deepEqual(sexedNames.filter(name => !roster.has(name)), [])
  // No name is in both lists.
  assert.equal(new Set(sexedNames).size, sexedNames.length)
  // Most names read as one sex; the rest (Rowan, Quinn, Torel...) suit either and leave the bot's sex to chance.
  const reads = botNames.filter(name => nameSex(name)).length
  assert.ok(reads > botNames.length * 0.6, `${reads} of ${botNames.length} names read as a sex`)
})

test("every new bot's sex fits its name, and Bards and Dancers get names that fit their job", () => {
  const roster = planRoster(1000)
  assert.equal(new Set(roster.map(bot => bot.name.toLowerCase())).size, roster.length, "names stay unique")
  for (const bot of roster) {
    const reads = nameSex(bot.name)
    if (reads) assert.equal(bot.sex, reads, `${bot.name} (${bot.job})`)
    if (bot.job === "Bard") assert.equal(bot.sex, "M")
    if (bot.job === "Dancer") assert.equal(bot.sex, "F")
    assert.equal(bot.identity, undefined)
  }
  // Only Bards and Dancers move off their place in the name list; the first twelve are as they always were.
  assert.deepEqual(roster.slice(0, 12).map(bot => bot.name), botNames.slice(0, 12))
})

test("a saved bot's sex follows its name, and a Bard or Dancer whose name does not fit is renamed, once", () => {
  const fresh = planRoster(40)
  const knight = fresh.findIndex(bot => bot.job === "Knight" && nameSex(bot.name))
  const dancer = fresh.findIndex(bot => bot.job === "Dancer")
  const saved = fresh.map(bot => ({ ...bot, ready: true }))
  const wrong = saved[knight].sex === "M" ? "F" : "M"
  saved[knight] = { ...saved[knight], sex: wrong }
  saved[dancer] = { ...saved[dancer], name: "Omar", username: "botomar" }

  const roster = planRoster(40, saved)
  assert.equal(roster[knight].sex, nameSex(roster[knight].name))
  assert.deepEqual(roster[knight].identity, { name: saved[knight].name, sex: wrong })
  assert.equal(roster[knight].name, saved[knight].name)
  // The Dancer keeps her account (and the memories kept under it) and gets a woman's or either name nobody has.
  assert.equal(roster[dancer].username, "botomar")
  assert.equal(roster[dancer].sex, "F")
  assert.notEqual(nameSex(roster[dancer].name), "M")
  assert.deepEqual(roster[dancer].identity, { name: "Omar", sex: "F" })
  assert.equal(new Set(roster.map(bot => bot.name.toLowerCase())).size, roster.length)
  // Untouched bots are kept exactly as saved.
  for (const [index, bot] of roster.entries()) if (index !== knight && index !== dancer) assert.equal(bot.identity, undefined)

  // Planning again before the host has written the change keeps the same change instead of renaming again.
  const again = planRoster(40, roster)
  assert.deepEqual(again[dancer], roster[dancer])
  // Once written (the host drops `identity`), the bots fit and nothing changes any more.
  const written = roster.map(({ identity, ...bot }) => bot)
  assert.ok(planRoster(40, written).every(bot => bot.identity === undefined))
})

test("a full saved roster renames its Bards and Dancers to names that read as their sex, not to leftovers", () => {
  // 500 bots use every written name, so renames come from syllable names with the sex's ending.
  const saved = planRoster(500).map(bot => ({ ...bot, ready: true }))
  const bards = saved.map((bot, index) => [bot, index]).filter(([bot]) => bot.job === "Bard" || bot.job === "Dancer").slice(0, 4)
  for (const [bot, index] of bards) saved[index] = { ...bot, name: bot.job === "Bard" ? `Lyra${index}` : `Omar${index}` }
  const roster = planRoster(500, saved)
  for (const [bot, index] of bards) {
    const renamed = roster[index]
    assert.equal(nameSex(renamed.name), bot.job === "Bard" ? "M" : "F", renamed.name)
    assert.doesNotMatch(renamed.name, /[aeiouy](ira|ia)$|rric$|[0-9]$/i, renamed.name)
  }
  assert.equal(new Set(roster.map(bot => bot.name.toLowerCase())).size, roster.length)

  // A free written name that reads as the sex comes first; with every listed name taken, a syllable name with the
  // sex's ending that no later bot will be given; nothing that reads as the other sex or as either.
  const all = new Set(botNames.map(name => name.toLowerCase()))
  assert.equal(fittingName("M", new Set([...all].filter(name => name !== "omar"))), "Omar")
  for (const sex of ["F", "M"]) {
    const made = fittingName(sex, all)
    assert.equal(nameSex(made), sex, made)
    assert.ok(!all.has(made.toLowerCase()), made)
    assert.doesNotMatch(made, /[aeiouy](ira|ia)$|rric$/i, made)
  }
})

test("the identity SQL changes the account's and the character's sex and name, found by account", () => {
  const sql = identityStatements({ username: "botomar", name: "O'Lyra", sex: "F" })
  assert.match(sql, /UPDATE login SET sex='F' WHERE userid='botomar';/)
  assert.match(sql, /UPDATE `char` SET name='O''Lyra', sex='F' WHERE account_id=\(SELECT account_id FROM login WHERE userid='botomar'\) AND char_num=0;/)
})

test("battleground Bards and Dancers get names that fit, and saved ones are renamed to fit", () => {
  const roster = planBattlegroundRoster(48)
  for (const bot of roster) {
    if (bot.job === "Bard") assert.notEqual(nameSex(bot.name), "F", bot.name)
    if (bot.job === "Dancer") assert.notEqual(nameSex(bot.name), "M", bot.name)
    if (nameSex(bot.name)) assert.equal(bot.sex, nameSex(bot.name), bot.name)
  }
  const dancer = roster.findIndex(bot => bot.job === "Dancer")
  const saved = roster.map(bot => ({ ...bot, ready: true }))
  saved[dancer] = { ...saved[dancer], name: "Kalric" }
  const replanned = planBattlegroundRoster(48, saved)
  const again = replanned.find(bot => bot.username === saved[dancer].username)
  assert.notEqual(nameSex(again.name), "M")
  assert.equal(again.identity?.name, "Kalric")
})

test("a bot only walks to cells that can be stood on, near where it is", () => {
  // A 10 by 10 map where only the cells with x = 7 can be stood on.
  const grid = { width: 10, height: 10, cells: Uint8Array.from({ length: 100 }, (_, index) => (index % 10 === 7 ? 1 : 0)) }
  const random = seeded(3)
  for (let round = 0; round < 50; round++) {
    const cell = wanderTarget(grid, { x: 5, y: 5 }, 3, random, 200)
    assert.ok(cell, "a cell was found")
    assert.equal(cell.x, 7)
    assert.ok(Math.abs(cell.y - 5) <= 3)
  }
  assert.equal(wanderTarget({ width: 4, height: 4, cells: new Uint8Array(16) }, { x: 1, y: 1 }, 2), undefined)
  // Cells turned down (near a portal, say) are never chosen.
  const open = { width: 10, height: 10, cells: new Uint8Array(100).fill(1) }
  for (let round = 0; round < 50; round++) {
    const cell = wanderTarget(open, { x: 5, y: 5 }, 4, random, 200, ({ x }) => x < 5)
    assert.ok(cell.x >= 5)
  }
})

test("a hunter picks the closest monster in range", () => {
  const units = [
    { id: 1, kind: 5, position: { x: 10, y: 10 } },
    { id: 2, kind: 0, position: { x: 1, y: 1 } },
    { id: 3, kind: 5, position: { x: 3, y: 4 } },
    { id: 4, kind: 5, position: { x: 2, y: 2 }, dead: true },
  ]
  const monster = unit => unit.kind === 5 && !unit.dead
  assert.equal(nearest(units, { x: 0, y: 0 }, monster, 15)?.id, 3)
  assert.equal(nearest(units, { x: 0, y: 0 }, monster, 4), undefined)
})

test("bots take turns to talk, and each waits a while before speaking again", () => {
  const pacer = new ChatPacer({ gap: 1000, own: 5000 })
  assert.equal(pacer.take("Aldric", 0), true)
  assert.equal(pacer.take("Brynn", 500), false, "too soon after Aldric")
  assert.equal(pacer.take("Brynn", 1200), true)
  assert.equal(pacer.take("Aldric", 2500), false, "Aldric spoke less than five seconds ago")
  assert.equal(pacer.take("Aldric", 5100), true)
})

test("the setup gives every bot carded BIS gear, Basic Skill Lv.9, class skills, and weight-safe supplies", () => {
  // At level 99, the top of the world bots' levels, a bot wears its whole build (builds.mjs gearForLevel).
  const [knight, priest] = planRoster(2).map(bot => ({ ...bot, level: 99 }))
  const sql = setupStatements(knight, 150300, { map: "prontera", x: 156, y: 185 })
  assert.match(sql, /class=7, base_level=99, base_exp=0, job_level=50/)
  assert.match(sql, /last_map='prontera', last_x=156, last_y=185/)
  assert.match(sql, /WHERE char_id=150300;/)
  // +10 Zweihander [2x Abysmal Knight] in both hands (34), carded armor, pots, Tokens of Siegfried, Basic Skill 9, Bowling Bash.
  assert.match(sql, /[(]150300, 1171, 1, 34, 1, 10, 4140, 4140, 0, 0[)]/)
  assert.match(sql, /[(]150300, 2376, 1, 16, 1, 9, 4105, 0, 0, 0[)]/)
  assert.match(sql, /[(]150300, 547, 35, 0, 1, 0, 0, 0, 0, 0[)]/)
  assert.match(sql, /[(]150300, 7621, 5, 0, 1, 0, 0, 0, 0, 0[)]/)
  assert.match(sql, /[(]150300, 1, 9, 0[)]/)
  assert.match(sql, /[(]150300, 62, 10, 0[)]/)

  // preserveMap mode keeps existing character location when upgrading an existing bot.
  const upgraded = setupStatements(knight, 150300, { map: "prontera", x: 156, y: 185 }, { preserveMap: true })
  assert.doesNotMatch(upgraded, /last_map=/)

  // Priest gets buffs, Resurrection, Status Recovery, Blue Gemstones, Yggdrasil Leaves, and carded Valkyrja's Shield.
  const healer = setupStatements(priest, 150301, { map: "prontera", x: 150, y: 180 })
  for (const id of Object.values(buffs)) assert.match(healer, new RegExp(`[(]150301, ${id}, 10, 0[)]`))
  assert.match(healer, /[(]150301, 54, 4, 0[)]/, "Priest gets Resurrection Lv.4")
  assert.match(healer, /[(]150301, 717, 80, 0, 1, 0, 0, 0, 0, 0[)]/, "Priest carries 80 Blue Gemstones")
  assert.match(healer, /[(]150301, 610, 6, 0, 1, 0, 0, 0, 0, 0[)]/, "Priest carries backup Yggdrasil Leaves")
  assert.match(healer, /[(]150301, 2115, 1, 32, 1, 9, 4413, 0, 0, 0[)]/, "Priest wears +9 Valkyrja's Shield [Hodremlin]")
  // rAthena reads the worn shield from the character row at sign-in: without it shield skills fail.
  assert.match(healer, /shield=4,/)
  assert.match(sql, /shield=0,/, "a Knight's Zweihander takes both hands")

  // Hunter gets neutral + elemental arrows.
  const hunter = setupStatements({ ...knight, job: "Hunter", headTop: 0, headMid: 0, headLow: 0 }, 9, { map: "prt_fild08", x: 1, y: 2 })
  assert.match(hunter, /[(]9, 1750, 2000, 32768, 1, 0, 0, 0, 0, 0[)]/, "a Hunter gets equipped arrows")
  assert.match(hunter, /[(]9, 1751, 300, 0, 1, 0, 0, 0, 0, 0[)]/, "a Hunter carries Silver Arrows for MVPs")
})

test("all jobs equip non-overlapping carded BIS gear and Variant Shoes stay +0", () => {
  for (const job of jobs) {
    const rows = buildInventory({ job: job.name, headTop: 0, headMid: 0, headLow: 0 }, job)
    let usedMask = 0
    let cardCount = 0
    for (const [id, , equip, refine, c0, c1, c2, c3] of rows) {
      if (equip) {
        assert.equal(usedMask & equip, 0, `${job.name} has overlapping equip slot ${equip} on item ${id}`)
        usedMask |= equip
      }
      if (id === 2423) assert.equal(refine, 0, `${job.name} Variant Shoes must stay +0 for full +20% HP/SP`)
      cardCount += [c0, c1, c2, c3].filter(Boolean).length
    }
    assert.ok(cardCount >= 7, `${job.name} has at least 7 slotted BIS cards (got ${cardCount})`)
  }
  const batchSql = batchLoadoutStatements([{ bot: { job: "Champion", headTop: 0, headMid: 0, headLow: 0 }, charId: 150279 }])
  assert.match(batchSql, /card0, card1, card2, card3/)
  assert.match(batchSql, new RegExp(`[(]150279, 1544, 1, 2, 1, 10, ${cards.abysmalKnight}, ${cards.abysmalKnight}, ${cards.abysmalKnight}, 0[)]`))
})

test("an account is added once and repaired when it is already there", () => {
  // A made-up value, built at run time so secret scanners do not take the fixture for a credential.
  const pass = ["fixture", "only"].join("-")
  const sql = accountStatements({ username: "botaldric", password: pass, sex: "F" })
  assert.ok(sql.includes(`UPDATE login SET user_pass='${pass}', sex='F' WHERE userid='botaldric';`))
  assert.match(sql, /WHERE NOT EXISTS [(]SELECT 1 FROM login WHERE userid='botaldric'[)];/)
  // Quotes in a value cannot end the string early.
  assert.match(accountStatements({ username: "o'neil", password: "x", sex: "M" }), /'o''neil'/)
})

test("navigation normalizes instance maps, faces all 8 directions, and finds same-room ET portals", () => {
  assert.equal(normalizeMapName("0011@tower.gat"), "1@tower")
  assert.equal(normalizeMapName("5@tower.gat"), "5@tower")
  assert.equal(isTowerMap("0023@tower.gat"), true)
  assert.equal(isTowerMap("prontera"), false)
  assert.equal(isInstanceMap("0011@tower"), true)

  // Protocol directions: N=0, NW=1, W=2, SW=3, S=4, SE=5, E=6, NE=7.
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 5, y: 8 }), 0)
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 2, y: 8 }), 1)
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 2, y: 5 }), 2)
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 2, y: 2 }), 3)
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 5, y: 2 }), 4)
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 8, y: 2 }), 5)
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 8, y: 5 }), 6)
  assert.equal(facingDirection({ x: 5, y: 5 }, { x: 8, y: 8 }), 7)

  // Two separated ET rooms on a 20x10 grid divided by a vertical wall at x=10.
  const cells = new Uint8Array(200).fill(1)
  for (let y = 0; y < 10; y++) cells[y * 20 + 10] = 0
  const grid = { width: 20, height: 10, cells }
  assert.equal(canReach(grid, { x: 2, y: 5 }, { x: 8, y: 5 }), true)
  assert.equal(canReach(grid, { x: 2, y: 5 }, { x: 12, y: 5 }), false)

  // Closer portal behind the wall (x=11) is ignored; the reachable portal in our room (x=8) is chosen.
  const units = [
    { id: 100, kind: 6, job: 45, position: { x: 11, y: 5 } },
    { id: 101, kind: 6, job: 45, position: { x: 8, y: 5 } },
  ]
  assert.equal(findReachablePortal(grid, { x: 7, y: 5 }, units)?.id, 101)
  assert.deepEqual(stepToward(grid, { x: 2, y: 5 }, { x: 8, y: 5 }), { x: 8, y: 5 })
})

test("AoE cluster selection weights dense groups and MVPs, and kiting backs away safely", () => {
  const mobs = [
    { id: 1, kind: 5, job: 1002, maxHp: 50, position: { x: 15, y: 10 } },
    { id: 2, kind: 5, job: 1002, maxHp: 50, position: { x: 16, y: 11 } },
    { id: 3, kind: 5, job: 1002, maxHp: 50, position: { x: 15, y: 11 } },
    { id: 4, kind: 5, job: 1039, maxHp: 668000, position: { x: 12, y: 16 } }, // Baphomet MVP
  ]
  const cluster = findDenseCluster(mobs, { x: 10, y: 10 }, 9, 3)
  assert.ok(cluster)
  // MVP weight (3.5) beats 3 Porings (3.0).
  assert.equal(cluster.target.id, 4)

  const open = { width: 30, height: 30, cells: new Uint8Array(900).fill(1) }
  const safe = kiteCell(open, { x: 15, y: 15 }, [{ position: { x: 15, y: 17 } }], { anchor: { x: 15, y: 12 }, desired: 7 })
  assert.ok(safe && safe.y < 15, "kites south away from the threat to the north")
})

test("party and whisper command parsing handles squad-wide and bot-targeted commands", () => {
  const roster = ["Aldric", "Galen", "Hestia"]
  assert.deepEqual(parseCommand("Player : follow me", roster), { action: "follow", targetBot: undefined, raw: "follow me" })
  assert.deepEqual(parseCommand("Player : Galen buff", roster), { action: "buff", targetBot: "Galen", raw: "buff" })
  assert.deepEqual(parseCommand("Player : @Hestia stay here", roster), { action: "stay", targetBot: "Hestia", raw: "stay here" })
  assert.equal(parseCommand("Player : let's go", roster), undefined)
  assert.equal(parseCommand("Player : go", roster)?.action, "portal")
  assert.equal(parseCommand("Player : et", roster)?.action, "tower")
  assert.equal(parseCommand("Player : res please", roster)?.action, "res")
  assert.equal(parseCommand("Player : all in!", roster)?.action, "aggressive")
  assert.match(socialReply("Player : hey anyone for et?", "Galen", "High Priest"), /party invite/i)
})

function makeCtx(jobName, overrides = {}) {
  const job = jobOf(jobName)
  const learnedSkills = new Map([[skills.basic, 9], ...job.skills])
  const inventory = new Map([
    [1, { index: 1, id: consumables.whitePot, count: 35, equipped: 0 }],
    [2, { index: 2, id: consumables.bluePot, count: 10, equipped: 0 }],
    [3, { index: 3, id: consumables.greenPot, count: 8, equipped: 0 }],
    [4, { index: 4, id: consumables.yggBerry, count: 4, equipped: 0 }],
    [5, { index: 5, id: consumables.blueGem, count: 40, equipped: 0 }],
    [6, { index: 6, id: consumables.token, count: 5, equipped: 0 }],
    [7, { index: 7, id: consumables.silverArrow, count: 300, equipped: 0 }],
  ])
  const open = { width: 40, height: 40, cells: new Uint8Array(1600).fill(1) }
  return {
    now: 100000,
    map: "1@tower",
    grid: open,
    job,
    anchor: { x: 20, y: 20 },
    stance: "balanced",
    self: {
      accountId: 100, name: "Bot", jobId: job.id, position: { x: 20, y: 20 },
      hp: 10000, maxHp: 10000, sp: 2000, maxSp: 2000, spirits: 5, dead: false, opt1: 0, opt2: 0,
    },
    party: {
      name: "ET Squad",
      members: new Map([
        [100, { accountId: 100, name: "Bot", job: job.id, online: true, leader: false, hp: 10000, maxHp: 10000, x: 20, y: 20 }],
        [200, { accountId: 200, name: "Hero", job: 4008, online: true, leader: true, hp: 15000, maxHp: 15000, x: 21, y: 20 }],
      ]),
    },
    units: new Map(),
    inventory,
    learnedSkills,
    statuses: new Map(),
    cooldowns: new Map(),
    aggroTargets: new Map(),
    ...overrides,
  }
}

test("High Priest prioritizes Resurrection > Urgent Heal > Status Recovery > Buffs > Lex Aeterna", () => {
  // 1. Dead party leader -> Resurrection Lv.4.
  const ctx1 = makeCtx("High Priest")
  ctx1.party.members.get(200).hp = 0
  ctx1.units.set(200, { id: 200, kind: 0, job: 4008, name: "Hero", position: { x: 23, y: 20 }, hp: 0, maxHp: 15000, dead: true })
  const res = decideAction(ctx1)
  assert.equal(res.type, "useSkill")
  assert.equal(res.skill, skills.resurrection)
  assert.equal(res.targetId, 200)

  // 2. Low-HP leader -> Urgent Heal.
  const ctx2 = makeCtx("High Priest")
  ctx2.party.members.get(200).hp = 4000
  const heal = decideAction(ctx2)
  assert.equal(heal.type, "useSkill")
  assert.equal(heal.skill, skills.heal)
  assert.equal(heal.targetId, 200)

  // 3. Frozen leader -> Status Recovery.
  const ctx3 = makeCtx("High Priest")
  ctx3.units.set(200, { id: 200, kind: 0, job: 4008, name: "Hero", position: { x: 22, y: 20 }, hp: 15000, maxHp: 15000, opt1: 2 })
  const rec = decideAction(ctx3)
  assert.equal(rec.type, "useSkill")
  assert.equal(rec.skill, skills.statusRecovery)

  // 4. All buffs active + MVP present -> Lex Aeterna on MVP.
  const ctx4 = makeCtx("High Priest", { lastMagniAt: 95000, lastSafetyWallAt: 95000 })
  for (const id of [100, 200]) {
    ctx4.statuses.set(id, new Map([[efst.blessing, Infinity], [efst.incAgi, Infinity], [efst.assumptio, Infinity], [efst.magnificat, Infinity]]))
  }
  ctx4.units.set(900, { id: 900, kind: 5, job: 1039, maxHp: 668000, position: { x: 25, y: 20 }, dead: false })
  const lex = decideAction(ctx4)
  assert.equal(lex.type, "useSkill")
  assert.equal(lex.skill, skills.lexAeterna)
  assert.equal(lex.targetId, 900)
})

test("a party Priest with nobody to help Heals an Undead monster, and leaves the living alone", () => {
  const busy = (extra = {}) => {
    const ctx = makeCtx("High Priest", { lastMagniAt: 95000, lastSafetyWallAt: 95000, lastGloriaAt: 95000, lastLexAt: 99000, ...extra })
    for (const id of [100, 200]) {
      ctx.statuses.set(id, new Map([[efst.blessing, Infinity], [efst.incAgi, Infinity], [efst.assumptio, Infinity], [efst.magnificat, Infinity], [efst.gloria, Infinity], [efst.impositio, Infinity]]))
    }
    return ctx
  }
  undeadMobs.add(1015)
  try {
    const zombie = busy()
    zombie.units.set(901, { id: 901, kind: 5, job: 1015, maxHp: 534, position: { x: 25, y: 20 }, dead: false })
    const heal = decideAction(zombie)
    assert.equal(heal.skill, skills.heal)
    assert.equal(heal.targetId, 901)
    // A Poring is not Undead: no Heal thrown at it.
    const poring = busy()
    poring.units.set(902, { id: 902, kind: 5, job: 1002, maxHp: 50, position: { x: 25, y: 20 }, dead: false })
    assert.notEqual(decideAction(poring)?.targetId, 902)
    // Low on SP, the Priest keeps it for the party.
    const tired = busy()
    tired.self.sp = 500
    tired.units.set(901, { id: 901, kind: 5, job: 1015, maxHp: 534, position: { x: 25, y: 20 }, dead: false })
    assert.notEqual(decideAction(tired)?.targetId, 901)
  } finally {
    undeadMobs.delete(1015)
  }
})

test("survival uses Yggdrasil Berry when critical, Green Pot on silence, and stays dead for ET Resurrection", () => {
  const crit = makeCtx("Lord Knight")
  crit.self.hp = 2000
  assert.equal(decideAction(crit).itemId, consumables.yggBerry)

  const silenced = makeCtx("High Wizard")
  silenced.self.opt2 = 0x04
  assert.equal(decideAction(silenced).itemId, consumables.greenPot)

  // Dead inside Endless Tower with a living High Priest -> wait for Resurrection!
  const deadWithPriest = makeCtx("Sniper", { deadSince: 50000 })
  deadWithPriest.self.dead = true
  deadWithPriest.party.members.set(300, { accountId: 300, name: "Galen", job: 4009, online: true, hp: 9000, maxHp: 9000, x: 20, y: 20 })
  assert.equal(decideAction(deadWithPriest).type, "waitDead")

  // Dead inside Endless Tower with NO living Priest after >16s -> Token of Siegfried autoRevive!
  const deadSolo = makeCtx("Sniper", { deadSince: 70000 })
  deadSolo.self.dead = true
  assert.equal(decideAction(deadSolo).type, "autoRevive")

  // Dead outside instance -> normal respawn after 4s.
  const deadField = makeCtx("Sniper", { map: "prt_fild08", deadSince: 90000, party: undefined })
  deadField.self.dead = true
  assert.equal(decideAction(deadField).type, "respawn")
})

test("Tank peels aggro, Wizard drops Storm Gust, Sniper equips Silver Arrows, Professor Spell Breaks, Champion Asuras MVPs", () => {
  // Tank (Lord Knight) peels a mob hitting the Priest with Provoke.
  const tank = makeCtx("Lord Knight")
  tank.statuses.set(100, new Map([[efst.endure, Infinity], [efst.twoHandQuicken, Infinity], [efst.auraBlade, Infinity], [efst.lkConcentration, Infinity]]))
  tank.party.members.set(300, { accountId: 300, name: "Galen", job: 4009, online: true, hp: 9000, maxHp: 9000, x: 18, y: 20 })
  tank.units.set(501, { id: 501, kind: 5, job: 1140, maxHp: 12000, position: { x: 25, y: 20 }, dead: false })
  tank.aggroTargets.set(501, 300)
  const provoke = decideAction(tank)
  assert.equal(provoke.type, "useSkill")
  assert.equal(provoke.skill, skills.provoke)
  assert.equal(provoke.targetId, 501)

  // High Wizard drops Storm Gust on a cluster once Energy Coat & Amplify Magic Power are up.
  const wiz = makeCtx("High Wizard")
  wiz.statuses.set(100, new Map([[efst.energyCoat, Infinity], [efst.magicPower, Infinity]]))
  wiz.units.set(601, { id: 601, kind: 5, job: 1140, maxHp: 8000, position: { x: 26, y: 20 }, dead: false })
  wiz.units.set(602, { id: 602, kind: 5, job: 1140, maxHp: 8000, position: { x: 27, y: 20 }, dead: false })
  const aoe = decideAction(wiz)
  assert.equal(aoe.type, "useSkillAt")
  assert.equal(aoe.skill, skills.stormGust)

  // Gravitation Field's turn in the rotation: cast in a fight, left out while the squad is about to move on,
  // because the field holds its caster in place (Pre-Renewal SC_GRAVITATION).
  const gem = { index: 90, itemId: consumables.blueGem, count: 5 }
  const fight = { ...wiz, aoeCycle: 3, inventory: new Map([...wiz.inventory, [gem.index, gem]]), learnedSkills: new Map([...wiz.learnedSkills, [skills.gravitationField, 5]]) }
  assert.equal(decideAction(fight).skill, skills.gravitationField)
  const moving = decideAction({ ...fight, mayAnchor: false })
  assert.notEqual(moving.skill, skills.gravitationField)
  assert.equal(moving.type, "useSkillAt")
  // Inside the after-cast delay of its last spell rAthena takes no skill and says nothing, so the bot asks for none.
  const delayed = decideAction({ ...fight, actDelayUntil: fight.now + 5000 })
  assert.ok(!delayed?.skill, JSON.stringify(delayed))
  // Turned to stone (Phreeoni's Wide Petrify): no skill until it wears off. Stone still setting in leaves it free.
  assert.equal(decideAction({ ...fight, self: { ...fight.self, opt1: 1 } }), undefined)
  assert.equal(decideAction({ ...fight, self: { ...fight.self, opt1: 6 } }).skill, skills.gravitationField)

  // Sniper equips Silver Arrows when facing an MVP.
  const sniper = makeCtx("Sniper")
  sniper.statuses.set(100, new Map([[efst.concentration, Infinity], [efst.trueSight, Infinity], [efst.windWalk, Infinity]]))
  sniper.units.set(701, { id: 701, kind: 5, job: 1039, maxHp: 668000, position: { x: 27, y: 20 }, dead: false })
  const eq = decideAction(sniper)
  assert.equal(eq.type, "equip")
  assert.equal(eq.index, 7)

  // Professor fires Spell Breaker immediately when an MVP is casting!
  const prof = makeCtx("Professor")
  prof.units.set(801, { id: 801, kind: 5, job: 1039, maxHp: 668000, position: { x: 26, y: 20 }, dead: false, castingUntil: 102000 })
  const sb = decideAction(prof)
  assert.equal(sb.type, "useSkill")
  assert.equal(sb.skill, skills.spellBreaker)
  assert.equal(sb.targetId, 801)

  // Champion unleashes Asura Strike on an MVP when Fury + 5 spheres + SP are ready!
  const champ = makeCtx("Champion")
  champ.statuses.set(100, new Map([[efst.explosionSpirits, Infinity]]))
  champ.units.set(901, { id: 901, kind: 5, job: 1039, maxHp: 668000, position: { x: 21, y: 20 }, dead: false })
  const asura = decideAction(champ)
  assert.equal(asura.type, "useSkill")
  assert.equal(asura.skill, skills.asuraStrike)
  assert.equal(asura.targetId, 901)
})

test("500-bot world roster produces unique names, spans all 80 maps, and builds valid batch SQL", () => {
  const roster = planRoster(500)
  assert.equal(roster.length, 500)
  const uniqueNames = new Set(roster.map(b => b.name.toLowerCase()))
  assert.equal(uniqueNames.size, 500, "all 500 bots have unique player names")
  for (const bot of roster) {
    assert.match(bot.username, /^[a-z0-9]{4,23}$/)
    assert.ok(bot.home && bot.home.map.length <= 11, `${bot.home?.map} fits in char.last_map VARCHAR(11)`)
  }
  const byMap = new Map()
  for (const bot of roster) byMap.set(bot.home.map, (byMap.get(bot.home.map) ?? 0) + 1)
  const allMaps = new Set([...townZones.map(z => z.map), ...huntZones.map(z => z.map)])
  assert.ok(allMaps.size >= 80)
  assert.equal(byMap.size, allMaps.size, "every Pre-Renewal town, field, and dungeon in the world list is populated at 500 bots")
  // Prontera, the capital, holds about a quarter of the town bots (world.mjs hub weights).
  const townBots = roster.filter(bot => bot.role !== "hunter").length
  const share = byMap.get("prontera") / townBots
  assert.ok(share >= 0.2 && share <= 0.33, `Prontera holds about a quarter of the town bots: ${byMap.get("prontera")} of ${townBots}`)

  const accSql = batchAccountStatements(roster.slice(0, 3))
  assert.match(accSql, /INSERT INTO login/)
  const charSql = batchCharacterStatements(
    [{ bot: roster[0], accountId: 2000001, spawn: { map: "prontera", x: 156, y: 185 } }],
    [{ bot: { ...roster[1], level: 99 }, charId: 150002 }],
  )
  assert.match(charSql, /INSERT INTO `char`/)
  assert.match(charSql, /UPDATE `char` SET/)
  assert.match(charSql, /clothes_color, shield, zeny/)
  assert.match(charSql, /shield=4,/, "the Priest's Valkyrja's Shield is on its character row")
  const loadoutSql = batchLoadoutStatements([{ bot: roster[0], charId: 150001 }, { bot: roster[1], charId: 150002 }])
  assert.match(loadoutSql, /DELETE FROM inventory WHERE char_id IN \(150001, 150002\);/)
  assert.match(loadoutSql, /INSERT INTO skill/)
})

test("findNamedNpc avoids sprite collisions (MVP Cards vs Warper, Purification Stone vs Tower Stone, 100F Crystal)", () => {
  // Prontera: MVP Cards (152,188) and Warper#prt (159,192) share sprite 811.
  const pronteraNpcs = [
    { id: 1, kind: 6, job: 811, name: "MVP Cards", position: { x: 152, y: 188 } },
    { id: 2, kind: 6, job: 811, name: "Warper#prt", position: { x: 159, y: 192 } },
  ]
  const warper = findNamedNpc(pronteraNpcs, { sprites: [811, 721], namePattern: /warper/i, near: { x: 159, y: 192 }, maxDist: 4 })
  assert.equal(warper?.id, 2)

  // If only MVP Cards is visible, never mistake it for the Warper.
  assert.equal(findNamedNpc([pronteraNpcs[0]], { sprites: [811, 721], namePattern: /warper/i, near: { x: 159, y: 192 }, maxDist: 4 }), undefined)

  // Before an NPC's name arrives, allow matching only within maxDist of the landmark coordinate.
  const unnamed = [
    { id: 10, kind: 6, job: 811, name: "", position: { x: 152, y: 188 } },
    { id: 11, kind: 6, job: 811, name: "", position: { x: 159, y: 192 } },
  ]
  assert.equal(findNamedNpc(unnamed, { sprites: [811], namePattern: /warper/i, near: { x: 159, y: 192 }, maxDist: 4 })?.id, 11)

  // e_tower: Purification Stone#et1 (69,117) and Tower Protection Stone (81,105) share sprite 406.
  const towerLobbyNpcs = [
    { id: 20, kind: 6, job: 406, name: "Purification Stone#et1", position: { x: 69, y: 117 } },
    { id: 21, kind: 6, job: 406, name: "Tower Protection Stone", position: { x: 81, y: 105 } },
  ]
  assert.equal(
    findNamedNpc(towerLobbyNpcs, { sprites: [406], namePattern: /tower protection stone/i, near: { x: 81, y: 105 }, maxDist: 4 })?.id,
    21,
  )

  // 5@tower: #102Effect1 and Lucid Crystal#102 share sprite 844 at (106,109).
  const floor100Npcs = [
    { id: 30, kind: 6, job: 844, name: "#102Effect1", position: { x: 106, y: 109 } },
    { id: 31, kind: 6, job: 844, name: "Lucid Crystal#102", position: { x: 106, y: 109 } },
  ]
  assert.equal(
    findNamedNpc(floor100Npcs, { sprites: [844], namePattern: /lucid crystal/i, near: { x: 106, y: 109 }, maxDist: 4 })?.id,
    31,
  )

  // Prontera: Kafra Reward Boutique (158,185) must never hijack Kafra Employee (146,89) on sprite 117.
  const kafraNpcs = [
    { id: 40, kind: 6, job: 117, name: "Kafra Reward Boutique", position: { x: 158, y: 185 } },
    { id: 41, kind: 6, job: 117, name: "Kafra Employee", position: { x: 146, y: 89 } },
  ]
  assert.equal(
    findNamedNpc(kafraNpcs, { sprites: [112, 113, 114, 115, 116, 117], namePattern: /^Kafra(\s+Employee)?(#|$)/i, near: { x: 146, y: 89 }, maxDist: 6 })?.id,
    41,
  )
  assert.equal(
    findNamedNpc([kafraNpcs[0]], { sprites: [112, 113, 114, 115, 116, 117], namePattern: /^Kafra(\s+Employee)?(#|$)/i, near: { x: 146, y: 89 }, maxDist: 6 }),
    undefined,
  )
})

test("towerGateFor locates Endless Tower exit gates even beyond client view range", () => {
  assert.deepEqual(towerGateFor("1@tower", undefined, { x: 50, y: 355 }), { x: 12, y: 393 })
  assert.deepEqual(towerGateFor("0011@tower.gat", undefined, { x: 136, y: 354 }), { x: 96, y: 393 })
  assert.deepEqual(towerGateFor("1@tower", undefined, { x: 395, y: 12 }), { x: 355, y: 51 })
  assert.deepEqual(towerGateFor("4@tower", undefined, { x: 310, y: 12 }), { x: 271, y: 51 })
  assert.deepEqual(towerGateFor("5@tower", undefined, { x: 101, y: 72 }), { x: 106, y: 109 })
  assert.deepEqual(towerGateFor("6@tower", undefined, { x: 32, y: 12 }), { x: 32, y: 100 })
  assert.equal(towerGateFor("prontera", undefined, { x: 155, y: 185 }), undefined)
})

test("decideSurvival ignores Priests on other maps when dead and traveling", () => {
  const ctx = {
    now: 100000,
    map: "abbey01",
    job: jobOf("Alchemist"),
    self: { accountId: 100, name: "Eldyn", jobId: 18, position: { x: 110, y: 190 }, hp: 0, maxHp: 6000, sp: 400, maxSp: 800, dead: true },
    deadSince: 97000,
    traveling: true,
    inventory: new Map(),
    units: new Map(),
    party: {
      name: "ET",
      members: new Map([
        [100, { accountId: 100, name: "Eldyn", map: "abbey01", online: true, job: 18 }],
        [101, { accountId: 101, name: "Galen", map: "1@tower", online: true, job: 4009, hp: 5000, maxHp: 5000 }],
      ]),
    },
  }
  assert.deepEqual(decideSurvival(ctx), { type: "respawn" })

  // A Priest in Prontera must not try to buff a leader who already warped to e_tower.
  const priestCtx = {
    now: 100000,
    map: "prontera",
    job: jobOf("High Priest"),
    stance: "balanced",
    anchor: { x: 155, y: 185 },
    self: { accountId: 101, name: "Galen", jobId: 4009, position: { x: 155, y: 185 }, hp: 5000, maxHp: 5000, sp: 1500, maxSp: 1500, dead: false },
    inventory: new Map(),
    learnedSkills: new Map([[skills.blessing, 10], [skills.agility, 10]]),
    statuses: new Map([[101, new Map([[efst.blessing, Infinity], [efst.incAgi, Infinity], [efst.assumptio, Infinity], [efst.angelus, Infinity], [efst.magnificat, Infinity]])]]),
    cooldowns: new Map(),
    aggroTargets: new Map(),
    lastMagniAt: 99000,
    units: new Map(),
    party: {
      name: "ET",
      members: new Map([
        [101, { accountId: 101, name: "Galen", map: "prontera", online: true, job: 4009 }],
        [200, { accountId: 200, name: "Hero", map: "e_tower", online: true, leader: true, job: 4016, x: 155, y: 185, hp: 1000, maxHp: 8000 }],
      ]),
    },
  }
  assert.equal(decideAction(priestCtx), undefined)
})

test("every skill a bot job lists survives sign-in, because its prerequisites come with it", async t => {
  // rAthena's pc_calc_skilltree keeps a saved skill only when the job's tree has it and what it needs is learned.
  const { existsSync, readFileSync } = await import("node:fs")
  const treeFile = new URL("../../.bifrost/rathena/db/pre-re/skill_tree.yml", import.meta.url)
  const skillFile = new URL("../../.bifrost/rathena/db/pre-re/skill_db.yml", import.meta.url)
  if (!existsSync(treeFile) || !existsSync(skillFile)) return t.skip("no rAthena database in .bifrost")
  const { parse } = await import("yaml")
  const { buildSkills } = await import("../bots/builds.mjs")
  const idOf = new Map(parse(readFileSync(skillFile, "utf8")).Body.map(skill => [skill.Name, skill.Id]))
  const trees = new Map(parse(readFileSync(treeFile, "utf8")).Body.map(entry => [entry.Job, entry]))
  const treeOf = name => {
    const out = new Map()
    const own = trees.get(name)
    for (const [parent, on] of Object.entries(own.Inherit ?? {})) {
      if (on) for (const entry of trees.get(parent).Tree ?? []) if (!entry.Exclude) out.set(idOf.get(entry.Name), entry)
    }
    for (const entry of own.Tree ?? []) {
      if (entry.MaxLevel === 0) out.delete(idOf.get(entry.Name))
      else out.set(idOf.get(entry.Name), entry)
    }
    return out
  }
  for (const job of jobs) {
    const tree = treeOf(job.name.replaceAll(" ", "_"))
    const saved = new Map(buildSkills(job))
    const known = new Map([[skills.basic, saved.get(skills.basic)]])
    for (let changed = true; changed;) {
      changed = false
      for (const [id, entry] of tree) {
        if (known.has(id) || !saved.has(id)) continue
        const ready = (entry.Requires ?? []).every(need => (known.get(idOf.get(need.Name)) ?? 0) >= need.Level)
        if (ready && (entry.JobLevel ?? 0) <= job.jobLevel) {
          known.set(id, saved.get(id))
          changed = true
        }
      }
    }
    for (const [id, level] of job.skills) {
      assert.ok(known.has(id), `${job.name} keeps skill ${id}`)
      assert.ok(level <= tree.get(id).MaxLevel, `${job.name} skill ${id} level ${level} is within its maximum`)
    }
  }
})

test("bots travel by portals, Kafras and ships, and plan around a door that stays shut", async () => {
  const { buildTravelGraph, edgeKey, planWorldRoute } = await import("../bots/travel.mjs")
  const graph = buildTravelGraph({
    prontera: [[156, 22, "prt_fild08"]],
    prt_fild08: [[170, 375, "prontera"], [20, 200, "prt_fild05"]],
    prt_fild05: [[380, 200, "prt_fild08"], [200, 20, "prt_dun00"]],
  })
  // No Warper anywhere: Endless Tower is Kafra to Alberta, then Captain Janssen.
  const tower = planWorldRoute(graph, "prontera", "e_tower")
  assert.deepEqual(tower.steps.map(step => step.id), ["kafra:prontera:alberta", "janssen"])
  const walk = planWorldRoute(graph, "prontera", "prt_dun00")
  assert.deepEqual(walk.steps.map(step => step.to), ["prt_fild08", "prt_fild05", "prt_dun00"])
  // The dungeon door does not open for this character: no route, rather than a Warper it does not have.
  const shut = new Set([edgeKey(walk.steps[2])])
  assert.equal(planWorldRoute(graph, "prontera", "prt_dun00", { blockedEdges: shut }), undefined)
  // A Warper is used only when one stands in view.
  const seen = planWorldRoute(graph, "prt_fild05", "geffen", { visibleWarper: { id: 9, position: { x: 1, y: 1 }, mode: "all" } })
  assert.equal(seen.steps[0].kind, "warper")
})

test("one world search compares destinations without crossing locked rooms or losing special travel rules", async () => {
  const { buildTravelGraph, planWorldRoute, worldCostsFrom } = await import("../bots/travel.mjs")
  const graph = buildTravelGraph({
    field: [[1, 2, "town"], [2, 3, "prt_gld"], [4, 4, "shop_in"], [6, 7, "e_tower"]],
    town: [[3, 4, "payon"], [5, 6, "plain"]],
    prt_gld: [[1, 1, "prtg_cas01"], [2, 2, "hidden"]],
    shop_in: [[1, 1, "hidden"]],
    e_tower: [[2, 3, "1@tower"]],
  })
  const goals = ["field", "town.gat", "plain", "payon", "prt_gld", "prtg_cas01", "shop_in", "hidden", "e_tower", "3@tower", "geffen", "abyss_03", "unknown"]
  for (const options of [
    {}, { maxCost: 1 }, { blockedEdges: new Set(["portal:field:town"]) }, { towerCooldownBlocked: true },
    { hasButterflyWing: true }, { visibleWarper: { mode: "all" } }, { visibleWarper: { mode: "towns_only" } },
    { warperHubs: { mode: "all" } },
  ]) {
    const cost = worldCostsFrom(graph, "field", options)
    for (const goal of goals) assert.equal(cost(goal), planWorldRoute(graph, "field", goal, options)?.cost, goal)
  }
  let visits = 0
  const counted = { get(map) { visits++; return graph.get(map) } }
  const cost = worldCostsFrom(counted, "field")
  assert.equal(cost("plain"), 2)
  const first = visits
  assert.ok(first > 0)
  assert.equal(cost("hidden"), undefined)
  assert.equal(cost("shop_in"), 1)
  assert.equal(cost("payon"), 2)
  assert.equal(visits, first)
})

test("castle routes pass through guild realms without opening them to ordinary transit", async () => {
  const { buildTravelGraph, planWorldRoute, isTransitBlocked } = await import("../bots/travel.mjs")
  for (const [realm, castle] of [["prt_gld", "prtg_cas01"], ["pay_gld", "payg_cas05"], ["gef_gld", "gefg_cas03"], ["alde_gld", "aldeg_cas02"]]) {
    const graph = buildTravelGraph({
      field: [[10, 10, realm]],
      [realm]: [[20, 20, castle], [30, 30, "other_field"], [10, 10, "field"]],
      [castle]: [[40, 40, realm]],
    })
    assert.deepEqual(planWorldRoute(graph, "field", `${castle}.gat`).steps.map(step => step.to), [realm, castle])
    assert.deepEqual(planWorldRoute(graph, castle, "field").steps.map(step => step.to), [realm, "field"])
    assert.equal(planWorldRoute(graph, "field", "other_field"), undefined)
    assert.equal(isTransitBlocked(realm), true)
    assert.equal(isTransitBlocked(castle), true)
  }
})

test("High-Class combat AI uses weapon-valid signature skills (Paladin, LK, HW, Professor, Dancer, Blacksmith)", () => {
  const mk = (jobName, extra = {}) => {
    const job = jobOf(jobName)
    return {
      now: 100000,
      map: "1@tower",
      job,
      stance: "balanced",
      anchor: { x: 20, y: 20 },
      self: {
        accountId: 100, name: "Bot", jobId: job.id, position: { x: 20, y: 20 },
        hp: 8000, maxHp: 8000, sp: 1500, maxSp: 1500, spirits: 5, dead: false,
      },
      party: { name: "ET", members: new Map([[100, { accountId: 100, name: "Bot", map: "1@tower", online: true, job: job.id }]]) },
      units: new Map(),
      inventory: new Map([
        [1, { index: 1, id: consumables.blueGem, count: 20 }],
        [2, { index: 2, id: consumables.yellowGem, count: 15 }],
        [3, { index: 3, id: consumables.arrow, count: 800, equipped: 0x8000 }],
      ]),
      learnedSkills: new Map(job.skills),
      statuses: new Map(),
      cooldowns: new Map(),
      aggroTargets: new Map(),
      aoeCycle: 0,
      ...extra,
    }
  }

  // Paladin uses Pressure / Shield Chain on MVPs instead of plain Bash.
  const pal = mk("Paladin")
  pal.statuses.set(100, new Map([[efst.endure, Infinity], [efst.autoGuard, Infinity]]))
  pal.units.set(500, { id: 500, kind: 5, job: 1039, maxHp: 668000, position: { x: 23, y: 20 }, dead: false })
  assert.equal(decideAction(pal)?.skill, skills.pressure)
  pal.lastPressureAt = 99000
  assert.equal(decideAction(pal)?.skill, skills.shieldChain)

  // Lord Knight (2H Sword) activates Parrying and uses Bowling Bash (never Spear-only Spiral Pierce).
  const lk = mk("Lord Knight")
  lk.statuses.set(100, new Map([[efst.endure, Infinity], [efst.twoHandQuicken, Infinity], [efst.auraBlade, Infinity], [efst.lkConcentration, Infinity]]))
  lk.units.set(501, { id: 501, kind: 5, job: 1039, maxHp: 668000, position: { x: 22, y: 20 }, dead: false })
  assert.equal(decideAction(lk)?.skill, skills.parrying)
  lk.statuses.get(100).set(efst.parrying, Infinity)
  assert.equal(decideAction(lk)?.skill, skills.bowlingBash)

  // Professor casts Land Protector (with Blue + Yellow Gems) and Dispell on MVPs.
  const prof = mk("Professor")
  prof.units.set(502, { id: 502, kind: 5, job: 1039, maxHp: 668000, position: { x: 25, y: 20 }, dead: false })
  assert.equal(decideAction(prof)?.skill, skills.landProtector)
  prof.lastLpAt = 99000
  assert.equal(decideAction(prof)?.skill, skills.dispell)

  // Dancer attacks with whip-valid Slinging Arrow (never Bow-only Double Strafe).
  const dancer = mk("Dancer", { lastSongAt: 99000 })
  dancer.units.set(503, { id: 503, kind: 5, job: 1002, maxHp: 5000, position: { x: 25, y: 20 }, dead: false })
  assert.equal(decideAction(dancer)?.skill, skills.throwArrow)

  const enemy = { id: 506, kind: 5, job: 1002, maxHp: 8000, position: { x: 21, y: 20 } }
  for (const [name, song, strike] of [["Clown", skills.poemOfBragi, skills.musicalStrike], ["Gypsy", skills.serviceForYou, skills.throwArrow]]) {
    const bot = mk(name, { units: new Map([[enemy.id, enemy]]) })
    assert.equal(decideAction(bot)?.skill, song)
    assert.equal(decideAction({ ...bot, performingUntil: 120000 })?.skill, strike)
    bot.party = undefined
    assert.equal(decideAction(bot)?.skill, skills.arrowVulcan)
    bot.inventory.clear()
    assert.equal(decideAction(bot)?.type, "attack")
  }
  const smith = mk("Whitesmith", { units: new Map([[enemy.id, enemy]]) })
  smith.statuses.set(100, new Map([efst.adrenaline, efst.weaponPerfect, efst.overthrust].map(id => [id, Infinity])))
  assert.equal(decideAction(smith)?.skill, skills.meltdown)
  smith.statuses.get(100).set(efst.meltdown, Infinity)
  assert.equal(decideAction(smith)?.skill, skills.mammonite)
  // The Poring faces east, away from the Stalker west of it, so the Stalker stands behind it for Back Stab.
  const stalker = mk("Stalker", { units: new Map([[enemy.id, { ...enemy, facing: 6 }]]) })
  assert.equal(decideAction(stalker)?.skill, skills.rejectSword)
  stalker.statuses.set(100, new Map([[efst.rejectSword, Infinity]]))
  assert.equal(decideAction(stalker)?.skill, skills.backStab)

  // High Wizard uses Napalm Vulcan on single non-boss targets instead of weak Novice/Mage bolts.
  const hw = mk("High Wizard")
  hw.statuses.set(100, new Map([[efst.energyCoat, Infinity], [efst.magicPower, Infinity]]))
  hw.units.set(504, { id: 504, kind: 5, job: 1002, maxHp: 4000, position: { x: 26, y: 20 }, dead: false })
  assert.equal(decideAction(hw)?.skill, skills.napalmVulcan)
})

test("Priests walk around stair railings into line of sight, rotate past failed res targets, reserve Blue Gems, and use Yggdrasil Leaves", () => {
  // 20x20 room with a horizontal stone railing at y=10 (x=0..15 blocked, doorway open at x=16..19).
  const cells = new Uint8Array(20 * 20).fill(1)
  for (let x = 0; x <= 15; x++) cells[10 * 20 + x] = 0
  const stairGrid = { width: 20, height: 20, cells }
  const openGrid = { width: 60, height: 60, cells: new Uint8Array(60 * 60).fill(1) }
  const hpJob = jobOf("High Priest")

  const mkPriest = (extra = {}) => ({
    now: 100000,
    map: "1@tower",
    grid: stairGrid,
    job: hpJob,
    anchor: { x: 8, y: 8 },
    stance: "balanced",
    self: { accountId: 10, name: "Galen", jobId: hpJob.id, position: { x: 8, y: 8 }, hp: 8000, maxHp: 8000, sp: 1500, maxSp: 1500, dead: false },
    party: {
      name: "XD",
      members: new Map([
        [10, { accountId: 10, name: "Galen", map: "1@tower", online: true, job: hpJob.id, hp: 8000, maxHp: 8000 }],
        [20, { accountId: 20, name: "Turquita", map: "1@tower", online: true, leader: true, job: 4016, hp: 0, maxHp: 12000, dead: true, x: 8, y: 13 }],
      ]),
    },
    units: new Map([
      [20, { id: 20, kind: 0, job: 4016, name: "Turquita", position: { x: 8, y: 13 }, hp: 0, maxHp: 12000, dead: true }],
    ]),
    inventory: new Map([
      [1, { index: 1, id: consumables.blueGem, count: 40 }],
      [2, { index: 2, id: consumables.yggLeaf, count: 5 }],
    ]),
    learnedSkills: new Map(hpJob.skills),
    statuses: new Map(),
    cooldowns: new Map(),
    aggroTargets: new Map(),
    failedResTargets: new Map(),
    ...extra,
  })

  // 1. Dead leader is 5 cells away across the stair railing (within range 8, but LOS is blocked): Priest MUST walk around!
  const blocked = mkPriest()
  const move = decideAction(blocked)
  assert.equal(move?.type, "move", "Priest walks around stone stair railing instead of casting into blocked LOS")
  assert.ok(move.x > 8, "Priest routes east toward the open stair passage")

  // 2. If leader failed a server res check, Priest immediately pivots to resurrect an unblocked teammate instead of staring!
  const rotate = mkPriest({ grid: openGrid })
  rotate.party.members.set(21, { accountId: 21, name: "Eldyn", map: "1@tower", online: true, job: 18, hp: 0, maxHp: 9000, dead: true, x: 11, y: 8 })
  rotate.units.set(21, { id: 21, kind: 0, job: 18, name: "Eldyn", position: { x: 11, y: 8 }, hp: 0, maxHp: 9000, dead: true })
  rotate.failedResTargets.set(20, 106000)
  const pivot = decideAction(rotate)
  assert.equal(pivot?.type, "useSkill")
  assert.equal(pivot?.skill, skills.resurrection)
  assert.equal(pivot?.targetId, 21, "Priest rotates to Eldyn while Turquita is briefly marked failed")

  // 3. Dead teammate 28 cells away across the ET room (outside 14-cell view radius, tracked via member.dead): Priest walks over!
  const far = mkPriest({ grid: openGrid, units: new Map() })
  far.party.members.get(20).x = 36
  far.party.members.get(20).y = 8
  assert.equal(decideAction(far)?.type, "move", "Priest walks across the ET room to resurrect an out-of-view dead teammate")

  // 4. Blue Gemstone reserve: with <= 15 gems, Priest skips Safety Wall & Sanctuary so gems are saved strictly for Resurrection!
  const lowGems = mkPriest({ grid: openGrid })
  lowGems.party.members.get(20).dead = false
  lowGems.party.members.get(20).hp = 6500 // < 86%
  lowGems.units.get(20).dead = false
  lowGems.units.get(20).hp = 6500
  lowGems.party.members.set(21, { accountId: 21, name: "Tank", map: "1@tower", online: true, job: 4015, hp: 6500, maxHp: 12000, x: 9, y: 8 })
  lowGems.units.set(21, { id: 21, kind: 0, job: 4015, name: "Tank", position: { x: 9, y: 8 }, hp: 6500, maxHp: 12000, dead: false })
  lowGems.units.set(900, { id: 900, kind: 5, job: 1039, maxHp: 668000, position: { x: 10, y: 8 }, dead: false })
  lowGems.inventory.set(1, { index: 1, id: consumables.blueGem, count: 10 })
  const lowGemAct = decideAction(lowGems)
  assert.notEqual(lowGemAct?.skill, skills.safetyWall, "Priest preserves last 15 Blue Gems instead of spending them on Safety Wall")
  assert.notEqual(lowGemAct?.skill, skills.sanctuary, "Priest preserves last 15 Blue Gems instead of spending them on Sanctuary")

  // 5. Out of Blue Gemstones (0 left): Priest falls back to Yggdrasil Leaf (`useItemOn`) to resurrect!
  const noGems = mkPriest({ grid: openGrid })
  noGems.inventory.delete(1)
  const leafAct = decideAction(noGems)
  assert.deepEqual(
    { type: leafAct?.type, itemId: leafAct?.itemId, targetId: leafAct?.targetId },
    { type: "useItemOn", itemId: consumables.yggLeaf, targetId: 20 },
  )
})

test("Alchemist and Creator bots provision evolved Lv.99 Homunculi and use their full Pre-Renewal skill kits", () => {
  const alch = { name: "Eldyn", username: "boteldyn", job: "Alchemist", headTop: 0, headMid: 0, headLow: 0 }
  const creator = { name: "Vesper", username: "botvesper", job: "Creator", headTop: 0, headMid: 0, headLow: 0 }
  const spec = homunculusSpecFor(alch)
  assert.ok([6009, 6010, 6011, 6012].includes(spec.classId), "Alchemist gets an evolved Pre-Renewal Homunculus")
  const sql = setupStatements(alch, 150482, { map: "prontera", x: 150, y: 180 })
  assert.match(sql, /INSERT INTO homunculus/, "Alchemist SQL provisions homunculus row")
  assert.match(sql, /INSERT INTO skill_homunculus/, "Alchemist SQL provisions homunculus skills")
  assert.match(sql, /UPDATE `char` c JOIN homunculus h ON h\.char_id = c\.char_id SET c\.homun_id = h\.homun_id/, "links char.homun_id")
  assert.match(sql, new RegExp(`[(]150482, ${consumables.acidBottle}, 60`), "Alchemist carries 60 Acid Bottles")
  assert.match(sql, new RegExp(`[(]150482, ${consumables.fireBottle}, 60`), "Alchemist carries 60 Fire Bottles")
  assert.match(sql, new RegExp(`[(]150482, ${consumables.coatingBottle}, 20`), "Alchemist carries 20 Glistening Coats")
  assert.match(sql, new RegExp(`[(]150482, ${consumables.regWhitePot}, 25`), "Alchemist carries White Potions for Potion Pitcher")
  assert.match(sql, new RegExp(`[(]150482, ${spec.food}, 30`), "Alchemist carries Homunculus auto-feed food")
  assert.match(homunculusStatements([{ bot: creator, charId: 150999 }]), /150999/, "Creator also provisions a Homunculus")

  const grid = { width: 40, height: 40, cells: new Uint8Array(40 * 40).fill(1) }
  const mkAlch = (jobName, extra = {}) => {
    const job = jobOf(jobName)
    return {
      now: 100000,
      map: "1@tower",
      grid,
      job,
      anchor: { x: 20, y: 20 },
      stance: "balanced",
      self: { accountId: 50, name: jobName, jobId: job.id, position: { x: 20, y: 20 }, hp: 10000, maxHp: 10000, sp: 900, maxSp: 900, dead: false },
      party: {
        name: "XD",
        members: new Map([
          [50, { accountId: 50, name: jobName, map: "1@tower", online: true, job: job.id, hp: 10000, maxHp: 10000 }],
          [60, { accountId: 60, name: "Tank", map: "1@tower", online: true, leader: true, job: 4015, hp: 12000, maxHp: 12000, x: 21, y: 20 }],
        ]),
      },
      units: new Map([
        [60, { id: 60, kind: 0, job: 4015, name: "Tank", position: { x: 21, y: 20 }, hp: 12000, maxHp: 12000, dead: false }],
      ]),
      inventory: new Map([
        [1, { index: 1, id: consumables.fireBottle, count: 60 }],
        [2, { index: 2, id: consumables.acidBottle, count: 60 }],
        [3, { index: 3, id: consumables.coatingBottle, count: 20 }],
        [4, { index: 4, id: consumables.regWhitePot, count: 25 }],
        [5, { index: 5, id: consumables.whitePot, count: 50 }],
      ]),
      learnedSkills: new Map(job.skills),
      statuses: new Map(),
      cooldowns: new Map(),
      aggroTargets: new Map(),
      homun: { gid: 777, alive: true, vaporized: false, hp: 9000, maxHp: 9000, sp: 600, maxSp: 600, skills: new Map() },
      ...extra,
    }
  }

  // 1. Dead Homunculus -> Resurrect Homunculus immediately; Vaporized -> Call Homunculus immediately.
  const deadHom = mkAlch("Alchemist")
  deadHom.homun.alive = false
  assert.equal(decideAction(deadHom)?.skill, skills.resurrectHomun)
  deadHom.homun.alive = true
  deadHom.homun.vaporized = true
  assert.equal(decideAction(deadHom)?.skill, skills.callHomun)

  // 2. Injured teammate -> Creator throws Slim Potion Pitcher Lv.10; Alchemist throws Potion Pitcher Lv.4 (White Potion).
  const crHeal = mkAlch("Creator")
  crHeal.party.members.get(60).hp = 5000
  crHeal.units.get(60).hp = 5000
  const slimAct = decideAction(crHeal)
  assert.deepEqual([slimAct?.skill, slimAct?.level], [skills.slimPitcher, 10])

  const alchHeal = mkAlch("Alchemist")
  alchHeal.party.members.get(60).hp = 5000
  alchHeal.units.get(60).hp = 5000
  const pitchAct = decideAction(alchHeal)
  assert.deepEqual([pitchAct?.skill, pitchAct?.level, pitchAct?.targetId], [skills.potionPitcher, 4, 60])

  // 3. MVP fight -> Creator applies Full Protection Lv.5 to leader/self, then bombs with Acid Demonstration Lv.10!
  const crBoss = mkAlch("Creator")
  crBoss.units.set(900, { id: 900, kind: 5, job: 1039, maxHp: 668000, position: { x: 25, y: 20 }, dead: false })
  const fcp = decideAction(crBoss)
  assert.deepEqual([fcp?.skill, fcp?.targetId], [skills.fullProtection, 60])
  crBoss.statuses.set(60, new Map([[efst.cpWeapon, Infinity]]))
  crBoss.statuses.set(50, new Map([[efst.cpWeapon, Infinity]]))
  const ad = decideAction(crBoss)
  assert.deepEqual([ad?.skill, ad?.level, ad?.targetId], [skills.acidDemo, 10, 900])

  // 4. Alchemist (non-trans) coats Weapon & Armor on MVP, throws Demonstration (Bomb) & Acid Terror!
  const alchBoss = mkAlch("Alchemist")
  alchBoss.units.set(900, { id: 900, kind: 5, job: 1039, maxHp: 668000, position: { x: 25, y: 20 }, dead: false })
  alchBoss.statuses.set(60, new Map([[efst.cpWeapon, Infinity], [efst.cpArmor, Infinity]]))
  alchBoss.statuses.set(50, new Map([[efst.cpWeapon, Infinity], [efst.cpArmor, Infinity]]))
  assert.equal(decideAction(alchBoss)?.skill, skills.demonstration)
  alchBoss.lastDemoAt = 99000
  assert.equal(decideAction(alchBoss)?.skill, skills.acidTerror)
})

test("Homunculus AI casts species skills (Caprice, Moonlight, Defense, Healing Touch), attacks mobs, and follows master", () => {
  const grid = { width: 40, height: 40, cells: new Uint8Array(40 * 40).fill(1) }
  const base = (homSkills, extra = {}) => ({
    now: 200000,
    map: "1@tower",
    grid,
    stance: "balanced",
    self: { accountId: 50, position: { x: 20, y: 20 }, hp: 10000, maxHp: 10000, dead: false },
    units: new Map([[901, { id: 901, kind: 5, job: 1002, maxHp: 5000, position: { x: 24, y: 20 }, dead: false }]]),
    inventory: new Map([[1, { index: 1, id: consumables.redSlimPot, count: 20 }]]),
    cooldowns: new Map(),
    homun: {
      gid: 80001, alive: true, vaporized: false, hp: 9000, maxHp: 9000, sp: 600, maxSp: 600,
      position: { x: 21, y: 20 }, skills: new Map(homSkills),
      lastSkillAt: 0, lastAttackAt: 0, lastFollowAt: 0, lastBuffAt: 0, lastBloodlustAt: 0,
    },
    ...extra,
  })

  // Vanilmirth casts Caprice Lv.5 on enemies, then continuous homunAttack while skill is on pacing cooldown.
  const vani = base([[skills.hvanCaprice, 5], [skills.hvanChaotic, 5]])
  assert.deepEqual(decideHomunculus(vani), { type: "homunSkill", skill: skills.hvanCaprice, level: 5, targetId: 901 })
  vani.homun.lastSkillAt = 199500
  assert.deepEqual(decideHomunculus(vani), { type: "homunAttack", gid: 80001, targetId: 901 })

  // Vanilmirth never casts Chaotic Blessings during an MVP fight (could heal the MVP!), even when injured.
  const vaniMvp = base([[skills.hvanChaotic, 5]])
  vaniMvp.self.hp = 3000
  vaniMvp.units.set(902, { id: 902, kind: 5, job: 1039, maxHp: 668000, position: { x: 23, y: 20 }, dead: false })
  assert.equal(decideHomunculus(vaniMvp)?.type, "homunAttack")

  // Filir buffs Fleeting Move, then bursts with Moonlight Lv.5.
  const filir = base([[skills.hfliFleet, 5], [skills.hfliMoon, 5]])
  assert.equal(decideHomunculus(filir)?.skill, skills.hfliFleet)
  filir.homun.lastBuffAt = 190000
  assert.deepEqual(decideHomunculus(filir), { type: "homunSkill", skill: skills.hfliMoon, level: 5, targetId: 901 })

  // Amistr pops Bloodlust on MVPs and Defense in normal combat.
  const amistr = base([[skills.hamiDefence, 5], [skills.hamiBloodlust, 3]])
  assert.equal(decideHomunculus(amistr)?.skill, skills.hamiDefence)
  amistr.units.set(902, { id: 902, kind: 5, job: 1039, maxHp: 668000, position: { x: 23, y: 20 }, dead: false })
  assert.equal(decideHomunculus(amistr)?.skill, skills.hamiBloodlust)

  // Lif heals an injured master with Healing Touch when carrying Condensed Red Potions.
  const lif = base([[skills.hlifHeal, 5], [skills.hlifAvoid, 5]])
  lif.self.hp = 6000
  assert.equal(decideHomunculus(lif)?.skill, skills.hlifHeal)

  // Out of combat and drifted away -> Homunculus follows master.
  const idle = base([[skills.hvanCaprice, 5]], { units: new Map() })
  idle.homun.position = { x: 30, y: 20 }
  assert.deepEqual(decideHomunculus(idle), { type: "homunFollow", gid: 80001 })
})

test("a full visible Warper can take party followers directly to Abyss Lake 3", async () => {
  const { buildTravelGraph, planWorldRoute } = await import("../bots/travel.mjs")
  const graph = buildTravelGraph({})
  const visibleWarper = { id: 9, position: { x: 159, y: 192 }, mode: "all" }
  const plan = planWorldRoute(graph, "prontera", "abyss_03.gat", { visibleWarper })
  assert.equal(plan.steps.length, 1)
  const step = plan.steps[0]
  assert.equal(step.to, "abyss_03")
  assert.equal(step.npcId, 9)
  assert.ok(step.matchers.every((matcher, i) => matcher.test([" ~ Dungeons", "Abyss Lakes", "Abyss Lakes 3"][i])))
  assert.equal(planWorldRoute(graph, "prontera", "abyss_03"), undefined)
  assert.equal(planWorldRoute(graph, "prontera", "abyss_03", { visibleWarper: { ...visibleWarper, mode: "towns_only" } }), undefined)
  assert.equal(planWorldRoute(graph, "prontera", "abyss_03", { visibleWarper, blockedShortcuts: new Set([step.shortcutKey]) }), undefined)
})

test("warperHubs lets followers walk or Butterfly Wing to a town Warper for Amatsu Dungeon 3 and other dungeons", async () => {
  const { buildTravelGraph, planWorldRoute, warperSpots } = await import("../bots/travel.mjs")
  const graph = buildTravelGraph({ prt_fild06: [[18, 180, "prontera"]] })

  // Standing anywhere in Prontera (no Warper currently in view): walks to Prontera's Warper and warps to ama_dun03.
  const direct = planWorldRoute(graph, "prontera", "ama_dun03", { warperHubs: { mode: "all" } })
  assert.equal(direct?.steps.length, 1)
  assert.equal(direct.steps[0].kind, "warper")
  assert.equal(direct.steps[0].to, "ama_dun03")
  assert.equal(direct.steps[0].npcId, undefined)
  assert.deepEqual(direct.steps[0].spot, warperSpots.prontera)
  assert.ok(direct.steps[0].matchers.every((matcher, i) => matcher.test([" ~ Dungeons", "Amatsu Dungeon", "Amatsu Dungeon 3"][i])))
  // Ensure the main menu matcher never accidentally collides with " ~ Guild Dungeons".
  assert.equal(direct.steps[0].matchers[0].test(" ~ Guild Dungeons"), false)

  // Out on a field with a Butterfly Wing -> wings to saveMap (prontera), then uses Warper to reach ama_dun03.
  const wingPlan = planWorldRoute(graph, "pay_dun02", "ama_dun03", {
    hasButterflyWing: true, saveMap: "prontera", warperHubs: { mode: "all" },
  })
  assert.deepEqual(wingPlan?.steps.map(step => [step.kind, step.to]), [
    ["butterflyWing", "prontera"],
    ["warper", "ama_dun03"],
  ])

  // Out on an adjacent field without a Butterfly Wing -> walks into Prontera, then uses Warper.
  const walkPlan = planWorldRoute(graph, "prt_fild06", "ama_dun03", { warperHubs: { mode: "all" } })
  assert.deepEqual(walkPlan?.steps.map(step => [step.kind, step.to]), [
    ["portal", "prontera"],
    ["warper", "ama_dun03"],
  ])

  // Towns-only mode refuses dungeon shortcuts; blocking Prontera's Warper avoids using Prontera's Warper directly.
  assert.equal(planWorldRoute(graph, "prontera", "ama_dun03", { warperHubs: { mode: "towns_only" } }), undefined)
  const fallback = planWorldRoute(graph, "prontera", "ama_dun03", {
    warperHubs: { mode: "all", blockedMaps: new Set(["prontera"]) },
  })
  assert.notEqual(fallback?.steps[0]?.kind, "warper")
  assert.equal(planWorldRoute(graph, "prontera", "ama_dun03"), undefined)

  // Spot-check offset-1 dungeons, named dungeons, and Pre-RE fields against rAthena warper.txt labels.
  const cases = [
    ["iz_dun00", [" ~ Dungeons", "Byalan Dungeon", "Byalan Dungeon 1"]],
    ["pay_dun04", [" ~ Dungeons", "Payon Dungeon", "Payon Dungeon 5"]],
    ["lhz_dun03", [" ~ Dungeons", "Bio Labs", "Bio Lab 3"]],
    ["abbey03", [" ~ Dungeons", "Cursed Abbey", "Cursed Abbey 3"]],
    ["thor_v03", [" ~ Dungeons", "Thor Volcano", "Thor Volcano 3"]],
    ["tur_dun04", [" ~ Dungeons", "Turtle Dungeon", "Turtle Dungeon 3"]],
    ["um_dun01", [" ~ Dungeons", "Umbala Dungeon", "Carpenter's Shop in the Tree"]],
    ["gld_dun01", [" ~ Guild Dungeons", "Baldur", "Baldur F1"]],
    ["moc_fild22", [" ~ Fields", "Sograt Deserts", "Sograt Desert 22"]],
    ["pay_fild05", [" ~ Fields", "Payon Forests", "Payon Forest 5"]],
  ]
  for (const [target, labels] of cases) {
    const plan = planWorldRoute(graph, "prontera", target, { warperHubs: { mode: "all" } })
    assert.ok(plan, `expected Warper route to ${target}`)
    assert.equal(plan.steps[0].to, target)
    assert.equal(plan.steps[0].matchers.length, labels.length, `matcher depth for ${target}`)
    assert.ok(plan.steps[0].matchers.every((matcher, i) => matcher.test(labels[i])), `menu labels for ${target}`)
  }
})

test("High Priest walks to resurrect a dead party leader beyond 45 cells, and Bard cancels song instead of stalling", () => {
  const openGrid = { width: 140, height: 140, cells: new Uint8Array(140 * 140).fill(1) }
  const now = 200000

  // High Priest at (84, 75) with dead party leader 55 cells away at (52, 120) -> walks toward leader to res.
  const priestCtx = {
    now,
    map: "ama_dun03",
    grid: openGrid,
    job: jobOf("High Priest"),
    anchor: { x: 52, y: 120 },
    stance: "balanced",
    self: { accountId: 2, name: "Jules", jobId: 4009, position: { x: 84, y: 75 }, hp: 11606, maxHp: 11606, sp: 3400, maxSp: 3400, dead: false },
    party: {
      members: new Map([
        [1, { accountId: 1, name: "Turquita", map: "ama_dun03", x: 52, y: 120, hp: 0, maxHp: 8561, dead: true, online: true, leader: true, job: 4016 }],
        [2, { accountId: 2, name: "Jules", map: "ama_dun03", x: 84, y: 75, hp: 11606, maxHp: 11606, dead: false, online: true, leader: false, job: 4009 }],
      ]),
    },
    units: new Map(),
    inventory: new Map([[1, { index: 1, id: consumables.blueGem, count: 40 }]]),
    learnedSkills: new Map([[skills.resurrection, 4], [skills.heal, 10]]),
    statuses: new Map(),
    cooldowns: new Map(),
    aggroTargets: new Map(),
  }
  const priestMove = decideAction(priestCtx)
  assert.equal(priestMove?.type, "move")
  assert.ok(Math.hypot(priestMove.x - 52, priestMove.y - 120) < Math.hypot(84 - 52, 75 - 120))

  // Bard far behind the party (50 cells from anchor) does NOT start Poem of Bragi on corridor trash mobs.
  const bardBase = {
    now,
    map: "ama_dun03",
    grid: openGrid,
    job: jobOf("Bard"),
    anchor: { x: 52, y: 120 },
    stance: "balanced",
    self: { accountId: 3, name: "Ignis", jobId: 19, position: { x: 100, y: 80 }, hp: 3966, maxHp: 3966, sp: 830, maxSp: 830, dead: false },
    party: { members: new Map([[1, { accountId: 1, name: "Turquita", map: "ama_dun03", x: 52, y: 120, hp: 8561, maxHp: 8561, dead: false, online: true, leader: true }]]) },
    units: new Map([[900, { id: 900, kind: 5, job: 1401, position: { x: 96, y: 80 }, dead: false, maxHp: 8000 }]]),
    inventory: new Map([[1, { index: 1, id: consumables.arrow, count: 500, equipped: 32768 }]]),
    learnedSkills: new Map([[skills.poemOfBragi, 10], [skills.adaptation, 1], [skills.musicalStrike, 5]]),
    statuses: new Map(),
    cooldowns: new Map(),
    aggroTargets: new Map(),
    lastSongAt: 0,
    performingUntil: 0,
  }
  assert.notEqual(decideAction(bardBase)?.skill, skills.poemOfBragi)

  // Bard already performing while far from party cancels the song with BD_ADAPTATION (304) once 5.5s elapsed.
  const singingFar = { ...bardBase, lastSongAt: now - 7000, performingUntil: now + 170000 }
  assert.equal(decideAction(singingFar)?.skill, skills.adaptation)

  // Bard performing beside party with no arrows cancels song instead of sending a blocked basic attack.
  const singingNoArrows = {
    ...bardBase,
    anchor: { x: 100, y: 80 },
    inventory: new Map(),
    lastSongAt: now - 7000,
    performingUntil: now + 170000,
  }
  assert.equal(decideAction(singingNoArrows)?.skill, skills.adaptation)
})

test("corner walk timing matches actual path steps, recovery steps stay short, and casters walk around dungeon walls", async () => {
  const { stepToward, walkDurationMs } = await import("../bots/navigation.mjs")
  // Build a 30x30 room split by a solid wall at x=15 (y=0..18), with a doorway at y=19..29.
  const grid = { width: 30, height: 30, cells: new Uint8Array(30 * 30).fill(1) }
  for (let y = 0; y <= 18; y++) grid.cells[y * 30 + 15] = 0

  // Walking around the doorway corner from (13, 17) to (17, 17): Euclidean dist is 4, but path detours through y=19 (~8 steps).
  const cornerMs = walkDurationMs(grid, { x: 13, y: 17 }, { x: 17, y: 17 }, 150)
  assert.ok(cornerMs >= 900, `expected corner walk duration >= 900ms, got ${cornerMs}ms`)

  // Recovery step capped at 4 steps stays within 4 cells of origin even on a long straight walk.
  const shortLeg = stepToward(grid, { x: 2, y: 25 }, { x: 28, y: 25 }, 4)
  assert.ok(shortLeg && Math.max(Math.abs(shortLeg.x - 2), Math.abs(shortLeg.y - 25)) <= 4)

  // High Wizard at (17, 14) with an MVP behind the solid wall at (12, 14) (dist=5, NO LOS!):
  // must walk toward the doorway instead of casting Storm Gust / Bolt into the wall.
  const now = 200000
  const wizBase = {
    now,
    map: "ama_dun03",
    grid,
    job: jobOf("High Wizard"),
    anchor: { x: 12, y: 14 },
    stance: "balanced",
    self: { accountId: 4, name: "Devin", jobId: 4010, position: { x: 17, y: 14 }, hp: 6657, maxHp: 6657, sp: 3000, maxSp: 4304, dead: false },
    party: { members: new Map([[1, { accountId: 1, name: "Turquita", map: "ama_dun03", x: 12, y: 14, hp: 8561, maxHp: 8561, dead: false, online: true, leader: true }]]) },
    units: new Map([[901, { id: 901, kind: 5, job: 1492, position: { x: 12, y: 14 }, dead: false, maxHp: 218000 }]]),
    inventory: new Map(),
    learnedSkills: new Map([[skills.stormGust, 10], [skills.napalmVulcan, 5], [skills.jupitelThunder, 10], [skills.coldBolt, 10]]),
    statuses: new Map([[4, new Map([[efst.energyCoat, now + 60000], [efst.magicPower, now + 15000]])]]),
    cooldowns: new Map(),
    aggroTargets: new Map(),
  }
  const aroundWall = decideAction(wizBase)
  assert.equal(aroundWall?.type, "move")
  assert.ok(aroundWall.y > 14, `expected Wizard to walk north toward doorway y=19, moved to (${aroundWall.x},${aroundWall.y})`)

  // When a mob (The Paper) IS on the Wizard's side of the wall with clear LOS (distance 5), Wizard blasts it instead of targeting through the wall.
  const withPaper = {
    ...wizBase,
    units: new Map([
      [901, { id: 901, kind: 5, job: 1492, position: { x: 12, y: 14 }, dead: false, maxHp: 218000 }],
      [902, { id: 902, kind: 5, job: 1375, position: { x: 22, y: 14 }, dead: false, maxHp: 9000 }],
    ]),
  }
  const hitPaper = decideAction(withPaper)
  assert.ok(hitPaper?.type === "useSkill" || hitPaper?.type === "useSkillAt")
  if (hitPaper.type === "useSkill") assert.equal(hitPaper.targetId, 902)
  else assert.equal(hitPaper.x, 22)
})

test("a resting High Priest heals the lowest HP ally, then itself, and can revive a fallen ally", () => {
  const ctx = makeCtx("High Priest")
  const rest = { settings: {}, besideOwner: true, resting: true }
  const ally = ctx.party.members.get(200)
  ctx.self.hp = 1502
  ctx.self.maxHp = 11606
  ctx.self.sp = ctx.self.maxSp = 3432
  ally.hp = 2
  const heal = id => ({ type: "useSkill", skill: skills.heal, level: 10, targetId: id })
  assert.deepEqual(companionRecovery(ctx, rest), heal(200))
  ally.hp = ally.maxHp
  assert.deepEqual(companionRecovery(ctx, rest), heal(100))
  ally.dead = true
  assert.equal(companionRecovery(ctx, rest).skill, skills.resurrection)
  ally.dead = false
  ctx.actDelayUntil = ctx.now + 100
  assert.equal(companionRecovery(ctx, rest).type, "wait")
  ctx.actDelayUntil = 0
  ctx.self.sp = 1
  assert.equal(companionRecovery(ctx, rest).type, "rest")
  const far = { ...ally, x: 39 }
  assert.equal(companionRecovery(ctx, { ...rest, owner: far }), undefined)
  assert.equal(companionRecovery(ctx, { ...rest, owner: far, settings: { movement: "stay" } }).type, "rest")
  ctx.self.sp = ctx.self.maxSp
  ctx.learnedSkills.delete(skills.heal)
  assert.equal(companionRecovery(ctx, rest).type, "rest")
  ctx.forceHeal = true
  assert.equal(companionRecovery(ctx, rest), undefined)
  ctx.forceHeal = false
  ctx.self.hp = ctx.self.maxHp
  assert.equal(companionRecovery(ctx, rest), undefined)
})

test("a companion rests beside its owner, and goes back to its owner before resting anywhere else", () => {
  const settings = { restBelow: 30, restUntil: 90 }
  const worn = { settings, threat: 0, dead: false, hp: 3077, maxHp: 11606, sp: 3432, maxSp: 3432 }
  // Back at its save point after a death, with its owner on another map: it does not sit down in town.
  assert.equal(companionRests({ ...worn, besideOwner: false, resting: false }), false)
  // And it stands up from a rest it had begun when its owner leaves the map.
  assert.equal(companionRests({ ...worn, besideOwner: false, resting: true }), false)
  // Beside its owner it rests below restBelow, and keeps resting until restUntil.
  assert.equal(companionRests({ ...worn, besideOwner: true, resting: false }), true)
  assert.equal(companionRests({ ...worn, besideOwner: true, resting: true, hp: 9902 }), true)
  assert.equal(companionRests({ ...worn, besideOwner: true, resting: true, hp: 10500 }), false)
  // Never with monsters about, while dead, or for a bot that is nobody's companion.
  assert.equal(companionRests({ ...worn, besideOwner: true, resting: false, threat: 2 }), false)
  assert.equal(companionRests({ ...worn, besideOwner: true, resting: false, dead: true }), false)
  assert.equal(companionRests({ ...worn, besideOwner: true, resting: false, settings: undefined }), false)
})

test("two Priests split rescues, prioritize their fallen healer, and release a failed or expired cast", () => {
  const aid = createAidPlan()
  const ctx = makeCtx("High Priest", { aid })
  ctx.party.members.get(200).hp = 0
  ctx.party.members.set(300, { accountId: 300, online: true, job: 8, dead: true, x: 22, y: 20 })
  const first = decideAction(ctx)
  assert.equal(first.skill, skills.resurrection)
  assert.equal(first.targetId, 300)
  aid.sent(ctx.party, 999, first, ctx.now)
  assert.equal(decideAction(ctx).targetId, 200)
  aid.failed(ctx.party, 999, first.skill, first.targetId)
  assert.equal(decideAction(ctx).targetId, 300)
  aid.sent(ctx.party, 999, first, ctx.now)
  ctx.now += 3100
  assert.equal(decideAction(ctx).targetId, 300)
  ctx.self.sp = 5
  ctx.inventory = new Map([[8, { id: consumables.yggLeaf, index: 8, count: 2 }]])
  assert.equal(decideAction(ctx).type, "useItemOn")
})

test("an instance wipe gives a Priest first use of a token, then allows a backup after a timeout", () => {
  const aid = createAidPlan()
  const priest = makeCtx("Priest", { aid, deadSince: 89000 })
  const sniper = makeCtx("Sniper", { aid, deadSince: 89000 })
  priest.self.dead = sniper.self.dead = true
  assert.equal(decideAction(sniper).type, "waitDead")
  const revive = decideAction(priest)
  assert.equal(revive.type, "autoRevive")
  aid.sent(priest.party, 100, revive, priest.now)
  sniper.now += 5500
  assert.equal(decideAction(sniper).type, "waitDead")
  sniper.now += 2000
  assert.equal(decideAction(sniper).type, "autoRevive")
  sniper.inventory.clear()
  assert.equal(decideAction(sniper).type, "waitDead")
})

test("a party heals before leaving the save point, and a wounded attacker retreats towards its healer", () => {
  const aid = createAidPlan()
  const priest = makeCtx("High Priest", { aid, map: "prontera" })
  priest.self.hp = 2000
  priest.party.members.get(200).hp = 1
  const first = regroupAfterDefeat(priest, 112000)
  assert.equal(first.targetId, 200)
  aid.sent(priest.party, 999, first, priest.now)
  assert.equal(regroupAfterDefeat(priest, 112000).targetId, 100)
  assert.equal(regroupAfterDefeat(priest, 99999), undefined)
  const fighter = makeCtx("Stalker", { map: "prt_fild08", inventory: new Map() })
  fighter.self.hp = 2200
  fighter.party.members.set(300, { accountId: 300, online: true, job: 4009, x: 11, y: 20 })
  fighter.units.set(501, { id: 501, job: 1002, kind: 5, position: { x: 26, y: 20 } })
  const retreat = decideAction(fighter)
  assert.equal(retreat.type, "move")
  assert.ok(retreat.x < 20)
  assert.equal(regroupAfterDefeat(fighter, 112000), undefined)
  fighter.self.hp = 9500
  assert.ok(decideAction(fighter).x > 20)
})

test("Pre-Renewal attack and defence axes guide bow and spell choices and preserve a fallback", () => {
  const rates = damageRates(new Map([[1002, { element: "Earth", elementLevel: 3 }]]), [
    { Level: 3, Earth: { Earth: -25 }, Water: { Earth: 75 }, Fire: { Earth: 200 }, Wind: { Earth: 0 } },
  ])
  const units = new Map([[501, { id: 501, job: 1002, kind: 5, position: { x: 26, y: 20 } }]])
  const wiz = makeCtx("Wizard", { damageRates: rates, units })
  wiz.statuses.set(100, new Map([[efst.energyCoat, Infinity]]))
  assert.equal(decideAction(wiz).skill, skills.fireBolt)
  wiz.cooldowns.set(skills.fireBolt, wiz.now + 500)
  assert.equal(decideAction(wiz).skill, skills.coldBolt)
  units.set(502, { id: 502, job: 1002, kind: 5, position: { x: 27, y: 20 } })
  assert.equal(decideAction(wiz).skill, skills.meteorStorm)
  const hunter = makeCtx("Hunter", { damageRates: rates, units })
  hunter.statuses.set(100, new Map([[efst.concentration, Infinity]]))
  hunter.inventory.set(8, { index: 8, id: consumables.fireArrow, count: 1 })
  assert.equal(decideAction(hunter).index, 8)
  hunter.inventory.get(8).equipped = 0x8000
  assert.equal(decideAction(hunter).skill, skills.doubleStrafe)
  hunter.inventory.get(8).count = 0
  assert.equal(decideAction(hunter).index, 7)
})

test("two Professors interrupt a boss and a second caster in the same turn", () => {
  const ctx = makeCtx("Professor", { aid: createAidPlan() })
  ctx.units.set(501, { id: 501, kind: 5, job: 1002, position: { x: 24, y: 20 }, castingUntil: 101000 })
  ctx.units.set(502, { id: 502, kind: 5, job: 1039, position: { x: 25, y: 20 }, castingSkill: 653, castingUntil: 102000 })
  const first = decideAction(ctx)
  assert.equal(first.skill, skills.spellBreaker)
  assert.equal(first.targetId, 502)
  ctx.aid.sent(ctx.party, 999, first, ctx.now)
  assert.equal(decideAction(ctx).targetId, 501)
})

test("performers can use the last special arrows and wait for the server to confirm equipment", () => {
  const ctx = makeCtx("Clown", { party: undefined })
  ctx.units.set(502, { id: 502, kind: 5, job: 1002, position: { x: 26, y: 20 } })
  assert.equal(decideAction(ctx).index, 7)
  ctx.nextAmmoAt = ctx.now + 1000
  assert.notEqual(decideAction(ctx)?.type, "equip")
  ctx.inventory.get(7).equipped = 0x8000
  ctx.now += 2000
  assert.equal(decideAction(ctx).skill, skills.arrowVulcan)
})

test("attackers regroup after heavy party losses without dragging the tank back or overriding Stay", () => {
  const ctx = makeCtx("Stalker", { map: "prt_fild08" })
  ctx.party.members.get(200).x = 12
  for (const id of [300, 400]) ctx.party.members.set(id, { accountId: id, online: true, job: 11, dead: true, x: 23, y: 20 })
  ctx.units.set(501, { id: 501, kind: 5, job: 1002, position: { x: 26, y: 20 } })
  assert.ok(decideAction(ctx).x < 20)
  const allies = partyAllies(ctx)
  const mobs = [...ctx.units.values()]
  assert.equal(rallyPoint({ ...ctx, holdPosition: true }, allies, mobs), undefined)
  assert.equal(rallyPoint({ ...ctx, companionDuty: "tank" }, allies, mobs), undefined)
})

test("other units keep the way they face from what the map server says about them", () => {
  assert.equal(facingAfter(undefined, { type: "entity", id: 900, from: { x: 5, y: 5 }, direction: 6 }), 6)
  assert.equal(facingAfter(undefined, { type: "entity", id: 900, from: { x: 5, y: 5 }, to: { x: 5, y: 9 } }), 0)
  assert.equal(facingAfter({ facing: 6 }, { type: "walk", id: 900, from: { x: 5, y: 5 }, position: { x: 2, y: 5 } }), 2)
  // A walk cut short faces from where it started to where it stopped.
  assert.equal(facingAfter({ facing: 2, walk: { from: { x: 5, y: 5 }, to: { x: 9, y: 9 } } }, { type: "stop", id: 900, position: { x: 6, y: 5 } }), 6)
  assert.equal(facingAfter({ facing: 2 }, { type: "turn", id: 900, direction: 4 }), 4)
  assert.equal(facingAfter({ facing: 2 }, { type: "stop", id: 900, position: { x: 6, y: 5 } }), 2)
  assert.equal(facingAfter(undefined, { type: "entity", id: 900, from: { x: 5, y: 5 } }), undefined)
})

test("a Rogue steps behind its target before Back Stab, which rAthena takes only from behind", () => {
  const rogue = (position, facing) => makeCtx("Rogue", {
    map: "prt_fild08", party: undefined,
    self: { ...makeCtx("Rogue").self, position, hp: 5000, maxHp: 5000, sp: 300, maxSp: 300 },
    units: new Map([[900, { id: 900, kind: 5, job: 1002, position: { x: 21, y: 20 }, hp: 50, maxHp: 50, facing }]]),
  })
  // Beside a Poring that faces it (west), it steps to the cell behind (east of) the Poring.
  assert.deepEqual(decideAction(rogue({ x: 20, y: 20 }, 2)), { type: "move", x: 22, y: 20 })
  // From behind, or one step to the side of behind, it sends Back Stab.
  assert.deepEqual(decideAction(rogue({ x: 22, y: 20 }, 2)), { type: "useSkill", skill: skills.backStab, level: 10, targetId: 900 })
  assert.equal(decideAction(rogue({ x: 22, y: 21 }, 2)).skill, skills.backStab)
  // The Poring turned to face it after a Back Stab: it steps across to the other side.
  assert.deepEqual(decideAction(rogue({ x: 22, y: 20 }, 6)), { type: "move", x: 20, y: 20 })
  // Nobody knows which way the Poring faces: plain hits, no Back Stab.
  assert.deepEqual(decideAction(rogue({ x: 20, y: 20 }, undefined)), { type: "attack", targetId: 900 })
})

test("market bots get a cart that stays, then open their shops with Vending, not Discount", () => {
  // rAthena db/pre-re/skill_db.yml: 41 is MC_VENDING, the skill that opens a shop; 37 is MC_DISCOUNT, a passive.
  assert.equal(skills.vending, 41)
  // Pushcart needs Enlarge Weight Limit 5 in rAthena's skill tree, which the merchant builds leave out, so a Pushcart
  // taught the usual way is cleared at the next skill tree check and setcart refuses. Granted (flag 3), it stays.
  const script = readFileSync(new URL("../../rathena/npc/bifrost_world.txt", import.meta.url), "utf8")
  const cart = script.slice(script.indexOf("script\tBifrostBotWorld"), script.indexOf("setcart 1;"))
  assert.match(cart, /skill "MC_PUSHCART",10,3;/)
  assert.match(cart, /skill "MC_VENDING",10,3;/)
})

test("a start gives signed-out bots below their starting zeny that back, and leaves richer or signed-in ones alone", () => {
  assert.equal(startingZeny, 5000000)
  const roster = planRoster(3)
  const sql = zenyRefillStatement([...roster, { username: "bot'x" }])
  assert.match(sql, /^UPDATE `char` c JOIN login l ON l\.account_id = c\.account_id SET c\.zeny = 5000000 WHERE /)
  assert.match(sql, /c\.online = 0 AND c\.zeny < 5000000/)
  for (const bot of roster) assert.ok(sql.includes(`'${bot.username}'`), bot.username)
  assert.ok(sql.includes("'bot''x'"), "account names are quoted")
  assert.equal(zenyRefillStatement([]), "")
  // A bot is set up with the same purse the refill gives back.
  const created = batchCharacterStatements([{ bot: roster[0], accountId: 2000000, spawn: { map: "prontera", x: 156, y: 185 } }], [])
  assert.ok(created.includes(` ${startingZeny}, 99999,`))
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
