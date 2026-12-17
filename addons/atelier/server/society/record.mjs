// @ts-check
// Atelier (spec 07, phases A1 and A2): starts the record of events in the bot process and connects its modules: the
// ground test (grounds.mjs), the witness on bots standing on grounds (witness.mjs), the monster registry, last hits
// and sides (registry.mjs), deaths, revives, levels and drops (events.mjs), kills (tally.mjs) and the four folders
// on disk (eventlog.mjs). Town talk's start-up (index.mjs) calls `startRecording` once, through one line.
//
// The switch: `record` in .bifrost/world/society/road.json, off by default. Until Road talk exists (phase C) it is
// a switch of its own (`roadTalk.record` in the spec); the file also holds each folder's days and megabytes. With
// it off no bot carries a listener and nothing is written; forget requests are still applied, since they only
// remove. When it goes off (or switches itself off), what is open is dropped unwritten, as on a restart: no
// death is written from a time the record wasn't watching. Every timer's work is caught here, and after 20 errors in 10 minutes the record switches itself off and
// says so once. Only the process holding the society lock writes. It must not decide what a record holds (events.mjs
// does) or reach into bots (the witness does).
import { readFileSync } from "node:fs"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { isMvpMob } from "../../../../client/mvp.mjs"
import { loadMvpCatalog } from "../../../../server/bots/mvps.mjs"
import { createEventLog, dayOf, folders, societyFolder } from "./eventlog.mjs"
import { createEvents } from "./events.mjs"
import { createGrounds, mvpMapsOf } from "./grounds.mjs"
import { createRegistry } from "./registry.mjs"
import { createTally } from "./tally.mjs"
import { areaSizeFrom } from "./settings.mjs"
import { createWitness } from "./witness.mjs"

/** The record switches itself off after this many errors within this long (spec 07, "Fail open"). */
export const faultLimit = 20
export const faultWindow = 10 * 60000
/** How often each job runs, ms. */
export const paces = Object.freeze({ look: 2000, tick: 1000, flush: 5000, settings: 5000, live: 15000, prune: 10 * 60000 })
/**
 * The event loop is checked this often for stalls, ms; one that comes back this much later than due was held up. The
 * kill judgement gives no certain last hit near a stall: packets read in one go after it can't be put in order
 * (the second round of A2's review, item 1).
 */
export const stallEvery = 100
export const stallMs = 200

/**
 * The record's own settings file, checked: unknown keys and values out of range are named and left out.
 * @param {unknown} raw
 */
export function checkRoadSettings(raw) {
  const settings = { record: false, folders: /** @type {Record<string, { days: number, megabytes: number }>} */ (structuredClone(folders)) }
  /** @type {string[]} */
  const problems = []
  if (raw === undefined) return { settings, problems }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { settings, problems: ["road.json holds a map of settings"] }
  for (const [key, value] of Object.entries(raw)) {
    if (key === "version") continue
    if (key === "record") {
      if (typeof value === "boolean") settings.record = value
      else problems.push("record is true or false; using false")
    } else if (key === "folders" && value && typeof value === "object") {
      for (const [name, cap] of Object.entries(value)) {
        if (!Object.hasOwn(folders, name)) problems.push(`unknown folder ${name}`)
        else for (const [field, [low, high]] of /** @type {const} */ ([["days", [1, 3650]], ["megabytes", [1, 100000]]])) {
          const given = /** @type {any} */ (cap)?.[field]
          if (given === undefined) continue
          if (Number.isInteger(given) && given >= low && given <= high) settings.folders[name][field] = given
          else problems.push(`folders.${name}.${field} is a whole number from ${low} to ${high}`)
        }
      }
    } else problems.push(`unknown setting ${key}`)
  }
  return { settings, problems }
}

/**
 * Starts the record. Never throws: whatever goes wrong leaves the bots as they were.
 * @param {object} world
 * @param {any[]} world.bots  his list of signed-in bots
 * @param {string} world.root  the checkout, which holds .bifrost
 * @param {(message: string) => void} [world.log]
 * @param {() => number} world.playNow  play time, ms (Town talk's clock)
 * @param {() => boolean} world.held  whether this process holds the society lock
 * @param {{ toJSON(): any, load(json: unknown): void }} [world.heard]  spec 01's heard memory, to strike a forgotten player from
 * @param {() => number} [world.wall]
 * @param {boolean} [world.timers]  false in tests, which run the jobs themselves
 * @param {{ spots?: unknown, mvpMaps?: string[] }} [world.groundData]  for tests: the ground test's data
 */
export async function startRecording({ bots, root, log = () => {}, playNow, held, heard, wall = Date.now, timers = true, groundData }) {
  const folder = societyFolder(root)
  /** Messages already given to the host's log: each is said once. */
  const told = new Set()
  const tell = (/** @type {string} */ message) => {
    if (told.has(message)) return
    told.add(message)
    try {
      log(`Record of events: ${message}`)
    } catch {}
  }

  // The ground test, read once, the first time the record is on: the leveling data and the owner's MVP catalogue,
  // which parses all of mob_db.yml synchronously, so a host with the record off never pays for it.
  let grounds = createGrounds({})
  let groundsRead = false
  const readGrounds = () => {
    groundsRead = true
    let spots = groundData?.spots
    let mvpMaps = groundData?.mvpMaps
    if (!groundData) {
      try {
        spots = JSON.parse(readFileSync(path.join(root, ".bifrost", "locale", "en", "leveling.json"), "utf8"))?.spots ?? []
      } catch {
        tell("the leveling data (.bifrost/locale/en/leveling.json) is missing, so only the MVP maps count as hunting grounds")
      }
      try {
        mvpMaps = mvpMapsOf(loadMvpCatalog(root))
      } catch {
        tell("the MVP catalogue (.bifrost/rathena) is missing, so only the leveling data's maps count as hunting grounds")
      }
    }
    grounds = createGrounds({ spots, mvpMaps })
  }

  let settings = checkRoadSettings(undefined).settings
  let settingsText = /** @type {string | undefined | null} */ (null)
  let areaSize = areaSizeFrom(undefined)
  /** @type {{ at: number, reason: string } | undefined} */
  let switchedOff
  /** @type {number[]} */
  let recent = []
  const errors = { total: 0, last: /** @type {{ at: number, where: string, message: string } | undefined} */ (undefined) }
  const on = () => settings.record && !switchedOff
  const fault = (/** @type {string} */ where, /** @type {unknown} */ error) => {
    const now = performance.now()
    const message = error instanceof Error ? error.message : String(error)
    errors.total++
    errors.last = { at: wall(), where, message }
    recent = [...recent.filter(at => now - at <= faultWindow), now]
    if (switchedOff || recent.length < faultLimit) return
    switchedOff = { at: wall(), reason: `${faultLimit} errors in ${faultWindow / 60000} minutes, the last in ${where}: ${message}` }
    witness.stop()
    events.clear()
    tally.clear()
    tell(`switched itself off after ${switchedOff.reason}. Set record in road.json off and on again to try again.`)
  }

  const nonce = Math.random().toString(36).slice(2, 5)
  let sequence = 0
  const newId = () => `${wall().toString(36)}-${(sequence++).toString(36)}${nonce}`
  const log2 = createEventLog({ root, held })
  const registry = createRegistry()
  const events = createEvents({ registry, emit: record => log2.add(record), newId, areaSize: () => areaSize })
  // Kills: MVPs are the only bosses, by their job alone (spec 07, "Boss"); a bot that carries a listener counts its own hits.
  /** The event loop's recent stalls: when it came back (wall time) and how long it was held, ms. */
  const stalls = { list: /** @type {{ at: number, ms: number }[]} */ ([]), count: 0, longest: 0 }
  const tally = createTally({
    isBoss: job => isMvpMob(job), monsterRef: (map, unit) => registry.monsterRef(map, unit), personOf: accountId => registry.personOf(accountId),
    emit: record => log2.add(record), newId, countsOwn: accountId => witness.countsOwn(accountId),
    knownHp: (map, unit) => registry.monster(map, unit), sideChangedAt: accountId => registry.sideChangedAt(accountId),
    stalled: (from, to) => stalls.list.some(stall => stall.at >= from && stall.at - stall.ms <= to),
  })
  const witness = createWitness({ bots, grounds: { isGround: map => grounds.isGround(map) }, registry, events, tally, play: playNow, areaSize: () => areaSize, fault, wall })
  /** Whether the record was on at the last look, so going off can drop what is open. */
  let wasOn = false

  /**
   * Strikes a forgotten player from everything held in memory: what is open (their own death unwritten, their name
   * gone from the rest), the names bots saw, and spec 01's heard memory.
   * @param {string} key
   */
  const forgetHeld = key => {
    events.forget(key)
    tally.forget(key)
    registry.forget(key)
    if (!heard) return
    const saved = heard.toJSON()
    heard.load({ ...saved, listeners: (saved?.listeners ?? []).filter((/** @type {any[]} */ entry) => entry[0] !== key) })
  }

  /** @type {Record<keyof typeof paces, () => unknown>} */
  const jobs = {
    look() {
      const recording = on() && held()
      if (recording && !groundsRead) readGrounds()
      if (!recording && wasOn) {
        events.clear()
        tally.clear()
      }
      wasOn = recording
      witness.look(recording)
    },
    tick() {
      const now = wall()
      events.tick(now, playNow())
      tally.prune(now)
      registry.prune(now)
    },
    async flush() {
      await log2.flush()
      const done = await log2.applyForgets(forgetHeld)
      for (const result of done) tell(`a forget request was applied: ${result.removed} records removed, ${result.struck} struck, in ${result.files} files`)
    },
    async settings() {
      const text = await readFile(path.join(folder, "road.json"), "utf8").catch(() => undefined)
      const rates = await readFile(path.join(root, ".bifrost", "admin-rates.json"), "utf8").catch(() => undefined)
      areaSize = areaSizeFrom(rates)
      if (text === settingsText) return
      settingsText = text
      let raw
      try {
        raw = text === undefined ? undefined : JSON.parse(text)
      } catch {
        return tell("road.json is not complete JSON; keeping the settings read before it")
      }
      const checked = checkRoadSettings(raw)
      const was = settings.record
      settings = checked.settings
      for (const problem of checked.problems) tell(`road.json: ${problem}`)
      if (switchedOff && settings.record !== was) {
        switchedOff = undefined
        recent = []
      }
      if (was !== settings.record) {
        try {
          log(`Record of events: ${settings.record ? "on" : "off"}`)
        } catch {}
      }
    },
    async live() {
      if (!held()) return
      await writeFile(path.join(folder, "record-live.json"), `${JSON.stringify(status(), null, 1)}\n`)
    },
    async prune() {
      const now = wall()
      log2.pruneIndex(playNow())
      await log2.prune(settings.folders, dayOf(now))
    },
  }
  const status = () => ({
    version: 1, at: wall(), play: Math.round(playNow()), on: on(), switchedOff: switchedOff ?? null, areaSize,
    grounds: grounds.maps.size, listening: witness.count(), errors: { ...errors, recent: recent.length },
    events: events.tally(), kills: tally.tally(), log: log2.tally(), registry: registry.size(), cost: witness.cost(),
    stalls: { count: stalls.count, longest: stalls.longest, last: stalls.list.at(-1) ?? null },
  })
  /** Runs one job, with every error caught: a throw in a timer would end the bot process. @param {keyof typeof paces} name */
  async function run(name) {
    try {
      await jobs[name]()
    } catch (error) {
      fault(`the ${name} job`, error)
    }
  }

  await mkdir(folder, { recursive: true }).catch(() => {})
  await run("settings")
  if (held()) await log2.rebuildIndex(playNow()).catch(error => fault("the index", error))
  await run("flush")
  await run("prune")
  await run("look")
  tell(`ready: ${settings.record ? `on, ${grounds.maps.size} hunting grounds` : "off"}`)

  const every = /** @type {(keyof typeof paces)[]} */ (Object.keys(paces))
  const began = performance.now()
  const due = new Map(every.map(name => [name, began + paces[name]]))
  const running = new Set()
  const timer = timers ? setInterval(() => {
    const now = performance.now()
    for (const name of every) {
      if (running.has(name) || now < (due.get(name) ?? 0)) continue
      due.set(name, now + paces[name])
      running.add(name)
      run(name).finally(() => running.delete(name))
    }
  }, 500) : undefined
  if (timer) /** @type {any} */ (timer).unref?.()
  let stallDue = performance.now() + stallEvery
  const stallTimer = timers ? setInterval(() => {
    const now = performance.now()
    const late = now - stallDue
    stallDue = now + stallEvery
    if (late < stallMs) return
    stalls.list.push({ at: wall(), ms: Math.round(late) })
    while (stalls.list.length > 64) stalls.list.shift()
    stalls.count++
    stalls.longest = Math.max(stalls.longest, Math.round(late))
  }, stallEvery) : undefined
  if (stallTimer) /** @type {any} */ (stallTimer).unref?.()

  return {
    /** Runs one job now; for tests. */
    run,
    /** The record's state, as record-live.json holds it. */
    status,
    /** For tests and the harness. */
    parts: { grounds, registry, events, tally, witness, log: log2 },
    /** Takes every listener away and writes what waits. */
    async stop() {
      clearInterval(timer)
      clearInterval(stallTimer)
      witness.stop()
      await run("flush")
    },
  }
}
