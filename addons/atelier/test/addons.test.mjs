// @ts-check
// Atelier: the add-on rule (addons/README.md, AGENTS.md). Everything Atelier adds lives in addons/<name>/, and an
// add-on imports the owner's modules and its own, never another add-on's: that is what lets one be taken away, or
// installed, without the others. This looks for every way one add-on leans on another that can be read from the
// files:
//   - a relative path in its code that lands in another add-on's folder (an import, a URL, a file it reads);
//   - another add-on's folder named in words ("addons", "<name>");
//   - a page script that loads another add-on's file by its web address ("/talk-data.js");
//   - a release page that lists another add-on's files as its own.
// Each crossing that exists is named below with its reason; any other fails. It also holds the folder move's
// result: no path or name from before the move is left outside a stated list.
//
// What this cannot see: a path put together while the code runs, and the owner's files, whose hooks
// upstream.test.mjs and removal.test.mjs check.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

const root = path.resolve(import.meta.dirname, "../../..")
const addons = path.join(root, "addons")
const names = readdirSync(addons, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)

/** Every file under a folder whose name fits. @param {string} folder @param {RegExp} fits @returns {string[]} */
const filesIn = (folder, fits) => readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const location = path.join(folder, entry.name)
  return entry.isDirectory() ? filesIn(location, fits) : fits.test(entry.name) ? [location] : []
})
const inAddons = (/** @type {string} */ file) => path.relative(addons, file).split(path.sep).join("/")

// The crossings that exist today, each with why (addons/README.md says the same). Nothing is added here without
// saying why there, and one that no longer happens must come off.
const stated = new Map([
  ["population-engine/scripts/population-bench.mjs -> atelier/scripts/test-world.mjs", "the test world is the developers' one tool for every add-on"],
  ["population-engine/scripts/population-qa.mjs -> atelier/scripts/test-world.mjs", "the same"],
  ["population-engine/admin/population.js loads /talk-data.js of atelier", "it takes the admin token the way the Town talk page does"],
  ["population-engine/release.md lists atelier/scripts/test-world.mjs", "the second test-world slot was added for it"],
  ["population-engine/release.md lists atelier/test/test-world.test.mjs", "the second slot's tests"],
  ["population-engine/release.md lists atelier/test/release.test.mjs", "it added the release-page test"],
  ["population-engine/release.md lists atelier/test/talk-page.test.mjs", "that test checks the tuner's line follows the Town talk page's"],
])

test("the add-ons are the five folders the docs name, each with what it needs", () => {
  assert.deepEqual(names.sort(), ["atelier", "item-previewer", "look-patches", "population-engine", "zoom-slider"])
  for (const name of ["population-engine", "zoom-slider"]) assert.ok(existsSync(path.join(addons, name, "release.md")), `${name} has its release page`)
  // A page a browser loads is in web/, the only folder that is served.
  for (const name of ["item-previewer", "zoom-slider"]) assert.ok(existsSync(path.join(addons, name, "web")), `${name} has a web folder`)
  for (const name of ["atelier", "look-patches", "population-engine"]) assert.ok(!existsSync(path.join(addons, name, "web")), `${name} serves nothing to browsers`)
})

test("no add-on leans on another add-on, but for the crossings named here", () => {
  /** @type {string[]} */
  const crossings = []
  // Which add-on serves each admin address: the keys of its page lists (admin/*pages.mjs).
  /** @type {Map<string, string>} */
  const served = new Map()
  for (const name of names) {
    const admin = path.join(addons, name, "admin")
    for (const list of existsSync(admin) ? filesIn(admin, /pages\.mjs$/) : []) {
      for (const match of readFileSync(list, "utf8").matchAll(/^\s*"(\/[\w.-]+)":/gm)) served.set(match[1], name)
    }
  }
  assert.ok(served.size >= 5, "the admin pages' addresses were read")
  for (const name of names) {
    for (const file of filesIn(path.join(addons, name), /\.(mjs|js|html)$/)) {
      // The move's own record names every folder; it is a script that was run once. This file names them too.
      if (["move-to-addons.mjs", "addons.test.mjs"].includes(path.basename(file))) continue
      const text = readFileSync(file, "utf8")
      for (const match of text.matchAll(/["'`](\.\.?\/[^"'`\s$]+)["'`]/g)) {
        const target = path.resolve(path.dirname(file), match[1])
        const inside = path.relative(addons, target).split(path.sep)
        if (inside[0] === ".." || inside[0] === name || !names.includes(inside[0]) || !existsSync(target)) continue
        crossings.push(`${inAddons(file)} -> ${inside.join("/")}`)
      }
      for (const match of text.matchAll(/"addons", "([a-z-]+)"/g)) if (match[1] !== name && names.includes(match[1])) crossings.push(`${inAddons(file)} names addons/${match[1]} in words`)
      // A page's script or page that loads a file by its address on the admin server.
      for (const match of text.matchAll(/(?:from\s*|import\(\s*|src=|href=)["'](\/[\w.-]+)["']/g)) {
        const owner = served.get(match[1])
        if (owner && owner !== name) crossings.push(`${inAddons(file)} loads ${match[1]} of ${owner}`)
      }
    }
    for (const page of readdirSync(path.join(addons, name)).filter(file => /^release(-[a-z-]+)?\.md$/.test(file))) {
      for (const match of readFileSync(path.join(addons, name, page), "utf8").matchAll(/^- `addons\/([a-z-]+)\/([^`]+)`/gm)) {
        if (match[1] !== name) crossings.push(`${name}/${page} lists ${match[1]}/${match[2]}`)
      }
    }
  }
  const found = [...new Set(crossings)].sort()
  assert.deepEqual(found.filter(crossing => !stated.has(crossing)), [], "a new crossing: move the shared piece, or name it here and in addons/README.md with its reason")
  assert.deepEqual([...stated.keys()].filter(crossing => !found.includes(crossing)), [], "named as a crossing and no longer one: take it off the list")
})

test("nothing from before the folder move is left: no old path, marker or name, outside the files named here", () => {
  // Kept on purpose: the move's record; owner mode's guard, which must still know a checkout of an older mine; this
  // file; and the owner's own docs/server-plan.md, where "may Bifrost fork goAthena" is his sentence, not a marker.
  const kept = new Set([
    "addons/atelier/scripts/move-to-addons.mjs", "addons/atelier/scripts/owner-world.mjs", "addons/atelier/scripts/owner-guard.mjs",
    "addons/atelier/scripts/owner-mode.mjs", "addons/atelier/test/test-world-owner.test.mjs", "addons/atelier/test/addons.test.mjs", "docs/server-plan.md",
  ])
  const old = /Bifrost fork|\b(?:server|scripts)[\\/]+fork\b|"(?:server|scripts)", "fork"|\bserver[\\/]+patch\b|"server", "patch"|(?<!look-patches\/)scripts\/patch\.mjs|\bwithFork(?:Towns|Names|Districts|ItemTranslations)\b|\bforkHomeLayout\b|BIFROST_WITHOUT_FORK|\bfork-[a-z0-9-]+\.test\.mjs|\bwithout-fork\b|\brelease\/(?:README|overlay|population-engine|zoom-slider)\.md|docs\/LOOK_PATCHES\.md|docs\/population-engine-qa\.md/
  const listed = spawnSync("git", ["-c", "core.quotePath=false", "ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true })
  assert.equal(listed.status, 0, listed.stderr)
  const files = listed.stdout.split("\0").filter(file => file && existsSync(path.join(root, file)))
  assert.ok(files.length > 500)
  /** @type {string[]} */
  const left = []
  for (const file of files) {
    if (kept.has(file)) continue
    const bytes = readFileSync(path.join(root, file))
    if (bytes.subarray(0, 8000).includes(0)) continue
    bytes.toString("latin1").split(/\r?\n/).forEach((line, index) => { if (old.test(line)) left.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`) })
  }
  assert.deepEqual(left, [])
  // The folders themselves are gone, so a test that asserts "nothing is under the old path" cannot pass on nothing.
  for (const folder of ["server/fork", "scripts/fork", "server/patch", "release"]) assert.deepEqual(files.filter(file => file.startsWith(`${folder}/`)), [], `git knows no file under ${folder}`)
})
