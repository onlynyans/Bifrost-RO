// @ts-check
// Bifrost fork, living world (spec 01, "Start-up, settings and content"): the layer's files, all in
// .bifrost/world/society/, and the lock that keeps them to one writer. The lock is a file holding the process id of
// the bot process that owns the layer; a second bot process finds it and writes nothing. Whole files are written
// with the upstream's `atomicJson` (server/world/store.mjs), so a reader never sees half a file; the talk record is
// appended to. It must not decide what is written or when (index.mjs and log.mjs do), reach into bots, or touch any
// file outside its folder, least of all the upstream's lives.json.
import { appendFile, mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { atomicJson } from "../../world/store.mjs"

/** A lock whose holder hasn't renewed it for this long is stale, ms: the holder renews every 30 seconds. */
export const lockStale = 120000
/** Windows refuses to replace a file another process has open for a moment (the page reading live.json). */
const busyCodes = new Set(["EPERM", "EBUSY", "EACCES"])

/** Whether a process is running: signal 0 only asks. @param {number} pid */
function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM"
  }
}

/**
 * @typedef {{ map: string, day: string, name: string, bytes: number }} TalkFile  one day's record for one map
 * @typedef {ReturnType<typeof createStore>} Store
 */

/**
 * The layer's files under `root`. The process id, the liveness check and the clock can be replaced in tests.
 * @param {string} root  the checkout, which holds .bifrost
 * @param {{ pid?: number, alive?: (pid: number) => boolean, now?: () => number }} [options]
 */
export function createStore(root, { pid = process.pid, alive = isAlive, now = Date.now } = {}) {
  const folder = path.join(root, ".bifrost", "world", "society")
  const lockFile = path.join(folder, "lock.json")
  let held = false
  const at = (/** @type {string} */ name) => path.join(folder, ...name.split("/"))
  const missing = (/** @type {unknown} */ error) => /** @type {NodeJS.ErrnoException} */ (error)?.code === "ENOENT"
  const readLock = async () => {
    try {
      return /** @type {{ pid?: number, at?: number }} */ (JSON.parse(await readFile(lockFile, "utf8")))
    } catch {
      return undefined
    }
  }
  return {
    folder,
    /** The admin page's settings, which hold the game server's area_size (settings.mjs `areaSizeFrom`). */
    adminRates: path.join(root, ".bifrost", "admin-rates.json"),
    /** Whether this process may write. */
    held: () => held,
    /**
     * Takes the lock, unless a running process holds a fresh one. A lock left by a process that ended, or that
     * stopped renewing it, is taken over. Two processes starting at the same instant could both take a stale lock;
     * `renew` settles that within 30 seconds, since the one that finds the other's id there lets go.
     */
    async takeLock() {
      await mkdir(folder, { recursive: true })
      for (let attempt = 0; attempt < 2 && !held; attempt++) {
        try {
          await writeFile(lockFile, JSON.stringify({ pid, at: now() }), { flag: "wx" })
          held = true
        } catch (error) {
          if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") throw error
          const holder = await readLock()
          const theirs = holder && Number.isInteger(holder.pid) && holder.pid !== pid
          if (theirs && alive(/** @type {number} */ (holder.pid)) && now() - (holder.at ?? 0) < lockStale) return false
          await unlink(lockFile).catch(() => {})
        }
      }
      // Temporary files a killed process left behind (atomicJson writes one, then renames it).
      if (held) for (const name of await readdir(folder).catch(() => [])) if (name.endsWith(".tmp")) await unlink(path.join(folder, name)).catch(() => {})
      return held
    },
    /** Renews the lock; returns false, and stops writing, once another process's id is found in it. */
    async renew() {
      if (!held) return false
      const holder = await readLock()
      if (holder && Number.isInteger(holder.pid) && holder.pid !== pid) return (held = false)
      await atomicJson(lockFile, { pid, at: now() })
      return true
    },
    /** Lets the lock go, for a clean stop; a killed process leaves it, and the next start takes it over. */
    async release() {
      if (!held) return
      held = false
      await unlink(lockFile).catch(() => {})
    },
    /** A file's text, or undefined when there is none. @param {string} file  an absolute path */
    async readText(file) {
      try {
        return await readFile(file, "utf8")
      } catch (error) {
        if (missing(error)) return undefined
        throw error
      }
    },
    /** One of the layer's files by name, such as settings.json. @param {string} name */
    path: at,
    /**
     * One of the layer's JSON files, or `fallback` when it is missing or cut off: a damaged file must not stop the
     * layer, and everything kept here can be rebuilt.
     * @param {string} name
     * @param {unknown} [fallback]
     */
    async readJson(name, fallback) {
      try {
        return JSON.parse(await readFile(at(name), "utf8"))
      } catch {
        return fallback
      }
    },
    /**
     * Writes one of the layer's JSON files whole. Does nothing without the lock.
     * @param {string} name
     * @param {unknown} value
     */
    async writeJson(name, value) {
      if (!held) return false
      try {
        await atomicJson(at(name), value)
      } catch (error) {
        if (!busyCodes.has(/** @type {NodeJS.ErrnoException} */ (error).code ?? "")) throw error
        await new Promise(resolve => setTimeout(resolve, 60))
        await atomicJson(at(name), value)
      }
      return true
    },
    /**
     * Writes text to one of the layer's files whole, such as a damaged file kept aside before it is replaced. Does
     * nothing without the lock.
     * @param {string} name
     * @param {string} text
     */
    async writeText(name, text) {
      if (!held) return false
      await mkdir(path.dirname(at(name)), { recursive: true })
      await writeFile(at(name), text)
      return true
    },
    /**
     * Adds text to the end of one of the layer's files. Does nothing without the lock.
     * @param {string} name  with forward slashes, such as talk/prontera/2026-12-10.jsonl
     * @param {string} text
     */
    async append(name, text) {
      if (!held) return false
      await mkdir(path.dirname(at(name)), { recursive: true })
      await appendFile(at(name), text)
      return true
    },
    /** How a file ends and how many full lines it holds, for appending to it. @param {string} name */
    async lines(name) {
      try {
        const text = await readFile(at(name), "utf8")
        let count = 0
        for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) count++
        return { count, cutOff: text.length > 0 && !text.endsWith("\n") }
      } catch (error) {
        if (missing(error)) return { count: 0, cutOff: false }
        throw error
      }
    },
    /**
     * Every day of the talk record on disk: talk/<map>/<UTC day>.jsonl.
     * @returns {Promise<TalkFile[]>}
     */
    async talkFiles() {
      /** @type {TalkFile[]} */
      const found = []
      for (const map of await readdir(at("talk")).catch(() => [])) {
        for (const file of await readdir(at(`talk/${map}`)).catch(() => [])) {
          const day = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(file)?.[1]
          if (!day) continue
          const name = `talk/${map}/${file}`
          found.push({ map, day, name, bytes: (await stat(at(name)).catch(() => undefined))?.size ?? 0 })
        }
      }
      return found
    },
    /** How long ago one of the layer's files was last written, ms; Infinity when there is none. @param {string} name */
    async age(name) {
      const info = await stat(at(name)).catch(() => undefined)
      return info ? Math.max(0, now() - info.mtimeMs) : Infinity
    },
    /**
     * Removes temporary files over a minute old: `atomicJson` leaves one behind whenever its rename fails, as
     * Windows makes it while a reader has the file open.
     */
    async sweep() {
      if (!held) return
      for (const name of await readdir(folder).catch(() => [])) {
        if (!name.endsWith(".tmp")) continue
        const info = await stat(path.join(folder, name)).catch(() => undefined)
        if (info && now() - info.mtimeMs > 60000) await unlink(path.join(folder, name)).catch(() => {})
      }
    },
    /** Removes one of the layer's files. Does nothing without the lock. @param {string} name */
    async remove(name) {
      if (held) await unlink(at(name)).catch(() => {})
    },
  }
}
