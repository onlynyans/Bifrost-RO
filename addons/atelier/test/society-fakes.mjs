// @ts-check
// The fork's living world: stand-ins for the upstream's bots in tests, with the public fields the observer reads
// (addons/atelier/server/society/observe.mjs), and a throwaway folder in place of a checkout's .bifrost. Nothing here reads
// a real .bifrost, which holds every bot's password.
import { cpSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { contentDir } from "../server/society/cards.mjs"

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
  /** What reached the game, in order. @type {string[]} */
  spoken = []
  /** Turns and emotes that reached the game, in order, as his session takes them. @type {[string, number][]} */
  acts = []
  session = { idle: false, turn: (/** @type {number} */ direction) => void this.acts.push(["turn", direction]), emote: (/** @type {number} */ id) => void this.acts.push(["emote", id]) }
  /** The short hold's own property; his Bot has none until the performer sets it. @type {number | undefined} */
  townTalkHold = undefined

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

  /** Hands an event to the waiters, as the last line of his `#event` does. @param {Record<string, unknown>} event */
  event(event) {
    for (const waiter of [...this.waiters]) waiter(event)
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

/**
 * A content folder with only the fact sheets, his tagged lines and the sample cards: for tests that count on the
 * samples alone (a listener hearing every card there is), which the written lines of phase 1e would swamp.
 */
export function samplesOnly() {
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-samples-"))
  for (const name of ["towns.yaml", "upstream.yaml", "samples.yaml"]) cpSync(path.join(contentDir, name), path.join(folder, name))
  return folder
}

/**
 * A content folder holding the fact sheets, his tagged lines and two written cards: a sitter's single message by the
 * fountain each, so a test that needs a swap knows what it is, whatever the real content holds or in what order. His
 * tagged lines are there for the fix; a test that must hear only these two strikes them (`hisCardIds`).
 */
export const namedCardTexts = Object.freeze({ "test.one": "Nice and quiet by the water today, isn't it?", "test.two": "I could sit out here all afternoon." })
export function namedCards() {
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-named-cards-"))
  for (const name of ["towns.yaml", "upstream.yaml"]) cpSync(path.join(contentDir, name), path.join(folder, name))
  const lines = ["schema: 1", "cards:"]
  for (const [id, text] of Object.entries(namedCardTexts)) {
    lines.push(`  - id: ${id}`, "    tier: ambient", "    moment: idle", "    reviewed: true", "    cast:", "      a: { speaker.role: { any: [sitter] } }", "    beats:", "      - who: a", "        say:", `          - { neutral: true, say: "${text}" }`)
  }
  writeFileSync(path.join(folder, "test.yaml"), `${lines.join("\n")}\n`)
  return folder
}

/** The ids of the cards that carry his tagged lines, for a test's struck list. @param {import("../server/society/cards.mjs").Content} content */
export const hisCardIds = content => [...content.cards.values()].filter(card => card.pool).map(card => card.id)

/**
 * A wall clock a test moves by hand, with a `schedule` in place of timers: work set for later runs when the clock
 * passes its time, in order, each at its own time.
 * @param {number} [from]
 */
export function handClock(from = Date.UTC(2026, 11, 10, 12)) {
  let at = from
  /** @type {{ at: number, work: () => void }[]} */
  let waiting = []
  return {
    now: () => at,
    /** @param {number} ms */
    pass(ms) {
      const until = at + ms
      for (;;) {
        const next = waiting.filter(timer => timer.at <= until).sort((one, other) => one.at - other.at)[0]
        if (!next) break
        waiting = waiting.filter(timer => timer !== next)
        at = Math.max(at, next.at)
        next.work()
      }
      return (at = until)
    },
    /** @param {() => void} work @param {number} ms */
    schedule(work, ms) {
      const timer = { at: at + ms, work }
      waiting.push(timer)
      return () => void (waiting = waiting.filter(other => other !== timer))
    },
    /** How much work is waiting. */
    waiting: () => waiting.length,
  }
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
  // Every monster by view id, as the locale build writes it: a boss no leveling spot lists is named here only.
  writeFileSync(path.join(folder, "entities.json"), JSON.stringify({ 1002: { kind: "monster", name: "Poring (entities)" }, 1157: { kind: "monster", name: "Pharaoh" }, 4001: { kind: "player", sprite: "x" } }))
  writeFileSync(path.join(folder, "items", "index.json"), JSON.stringify({ version: 1, chunkSize: 1000, count: 1, chunks: { 0: 1 } }))
  writeFileSync(path.join(folder, "items", "0.json"), JSON.stringify({ 909: { id: 909, name: "Jellopy" } }))
}
