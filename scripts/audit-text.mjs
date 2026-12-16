// Fails when Korean, Chinese or Japanese text, or Korean text misread as Latin-1, appears in the client
// source. Game text is English and comes from the locale tables; the only Korean allowed anywhere is in
// resource paths, which the client builds from escapes.
//
//   node scripts/audit-text.mjs
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const folders = ["client", "server", "addons"] // Atelier: the add-ons' text is audited too.
const skip = new Set(["test", "vendor", "fixtures"])
const extensions = new Set([".mjs", ".js", ".html", ".css", ".json"])
const foreign = /[ᄀ-ᇿ぀-ヿ㄰-㆏㐀-䶿一-鿿가-힯＀-￯]/u
const mojibake = /[À-ß][\u0080-¿¡-ÿ]{2,}|[°-ÿ]{4,}/u

async function* walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue
    const location = path.join(directory, entry.name)
    if (entry.isDirectory()) yield* walk(location)
    else if (extensions.has(path.extname(entry.name))) yield location
  }
}

const offenders = []
for (const folder of folders) {
  for await (const file of walk(path.join(root, folder))) {
    // The locale builder and format parsers legitimately mention Korean resource names while reading data.
    const relative = path.relative(root, file).split(path.sep).join("/")
    if (/^(?:server[/](?:locale|lua)[/]|client[/]formats[/]|server[/]grf[.]mjs)/.test(relative)) continue
    const lines = (await readFile(file, "utf8")).split(/\r?\n/)
    lines.forEach((line, index) => {
      if (foreign.test(line) || mojibake.test(line)) offenders.push(`${relative}:${index + 1}: ${line.trim().slice(0, 100)}`)
    })
  }
}

if (offenders.length) {
  console.error(`Found ${offenders.length} line(s) with non-English text:\n${offenders.join("\n")}`)
  process.exitCode = 1
} else {
  console.log("No Korean, Chinese, Japanese or mojibake text in the client or server source.")
}
