// The folder move, as a script (the overlay spec, section 12). It was run once, on the commit before the one that
// says so, and is kept as the record of exactly what that commit did: nothing in that commit was edited by hand.
//
//   node <this file> [--dry]      from the repository's root, on a clean working folder; --dry writes nothing
//
// What it does:
//   1. Moves every file the fork adds into addons/<feature>/ (dest below says where each goes).
//   2. Rewrites, in the fork's own files and on the fork's own lines of the owner's files, never on a line of his:
//      - relative paths in quotes that name a file or folder that exists (imports, URLs, files read), worked out
//        again from the file's new place and the target's new place;
//      - the same written inside a regular expression in a test ("\.\/fork\/admin\/pages\.mjs");
//      - path.resolve(<this file's folder>, "..", "..") that reaches the repository's root;
//      - paths given as separate words ("server", "fork", "admin") and written with slashes, in code, comments
//        and docs, and a bare "fork/names.mjs" in a comment;
//      - the marker: "Bifrost fork:" and its other forms become "Atelier:";
//      - names, by this list and no other: the five functions his files call (withForkTowns, withForkNames,
//        withForkDistricts, withForkItemTranslations, forkHomeLayout) take Atelier in Fork's place; the removal
//        test's own variable BIFROST_WITHOUT_FORK becomes BIFROST_WITHOUT_ATELIER; and the hook lines' own variable
//        `fork` becomes `atelier`, only on the fork's lines of his .mjs and .js files and only before the marker
//        comment (each such line is printed). Nothing else that says "fork" is renamed: not child_process's
//        fork, not prose, not his docs;
//      - the old file names of the tests and of the two removal helpers.
//   3. Prints what it changed by kind, and what it left that still says "fork" in a path or a marker.
// It reads which release of his the fork sits on from overlay-base.json beside it, to tell his lines from the fork's.
// It does not touch a file of his that the fork does not change, and it leaves this file's own text alone.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const dry = process.argv.includes("--dry")
const self = path.relative(process.cwd(), fileURLToPath(import.meta.url)).split(path.sep).join("/")
const git = (...args) => {
  const run = spawnSync("git", ["-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 1 << 30, windowsHide: true })
  if (run.status !== 0) throw new Error(`git ${args.slice(0, 3).join(" ")}: ${run.stderr.trim()}`)
  return run.stdout
}
if (!existsSync(".git") || !existsSync(self)) throw new Error("Run it from the repository's root.")
if (git("status", "--porcelain").trim()) throw new Error("The working folder has changes; commit or set them aside first.")
const base = JSON.parse(readFileSync(path.join(path.dirname(self), "overlay-base.json"), "utf8")).release
const list = text => text.split("\n").filter(Boolean)
const tracked = new Set(list(git("ls-files")))
const added = list(git("diff", "--name-only", "--diff-filter=A", base, "HEAD"))
const changed = list(git("diff", "--name-only", "--diff-filter=M", base, "HEAD"))
const folders = new Set()
for (const file of tracked) for (let dir = path.posix.dirname(file); dir !== "."; dir = path.posix.dirname(dir)) folders.add(dir)

// Where each of the fork's files goes. A file this gives nothing for stays where it is.
const population = /^(population|headcount)/
function dest(file) {
  let match
  if ((match = /^server\/fork\/society\/(.+)$/.exec(file))) return `addons/atelier/server/society/${match[1]}`
  if ((match = /^server\/fork\/admin\/(.+)$/.exec(file))) return `addons/${population.test(match[1]) ? "population-engine" : "atelier"}/admin/${match[1]}`
  if (file === "server/fork/population.mjs") return "addons/population-engine/server/population.mjs"
  if ((match = /^server\/fork\/locale\/(.+)$/.exec(file))) return `addons/atelier/server/locale/${match[1]}`
  if ((match = /^server\/fork\/test\/fork-(.+)$/.exec(file))) return `addons/${population.test(match[1]) ? "population-engine" : "atelier"}/test/${match[1]}`
  if ((match = /^server\/fork\/test\/(.+)$/.exec(file))) return `addons/atelier/test/${match[1]}`
  if ((match = /^server\/fork\/(tsconfig\.json|node\.d\.ts)$/.exec(file))) return `addons/atelier/${match[1]}`
  if ((match = /^server\/fork\/([^/]+)$/.exec(file))) return `addons/atelier/server/${match[1]}`
  if ((match = /^scripts\/fork\/without-fork(-hooks)?\.mjs$/.exec(file))) return `addons/atelier/scripts/without-addons${match[1] ?? ""}.mjs`
  if ((match = /^scripts\/fork\/(.+)$/.exec(file))) return `addons/${population.test(match[1]) ? "population-engine" : "atelier"}/scripts/${match[1]}`
  if ((match = /^server\/patch\/(.+)$/.exec(file))) return `addons/look-patches/server/${match[1]}`
  if (file === "scripts/patch.mjs") return "addons/look-patches/scripts/patch.mjs"
  if ((match = /^server\/test\/((?:patch|patch-layers|item-ids)\.test\.mjs)$/.exec(file))) return `addons/look-patches/test/${match[1]}`
  if (file === "docs/LOOK_PATCHES.md") return "addons/look-patches/README.md"
  if (file === "docs/population-engine-qa.md") return "addons/population-engine/qa.md"
  if (file === "release/README.md") return "addons/README.md"
  if (file === "release/overlay.md") return "addons/atelier/release-overlay.md"
  if ((match = /^release\/(population-engine|zoom-slider)\.md$/.exec(file))) return `addons/${match[1]}/release.md`
  return undefined
}
const moves = new Map(added.map(file => [file, dest(file)]).filter(([, to]) => to))
for (const to of moves.values()) if (tracked.has(to)) throw new Error(`${to} is already there`)
// Folders whose name is written in code and prose: the old one, and where most of it went.
const folderMoves = [
  ["server/fork/society", "addons/atelier/server/society"], ["server/fork/admin", "addons/atelier/admin"],
  ["server/fork/locale", "addons/atelier/server/locale"], ["server/fork/test", "addons/atelier/test"],
  ["server/fork", "addons/atelier/server"], ["scripts/fork", "addons/atelier/scripts"], ["server/patch", "addons/look-patches/server"],
]
/** A path of before the move as it is after: a moved file, or a file or pattern under a moved folder; else undefined. */
function moved(old) {
  if (moves.has(old)) return moves.get(old)
  for (const [from, to] of folderMoves) if (old === from || old.startsWith(`${from}/`)) return to + old.slice(from.length)
  return undefined
}
const known = old => tracked.has(old) || folders.has(old)

// The fork's own lines in a file of his: line numbers of the commit's version, from git's own count.
function forkLines(file) {
  const lines = new Set()
  for (const match of git("diff", "-U0", base, "HEAD", "--", file).matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let k = 0; k < Number(match[2] ?? 1); k++) lines.add(Number(match[1]) + k)
  }
  return lines
}

const variableLines = []
const counts = {}
const count = kind => { counts[kind] = (counts[kind] ?? 0) + 1 }
const relative = (fromFile, target) => {
  const to = path.posix.relative(path.posix.dirname(fromFile), target) || "."
  return to.startsWith(".") ? to : `./${to}`
}
const hisFolders = [...new Set(changed.map(file => path.posix.dirname(file)))]
const escape = text => text.replaceAll(".", "\\.").replaceAll("/", "\\/")
const unescape = text => text.replaceAll("\\.", ".").replaceAll("\\/", "/")
const code = /\.(mjs|js|json|html|ts)$/

/** One line of `oldFile`, which will be `newFile`, rewritten. `his` says the file is one of the owner's. */
function rewrite(line, oldFile, newFile, his) {
  let out = line
  const here = path.posix.dirname(oldFile)
  const wasMoved = oldFile !== newFile
  // Relative paths in quotes, and in a Markdown link, that name something that exists.
  const again = (whole, open, rel, close) => {
    if (rel.includes("${") || /^[./]*$/.test(rel)) return whole
    const [, plain, tail] = /^([^?#]*)(.*)$/.exec(rel)
    const slash = plain.endsWith("/") ? "/" : ""
    const old = path.posix.normalize(path.posix.join(here, plain)).replace(/\/$/, "")
    if (old.startsWith("..") || !known(old)) return whole
    const target = moved(old) ?? old
    if (target === old && !wasMoved) return whole
    const next = relative(newFile, target) + slash + tail
    if (next === rel) return whole
    count("a relative path")
    return `${open}${next}${close}`
  }
  if (code.test(oldFile)) out = out.replace(/(["'`])(\.\.?\/[^"'`\s]*)(\1)/g, again)
  if (oldFile.endsWith(".md")) out = out.replace(/(\]\()(\.\.?\/[^)\s]*|[\w][\w./-]*\.(?:md|mjs|json|yml|sh))(\))/g, (whole, open, rel, close) => again(whole, open, rel.startsWith(".") ? rel : `./${rel}`, close).replace(/^\]\(\.\/(?!\.)/, rel.startsWith(".") ? "](./" : "]("))
  // The same inside a regular expression in a test: the folder it is relative to is one of his changed files'.
  if (/\.test\.mjs$/.test(oldFile)) out = out.replace(/(?:\\\.){1,2}\\\/(?:[A-Za-z0-9_-]|\\\.|\\\/)+/g, whole => {
    const rel = unescape(whole)
    const found = new Set()
    for (const folder of hisFolders) {
      const old = path.posix.normalize(path.posix.join(folder, rel))
      if (moves.has(old)) found.add(relative(`${folder}/x`, moves.get(old)))
    }
    if (found.size !== 1) return whole
    count("a relative path inside a regular expression")
    return escape([...found][0])
  })
  // The repository's root, reached from this file's own folder.
  if (wasMoved) out = out.replace(/path\.resolve\((import\.meta\.dirname|path\.dirname\(fileURLToPath\(import\.meta\.url\)\)), ((?:"\.\."(?:, )?)+|"\.\.(?:\/\.\.)*")\)/g, (whole, folder, ups) => {
    const depth = ups.split("..").length - 1
    if (depth !== here.split("/").length) return whole
    const next = Array(path.posix.dirname(newFile).split("/").length).fill("..")
    count("a path to the repository's root")
    return `path.resolve(${folder}, ${ups.includes('", "') || ups === '".."' ? next.map(up => `"${up}"`).join(", ") : `"${next.join("/")}"`})`
  })
  // A path given as separate words.
  out = out.replace(/"(server|scripts)", "(fork|patch)"((?:, "[^"]+")*)/g, (whole, first, second, rest) => {
    const old = [first, second, ...[...rest.matchAll(/"([^"]+)"/g)].map(match => match[1])].join("/")
    const next = moved(old)
    if (!next) return whole
    count("a path in separate words")
    return next.split("/").map(part => `"${part}"`).join(", ")
  })
  // A path written with slashes, plain and inside a regular expression, and a bare fork/<file>.
  const paths = /(?<![\w./-])((?:server\/fork|scripts\/fork|server\/patch)(?:\/[\w.*-]+)*|scripts\/patch\.mjs|release\/(?:README|overlay|population-engine|zoom-slider)\.md|docs\/(?:LOOK_PATCHES|population-engine-qa)\.md|server\/test\/(?:patch|patch-layers|item-ids)\.test\.mjs)(?![\w-])/g
  // (A path that starts with "./" in a comment's command line is the same path.)
  out = out.replace(/(?<![\w.-])\.\/((?:server\/fork|scripts\/fork|server\/patch)(?:\/[\w.*-]+)*)/g, (whole, old) => {
    const next = moved(old)
    if (!next) return whole
    count("a path with slashes")
    return `./${next}`
  })
  out = out.replace(paths, whole => {
    const dot = /\.$/.test(whole) ? "." : ""
    const next = moved(dot ? whole.slice(0, -1) : whole)
    if (!next) return whole
    count("a path with slashes")
    return next + dot
  })
  out = out.replace(/(?<![\w./\\-])((?:server\\\/fork|scripts\\\/fork|server\\\/patch)(?:\\\/(?:[\w*-]|\\\.)+)*)/g, whole => {
    const next = moved(unescape(whole))
    if (!next) return whole
    count("a path inside a regular expression")
    return escape(next)
  })
  out = out.replace(/(?<![\w./-])fork\/([\w./-]*[\w])/g, (whole, rest) => {
    const old = `server/fork/${rest}`
    if (!known(old)) return whole
    count("a bare fork/<file>")
    return moved(old)
  })
  // The marker, in its forms.
  const marked = out.replaceAll("Bifrost fork's ", "Atelier's ").replaceAll("Bifrost fork, living world (", "Atelier (").replaceAll("Bifrost fork, ", "Atelier, ").replaceAll("(Bifrost fork)", "(Atelier)").replaceAll("Bifrost fork:", "Atelier:")
  if (marked !== out) count("the marker")
  out = marked
  // The names his files call, and the hook lines' own variable.
  const named = out.replace(/\bwithFork(?=Towns\b|Names\b|Districts\b|ItemTranslations\b)/g, "withAtelier").replace(/\bforkHomeLayout\b/g, "atelierHomeLayout").replace(/\bBIFROST_WITHOUT_FORK\b/g, "BIFROST_WITHOUT_ATELIER")
  if (named !== out) count("a function's name")
  out = named
  if (his && /\.(mjs|js)$/.test(oldFile)) {
    const at = out.search(/ ?\/\/ Atelier:/)
    const head = (at < 0 ? out : out.slice(0, at)).replace(/\bfork\b/g, "atelier")
    if (head !== (at < 0 ? out : out.slice(0, at))) { count("the hook variable"); variableLines.push(`${oldFile}: ${head.trim().slice(0, 110)}`) }
    out = at < 0 ? head : head + out.slice(at)
  }
  // The old names of the tests and the removal helpers, where only the name is written.
  const renamed = out.replace(/\bfork-([a-z0-9-]+\.test\.mjs)\b/g, "$1").replace(/\bfork-society-fakes\.mjs\b/g, "society-fakes.mjs").replace(/\bwithout-fork(-hooks)?\.mjs\b/g, "without-addons$1.mjs")
  if (renamed !== out) count("a file's old name")
  return renamed
}

const binary = bytes => bytes.subarray(0, 8000).includes(0)
const leftovers = []
let rewritten = 0
for (const file of [...added, ...changed]) {
  const to = moves.get(file) ?? file
  const bytes = readFileSync(file)
  let result = bytes
  if (!binary(bytes) && file !== self) {
    const his = changed.includes(file)
    const mine = his ? forkLines(file) : undefined
    const lines = bytes.toString("latin1").split("\n")
    const next = lines.map((line, index) => {
      if (mine && !mine.has(index + 1)) return line
      const end = line.endsWith("\r") ? "\r" : ""
      const out = rewrite(end ? line.slice(0, -1) : line, file, to, his)
      if (/Bifrost fork|(?<![\w-])(?:server|scripts)[\\/]+fork\b|"fork"/.test(out)) leftovers.push(`${to}:${index + 1}: ${out.trim().slice(0, 150)}`)
      return out + end
    })
    if (next.join("\n") !== lines.join("\n")) rewritten++
    result = Buffer.from(next.join("\n"), "latin1")
  }
  if (dry) continue
  if (to !== file) {
    mkdirSync(path.dirname(to), { recursive: true })
    git("mv", file, to)
  }
  if (!result.equals(bytes)) writeFileSync(to, result)
}
console.log(`${dry ? "Would move" : "Moved"} ${moves.size} files; rewrote lines in ${rewritten} files (the fork's ${added.length} and ${changed.length} of his it changes).`)
for (const [kind, times] of Object.entries(counts).sort()) console.log(`  ${String(times).padStart(4)}  ${kind}`)
const by = {}
for (const to of moves.values()) { const key = to.split("/").slice(0, 2).join("/"); by[key] = (by[key] ?? 0) + 1 }
console.log(`Into: ${Object.entries(by).map(([key, times]) => `${key} ${times}`).join(", ")}.`)
console.log(`The hook variable, renamed on these ${variableLines.length} lines of his files:`)
for (const line of variableLines) console.log(`  ${line}`)
console.log(`Left for a person (${leftovers.length} lines that still name the fork in a path or a marker):`)
for (const line of leftovers) console.log(`  ${line}`)
