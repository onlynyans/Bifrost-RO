// @ts-check
// Bifrost fork: the overlay's export, proof and forecast (release/overlay.md). The overlay is the fork's work
// without the owner's code: the fork's own files, and for each of his files the fork changes, the list of places
// and what goes there (scripts/fork/overlay-lib.mjs). `mine` stays the source; this makes the overlay from it.
//
//   node scripts/fork/overlay-export.mjs <folder>                    write the overlay of HEAD into <folder>, and prove it
//   node scripts/fork/overlay-export.mjs --forecast <ref> [--markdown]   how today's overlay would fit a newer state of his
//   ... [--snapshot <ref>]                                           the fork's commit to read, HEAD unless told
//
// Which release of his the fork sits on is read from scripts/fork/overlay-base.json. Everything is read from git's
// objects, never from the working folder, so uncommitted edits play no part. <folder> must be outside the
// repository: the overlay is made, never committed.
//
// The proof (prove): his release with the overlay applied is the fork's commit, file for file, and taking the
// overlay out again gives his release. Text files are compared after CRLF is turned into LF; binary files as they
// are. The fork's notices (its README notice, its workflows, its line in the message of the day) are kept apart, in
// notices/, since an overlay on another host's Bifrost has no use for them.
//
// The forecast (forecast) is a preview of the next rebase, never a replacement for it: each change is tried on his
// newer file by the rule in overlay-lib.mjs (judge), and compared with git's own merge of that file.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { applyChanges, cut, fingerprint, formatChanges, hunksOf, isBinary, judge, lineEnding, parseChanges, places, removeChanges, toLf } from "./overlay-lib.mjs"

/** @typedef {import("./overlay-lib.mjs").Change} Change */
/** @typedef {import("./overlay-lib.mjs").Bytes} Bytes */
/** @typedef {Map<string, Bytes>} Tree a set of files: path to bytes */
/**
 * @typedef {{ about: any, release: Record<string, { kind: string, fingerprint: string }>, result: Record<string, string>,
 *   files: Tree, changes: Map<string, Change[]>, notices: { files: Tree, changes: Map<string, Change[]> } }} Overlay
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

/** The release of his the fork sits on, and where his repository is (scripts/fork/overlay-base.json). */
export const base = () => JSON.parse(readFileSync(path.join(root, "scripts", "fork", "overlay-base.json"), "utf8"))

// The fork's notices: whole files, and single changes told by a text they hold. They exist because a public fork
// inherits his README, workflows and message of the day; the overlay leaves them out unless asked.
export const noticeFiles = [
  ".github/ISSUE_TEMPLATE/config.yml", ".github/workflows/images.yml", ".github/workflows/release.yml",
  ".github/workflows/pages.yml", ".github/workflows/upstream-watch.yml", "README.md", "AGENTS.md", "CHANGELOG.md",
]
export const noticeLines = [{ file: "rathena/start.sh", holds: "an unofficial fork" }]

/**
 * Runs git in the repository; throws with git's own words when it fails.
 * @param {string[]} args
 * @param {{ input?: string | Bytes, cwd?: string, bytes?: boolean, allow?: boolean }} [options]
 */
function git(args, { input, cwd = root, bytes = false, allow = false } = {}) {
  const run = spawnSync("git", args, { cwd, input, maxBuffer: 1 << 30, windowsHide: true })
  if (run.error) throw run.error
  if (run.status !== 0 && !allow) throw new Error(`git ${args.slice(0, 3).join(" ")}: ${run.stderr.toString().trim()}`)
  return { status: run.status ?? 1, out: bytes ? run.stdout : run.stdout.toString("utf8"), bytes: run.stdout }
}

/** Whether `ref` names a commit in this repository. */
export const hasCommit = (/** @type {string} */ ref) => git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allow: true }).status === 0
const commitOf = (/** @type {string} */ ref) => String(git(["rev-parse", `${ref}^{commit}`]).out).trim()

/**
 * Every file of a commit, as git holds it.
 * @param {string} ref
 * @returns {Tree}
 */
export function readTree(ref) {
  const entries = String(git(["ls-tree", "-r", "-z", ref]).out).split("\0").filter(Boolean).map(entry => {
    const [, mode, type, id, file] = /** @type {RegExpExecArray} */ (/^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(entry))
    return { mode, type, id, file }
  }).filter(entry => entry.type === "blob")
  const all = git(["cat-file", "--batch"], { input: entries.map(entry => `${entry.id}\n`).join(""), bytes: true }).bytes
  /** @type {Tree} */
  const tree = new Map()
  let at = 0
  for (const entry of entries) {
    const end = all.indexOf(10, at)
    const size = Number(all.subarray(at, end).toString().split(" ")[2])
    tree.set(entry.file, all.subarray(end + 1, end + 1 + size))
    at = end + 1 + size + 1
  }
  return tree
}

const text = (/** @type {Bytes} */ bytes) => bytes.toString("latin1")
const sameFile = (/** @type {Bytes | undefined} */ a, /** @type {Bytes | undefined} */ b) => Boolean(a && b) && fingerprint(/** @type {Bytes} */ (a)) === fingerprint(/** @type {Bytes} */ (b))

/**
 * Makes the overlay: what the fork's commit `snapshot` adds to and changes in his `release`.
 * @param {{ release: string, snapshot?: string }} options
 * @returns {Overlay}
 */
export function buildOverlay({ release, snapshot = "HEAD" }) {
  const his = readTree(release)
  const ours = readTree(snapshot)
  /** @type {Overlay} */
  const overlay = {
    about: {
      about: "Bifrost fork: the overlay. The fork's own files (files/) and its changes to the owner's files (changes/), made for one release of his.",
      madeFor: { release, commit: commitOf(release) }, from: commitOf(snapshot), licence: "GPL-3.0",
    },
    release: Object.fromEntries([...his].map(([file, bytes]) => [file, { kind: isBinary(bytes) ? "binary" : "text", fingerprint: fingerprint(bytes) }])),
    result: {}, files: new Map(), changes: new Map(), notices: { files: new Map(), changes: new Map() },
  }
  const gone = [...his.keys()].filter(file => !ours.has(file))
  if (gone.length) throw new Error(`The fork deletes or renames files of his, which the overlay cannot say: ${gone.join(", ")}`)
  for (const [file, bytes] of ours) {
    const theirs = his.get(file)
    if (!theirs) (noticeFiles.includes(file) ? overlay.notices.files : overlay.files).set(file, bytes)
    if (!theirs || theirs.equals(bytes)) continue
    if (isBinary(theirs) || isBinary(bytes)) throw new Error(`The fork changes ${file}, a binary file of his, which the overlay cannot say`)
    // The same cut whatever this PC's git is set to: no context, no colours, no rename guesses, one algorithm.
    const diff = String(git(["-c", "diff.algorithm=myers", "diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", release, snapshot, "--", file]).out)
    let changes
    try { changes = cut(text(theirs), text(bytes), hunksOf(diff)) } catch (error) { throw new Error(`${file}: ${/** @type {Error} */ (error).message}`) }
    const notice = (/** @type {Change} */ change) => noticeFiles.includes(file) || noticeLines.some(line => line.file === file && change.put.some(put => put.includes(line.holds)))
    const kept = changes.filter(change => !notice(change))
    const apart = changes.filter(notice)
    if (kept.length) overlay.changes.set(file, kept)
    if (apart.length) overlay.notices.changes.set(file, apart)
  }
  for (const [file, bytes] of overlay.files) overlay.result[file] = fingerprint(bytes)
  for (const [file, changes] of overlay.changes) overlay.result[file] = fingerprint(Buffer.from(applyChanges(text(/** @type {Bytes} */ (his.get(file))), changes, file), "latin1"))
  return overlay
}

/**
 * Writes the overlay into `folder`, which must be outside the repository and empty, absent, or an overlay written
 * before (it is replaced).
 * @param {Overlay} overlay
 * @param {string} folder
 */
export function writeOverlay(overlay, folder) {
  const out = path.resolve(folder)
  const inside = path.relative(root, out)
  if (!inside.startsWith("..") && !path.isAbsolute(inside)) throw new Error(`The overlay is written outside the repository, not into ${out}: it is made from mine, never committed.`)
  if (existsSync(out) && readdirSync(out).length) {
    if (!existsSync(path.join(out, "overlay.json"))) throw new Error(`${out} is not empty and is not an overlay written before.`)
    rmSync(out, { recursive: true, force: true })
  }
  const write = (/** @type {string} */ file, /** @type {string | Bytes} */ data) => {
    const target = path.join(out, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, typeof data === "string" ? Buffer.from(data, "latin1") : data)
  }
  const release = overlay.about.madeFor.release
  write("overlay.json", `${JSON.stringify(overlay.about, null, 2)}\n`)
  write(`release/${release}.json`, `${JSON.stringify(overlay.release, null, 1)}\n`)
  write("release/result.json", `${JSON.stringify(overlay.result, null, 1)}\n`)
  for (const [file, bytes] of overlay.files) write(`files/${file}`, bytes)
  for (const [file, changes] of overlay.changes) write(`changes/${file}.changes`, formatChanges(file, release, changes))
  for (const [file, bytes] of overlay.notices.files) write(`notices/files/${file}`, bytes)
  for (const [file, changes] of overlay.notices.changes) write(`notices/changes/${file}.changes`, formatChanges(file, release, changes))
  // The feature pages, for people: the fork's release/ files.
  for (const [file, bytes] of overlay.files) if (/^release\/[^/]+\.md$/.test(file) && file !== "release/README.md") write(`features/${path.posix.basename(file)}`, bytes)
  return out
}

/**
 * The overlay read back from a folder `writeOverlay` wrote.
 * @param {string} folder
 * @returns {Overlay}
 */
export function readOverlay(folder) {
  const out = path.resolve(folder)
  /** @param {string} dir @returns {string[]} */
  const walk = dir => !existsSync(dir) ? [] : readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)])
  const under = (/** @type {string} */ part) => walk(path.join(out, part)).map(file => /** @type {[string, Bytes]} */ ([path.relative(path.join(out, part), file).split(path.sep).join("/"), readFileSync(file)]))
  const changes = (/** @type {string} */ part) => new Map(under(part).map(([file, bytes]) => [file.replace(/\.changes$/, ""), parseChanges(text(bytes))]))
  const about = JSON.parse(readFileSync(path.join(out, "overlay.json"), "utf8"))
  return {
    about,
    release: JSON.parse(readFileSync(path.join(out, "release", `${about.madeFor.release}.json`), "utf8")),
    result: JSON.parse(readFileSync(path.join(out, "release", "result.json"), "utf8")),
    files: new Map(under("files")), changes: changes("changes"),
    notices: { files: new Map(under("notices/files")), changes: changes("notices/changes") },
  }
}

/** A file's changes with the notices' added, in the order they were cut. */
const withNotices = (/** @type {Overlay} */ overlay, /** @type {string} */ file) => [...(overlay.changes.get(file) ?? []), ...(overlay.notices.changes.get(file) ?? [])].sort((a, b) => a.id - b.id)

/**
 * A copy of his release with the overlay applied. It changes a file only when the file is his release's by
 * fingerprint, and checks each result against the overlay's record; it throws, naming the file, otherwise.
 * @param {Tree} tree his release's files
 * @param {Overlay} overlay
 * @param {{ notices?: boolean }} [options] also the fork's notices
 * @returns {Tree}
 */
export function applyOverlay(tree, overlay, { notices = false } = {}) {
  const release = overlay.about.madeFor.release
  for (const [file, { fingerprint: wanted }] of Object.entries(overlay.release)) {
    const bytes = tree.get(file)
    if (!bytes) throw new Error(`${file} of ${release} is missing`)
    if (fingerprint(bytes) !== wanted) throw new Error(`${file} is not as in ${release}`)
  }
  const out = new Map(tree)
  const files = notices ? [...overlay.files, ...overlay.notices.files] : [...overlay.files]
  for (const [file, bytes] of files) {
    if (tree.has(file)) throw new Error(`${file} is already there`)
    out.set(file, bytes)
  }
  for (const file of new Set([...overlay.changes.keys(), ...(notices ? overlay.notices.changes.keys() : [])])) {
    const changes = notices ? withNotices(overlay, file) : overlay.changes.get(file) ?? []
    const result = Buffer.from(applyChanges(text(/** @type {Bytes} */ (tree.get(file))), changes, file), "latin1")
    if (!notices && fingerprint(result) !== overlay.result[file]) throw new Error(`${file} did not come out as recorded`)
    out.set(file, result)
  }
  return out
}

/**
 * A copy of an applied folder with the overlay taken out again (the same options as it was applied with).
 * @param {Tree} tree
 * @param {Overlay} overlay
 * @param {{ notices?: boolean }} [options]
 * @returns {Tree}
 */
export function removeOverlay(tree, overlay, { notices = false } = {}) {
  const out = new Map(tree)
  for (const file of [...overlay.files.keys(), ...(notices ? overlay.notices.files.keys() : [])]) out.delete(file)
  for (const file of new Set([...overlay.changes.keys(), ...(notices ? overlay.notices.changes.keys() : [])])) {
    const changes = notices ? withNotices(overlay, file) : overlay.changes.get(file) ?? []
    out.set(file, Buffer.from(removeChanges(text(/** @type {Bytes} */ (tree.get(file))), changes, file), "latin1"))
  }
  return out
}

/**
 * The files in which two sets differ: missing from one, or not the same (text compared after CRLF is turned to LF).
 * @param {Tree} a
 * @param {Tree} b
 */
export function differences(a, b) {
  return [...new Set([...a.keys(), ...b.keys()])].filter(file => !sameFile(a.get(file), b.get(file))).sort()
}

/** A copy of a set of files with every text file's line endings made Windows ones. */
export const withWindowsEndings = (/** @type {Tree} */ tree) => new Map([...tree].map(([file, bytes]) => [file, isBinary(bytes) ? bytes : Buffer.from(toLf(text(bytes)).replaceAll("\n", "\r\n"), "latin1")]))

/**
 * Proves an overlay against git: his release with it applied is the fork's commit, and taking it out gives his
 * release, with Unix and with Windows line endings in his files. Returns what it counted and `problems`, empty
 * when everything holds.
 * @param {Overlay} overlay
 * @param {{ snapshot?: string }} [options]
 */
export function prove(overlay, { snapshot = "HEAD" } = {}) {
  const release = overlay.about.madeFor.release
  const his = readTree(release)
  const ours = readTree(snapshot)
  /** @type {string[]} */
  const problems = []
  const check = (/** @type {string} */ what, /** @type {() => string[]} */ differ) => {
    try {
      const files = differ()
      if (files.length) problems.push(`${what}: ${files.length} file(s) differ, the first ${files.slice(0, 5).join(", ")}`)
    } catch (error) { problems.push(`${what}: ${/** @type {Error} */ (error).message}`) }
  }
  const apart = new Set([...noticeFiles, ...noticeLines.map(line => line.file)])
  check("his release with the overlay and the notices is the fork's commit", () => differences(applyOverlay(his, overlay, { notices: true }), ours))
  check("without the notices, only the notices' files differ from the fork's commit", () => differences(applyOverlay(his, overlay), ours).filter(file => !apart.has(file)))
  check("taking the overlay out gives his release", () => differences(removeOverlay(applyOverlay(his, overlay), overlay), his))
  check("taking the overlay and the notices out gives his release", () => differences(removeOverlay(applyOverlay(his, overlay, { notices: true }), overlay, { notices: true }), his))
  const windows = withWindowsEndings(his)
  check("with Windows line endings in his files, the same", () => differences(applyOverlay(windows, overlay, { notices: true }), ours))
  check("a changed file keeps the Windows line endings it had", () => {
    const applied = applyOverlay(windows, overlay)
    return [...overlay.changes.keys()].filter(file => lineEnding(text(/** @type {Bytes} */ (applied.get(file)))) !== "\r\n")
  })
  check("with Windows line endings, taking it out gives his release as it was", () => {
    const back = removeOverlay(applyOverlay(windows, overlay), overlay)
    return [...windows.keys()].filter(file => !back.get(file)?.equals(/** @type {Bytes} */ (windows.get(file))))
  })
  const count = (/** @type {Map<string, Change[]>} */ changes) => [...changes.values()].reduce((sum, list) => sum + list.length, 0)
  return {
    problems, release, hisFiles: his.size, ownFiles: overlay.files.size, changedFiles: overlay.changes.size, changes: count(overlay.changes),
    noticeFiles: overlay.notices.files.size, noticeChangedFiles: overlay.notices.changes.size, noticeChanges: count(overlay.notices.changes),
  }
}

/**
 * How the overlay made from `snapshot` would fit `target`, a newer state of his. Every change (the notices'
 * too, since a rebase carries them) is tried by the rule, and compared with git's merge of the file: `confirmed`
 * when the lines it would write, with his line on each side, stand in the merge's result; `wrong` when lines of
 * its own are already in his file or a clean merge has them elsewhere.
 * @param {{ release: string, target: string, snapshot?: string }} options
 */
export function forecast({ release, target, snapshot = "HEAD" }) {
  const overlay = buildOverlay({ release, snapshot })
  const his = readTree(release)
  const ours = readTree(snapshot)
  const theirs = readTree(target)
  const scratch = mkdtempSync(path.join(tmpdir(), "bifrost-overlay-"))
  /** @type {any[]} */
  const rows = []
  let conflicts = 0
  try {
    for (const file of new Set([...overlay.changes.keys(), ...overlay.notices.changes.keys()])) {
      const changes = withNotices(overlay, file)
      const now = theirs.get(file)
      if (!now) { rows.push(...changes.map(change => ({ file, change, found: false, accepted: false, why: "his file is gone", lost: [] }))); continue }
      const was = text(/** @type {Bytes} */ (his.get(file)))
      for (const [name, bytes] of /** @type {[string, Bytes][]} */ ([["ours", ours.get(file)], ["base", his.get(file)], ["theirs", now]])) writeFileSync(path.join(scratch, name), bytes)
      const merge = git(["merge-file", "-p", "ours", "base", "theirs"], { cwd: scratch, allow: true, bytes: true })
      if (merge.status < 0 || merge.status > 127) throw new Error(`git merge-file failed on ${file}`)
      conflicts += merge.status
      const merged = text(merge.bytes).split("\n")
      const lines = text(now).split("\n")
      for (const change of changes) {
        const verdict = judge(change, was, text(now))
        /** @type {string | undefined} */
        let merges
        if (verdict.found && verdict.at !== undefined) {
          const window = [lines[verdict.at - 1], ...change.put, lines[verdict.at + change.find.length]].filter(line => line !== undefined)
          merges = places(merged, window).length ? "confirmed" : merge.status === 0 ? "elsewhere" : "unchecked"
        }
        rows.push({ file, change, ...verdict, merges, wrong: verdict.found && (verdict.already > 0 || merges === "elsewhere") })
      }
    }
  } finally { rmSync(scratch, { recursive: true, force: true }) }
  const found = rows.filter(row => row.found)
  const accepted = rows.filter(row => row.accepted)
  return {
    release, target, targetCommit: commitOf(target), snapshot: commitOf(snapshot),
    changes: rows.length, found: found.length, confirmed: found.filter(row => row.merges === "confirmed" && !row.wrong).length,
    wrong: found.filter(row => row.wrong).length, accepted: accepted.length,
    acceptedConfirmed: accepted.filter(row => row.merges === "confirmed").length, acceptedWrong: accepted.filter(row => row.wrong).length,
    forPerson: rows.length - accepted.length, conflicts,
    // The fork's own files that his newer state has under the same name: he may ship them now.
    taken: [...overlay.files.keys(), ...overlay.notices.files.keys()].filter(file => theirs.has(file)).sort(),
    person: rows.filter(row => !row.accepted).map(row => ({ file: row.file, line: row.change.line, why: row.why, hook: row.change.put.some((/** @type {string} */ line) => line.includes("Bifrost fork:")) })),
    lost: rows.filter(row => row.lost.length).map(row => ({ file: row.file, line: row.change.line, names: row.lost })),
  }
}

/**
 * The forecast as a few lines for a person: plain text, or Markdown for the nightly report.
 * @param {ReturnType<typeof forecast>} record
 * @param {{ markdown?: boolean }} [options]
 */
export function formatForecast(record, { markdown = false } = {}) {
  const tick = (/** @type {string} */ value) => markdown ? `\`${value}\`` : value
  const out = [
    `The overlay of ${tick(record.snapshot.slice(0, 7))}, made for ${record.release}, tried on ${tick(record.target)} (${record.targetCommit.slice(0, 7)}):`,
    "",
    `- changes to his files: ${record.changes}`,
    `- found (his lines occur once): ${record.found}`,
    `- found and confirmed by git's merge: ${record.confirmed}`,
    `- found but wrong (he has the lines already, or the merge puts them elsewhere): ${record.wrong}`,
    `- accepted by the rule: ${record.accepted} (confirmed ${record.acceptedConfirmed}, wrong ${record.acceptedWrong}, not checkable ${record.accepted - record.acceptedConfirmed - record.acceptedWrong})`,
    `- left for a person: ${record.forPerson}; git's merge of the same files leaves ${record.conflicts} conflict(s)`,
  ]
  if (record.person.length) out.push("", "Left for a person:", ...record.person.map(row => `- ${tick(`${row.file}:${row.line}`)}${row.hook ? " (hook)" : ""}: ${row.why}`))
  if (record.lost.length) out.push("", "Changes that use a name of his that his new file no longer has:", ...record.lost.map(row => `- ${tick(`${row.file}:${row.line}`)}: ${row.names.join(", ")}`))
  if (record.taken.length) out.push("", "Files of the fork that his new state has under the same name (he may ship them now):", ...record.taken.map(file => `- ${tick(file)}`))
  out.push("", "This is a preview. A change that fits may still be unwanted (a feature he ships now), which only a person can tell.")
  return out.join("\n")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (/** @type {string} */ name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  const { release } = base()
  const snapshot = option("--snapshot") ?? "HEAD"
  // A refusal is said in one line, without a stack.
  process.on("uncaughtException", error => { console.error(error.message); process.exit(1) })
  if (!hasCommit(release)) {
    console.error(`His release ${release} (scripts/fork/overlay-base.json) is not in this repository. Fetch his tags first: git fetch origin --tags`)
    process.exit(1)
  }
  const target = option("--forecast")
  if (args.includes("--forecast")) {
    if (!target || !hasCommit(target)) { console.error(`Give a tag or branch of his that this repository has: --forecast v0.11.0`); process.exit(1) }
    console.log(formatForecast(forecast({ release, target, snapshot }), { markdown: args.includes("--markdown") }))
  } else {
    const folder = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--snapshot")
    if (!folder) { console.error("Give the folder to write the overlay into, outside the repository: node scripts/fork/overlay-export.mjs ../bifrost-overlay"); process.exit(1) }
    const out = writeOverlay(buildOverlay({ release, snapshot }), folder)
    const proof = prove(readOverlay(out), { snapshot })
    console.log(`The overlay of ${commitOf(snapshot).slice(0, 7)} for ${release} is in ${out}:`)
    console.log(`  ${proof.ownFiles} files of the fork's own, and ${proof.changes} changes in ${proof.changedFiles} of his ${proof.hisFiles} files;`)
    console.log(`  kept apart as the fork's notices: ${proof.noticeFiles} files and ${proof.noticeChanges} changes in ${proof.noticeChangedFiles} of his files.`)
    if (proof.problems.length) { console.error(`It is NOT proven:\n${proof.problems.map(problem => `  - ${problem}`).join("\n")}`); process.exit(1) }
    console.log(`  Proven: ${release} with it applied is the fork's commit, and taking it out gives ${release}, with Unix and with Windows line endings.`)
  }
}
