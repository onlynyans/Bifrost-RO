// @ts-check
// Atelier (spec 01, "Settings"): the host's Town talk settings, read from
// .bifrost/world/society/settings.json, which the Town talk page writes and a host may also edit by hand. Every value is checked: a missing file gives the defaults, a value out of range gives that setting's
// default, and a file that can't be read as JSON (cut off mid-save) keeps the settings read last, so a half-written
// file never flips Town talk. It also holds the struck cards, which the host struck from the Town talk page and
// which are never chosen again, and finds the game server's area_size, which sets how far chat is heard. It must
// not read files or a clock: index.mjs passes the file's text every 5 seconds. The War of Emperium's weekly
// schedule is rAthena's unless the host gives another (siege.mjs).
import { knownZone, parseSchedule, rathenaSchedule } from "./siege.mjs"
import { checkNoticed, noticedDefaults } from "./notice/settings.mjs"
import { checkUnderstood, understoodDefaults } from "./understand/settings.mjs"

/**
 * @typedef {{ townTalk: boolean, fixedGapSeconds: number, shortestGapSeconds: number, noRepeatMinutes: number, exchangeShare: number, askedShare: number, castVisitors: boolean, playUnreviewed: boolean,
 *   logDays: number, logMegabytes: number, siegeSchedule: string, siegeTimeZone: string, struck: string[],
 *   understood: import("./understand/settings.mjs").Understood, noticed: import("./notice/settings.mjs").Noticed }} Settings
 *   `understood`: Being understood's own (spec 02); `noticed`: Being noticed's own (spec 02, phase 2f)
 */

/** The most card ids the struck list keeps; a list longer than any content is a mistake, and the rest is left out. */
export const struckMost = 5000

/**
 * The defaults (spec 01, "Settings"): Town talk is off, and with it off bots behave as the upstream's do, apart
 * from the always-on out-of-place fix.
 * @type {Readonly<Omit<Settings, "struck"> & { struck: readonly string[] }>}
 */
export const settingsDefaults = Object.freeze({
  /** The Town talk switch. */
  townTalk: false,
  /** A fixed gap between the lines a listener hears, in seconds; 0 matches the pace to the writing. */
  fixedGapSeconds: 0,
  /**
   * Matching the writing, a listener never hears lines more often than this, in seconds (the host, 2026-12-12,
   * IDEA-002). A fixed gap replaces the matching, and this with it.
   */
  shortestGapSeconds: 15,
  /** No card is played to a listener twice within this many minutes. */
  noRepeatMinutes: 60,
  /** The share of the director's moments that are two-bot exchanges (phase 1d). */
  exchangeShare: 0.25,
  /**
   * How often a card is asked about when a bot that can ask stands near its speaker: the share of those times
   * another bot says a lead-in first and the speaker gives the reply written for it, in place of the line it says
   * alone (the host, 2026-12-13: half the time). 0 turns asked moments off, and so does an exchange share of 0.
   */
  askedShare: 0.5,
  /**
   * Whether the director may cast, in a two-bot conversation, a bot that is in a town without living there and is
   * passing time: a visitor on a tour, and a bot resting away from home, a hunter between hunts among them (the
   * host, 2026-12-14). On, a visitor also says solo lines and counts in the pace, like anyone standing in the town.
   * Off, only a town's own bots in their routine are cast, and a bot on a trip is given no line, as before.
   */
  castVisitors: true,
  /** Whether cards nobody has read yet may play; on only in the test world. */
  playUnreviewed: false,
  /** How long the record of what players heard is kept, and how large it may grow. */
  logDays: 7,
  logMegabytes: 200,
  /**
   * When the War of Emperium runs each week, for the siege slots and facts: rAthena's schedule unless the host
   * changed theirs, written as "tuesday 21-23, thursday 21-23, saturday 16-18", or none for no weekly siege.
   */
  siegeSchedule: rathenaSchedule,
  /** The game server's time zone, which its schedule runs on; the game server's image sets none, so UTC. */
  siegeTimeZone: "UTC",
  /** The ids of cards the host struck: they are never chosen, and a struck card stops playing at once. */
  struck: Object.freeze([]),
  /** Being understood's settings (spec 02), checked by understand/settings.mjs; off by default. */
  understood: understoodDefaults,
  /** Being noticed's settings (spec 02, phase 2f), checked by notice/settings.mjs; off by default. */
  noticed: noticedDefaults,
})

/** What each number may be: lowest, highest, and whether it is whole. A fixed gap may also be 0, for "match". */
const ranges = /** @type {const} */ ({
  fixedGapSeconds: [15, 3600, true],
  shortestGapSeconds: [15, 3600, true],
  noRepeatMinutes: [1, 1440, true],
  exchangeShare: [0, 1, false],
  askedShare: [0, 1, false],
  logDays: [1, 365, true],
  logMegabytes: [1, 10000, true],
})

/**
 * Checks what the settings file holds. Unknown keys are named and left out, so a misspelt switch is noticed.
 * @param {unknown} raw  the parsed file
 * @returns {{ settings: Settings, problems: string[] }}
 */
export function checkSettings(raw) {
  /** @type {Settings} */
  const settings = { ...settingsDefaults, struck: [], understood: { ...understoodDefaults }, noticed: { ...noticedDefaults } }
  /** @type {string[]} */
  const problems = []
  if (raw === undefined) return { settings, problems }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { settings, problems: ["the settings file holds a map of settings"] }
  for (const [key, value] of Object.entries(raw)) {
    if (key === "version") continue
    if (key === "townTalk" || key === "playUnreviewed" || key === "castVisitors") {
      if (typeof value === "boolean") settings[key] = value
      else problems.push(`${key} is true or false; using ${settingsDefaults[key]}`)
    } else if (key === "struck") {
      // Each id is taken as it is: a card struck before its file was renamed or removed is simply never met.
      const ids = Array.isArray(value) ? value.filter(id => typeof id === "string" && id.length > 0 && id.length <= 200) : []
      if (!Array.isArray(value)) problems.push("struck is a list of card ids; striking nothing")
      else if (ids.length !== value.length) problems.push("struck holds card ids as text; the rest is left out")
      if (ids.length > struckMost) problems.push(`struck holds at most ${struckMost} card ids; the rest is left out`)
      settings.struck = [...new Set(ids)].slice(0, struckMost)
    } else if (key === "siegeSchedule") {
      const read = parseSchedule(value)
      if ("windows" in read) settings.siegeSchedule = /** @type {string} */ (value).trim()
      else problems.push(`${read.problem}; using rAthena's`)
    } else if (key === "understood") {
      const checked = checkUnderstood(value)
      settings.understood = checked.settings
      problems.push(...checked.problems)
    } else if (key === "noticed") {
      const checked = checkNoticed(value)
      settings.noticed = checked.settings
      problems.push(...checked.problems)
    } else if (key === "siegeTimeZone") {
      if (knownZone(value)) settings.siegeTimeZone = /** @type {string} */ (value)
      else problems.push(`siegeTimeZone is a time zone such as UTC or Asia/Manila; using ${settingsDefaults.siegeTimeZone}`)
    } else if (Object.hasOwn(ranges, key)) {
      const name = /** @type {keyof typeof ranges} */ (key)
      const [low, high, whole] = ranges[name]
      const fits = typeof value === "number" && value >= low && value <= high && (!whole || Number.isInteger(value))
      if (fits || (name === "fixedGapSeconds" && value === 0)) settings[name] = /** @type {number} */ (value)
      else problems.push(`${key} is ${whole ? "a whole number" : "a number"} from ${low} to ${high}${name === "fixedGapSeconds" ? ", or 0 to match the writing" : ""}; using ${settingsDefaults[name]}`)
    } else problems.push(`unknown setting ${key}`)
  }
  return { settings, problems }
}

/**
 * The settings in use, kept across reads.
 * @returns {{ get(): Settings, problems(): string[], read(text: string | undefined): boolean }}
 */
export function createSettings() {
  /** @type {Settings} */
  let current = { ...settingsDefaults, struck: [], understood: { ...understoodDefaults }, noticed: { ...noticedDefaults } }
  /** @type {string[]} */
  let found = []
  let lastText = /** @type {string | undefined | null} */ (null)
  return {
    get: () => current,
    /** What was wrong with the file read last, for the host's log and the Town talk page. */
    problems: () => found,
    /**
     * Takes the file's text, or undefined when there is no file. Returns whether anything changed.
     * @param {string | undefined} text
     */
    read(text) {
      if (text === lastText) return false
      lastText = text
      let raw
      try {
        raw = text === undefined ? undefined : JSON.parse(text)
      } catch {
        found = ["the settings file is not complete JSON; keeping the settings read before it"]
        return true
      }
      const checked = checkSettings(raw)
      current = checked.settings
      found = checked.problems
      return true
    },
  }
}

/** rAthena's default area_size (conf/battle/client.conf at the commit pinned in rathena/Dockerfile). */
export const defaultAreaSize = 14

/**
 * The game server's area_size, from the admin page's settings file (.bifrost/admin-rates.json): the host sets it as
 * a line of its custom battle_conf, "area_size: 24". The last such line wins, as rAthena reads them; without one
 * the server keeps its default of 14.
 * @param {string | undefined} text  the admin settings file
 */
export function areaSizeFrom(text) {
  try {
    const custom = text === undefined ? "" : JSON.parse(text)?.customBattleConf
    let size = defaultAreaSize
    for (const line of typeof custom === "string" ? custom.split("\n") : []) {
      const found = /^\s*area_size\s*:\s*(\d{1,3})\b/i.exec(line)
      if (found && Number(found[1]) >= 6) size = Number(found[1])
    }
    return size
  } catch {
    return defaultAreaSize
  }
}

/**
 * How far public chat is heard, in cells each way: rAthena sends it to the square of area_size - 5 cells round the
 * speaker (clif_send, case AREA_CHAT_WOC, src/map/clif.cpp).
 * @param {number} areaSize
 */
export const hearingOf = areaSize => Math.max(1, areaSize - 5)
