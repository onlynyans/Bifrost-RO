// @ts-check
// Bifrost fork, bot classes: the zeny refill at each start of the bot process (server/fork/zeny.mjs) and its hook in
// server/bots.mjs, run as written under each state of the fork.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"
import { purse, readSwitch, refill, refillStatement, writeSwitch } from "../zeny.mjs"

const root = path.resolve(import.meta.dirname, "..", "..", "..")
const tempRoot = () => mkdtempSync(path.join(os.tmpdir(), "fork-zeny-"))

test("the refill is off by default, and on it sets signed-out bots below 5,000,000 back to it in one statement", async () => {
  const dir = tempRoot()
  try {
    /** @type {string[]} */
    const sent = []
    const database = (/** @type {string} */ statement) => sent.push(statement)
    await refill({ roster: [{ username: "botaldric" }], root: dir, database, log: () => {} })
    assert.equal(readSwitch(dir), false)
    assert.deepEqual(sent, [], "off: nothing is written")
    writeSwitch(dir, true)
    await refill({ roster: [{ username: "botaldric" }, { username: "botbgkara" }], root: dir, database, log: () => {} })
    assert.deepEqual(sent, [`UPDATE \`char\` c JOIN login l ON l.account_id = c.account_id SET c.zeny = ${purse} WHERE c.online = 0 AND c.zeny < ${purse} AND LOWER(l.userid) IN ('botaldric', 'botbgkara');`])
    /** @type {string[]} */
    const said = []
    await refill({ roster: [{ username: "botaldric" }], root: dir, database: () => { throw new Error("database down") }, log: text => said.push(text) })
    assert.match(said[0], /^Bifrost fork: the zeny refill failed \(database down\)$/, "a fault is one line, never a stop")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("only plain account names reach the statement", () => {
  assert.equal(refillStatement([{ username: "bot'; DROP TABLE login; --" }, { username: undefined }]), "")
  assert.match(refillStatement([{ username: "BotAldric" }, { username: "botaldric" }]), /IN \('botaldric'\);$/)
})

test("the hook as written in server/bots.mjs: silent when the refill is gone or off, one line when the fork is broken or in part, his start goes on", () => {
  const line = readFileSync(path.join(root, "server", "bots.mjs"), "utf8").split(/\r?\n/).filter(text => text.includes("zeny.refill("))
  assert.equal(line.length, 1)
  assert.match(line[0], /^\s*if \(!customRoster\) await import\(new URL\("\.\/fork\/zeny\.mjs", import\.meta\.url\)\.href\)\.then\(zeny => zeny\.refill\(\{ roster, root, database, log \}\)\)\.catch\(error => \{ if \(error\?\.code !== "ERR_MODULE_NOT_FOUND" \|\| error\.url !== new URL\("\.\/fork\/zeny\.mjs", import\.meta\.url\)\.href\) log\(`Bifrost fork: the zeny refill is off/)
  assert.match(line[0], /\/\/ Bifrost fork: /)
  const statement = line[0].split(" // Bifrost fork:")[0].trim().replaceAll("import.meta.url", JSON.stringify(pathToFileURL(path.join(root, "server", "bots.mjs")).href))
  const hook = pathToFileURL(path.join(root, "scripts", "fork", "without-fork.mjs")).href
  const said = (/** @type {string} */ dir, /** @type {string | undefined} */ mode) => {
    const script = `const log = text => console.log(text)
const roster = [{ username: "botaldric" }], root = ${JSON.stringify(dir)}, customRoster = undefined, database = () => console.log("written")
${statement}
console.log("his path goes on")`
    const run = spawnSync(process.execPath, [...(mode ? ["--import", hook] : []), "--input-type=module", "-e", script], {
      cwd: root, encoding: "utf8", windowsHide: true, env: { ...process.env, BIFROST_WITHOUT_FORK: mode ?? "", NODE_TEST_CONTEXT: undefined },
    })
    assert.equal(run.status, 0, `${mode}: ${run.stderr}`)
    return run.stdout.trim().split(/\r?\n/)
  }
  const off = tempRoot()
  const on = tempRoot()
  try {
    writeSwitch(on, true)
    for (const mode of ["gone", "inner", "broken", undefined]) assert.deepEqual(said(off, mode), ["his path goes on"], `switch off, ${mode ?? "present"}`)
    assert.deepEqual(said(on, "gone"), ["his path goes on"], "a removed fork says nothing")
    assert.deepEqual(said(on, undefined), ["written", "Bots signed out have their zeny back at 5,000,000.", "his path goes on"])
    for (const mode of ["inner", "broken"]) {
      assert.deepEqual(said(on, mode), ["Bifrost fork: the zeny refill is off this start, as the fork's entry (server/fork/upstream.mjs) did not load.", "his path goes on"], mode)
    }
  } finally {
    for (const dir of [off, on]) rmSync(dir, { recursive: true, force: true })
  }
})
