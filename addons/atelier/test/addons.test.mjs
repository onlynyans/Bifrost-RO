// @ts-check
// Atelier: the add-on rule (addons/README.md, AGENTS.md). Everything Atelier adds lives in addons/<name>/, and an
// add-on imports the owner's modules and its own, never another add-on's: that is what lets one be taken away, or
// installed, without the others. This reads every add-on's code for a relative path that lands in another add-on's
// folder (an import, a URL, a file it reads), and for another add-on's folder named in words.
//
// What this cannot see: a path put together while the code runs, and the owner's files, whose hooks
// upstream.test.mjs and removal.test.mjs check.
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

const root = path.resolve(import.meta.dirname, "../../..")
const addons = path.join(root, "addons")
const names = readdirSync(addons, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)

/** Every .mjs and .js file under a folder. @param {string} folder @returns {string[]} */
const codeIn = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const location = path.join(folder, entry.name)
  return entry.isDirectory() ? codeIn(location) : /\.(mjs|js)$/.test(entry.name) ? [location] : []
})

// The stated exceptions (addons/README.md): two test-world scripts of the population-engine add-on use the developers'
// test world, which is one tool for every add-on. Nothing is added here without saying why there.
const allowed = new Set([
  "population-engine/scripts/population-bench.mjs -> atelier/scripts/test-world.mjs",
  "population-engine/scripts/population-qa.mjs -> atelier/scripts/test-world.mjs",
])

test("the add-ons are the five folders the docs name, each with what it needs", () => {
  assert.deepEqual(names.sort(), ["atelier", "item-previewer", "look-patches", "population-engine", "zoom-slider"])
  for (const name of ["population-engine", "zoom-slider"]) assert.ok(existsSync(path.join(addons, name, "release.md")), `${name} has its release page`)
  // A page a browser loads is in web/, the only folder that is served.
  for (const name of ["item-previewer", "zoom-slider"]) assert.ok(existsSync(path.join(addons, name, "web")), `${name} has a web folder`)
  for (const name of ["atelier", "look-patches", "population-engine"]) assert.ok(!existsSync(path.join(addons, name, "web")), `${name} serves nothing to browsers`)
})

test("no add-on imports another add-on, or reads its files", () => {
  /** @type {string[]} */
  const crossings = []
  for (const name of names) {
    for (const file of codeIn(path.join(addons, name))) {
      // The move's own record names every folder; it is a script that was run once, not part of an add-on's code.
      if (path.basename(file) === "move-to-addons.mjs" || path.basename(file) === "addons.test.mjs") continue
      const text = readFileSync(file, "utf8")
      const from = path.relative(addons, file).split(path.sep).join("/")
      for (const match of text.matchAll(/["'`](\.\.?\/[^"'`\s$]+)["'`]/g)) {
        const target = path.resolve(path.dirname(file), match[1])
        const inside = path.relative(addons, target).split(path.sep)
        if (inside[0] === ".." || inside[0] === name || !names.includes(inside[0]) || !existsSync(target)) continue
        crossings.push(`${from} -> ${inside.join("/")}`)
      }
      for (const match of text.matchAll(/"addons", "([a-z-]+)"/g)) if (match[1] !== name && names.includes(match[1])) crossings.push(`${from} names addons/${match[1]} in words`)
    }
  }
  assert.deepEqual([...new Set(crossings)].filter(crossing => !allowed.has(crossing)).sort(), [])
  for (const crossing of allowed) assert.ok(crossings.includes(crossing), `${crossing} is listed as an exception and no longer happens: take it off the list`)
})
