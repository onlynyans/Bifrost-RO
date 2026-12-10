// @ts-check
// The fork's living world (spec 01, phase 1b): seam tests. The Town talk layer relies on a handful of things in the
// upstream's files; each is checked here, so a rebase that changes one fails a test instead of failing in the
// running game. His Bot class lives inside `runBots` and can't be built in a test, so most of these read his
// source. The two-way check of his chat pools is in fork-society-upstream.test.mjs.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { chatMessage } from "../../client/protocol.mjs"
import { levelOf, roles } from "../bots/builds.mjs"
import { giverOf, questDone, questFailed } from "../bots/quests.mjs"
import { lines } from "../bots/social.mjs"
import { errandPools } from "../fork/society/cards.mjs"
import { atomicJson } from "../world/store.mjs"

const root = path.resolve(import.meta.dirname, "../..")
const source = readFileSync(path.join(root, "server", "bots.mjs"), "utf8").replace(/\r\n/g, "\n")
const session = readFileSync(path.join(root, "client", "session.mjs"), "utf8").replace(/\r\n/g, "\n")
/** His Bot class, from its first line to the end of `runBots`. */
const botClass = source.slice(source.indexOf("\n  class Bot {"))

test("say is still a public method of his Bot, and speaks through the session", () => {
  assert.ok(source.includes("\n  class Bot {"), "his Bot class is found")
  assert.match(botClass, /\n    say\(text\) \{\n      this\.session\.say\(this\.plan\.name, text\)\n    \}/, "the wrapper replaces `say` on each bot; a private #say could not be wrapped")
  assert.ok(!/#say\(/.test(source))
  assert.ok((botClass.match(/this\.say\(/g) ?? []).length >= 20, "his code speaks through this.say")
})

test("the idle chat still picks from lines[plan.role]", () => {
  assert.match(botClass, /\n    #chat\(chance = [\d.]+\) \{\n      if \(this\.random\(\) < chance && pacerFor\(this\.map\)\.take\(this\.plan\.name\)\) this\.say\(pick\(lines\[this\.plan\.role\], this\.random\)\)\n    \}/)
  assert.ok((botClass.match(/this\.#chat\(/g) ?? []).length >= 3, "the town routine calls it")
})

test("an errand's line still comes from his four errand pools, through say", () => {
  const start = botClass.indexOf("const said = this.plan.role === \"hunter\" ? lines.backToTown")
  assert.ok(start > 0, "the errand's line is chosen where it was")
  const chosen = botClass.slice(start, start + 320)
  for (const pool of Object.keys(errandPools)) assert.ok(chosen.includes(`lines.${pool}`), `${pool} is one of the pools`)
  assert.ok(chosen.includes("this.say(pick(said, this.random))"))
})

test("his roles and pools still match, and his greetings are still told by their pool", () => {
  for (const pool of [...roles, ...Object.keys(errandPools)]) assert.ok(Array.isArray(lines[pool]) && lines[pool].length > 0, `lines.${pool}`)
  assert.ok(Array.isArray(lines.greetings) && lines.greetings.every(text => text.includes("%s")), "a greeting names whom it greets with %s")
})

test("#event still calls the waiters", () => {
  const from = botClass.indexOf("\n    #event(event) {")
  const to = botClass.indexOf("\n    until(predicate, description")
  assert.ok(from > 0 && to > from, "#event is followed by until")
  const body = botClass.slice(from, to)
  assert.ok(body.trimEnd().endsWith("for (const waiter of [...this.waiters]) waiter(event)\n    }"), "the last thing #event does is hand the event to every waiter")
  assert.match(botClass, /\n    waiters = \[\]\n/, "waiters is a public list")
})

test("the public fields the observer reads are still there", () => {
  for (const field of ["plan", "session", "accountId", "map", "position", "walkFrom", "walkTo", "walkStart", "walkEnd", "sitting", "dead", "units", "questLog", "busyDialog", "party", "marketOpen", "errand", "guildOrder", "companion", "worldExplore", "life"]) {
    assert.match(botClass, new RegExp(`\\n    ${field}( = [^\\n]+)?\\n`), `his Bot has a public field ${field}`)
  }
  assert.match(session, /\n {2}get idle\(\) \{/, "a session says whether it is signed out")
  assert.match(source, /unit\.kind === 0 && unit\.id !== bot\.accountId && unit\.name && !names\.has\(unit\.name\)/, "refreshHumanMaps finds players the way the observer does")
  assert.match(botClass, /position: pos,/, "a unit he tracks has a position")
})

test("his functions the layer calls are still exported and behave as it expects", () => {
  for (const one of [levelOf, giverOf, questDone, questFailed, atomicJson, chatMessage]) assert.equal(typeof one, "function")
  assert.equal(levelOf({ level: 42 }), 42)
  assert.equal(questDone({ objectives: [{ count: 3, max: 3 }] }), true)
  assert.equal(questDone({ objectives: [{ count: 2, max: 3 }] }), false)
  assert.doesNotThrow(() => chatMessage("Ann", "x".repeat(200 - "Ann : ".length)))
  assert.throws(() => chatMessage("Ann", "x".repeat(201 - "Ann : ".length)), "his chat packet refuses a line past its limit, which is how the layer knows a line fits")
})

test("the hook: one marked statement in runBots, right after his world worker is created", () => {
  const hooks = source.split("\n").filter(line => line.includes("fork/society/"))
  assert.equal(hooks.length, 1, "the layer is loaded in one place")
  const [hook] = hooks
  const before = source.split("\n")[source.split("\n").indexOf(hook) - 1]
  assert.match(before, /^ {2}const worldWorker = !battleground \? await createWorldWorker\(/, "right after his world worker")
  assert.match(hook, /^ {2}if \(worldWorker && !customRoster\) import\("\.\/fork\/society\/index\.mjs"\)\.then\(society => society\.start\(\{ bots, humanMaps, names, root, log \}\)\)\.catch\(/, "only with a world worker and his own roster, by a dynamic import, with what the layer needs")
  assert.match(hook, /\/\/ Bifrost fork: /, "marked, so git grep finds it")
  assert.ok(!/^import .*fork\/society/m.test(source), "no import line at the top")
  for (const shared of ["const bots = []", "const humanMaps = new Set()", "const names = new Set(roster.map(bot => bot.name))"]) assert.ok(source.includes(shared), `runBots still has ${shared}`)
})
