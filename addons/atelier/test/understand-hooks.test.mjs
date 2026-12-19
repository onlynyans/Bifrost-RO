// @ts-check
// Being understood (spec 02, "The hooks" and "Seam tests"): the three marked lines in his chat handlers, and what of
// his code the slice relies on. Each hook is one statement, marked, that calls an optional property only the fork's
// observer sets, so with the fork's folders gone the call gives undefined and his handler runs as his; each sits
// after the guards the spec names. The seams: the events as his decoder gives them, the party invite and hiring
// conditions the party answer works out again, the travel graph rebuilt in place, his social reply and memory
// greeting the whisper hint asks, and his session's whisper and party speech the performer uses.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { readBuffRequest } from "../../../server/bots/buffs.mjs"
import { socialReply } from "../../../server/bots/social.mjs"
import { memoryGreeting } from "../../../server/world/life.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const source = readFileSync(path.join(root, "server", "bots.mjs"), "utf8")
const lines = source.split("\n")
/** The body of one of his methods, from its first line to the next method at the same depth. @param {string} name */
function method(name) {
  const start = lines.findIndex(line => line.startsWith(`    ${name}(`))
  assert.ok(start >= 0, `${name} is still a method of his Bot`)
  const end = lines.findIndex((line, index) => index > start && /^ {4}(?:#|async |get |set )?[A-Za-z_#][\w]*\(.*\) \{$/.test(line))
  return lines.slice(start, end)
}

test("three hooks, one in each chat handler: each one marked statement that fails open", () => {
  const hooks = lines.filter(line => line.includes("this.understand"))
  assert.equal(hooks.length, 3, "whisper, public and party chat")
  for (const hook of hooks) {
    assert.match(hook, /^ {6}if \(this\.understand\?\.\("(?:whisper|public|party)", event(?:, speaker)?\)\) return \/\/ Atelier: Being understood \(spec 02\) /)
    assert.equal(hook.split(" // Atelier:")[0].split(";").length, 1, "one statement")
  }
  // Only the fork's observer sets the property: no file of his does, so without the fork it is never there.
  const his = ["server", "scripts", "client"].flatMap(folder => filesIn(path.join(root, folder))).filter(file => !file.includes(`${path.sep}fork${path.sep}`))
  for (const file of his) assert.ok(!/\.understand\s*=[^=]/.test(readFileSync(file, "utf8")), `${path.relative(root, file)} sets understand`)
  assert.match(readFileSync(path.join(root, "addons", "atelier", "server", "society", "observe.mjs"), "utf8"), /bot\.understand = notes\.understand/)
})

/** Every .mjs file under a folder. @param {string} folder @returns {string[]} */
function filesIn(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const location = path.join(folder, entry.name)
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : filesIn(location)
    return entry.name.endsWith(".mjs") ? [location] : []
  })
}

test("the whisper hook sits after his party leader's commands and his help reply, before his fallback", () => {
  const body = method("#onWhisper")
  const at = body.findIndex(line => line.includes("this.understand"))
  assert.ok(at > body.findIndex(line => line.includes("this.#handleCommand(cmd, event.from, true)")), "after the leader's commands")
  assert.ok(at > body.findIndex(line => line.includes("lines.helpReply")), "after his help reply")
  assert.ok(at < body.findIndex(line => line.includes("const fallback")), "before his fallback")
  assert.ok(body.findIndex(line => line.includes("names.has(event.from)")) < at, "after his roster-bot guard")
})

test("the public hook sits after his speaker and distance guards, before his 35% roll", () => {
  const body = method("#onPublicChat")
  const at = body.findIndex(line => line.includes("this.understand"))
  const guard = body.findIndex(line => line.includes("distance(this.position, speaker.position) > 7"))
  const orders = body.findIndex(line => line.includes("if (this.#onBuffRequest(event, speaker)) return"))
  const party = body.findIndex(line => line.includes("if (this.#withParty()) return"))
  assert.ok(guard >= 0)
  assert.equal(orders, guard + 1, "his buff requests come right after his 7-cell guard")
  assert.equal(at, orders + 1, "and the hook right after them, so a buff asked for is cast, not talked about")
  // Atelier's greetings (2026-12-18) moved his party check from his buff line to right after the hook: a bot in a party
  // with a player reaches the hook, where Being understood takes only greetings from it (observe.mjs `around` leaves
  // such bots out of every other answer), and stops there as before for everything else.
  assert.equal(party, at + 1, "his party check right after the hook")
  for (const line of [body[orders], body[party]]) assert.match(line, /\/\/ Atelier: changes Bifrost's behaviour \(greetings, 2026-12-18\)/)
  assert.ok(at < body.findIndex(line => line.includes("this.random() > 0.35")), "before his roll")
  assert.ok(source.includes("if (!event.self) this.#onPublicChat(event)"))
})

test("the party hook sits after his leader's commands, before his AI", () => {
  const body = method("#onPartyChat")
  const at = body.findIndex(line => line.includes("this.understand"))
  assert.ok(at > body.findIndex(line => line.includes("this.#handleCommand(cmd, sender?.name)")))
  assert.equal(at, body.findIndex(line => line.includes("if (!llmConfig.enabled) return")) - 1, "right before his AI check")
})

test("his buff requests come before every hook, so his bots cast what players ask for (spec 02 rule 3)", () => {
  // Party chat: his buff command, anyone in the party may give it, before the hook.
  const party = method("#onPartyChat")
  const partyHook = party.findIndex(line => line.includes("this.understand"))
  assert.ok(party.findIndex(line => line.includes('cmd.action === "buff" || event.accountId === this.#partyLeader()?.accountId')) < partyHook)
  // A whisper: a party member's request as a command, anyone else's through his stranger's reply, both before the hook.
  const whisper = method("#onWhisper")
  const whisperHook = whisper.findIndex(line => line.includes("this.understand"))
  assert.ok(whisper.findIndex(line => line.includes('cmd?.action === "buff"') && line.includes("const member")) < whisperHook)
  assert.ok(whisper.findIndex(line => line.includes("this.#helpWhisperer(readBuffRequest(event.text, names), asker)")) < whisperHook)
  // In public his #onBuffRequest, pinned above, comes first; it returns false only when no bot near can cast it.
})

test("a question about having a buff: his reading takes the ones a player means as a request; the rest stay Being understood's", () => {
  // "do you have blessing?" and "anyone got agi?" are how players ask for a buff, and his reading casts them before
  // the hook; Being understood answers them only in public when no bot near can cast what was named. The wordings he
  // doesn't read as a request reach the hook and get Being understood's answer from the bot's skills.
  for (const text of ["do you have blessing?", "anyone got agi?", "you got kyrie?"]) assert.ok(readBuffRequest(text), text)
  for (const text of ["do you know blessing?", "who has blessing?", "does anyone have agi?"]) assert.equal(readBuffRequest(text), undefined, text)
})

test("the patch surface in server/bots.mjs: three hook lines and the changed start line", () => {
  const marked = lines.filter(line => line.includes("Being understood (spec 02)"))
  assert.equal(marked.length, 4)
  assert.equal(marked.filter(line => line.includes("society.start(")).length, 1)
})

test("the events as his decoder gives them: a whisper's name and text, public chat's unit, party chat's account", () => {
  const decoder = readFileSync(path.join(root, "client", "map-events.mjs"), "utf8")
  assert.match(decoder, /return \{ type: "whisper", from: text\(bytes, 8, 32\), text: text\(bytes, 33\) \}/)
  assert.match(decoder, /return \{ type: "chat", id: data\.getUint32\(4, true\), text: text\(bytes, 8\) \}/)
  assert.match(decoder, /return \{ type: "partyChat", accountId: data\.getUint32\(4, true\), text: text\(bytes, 8\) \}/)
})

test("the party answer's conditions are his: a battleground bot refuses, a party led by an online player is kept, a hirer's rule", () => {
  const invite = method("#onPartyInvite").join("\n")
  assert.match(invite, /if \(this\.plan\.role === "battleground"\) \{\s*this\.session\.partyReply\(event\.partyId, false\)/)
  assert.match(invite, /if \(leader && leader\.online && !names\.has\(leader\.name\)\) \{\s*this\.session\.partyReply\(event\.partyId, false\)/)
  const pulse = method("worldPulse").join("\n")
  assert.match(pulse, /if\(companion\?\.benched && this\.party/, "a benched companion leaves a party")
  assert.match(pulse, /companion\?\.owner && actualLeader && !names\.has\(actualLeader\.name\) && actualLeader\.accountId!==companion\.owner\.accountId/, "a hired one leaves a party its hirer doesn't lead")
  const leader = method("#partyLeader").join("\n")
  assert.match(leader, /members\.find\(m => m\.leader && !names\.has\(m\.name\)\)\s*\?\? members\.find\(m => !names\.has\(m\.name\) && m\.online\)\s*\?\? members\.find\(m => m\.leader\)/)
})

test("his travel graph is rebuilt in place when the map mods change, so the graph the slice holds stays the live one", () => {
  const at = lines.findIndex(line => line.includes("const updateTopology = mods => {"))
  const body = lines.slice(at, at + 14).join("\n")
  assert.match(body, /travelGraph\.clear\(\)\s*for\(const \[key,value\] of graph\)travelGraph\.set\(key,value\)/)
  assert.ok(source.includes("const travelGraph = buildTravelGraph(worldWarps)"))
})

test("his social reply and memory greeting, which the whisper hint asks, and his session's whisper and party speech", () => {
  assert.equal(socialReply("the weather is strange today", "Mira", "Priest", () => 0), undefined)
  assert.ok(socialReply("hello", "Mira", "Priest", () => 0))
  // His greeting reads a life's relationships since v0.11.0 (a rival, a friend from an expedition); a bot's life always has them.
  assert.equal(memoryGreeting({ memories: [], relationships: {} }, "Tester"), undefined)
  assert.match(method("#onWhisper").join("\n"), /const fallback = \(\) => \(this\.life && memoryGreeting\(this\.life, event\.from\)\) \|\| socialReply\(event\.text, this\.plan\.name, this\.plan\.job, this\.random\)/)
  assert.ok(lines.some(line => line.startsWith("    partySay(text) {")))
  assert.ok(source.includes("this.session.whisper(event.from, "), "his session still whispers")
})
