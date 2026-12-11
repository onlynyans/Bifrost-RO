// @ts-check
// The removal test (CONVENTIONS §1, "The fork is an add-on"): with the fork's folders gone, the owner's game loads,
// plans and builds as his own, and his tests pass. Each check runs Node with scripts/fork/without-fork.mjs, which
// makes every import of server/fork/ and scripts/fork/ fail as a missing file does ("gone"), or makes the fork's
// entry throw while it loads ("broken"). The fork's own value is then the fork's function applied to his: so his
// value is what the fork starts from, and nothing of the fork is left in it.
//
// What this cannot see: the fork's direct edits to his files that are not hooks (town pacing, the Undead Heal, Myu's
// dozen, the path-finding fix, the second world's ports) still run under it; and nothing live (the game server,
// bots signed in, the browser) is started.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"
import { planRoster } from "../../bots/builds.mjs"
import { cityDistricts } from "../../bots/cities.mjs"
import { botNames, homeLayout, townZones } from "../../bots/world.mjs"
import { MAX_BOT_COUNT } from "../../bots/scale.mjs"
import { itemTranslations } from "../../locale/item-translations.mjs"
import { readItemInfo } from "../../locale/items.mjs"
import { withForkItemTranslations } from "../locale/items.mjs"
import { maxBots } from "../roster.mjs"
import { forkHomeLayout, withForkDistricts, withForkTowns } from "../towns.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const hook = pathToFileURL(path.join(root, "scripts", "fork", "without-fork.mjs")).href

/**
 * Runs Node in `mode` with the fork hidden.
 * @param {"gone" | "broken" | "inner"} mode
 * @param {string[]} args
 */
function without(mode, args) {
  const run = spawnSync(process.execPath, ["--import", hook, ...args], {
    cwd: root, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true,
    env: { ...process.env, BIFROST_WITHOUT_FORK: mode, NODE_TEST_CONTEXT: undefined },
  })
  return { status: run.status, stdout: run.stdout ?? "", stderr: `${run.stderr ?? ""}${run.error?.message ?? ""}` }
}

// A world the fork planned and saved, for the owner's code to plan again.
const scratch = mkdtempSync(path.join(tmpdir(), "bifrost-removal-"))
const savedFile = path.join(scratch, "bots.json")
const saved = planRoster(300).map(bot => ({ ...bot, ready: true }))
writeFileSync(savedFile, JSON.stringify(saved))
const probes = Object.fromEntries((/** @type {const} */ (["gone", "broken", "inner"])).map(mode => {
  const run = without(mode, [path.join("scripts", "fork", "removal-probe.mjs"), savedFile])
  return [mode, run]
}))
// The same probe with the fork present and its more-classes switch off (no settings file is read in a probe).
const present = spawnSync(process.execPath, [path.join("scripts", "fork", "removal-probe.mjs"), savedFile], {
  cwd: root, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true, env: { ...process.env, NODE_TEST_CONTEXT: undefined },
})
rmSync(scratch, { recursive: true, force: true })
const removed = JSON.parse(probes.gone.stdout || "{}")

// His files that load the fork's entry and say so when it fails: each says it once.
const loaders = ["server/bots", "server/locale"].flatMap(folder => readdirSync(path.join(root, folder)).filter(name => name.endsWith(".mjs")).map(name => path.join(root, folder, name)))
  .filter(file => /fork\/upstream\.mjs.*console\.warn/.test(readFileSync(file, "utf8")))
const warnings = (/** @type {string} */ stderr) => stderr.split(/\r?\n/).filter(line => line.startsWith("Bifrost fork: off"))

test("without the fork, the owner's modules load and say nothing; a broken fork is turned off with one line from each file", () => {
  assert.equal(loaders.length, 7, "world, cities, builds, scale, item-translations, items, build")
  assert.equal(probes.gone.status, 0, probes.gone.stderr)
  assert.deepEqual(warnings(probes.gone.stderr), [], "a removed fork is not reported as broken")
  assert.equal(probes.broken.status, 0, probes.broken.stderr)
  const broken = warnings(probes.broken.stderr)
  assert.equal(broken.length, loaders.length, probes.broken.stderr)
  for (const line of broken) assert.match(line, /^Bifrost fork: off \(a broken fork \(the removal test\)\)$/)
  // A broken fork gives exactly what a removed one does.
  assert.deepEqual(JSON.parse(probes.broken.stdout), removed)
})

test("a fork whose entry is there but one of its files is missing says so in each file, and gives what a removed one does", () => {
  assert.equal(probes.inner.status, 0, probes.inner.stderr)
  const lines = warnings(probes.inner.stderr)
  assert.equal(lines.length, loaders.length, probes.inner.stderr)
  for (const line of lines) assert.match(line, /^Bifrost fork: off \(Cannot find module '[^']*\/server\/fork\/(?!upstream\.mjs)[^']+'/)
  assert.deepEqual(JSON.parse(probes.inner.stdout), removed)
})

test("without the fork, his lists are his: the fork's own are its functions applied to them", () => {
  assert.equal(homeLayout, forkHomeLayout(removed.homeLayout))
  assert.deepEqual(townZones, withForkTowns(removed.townZones))
  assert.ok(!removed.townZones.some(zone => "extra" in zone || "weight" in zone), "no spot of the fork's")
  assert.deepEqual(cityDistricts, withForkDistricts(structuredClone(removed.cityDistricts)))
  assert.ok(!removed.cityDistricts.prontera.some(district => district.name === "South Avenue"))
  assert.ok(removed.botNames.length < botNames.length && removed.botNames.every((name, index) => botNames[index] === name), "his names, the start of the fork's")
  assert.equal(MAX_BOT_COUNT, maxBots)
  assert.ok(removed.maxBots < maxBots, `his limit (${removed.maxBots})`)
  const his = new Map(removed.itemTranslations.map(([id, lines]) => [id, new Map(lines)]))
  assert.deepEqual(withForkItemTranslations(his), itemTranslations)
})

test("without the fork, item text follows his rule: his translation replaces the installed line", () => {
  const table = Buffer.from('tbl = { [1864] = { identifiedDescriptionName = { "Installed English" } }, [1865] = { identifiedDescriptionName = { "?? ??? 5% ??." } } }')
  const present = Object.fromEntries([...readItemInfo(table)].map(([id, entry]) => [id, entry.description]))
  assert.deepEqual(present[1864], ["Installed English"], "with the fork, an English line stays")
  assert.deepEqual(removed.itemText[1864], [itemTranslations.get(1864)?.get(0)])
})

test("without the fork, a new world is planned on his towns, names and layout", () => {
  const towns = new Set(removed.townZones.map(zone => `${zone.map}:${zone.x}:${zone.y}`))
  const forkOnly = townZones.filter(zone => !towns.has(`${zone.map}:${zone.x}:${zone.y}`)).map(zone => `${zone.map}:${zone.x}:${zone.y}`)
  assert.ok(forkOnly.length > 0)
  const names = new Set(removed.botNames)
  assert.equal(removed.roster.length, 1000)
  for (const bot of removed.roster) {
    assert.equal(bot.layout, removed.homeLayout)
    assert.ok(names.has(bot.name), `${bot.name} is one of his names`)
    assert.ok(!forkOnly.includes(`${bot.home.map}:${bot.home.x}:${bot.home.y}`), `${bot.name} lives at one of the fork's spots`)
  }
})

test("without the fork, a world the fork saved is planned again on his layout, each bot keeping its account, name, job and role", () => {
  assert.equal(removed.replanned.length, saved.length)
  removed.replanned.forEach((bot, index) => {
    const before = saved[index]
    assert.deepEqual([bot.username, bot.name, bot.job, bot.role, bot.sex], [before.username, before.name, before.job, before.role, before.sex])
    assert.equal(bot.layout, removed.homeLayout)
    if (bot.home.map !== before.home.map) assert.equal(bot.relocate, true, `${bot.name} moves, so it is set up again`)
  })
})

test("without the fork, `npm start` loads (host --help), and his server tests pass", () => {
  for (const mode of /** @type {const} */ (["gone", "broken"])) {
    const help = without(mode, [path.join("scripts", "host.mjs"), "--help"])
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /1 to 1000;/, `${mode}: his bot limit in the help`)
  }
  const his = readdirSync(path.join(root, "server", "test")).filter(name => name.endsWith(".test.mjs")).map(name => path.join("server", "test", name))
  assert.ok(his.length > 30 && !his.some(name => path.basename(name).startsWith("fork-")))
  const run = without("gone", ["--test", "--test-reporter=spec", ...his])
  assert.equal(run.status, 0, `his tests fail without the fork:\n${run.stdout.split("\n").filter(line => /^✖|not ok|Error/.test(line)).slice(0, 40).join("\n")}${run.stderr}`)
  assert.match(run.stdout, /ℹ fail 0/)
})

test("his type check never reaches the fork's files, so deleting them cannot break it", () => {
  const compiler = path.join(root, "node_modules", "typescript", "bin", "tsc")
  const run = spawnSync(process.execPath, [compiler, "--noEmit", "--listFiles", "-p", "tsconfig.json"], { cwd: root, encoding: "utf8", windowsHide: true })
  assert.equal(run.status, 0, run.stdout)
  const files = run.stdout.split(/\r?\n/).map(line => line.replaceAll("\\", "/"))
  assert.ok(files.some(file => file.endsWith("/server/bots/world.mjs")), "his list is checked")
  assert.deepEqual(files.filter(file => file.includes("/server/fork/") || file.includes("/scripts/fork/")), [])
})

test("more classes (phase A): with the fork present and its switch off, his jobs, line-up and decisions are his own", () => {
  assert.equal(present.status, 0, present.stderr)
  const withFork = JSON.parse(present.stdout)
  assert.equal(removed.jobs.length, 22)
  assert.deepEqual(withFork.jobs, removed.jobs)
  assert.deepEqual(withFork.battlegroundGroups, removed.battlegroundGroups)
  assert.deepEqual(withFork.decisions, removed.decisions)
  assert.ok(removed.decisions.every((/** @type {any[]} */ [, action]) => action), "every job decides something in the probe's fight")
})

test("more classes (phase A): without the fork, a Whitesmith saved in his roster as a Blacksmith is provisioned with his own class ids", () => {
  const his = new Set(removed.jobs.map((/** @type {[string, number]} */ [, id]) => id))
  assert.deepEqual(removed.provisionedClasses, [10], "the Blacksmith's class, 10, not the Whitesmith's 4011")
  assert.ok(removed.provisionedClasses.every((/** @type {number} */ id) => his.has(id)))
})

test("Being understood's three chat hooks: without the fork nothing sets the property, so each hook's call gives undefined and his handler goes on", () => {
  const hooks = readFileSync(path.join(root, "server", "bots.mjs"), "utf8").split(/\r?\n/).filter(line => line.includes("this.understand"))
  assert.equal(hooks.length, 3, "whisper, public and party chat")
  for (const hook of hooks) {
    const found = /^\s*if \((.*)\) return \/\/ Bifrost fork:/.exec(hook)
    if (!found) throw new assert.AssertionError({ message: `not one marked if-statement: ${hook}` })
    // The hook's own condition, run on a bot as his code makes one (no property) and as the fork's observer leaves one.
    const condition = /** @type {(this: any, event: unknown, speaker: unknown) => boolean} */ (new Function("event", "speaker", `return Boolean(${found[1]})`))
    assert.equal(condition.call({}, { text: "what level are you" }, {}), false, "no fork: his reply runs")
    assert.equal(condition.call({ understand: () => false }, {}, {}), false, "the fork leaves it: his reply runs")
    assert.equal(condition.call({ understand: () => true }, {}, {}), true, "the fork took it")
  }
})
