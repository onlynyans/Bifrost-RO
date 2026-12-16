// @ts-check
// Atelier: the overlay's proof (addons/atelier/release-overlay.md). The fork's work can be written as "its own files, plus a
// list of places in the owner's files" (addons/atelier/scripts/overlay-export.mjs) only while this holds: his release with
// that overlay applied is this commit, file for file, and taking it out gives his release again. So a change to one
// of his files that the overlay cannot say, or says wrongly, fails here.
//
// What this reads: git's objects for his release tag and for HEAD, never the working folder (so an edit not yet
// committed is not covered until it is), and never .bifrost. It writes the overlay into a temp folder and reads it
// back, so the written form is what is proven.
//
// What this cannot see: whether the overlay fits any release but the one `mine` sits on (the forecast is a preview
// of that, checked here on made-up files and against the same release), anything about a host's own machine, and
// whether the game behaves: his tests and the fork's others do that.
//
// His tag must be in the repository. It is never skipped: without the tag this fails and says how to fetch it. A
// CI checkout has no tags, so there (CI=true) the tag alone is fetched from his repository first; that checkout
// has no history either, so there the release's name is compared with package.json's version only.
// BIFROST_OVERLAY_BASE names another commit of his in the release's place, for a trial rebase onto a state of his
// that has no tag (the nightly report): the proof then runs against that commit, and the name is not compared.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { applyOverlay, base, buildOverlay, hasCommit, noticeFiles, prove, readOverlay, readTree, writeOverlay } from "../scripts/overlay-export.mjs"
import { forecast, forecastFiles, formatForecast } from "../scripts/overlay-forecast.mjs"
import { applyChanges, cut, fingerprint, formatChanges, hunksOf, judge, lineEnding, parseChanges, removeChanges } from "../scripts/overlay-lib.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const git = (/** @type {string[]} */ args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true })
const lines = (/** @type {string[]} */ ...list) => `${list.join("\n")}\n`

// A small file of "his" and the fork's version of it, for the rules. The hunks are what `git diff -U0` prints.
const his = lines("// a file of his", "const list = [", "  1,", "]", "", "export function first() {", "  return list[0]", "}", "", "export function last() {", "  return list.at(-1)", "}")
const ours = lines("// a file of his", "const list = [", "  1,", "]", "extend(list) // Atelier: more of them", "", "export function first() {", "  return list[0] ?? fallback()", "}", "", "export function last() {", "  return list.at(-1)", "}", "", "export const added = true")
const diff = "@@ -4,0 +5 @@\n@@ -7 +8 @@\n@@ -12,0 +14,2 @@\n"
const changes = () => cut(his, ours, hunksOf(diff))

test("a difference is cut into changes that find their place by his lines, and applying them gives the fork's file", () => {
  const [insert, replace, end] = changes()
  // The lines before the insertion are a bare bracket and a bare number, which say nothing: the run grows until it
  // holds a line that does, and occurs once.
  assert.deepEqual(insert.lead, ["const list = [", "  1,", "]"])
  // His lines beside the place reach back and on to the first that says something.
  assert.deepEqual(insert.near, [["const list = [", "  1,", "]"], ["", "export function first() {"]])
  assert.deepEqual(replace.find, ["  return list[0]"])
  assert.deepEqual(replace.lead, [], "his line alone occurs once")
  assert.equal(end.tail, 1, "the last change stays in front of the file's final line end")
  assert.deepEqual(end.near[1], ["", null], "null is the end of the file")
  assert.deepEqual(insert.uses, ["list"], "the names of his a change uses, without the language's own words")
  assert.equal(applyChanges(his, changes()), ours)
  assert.equal(removeChanges(ours, changes()), his)
})

test("the written form reads back as the same changes, whatever a line of his looks like", () => {
  const odd = [{ ...changes()[0], lead: ["== find", "|pipe", "@@ 3 line 9", "  trailing space  ", "-"], put: ["# not a heading", ""], near: /** @type {[(string | null)[], (string | null)[]]} */ ([[null], ["", "x"]]) }]
  assert.deepEqual(parseChanges(formatChanges("a.mjs", "v1", odd)), odd)
  assert.deepEqual(parseChanges(formatChanges("a.mjs", "v1", changes())), changes())
  assert.deepEqual(parseChanges(formatChanges("a.mjs", "v1", changes()).replaceAll("\n", "\r\n")), changes(), "read the same from a Windows checkout")
  assert.throws(() => parseChanges("@@ 1 line 1\n== after\nno bar\n"), /not a line of a change file/)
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

test("the kinds of change at a file's edges: a deletion, the first and last lines, an insertion at the top", () => {
  // A deletion of lines of his keeps lines of his on both sides, so it can be found again to be taken out.
  const before = lines("alpha", "beta one", "gamma")
  const without = lines("alpha", "gamma")
  const [deletion] = cut(before, without, hunksOf("@@ -2 +1,0 @@\n"))
  assert.deepEqual([deletion.lead, deletion.find, deletion.trail, deletion.put], [["alpha"], ["beta one"], ["gamma"], []])
  assert.equal(applyChanges(before, [deletion]), without)
  assert.equal(removeChanges(without, [deletion]), before)
  // A replacement of the first line, and of the last, has lines of his on one side only.
  const braces = lines("{", "  \"a\": 1,", "  \"b\": {", "  }", "}")
  const first = cut(braces, braces.replace("{", "["), hunksOf("@@ -1 +1 @@\n"))
  assert.equal(removeChanges(applyChanges(braces, first), first), braces)
  const last = cut(braces, lines("{", "  \"a\": 1,", "  \"b\": {", "  }", "]"), hunksOf("@@ -5 +5 @@\n"))
  assert.equal(applyChanges(braces, last), lines("{", "  \"a\": 1,", "  \"b\": {", "  }", "]"))
  assert.equal(removeChanges(applyChanges(braces, last), last), braces)
  // An insertion before the first line finds its place by the lines after it.
  const top = cut(before, `zero\n${before}`, hunksOf("@@ -0,0 +1 @@\n"))
  assert.deepEqual([top[0].lead, top[0].trail, top[0].near[0]], [[], ["alpha"], [null]])
  assert.equal(removeChanges(applyChanges(before, top), top), before)
  // Two changes side by side each keep their place.
  const both = cut(before, lines("alpha", "one", "BETA", "two", "gamma"), hunksOf("@@ -1,0 +2 @@\n@@ -2 +3,2 @@\n"))
  assert.equal(removeChanges(applyChanges(before, both), both), before)
  // A file that gains or loses its final line end cannot be said as lines: named, not lost.
  assert.throws(() => cut("alpha\nbeta\n", "alpha\nbeta", hunksOf("@@ -2 +2 @@\n")), /changes the final line end/)
  assert.throws(() => cut("alpha\nbeta", "alpha\nbeta\n", hunksOf("@@ -2 +2 @@\n")), /changes the final line end/)
})

test("on a newer file of his, a change is accepted only when his lines beside it are as they were and he has none of its lines", () => {
  const [insert, replace] = changes()
  assert.equal(judge(insert, his, his).accepted, true)
  // He added a line right at the spot: found, but a person looks.
  const beside = his.replace("]\n\n", "]\nlist.push(2)\n\n")
  assert.deepEqual([judge(insert, his, beside).found, judge(insert, his, beside).accepted], [true, false])
  assert.match(String(judge(insert, his, beside).why), /beside the place changed/)
  // The lines right at the spot are a bracket and a blank line. He adds a blank line and a line of his own after
  // them: the bracket and the first blank line are as before, and the change is still stopped.
  const afterBlank = his.replace("]\n\n", "]\n\nlist.length = 0\n\n")
  assert.deepEqual([judge(insert, his, afterBlank).found, judge(insert, his, afterBlank).accepted], [true, false])
  // He changed lines elsewhere: still accepted.
  assert.equal(judge(insert, his, his.replace("list.at(-1)", "list[list.length - 1]")).accepted, true)
  // He ships the fork's line himself now, somewhere else in the file: stopped, though the place is untouched.
  const shipped = `${his}extend(list) // Atelier: more of them\n`
  assert.deepEqual([judge(insert, his, shipped).found, judge(insert, his, shipped).near, judge(insert, his, shipped).already, judge(insert, his, shipped).accepted], [true, true, 1, false])
  // He renamed a value the change uses, and kept the line the change stands after.
  const renamed = his.replaceAll("list", "items")
  assert.deepEqual(judge({ ...replace, find: ["  return items[0]"] }, his, renamed).lost, ["list"])
  // The names he removed are named even when the change's own line is gone too: such a hook needs reworking.
  assert.deepEqual([judge(replace, his, renamed).found, judge(replace, his, renamed).lost], [false, ["list"]])
})

// A made-up overlay over made-up files, for the forecast and the folder rules.
const about = (/** @type {string} */ release) => ({ about: "a made-up overlay", madeFor: { release, commit: "0" }, from: "0", licence: "GPL-3.0" })
const bytes = (/** @type {string} */ text) => Buffer.from(text, "latin1")
/** @param {Record<string, [string, string, string]>} files each file's text in his release, in the fork, and diff -U0 between them */
function madeUp(files) {
  const overlay = { about: about("v1"), release: {}, result: {}, files: new Map([["fork/own.mjs", bytes("export {}\n")]]), changes: new Map(), notices: { files: new Map(), changes: new Map() } }
  for (const [file, [was, now, hunks]] of Object.entries(files)) overlay.changes.set(file, cut(was, now, hunksOf(hunks)))
  return {
    overlay,
    his: new Map(Object.entries(files).map(([file, [was]]) => [file, bytes(was)])),
    ours: new Map([...Object.entries(files).map(([file, [, now]]) => /** @type {[string, any]} */ ([file, bytes(now)])), ["fork/own.mjs", bytes("export {}\n")]]),
  }
}

test("the forecast counts a change as confirmed, wrong, stopped or not checkable, against git's merge of the file", () => {
  const sets = madeUp({
    // He changes a line far from the hook: found, accepted, confirmed.
    "far.mjs": [lines("alpha()", "beta()", "", "", "", "", "gamma()"), lines("alpha()", "hook() // Atelier: a hook", "beta()", "", "", "", "", "gamma()"), "@@ -1,0 +2 @@\n"],
    // He now ships the fork's own line, at the same place: git's merge takes it once, and the change would write it twice.
    "shipped.mjs": [lines("alpha()", "beta()"), lines("alpha()", "hook() // Atelier: a hook", "beta()"), "@@ -1,0 +2 @@\n"],
    // The same with a line too short to count as "his already": a clean merge has it once, the change elsewhere.
    "short.mjs": [lines("alpha(", "beta", ")"), lines("alpha(", "beta", "2,", ")"), "@@ -2,0 +3 @@\n"],
    // He rewrites the very line the fork rewrote: the merge conflicts, and the change no longer finds his line.
    "conflict.mjs": [lines("alpha()", "beta()", "gamma()"), lines("alpha()", "beta(1)", "gamma()"), "@@ -2 +2 @@\n"],
    // He deletes the file.
    "gone.mjs": [lines("alpha()", "beta()"), lines("alpha()", "hook()", "beta()"), "@@ -1,0 +2 @@\n"],
  })
  const theirs = new Map([
    ["far.mjs", bytes(lines("alpha()", "beta()", "", "", "", "", "gamma(2)"))],
    ["shipped.mjs", bytes(lines("alpha()", "hook() // Atelier: a hook", "beta()"))],
    ["short.mjs", bytes(lines("alpha(", "beta", "2,", ")"))],
    ["conflict.mjs", bytes(lines("alpha()", "beta(2)", "gamma()"))],
    ["fork/own.mjs", bytes("export const his = true\n")],
  ])
  const record = forecastFiles({ ...sets, theirs })
  assert.deepEqual([record.changes, record.found, record.confirmed, record.wrong], [5, 3, 1, 2])
  assert.deepEqual([record.accepted, record.acceptedConfirmed, record.acceptedWrong, record.forPerson, record.conflicts], [1, 1, 0, 4, 1])
  assert.deepEqual(record.person.map(row => `${row.file}: ${row.why}`), [
    "shipped.mjs: 1 of its lines are already in his file",
    "short.mjs: his lines right beside the place changed",
    "conflict.mjs: his lines are not found",
    "gone.mjs: his file is gone",
  ])
  assert.deepEqual(record.taken, ["fork/own.mjs"], "a file of the fork's that he has under the same name")
  const said = formatForecast({ release: "v1", target: "v2", targetCommit: "abcdef0123", snapshot: "0123456789", ...record }, { markdown: true })
  assert.match(said, /made for v1, tried on `v2` \(abcdef0\)/)
  assert.match(said, /- left for a person: 4; git's merge of the same files leaves 1 conflict\(s\)/)
  assert.match(said, /- `shipped\.mjs:1` \(hook\): 1 of its lines are already in his file/)
  assert.match(said, /- `fork\/own\.mjs`/)
})

test("the overlay is written only outside the repository, and writing it again keeps what else is in the folder", () => {
  const { overlay, his: tree } = madeUp({ "a.mjs": [lines("alpha()", "beta()"), lines("alpha()", "hook()", "beta()"), "@@ -1,0 +2 @@\n"] })
  assert.throws(() => writeOverlay(overlay, path.join(root, "overlay-out")), /written outside the repository/)
  assert.throws(() => writeOverlay(overlay, path.join(root, "..overlay-out")), /written outside the repository/, "a folder whose name starts with two dots is still inside")
  const folder = mkdtempSync(path.join(tmpdir(), "bifrost-overlay-test-"))
  try {
    // A folder that holds something else and no overlay is refused.
    writeFileSync(path.join(folder, "README.md"), "the overlay's own repository")
    assert.throws(() => writeOverlay(overlay, folder), /is not empty and is not an overlay written before/)
    // Once it holds an overlay, a second export replaces the export's own parts and nothing else.
    mkdirSync(path.join(folder, ".git"))
    writeFileSync(path.join(folder, ".git", "HEAD"), "ref: refs/heads/main")
    writeFileSync(path.join(folder, "overlay.json"), "{}")
    mkdirSync(path.join(folder, "addons", "stale"), { recursive: true })
    writeFileSync(path.join(folder, "addons", "stale", "old.mjs"), "left from the last export")
    // An export made before the folder move left files/ and features/: those go too.
    mkdirSync(path.join(folder, "files", "server"), { recursive: true })
    writeFileSync(path.join(folder, "files", "server", "old.mjs"), "from the old layout")
    mkdirSync(path.join(folder, "features"))
    writeOverlay(overlay, folder)
    assert.deepEqual([existsSync(path.join(folder, "README.md")), existsSync(path.join(folder, ".git", "HEAD")), existsSync(path.join(folder, "addons", "stale", "old.mjs"))], [true, true, false])
    assert.deepEqual([existsSync(path.join(folder, "files")), existsSync(path.join(folder, "features"))], [false, false])
    const back = readOverlay(folder)
    assert.deepEqual([[...back.files.keys()], back.changes.get("a.mjs")], [["fork/own.mjs"], overlay.changes.get("a.mjs")])
    // Applying refuses a file of his that is not his release's, and a file of the fork's that is already there.
    back.release = { "a.mjs": { kind: "text", fingerprint: fingerprint(tree.get("a.mjs")) } }
    back.result = { "a.mjs": fingerprint(bytes(lines("alpha()", "hook()", "beta()"))) }
    assert.equal(applyOverlay(tree, back).get("a.mjs").toString(), lines("alpha()", "hook()", "beta()"))
    assert.throws(() => applyOverlay(new Map([["a.mjs", bytes("edited\n")]]), back), /a\.mjs is not as in v1/)
    assert.throws(() => applyOverlay(new Map([...tree, ["fork/own.mjs", bytes("x")]]), back), /fork\/own\.mjs is already there/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test("the export script says what it needs in one line, and refuses a folder inside the repository", () => {
  const run = (/** @type {string[]} */ args) => spawnSync(process.execPath, [path.join("addons", "atelier", "scripts", "overlay-export.mjs"), ...args], { cwd: root, encoding: "utf8", windowsHide: true })
  const none = run([])
  assert.equal(none.status, 1)
  assert.match(none.stderr, /^(Give the folder to write the overlay into|His release \S+ \(addons\/atelier\/scripts\/overlay-base\.json\) is not in this repository)/)
  const noTarget = run(["--forecast", "no-such-ref-of-his"])
  assert.equal(noTarget.status, 1)
  assert.equal(noTarget.stderr.trim().split("\n").length, 1, noTarget.stderr)
})

// From here on, the real thing: his release and this commit.
const { release, upstream, trial } = base()
const shallow = git(["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true"
// Only a checkout that is already shallow is fetched shallow: a full clone must stay one.
if (!hasCommit(release) && process.env.CI && !trial) git(["fetch", "--quiet", ...(shallow ? ["--depth", "1"] : []), upstream, `refs/tags/${release}:refs/tags/${release}`])
const tagged = hasCommit(release)

test(`his release ${release} is in this repository, and it is the one this commit sits on`, t => {
  assert.ok(tagged, `His release ${release} (${trial ? "BIFROST_OVERLAY_BASE" : "addons/atelier/scripts/overlay-base.json"}) is not in this repository, so the overlay cannot be proven. Fetch his tags: git fetch --tags ${upstream}`)
  if (trial) return t.diagnostic(`A trial against ${release} (BIFROST_OVERLAY_BASE): whether addons/atelier/scripts/overlay-base.json names the right release is not checked.`)
  // His release bumps package.json's version and the fork never does, so the two agree in any checkout, even one
  // without history.
  const version = JSON.parse(git(["show", "HEAD:package.json"]).stdout).version
  assert.equal(`v${version}`, release, `package.json says ${version}: set "release" in addons/atelier/scripts/overlay-base.json to the tag this commit sits on, in the rebase's own commits.`)
  if (shallow) return t.diagnostic("A checkout without history: the release was compared with package.json's version only, not with this commit's ancestors.")
  assert.equal(git(["merge-base", "--is-ancestor", release, "HEAD"]).status, 0, `${release} is not an ancestor of this commit`)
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
    // Every change carries his lines beside it, and no change is empty.
    for (const [file, list] of [...overlay.changes, ...overlay.notices.changes]) {
      for (const change of list) assert.ok(change.near[0].length && change.near[1].length && (change.find.length || change.put.length), `${file}: change ${change.id}`)
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test("every run of Atelier's lines in a file of the owner's carries the marker Atelier:", { skip: !tagged && "his release is missing" }, () => {
  // What a line of Atelier's is comes from the overlay's own cut of his release against this commit, so a new line
  // in one of his files that nobody marked fails here. A run stands as marked when one of its lines says "Atelier",
  // or when it sits within three lines under a marked run of the same file (a marked comment over his keyword line,
  // then the changed lines). The notices are apart: they are whole sections of his README, AGENTS and workflows.
  const unmarkable = new Map([
    ["package.json", "JSON has no comments: the patch command, test:addons in his test line, and the test:addons script"],
    ["scripts/host.mjs", "one line inside his help text, a string: the bot limit's marker is on the import of MAX_BOT_COUNT"],
  ])
  /** @type {string[]} */
  const unmarked = []
  let runs = 0
  for (const [file, list] of buildOverlay({ release }).changes) {
    let markedUntil = -Infinity
    for (const change of list) {
      runs++
      const marked = change.put.some(line => line.includes("Atelier"))
      if (!marked && change.line - markedUntil > 3) unmarked.push(`${file}:${change.line}: ${(change.put[0] ?? "(his lines removed)").trim().slice(0, 100)}`)
      if (marked) markedUntil = change.line + change.find.length
    }
  }
  assert.ok(runs > 100, `${runs} runs of lines`)
  const named = unmarked.filter(line => unmarkable.has(line.split(":")[0]))
  assert.deepEqual(unmarked.filter(line => !unmarkable.has(line.split(":")[0])), [], "mark each with // Atelier: <reason> (# in shell, YAML and Docker files, <!-- --> in HTML and Markdown)")
  assert.equal(named.length, 4, `the four runs that cannot carry a comment, and no more: ${named.join(" | ")}`)
})

test("the forecast, tried on the release the overlay is made for, accepts every change and leaves none for a person", { skip: !tagged && "his release is missing" }, () => {
  const record = forecast({ release, target: release })
  assert.ok(record.changes > 20)
  assert.deepEqual([record.found, record.accepted, record.acceptedConfirmed], [record.changes, record.changes, record.changes])
  assert.deepEqual([record.wrong, record.forPerson, record.conflicts, record.person, record.lost, record.taken], [0, 0, 0, [], [], []])
})
