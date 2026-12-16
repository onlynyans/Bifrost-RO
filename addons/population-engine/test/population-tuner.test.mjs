// @ts-check
// The Population Engine tuner (addons/population-engine/admin/population-actions.mjs) with a fake docker: its checks, the file it writes
// for start.sh, that saving restarts the game server only when it was built with the mod, that a host start syncs
// only a differing file, and that every other admin call still reaches the upstream's function. The page's files are
// served by the fork's page list and linked from his admin page only through a marked line.
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { checkSettings, createPopulationActions, defaults, formatConf, syncPopulation, withPopulation } from "../admin/population-actions.mjs"
import { pages } from "../admin/population-pages.mjs"

const root = path.resolve(import.meta.dirname, "../../..")

/** A fake `docker compose` for a game container that is built with the mod (or not) and holds `conf`. */
function fakeCompose({ built = true, conf = "" } = {}) {
  /** @type {string[][]} */
  const calls = []
  const state = { conf }
  const compose = (/** @type {string[]} */ args, /** @type {string} */ input = "") => {
    calls.push(args)
    if (args[0] === "exec" && args.at(-1)?.startsWith("test -f")) return { status: 0, stdout: `${built ? "built\n" : ""}---\n${state.conf}`, stderr: "" }
    if (args[0] === "exec" && args.at(-1)?.includes("cat >")) { state.conf = input; return { status: 0, stdout: "", stderr: "" } }
    if (args[0] === "restart") return { status: 0, stdout: "", stderr: "" }
    return { status: 1, stdout: "", stderr: "unexpected" }
  }
  return { compose, calls, state }
}

const scratch = () => mkdtempSync(path.join(tmpdir(), "bifrost-pe-tuner-"))

test("settings are checked whole: limits, kinds and unknown keys all refuse, with every reason", () => {
  assert.deepEqual(checkSettings({}).settings, defaults)
  assert.deepEqual(checkSettings({ count: 2500, shops: false }).problems, [])
  const { problems } = checkSettings({ count: 0, pricePercent: 20.5, shops: "yes", bogus: 1 })
  assert.equal(problems.length, 4)
  assert.match(problems.join("\n"), /Shells at most: a whole number from 1 to 30000/)
  assert.match(problems.join("\n"), /bogus: not a setting/)
})

test("the file for start.sh names every setting as key=value, switches as on or off", () => {
  const conf = formatConf({ ...defaults, count: 2000, dungeonGear: true })
  assert.match(conf, /^count=2000$/m)
  assert.match(conf, /^shops=on$/m)
  assert.match(conf, /^shop_count=18$/m)
  assert.match(conf, /^price_percent=200$/m)
  assert.match(conf, /^stock_max=50$/m)
  assert.match(conf, /^dungeon_gear=on$/m)
  assert.match(conf, /^chatter=on$/m)
  // start.sh reads these keys, and keeps the same defaults.
  const start = readFileSync(path.join(root, "rathena", "addons", "population-engine", "start.sh"), "utf8")
  for (const [key, fallback] of [["count", null], ["shops", "on"], ["shop_count", "18"], ["price_percent", "200"], ["stock_max", "50"], ["dungeon_gear", "off"], ["chatter", "on"]]) {
    assert.match(start, new RegExp(`population_setting ${key} ${fallback ?? ""}`), `start.sh reads ${key}`)
  }
})

test("saving writes the settings, puts them in the container and restarts it; a server without the mod refuses", async () => {
  const dir = scratch()
  try {
    const built = fakeCompose()
    const actions = createPopulationActions(dir, { compose: built.compose })
    const reply = await actions.run({ action: "population.save", settings: { count: 1500, chatter: false } })
    assert.equal(reply.saved?.count, 1500)
    assert.match(built.state.conf, /^count=1500$/m)
    assert.match(built.state.conf, /^chatter=off$/m)
    assert.ok(built.calls.some(args => args[0] === "restart"))
    assert.equal(JSON.parse(readFileSync(path.join(dir, ".bifrost", "population.json"), "utf8")).count, 1500)
    const status = await actions.run({ action: "population.status" })
    assert.equal(status.built, true)
    assert.equal(status.settings?.count, 1500)

    const without = fakeCompose({ built: false })
    await assert.rejects(createPopulationActions(dir, { compose: without.compose }).run({ action: "population.save", settings: { count: 10 } }), /built without the Population Engine/)
    assert.ok(!without.calls.some(args => args[0] === "restart"), "no restart for a server without the mod")
    await assert.rejects(actions.run({ action: "population.save", settings: { count: 99999 } }), /from 1 to 30000/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a host start syncs only when settings were saved, the server has the mod, and its copy differs", async () => {
  const dir = scratch()
  try {
    const none = fakeCompose()
    assert.deepEqual(await syncPopulation({ root: dir, compose: none.compose }), { changed: false })
    assert.equal(none.calls.length, 0, "a host that never saved settings changes nothing")
    mkdirSync(path.join(dir, ".bifrost"), { recursive: true })
    writeFileSync(path.join(dir, ".bifrost", "population.json"), JSON.stringify({ ...defaults, count: 700 }))
    const fresh = fakeCompose()
    assert.deepEqual(await syncPopulation({ root: dir, compose: fresh.compose }), { changed: true })
    assert.ok(fresh.calls.some(args => args[0] === "restart"))
    const same = fakeCompose({ conf: fresh.state.conf })
    assert.deepEqual(await syncPopulation({ root: dir, compose: same.compose }), { changed: false })
    assert.ok(!same.calls.some(args => args[0] === "restart"))
    const without = fakeCompose({ built: false })
    assert.deepEqual(await syncPopulation({ root: dir, compose: without.compose }), { changed: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the page's actions are answered here and everything else reaches the upstream's world.admin", async () => {
  /** @type {unknown[]} */
  const reached = []
  const world = { admin: (/** @type {string} */ method, /** @type {unknown} */ input) => { reached.push([method, input]); return "his" } }
  const { compose } = fakeCompose()
  withPopulation(world, { root: scratch(), compose })
  assert.equal(world.admin("POST", { action: "studio.save" }), "his")
  assert.equal(world.admin("GET", {}), "his")
  assert.equal(reached.length, 2)
  const status = await world.admin("POST", { action: "population.status" })
  assert.equal(/** @type {any} */ (status).built, true)
  assert.equal(reached.length, 2)
})

test("the page is served from the fork's folder and linked from his admin page by one marked line", () => {
  assert.deepEqual(Object.keys(pages), ["/population.html", "/population.js"])
  for (const file of Object.values(pages)) assert.ok(existsSync(path.join(root, "server", "admin-ui", file)), `${file} is where the admin server looks for it`)
  const hook = readFileSync(path.join(root, "server", "admin.mjs"), "utf8").split(/\r?\n/).filter(line => line.includes("population-pages.mjs"))
  assert.equal(hook.length, 1, "one marked line in his admin server adds the list, and fails open")
  assert.match(hook[0], /^\s*Object\.assign\(fileMap, await import\(.*\)\.then\(\w+ => \w+\.pages, \(\) => \(\{\}\)\)\) \/\/ Atelier: /)
  const admin = readFileSync(path.join(root, "server", "admin-ui", "admin.js"), "utf8").split(/\r?\n/).filter(line => line.includes("/population.html"))
  assert.equal(admin.length, 1)
  assert.match(admin[0], /\/\/ Atelier: /)
  assert.match(admin[0], /method: "HEAD"/, "the link shows only when the fork serves the page")
})
