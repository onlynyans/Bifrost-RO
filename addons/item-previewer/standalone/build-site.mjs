// Puts the standalone item previewer's site together in one folder, for GitHub Pages: the page, every module it
// imports (followed from standalone.mjs, so only what it uses is copied), the stylesheets, and the tables
// build-tables.mjs made. Files keep the places a Bifrost host serves them at (client/ at the root, each add-on's
// web/ folder at addons/<name>/, server/ under the root), so the same relative imports work on a host and on the
// site. This folder is the one part of the add-on the host does not serve: it goes on the site as it is, at
// addons/item-previewer/standalone/. No game files are copied.
//
//   node addons/item-previewer/standalone/build-site.mjs --tables <dir from build-tables.mjs> --out <dir>
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"

const repo = path.resolve(import.meta.dirname, "../../..")
const page = "addons/item-previewer/standalone/"

// Where a site path comes from in the repository: this folder and server/ as they are, the rest of an add-on from
// its web/ folder, and everything else from client/.
export function source(sitePath) {
  if (sitePath.startsWith(page) || sitePath.startsWith("server/")) return path.join(repo, sitePath)
  const addon = /^addons\/([^/]+)\/(.+)$/.exec(sitePath)
  return addon ? path.join(repo, "addons", addon[1], "web", addon[2]) : path.join(repo, "client", sitePath)
}

// The modules one module imports, statically or with import(), as site paths.
function importsOf(sitePath, code) {
  const found = new Set()
  for (const match of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)) {
    if (!match[1].startsWith(".")) continue
    found.add(path.posix.normalize(path.posix.join(path.posix.dirname(sitePath), match[1])))
  }
  return found
}

/** The site paths of every module the standalone page loads, from its entry module down. */
export async function moduleTree(entry = `${page}standalone.mjs`) {
  const seen = new Set()
  const queue = [entry]
  while (queue.length) {
    const sitePath = queue.pop()
    if (seen.has(sitePath)) continue
    if (sitePath.startsWith("..")) throw new Error(`A module reaches outside the site: ${sitePath}`)
    seen.add(sitePath)
    queue.push(...importsOf(sitePath, await readFile(source(sitePath), "utf8")))
  }
  return [...seen].sort()
}

// A page at the site's root (and at item-previewer/) that sends visitors on to the previewer.
const redirect = target => `<!doctype html>
<meta charset="utf-8">
<title>Bifrost · Item Previewer</title>
<meta http-equiv="refresh" content="0; url=${target}">
<a href="${target}">Open the item previewer</a>
`

async function main(args) {
  const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  const tables = flag("--tables")
  const out = flag("--out")
  if (!tables || !out) throw new Error("Usage: node build-site.mjs --tables <dir> --out <dir>")
  await rm(out, { recursive: true, force: true })
  const files = [...(await moduleTree()), `${page}index.html`, "addons/item-previewer/preview.css", "addons/item-previewer/job-lines.json", "style.css"]
  for (const sitePath of files) {
    await mkdir(path.dirname(path.join(out, sitePath)), { recursive: true })
    await copyFile(source(sitePath), path.join(out, sitePath))
  }
  await mkdir(path.join(out, page, "data"), { recursive: true })
  for (const name of ["items.json", "jobs.json", "manifest.json"]) await copyFile(path.join(tables, name), path.join(out, page, "data", name))
  await writeFile(path.join(out, "index.html"), redirect(page))
  await mkdir(path.join(out, "item-previewer"), { recursive: true })
  await writeFile(path.join(out, "item-previewer", "index.html"), redirect(`../${page}`))
  // GitHub Pages runs Jekyll unless told not to, and Jekyll leaves out folders that start with "_".
  await writeFile(path.join(out, ".nojekyll"), "")
  console.log(`Wrote the item previewer's site (${files.length} files) to ${out}.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
