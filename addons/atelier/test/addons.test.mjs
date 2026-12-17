// @ts-check
// Atelier: the add-on rule (addons/README.md, AGENTS.md). Everything Atelier adds lives in addons/<name>/, and an
// add-on imports the owner's modules and its own, never another add-on's: that is what lets one be taken away, or
// installed, without the others. This looks for every way one add-on leans on another that can be read from its
// files, in every kind of text file it holds (code, pages, styles, data, shell and YAML; the population-engine add-on's
// build files under rathena/ count as that add-on's):
//   - a relative path that lands in another add-on's folder (an import, a URL, a file it reads);
//   - another add-on's folder named in words ("addons", "<name>") or with slashes (addons/<name>);
//   - a page or its script that loads another add-on's file by its web address, on the admin server
//     ("/talk-data.js") or on the game's (/addons/<name>/...);
//   - a release page that lists another add-on's files as its own.
// No file is passed over. Each crossing that exists is named below with its reason; any other fails, and so does a
// named one that no longer happens. It also holds the folder move's result: no path or name from before the move
// is left outside a stated list.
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
const text = /\.(mjs|js|html|css|json|sh|yml|yaml|ts|conf|patch)$/

/** Every file under a folder whose name fits. @param {string} folder @param {RegExp} fits @returns {string[]} */
const filesIn = (folder, fits) => !existsSync(folder) ? [] : readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const location = path.join(folder, entry.name)
  return entry.isDirectory() ? filesIn(location, fits) : fits.test(entry.name) ? [location] : []
})
const fromRoot = (/** @type {string} */ file) => path.relative(root, file).split(path.sep).join("/")
// An add-on's files: its folder, and for population-engine its build files, which Docker needs under rathena/.
const filesOf = (/** @type {string} */ name) => [...filesIn(path.join(addons, name), text), ...(name === "population-engine" ? filesIn(path.join(root, "rathena", "addons", name), text) : [])]

// The crossings that exist, each with why (addons/README.md says the same).
const stated = new Map([
  // The test world is the developers' one tool for every add-on, and it lives with Atelier's tools.
  ["addons/population-engine/scripts/population-bench.mjs -> addons/atelier/scripts/test-world.mjs", "it runs only in the test world's second slot"],
  ["addons/population-engine/scripts/population-qa.mjs -> addons/atelier/scripts/test-world.mjs", "the same"],
  ["addons/population-engine/scripts/population-live.mjs names addons/atelier", "its refusal says how to start the test world"],
  ["addons/population-engine/release.md lists addons/atelier/scripts/test-world.mjs", "the second test-world slot was added for it"],
  ["addons/population-engine/release.md lists addons/atelier/test/test-world.test.mjs", "the second slot's tests"],
  // The developers' tools that must see every add-on.
  ["addons/atelier/tsconfig.json -> every add-on", "the one type check lists every add-on's code and tests"],
  ["addons/atelier/scripts/move-to-addons.mjs names addons/look-patches", "the folder move's record says where each file went"],
  ["addons/atelier/scripts/move-to-addons.mjs names addons/population-engine", "the same"],
])
// Not crossings, and said here so nobody takes them for one: owner mode's guard and the removal test's helper name
// the folder addons/ itself, never an add-on in it; upstream.test.mjs's patterns match "/addons/" in his files.

test("the add-ons are the five folders the docs name, each with what it needs", () => {
  assert.deepEqual(names.sort(), ["atelier", "item-previewer", "look-patches", "population-engine", "zoom-slider"])
  // Two add-ons have a release page today; Atelier's own, the previewer's and the look patches' are owed.
  for (const name of ["population-engine", "zoom-slider"]) assert.ok(existsSync(path.join(addons, name, "release.md")), `${name} has its release page`)
  // A page a browser loads is in web/, the only folder that is served.
  // Atelier's is the reader of item links in the chat (release-gear-links.md).
  for (const name of ["atelier", "item-previewer", "zoom-slider"]) assert.ok(existsSync(path.join(addons, name, "web")), `${name} has a web folder`)
  for (const name of ["look-patches", "population-engine"]) assert.ok(!existsSync(path.join(addons, name, "web")), `${name} serves nothing to browsers`)
})

test("no add-on leans on another add-on, but for the crossings named here", () => {
  /** @type {string[]} */
  const crossings = []
  // Which add-on serves each admin address: the keys of its page lists (admin/*pages.mjs).
  /** @type {Map<string, string>} */
  const served = new Map()
  for (const name of names) {
    for (const list of filesIn(path.join(addons, name, "admin"), /pages\.mjs$/)) {
      for (const match of readFileSync(list, "utf8").matchAll(/^\s*"(\/[\w./-]+)":/gm)) served.set(match[1], name)
    }
  }
  assert.ok(served.size >= 5, "the admin pages' addresses were read")
  for (const name of names) {
    for (const file of filesOf(name)) {
      const from = fromRoot(file)
      const body = readFileSync(file, "utf8")
      // This file names every add-on to do its work; nothing else is passed over.
      if (from === "addons/atelier/test/addons.test.mjs") continue
      for (const match of body.matchAll(/["'`(](\.\.?\/[^"'`\s$)]+)["'`)]/g)) {
        const target = path.resolve(path.dirname(file), match[1].replace(/[?#].*$/, ""))
        const inside = path.relative(addons, target).split(path.sep)
        if (/\*/.test(match[1]) && inside[0] === "*") { crossings.push(`${from} -> every add-on`); continue }
        if (inside[0] === ".." || inside[0] === name || !names.includes(inside[0]) || !existsSync(target)) continue
        crossings.push(`${from} -> addons/${inside.join("/")}`)
      }
      for (const match of body.matchAll(/"addons", "([a-z-]+)"|(?<![\w./-])\/?addons\/([a-z-]+)(?![\w-])/g)) {
        const other = match[1] ?? match[2]
        if (other !== name && names.includes(other)) crossings.push(`${from} names addons/${other}`)
      }
      // A page or its script that loads a file by its address on the admin server.
      for (const match of body.matchAll(/(?:from\s*|import\(\s*|src=|href=|fetch\(\s*)["'`](\/[\w./-]+)["'`]/g)) {
        const owner = served.get(match[1])
        if (owner && owner !== name) crossings.push(`${from} loads ${match[1]} of ${owner}`)
      }
    }
    for (const page of readdirSync(path.join(addons, name)).filter(file => /^release(-[a-z-]+)?\.md$/.test(file))) {
      for (const match of readFileSync(path.join(addons, name, page), "utf8").matchAll(/^- `addons\/([a-z-]+)\/([^`]+)`/gm)) {
        if (match[1] !== name) crossings.push(`addons/${name}/${page} lists addons/${match[1]}/${match[2]}`)
      }
    }
  }
  // A path is reported once by the way it was written: as a relative path, or else as a folder's name.
  const found = [...new Set(crossings)].sort()
  assert.deepEqual(found.filter(crossing => !stated.has(crossing)), [], "a new crossing: move the shared piece, or name it here and in addons/README.md with its reason")
  assert.deepEqual([...stated.keys()].filter(crossing => !found.includes(crossing)), [], "named as a crossing and no longer one: take it off the list")
})

test("nothing from before the folder move is left: no old path, marker or name, outside the files named here", () => {
  // Kept on purpose: the move's record; owner mode's guard, which must still know a checkout of an older mine; this
  // file; and the owner's own docs/server-plan.md, where "may Bifrost fork goAthena" is his sentence, not a marker.
  const kept = new Set([
    "addons/atelier/scripts/move-to-addons.mjs", "addons/atelier/scripts/owner-world.mjs", "addons/atelier/scripts/owner-guard.mjs",
    "addons/atelier/scripts/owner-mode.mjs", "addons/atelier/test/test-world-owner.test.mjs", "addons/atelier/test/addons.test.mjs",
    "addons/atelier/scripts/overlay-export.mjs", "addons/atelier/test/overlay.test.mjs", "docs/server-plan.md",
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
  // The folders themselves hold no file git knows, so a test that asserted "nothing is under the old path" would
  // pass on nothing: none is written that way (removal.test.mjs and upstream.test.mjs look under addons/).
  for (const folder of ["server/fork", "scripts/fork", "server/patch", "release"]) assert.deepEqual(files.filter(file => file.startsWith(`${folder}/`)), [], `git knows no file under ${folder}`)
})
