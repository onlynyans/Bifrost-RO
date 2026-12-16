// @ts-check
// Atelier: the overlay's library (addons/atelier/release-overlay.md). The overlay is the fork's work as "its own files, plus a
// list of places in the owner's files": addons/atelier/scripts/overlay-export.mjs makes it from `mine`. This file holds the
// parts that need no git: cutting the difference of one of his files into changes, finding each change's place,
// applying and taking out, the text form the changes are written in, fingerprints and line endings, and the rule
// that says whether a change may be placed on a release it was not made for.
//
// A change is "find these lines of his, exactly once, then put ours there":
//   lead   lines of his just before the place (an insertion goes after them)
//   find   lines of his that are replaced (none, for an insertion)
//   trail  lines of his just after the place
//   put    the lines that stand there afterwards
// `lead + find + trail` is the shortest run that occurs only once in his file as it was when the change was cut.
// A change at the end of his file has no run; `tail` counts the empty last lines it stays in front of.
// `near` is what stood right beside the place: his lines before it, back to the first that says something, and
// his lines after it, on to the first that says something; null stands for the file's start or end.
import { createHash } from "node:crypto"

/**
 * @typedef {{ id: number, line: number, lead: string[], find: string[], trail: string[], put: string[],
 *   tail?: number, near: [(string | null)[], (string | null)[]], uses: string[] }} Change
 * @typedef {any} Bytes a Node Buffer, which the fork's type check knows only as a value (addons/atelier/node.d.ts)
 * @typedef {{ oldStart: number, oldLength: number, newStart: number, newLength: number }} Hunk
 */

/** Text with every Windows line ending turned into a Unix one. */
export const toLf = (/** @type {string} */ text) => text.replaceAll("\r\n", "\n")

/** Whether git would call these bytes binary: a NUL among the first 8,000. */
export const isBinary = (/** @type {Bytes} */ bytes) => bytes.subarray(0, 8000).includes(0)

/**
 * A file's fingerprint. A text file's is taken after CRLF is turned into LF, so the same release gives the same
 * fingerprints from a Windows checkout, a Linux one and a zip; a binary file's is taken as it is.
 * @param {Bytes} bytes
 */
export function fingerprint(bytes) {
  const data = isBinary(bytes) ? bytes : Buffer.from(toLf(bytes.toString("latin1")), "latin1")
  return createHash("sha256").update(data).digest("hex")
}

/**
 * The line ending a text uses: "\n", "\r\n", or "mixed" when it has both.
 * @param {string} text
 */
export function lineEnding(text) {
  const all = text.split("\n").length - 1
  const windows = text.split("\r\n").length - 1
  return windows === 0 ? "\n" : windows === all ? "\r\n" : "mixed"
}

/**
 * Where `run` stands in `lines`, every place.
 * @param {string[]} lines
 * @param {string[]} run
 */
export function places(lines, run) {
  /** @type {number[]} */
  const found = []
  if (!run.length) return found
  for (let at = lines.indexOf(run[0]); at >= 0 && at + run.length <= lines.length; at = lines.indexOf(run[0], at + 1)) {
    let same = true
    for (let k = 1; k < run.length && same; k++) same = lines[at + k] === run[k]
    if (same) found.push(at)
  }
  return found
}

/** A line that says something: more than brackets and commas. */
const plain = (/** @type {string | null | undefined} */ line) => typeof line === "string" && line.trim().length > 2
const word = /[A-Za-z_$#][\w$]{3,}/g
// Words of the language itself, which are nobody's names.
const keywords = new Set("async await break case catch class const continue default delete else export false finally from function import instanceof null return static super switch this throw true typeof undefined void while with yield".split(" "))
const withoutComment = (/** @type {string} */ line) => line.replace(/\/\/ .*$|^\s*(\/\/|#|\*|\/\*).*$|<!--.*?-->/, "")
const hasWord = (/** @type {string} */ text, /** @type {string} */ name) => new RegExp(`(?<![\\w$#])${name.replace(/[$#]/g, "\\$&")}(?![\\w$])`).test(text)

/**
 * The hunks of `git diff -U0` output for one file.
 * @param {string} diff
 * @returns {Hunk[]}
 */
export function hunksOf(diff) {
  return [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(match => ({
    oldStart: Number(match[1]), oldLength: Number(match[2] ?? 1), newStart: Number(match[3]), newLength: Number(match[4] ?? 1),
  }))
}

/**
 * His lines right beside a place: `count` of them, or else back and on to the first line that says something, with
 * null for the file's start or end. `at` is the first line of the place and `length` how many of his lines it holds.
 * @param {string[]} lines
 * @param {number} at
 * @param {number} length
 * @param {[number, number]} [count]
 * @returns {[(string | null)[], (string | null)[]]}
 */
export function beside(lines, at, length, count) {
  const line = (/** @type {number} */ index) => index < 0 || index >= lines.length ? null : lines[index]
  /** @type {(string | null)[]} */
  const before = []
  /** @type {(string | null)[]} */
  const after = []
  for (let index = at - 1; count ? before.length < count[0] : true; index--) {
    before.unshift(line(index))
    if (!count && (line(index) === null || plain(line(index)))) break
  }
  for (let index = at + length; count ? after.length < count[1] : true; index++) {
    after.push(line(index))
    if (!count && (line(index) === null || plain(line(index)))) break
  }
  return [before, after]
}

/**
 * Cuts the difference between his file and the fork's version of it into changes, and picks for each the lines of
 * his that find its place. Throws when no run of up to six lines each side is unique: such a change needs a look.
 * @param {string} his his file's text, LF
 * @param {string} ours the fork's text, LF
 * @param {Hunk[]} hunks
 * @returns {Change[]}
 */
export function cut(his, ours, hunks) {
  // A file that gains or loses its final line end cannot be said as lines: git shows the last line as changed to
  // itself, and placing that would give his file back.
  if (his.endsWith("\n") !== ours.endsWith("\n")) throw new Error("the fork changes the final line end of the file, which the overlay cannot say")
  const base = his.split("\n")
  const mine = ours.split("\n")
  return hunks.map((hunk, index) => {
    // git numbers an insertion by the line it follows, and a replacement by its first line.
    const at = hunk.oldLength ? hunk.oldStart - 1 : hunk.oldStart
    const find = base.slice(at, at + hunk.oldLength)
    const put = hunk.newLength ? mine.slice(hunk.newStart - 1, hunk.newStart - 1 + hunk.newLength) : []
    /** @type {Change} */
    const change = {
      id: index + 1, line: hunk.oldStart, lead: [], find, trail: [], put,
      near: beside(base, at, hunk.oldLength),
      // The names of his a change uses, for hooks and small edits; a long run of new lines (a table, a test) names none.
      uses: put.length > 60 ? [] : [...new Set(put.map(withoutComment).join("\n").match(word) ?? [])].filter(name => !keywords.has(name) && hasWord(his, name)).sort(),
    }
    if (!find.length && base.slice(at).every(line => line === "")) return { ...change, tail: base.length - at }
    const unique = (/** @type {number} */ before, /** @type {number} */ after) => {
      if (at - before < 0 || at + find.length + after > base.length) return false
      const run = base.slice(at - before, at + find.length + after)
      if (!run.some(plain) || places(base, run).length !== 1) return false
      change.lead = base.slice(at - before, at)
      change.trail = base.slice(at + find.length, at + find.length + after)
      return true
    }
    // A replacement: his lines alone, then with more of his lines on both sides, then on one side (the first or
    // last lines of a file have only one). An insertion: the lines before it, then the lines after it, then both.
    const oneSided = []
    for (let k = 1; k <= 6; k++) oneSided.push([k, 0])
    for (let k = 1; k <= 6; k++) oneSided.push([0, k])
    const bothSides = []
    for (let k = 1; k <= 6; k++) bothSides.push([k, k])
    const tries = find.length ? [[0, 0], ...bothSides, ...oneSided] : [...oneSided, ...bothSides]
    // A deletion leaves nothing of its own to find when it is taken out again, so it keeps lines of his on both
    // sides when it can, and prefers a run whose two halves stand together only once in the fork's file.
    if (find.length && !put.length) {
      const sure = [...bothSides, ...oneSided].find(([before, after]) => unique(before, after) && places(mine, [...change.lead, ...change.trail]).length === 1)
      if (sure || [...bothSides, ...oneSided].some(([before, after]) => unique(before, after))) return change
    }
    if (!tries.some(([before, after]) => unique(before, after))) throw new Error(`change ${change.id} at line ${change.line} has no run of his lines that occurs only once`)
    return change
  })
}

/**
 * Where a change goes in `lines`: `at` is the index of the first line it replaces or inserts before. Without a
 * place, `why` says whether his lines were not found or were found more than once.
 * @param {Change} change
 * @param {string[]} lines
 * @returns {{ at: number, why?: undefined } | { at?: undefined, why: string }}
 */
export function locate(change, lines) {
  if (change.tail !== undefined) return lines.length >= change.tail ? { at: lines.length - change.tail } : { why: "his file is shorter than the end this change follows" }
  const found = places(lines, [...change.lead, ...change.find, ...change.trail])
  return found.length === 1 ? { at: found[0] + change.lead.length } : { why: found.length ? `his lines are found ${found.length} times` : "his lines are not found" }
}

/**
 * His file with the changes placed. Every place is found in his untouched text first, then the changes go in from
 * the last to the first, and two at one spot keep their order. The result has the line ending his file had; a
 * file with mixed endings is refused. Throws, naming the change, when one has no single place.
 * @param {string} text
 * @param {Change[]} changes
 * @param {string} [name] for messages
 */
export function applyChanges(text, changes, name = "his file") {
  const ending = lineEnding(text)
  if (ending === "mixed") throw new Error(`${name} has mixed line endings`)
  const lines = toLf(text).split("\n")
  const placed = changes.map(change => {
    const place = locate(change, lines)
    if (place.at === undefined) throw new Error(`${name}: change ${change.id} (line ${change.line}) cannot be placed: ${place.why}`)
    return { change, at: place.at }
  }).sort((a, b) => a.at - b.at || a.change.id - b.change.id)
  for (let k = 1; k < placed.length; k++) {
    if (placed[k].at < placed[k - 1].at + placed[k - 1].change.find.length) throw new Error(`${name}: changes ${placed[k - 1].change.id} and ${placed[k].change.id} overlap`)
  }
  for (const { change, at } of placed.reverse()) lines.splice(at, change.find.length, ...change.put)
  return lines.join(ending)
}

/**
 * The applied file with the changes taken out again, by search: each change's own lines are found between its lead
 * and trail and his lines put back. A change whose lead or trail touches another change's lines is found once that
 * one is out, so this goes round until none is left. Throws when a round takes none out.
 * @param {string} text
 * @param {Change[]} changes
 * @param {string} [name]
 */
export function removeChanges(text, changes, name = "the file") {
  const ending = lineEnding(text)
  if (ending === "mixed") throw new Error(`${name} has mixed line endings`)
  const lines = toLf(text).split("\n")
  let left = [...changes]
  while (left.length) {
    const before = left.length
    left = left.filter(change => {
      if (change.tail !== undefined) {
        const at = lines.length - change.tail - change.put.length
        // The last change at the end of the file is the one whose lines stand last.
        if (at < 0 || change.put.some((line, k) => lines[at + k] !== line)) return true
        lines.splice(at, change.put.length)
        return false
      }
      const run = [...change.lead, ...change.put, ...change.trail]
      const found = places(lines, run)
      if (found.length !== 1) return true
      lines.splice(found[0] + change.lead.length, change.put.length, ...change.find)
      return false
    })
    if (left.length === before) throw new Error(`${name}: change ${left[0].id} (line ${left[0].line}) cannot be taken out: its lines are not found exactly once`)
  }
  return lines.join(ending)
}

/**
 * Whether a change may be placed, by itself and without git, on a version of his file it was not made for. It is
 * accepted only when its place is found once, his lines right beside it are as they were (`near`: on each side, back
 * or on to the first line that says something, so a blank line or a bracket is never the only witness), and none of its
 * own new lines is already somewhere in his new file (`already`: a line counts when it says something and his old
 * file did not have it, which is how "he ships this now" shows). `lost` lists the names of his the change uses
 * that his new file no longer has anywhere.
 * @param {Change} change
 * @param {string} his his file as the change was made for, LF
 * @param {string} target his new file, LF
 */
export function judge(change, his, target) {
  const lines = target.split("\n")
  const place = locate(change, lines)
  // The names are looked for whether or not the place is found: a hook whose line he rewrote and whose values he
  // removed needs its own code reworked, not only a new place (the identities hook at his v0.11.0).
  const lost = change.uses.filter(name => !hasWord(target, name))
  if (place.at === undefined) return { found: false, accepted: false, why: place.why, near: false, already: 0, lost }
  const was = new Set(his.split("\n"))
  const now = new Set(lines)
  const stands = beside(lines, place.at, change.find.length, [change.near[0].length, change.near[1].length])
  const near = JSON.stringify(stands) === JSON.stringify(change.near)
  const already = change.put.filter(line => plain(line) && !was.has(line) && now.has(line)).length
  const why = already ? `${already} of its lines are already in his file` : near ? undefined : "his lines right beside the place changed"
  return { found: true, at: place.at, accepted: near && !already, why, near, already, lost }
}

/**
 * The changes to one of his files as text a person can read. Each line of code follows a `|`, so no line of his can
 * be taken for a heading and no space at a line's end is lost.
 * @param {string} file
 * @param {string} release
 * @param {Change[]} changes
 */
export function formatChanges(file, release, changes) {
  const block = (/** @type {string} */ heading, /** @type {string[]} */ lines) => lines.length ? [`== ${heading}`, ...lines.map(line => `|${line}`)] : []
  const out = [`# Atelier: the overlay's changes to ${file} of ${release}. Made by addons/atelier/scripts/overlay-export.mjs; not to be edited.`]
  for (const change of changes) {
    out.push(`@@ ${change.id} line ${change.line}`)
    out.push(...block("after", change.lead), ...block("find", change.find), ...block("before", change.trail))
    if (change.tail !== undefined) out.push(`== at end ${change.tail}`)
    out.push(...block(change.find.length ? "put" : "add", change.put))
    const beside = (/** @type {(string | null)[]} */ lines) => lines.map(line => line === null ? "-" : `|${line}`)
    out.push("== near before", ...beside(change.near[0]), "== near after", ...beside(change.near[1]))
    if (change.uses.length) out.push(`== uses ${change.uses.join(" ")}`)
  }
  return `${out.join("\n")}\n`
}

/**
 * The changes read back from `formatChanges`' text.
 * @param {string} text
 * @returns {Change[]}
 */
export function parseChanges(text) {
  /** @type {Change[]} */
  const changes = []
  /** @type {Change | undefined} */
  let change
  /** @type {(string | null)[] | undefined} */
  let into
  const lines = toLf(text).split("\n")
  if (lines.at(-1) === "") lines.pop()
  for (const line of lines) {
    const start = /^@@ (\d+) line (\d+)$/.exec(line)
    const heading = /^== (after|find|before|add|put|near before|near after|at end|uses)(?: (.*))?$/.exec(line)
    if (line.startsWith("#") && !change) continue
    if (start) {
      change = { id: Number(start[1]), line: Number(start[2]), lead: [], find: [], trail: [], put: [], near: [[], []], uses: [] }
      changes.push(change)
      into = undefined
    } else if (!change) throw new Error(`a line before the first change: ${line}`)
    else if (heading) {
      const [, name, rest] = heading
      if (name === "at end") change.tail = Number(rest)
      if (name === "uses") change.uses = (rest ?? "").split(" ").filter(Boolean)
      into = name === "after" ? change.lead : name === "find" ? change.find : name === "before" ? change.trail : name === "add" || name === "put" ? change.put
        : name === "near before" ? change.near[0] : name === "near after" ? change.near[1] : undefined
    } else if (into && line.startsWith("|")) into.push(line.slice(1))
    else if (into && line === "-") into.push(null)
    else throw new Error(`not a line of a change file: ${line}`)
  }
  for (const each of changes) if (!each.near[0].length || !each.near[1].length) throw new Error(`change ${each.id} does not name his lines beside it`)
  return changes
}
