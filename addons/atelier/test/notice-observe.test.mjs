// @ts-check
// Atelier (spec 02, "Being noticed", phase 2f): the noticing listeners the observer keeps in his bots' `waiters`
// (addons/atelier/server/society/observe.mjs `ears`). One listener on each wrapped bot on a town map within reach of a
// player and none anywhere else, counted; every one taken away when the slice is off; the five event types turned into
// plain data, a pet's emotion and a roster bot's acts left out; and nothing a listener does ever reaches his code.
import assert from "node:assert/strict"
import test from "node:test"
import { createObserver } from "../server/society/observe.mjs"
import { FakeBot } from "./society-fakes.mjs"

/** An observer over `bots` with every one wrapped. @param {FakeBot[]} bots */
function watch(bots) {
  const observer = createObserver({ bots, humanMaps: new Set(bots.map(bot => bot.map)), names: new Set(bots.map(bot => bot.plan.name)) })
  observer.wrapNew(text => text, () => {})
  return observer
}
const town = (/** @type {string} */ map) => map === "prontera"
/** How many of a bot's waiters are not his. @param {FakeBot} bot */
const ours = bot => bot.waiters.length

test("a listener on each bot in town within 14 cells of a player, none on others, and none at all when switched off", () => {
  const near = new FakeBot({ name: "Near" }, "prontera", 100, 100)
  const far = new FakeBot({ name: "Far" }, "prontera", 140, 140)
  const field = new FakeBot({ name: "Field" }, "prt_fild08", 100, 100)
  near.sees("Ann", 105, 105)
  field.sees("Ann", 101, 101)
  const observer = watch([near, far, field])
  const hear = () => {}
  assert.equal(observer.ears(town, 14, hear, () => {}), 1)
  assert.deepEqual([ours(near), ours(far), ours(field)], [1, 0, 0])
  assert.equal(observer.ears(town, 14, hear, () => {}), 1, "a second pass adds no second listener")
  assert.equal(ours(near), 1)
  // The player walks off: the listener goes with the next pass.
  near.units.clear()
  assert.equal(observer.ears(town, 14, hear, () => {}), 0)
  assert.equal(ours(near), 0)
  near.sees("Ann", 105, 105)
  observer.ears(town, 14, hear, () => {})
  near.session.idle = true
  assert.equal(observer.ears(town, 14, hear, () => {}), 0, "a bot that signed out")
  near.session.idle = false
  observer.ears(town, 14, hear, () => {})
  // Switched off: every listener goes, and his own waiters stay.
  const his = () => {}
  near.waiters.push(his)
  assert.equal(observer.ears(undefined, 14, hear, () => {}), 0)
  assert.deepEqual(near.waiters, [his])
  assert.equal(observer.earCount(), 0)
})

test("the listener keeps the five types as plain data, about this bot and a player, and leaves the rest", () => {
  const bot = new FakeBot({ name: "Brynn" }, "prontera", 100, 102)
  const ann = bot.sees("Ann", 100, 100)
  const friend = new FakeBot({ name: "Friend" }, "prontera", 101, 101)
  bot.units.set(friend.accountId, { id: friend.accountId, kind: 0, name: "Friend", position: { x: 101, y: 101 } })
  bot.units.set(77, { id: 77, kind: 7, name: "Poring", position: { x: 99, y: 100 } })
  Object.assign(/** @type {any} */ (bot.units.get(ann)), { facing: 0, job: 4 })
  const observer = watch([bot, friend])
  /** @type {any[]} */
  const kept = []
  observer.ears(town, 14, seen => void kept.push(seen), () => {})
  const self = bot.accountId
  bot.event({ type: "skillEffect", skill: 34, amount: 10, target: self, source: ann, ok: true })
  bot.event({ type: "skillEffect", skill: 73, amount: 10, target: self, source: self, ok: true })
  bot.event({ type: "skillEffect", skill: 34, amount: 10, target: friend.accountId, source: ann, ok: true })
  bot.event({ type: "cast", source: ann, target: self, skill: 73, duration: 2000 })
  bot.event({ type: "cast", source: ann, target: friend.accountId, skill: 73, duration: 2000 })
  bot.event({ type: "levelUp", id: ann, job: true })
  bot.event({ type: "levelUp", id: friend.accountId, job: false })
  bot.event({ type: "levelUp", id: 77, job: false })
  bot.event({ type: "look", id: ann, part: 0, value: 8 })
  bot.event({ type: "look", id: ann, part: 4, value: 5016 })
  bot.event({ type: "emote", id: ann, emote: 18 })
  bot.event({ type: "emote", id: 77, emote: 2 })
  bot.event({ type: "emote", id: self, emote: 2 })
  bot.event({ type: "walk", id: ann, from: { x: 99, y: 99 }, position: { x: 100, y: 100 } })
  bot.event({ type: "chat", id: ann, text: "Ann : hi" })
  assert.deepEqual(kept.map(seen => seen.type), ["skillEffect", "skillEffect", "cast", "levelUp", "look", "emote"])
  const [effect, kyrie, cast, level, look, emote] = kept
  assert.equal(effect.unit.name, "Ann")
  assert.equal(effect.unit.job, 4)
  assert.equal(effect.self, false)
  assert.equal(effect.noticer.username, "bot_brynn")
  assert.deepEqual(effect.noticer.at, { x: 100, y: 102 })
  assert.equal(kyrie.self, true, "Kyrie names the bot as its own caster")
  assert.equal(kyrie.unit, undefined)
  assert.equal(cast.duration, 2000)
  assert.equal(level.jobLevel, true)
  assert.equal(look.value, 8)
  assert.equal(emote.emote, 18)
  assert.deepEqual(emote.unit.at, { x: 100, y: 100 })
  assert.equal(emote.unit.facing, 0)
  assert.ok(emote.others.some((/** @type {any} */ cell) => cell.x === 99 && cell.y === 100), "the units round the player, for whom an emote is aimed at")
  assert.ok(!kept.some(seen => JSON.stringify(seen).includes("Poring")), "a pet's emotion and a monster's level up")
})

test("the noticer says whether the bot is busy, fighting or casting a requested buff", () => {
  const bot = new FakeBot({ name: "Brynn" }, "prontera", 100, 102)
  const ann = bot.sees("Ann", 100, 100)
  const observer = watch([bot])
  /** @type {any[]} */
  const kept = []
  observer.ears(town, 14, seen => void kept.push(seen), () => {})
  const level = () => bot.event({ type: "levelUp", id: ann, job: false })
  level()
  Object.assign(bot, { buffOrders: [{ askerId: 1 }] })
  level()
  Object.assign(bot, { buffOrders: [], target: 5 })
  level()
  Object.assign(bot, { target: undefined, errand: { kind: "town" } })
  level()
  assert.deepEqual(kept.map(seen => [seen.noticer.casting, seen.noticer.fighting, seen.noticer.busy]), [[false, false, false], [true, false, false], [false, true, false], [false, false, true]])
})

test("nothing a listener does reaches his code: a throw is counted, and the next event still arrives", () => {
  const bot = new FakeBot({ name: "Brynn" }, "prontera", 100, 102)
  const ann = bot.sees("Ann", 100, 100)
  const observer = watch([bot])
  /** @type {string[]} */
  const faults = []
  let calls = 0
  observer.ears(town, 14, () => {
    calls++
    throw new Error("boom")
  }, where => void faults.push(where))
  assert.doesNotThrow(() => bot.event({ type: "levelUp", id: ann, job: false }))
  assert.doesNotThrow(() => bot.event({ type: "emote", id: ann, emote: 18 }))
  assert.equal(calls, 2)
  assert.deepEqual(faults, ["a noticing listener", "a noticing listener"])
  assert.ok(observer.earCost().calls >= 2)
})

test("unwrapping the bots takes the listeners away too", () => {
  const bot = new FakeBot({ name: "Brynn" }, "prontera", 100, 102)
  bot.sees("Ann", 100, 100)
  const observer = watch([bot])
  observer.ears(town, 14, () => {}, () => {})
  assert.equal(ours(bot), 1)
  observer.unwrap()
  assert.equal(ours(bot), 0)
})

test("review 3: an emote's units round the player are looked at only by a bot the player stands close to and faces", () => {
  const near = new FakeBot({ name: "Near" }, "prontera", 100, 102)
  const far = new FakeBot({ name: "Far" }, "prontera", 100, 106)
  const behind = new FakeBot({ name: "Behind" }, "prontera", 100, 98)
  const bots = [near, far, behind]
  const ids = bots.map(bot => bot.sees("Ann", 100, 100))
  bots.forEach((bot, index) => Object.assign(/** @type {any} */ (bot.units.get(ids[index])), { facing: 0 }))
  const observer = watch(bots)
  /** @type {any[]} */
  const kept = []
  observer.ears(town, 14, seen => void kept.push(seen), () => {})
  bots.forEach((bot, index) => bot.event({ type: "emote", id: ids[index], emote: 18 }))
  assert.deepEqual(kept.map(seen => [seen.noticer.name, Array.isArray(seen.others)]), [["Near", true], ["Far", false], ["Behind", false]],
    "every bot still hands the emote over, for the burst count; only the one faced 3 cells away builds the list")
})

test("review 5: the bot's own cast on itself is kept, marked as its own, and a player's cancelled cast is handed over", () => {
  const bot = new FakeBot({ name: "Brynn" }, "prontera", 100, 102)
  const ann = bot.sees("Ann", 100, 100)
  const observer = watch([bot])
  /** @type {any[]} */
  const kept = []
  observer.ears(town, 14, seen => void kept.push(seen), () => {})
  bot.event({ type: "cast", source: bot.accountId, target: bot.accountId, skill: 73, duration: 2000 })
  bot.event({ type: "castCancel", id: ann })
  bot.event({ type: "castCancel", id: bot.accountId })
  assert.deepEqual(kept.map(seen => [seen.type, seen.self ?? null, seen.unit?.name ?? null]), [["cast", true, null], ["castCancel", null, "Ann"]])
})

test("2g: a player's sitting down or standing up is handed over, a roster bot's is not; and the bot's own view for a sitting", () => {
  const bot = new FakeBot({ name: "Hugo" }, "prontera", 101, 100)
  const friend = new FakeBot({ name: "Friend" }, "prontera", 102, 100)
  const ann = bot.sees("Ann", 100, 100)
  bot.units.set(friend.accountId, { id: friend.accountId, kind: 0, name: "Friend", position: { x: 102, y: 100 } })
  const observer = watch([bot, friend])
  /** @type {any[]} */
  const kept = []
  observer.ears(town, 14, seen => void kept.push(seen), () => {})
  bot.event({ type: "posture", id: ann, sitting: true })
  bot.event({ type: "posture", id: friend.accountId, sitting: true })
  bot.event({ type: "posture", id: bot.accountId, sitting: true })
  bot.event({ type: "posture", id: ann, sitting: false })
  assert.deepEqual(kept.map(seen => [seen.type, seen.unit.name, seen.sitting]), [["posture", "Ann", true], ["posture", "Ann", false]])
  bot.sitting = true
  Object.assign(/** @type {any} */ (bot.units.get(ann)), { sitting: true })
  const near = observer.around("prontera", { x: 100, y: 100 }, 2).bots.find((/** @type {any} */ one) => one.name === "Hugo")
  assert.deepEqual([near?.sitting, near?.settled], [true, true])
  assert.deepEqual(observer.sittingView("bot_hugo", ann), { map: "prontera", at: { x: 101, y: 100 }, busy: false, fighting: false, sitting: true, resting: false, player: { at: { x: 100, y: 100 }, sitting: true } })
  bot.life = /** @type {any} */ ({ goal: "rest" })
  assert.equal(observer.sittingView("bot_hugo", ann)?.resting, true)
  bot.units.delete(ann)
  assert.equal(observer.sittingView("bot_hugo", ann)?.player, undefined, "a player out of its sight")
})

test("2g review 1: the routine a bot near a cell runs in, as his #soloTick picks it: a support bot helping in town is a town Priest", () => {
  const priest = new FakeBot({ name: "Priest", role: "wanderer" }, "prontera", 101, 100)
  const sitter = new FakeBot({ name: "Sitter", role: "sitter" }, "prontera", 100, 101)
  Object.assign(priest, { life: { goal: "help" }, job: { archetype: "support" } })
  const observer = watch([priest, sitter])
  const roles = Object.fromEntries(observer.around("prontera", { x: 100, y: 100 }, 2).bots.map((/** @type {any} */ one) => [one.name, one.role]))
  assert.deepEqual(roles, { Priest: "buffer", Sitter: "sitter" })
  priest.life = /** @type {any} */ ({ goal: "rest" })
  assert.equal(observer.around("prontera", { x: 100, y: 100 }, 2).bots.find((/** @type {any} */ one) => one.name === "Priest")?.role, "wanderer")
})
