// @ts-check
// The Population Engine add-on's Node side (addons/population-engine/server/population.mjs): its build switches, the image label they give, and
// shells joining the bots' names so no bot takes one for a human. Plus the add-on folder itself: the patch leaves out
// what would break Bifrost, and the Dockerfile and start script reach the mod only through the switch.
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { imageSource, isShellId, populationSettings, shellIds, shellNoter } from "../server/population.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const addon = path.join(root, "rathena", "addons", "population-engine")

test("shell ids are the mod's reserved range and nothing else", () => {
  assert.equal(isShellId(shellIds.from), true)
  assert.equal(isShellId(shellIds.to - 1), true)
  assert.equal(isShellId(shellIds.to), false)
  assert.equal(isShellId(2000001), false)
  assert.equal(isShellId(110000000), false, "NPC ids start at 110,000,000")
  assert.equal(isShellId("95000001"), false)
  const patch = readFileSync(path.join(addon, "population-engine.patch"), "utf8")
  assert.match(patch, new RegExp(`POPULATION_ENGINE_ACCOUNT_ID_BASE ${shellIds.from}\\b`))
  assert.match(patch, new RegExp(`POPULATION_ENGINE_ACCOUNT_ID_END ${shellIds.to}\\b`))
})

test("shells seen in sight, by name, or in a party join the names; players and bots do not change", () => {
  const names = new Set(["Bot One"])
  const note = shellNoter(names)
  note({ type: "entity", id: 95000010, name: "Aldric" })
  note({ type: "name", id: 95000011, name: "Brena" })
  note({ type: "party", members: [{ accountId: 95000012, name: "Corvin" }, { accountId: 2000005, name: "A Human" }] })
  note({ type: "partyMember", member: { accountId: 95000013, name: "Dalla" } })
  note({ type: "entity", id: 2000006, name: "Another Human" })
  note({ type: "entity", id: 95000014, name: "" })
  note({ type: "chat", id: 95000015, text: "hello" })
  assert.deepEqual([...names].sort(), ["Aldric", "Bot One", "Brena", "Corvin", "Dalla"])
})

test("the switches are read as Compose reads them, and only on changes the image label", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bifrost-population-"))
  try {
    assert.deepEqual(populationSettings({ root: dir, env: {} }), { population: "off", ruleset: "pre-re" })
    writeFileSync(path.join(dir, ".env"), "COMPOSE_PROJECT_NAME=bifrost-test\nBIFROST_POPULATION = \"on\"\r\n")
    assert.deepEqual(populationSettings({ root: dir, env: {} }), { population: "on", ruleset: "pre-re" })
    assert.deepEqual(populationSettings({ root: dir, env: { BIFROST_POPULATION: "off" } }), { population: "off", ruleset: "pre-re" }, "the environment wins over .env")
    assert.throws(() => populationSettings({ root: dir, env: { BIFROST_POPULATION: "maybe" } }), /on or off/)
    assert.throws(() => populationSettings({ root: dir, env: { BIFROST_RULESET: "re" } }), /Pre-Renewal only/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.equal(imageSource("abc123", { population: "off", ruleset: "pre-re" }), "abc123")
  assert.equal(imageSource("abc123", { population: "on", ruleset: "pre-re" }), "abc123-population-pre-re")
})

test("the patch leaves out the mod's packet version, its server's import files and its Renewal stats", () => {
  const patch = readFileSync(path.join(addon, "population-engine.patch"), "utf8")
  const files = [...patch.matchAll(/^diff --git a\/(\S+)/gm)].map(match => match[1])
  assert.ok(files.includes("src/map/population_engine.cpp"))
  assert.ok(!files.includes("src/custom/defines_pre.hpp"), "PACKETVER 20250716 would override Bifrost's 20220406")
  assert.equal(files.filter(file => /^(db|conf)\/import\/|^conf\/msg_conf\/import\//.test(file)).length, 0)
  assert.doesNotMatch(patch, /^\+#define PACKETVER/m)
  const tree = (/** @type {string} */ rel) => readFileSync(path.join(root, rel), "utf8")
  // The patch's header names the RATHENA_REF it was cut against; a moved pin needs a new cut (cut.sh).
  const ref = /^ARG RATHENA_REF=(\w+)/m.exec(tree("rathena/Dockerfile"))?.[1]
  assert.ok(ref && patch.split("\n", 3).join("\n").includes(`Base: rAthena ${ref}`), "re-cut the patch: rathena/addons/population-engine/cut.sh")
})

test("the Dockerfile builds the mod in only when the switch is on, and start.sh runs its part only when built in", () => {
  const dockerfile = readFileSync(path.join(root, "rathena", "Dockerfile"), "utf8").replaceAll("\r\n", "\n")
  assert.match(dockerfile, /ARG BIFROST_POPULATION=off/)
  assert.match(dockerfile, /on\) sed -i .s\/\\r\$\/\/. \/tmp\/population-engine\/install\.sh && bash \/tmp\/population-engine\/install\.sh "\$BIFROST_RULESET"/, "install.sh runs with Windows line endings stripped")
  // The mod must be in the source before rAthena compiles.
  assert.ok(dockerfile.indexOf("install.sh") < dockerfile.indexOf("make -j"))
  const start = readFileSync(path.join(root, "rathena", "start.sh"), "utf8").replaceAll("\r\n", "\n")
  assert.match(start, /if \[ -f conf\/population_engine\/start\.sh \]; then\n\s+source conf\/population_engine\/start\.sh/)
  // After battle_conf.txt is written, which the add-on's start.sh appends to.
  assert.ok(start.indexOf("cat > conf/import/battle_conf.txt") < start.indexOf("conf/population_engine/start.sh"))
  const compose = readFileSync(path.join(root, "compose.yml"), "utf8")
  assert.match(compose, /BIFROST_POPULATION: "\$\{BIFROST_POPULATION:-off\}"/)
})
