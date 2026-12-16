// @ts-check
// Atelier: the overlay's forecast (addons/atelier/release-overlay.md): how today's overlay would fit a newer state of the
// owner's. It is a preview of the next rebase, never a replacement for it. Each of the fork's changes to his files
// (the notices' too, since a rebase carries them) is tried on his newer file by the rule in overlay-lib.mjs (judge),
// and compared with git's own merge of that file, which is what a rebase does:
//   found      his lines that find the place occur once (a change at the end of a file is always found);
//   confirmed  the lines it would write, with his line on each side, stand in the merge's result, outside any
//              conflict;
//   wrong      lines of its own are already in his file, or a clean merge has them elsewhere;
//   accepted   found, his lines right beside the place are as they were, and none of its lines is his already.
// Run it with: node addons/atelier/scripts/overlay-export.mjs --forecast <his tag or branch> [--markdown]
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { buildOverlay, commitOf, git, readTree, text, withNotices } from "./overlay-export.mjs"
import { judge, places, toLf } from "./overlay-lib.mjs"

/** @typedef {import("./overlay-lib.mjs").Bytes} Bytes */
/** @typedef {import("./overlay-export.mjs").Overlay} Overlay */
/** @typedef {import("./overlay-export.mjs").Tree} Tree */

/**
 * How the overlay made from `snapshot` would fit `target`, a newer state of his. Every change (the notices'
 * too, since a rebase carries them) is tried by the rule, and compared with git's merge of the file: `confirmed`
 * when the lines it would write, with his line on each side, stand in the merge's result; `wrong` when lines of
 * its own are already in his file or a clean merge has them elsewhere.
 * @param {{ release: string, target: string, snapshot?: string }} options
 */
export function forecast({ release, target, snapshot = "HEAD" }) {
  const record = forecastFiles({ overlay: buildOverlay({ release, snapshot }), his: readTree(release), ours: readTree(snapshot), theirs: readTree(target) })
  return { release, target, targetCommit: commitOf(target), snapshot: commitOf(snapshot), ...record }
}

/**
 * The forecast's count over three sets of files: his release (`his`), the fork on it (`ours`, which `overlay` was
 * made from) and his newer state (`theirs`).
 * @param {{ overlay: Overlay, his: Tree, ours: Tree, theirs: Tree }} sets
 */
export function forecastFiles({ overlay, his, ours, theirs }) {
  const scratch = mkdtempSync(path.join(tmpdir(), "bifrost-overlay-"))
  /** @type {any[]} */
  const rows = []
  let conflicts = 0
  try {
    for (const file of new Set([...overlay.changes.keys(), ...overlay.notices.changes.keys()])) {
      const changes = withNotices(overlay, file)
      const now = theirs.get(file)
      if (!now) { rows.push(...changes.map(change => ({ file, change, found: false, accepted: false, why: "his file is gone", lost: [] }))); continue }
      const was = toLf(text(/** @type {Bytes} */ (his.get(file))))
      for (const [name, bytes] of /** @type {[string, Bytes][]} */ ([["ours", ours.get(file)], ["base", his.get(file)], ["theirs", now]])) writeFileSync(path.join(scratch, name), bytes)
      const merge = git(["merge-file", "-p", "ours", "base", "theirs"], { cwd: scratch, allow: true, bytes: true })
      if (merge.status < 0 || merge.status > 127) throw new Error(`git merge-file failed on ${file}`)
      conflicts += merge.status
      // The merge's result without its conflict blocks: lines inside one are nobody's settled result.
      let inConflict = false
      const merged = toLf(text(merge.bytes)).split("\n").filter(line => {
        if (line.startsWith("<<<<<<< ")) inConflict = true
        const keep = !inConflict
        if (line.startsWith(">>>>>>> ")) inConflict = false
        return keep
      })
      const lines = toLf(text(now)).split("\n")
      for (const change of changes) {
        const verdict = judge(change, was, toLf(text(now)))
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
    changes: rows.length, found: found.length, confirmed: found.filter(row => row.merges === "confirmed" && !row.wrong).length,
    wrong: found.filter(row => row.wrong).length, accepted: accepted.length,
    acceptedConfirmed: accepted.filter(row => row.merges === "confirmed").length, acceptedWrong: accepted.filter(row => row.wrong).length,
    forPerson: rows.length - accepted.length, conflicts,
    // The fork's own files that his newer state has under the same name: he may ship them now.
    taken: [...overlay.files.keys(), ...overlay.notices.files.keys()].filter(file => theirs.has(file)).sort(),
    person: rows.filter(row => !row.accepted).map(row => ({ file: row.file, line: row.change.line, why: row.why, hook: row.change.put.some((/** @type {string} */ line) => line.includes("Atelier:")) })),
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
