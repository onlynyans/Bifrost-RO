// @ts-check
// Atelier: the overlay's export and proof (addons/atelier/release-overlay.md). The overlay is the fork's work
// without the owner's code: the fork's own files, and for each of his files the fork changes, the list of places
// and what goes there (addons/atelier/scripts/overlay-lib.mjs). `mine` stays the source; this makes the overlay from it.
//
//   node addons/atelier/scripts/overlay-export.mjs <folder>                    write the overlay of HEAD into <folder>, and prove it
//   node addons/atelier/scripts/overlay-export.mjs --forecast <ref> [--markdown]   how today's overlay would fit a newer state of his
//   ... [--snapshot <ref>]                                           the fork's commit to read, HEAD unless told
//
// Which release of his the fork sits on is read from addons/atelier/scripts/overlay-base.json; BIFROST_OVERLAY_BASE names
// another commit of his in its place, for a trial rebase onto a state of his that has no tag (the nightly report).
// Everything is read from git's objects, never from the working folder, so uncommitted edits play no part.
// <folder> must be outside the repository: the overlay is made, never committed. Writing it again into the same
// folder replaces only what the export wrote, so the folder may be a repository of its own.
//
// The proof (prove): his release with the overlay applied is the fork's commit, file for file, and taking the
// overlay out again gives his release. Text files are compared after CRLF is turned into LF; binary files as they
// are. File modes are checked too: the overlay cannot say them, so a file of the fork's that is not an ordinary file,
// or a changed mode on a file of his, is a problem named in the proof. The fork's notices (everything it changes in
// his README.md, AGENTS.md, CHANGELOG.md, issue template and workflows, its own workflows, and its line in the
// message of the day) are kept apart, in notices/, since an overlay on another host's Bifrost has no use for them.
//
// The forecast (addons/atelier/scripts/overlay-forecast.mjs) is a preview of the next rebase, never a replacement for it.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { applyChanges, cut, fingerprint, formatChanges, hunksOf, isBinary, lineEnding, parseChanges, removeChanges, toLf } from "./overlay-lib.mjs"

/** @typedef {import("./overlay-lib.mjs").Change} Change */
/** @typedef {import("./overlay-lib.mjs").Bytes} Bytes */
/** @typedef {Map<string, Bytes>} Tree a set of files: path to bytes */
/**
 * @typedef {{ about: any, release: Record<string, { kind: string, fingerprint: string }>, result: Record<string, string>,
 *   files: Tree, changes: Map<string, Change[]>, notices: { files: Tree, changes: Map<string, Change[]> } }} Overlay
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")

/**
 * The release of his the fork sits on, and where his repository is (addons/atelier/scripts/overlay-base.json). `trial` is set
 * when BIFROST_OVERLAY_BASE names another commit of his in the release's place.
 * @returns {{ release: string, upstream: string, trial: boolean }}
 */
export function base() {
  const file = JSON.parse(readFileSync(path.join(root, "addons", "atelier", "scripts", "overlay-base.json"), "utf8"))
  const trial = process.env.BIFROST_OVERLAY_BASE
  return { release: trial || file.release, upstream: file.upstream, trial: Boolean(trial) }
}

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
export function git(args, { input, cwd = root, bytes = false, allow = false } = {}) {
  // The same answers whatever this PC's git is set to: paths taken as written and printed unquoted, one way of
  // cutting a difference, and conflicts marked the plain way.
  const pinned = ["--literal-pathspecs", "-c", "core.quotePath=false", "-c", "diff.algorithm=myers", "-c", "diff.indentHeuristic=true", "-c", "diff.interHunkContext=0", "-c", "merge.conflictStyle=merge"]
  const run = spawnSync("git", [...pinned, ...args], { cwd, input, maxBuffer: 1 << 30, windowsHide: true })
  if (run.error) throw run.error
  if (run.status !== 0 && !allow) throw new Error(`git ${args.slice(0, 3).join(" ")}: ${run.stderr.toString().trim()}`)
  return { status: run.status ?? 1, out: bytes ? run.stdout : run.stdout.toString("utf8"), bytes: run.stdout }
}

/** Whether `ref` names a commit in this repository. */
export const hasCommit = (/** @type {string} */ ref) => git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allow: true }).status === 0
export const commitOf = (/** @type {string} */ ref) => String(git(["rev-parse", `${ref}^{commit}`]).out).trim()

/**
 * Every file of a commit, as git holds it.
 * @param {string} ref
 * @returns {Tree}
 */
export function readTree(ref) {
  const entries = String(git(["ls-tree", "-r", "-z", ref]).out).split("\0").filter(Boolean).map(entry => {
    const [, mode, type, id, file] = /** @type {RegExpExecArray} */ (/^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(entry))
    return { mode, type, id, file }
  })
  const other = entries.filter(entry => entry.type !== "blob")
  if (other.length) throw new Error(`${ref} holds ${other[0].file}, which is not a file (${other[0].type}); the overlay cannot say it`)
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

/**
 * Every file's mode in a commit ("100644" an ordinary file, "100755" one that may be run, "120000" a link).
 * @param {string} ref
 * @returns {Map<string, string>}
 */
export function readModes(ref) {
  return new Map(String(git(["ls-tree", "-r", "-z", ref]).out).split("\0").filter(Boolean).map(entry => {
    const [, mode, file] = /** @type {RegExpExecArray} */ (/^(\d+) \w+ [0-9a-f]+\t(.*)$/s.exec(entry))
    return [file, mode]
  }))
}

export const text = (/** @type {Bytes} */ bytes) => bytes.toString("latin1")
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
      about: "Atelier: the overlay. Atelier's add-ons (addons/, with other/ for what lands elsewhere) and its changes to the owner's files (changes/), made for one release of his.",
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
    // No context, no colours, no rename guesses (git() pins the rest). cut() works on Unix line endings, and so
    // does git's own count of lines, whichever endings the file is stored with.
    const diff = String(git(["diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", release, snapshot, "--", file]).out)
    let changes
    try { changes = cut(toLf(text(theirs)), toLf(text(bytes)), hunksOf(diff)) } catch (error) { throw new Error(`${file}: ${/** @type {Error} */ (error).message}`) }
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

// What an export writes into its folder, and all it replaces there.
// The add-ons are written at their own place, addons/<name>/, as they land in his game; a file of the fork's that
// lands anywhere else (the build files under rathena/, the stated exception) goes under other/ at its path.
const written = ["overlay.json", "addons", "other", "changes", "release", "notices"]
// What the exporter wrote before the folder move; a second export clears these as well.
const writtenBefore = ["files", "features"]
const placeOf = (/** @type {string} */ file) => file.startsWith("addons/") ? file : `other/${file}`
// A release's name as a file name: a tag as it is, a branch of his ("upstream/main") without its slash.
const releaseFile = (/** @type {string} */ release) => release.replaceAll("/", "-")

/**
 * Writes the overlay into `folder`, which must be outside the repository and empty, absent, or an overlay written
 * before (it is replaced).
 * @param {Overlay} overlay
 * @param {string} folder
 */
export function writeOverlay(overlay, folder) {
  const out = path.resolve(folder)
  const inside = path.relative(root, out)
  if (inside !== ".." && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside)) throw new Error(`The overlay is written outside the repository, not into ${out}: it is made from mine, never committed.`)
  if (existsSync(out) && readdirSync(out).length) {
    if (!existsSync(path.join(out, "overlay.json"))) throw new Error(`${out} is not empty and is not an overlay written before.`)
    // Only what an export writes is replaced: the folder may hold a repository, a README and tools of its own.
    for (const part of [...written, ...writtenBefore]) rmSync(path.join(out, part), { recursive: true, force: true })
  }
  // A change file holds his lines byte for byte (latin1 keeps every byte); the lists are JSON, in UTF-8.
  const write = (/** @type {string} */ file, /** @type {string | Bytes} */ data, /** @type {string} */ encoding = "latin1") => {
    const target = path.join(out, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, typeof data === "string" ? Buffer.from(data, encoding) : data)
  }
  const release = overlay.about.madeFor.release
  write("overlay.json", `${JSON.stringify(overlay.about, null, 2)}\n`, "utf8")
  write(`release/${releaseFile(release)}.json`, `${JSON.stringify(overlay.release, null, 1)}\n`, "utf8")
  write("release/result.json", `${JSON.stringify(overlay.result, null, 1)}\n`, "utf8")
  for (const [file, bytes] of overlay.files) write(placeOf(file), bytes)
  for (const [file, changes] of overlay.changes) write(`changes/${file}.changes`, formatChanges(file, release, changes))
  for (const [file, bytes] of overlay.notices.files) write(`notices/files/${file}`, bytes)
  for (const [file, changes] of overlay.notices.changes) write(`notices/changes/${file}.changes`, formatChanges(file, release, changes))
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
    release: JSON.parse(readFileSync(path.join(out, "release", `${releaseFile(about.madeFor.release)}.json`), "utf8")),
    result: JSON.parse(readFileSync(path.join(out, "release", "result.json"), "utf8")),
    files: new Map([...under("addons").map(([file, bytes]) => /** @type {[string, Bytes]} */ ([`addons/${file}`, bytes])), ...under("other")]), changes: changes("changes"),
    notices: { files: new Map(under("notices/files")), changes: changes("notices/changes") },
  }
}

/** A file's changes with the notices' added, in the order they were cut. */
export const withNotices = (/** @type {Overlay} */ overlay, /** @type {string} */ file) => [...(overlay.changes.get(file) ?? []), ...(overlay.notices.changes.get(file) ?? [])].sort((a, b) => a.id - b.id)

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
  // File modes, which the overlay cannot say: the fork's own files are ordinary files, and his keep their modes.
  const modes = readModes(snapshot)
  const hisModes = readModes(release)
  const odd = [...modes].filter(([file, mode]) => hisModes.has(file) ? hisModes.get(file) !== mode : mode !== "100644").map(([file, mode]) => `${file} (${mode})`)
  if (odd.length) problems.push(`file modes the overlay cannot say: ${odd.slice(0, 5).join(", ")}`)
  const count = (/** @type {Map<string, Change[]>} */ changes) => [...changes.values()].reduce((sum, list) => sum + list.length, 0)
  return {
    problems, release, hisFiles: his.size, ownFiles: overlay.files.size, changedFiles: overlay.changes.size, changes: count(overlay.changes),
    noticeFiles: overlay.notices.files.size, noticeChangedFiles: overlay.notices.changes.size, noticeChanges: count(overlay.notices.changes),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (/** @type {string} */ name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  const { release, upstream } = base()
  const snapshot = option("--snapshot") ?? "HEAD"
  // A refusal is said in one line, without a stack.
  process.on("uncaughtException", error => { console.error(error.message); process.exit(1) })
  if (!hasCommit(release)) {
    console.error(`His release ${release} (addons/atelier/scripts/overlay-base.json) is not in this repository. Fetch his tags first: git fetch --tags ${upstream}`)
    process.exit(1)
  }
  const target = option("--forecast")
  if (args.includes("--forecast")) {
    if (!target || !hasCommit(target)) { console.error(`Give a tag or branch of his that this repository has: --forecast v0.11.0`); process.exit(1) }
    // Loaded once this file is done, since the forecast's module imports this one.
    import("./overlay-forecast.mjs").then(({ forecast, formatForecast }) => console.log(formatForecast(forecast({ release, target, snapshot }), { markdown: args.includes("--markdown") })))
  } else {
    const folder = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--snapshot")
    if (!folder) { console.error("Give the folder to write the overlay into, outside the repository: node addons/atelier/scripts/overlay-export.mjs ../bifrost-overlay"); process.exit(1) }
    const out = writeOverlay(buildOverlay({ release, snapshot }), folder)
    const proof = prove(readOverlay(out), { snapshot })
    console.log(`The overlay of ${commitOf(snapshot).slice(0, 7)} for ${release} is in ${out}:`)
    console.log(`  ${proof.ownFiles} files of the fork's own, and ${proof.changes} changes in ${proof.changedFiles} of his ${proof.hisFiles} files;`)
    console.log(`  kept apart as the fork's notices: ${proof.noticeFiles} files and ${proof.noticeChanges} changes in ${proof.noticeChangedFiles} of his files.`)
    if (proof.problems.length) { console.error(`It is NOT proven:\n${proof.problems.map(problem => `  - ${problem}`).join("\n")}`); process.exit(1) }
    console.log(`  Proven: ${release} with it applied is the fork's commit, and taking it out gives ${release}, with Unix and with Windows line endings.`)
  }
}
