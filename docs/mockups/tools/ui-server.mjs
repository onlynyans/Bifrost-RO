// A local server for the game UI mockups (Bifrost's own design tool; the original game has no such thing). It serves
// this checkout as it is, so a mockup under /docs/mockups/ imports the game client's own modules from /client/ and
// its stylesheet /client/style.css, and the client's requests for game files and text are answered the way a host
// answers them: /assets/<token>/<name> reads the host's own install in place (never copied), /locale/<token>/...
// reads English tables built from it (`npm run locale`, or server/locale/build.mjs --out .bifrost/locale/en). It binds
// to 127.0.0.1 only, on its own port, and never touches the host's world.
//
//   node docs/mockups/tools/ui-server.mjs [--port 8767] [--assets <install>] [--locale <folder holding en/>]
//
// Without --assets it reads the install path from the main checkout's .bifrost/config.json.
import { createServer } from "node:http"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { openAssets } from "../../../server/assets.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const argument = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback
}
const port = Number(argument("port", 8767))
const mainConfig = path.resolve(root, "../../../.bifrost/config.json")
const config = JSON.parse(await readFile(path.join(root, ".bifrost/config.json"), "utf8").catch(() => readFile(mainConfig, "utf8")).catch(() => "{}"))
const install = argument("assets", config.assets)
if (!install) throw new Error("No game install: pass --assets <folder>.")
const assets = await openAssets(install)
const locale = path.resolve(argument("locale", path.join(root, ".bifrost/locale")))

const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".md": "text/plain", ".webmanifest": "application/json" }

// A file under `base`, refusing any path that climbs out of it.
async function sendFile(response, base, relative) {
  const file = path.resolve(base, "." + path.posix.normalize("/" + relative))
  if (!file.startsWith(base)) return send(response, 403)
  const info = await stat(file).catch(() => undefined)
  if (info?.isDirectory()) return sendFile(response, base, path.posix.join(relative, "index.html"))
  if (!info) return send(response, 404)
  response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" })
  response.end(await readFile(file))
}
function send(response, status, body = "") {
  response.writeHead(status, { "content-type": "text/plain" })
  response.end(body)
}

createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname)
    if (pathname.startsWith("/assets/")) {
      const name = pathname.split("/").slice(3).join("/")
      if (name === "skin/list.json") { response.writeHead(200, { "content-type": "application/json" }); return response.end(JSON.stringify({ skins: assets.skins?.() ?? [] })) }
      const bytes = await assets.read(name).catch(() => undefined)
      if (!bytes) return send(response, 404)
      response.writeHead(200, { "content-type": "application/octet-stream" })
      return response.end(bytes)
    }
    if (pathname.startsWith("/locale/")) return sendFile(response, locale, pathname.split("/").slice(3).join("/"))
    if (pathname.startsWith("/cells/")) return send(response, 404)
    if (pathname === "/") { response.writeHead(302, { location: "/docs/mockups/" }); return response.end() }
    return sendFile(response, root, pathname.slice(1))
  } catch (error) {
    send(response, 500, String(error?.message ?? error))
  }
}).listen(port, "127.0.0.1", () => console.log(`Game UI mockups: http://127.0.0.1:${port}/docs/mockups/`))
