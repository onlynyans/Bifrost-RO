// @ts-check
// The fork's living world: stand-ins for the upstream's bots in tests, with the public fields the observer reads
// (server/fork/society/observe.mjs), and a throwaway folder in place of a checkout's .bifrost. Nothing here reads
// a real .bifrost, which holds every bot's password.
import { cpSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { contentDir } from "../fork/society/cards.mjs"

let nextId = 150000

/** A bot as the observer sees one: his Bot's public fields, and a `say` on the class, as his is. */
export class FakeBot {
  units = new Map()
  questLog = new Map()
  waiters = []
  sitting = false
  dead = false
  busyDialog = false
  marketOpen = false
  party = undefined
  errand = undefined
  guildOrder = undefined
  companion = undefined
  worldExplore = undefined
  life = undefined
  walkFrom = undefined
  walkTo = undefined
  walkStart = 0
  walkEnd = 0
  session = { idle: false }
  /** What reached the game, in order. @type {string[]} */
  spoken = []

  /**
   * @param {{ name: string, role?: string, job?: string, level?: number, home?: { map: string } }} plan
   * @param {string} map
   * @param {number} x
   * @param {number} y
   */
  constructor(plan, map, x, y) {
    this.accountId = nextId++
    this.plan = { username: `bot_${plan.name.toLowerCase()}`, role: "wanderer", job: "Knight", level: 50, ...plan }
    this.map = map
    this.position = { x, y }
  }

  /** @param {string} text */
  say(text) {
    this.spoken.push(text)
  }

  /** Puts a player in sight. @param {string} name @param {number} x @param {number} y */
  sees(name, x, y) {
    const id = nextId++
    this.units.set(id, { id, kind: 0, name, position: { x, y } })
    return id
  }
}

/** A folder that stands for a checkout: the layer keeps its files under .bifrost/world/society in it. */
export function tempRoot() {
  return mkdtempSync(path.join(os.tmpdir(), "bifrost-society-"))
}

/** Writes the layer's settings file under `root`. @param {string} root @param {unknown} settings */
export function writeSettings(root, settings) {
  const folder = path.join(root, ".bifrost", "world", "society")
  mkdirSync(folder, { recursive: true })
  writeFileSync(path.join(folder, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings))
}

/** A copy of the live content in a folder a test may change. */
export function contentCopy() {
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-content-"))
  cpSync(contentDir, folder, { recursive: true })
  return folder
}

/** A wall clock a test moves by hand. @param {number} [from] */
export function handClock(from = Date.UTC(2026, 11, 10, 12)) {
  let at = from
  return { now: () => at, pass: (/** @type {number} */ ms) => (at += ms) }
}

/**
 * Made-up English text tables under `root`, shaped as server/locale/build.mjs writes them, so cards with slots can
 * be filled: two map names, three monsters, one item and two hunting grounds.
 * @param {string} root
 */
export function writeLocale(root) {
  const folder = path.join(root, ".bifrost", "locale", "en")
  mkdirSync(path.join(folder, "items"), { recursive: true })
  writeFileSync(path.join(folder, "maps.json"), JSON.stringify({ prontera: "Prontera, the Capital of Somewhere", louyang: "Louyang, the Highland", prt_fild08: "Prontera Field" }))
  writeFileSync(path.join(folder, "leveling.json"), JSON.stringify({
    monsters: { 1002: { name: "Poring" }, 1063: { name: "Lunatic" }, 1517: { name: "Li Me Mang Ryang" } },
    spots: [
      { map: "prt_fild08", kind: "field", monsters: [[1002, 70], [1063, 40]], route: [{ by: "walk", to: "prt_fild08" }] },
      { map: "lou_dun01", kind: "dungeon", monsters: [[1517, 30]], route: [{ by: "kafra", to: "alberta" }, { by: "npc", to: "louyang" }, { by: "walk", to: "lou_dun01" }] },
      { map: "far_away", kind: "field", monsters: [[1002, 5]], route: [{ by: "npc", to: "louyang" }, { by: "walk", to: "a" }, { by: "walk", to: "b" }, { by: "walk", to: "far_away" }] },
    ],
  }))
  writeFileSync(path.join(folder, "items", "index.json"), JSON.stringify({ version: 1, chunkSize: 1000 }))
  writeFileSync(path.join(folder, "items", "0.json"), JSON.stringify({ 909: { id: 909, name: "Jellopy" } }))
}
