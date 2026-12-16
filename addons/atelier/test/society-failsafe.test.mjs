// @ts-check
// The fork's living world (spec 01, "Failing safely"): nothing the layer throws reaches a bot or the bot process.
// The wrapper says his text unchanged when anything behind it throws; a job that throws is caught; after 20 errors
// in 10 minutes the layer switches itself off, back to his behaviour plus the fix, and says why once; and a second
// bot process, which doesn't get the lock, runs the fix alone and writes nothing.
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { faultLimit, start } from "../server/society/index.mjs"
import { FakeBot, tempRoot, writeLocale, writeSettings } from "./society-fakes.mjs"

const playing = { townTalk: true, playUnreviewed: true }
const society = (/** @type {string} */ root) => path.join(root, ".bifrost", "world", "society")
/** @param {FakeBot[]} bots @param {string} root @param {string[]} [logged] */
const layerOver = (bots, root, logged = []) => start({ bots, humanMaps: new Set(["prontera"]), names: new Set(bots.map(bot => bot.plan.name)), root, log: message => logged.push(message), timers: false })

test("a seam that throws: the wrapper says his text unchanged, and counts the error", async () => {
  const root = tempRoot()
  writeSettings(root, playing)
  const bot = new FakeBot({ name: "Broken" }, "prontera", 156, 191)
  const layer = await layerOver([bot], root)
  // A rebase that turns `units` into something else: the observer's look at the bot throws.
  const units = bot.units
  bot.units = /** @type {any} */ ({ values() { throw new Error("units changed shape") } })
  bot.say("Good luck with your refines, everyone!")
  bot.say("Hi, Someone!")
  assert.deepEqual(bot.spoken, ["Good luck with your refines, everyone!", "Hi, Someone!"])
  bot.units = units
  const live = layer.live()
  assert.equal(live.errors.total, 2)
  assert.equal(live.errors.last.where, "the say wrapper")
  assert.match(live.errors.last.message, /units changed shape/)
  assert.equal(live.mode, "on", "two errors don't switch the layer off")
  await layer.stop()
})

test("an error his own say throws is his: it reaches his code as before and isn't counted", async () => {
  const root = tempRoot()
  const bot = new FakeBot({ name: "Thrower" }, "louyang", 217, 100)
  FakeBot.prototype.say = function () { throw new Error("Chat messages are limited to 200 characters.") }
  try {
    const layer = await layerOver([bot], root)
    assert.throws(() => bot.say("x".repeat(300)), /limited to 200/)
    assert.equal(layer.live().errors.total, 0)
    await layer.stop()
  } finally {
    delete (/** @type {any} */ (FakeBot.prototype).say)
    FakeBot.prototype.say = function (text) { this.spoken.push(text) }
  }
})

test(`after ${faultLimit} errors in ten minutes the layer switches itself off, to his behaviour plus the fix, and says why once`, async () => {
  const root = tempRoot()
  writeSettings(root, playing)
  writeLocale(root)
  /** @type {string[]} */
  const logged = []
  const bot = new FakeBot({ name: "Tripper" }, "prontera", 156, 191)
  const other = new FakeBot({ name: "Bystander" }, "louyang", 217, 100)
  const layer = await layerOver([bot, other], root, logged)
  const units = bot.units
  bot.units = /** @type {any} */ ({ values() { throw new Error("boom") } })
  for (let count = 1; count <= faultLimit + 5; count++) bot.say("Good luck with your refines, everyone!")
  assert.equal(bot.spoken.length, faultLimit + 5, "every line was still said, as his")
  bot.units = units
  let live = layer.live()
  assert.equal(live.mode, "switchedOff")
  assert.match(live.switchedOff.reason, /20 errors in 10 minutes, the last in the say wrapper: boom/)
  assert.equal(logged.filter(message => /switched itself off/.test(message)).length, 1, "it says why once")
  assert.equal(live.errors.total, faultLimit, "once off, the wrapper no longer looks at what the bot sees")
  // Switched off: his lines play as his even in a town, and the fix still drops the out-of-place ones.
  bot.spoken.length = 0
  bot.say("Looking for a party, I can help clear.")
  other.say("The fountain is busy today.")
  other.say("Looking for a party, I can help clear.")
  assert.deepEqual(bot.spoken, ["Looking for a party, I can help clear."], "no swap")
  assert.deepEqual(other.spoken, ["Looking for a party, I can help clear."], "the fix is always on")
  // The host changing the switch is the sign to try again.
  writeSettings(root, { ...playing, townTalk: false })
  await layer.run("settings")
  assert.equal(layer.live().mode, "off")
  writeSettings(root, playing)
  await layer.run("settings")
  live = layer.live()
  assert.equal(live.mode, "on")
  assert.equal(live.switchedOff, null)
  await layer.stop()
})

test("a job that throws is caught and counted, and the layer carries on", async () => {
  const root = tempRoot()
  // A folder where the settings file should be: reading it fails every time.
  mkdirSync(path.join(society(root), "settings.json"), { recursive: true })
  const bot = new FakeBot({ name: "Steady" }, "louyang", 217, 100)
  const layer = await layerOver([bot], root)
  await layer.run("settings")
  const live = layer.live()
  assert.ok(live.errors.total >= 2, "once at start and once now")
  assert.equal(live.errors.last.where, "the settings job")
  assert.equal(live.mode, "off", "Town talk keeps its default")
  bot.say("The fountain is busy today.")
  assert.deepEqual(bot.spoken, [], "and the fix still works")
  await layer.stop()
})

test("one writer: a second bot process finds the lock, runs the fix alone and writes nothing", async () => {
  const root = tempRoot()
  writeSettings(root, playing)
  writeLocale(root)
  const first = new FakeBot({ name: "First" }, "prontera", 156, 191)
  // A player on the map, out of hearing: the first process's Town talk speaks there.
  first.sees("Faraway", 190, 191)
  const second = new FakeBot({ name: "Second" }, "prontera", 156, 191)
  const other = new FakeBot({ name: "SecondFar" }, "louyang", 217, 100)
  /** @type {string[]} */
  const logged = []
  const holder = await layerOver([first], root)
  // The same process id holds the lock, so the second layer is told the holder is another, live process.
  const { createStore } = await import("../server/society/store.mjs")
  assert.equal(await createStore(root, { pid: process.pid + 1, alive: () => true }).takeLock(), false)
  const follower = await start({ bots: [second, other], humanMaps: new Set(), names: new Set(), root, log: message => logged.push(message), timers: false, lockAs: { pid: process.pid + 1, alive: () => true } })
  assert.equal(follower.live().mode, "noLock")
  assert.equal(logged.filter(message => /another bot process holds its files/.test(message)).length, 1)
  second.say("Good luck with your refines, everyone!")
  other.say("The fountain is busy today.")
  assert.deepEqual(second.spoken, ["Good luck with your refines, everyone!"], "no swap without the lock")
  assert.deepEqual(other.spoken, [], "the fix runs everywhere")
  const before = readdirSync(society(root)).sort()
  for (const job of /** @type {const} */ (["live", "record", "clock", "heard", "prune"])) await follower.run(job)
  assert.deepEqual(readdirSync(society(root)).sort(), before, "the second process wrote no file")
  assert.deepEqual(follower.live().maps, {}, "and kept no feed")
  await follower.stop()
  assert.ok(existsSync(path.join(society(root), "lock.json")), "stopping it leaves the first one's lock")
  first.say("Good luck with your refines, everyone!")
  assert.equal(first.spoken.length, 1)
  assert.equal(holder.live().mode, "on")
  await holder.stop()
  assert.ok(!existsSync(path.join(society(root), "lock.json")))
})
