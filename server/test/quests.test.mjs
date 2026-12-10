// World bots' hunting quests (server/bots/quests.mjs) and how the errands and combat take them up, on synthetic
// data: the menus are worded as the quest scripts word them (rAthena npc/pre-re/quests/collection and
// npc/quests/newgears/2008_headgears.txt at the pinned commit), the quest packets as client/map-events.mjs
// decodes them.
import assert from "node:assert/strict"
import { test } from "node:test"
import { visibleMonsters } from "../bots/combat.mjs"
import { chooseErrand } from "../bots/errands.mjs"
import {
  applyQuestEvent, chooseQuest, giverOf, giversFor, huntFor, openQuest, pickCount, questDone, questFailed, questGivers,
  questItems, sparedMonsters,
} from "../bots/quests.mjs"

/** The option a bot's talk picks from a menu, as server/bots.mjs #talkNpc does: the first that matches, or none. */
const answer = (pattern, options) => (pattern ? options.findIndex(option => pattern.test(option)) : -1)
const byNpc = name => questGivers.find(giver => giver.npc === name)

test("a bot answers each quest giver's menus the way its script words them", () => {
  const langry = byNpc("Langry")
  const take = langry.take(100)
  assert.equal(answer(take, ["Sure", "No"]), 0)
  assert.equal(answer(take, ["Gather Items", "Hunt Fabres", "Cancel"]), 1)
  assert.equal(answer(take, ["50 Fabres", "100 Fabres", "150 Fabres"]), 1)
  assert.equal(answer(langry.gather, ["Gather Items", "Hunt Fabres", "Cancel"]), 0)
  assert.equal(answer(langry.gather, ["I have some Fluff", "What was that again?"]), 0)
  // Each NPC's own first question and offer.
  assert.equal(answer(byNpc("Yullo").take(50), ["What things?", "Ignore."]), 0)
  assert.equal(answer(byNpc("Gregor").take(50), ["What kind of favor?", "No"]), 0)
  assert.equal(answer(byNpc("Halgus").take(50), ["Sure, I don't mind", "No"]), 0)
  assert.equal(answer(byNpc("Halgus").take(150), ["Gather Items", "Get rid of Pupa", "Cancel"]), 1)
  assert.equal(answer(byNpc("Halgus").take(150), ["50 Pupa", "100 Pupa", "150 Pupa"]), 2)
  assert.equal(answer(byNpc("Local Villager").take(50), ["50 Demon Pungus", "100 Demon Pungus", "150 Demon Pungus"]), 0)
  // The later ones: "Sure" twice, or Deadman's choice of monster.
  assert.equal(answer(byNpc("Mantis Researcher").take(50), ["Sure", "Cancel"]), 0)
  const [disguise, loliRuri] = questGivers.filter(giver => giver.npc === "Deadman")
  assert.equal(answer(disguise.take(50), ["Disguise", "Loli Ruri", "Cancel"]), 0)
  assert.equal(answer(loliRuri.take(50), ["Disguise", "Loli Ruri", "Cancel"]), 1)
  // A quest not yet done asks "Have you finished?": the bot neither says yes nor quits, it closes the talk.
  for (const giver of questGivers) {
    for (const pattern of [giver.take(pickCount(giver, () => 0)), giver.turnIn]) {
      assert.equal(answer(pattern, ["Yes", "No", "I want to quit"]), -1, `${giver.npc} never quits a quest`)
    }
  }
})

test("Myu's one pattern walks her first visit, a repeat and the reward, and never says no", () => {
  const myu = byNpc("Myu")
  const take = myu.take(1000)
  const firstVisit = [
    ["Meow..?"],
    ["That sounds troublesome..", "What should I do?"],
    ["Meow again?!"],
    ["What do you mean by 1,000 warnings...?"],
    ["Isn't that too much?", "That's easy"],
  ]
  assert.deepEqual(firstVisit.map(options => answer(take, options)), [0, 1, 0, 0, 1])
  assert.equal(answer(take, ["NO!", "Sure."]), 1)
  assert.equal(answer(myu.turnIn, ["This is it?"]), 0)
  assert.deepEqual(myu.quests, { 1000: 7054 })
  assert.equal(myu.fail, 7055)
})

test("every quest giver hunts its own monster on a spot of its own, for the levels its script allows", () => {
  for (const giver of questGivers) {
    assert.ok(giver.levels[0] <= giver.levels[1] && giver.levels[1] <= 99, giver.npc)
    assert.ok(Number.isInteger(giver.mob) && giver.hunts.length, giver.npc)
    for (const spot of giver.hunts) assert.ok(spot.map && Number.isInteger(spot.x) && Number.isInteger(spot.y), giver.npc)
    for (const id of Object.values(giver.quests)) assert.equal(giverOf(id).npc, giver.npc)
  }
  // 15 iRO NPCs with three counts, Mantis Researcher, Dragon Hunter and Deadman's two monsters with one, and Myu.
  assert.equal(new Set(questGivers.flatMap(giver => Object.values(giver.quests))).size, 15 * 3 + 4 + 1, "every quest id belongs to one giver")
  // Level 99 has only Myu; a level-55 bot has several; a level-15 one has the Creamys.
  assert.deepEqual(giversFor(99).map(giver => giver.npc), ["Myu"])
  assert.ok(giversFor(55).some(giver => giver.npc === "Shone") && giversFor(55).some(giver => giver.npc === "Cuir"))
  assert.ok(!giversFor(55).some(giver => giver.npc === "Langry"))
  assert.ok(giversFor(15).some(giver => giver.npc === "Laertes"))
  // The Deadman sends a bot above 90 after Loli Ruri, below after Disguise.
  assert.equal(giversFor(95).find(giver => giver.npc === "Deadman").monster, "Loli Ruri")
  assert.equal(giversFor(75).find(giver => giver.npc === "Deadman").monster, "Disguise")
})

// Travel costs from the bot's map to quest givers' fields, as planWorldRoute gives them (undefined: no way there).
const costs = table => map => table[map]
const reachAll = () => true

test("a bot goes for one of the nearest quests its level allows, with a hunt it can reach", () => {
  const cost = costs({ moc_fild17: 2, moc_fild11: 2.5, cmd_fild01: 4, gef_fild05: 3.4, ayo_fild01: 1, pay_fild10: 9 })
  const log = new Map()
  const seen = new Set()
  for (let seed = 0; seed < 40; seed++) {
    let calls = 0
    const random = () => [(seed % 10) / 10, 0.3, 0.6][calls++ % 3]
    const choice = chooseQuest({ level: 55, log, cost, reach: (from, to) => to !== "ayo_fild02", random })
    seen.add(choice.giver.npc)
    assert.equal(choice.resume, false)
    assert.equal(choice.id, choice.giver.quests[choice.count])
  }
  // The three nearest with a hunt in reach: Lella (cost 1) hunts on a field the warps do not lead to.
  assert.deepEqual([...seen].sort(), ["Lemly", "Private Jeremy", "Shone"])
  // Li's field is beyond the trip a bot makes for a quest.
  assert.ok(!seen.has("Li"))
  // Nothing in reach: no quest.
  assert.equal(chooseQuest({ level: 55, log, cost: () => undefined, reach: reachAll, random: () => 0 }), undefined)
  // A giver turned down (a bot left it alone after it gave no quest) is passed over.
  const shoneOff = (map, giver) => (giver.npc === "Shone" ? undefined : cost(map))
  for (const roll of [0, 0.4, 0.9]) assert.notEqual(chooseQuest({ level: 55, log, cost: shoneOff, reach: reachAll, random: () => roll }).giver.npc, "Shone")
})

test("Myu's thousand archers are only for bots nothing else fits, a dozen at a time", () => {
  const cost = costs({ gef_fild05: 3.4, moc_fild17: 2 })
  assert.equal(chooseQuest({ level: 99, log: new Map(), cost, reach: reachAll, random: () => 0.5 }).giver.npc, "Myu")
  assert.equal(chooseQuest({ level: 99, log: new Map(), cost, reach: reachAll, random: () => 0.5 }).count, 1000)
  assert.equal(chooseQuest({ level: 40, log: new Map(), cost, reach: reachAll, random: () => 0.1 }).giver.npc, "Shone")
  assert.notEqual(chooseQuest({ level: 40, log: new Map(), cost, reach: reachAll, random: () => 0.95 }).giver.npc, "Myu")
  // With enough bots on her already, she is not taken, and a quest of hers left open waits.
  const full = giver => Boolean(giver.fail)
  assert.equal(chooseQuest({ level: 99, log: new Map(), cost, reach: reachAll, random: () => 0.5, full }), undefined)
  const open = new Map([[byNpc("Myu").quests[1000], { objectives: [{ count: 10, max: 1000 }] }]])
  assert.equal(chooseQuest({ level: 99, log: open, cost, reach: reachAll, full }), undefined)
  assert.equal(chooseQuest({ level: 99, log: open, cost, reach: reachAll }).resume, true)
  // Her archers live on Geffen's field 12 and Comodo's field 8, whichever is reachable.
  const myu = byNpc("Myu")
  assert.equal(huntFor(myu, () => true).map, "gef_fild12")
  assert.equal(huntFor(myu, (from, to) => to === "cmd_fild08").map, "cmd_fild08")
  assert.equal(huntFor(myu, () => false), undefined)
  assert.equal(huntFor(byNpc("Shone"), () => false).map, "moc_fild17", "a hunt on the giver's own field needs no trip")
})

test("50 most often, 100 often, 150 now and then", () => {
  const langry = byNpc("Langry")
  assert.equal(pickCount(langry, () => 0.2), 50)
  assert.equal(pickCount(langry, () => 0.7), 100)
  assert.equal(pickCount(langry, () => 0.9), 150)
  assert.equal(pickCount(byNpc("Dragon Hunter"), () => 0.9), 50)
})

// The packets of a quest, as client/map-events.mjs decodes them: ZC_ADD_QUEST_EX names the hunt without its total,
// ZC_HUNTING_QUEST_INFO brings the total, and ZC_UPDATE_MISSION_HUNT_EX counts each kill.
const added = (id, mob) => ({ type: "quests", replace: false, added: true, quests: [{ id, active: true, expires: 0, objectives: [{ hunt: id * 1000, mob, monster: "", count: 0, max: 0 }] }] })
const totals = (hunt, max) => ({ type: "questHunts", hunts: [{ hunt, max, count: 0 }] })
const killed = (quest, count, max) => ({ type: "questHunts", hunts: [{ quest, hunt: quest * 1000, max, count }] })

test("the Quest Log follows the server: a quest taken, its kills counted, and handed in", () => {
  const log = new Map()
  applyQuestEvent(log, added(60104, 1127))
  applyQuestEvent(log, totals(60104000, 50))
  assert.equal(openQuest(log).giver.npc, "Shone")
  assert.equal(questDone(log.get(60104)), false)
  assert.deepEqual(applyQuestEvent(log, killed(60104, 49, 50)), [])
  assert.deepEqual(applyQuestEvent(log, killed(60104, 50, 50)), [60104], "the last kill is news once")
  assert.deepEqual(applyQuestEvent(log, killed(60104, 50, 50)), [])
  assert.equal(questDone(log.get(60104)), true)
  // Picked up again at sign-in, with the server's whole list.
  const list = { type: "quests", replace: true, quests: [{ id: 60140, active: true, expires: 0, objectives: [{ hunt: 60140000, mob: 1040, monster: "Golem", count: 12, max: 50 }] }] }
  applyQuestEvent(log, list)
  assert.deepEqual([...log.keys()], [60140])
  assert.equal(chooseQuest({ level: 99, log, cost: () => 1, reach: reachAll }).resume, true, "an open quest is taken up again, whatever the level")
  assert.equal(chooseQuest({ level: 99, log, cost: () => 1, reach: reachAll }).count, 50)
  applyQuestEvent(log, { type: "questRemoved", id: 60140 })
  assert.equal(log.size, 0)
  // A quest that is no bot's (a player's story quest) is left alone.
  applyQuestEvent(log, added(1000, 0))
  assert.equal(openQuest(log), undefined)
})

test("on Myu's favor a bot spares Wild Roses, and a Wild Rose kill spoils it", () => {
  const log = new Map()
  applyQuestEvent(log, added(7054, 1282))
  applyQuestEvent(log, added(7055, 1261))
  applyQuestEvent(log, { type: "questHunts", hunts: [{ hunt: 7054000, max: 1000, count: 0 }, { hunt: 7055000, max: 1, count: 0 }] })
  const myu = byNpc("Myu")
  assert.equal(openQuest(log).id, 7054)
  assert.deepEqual([...sparedMonsters(log)], [1261])
  assert.equal(questFailed(myu, log), false)
  applyQuestEvent(log, killed(7055, 1, 1))
  assert.equal(questFailed(myu, log), true)
  assert.equal(questDone(log.get(7054)), false)
})

test("a bot keeps the items its quest giver takes for EXP, and sells them otherwise", () => {
  const log = new Map()
  assert.equal(questItems(log).size, 0)
  applyQuestEvent(log, added(60107, 1007))
  assert.deepEqual([...questItems(log)], [914], "Langry takes Fluff")
  applyQuestEvent(log, added(7054, 1282))
  assert.deepEqual([...questItems(log)], [914], "Myu takes nothing")
})

const hunter = { role: "hunter", town: "geffen", saveMap: "geffen", weight: 100, maxWeight: 10000, potions: 30, wings: 5, loot: 0, cards: 0, huntedMs: 0, huntLengthMs: 60000 }

test("a hunter goes for a quest now and then, one under way most times, and town needs first", () => {
  assert.equal(chooseErrand({ ...hunter }, () => 0), undefined, "nothing to do without a quest")
  assert.deepEqual(chooseErrand({ ...hunter, questOk: true }, () => 0.3), { kind: "quest" })
  assert.equal(chooseErrand({ ...hunter, questOk: true }, () => 0.5), undefined)
  assert.deepEqual(chooseErrand({ ...hunter, questOk: true, questOpen: true }, () => 0.5), { kind: "quest" })
  // A bag heavy with loot is seen to before any quest.
  const loaded = { ...hunter, town: "prontera", saveMap: "prontera", weight: 9000, loot: 5, questOk: true, questOpen: true }
  assert.deepEqual(chooseErrand(loaded, () => 0), { kind: "town", town: "prontera", steps: ["shop"] })
})

test("a town bot weighs a quest against its other errands", () => {
  const wanderer = { ...hunter, role: "wanderer", potions: 40, loot: 0 }
  const picks = new Map()
  for (let roll = 0; roll < 1; roll += 0.01) {
    const kind = chooseErrand({ ...wanderer, questOk: true }, () => roll)?.kind ?? "stay"
    picks.set(kind, (picks.get(kind) ?? 0) + 1)
  }
  assert.ok(picks.get("quest") > 30, `a quest is the likeliest errand when one is there: ${[...picks]}`)
  assert.equal(chooseErrand({ ...wanderer, role: "buffer", questOk: true }, () => 0)?.kind, "town", "a town Priest keeps to its post")
})

test("on a quest hunt a bot fights its quarry and what attacks it, and never a spared monster", () => {
  const unit = (id, job, x) => ({ id, kind: 5, job, position: { x, y: 10 } })
  const units = new Map([[1, unit(1, 1282, 11)], [2, unit(2, 1261, 12)], [3, unit(3, 1002, 13)], [4, unit(4, 1002, 14)]])
  const ctx = { self: { accountId: 77, position: { x: 10, y: 10 } }, units, map: "gef_fild12", aggroTargets: new Map([[4, 77]]) }
  assert.deepEqual(visibleMonsters(ctx).map(mob => mob.id), [1, 2, 3, 4])
  assert.deepEqual(visibleMonsters({ ...ctx, spare: new Set([1261]) }).map(mob => mob.id), [1, 3, 4])
  assert.deepEqual(visibleMonsters({ ...ctx, spare: new Set([1261]), quarry: new Set([1282]) }).map(mob => mob.id), [1, 4], "a Poring that attacks is fought back")
  // A Wild Rose that attacks is still spared.
  assert.deepEqual(visibleMonsters({ ...ctx, aggroTargets: new Map([[2, 77]]), spare: new Set([1261]), quarry: new Set([1282]) }).map(mob => mob.id), [1])
})
