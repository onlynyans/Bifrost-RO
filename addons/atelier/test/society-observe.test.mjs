// @ts-check
// The fork's living world (spec 01): the observer (addons/atelier/server/society/observe.mjs), which turns a bot into plain
// data. Where it is, a walking bot part-way; who within hearing is a player, found the way his `refreshHumanMaps`
// finds them; whether it is busy or free; and the moment it hands a finished quest in, which sets `questDoneAt`.
import assert from "node:assert/strict"
import test from "node:test"
import { questGivers } from "../../../server/bots/quests.mjs"
import { speakerFacts } from "../server/society/facts.mjs"
import { createObserver } from "../server/society/observe.mjs"
import { FakeBot } from "./society-fakes.mjs"

/** An observer over `bots`, and the look the wrapper gives when a bot speaks. @param {FakeBot[]} bots @param {string[]} [humanMaps] */
function watch(bots, humanMaps = ["prontera"]) {
  const observer = createObserver({ bots, humanMaps: new Set(humanMaps), names: new Set(bots.map(bot => bot.plan.name)) })
  /** @type {import("../server/society/swap.mjs").Look | undefined} */
  let seen
  observer.wrapNew((text, look) => {
    seen = look(9)
    return text
  }, () => {})
  return { observer, look: (/** @type {FakeBot} */ bot) => (bot.say("x"), /** @type {import("../server/society/swap.mjs").Look} */ (seen)) }
}

test("a bot's place: its position, and part-way along a walk while it walks", () => {
  const bot = new FakeBot({ name: "Walker" }, "prontera", 100, 100)
  const { look } = watch([bot])
  assert.deepEqual(look(bot).at, { x: 100, y: 100 })
  const now = Date.now()
  Object.assign(bot, { walkFrom: { x: 100, y: 100 }, walkTo: { x: 120, y: 100 }, walkStart: now - 1000, walkEnd: now + 1000, position: { x: 120, y: 100 } })
  const at = look(bot).at
  assert.ok(at && at.x > 105 && at.x < 115 && at.y === 100, `about half-way (${at?.x})`)
  bot.walkEnd = now - 1
  assert.deepEqual(look(bot).at, { x: 120, y: 100 }, "and at its end once the walk is over")
  bot.position = /** @type {any} */ (undefined)
  assert.equal(look(bot).at, undefined, "a bot between maps has no place")
})

test("listeners are the players within hearing: not the bot, not roster bots and not NPCs", () => {
  const bot = new FakeBot({ name: "Speaker" }, "prontera", 100, 100)
  const friend = new FakeBot({ name: "Friend" }, "prontera", 101, 100)
  const near = bot.sees("Ann", 109, 91)
  bot.sees("Far", 110, 100)
  bot.sees("Friend", 101, 100)
  bot.units.set(1, { id: 1, kind: 6, name: "Kafra Employee", position: { x: 100, y: 101 } })
  bot.units.set(2, { id: 2, kind: 0, name: "", position: { x: 100, y: 102 } })
  bot.units.set(bot.accountId, { id: bot.accountId, kind: 0, name: "Speaker", position: { x: 100, y: 100 } })
  const { look, observer } = watch([bot, friend])
  assert.deepEqual(look(bot).listeners, [{ key: `${near}/Ann`, id: near, name: "Ann", at: { x: 109, y: 91 } }], "a square of 9 cells each way, as the game sends chat")
  assert.deepEqual([...(observer.players().get("prontera")?.values() ?? [])].map(player => player.name).sort(), ["Ann", "Far"], "every player any bot on the map sees")
  bot.map = "louyang"
  assert.equal(look(bot).listeners.length, 1, "a player his humanMaps hasn't caught up with yet (it is 3 seconds behind) is still a listener")
  assert.equal(observer.players().has("louyang"), false, "the pass over maps with a player follows his humanMaps")
})

test("busy and free, from his public fields", () => {
  const bot = new FakeBot({ name: "Free" }, "prontera", 100, 100)
  const { look, observer } = watch([bot])
  const now = Date.now()
  assert.equal(look(bot).busy, false)
  const standing = () => /** @type {import("../server/society/observe.mjs").Standing} */ (observer.stand(bot.plan.username, now))
  assert.deepEqual(standing(), { map: "prontera", name: "Free", at: { x: 100, y: 100 }, busy: false, free: true, listeners: [] })
  for (const [field, value] of /** @type {[string, unknown][]} */ ([["dead", true], ["busyDialog", true], ["party", { name: "p" }], ["marketOpen", true], ["errand", { kind: "town" }], ["guildOrder", { castle: "prtg_cas01" }]])) {
    Object.assign(bot, { [field]: value })
    assert.equal(look(bot).busy, true, `${field} makes it busy`)
    assert.equal(standing().free, false)
    Object.assign(bot, { [field]: field === "dead" || field === "busyDialog" || field === "marketOpen" ? false : undefined })
  }
  // What his #isFree rules out since v0.11.0: a trade under way, an NPC just touched, a craft at the workshop.
  for (const [field, value] of /** @type {[string, unknown][]} */ ([["worldTrade", { name: "Other" }], ["touchedNpc", 110000123], ["crafting", { id: 998, until: now + 8000 }]])) {
    Object.assign(bot, { [field]: value })
    assert.deepEqual([look(bot).busy, standing().free], [true, false], `${field} makes it busy`)
    Object.assign(bot, { [field]: undefined })
  }
  bot.session.idle = true
  assert.equal(look(bot).busy, true, "signed out")
  bot.session.idle = false
  for (const [field, value] of /** @type {[string, unknown][]} */ ([["companion", { owner: {} }], ["worldExplore", { zone: {} }], ["walkEnd", now + 5000]])) {
    Object.assign(bot, { [field]: value })
    assert.deepEqual([look(bot).busy, standing().free], [false, false], `${field}: not busy, but not free to be cast`)
    Object.assign(bot, { [field]: field === "walkEnd" ? 0 : undefined })
  }
})

test("a battleground bot is never wrapped, a bot is wrapped once, and unwrap gives every say back", () => {
  const town = new FakeBot({ name: "Town" }, "prontera", 100, 100)
  const fighter = new FakeBot({ name: "Fighter", role: "battleground" }, "bat_room", 100, 100)
  const bots = [town, fighter]
  const observer = createObserver({ bots, humanMaps: new Set(), names: new Set() })
  assert.equal(observer.wrapNew(text => text, () => {}), 1)
  assert.equal(observer.wrapNew(text => text, () => {}), 0)
  assert.ok(Object.hasOwn(town, "say") && !Object.hasOwn(fighter, "say"))
  assert.equal(observer.count(), 1)
  observer.unwrap()
  assert.ok(!Object.hasOwn(town, "say"))
})

test("the facts view is plain data his facts can be worked out from", () => {
  const bot = new FakeBot({ name: "Viewed", role: "sitter", job: "Priest", level: 71, home: { map: "prontera" } }, "prontera", 100, 100)
  bot.sitting = true
  const { look } = watch([bot])
  const view = look(bot).view
  assert.deepEqual(view, { username: "bot_viewed", job: "Priest", role: "sitter", level: 71, sitting: true, map: "prontera", home: "prontera", life: undefined, questDoneAt: undefined, carries: undefined, jobId: undefined, cast: undefined })
  const facts = speakerFacts(view, Date.now())
  assert.deepEqual([...(/** @type {Set<string>} */ (facts["speaker.family"]))], ["acolyte"])
  assert.deepEqual([...(/** @type {Set<string>} */ (facts["speaker.level"]))], ["61-80"])
  assert.equal(facts["speaker.sitting"], true)
})

test("a bot of his four transcendent classes has its family, from the job's id", () => {
  const bots = /** @type {[string, number, string][]} */ ([["Whitesmith", 4011, "merchant"], ["Stalker", 4018, "thief"], ["Clown", 4020, "archer"], ["Gypsy", 4021, "archer"]])
  for (const [job, id, family] of bots) {
    const bot = /** @type {any} */ (new FakeBot({ name: `A ${job}`, role: "sitter", job, level: 90 }, "prontera", 100, 100))
    bot.job = { id, name: job }
    const { look } = watch([bot])
    const view = look(bot).view
    assert.equal(view.jobId, id)
    assert.deepEqual([...(/** @type {Set<string>} */ (speakerFacts(view, Date.now())["speaker.family"]))], [family], `${job} is in the ${family} family`)
  }
})

test("what a bot carries is the items in its bag, worn ones and empty stacks left out", () => {
  const bot = /** @type {any} */ (new FakeBot({ name: "Packer", role: "sitter", job: "Priest", level: 71 }, "prontera", 100, 100))
  bot.inventory = new Map([
    [2, { index: 2, id: 717, count: 12 }],
    [3, { index: 3, id: 2301, count: 1, equipped: 16 }],
    [4, { index: 4, id: 909, count: 0 }],
    [5, { index: 5, id: 512, count: 3 }],
  ])
  const { look } = watch([bot])
  const view = look(bot).view
  assert.deepEqual([...(view.carries ?? [])], [717, 512])
  assert.deepEqual([...(/** @type {Set<string>} */ (speakerFacts(view, Date.now())["speaker.carries"]))], ["717", "512"])
  bot.inventory.delete(5)
  assert.deepEqual([...(/** @type {Set<string>} */ (speakerFacts(look(bot).view, Date.now())["speaker.carries"]))], ["717"], "the bag is read as it is now")
})

test("questDoneAt is set when a finished quest leaves the Quest Log, not when one is taken, given up or spoiled", () => {
  const bot = new FakeBot({ name: "Quester" }, "prontera", 100, 100)
  const { look, observer } = watch([bot])
  const giver = questGivers.find(one => !one.fail) ?? questGivers[0]
  const id = Number(Object.values(giver.quests)[0])
  const open = { objectives: [{ hunt: id * 1000, count: 3, max: 10 }] }
  const done = { objectives: [{ hunt: id * 1000, count: 10, max: 10 }] }
  bot.questLog.set(id, open)
  observer.noteQuests(1000)
  bot.questLog.delete(id)
  observer.noteQuests(2000)
  assert.equal(look(bot).view.questDoneAt, undefined, "a quest given up was never done")
  bot.questLog.set(id, done)
  observer.noteQuests(3000)
  assert.equal(look(bot).view.questDoneAt, undefined, "all its kills, but not handed in yet")
  bot.session.idle = true
  bot.questLog.clear()
  observer.noteQuests(3500)
  bot.session.idle = false
  bot.questLog.set(id, done)
  observer.noteQuests(3600)
  assert.equal(look(bot).view.questDoneAt, undefined, "a signed-out bot's empty Quest Log is not a hand-in")
  bot.questLog.delete(id)
  observer.noteQuests(4000)
  assert.equal(look(bot).view.questDoneAt, 4000, "handed in")
  assert.ok(/** @type {Set<string>} */ (speakerFacts({ ...look(bot).view, life: { memories: [] } }, 5000)["speaker.recent"]).has("questDone"))
  // Myu's favor: a kill of the monster she forbids spoils it, and the quest then only leaves the log.
  const strict = questGivers.find(one => one.fail)
  if (strict) {
    const quest = Number(Object.values(strict.quests)[0])
    bot.questLog.set(quest, { objectives: [{ hunt: quest * 1000, count: 5, max: 5 }] })
    bot.questLog.set(strict.fail, { objectives: [{ hunt: strict.fail * 1000, count: 1, max: 1 }] })
    observer.noteQuests(6000)
    bot.questLog.clear()
    observer.noteQuests(7000)
    assert.equal(look(bot).view.questDoneAt, 4000, "a spoiled favor is not a quest done")
  }
})

test("an apprentice is seen as the job it plays now, not the one its roster plans", () => {
  // His v0.11.0 (bots/careers.mjs careerJob): the roster says Knight, the bot's job says Novice until the Job Master changes it.
  const apprentice = new FakeBot({ name: "Pip", job: "Knight", level: 1, role: "hunter" }, "prontera", 100, 100)
  Object.assign(apprentice, { job: { id: 0, name: "Novice", archetype: "melee", jobLevel: 50 }, jobLevel: 4 })
  Object.assign(apprentice.plan, { career: "sturdy" })
  const knight = new FakeBot({ name: "Sir", job: "Knight", level: 80 }, "prontera", 101, 100)
  Object.assign(knight, { job: { id: 7, name: "Knight", archetype: "tank", jobLevel: 50 } })
  const plain = new FakeBot({ name: "Old", job: "Priest", level: 70 }, "prontera", 102, 100)
  const { look, observer } = watch([apprentice, knight, plain])
  const view = look(apprentice).view
  assert.deepEqual([view.job, view.jobId, view.level], ["Novice", 0, 1])
  const facts = speakerFacts(view, Date.now())
  /** A fact's values as a list (a fact is a set of them, a yes or no, or unknown). @param {unknown} fact */
  const listed = fact => (fact instanceof Set ? [...fact] : [])
  assert.deepEqual(listed(facts["speaker.job"]), ["Novice"])
  assert.equal(facts["speaker.family"], undefined, "no class family, so no card that asks for one fits")
  assert.equal(speakerFacts({ ...view, job: "Swordsman", jobId: 1 }, Date.now())["speaker.family"], undefined, "nor as a Swordsman or any first class")
  assert.equal(speakerFacts({ ...view, job: "High Thief", jobId: 4007 }, Date.now())["speaker.family"], undefined, "nor as a High Thief after its rebirth")
  assert.deepEqual(listed(facts["speaker.level"]), ["1-30"], "its level band is its real level's, which no card asks for today")
  assert.equal(facts["speaker.reborn"], false)
  assert.deepEqual(listed(speakerFacts(look(knight).view, Date.now())["speaker.family"]), ["swordman"], "a Knight is still a Knight")
  assert.equal(look(plain).view.job, "Priest", "a bot without a job object is named by its roster")
  // Being understood's view: the job level an apprentice really has, and the build's for everyone else.
  for (const [bot, job] of /** @type {[FakeBot, number][]} */ ([[apprentice, 0], [knight, 7]])) Object.assign(bot, { look: { job }, position: { x: 100, y: 100 } })
  assert.deepEqual([observer.answerView(apprentice.plan.username)?.jobId, observer.answerView(apprentice.plan.username)?.jobLevel], [0, 4])
  assert.deepEqual([observer.answerView(knight.plan.username)?.jobId, observer.answerView(knight.plan.username)?.jobLevel], [7, 50])
})
