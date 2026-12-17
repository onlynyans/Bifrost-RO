// @ts-check
// The fork's living world (spec 01, phase 1b): seam tests. The Town talk layer relies on a handful of things in the
// upstream's files; each is checked here, so a rebase that changes one fails a test instead of failing in the
// running game. His Bot class lives inside `runBots` and can't be built in a test, so most of these read his
// source. The two-way check of his chat pools is in society-upstream.test.mjs.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { chatMessage } from "../../../client/protocol.mjs"
import { emotes, levelOf, roles } from "../../../server/bots/builds.mjs"
import { facingDirection } from "../../../server/bots/navigation.mjs"
import { giverOf, questDone, questFailed } from "../../../server/bots/quests.mjs"
import { lines } from "../../../server/bots/social.mjs"
import { routineRole } from "../../../server/bots/world.mjs"
import { errandPools } from "../server/society/cards.mjs"
import { interruptions, replyReach } from "../server/society/perform.mjs"
import { atomicJson } from "../../../server/world/store.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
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
  // Every event reaches that last line only while nothing in #event returns before it. Today nothing does, in the
  // method or in a callback inside it; a rebase that adds a return anywhere in it must be read against the
  // listeners that end an exchange (perform.mjs).
  assert.ok(!/\breturn\b/.test(body), "#event has no return, so no event skips the waiters")
  assert.match(botClass, /\n    waiters = \[\]\n/, "waiters is a public list")
})

test("the public fields the observer reads are still there", () => {
  for (const field of ["plan", "session", "accountId", "map", "position", "walkFrom", "walkTo", "walkStart", "walkEnd", "sitting", "dead", "units", "questLog", "busyDialog", "party", "marketOpen", "errand", "guildOrder", "companion", "worldExplore", "life", "homeUnreachableUntil"]) {
    assert.match(botClass, new RegExp(`\\n    (?:${field}( = [^\\n]+)?|get ${field}\\(\\) \\{[^\\n]*)\\n`), `his Bot has a public field ${field}`)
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

test("the start hook: one marked statement in runBots, right after his world worker is created, silent when the fork is gone", () => {
  const hooks = source.split("\n").filter(line => line.includes("addons/atelier/server/society/"))
  assert.equal(hooks.length, 1, "the layer is loaded in one place")
  const [hook] = hooks
  const before = source.split("\n")[source.split("\n").indexOf(hook) - 1]
  assert.match(before, /^ {2}const worldWorker = !battleground \? await createWorldWorker\(/, "right after his world worker")
  assert.match(hook, /^ {2}if \(worldWorker && !customRoster\) import\("\.\.\/addons\/atelier\/server\/society\/index\.mjs"\)\.then\(society => society\.start\(\{ bots, humanMaps, names, root, log, travelGraph, admin: \(\) => \(\{ llm: llmConfig\.enabled, warper: warperConfig \}\) \}\)\)\.catch\(/, "only with a world worker and his own roster, by a dynamic import, with what the layer needs: Being understood's travel graph and a getter for his AI and Warper settings (spec 02)")
  assert.match(hook, /error\?\.code !== "ERR_MODULE_NOT_FOUND" \|\| error\.url !== new URL\("\.\.\/addons\/atelier\/server\/society\/index\.mjs", import\.meta\.url\)\.href\) log\(/, "silent when the layer's entry itself is gone, as the newer hooks are")
  assert.match(hook, /\/\/ Atelier: /, "marked, so git grep finds it")
  assert.ok(!/^import .*fork\/society/m.test(source), "no import line at the top")
  for (const shared of ["const bots = []", "const humanMaps = new Set()", "const names = new Set(roster.map(bot => bot.name))"]) assert.ok(source.includes(shared), `runBots still has ${shared}`)
})

// Phase 1d: what the director, the exchanges and the performer newly rely on.

test("the hold: one marked statement in his town routine, after his errands and his fighting, before his three town roles", () => {
  const lines = source.split("\n")
  const holds = lines.filter(line => line.includes("townTalkHold"))
  assert.equal(holds.length, 1, "the hold is read in one place, and set nowhere in his files")
  const [hold] = holds
  assert.equal(hold.trim().split(" // Atelier: ")[0], "if (this.townTalkHold > now) return this.#pause(Math.min(400, this.townTalkHold - now), { fixed: true })",
    "one statement: wait while the hold's time lies ahead, in steps of 400 ms at most, so a hold that is lifted early is noticed at once and none outlasts its time")
  assert.match(hold, /\/\/ Atelier: /, "marked, so git grep finds it")
  assert.equal(lines[lines.indexOf(hold) + 1], "      if (role === \"buffer\") {", "right before the first of his town roles")
  // Where it sits in #soloTick: everything that must never be held has returned before it.
  const from = botClass.indexOf("\n    async #soloTick() {")
  const to = botClass.indexOf("\n    /** A battleground bot:", from)
  assert.ok(from > 0 && to > from, "his #soloTick is found")
  const body = botClass.slice(from, to)
  const order = [
    "const now = Date.now()",
    // Since his v0.11.0 the routine opens with an apprentice's training, the workshop and the market (bots/careers.mjs,
    // workshop.mjs, market.mjs), each returning before anything below while it has work.
    "train(this, now)",
    "if (workshopTick(this, now)) return this.#pause(1200)",
    "if (now >= this.foundingUntil && marketTick(this, now, {",
    "if (this.errand) return this.#errandTick(now)",
    "&& this.#startErrand(now)) return this.#pause(300)",
    "if (await this.#followRoute(homeZone.map, now)) return",
    "const role = ",
    "if (role === \"hunter\") {",
    "this.#chat(0.08)\n        return this.#pause(between(1000, 2200, this.random))\n      }\n",
    "townTalkHold",
    "if (role === \"buffer\") {",
    "if (role === \"sitter\") {",
    "// Atelier: Wanderer: strolls about its own district",
  ]
  let at = -1
  for (const step of order) {
    const next = body.indexOf(step, at + 1)
    assert.ok(next > at, `in his #soloTick, after what came before: ${step.split("\n")[0]}`)
    at = next
  }
  assert.equal(body.split("townTalkHold").length, 3, "the statement names the hold twice, and nothing else in the routine does")
  // His loop reaches #soloTick only for a bot with no guild order and no player in its party, and never for a dead one.
  const live = botClass.slice(botClass.indexOf("\n    async live() {"))
  for (const step of ["if (this.plan.role === \"battleground\") {", "} else if (this.guildOrder && this.guildId) {", "} else if (this.#withParty()) {", "if (this.dead && !inParty) {", "await this.#soloTick()"]) {
    assert.ok(live.includes(step), `his loop still has: ${step}`)
  }
  assert.ok(live.indexOf("} else if (this.#withParty()) {") < live.indexOf("await this.#soloTick()") && live.indexOf("if (this.dead && !inParty) {") < live.indexOf("await this.#soloTick()"))
  assert.match(botClass, /\n    #pause\(ms, \{ fixed = false \} = \{\}\) \{/, "his #pause takes a fixed time")
  assert.match(botClass, /const delay = Math\.max\(50, Math\.round\(ms \* scale\)\)/, "and waits at least 50 ms, so the hold's last wait can't spin")
})

test("his session still turns and emotes, and his facingDirection and emotes are what the performer expects", () => {
  assert.match(session, /\n {2}turn\(direction, headDirection = 0\) \{ return this\.#act\(\(\) => changeDirection\(direction, headDirection\)\) \}/)
  assert.match(session, /\n {2}emote\(id\) \{ return this\.#act\(\(\) => sendEmote\(id\)\) \}/)
  assert.match(botClass, /\n    #face\(targetPos\) \{\n      if \(!this\.position \|\| !targetPos\) return\n      if \(this\.position\.x === targetPos\.x && this\.position\.y === targetPos\.y\) return\n      this\.session\.turn\(facingDirection\(this\.position, targetPos\)\)\n    \}/, "the performer faces a cell the way his #face does")
  // The game's eight directions, counted from north round by the west: 0 north, 2 west, 4 south, 6 east.
  const from = { x: 10, y: 10 }
  assert.deepEqual([[10, 11], [9, 11], [9, 10], [9, 9], [10, 9], [11, 9], [11, 10], [11, 11]].map(([x, y]) => facingDirection(from, { x, y })), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.equal(facingDirection(from, { x: 13, y: 10 }), 6)
  assert.ok(Object.keys(emotes).length >= 10 && Object.values(emotes).every(id => Number.isInteger(id) && id >= 0), "his emotes are ids by name")
  for (const name of ["sweat", "ok", "smile", "think", "nod", "question", "surprise"]) assert.ok(Object.hasOwn(emotes, name), `the cards use his emote ${name}`)
  assert.ok((botClass.match(/this\.session\.emote\(emotes\.\w+\)/g) ?? []).length >= 5, "his own code emotes the same way")
})

test("what ends an exchange is still told the way the performer's listener reads it", () => {
  const events = readFileSync(path.join(root, "client", "map-events.mjs"), "utf8").replace(/\r\n/g, "\n")
  assert.match(events, /return \{ type: "partyInvite", partyId: /, "a party invite")
  assert.match(events, /return \{ type: "whisper", from: text\(/, "a whisper names who sent it")
  assert.match(botClass, /\n    #onWhisper\(event\) \{\n      if \(names\.has\(event\.from\)\) return/, "and his own code tells a roster bot's whisper by that name")
  assert.match(events, /return \{ type: "chat", id: data\.getUint32\(4, true\), text: /, "public chat names its speaker by id")
  assert.match(events, /return \{ type: "chat", self: true, text: /, "and the bot's own line is marked")
  assert.match(botClass, /case "chat":\n {10}if \(!event\.self\) this\.#onPublicChat\(event\)/)
  assert.match(botClass, /\n    #onPublicChat\(event\) \{\n      const speaker = this\.units\.get\(event\.id\)\n      if \(!speaker \|\| speaker\.kind !== 0 \|\| names\.has\(speaker\.name\)\) return\n      if \(!this\.position \|\| !speaker\.position \|\| distance\(this\.position, speaker\.position\) > 7\) return/,
    "he answers a player speaking within 7 cells, which is the reach that ends an exchange")
  assert.equal(replyReach, 7)
  assert.match(botClass, /if \(event\.target === this\.accountId && event\.source !== this\.accountId\) \{\n {12}this\.lastHitAt = now/, "an attack on the bot")
  assert.match(botClass, /case "vanish":\n {10}if \(event\.id === this\.accountId\) \{\n {12}if \(event\.reason === 1\) \{\n {14}this\.dead = true/, "a death is a vanish of the bot itself with reason 1")
  assert.match(botClass, /case "map":\n {10}this\.accountId = event\.accountId\n {10}this\.#onMapEntered\(event\.map, event\.position\)\n {10}break\n {8}case "changeMap":/, "a map change")
  assert.match(events, /type: "tradeRequest"/, "a trade request")
  assert.match(botClass, /case "tradeRequest": \{\n {10}const owner=this\.companion\?\.owner/, "which his own code answers at once, and takes only from the bot's hirer")
  assert.deepEqual([...interruptions].sort(), ["attack", "death", "mapChange", "partyInvite", "playerSpoke", "trade", "whisper"])
})

test("his routineRole still sends hunters, and anyone outside a town, to the hunting loop the hold doesn't reach", () => {
  assert.deepEqual([routineRole("wanderer", "prontera"), routineRole("sitter", "prontera"), routineRole("buffer", "prontera")], ["wanderer", "sitter", "buffer"])
  assert.equal(routineRole("hunter", "prontera"), "hunter", "a hunter passing through a town keeps hunting's loop, where the hold doesn't reach; only one resting there, which sits by itself, may be cast")
  // A visitor on a tour runs the town routine in the town it visits, which is why the hold reaches it without a second hook.
  assert.match(botClass, /zone: \{ map: visitMap, x: targetDistrict\.x, y: targetDistrict\.y, radius: targetDistrict\.radius \?\? 14 \},/, "a city tour's zone is the town visited")
  assert.match(botClass, /if \(this\.life\?\.goal === "rest" && !this\.errand && !this\.dead && !visibleMonsters\(this\.#combatContext\(now,this\.position\),10\)\.length\) \{\n {8}if\(!this\.sitting\)this\.session\.sit\(true\)\n {8}return this\.#pause\(3000\)/, "and a resting bot sits where it is until its rest is over")
  // What the observer's `visiting` and the census's spans read, and the order they rest on.
  assert.match(botClass, /until: now \+ between\(6 \* 60000, 12 \* 60000, this\.random\),/, "a tour says when it ends, in worldExplore.until")
  assert.match(botClass, /if\(zone\)this\.worldExplore=\{zone,until:this\.life\.goalUntil\}/, "and so does an explore trip, from the life goal's end")
  assert.match(botClass, /const zone=huntZones\.filter\(zone=>zone\.map!==this\.map/, "an explore trip goes to a hunting zone, never a town: a hunter-role bot is no visitor")
  const lifeSource = readFileSync(path.join(root, "server", "world", "life.mjs"), "utf8").replace(/\r\n/g, "\n")
  assert.match(lifeSource, /life\.goalUntil = now \+ 90000 \+ hash\(context\.name \+ String\(Math\.floor\(now\/120000\)\)\) % 180000/, "a life goal, a rest among them, lasts 90 to 270 seconds and says when it ends")
  const cleared = botClass.indexOf("if(this.worldExplore && now>=this.worldExplore.until)this.worldExplore=undefined")
  const travel = botClass.indexOf("if (this.position && !this.dead && this.map !== normalizeMapName(homeZone.map) && now >= this.homeUnreachableUntil) {")
  assert.ok(cleared > 0 && travel > cleared, "a tour that has run out is cleared before the travel block walks the bot home, at its next tick")
  assert.equal(routineRole("wanderer", "prt_fild08"), "hunter")
  assert.match(botClass, /routineRole\(this\.plan\.role, this\.map\)/, "his #soloTick picks the routine with it")
  assert.match(botClass, /const homeZone = this\.worldExplore\?\.zone \?\? this\.plan\.home \?\? /, "and a bot's home is its plan's")
})

test("Being noticed's sitting together (spec 02, phase 2g): his session still sits and stands, a walk stands a seated bot first, and posture reaches units", () => {
  assert.match(session, /\n {2}sit\(sitting\) \{ return this\.#act\(\(\) => requestAction\(0, sitting \? act\.sit : act\.stand\)\) \}/, "session.sit(true) sits, session.sit(false) stands")
  assert.match(botClass, /\n {6}if \(this\.sitting\) \{\n {8}this\.session\.sit\(false\)\n {8}return true\n {6}\}/, "#walkToward stands a seated bot up before it walks, so an errand never leaves one stuck seated")
  assert.match(botClass, /case "posture":\n {10}if \(event\.id === this\.accountId\) this\.sitting = event\.sitting\n {10}else \{\n {12}const unit = this\.units\.get\(event\.id\)\n {12}if \(unit\) unit\.sitting = event\.sitting/, "his #event keeps the bot's and each unit's sitting, which the pass reads")
})

test("Being noticed (phase 2g): his town routine still picks a town Priest and a sitter the way the observer reads them", () => {
  assert.match(botClass, /const role = this\.life\?\.goal==="help" && this\.job\.archetype==="support" && townZones\.some\(zone=>zone\.map===this\.map\) \? "buffer" : routineRole\(this\.plan\.role, this\.map\)/, "a support bot helping in a town runs the buffer routine")
  // A sitter waits in a pause after its walk, then sits in a loop that never checks the hold: the add-on never sits one.
  assert.match(botClass, /this\.session\.sit\(true\)\n {8}const end = Date\.now\(\) \+ between\(2 \* 60000, 6 \* 60000, this\.random\)\n {8}while \(!stopping && !this\.#withParty\(\) && Date\.now\(\) < end && !this\.session\.idle && !this\.buffOrders\.length\) \{/, "a sitter's seated loop")
})
