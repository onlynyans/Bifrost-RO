// @ts-check
// Bifrost fork: the overlay's proof (release/overlay.md). The fork's work can be written as "its own files, plus a
// list of places in the owner's files" (scripts/fork/overlay-export.mjs) only while this holds: his release with
// that overlay applied is this commit, file for file, and taking it out gives his release again. So a change to one
// of his files that the overlay cannot say, or says wrongly, fails here.
//
// What this reads: git's objects for his release tag and for HEAD, never the working folder (so an edit not yet
// committed is not covered until it is), and never .bifrost. It writes the overlay into a temp folder and reads it
// back, so the written form is what is proven.
//
// What this cannot see: whether the overlay fits any release but the one `mine` sits on (the forecast is a preview
// of that, checked here only against the same release), anything about a host's own machine, and whether the game
// behaves: his tests and the fork's others do that.
//
// His tag must be in the repository. It is never skipped: without the tag this fails and says how to fetch it. A
// CI checkout has no tags, so there (CI=true) the tag alone is fetched from his repository first.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { base, buildOverlay, forecast, hasCommit, noticeFiles, prove, readOverlay, readTree, writeOverlay } from "../../../scripts/fork/overlay-export.mjs"
import { applyChanges, cut, fingerprint, formatChanges, hunksOf, judge, lineEnding, parseChanges, removeChanges } from "../../../scripts/fork/overlay-lib.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const git = (/** @type {string[]} */ args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true })

// A small file of "his" and the fork's version of it, for the rules. The hunks are what `git diff -U0` prints.
const his = ["// a file of his", "const list = [", "  1,", "]", "", "export function first() {", "  return list[0]", "}", "", "export function last() {", "  return list.at(-1)", "}", ""].join("\n")
const ours = ["// a file of his", "const list = [", "  1,", "]", "extend(list) // Bifrost fork: more of them", "", "export function first() {", "  return list[0] ?? fallback()", "}", "", "export function last() {", "  return list.at(-1)", "}", "", "export const added = true", ""].join("\n")
const diff = "@@ -4,0 +5 @@\n@@ -7 +8 @@\n@@ -12,0 +14,2 @@\n"
const changes = () => cut(his, ours, hunksOf(diff))

test("a difference is cut into changes that find their place by his lines, and applying them gives the fork's file", () => {
  const [insert, replace, end] = changes()
  // The lines before the insertion are a bare bracket and a bare number, which say nothing: the run grows until it
  // holds a line that does, and occurs once.
  assert.deepEqual(insert.lead, ["const list = [", "  1,", "]"])
  assert.deepEqual(insert.near, ["]", ""])
  assert.deepEqual(replace.find, ["  return list[0]"])
  assert.deepEqual(replace.lead, [], "his line alone occurs once")
  assert.equal(end.tail, 1, "the last change stays in front of the file's final line end")
  assert.deepEqual(insert.uses, ["list"], "the names of his a change uses, without the language's own words")
  assert.equal(applyChanges(his, changes()), ours)
  assert.equal(removeChanges(ours, changes()), his)
})

test("the written form reads back as the same changes, whatever a line of his looks like", () => {
  const odd = [{ ...changes()[0], lead: ["== find", "|pipe", "@@ 3 line 9", "  trailing space  ", "-"], put: ["# not a heading", ""], near: /** @type {[null, string]} */ ([null, "x"]) }]
  assert.deepEqual(parseChanges(formatChanges("a.mjs", "v1", odd)), odd)
  assert.deepEqual(parseChanges(formatChanges("a.mjs", "v1", changes())), changes())
  assert.deepEqual(parseChanges(formatChanges("a.mjs", "v1", changes()).replaceAll("\n", "\r\n")), changes(), "read the same from a Windows checkout")
})

test("a changed file keeps the line endings it had, and a file with mixed endings is refused", () => {
  const windows = his.replaceAll("\n", "\r\n")
  const applied = applyChanges(windows, changes())
  assert.equal(lineEnding(applied), "\r\n")
  assert.equal(applied, ours.replaceAll("\n", "\r\n"))
  assert.equal(removeChanges(applied, changes()), windows)
  assert.equal(fingerprint(Buffer.from(windows)), fingerprint(Buffer.from(his)), "a text file's fingerprint sets line endings aside")
  assert.notEqual(fingerprint(Buffer.from([0, 13, 10])), fingerprint(Buffer.from([0, 10])), "a binary file's does not")
  assert.throws(() => applyChanges(his.replace("\n", "\r\n"), changes(), "a.mjs"), /a\.mjs has mixed line endings/)
})

test("a change is never placed by guess: his lines gone, or found twice, stop it by name", () => {
  assert.throws(() => applyChanges(his.replace("  return list[0]", "  return list.at(0)"), changes(), "a.mjs"), /a\.mjs: change 2 \(line 7\) cannot be placed: his lines are not found/)
  assert.throws(() => applyChanges(`${his}  return list[0]\n`, changes(), "a.mjs"), /change 2 .* his lines are found 2 times/)
  // No run of his lines up to six each side is unique: the cut itself refuses.
  assert.throws(() => cut("a\na\na\na\na\na\na\na\na\na\na\na\na\na\na\n", "a\na\na\na\na\na\na\nb\na\na\na\na\na\na\na\na\n", hunksOf("@@ -7,0 +8 @@\n")), /no run of his lines that occurs only once/)
})

test("on a newer file of his, a change is accepted only when his neighbouring lines still adjoin it and he has none of its lines", () => {
  const [insert, replace] = changes()
  assert.equal(judge(insert, his, his).accepted, true)
  // He added a line right at the spot: found, but a person looks.
  const beside = his.replace("]\n\n", "]\nlist.push(2)\n\n")
  assert.deepEqual([judge(insert, his, beside).found, judge(insert, his, beside).accepted], [true, false])
  assert.match(String(judge(insert, his, beside).why), /beside the place changed/)
  // He changed lines elsewhere: still accepted.
  assert.equal(judge(insert, his, his.replace("list.at(-1)", "list[list.length - 1]")).accepted, true)
  // He ships the fork's line himself now, somewhere else in the file: stopped, though the place is untouched.
  const shipped = `${his}extend(list) // Bifrost fork: more of them\n`
  assert.deepEqual([judge(insert, his, shipped).found, judge(insert, his, shipped).near, judge(insert, his, shipped).already, judge(insert, his, shipped).accepted], [true, true, 1, false])
  // He renamed a value the change uses, and kept the line the change stands after.
  const renamed = his.replaceAll("list", "items")
  assert.deepEqual(judge({ ...replace, find: ["  return items[0]"], near: ["export function first() {", "}"] }, his, renamed).lost, ["list"])
  assert.equal(judge(replace, his, renamed).found, false)
})

// From here on, the real thing: his release and this commit.
const { release, upstream } = base()
if (!hasCommit(release) && process.env.CI) git(["fetch", "--quiet", "--depth", "1", upstream, `refs/tags/${release}:refs/tags/${release}`])
const tagged = hasCommit(release)

test(`his release ${release} is in this repository, and it is the one this commit sits on`, t => {
  assert.ok(tagged, `His release ${release} (scripts/fork/overlay-base.json) is not in this repository, so the overlay cannot be proven. Fetch his tags: git fetch origin --tags`)
  if (git(["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true") return t.diagnostic("A shallow checkout: whether this commit sits on the release is not checked here.")
  const newest = git(["describe", "--tags", "--abbrev=0", "--match", "v*", "HEAD"]).stdout.trim()
  assert.equal(newest, release, `This commit sits on ${newest}: set "release" in scripts/fork/overlay-base.json to it, in the rebase's own commits.`)
})

test("his release with the overlay applied is this commit, and taking it out gives his release, with Unix and Windows line endings", { skip: !tagged && "his release is missing: the test above failed and says how to fetch it" }, () => {
  const folder = mkdtempSync(path.join(tmpdir(), "bifrost-overlay-test-"))
  try {
    writeOverlay(buildOverlay({ release }), path.join(folder, "overlay"))
    const overlay = readOverlay(path.join(folder, "overlay"))
    const proof = prove(overlay)
    assert.deepEqual(proof.problems, [])
    // The counts are real ones: an overlay of nothing would prove nothing.
    assert.ok(proof.ownFiles > 100 && proof.changes > 20, `${proof.ownFiles} files and ${proof.changes} changes`)
    assert.equal(Object.keys(overlay.release).length, readTree(release).size, "the release list names every file of his")
    // None of his code but the lines that find places: no file of his is carried whole.
    const his = readTree(release)
    assert.deepEqual([...overlay.files.keys(), ...overlay.notices.files.keys()].filter(file => his.has(file)), [])
    // The notices stay apart: none of their files is among the overlay's own or its changes.
    assert.deepEqual(noticeFiles.filter(file => overlay.files.has(file) || overlay.changes.has(file)), [])
    // Every change carries his two neighbouring lines, and no change is empty.
    for (const [file, list] of [...overlay.changes, ...overlay.notices.changes]) {
      for (const change of list) assert.ok(change.near.length === 2 && (change.find.length || change.put.length), `${file}: change ${change.id}`)
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test("the overlay is refused a folder inside the repository", () => {
  const nothing = { about: { madeFor: { release } }, release: {}, result: {}, files: new Map(), changes: new Map(), notices: { files: new Map(), changes: new Map() } }
  assert.throws(() => writeOverlay(nothing, path.join(root, "overlay-out")), /written outside the repository/)
})

test("the forecast, tried on the release the overlay is made for, accepts every change and leaves none for a person", { skip: !tagged && "his release is missing" }, () => {
  const record = forecast({ release, target: release })
  assert.ok(record.changes > 20)
  assert.deepEqual([record.found, record.accepted, record.acceptedConfirmed], [record.changes, record.changes, record.changes])
  assert.deepEqual([record.wrong, record.forPerson, record.conflicts, record.person, record.lost, record.taken], [0, 0, 0, [], [], []])
})
