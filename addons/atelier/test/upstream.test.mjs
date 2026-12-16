// @ts-check
// Seams of the fork's entry (addons/atelier/server/upstream.mjs), the one module the owner's files load the fork through:
// - it never reaches his modules, so his modules, which wait on it with a top-level await, can never wait on
//   themselves (a cycle would hang the process);
// - his files reach the fork only by a dynamic import on a line marked "Atelier:", never an import line, so
//   deleting the fork's folders cannot stop one of his modules from loading;
// - every hook his files call is one the entry has;
// - a hook that throws while his modules load gives his value, says so in one line, and turns its part off.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { pathToFileURL } from "node:url"
import { hooks } from "../server/upstream.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
// Every add-on's folder: none of it is one of his files.
const forkFolders = [path.join(root, "addons")]
const insideFork = (/** @type {string} */ file) => forkFolders.some(folder => file.startsWith(folder + path.sep))

/** Every relative module a file names: import and export lines, and import() of a literal. @param {string} file */
function relativeImports(file) {
  const text = readFileSync(file, "utf8")
  const found = [...text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*["'](\.[^"']+)["']|^\s*import\s*["'](\.[^"']+)["']|\bimport\(\s*["'](\.[^"']+)["']\s*\)/gm)]
  return found.map(match => path.resolve(path.dirname(file), match[1] ?? match[2] ?? match[3]))
}

/** Every .mjs and .js file under `directory`, leaving out node_modules and the fork's folders. @param {string} directory @returns {string[]} */
function hisFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const location = path.join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === "node_modules" || insideFork(location + path.sep + "x") ? [] : hisFiles(location)
    return /\.(mjs|js)$/.test(entry.name) && !insideFork(location) ? [location] : []
  })
}

test("the entry's imports, all the way down, stay inside addons/atelier/server", () => {
  const seen = new Set()
  const walk = (/** @type {string} */ file) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const target of relativeImports(file)) {
      assert.ok(target.startsWith(path.join(root, "addons", "atelier", "server") + path.sep), `${path.relative(root, file)} imports ${path.relative(root, target)}, outside addons/atelier/server`)
      assert.ok(existsSync(target), `${path.relative(root, target)} exists`)
      walk(target)
    }
  }
  walk(path.join(root, "addons", "atelier", "server", "upstream.mjs"))
  assert.ok(seen.size >= 5, "the entry and the four modules it gathers")
})

test("the owner's files reach the fork only by a dynamic import on a line marked Atelier:", () => {
  const files = ["server", "scripts", "client"].flatMap(folder => hisFiles(path.join(root, folder)))
  assert.ok(files.length > 100)
  let hooked = 0
  for (const file of files) {
    readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
      const where = `${path.relative(root, file)}:${index + 1}`
      // The look patches are the stated exception: his launcher and text build import them with import lines
      // (addons/look-patches/README.md), as they did when they lived in server/patch.
      if (/^\s*(?:import|export)\b[^(]*\bfrom\s*["'][^"']*\/addons\/(?:atelier|population-engine)\//.test(line)) assert.fail(`${where} imports the fork with an import line: ${line.trim()}`)
      if (!/import\([^)]*\/addons\/(?:atelier|population-engine)\//.test(line)) return
      assert.match(line, /\/\/ Atelier: /, `${where} reaches the fork without the marker`)
      hooked++
    })
  }
  assert.ok(hooked >= 12, `found ${hooked} hooks`)
})

test("every import of the fork in server/bots.mjs handles its rejection on the same line", () => {
  const lines = readFileSync(path.join(root, "server", "bots.mjs"), "utf8").split(/\r?\n/).filter(line => /import\([^)]*\/addons\/(?:atelier|population-engine)\//.test(line))
  assert.ok(lines.length >= 3, `found ${lines.length}`)
  for (const line of lines) {
    const code = line.split(" // Atelier:")[0]
    // A .catch( or a two-argument .then(: one whose first argument closes and a second follows.
    assert.ok(/\.catch\(/.test(code) || /\.then\([^()]*(?:\([^()]*\)[^()]*)*,\s*(?:\(\)|\w+|\([^)]*\))\s*=>/.test(code), `no rejection handler: ${code.trim()}`)
  }
})

test("every hook the owner's files call is one the entry has", () => {
  const files = ["server", "scripts"].flatMap(folder => hisFiles(path.join(root, folder)))
  const called = new Set()
  for (const file of files) {
    const text = readFileSync(file, "utf8")
    if (!text.includes("addons/atelier/server/upstream.mjs")) continue
    for (const match of text.matchAll(/\batelier\??\.(?:hooks\??\.)?([A-Za-z]+)\b/g)) called.add(match[1])
    for (const match of text.matchAll(/\bmodule\.hooks\??\.([A-Za-z]+)\b/g)) called.add(match[1])
  }
  called.delete("hooks")
  assert.ok(called.size >= 15, `found ${[...called].join(", ")}`)
  for (const name of called) assert.ok(name in hooks, `the entry has no hook named ${name}`)
})

test("a hook that throws while his modules load gives his value, says so once, and turns that part of the fork off", () => {
  const script = `
    const { hooks } = await import(${JSON.stringify(pathToFileURL(path.join(root, "addons", "atelier", "server", "upstream.mjs")).href)})
    const zones = [{ map: "prontera", hub: true }]
    const out = {
      layoutBefore: hooks.atelierHomeLayout(3),
      broken: hooks.withAtelierTowns(null),
      zones: hooks.withAtelierTowns(zones) === zones,
      layout: hooks.atelierHomeLayout(3) ?? "his",
      name: hooks.newBotName(0, undefined, new Set()) ?? "his",
      role: hooks.roleFor(0, {}) ?? "his",
      maxBots: hooks.maxBots ?? "his",
      districts: hooks.withAtelierDistricts({ prontera: [] }).prontera.length,
      items: hooks.items,
    }
    process.stdout.write(JSON.stringify(out))`
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: root, encoding: "utf8", windowsHide: true })
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), { layoutBefore: 317, broken: null, zones: true, layout: "his", name: "his", role: "his", maxBots: "his", districts: 1, items: true })
  const warnings = run.stderr.split(/\r?\n/).filter(line => line.startsWith("Atelier:"))
  assert.equal(warnings.length, 1, run.stderr)
  assert.match(warnings[0], /withAtelierTowns failed .*the fork's roster is off/)
})
