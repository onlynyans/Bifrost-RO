// The fork's living world: how its modules are shaped (CONVENTIONS, "How code is shaped"). Only observe.mjs and
// perform.mjs may reach into a bot or its session, so the rest of the engine runs on plain data and is testable
// without a server; and the engine never imports render code (spec 01: weather comes from the fact sheets). The
// engine is every module under society/, Being understood's understand/ and Being noticed's notice/
// included (spec 02, "The checks"); the harnesses are addons/atelier/scripts's talk-*.mjs and understand-*.mjs.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

const root = path.resolve(import.meta.dirname, "../../..")
const society = path.join(root, "addons", "atelier", "server", "society")
const touchers = new Set(["observe.mjs", "perform.mjs", "witness.mjs"])
/** A module's path under society/, with forward slashes. @param {string} file */
const under = file => path.relative(society, file).split(path.sep).join("/")

/** Every .mjs file under `directory`. @param {string} directory @returns {string[]} */
function modules(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const location = path.join(directory, entry.name)
    if (entry.isDirectory()) return modules(location)
    return entry.name.endsWith(".mjs") ? [location] : []
  })
}

const engine = modules(society)
const harness = readdirSync(path.join(root, "addons", "atelier", "scripts")).filter(name => /^(talk|understand)-.*\.mjs$/.test(name)).map(name => path.join(root, "addons", "atelier", "scripts", name))

test("the engine takes in Being understood's and Being noticed's modules and its harness", () => {
  for (const name of ["normalize.mjs", "match.mjs", "truth.mjs", "places.mjs", "answer.mjs", "content.mjs", "schema.mjs", "install.mjs"]) {
    assert.ok(engine.some(file => under(file) === `understand/${name}`), `understand/${name}`)
  }
  for (const name of ["index.mjs", "react.mjs", "limits.mjs", "content.mjs", "settings.mjs"]) {
    assert.ok(engine.some(file => under(file) === `notice/${name}`), `notice/${name}`)
  }
  assert.ok(harness.some(file => path.basename(file) === "understand-harness.mjs"))
})

test("no fork module but observe.mjs and perform.mjs mentions bot. or session.", () => {
  assert.ok(engine.length >= 6 && harness.length >= 1, "the modules are found")
  const reaching = /\b(?:bot|session)\??\.[A-Za-z_$#]/
  for (const file of [...engine, ...harness]) {
    if (touchers.has(under(file))) continue
    const lines = readFileSync(file, "utf8").split(/\r?\n/)
    lines.forEach((line, index) => assert.ok(!reaching.test(line), `${path.relative(root, file)}:${index + 1} reaches into a bot: ${line.trim()}`))
  }
})

test("the engine never imports render code, and every module says what it is for", () => {
  for (const file of engine) {
    const text = readFileSync(file, "utf8")
    assert.ok(!/from\s+["'][^"']*client\/render\//.test(text), `${path.relative(root, file)} imports render code`)
    const [first, second] = text.split(/\r?\n/)
    assert.equal(first, "// @ts-check", `${path.relative(root, file)} opens with // @ts-check`)
    assert.match(second, /^\/\/ Atelier[ :(]/, `${path.relative(root, file)} opens with what it is for`)
  }
})

test("only the store, the content loaders, the install's names and the start-up module touch files", () => {
  const readers = new Set(["store.mjs", "cards.mjs", "install.mjs", "index.mjs", "understand/content.mjs", "understand/install.mjs", "notice/content.mjs", "eventlog.mjs", "record.mjs"])
  for (const file of engine) {
    if (readers.has(under(file))) continue
    assert.ok(!/from\s+["']node:(fs|fs\/promises|child_process|net)["']/.test(readFileSync(file, "utf8")), `${path.relative(root, file)} reads or writes files`)
  }
  const store = readFileSync(path.join(society, "store.mjs"), "utf8")
  assert.ok(/import \{ atomicJson \} from "(?:\.\.\/)+server\/world\/store\.mjs"/.test(store), "whole files are written with his atomicJson")
  assert.ok(!/lives\.json["'`]/.test(store.replace(/^\/\/.*$/gm, "")), "and never his lives.json")
})
