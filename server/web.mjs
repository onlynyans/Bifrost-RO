// The HTTP side of the host: the Bifrost browser client, game resources from the host's Ragnarok
// installation, and the English text tables. The Go bridge sits in front of this server, adds the
// game WebSockets and forwards everything else here.
import { createReadStream } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { battlegroundTiers } from "./admin.mjs"
import { normalizeName } from "./grf.mjs"

const compressBytes = promisify(gzip)
// Encoded copies follow the lifetime of the raw cache entries; concurrent guests share the same work.
const compressedBytes = new WeakMap()
const compressedAssets = new Set([".act", ".bmp", ".gat", ".gnd", ".lub", ".lua", ".pal", ".rsm", ".rsm2", ".rsw", ".spr", ".str", ".tga", ".txt", ".xml"])

const staticTypes = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2",
}
const assetTypes = {
  ".bmp": "image/bmp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".tga": "image/x-tga",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".txt": "text/plain; charset=utf-8",
}
const assetExtensions = new Set([
  ".act", ".bmp", ".gat", ".gnd", ".jpg", ".jpeg", ".lub", ".lua", ".mp3", ".ogg", ".pal", ".png", ".rsm",
  ".rsm2", ".rsw", ".spr", ".str", ".tga", ".txt", ".wav", ".xml",
])
const assetRoots = /^(?:data|system|systemen|bgm|skin)\//

// The client folders that are served as the web application. Tests and vendored build files stay private.
const clientFiles = /^\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:html|css|mjs|js|json|webmanifest|svg|png|webp|ico|woff2)$/

// Atelier: An add-on's folder name under addons/ (addons/item-previewer).
const addonName = /^[a-z0-9][a-z0-9-]*$/

class Cache {
  #entries = new Map()
  #size = 0
  constructor(limit) { this.limit = limit }
  get(key) {
    const value = this.#entries.get(key)
    if (value) {
      this.#entries.delete(key)
      this.#entries.set(key, value)
    }
    return value
  }
  set(key, value) {
    if (value.length > this.limit / 8) return
    this.#entries.set(key, value)
    this.#size += value.length
    for (const [oldest, old] of this.#entries) {
      if (this.#size <= this.limit) break
      this.#entries.delete(oldest)
      this.#size -= old.length
    }
  }
}

// `cells(map)` gives the game server's walkable cells of a map ({ width, height, cells }), see mapcache.mjs.
// `hd` holds the sharper map textures the host has made ({ has, read }), see hd.mjs.
// `battleground` is the host's battleground bots ({ state, choose }), see battleground-crew.mjs.
// Atelier: `addons` is the folder of Bifrost's add-ons (addons/<name>/). Only an add-on's web/ folder is served, at
// /addons/<name>/ beside the client, whose modules its pages import from the site root; whatever else the add-on
// holds (server code, written content, tests) never reaches a browser.
export async function startWeb({ assets, client, addons, locale, token, cells, hd, battleground, spectate, preferences, world, log = () => {} }) {
  const cache = new Cache(256 * 1024 * 1024)
  const pending = new Map()
  const unreadable = new Set()
  const assetsPrefix = `/assets/${token}/`
  const localePrefix = `/locale/${token}/`
  const cellsPrefix = `/cells/${token}/`
  const battlegroundMode = `/battleground/${token}/mode`

  const generatedAsset = name => world && /^data\/(?:bw_[a-z0-9_]{1,8}\.(?:rsw|gat|gnd)|texture\/bw_grass\.bmp)$/.test(name)
  async function readAsset(name) {
    if(generatedAsset(name))return readFile(path.join(world.store.folder,"active","assets",name)).catch(()=>undefined)
    const cached = cache.get(name)
    if (cached) return cached
    let read = pending.get(name)
    if (!read) {
      // A file the installation keeps unreadable (some archives scramble their entries) is, to the
      // client, a file that is not there: it asks once and makes do without.
      read = assets.read(name).then(bytes => {
        if (bytes) cache.set(name, bytes)
        return bytes
      }, error => {
        if (!unreadable.has(name)) log(`Not served: ${error.message}`)
        unreadable.add(name)
        return undefined
      }).finally(() => pending.delete(name))
      pending.set(name, read)
    }
    return read
  }

  async function sendFile(request, response, file, type) {
    const info = await stat(file).catch(() => null)
    if (!info?.isFile()) return notFound(response)
    response.writeHead(200, { "Content-Type": type, "Content-Length": info.size, "Cache-Control": "no-cache" })
    if (request.method === "HEAD") return response.end()
    const stream = createReadStream(file)
    stream.on("error", () => response.destroy())
    response.on("close", () => stream.destroy())
    stream.pipe(response)
  }

  function notFound(response, message = "Not found") {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
    response.end(message)
  }

  async function sendBytes(request, response, bytes, type, cacheControl, { compress = /^(?:text|application\/json)/.test(type) } = {}) {
    const headers = { "Content-Type": type, "Cache-Control": cacheControl }
    if (compress) headers.Vary = "Accept-Encoding"
    if (compress && /\bgzip\b/.test(request.headers["accept-encoding"] ?? "") && bytes.length > 1024) {
      let encoded = compressedBytes.get(bytes)
      if (!encoded) {
        encoded = compressBytes(bytes)
        compressedBytes.set(bytes, encoded)
        encoded.catch(() => compressedBytes.delete(bytes))
      }
      const compressed = await encoded
      if (compressed.length < bytes.length) {
        bytes = compressed
        headers["Content-Encoding"] = "gzip"
      }
    }
    headers["Content-Length"] = bytes.length
    response.writeHead(200, headers)
    response.end(request.method === "HEAD" ? undefined : bytes)
  }

  const server = createServer(async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff")
    response.setHeader("Referrer-Policy", "no-referrer")
    try {
      const url = new URL(request.url, "http://localhost")
      const pathname = decodeURIComponent(url.pathname)
      if(pathname.startsWith("/world/")) {
        const prefix=`/world/${token}/`
        if(!world||!pathname.startsWith(prefix)){response.writeHead(403);return response.end("Invalid invite")}
        return await world.handle(request,response,pathname.slice(prefix.length),url)
      }
      if (pathname.startsWith("/preferences/")) {
        const prefix = `/preferences/${token}/`
        if (!preferences || !pathname.startsWith(prefix)) {
          response.writeHead(403)
          return response.end("Invalid invite")
        }
        return await preferences.handle(request, response, pathname.slice(prefix.length))
      }
      if (pathname.startsWith("/battleground/")) return await answerBattleground(request, response, pathname)
      // Spectator links (server/spectate.mjs): a live stream for a viewer, and what it watches.
      if (pathname.startsWith("/watch/")) {
        if (!pathname.startsWith(`/watch/${token}/`) || !spectate) {
          response.writeHead(403, { "Content-Type": "text/plain" })
          return response.end("Invalid invite")
        }
        return await spectate.handle(request, response, pathname.slice(`/watch/${token}/`.length), url)
      }
      if (!["GET", "HEAD"].includes(request.method)) {
        response.writeHead(405, { Allow: "GET, HEAD" })
        return response.end()
      }
      if (pathname.startsWith("/assets/")) {
        if (!pathname.startsWith(assetsPrefix)) {
          response.writeHead(403, { "Content-Type": "text/plain" })
          return response.end("Invalid invite")
        }
        const name = normalizeName(pathname.slice(assetsPrefix.length))
        // The install's skins and what each has, for the Options window's Skin choice.
        if (name === "skin/list.json") {
          const list = Buffer.from(JSON.stringify({ skins: assets.skins?.() ?? [] }))
          return await sendBytes(request, response, list, "application/json; charset=utf-8", "private, no-cache")
        }
        if (!assetRoots.test(name) || !assetExtensions.has(path.posix.extname(name))) return notFound(response)
        // A player who wants the host's sharper map textures asks with ?hd=1 and gets one where the host
        // has made it: a PNG, whatever the game's own file is. Otherwise the game's own, as always.
        if (hd && url.searchParams.get("hd") === "1" && hd.has(name)) {
          const key = `hd:${name}`
          let sharper = cache.get(key)
          if (!sharper) {
            sharper = await hd.read(name)
            if (sharper) cache.set(key, sharper)
          }
          if (sharper) return await sendBytes(request, response, sharper, assetTypes[".png"], "private, max-age=86400")
        }
        const bytes = await readAsset(name)
        if (!bytes) return notFound(response, "Asset not found")
        return await sendBytes(request, response, bytes, assetTypes[path.posix.extname(name)] ?? "application/octet-stream", generatedAsset(name) ? "private, no-cache" : "private, max-age=86400", { compress: compressedAssets.has(path.posix.extname(name)) })
      }
      // The server's walkable cells of a map: u16 width, u16 height, then one byte per cell (1 = walkable),
      // row by row from the south-west corner.
      if (pathname.startsWith("/cells/")) {
        const name = pathname.slice(cellsPrefix.length)
        if (!pathname.startsWith(cellsPrefix) || !/^[a-z0-9_@-]+$/i.test(name)) {
          response.writeHead(403, { "Content-Type": "text/plain" })
          return response.end("Invalid invite")
        }
        const map = await cells?.(name)
        if (!map) return notFound(response, "The game server has no such map")
        const body = Buffer.alloc(4 + map.cells.length)
        body.writeUInt16LE(map.width, 0)
        body.writeUInt16LE(map.height, 2)
        body.set(map.cells, 4)
        return await sendBytes(request, response, body, "application/octet-stream", name.startsWith("bw_") ? "private, no-cache" : "private, max-age=3600", { compress: true })
      }
      if (pathname.startsWith("/locale/")) {
        if (!pathname.startsWith(localePrefix) || !/^[a-z0-9_/-]+\.json$/i.test(pathname.slice(localePrefix.length))) {
          response.writeHead(403, { "Content-Type": "text/plain" })
          return response.end("Invalid invite")
        }
        if(world && pathname.slice(localePrefix.length)==="en/quests.json") {
          const base=JSON.parse(await readFile(path.join(locale,"en/quests.json"),"utf8"))
          const extra=JSON.parse(await readFile(path.join(world.store.folder,"active/quests.json"),"utf8").catch(()=>"{}"))
          return sendBytes(request,response,Buffer.from(JSON.stringify({...base,...extra})),"application/json","private, no-cache")
        }
        return sendJson(request, response, path.join(locale, pathname.slice(localePrefix.length)))
      }
      if (pathname === "/") return sendFile(request, response, path.join(client, "index.html"), staticTypes[".html"])
      if (pathname.startsWith("/addons/")) {
        const [, name, ...rest] = pathname.slice(1).split("/")
        const file = `/${rest.join("/")}`
        if (!addons || !addonName.test(name ?? "")) return notFound(response)
        // Atelier: An add-on's address without the closing slash goes to its page, so links inside it resolve there.
        if (!rest.length) {
          response.writeHead(301, { Location: `/addons/${name}/` })
          return response.end()
        }
        if (file === "/") return sendFile(request, response, path.join(addons, name, "web", "index.html"), staticTypes[".html"])
        const type = staticTypes[path.extname(file)]
        if (!type || !clientFiles.test(file)) return notFound(response)
        return sendFile(request, response, path.join(addons, name, "web", file.slice(1)), type)
      }
      const type = staticTypes[path.extname(pathname)]
      if (!type || !clientFiles.test(pathname) || pathname.startsWith("/test/")) return notFound(response)
      return sendFile(request, response, path.join(client, pathname.slice(1)), type)
    } catch (error) {
      log(`Request failed: ${error.message}`)
      if (response.headersSent) return response.destroy()
      response.writeHead(500, { "Content-Type": "text/plain" })
      response.end("Could not read the resource")
    }
  })

  // The battleground bots' gear (Bifrost's own): GET gives { bots, tier, pending? }, and POST { "tier": "bis" }
  // picks another and gives the same. This is the one route that takes a POST. 409 says the host has the bots off.
  async function answerBattleground(request, response, pathname) {
    const refuse = (status, message, headers = {}) => {
      response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers })
      response.end(message)
    }
    if (!pathname.startsWith(`/battleground/${token}/`)) return refuse(403, "Invalid invite")
    if (pathname !== battlegroundMode || !battleground) return notFound(response)
    let mode
    if (request.method === "POST") {
      const { tier } = await readJson(request) ?? {}
      if (!battlegroundTiers.includes(tier)) return refuse(400, `The tier is one of ${battlegroundTiers.join(", ")}.`)
      mode = await battleground.choose(tier)
    } else if (["GET", "HEAD"].includes(request.method)) {
      mode = await battleground.state()
    } else {
      return refuse(405, "", { Allow: "GET, HEAD, POST" })
    }
    const body = Buffer.from(JSON.stringify(mode))
    response.writeHead(request.method === "POST" && !mode.bots ? 409 : 200, {
      "Content-Type": staticTypes[".json"], "Cache-Control": "no-store", "Content-Length": body.length,
    })
    response.end(request.method === "HEAD" ? undefined : body)
  }

  // A small JSON body, or nothing when it is too large or not JSON.
  async function readJson(request, limit = 1024) {
    let text = ""
    for await (const chunk of request) {
      text += chunk
      if (text.length > limit) return undefined
    }
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  }

  // JSON tables are static for a host run, so they can be cached by the browser for the session.
  async function sendJson(request, response, file) {
    const root = path.resolve(locale)
    if (!path.resolve(file).startsWith(root + path.sep)) return notFound(response)
    const info = await stat(file).catch(() => null)
    if (!info?.isFile()) return notFound(response)
    return await sendBytes(request, response, await readFile(file), staticTypes[".json"], "private, max-age=3600")
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  return server
}
