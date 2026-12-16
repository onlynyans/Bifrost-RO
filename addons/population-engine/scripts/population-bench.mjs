// @ts-check
// Atelier: the Population Engine add-on's benchmark and soak run (addons/population-engine/qa.md, B1 to B6). It
// works only on the second test-world slot and refuses everything else: every command needs --slot 2, and before
// anything runs, addons/population-engine/scripts/population-live.mjs proves that slot 2's containers carry the bifrost-test-2 project
// and its ports, and that its page and login port are not the host's. The host's world (project "bifrost", ports
// 6900, 6121, 5121, 8099, 8100) is never named.
//
//   node addons/population-engine/scripts/population-bench.mjs check    --slot 2                          proves the target; changes nothing
//   node addons/population-engine/scripts/population-bench.mjs db-check --slot 2                          read-only scan for shell rows
//   node addons/population-engine/scripts/population-bench.mjs sample   --slot 2 [--seconds 120] [--observer none|near]
//                                                                                      measures the world as it runs now
//   node addons/population-engine/scripts/population-bench.mjs run      --slot 2 [--counts 0,250,500,1000,2000,4000]
//                                                    [--observers none,near] [--settle 60] [--seconds 120] [--dry-run]
//                                                                                      restarts slot 2's game container per count
//   node addons/population-engine/scripts/population-bench.mjs soak     --slot 2 [--minutes 60] [--count N] [--observer near|none]
//
// `run` (and `soak --count`) recreate only bifrost-test-2's game container, with `docker compose up --no-deps
// --no-build` and a new BIFROST_POPULATION_COUNT, because that variable is read at the container's start
// (rathena/addons/population-engine/start.sh). Recreating drops the admin page's settings that live inside the
// container (conf/import/bifrost_*), so the admin page's own syncRatesToContainer writes them back, which restarts
// the game server once more. At the end, the count the world had before is put back the same way. Everyone signed in
// to slot 2, its bots included, is signed out at each restart. Results go to recordings/ (git ignores it).
import { spawnSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { monitorEventLoopDelay } from "node:perf_hooks"
import {
  benchMarkdown, botProcess, classifyLog, cpuShare, expectedFillSeconds, idColumnsQuery, parseCounts, parseDockerStats,
  parsePopulateStats, parsePopulateTiming, parsePosixProcesses, parseProcStat, parseProcStatus, parseWho, parseWindowsProcesses,
  perShell, shellRowsQuery, shellRowsVerdict, slot2, summary, tsvRows,
} from "./population-qa.mjs"
import { Refusal, command, docker, enterSlot2, inspectContainer, shellCountInDatabase, slot2AccountGroup, slot2Sql, slot2World, suffix } from "./population-live.mjs"
import * as testWorld from "../../atelier/scripts/test-world.mjs"

const root = path.resolve(import.meta.dirname, "..", "..", "..")
const args = process.argv.slice(2)
const flag = (/** @type {string} */ name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const number = (/** @type {string} */ name, /** @type {number} */ fallback) => {
  const value = flag(name)
  if (value === undefined) return fallback
  if (!/^\d+$/.test(value)) throw new Refusal(`${name} takes a whole number, not "${value}".`)
  return Number(value)
}
const say = (/** @type {string} */ text) => console.log(text)
const sleep = (/** @type {number} */ ms) => new Promise(resolve => setTimeout(resolve, ms))
const megabytes = (/** @type {number} */ bytes) => Math.round((bytes / 1024 / 1024) * 10) / 10
// Counts above this, and soak runs, would compete with the host's own game for this PC's CPU; they need the host's
// world stopped or --beside-host (addons/population-engine/qa.md, "What may run beside the host's world").
const besideHostMax = 1000

// ---- proving the target ----

/** Every check before anything runs; returns the proven world. */
async function prove() {
  if (flag("--slot") !== "2") throw new Refusal("This benchmark runs only against the second test-world slot. Add --slot 2.")
  // test-world.mjs picks its slot from --slot when it loads; it must agree, since its worldEnv and configProblems
  // are what this script trusts for Compose.
  if (testWorld.project !== slot2.project) throw new Refusal(`test-world.mjs chose project ${testWorld.project}, not ${slot2.project}.`)
  const world = slot2World({ dir: flag("--world") })
  const answers = await testWorld.portAnswers(slot2.ports.web)
  if (!answers) throw new Refusal(`Slot 2's page does not answer on ${slot2.ports.web}; its launcher is not running.`)
  return world
}

/** Whether the host's world is up (its launcher's page answers on 8099). Asked, never touched. */
const hostUp = () => testWorld.portAnswers(testWorld.hostWebPort)

// ---- readings ----

/** The map server's process id inside slot 2's game container, found by its command name. */
function mapServerPid() {
  const run = docker(["exec", slot2.game, "sh", "-c", "for p in /proc/[0-9]*; do [ \"$(cat $p/comm 2>/dev/null)\" = map-server ] && echo ${p#/proc/}; done"])
  const pid = Number(run.stdout.trim().split(/\s+/)[0])
  return Number.isInteger(pid) && pid > 0 ? pid : undefined
}

/** One reading of the map server's /proc files: CPU ticks and memory. @param {number} pid */
function mapServerReading(pid) {
  const run = docker(["exec", slot2.game, "sh", "-c", `cat /proc/${pid}/stat; echo ---; cat /proc/${pid}/status`])
  if (run.status !== 0) return undefined
  const [stat, status] = run.stdout.split("---")
  return { at: Date.now(), ...parseProcStat(stat), ...parseProcStatus(status) }
}

/** `docker stats` for slot 2's game container. */
function containerReading() {
  const run = docker(["stats", "--no-stream", "--format", "{{json .}}", slot2.game])
  return run.status === 0 && run.stdout.trim() ? { at: Date.now(), ...parseDockerStats(run.stdout.trim().split(/\r?\n/)[0]) } : undefined
}

/** The test world's bot process (scripts/bots.mjs under its launcher): CPU seconds so far and memory. @param {number} launcher */
function botReading(launcher) {
  if (!Number.isInteger(launcher) || launcher <= 0) return undefined
  if (process.platform === "win32") {
    const query = `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${launcher}' | Select-Object ProcessId,ParentProcessId,CommandLine,UserModeTime,KernelModeTime,WorkingSetSize | ConvertTo-Json -Compress`
    const run = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", query], { encoding: "utf8", windowsHide: true, timeout: 20000 })
    const found = run.status === 0 ? botProcess(parseWindowsProcesses(run.stdout ?? ""), launcher) : undefined
    return found && { at: Date.now(), ...found }
  }
  const run = spawnSync("ps", ["-A", "-o", "pid=,ppid=,time=,rss=,args="], { encoding: "utf8", timeout: 20000 })
  const found = run.status === 0 ? botProcess(parsePosixProcesses(run.stdout ?? ""), launcher) : undefined
  return found && { at: Date.now(), ...found }
}

/**
 * A read-only scan of slot 2's database for rows that hold a shell's id. A table the database cannot read (MyISAM
 * marks tables crashed after the PC loses power) is reported in `error` instead of ending the run.
 * @returns {ReturnType<typeof shellRowsVerdict> & { error?: string }}
 */
function databaseScan() {
  try {
    const columns = tsvRows(slot2Sql(idColumnsQuery)).map(([table, column]) => ({ table, column }))
    return shellRowsVerdict(tsvRows(slot2Sql(shellRowsQuery(columns))))
  } catch (error) {
    return { pollution: [], logs: [], error: String(/** @type {any} */ (error)?.message ?? error) }
  }
}

/** The game server's log since a moment, sorted. @param {string} since ISO time */
function logSince(since) {
  const run = docker(["logs", "--since", since, slot2.game])
  return classifyLog(`${run.stdout}\n${run.stderr}`)
}

// ---- restarting slot 2's game container with a shell count ----

/** Waits until slot 2's game container reports healthy. @param {number} timeoutMs */
async function healthy(timeoutMs = 300000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (inspectContainer(slot2.game)?.health === "healthy") return true
    await sleep(3000)
  }
  throw new Error(`${slot2.game} did not become healthy within ${Math.round(timeoutMs / 1000)} s.`)
}

/**
 * Recreates slot 2's game container with BIFROST_POPULATION_COUNT=count (unset when count is undefined), after
 * proving with `docker compose config` that the change names only slot 2, then writes the admin page's settings back.
 * @param {ReturnType<typeof slot2World>} world
 * @param {number | undefined} count
 * @param {{ dryRun?: boolean }} [options]
 */
async function restartWithCount(world, count, { dryRun = false } = {}) {
  const env = testWorld.worldEnv({
    ...process.env,
    BIFROST_POPULATION: "on",
    BIFROST_POPULATION_COUNT: count === undefined ? "" : String(count),
    BIFROST_HELPERS: world.game.env.BIFROST_HELPERS ?? "off",
    BIFROST_STORAGES: world.game.env.BIFROST_STORAGES ?? "9",
  })
  const config = docker(["compose", "--project-name", slot2.project, "config", "--format", "json"], { env, cwd: world.dir })
  if (config.status !== 0) throw new Refusal(`docker compose config failed in ${world.dir}: ${config.stderr.trim()}`)
  const parsed = JSON.parse(config.stdout)
  const problems = testWorld.configProblems(parsed)
  const given = parsed?.services?.game?.environment?.BIFROST_POPULATION_COUNT ?? ""
  if (given !== (count === undefined ? "" : String(count))) problems.push(`the game server would get BIFROST_POPULATION_COUNT=${given || "(unset)"}`)
  if (problems.length) throw new Refusal(`Not restarting, because ${problems.join("; ")}.`)
  const up = ["compose", "--project-name", slot2.project, "up", "-d", "--no-deps", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "300", "game"]
  if (dryRun) {
    say(`  would run in ${world.dir}: docker ${up.join(" ")}  (BIFROST_POPULATION_COUNT=${count ?? "(unset)"})`)
    return
  }
  const run = docker(up, { env, cwd: world.dir, timeout: 400000 })
  if (run.status !== 0) throw new Error(`docker compose up failed: ${run.stderr.trim()}`)
  // The admin page's settings live in the container (server/admin.mjs, syncRatesToContainer); a new container starts
  // without them. Its docker compose calls name no project, so they act on the one COMPOSE_PROJECT_NAME names.
  Object.assign(process.env, { COMPOSE_PROJECT_NAME: slot2.project })
  const { syncRatesToContainer } = await import("../../../server/admin.mjs")
  const synced = await syncRatesToContainer({ root: world.dir, projectDir: world.dir })
  await healthy()
  say(`  slot 2's game server restarted with ${count ?? "the default"} shells at most${synced.changed ? " (and the admin page's settings written back)" : ""}.`)
}

/**
 * Waits for autosummon to reach `target`, or to stop growing (the preset's quotas cap it near 4,000 ambient shells
 * plus vendors), reading the mod's own count in cp_population_stats.
 * @param {number} target
 */
async function fill(target) {
  const started = Date.now()
  const limit = started + (expectedFillSeconds(target) + 240) * 1000
  let last = -1
  let still = started
  while (Date.now() < limit) {
    const count = shellCountInDatabase() ?? 0
    if (count >= target) return { filled: count, fillSeconds: Math.round((Date.now() - started) / 1000) }
    if (count !== last) {
      last = count
      still = Date.now()
    } else if (count > 0 && Date.now() - still > 60000) break
    await sleep(5000)
  }
  return { filled: Math.max(0, last), fillSeconds: Math.round((Date.now() - started) / 1000), short: true }
}

// ---- the observer: one human-like client ----

/**
 * An administrator character in slot 2 that reads @populate and, for "near", stands among combat shells on a field
 * (a human player there makes rAthena run the monsters' AI around it and the mod run its shells' combat AI). For
 * "none" it waits in a town interior, where neither shells nor monsters are, so its own cost stays out of the reading.
 * @param {ReturnType<typeof slot2World>} world
 */
async function observer(world) {
  const name = `PeBench${suffix()}`
  let events = 0
  /** The shell the observer keeps beside, for "near". @type {string | undefined} */
  let beside
  const me = await enterSlot2(world, name, { group: 99, onEvent: () => void events++ })
  const lines = (/** @type {string} */ text, /** @type {RegExp} */ end, waitMs = 2500) => command(me, name, text, got => got.some(line => end.test(line)), { waitMs })
  return {
    name,
    events: () => events,
    stats: async () => parsePopulateStats(await lines("@populate stats", /Est\. heap/)),
    timing: async () => parsePopulateTiming(await lines("@populate timing", /^\s*=+\s*$/, 3000)),
    timingReset: () => lines("@populate timingreset", /timing reset/),
    stop: () => lines("@populate stop", /stopped|not running/),
    /** @param {"none" | "near"} where */
    async place(where) {
      const mark = me.count()
      beside = undefined
      if (where === "none") {
        await command(me, name, `@warp ${flag("--park") ?? "prt_in"}`, () => me.events.slice(mark).some(event => event.type === "changeMap" || event.type === "map"), { attempts: 3 })
        return "parked"
      }
      const who = parseWho(await lines("@who3", /players? found|No player found/i, 5000))
      const field = who.players.find(player => player.map && /_fild\d/.test(player.map) && player.name !== name)
      if (!field) return "no shell on a field"
      await command(me, name, `@jumpto ${field.name}`, () => me.events.slice(mark).some(event => event.type === "changeMap" || event.type === "map"), { attempts: 3 })
      beside = field.name
      return `${field.map} beside ${field.name}`
    },
    // A shell walks off; jumping back beside it every half minute keeps shells and monsters in the observer's sight,
    // which is what makes rAthena and the mod run their AI around it. A failed jump (the shell respawned elsewhere
    // or its map changed) is left for the next one.
    async refresh() {
      if (!beside) return
      const mark = me.count()
      await command(me, name, `@jumpto ${beside}`, () => me.events.slice(mark).some(event => event.type === "changeMap" || event.type === "map"), { attempts: 1, waitMs: 1000 }).catch(() => {})
    },
    close() {
      me.close()
      slot2AccountGroup(name, 0)
    },
  }
}

// ---- one measured window ----

/**
 * Samples the map server, its container and the bot process every `interval` seconds for `seconds`.
 * @param {ReturnType<typeof slot2World>} world
 * @param {{ seconds: number, interval: number, watcher?: Awaited<ReturnType<typeof observer>> }} options
 */
async function measure(world, { seconds, interval, watcher }) {
  const pid = mapServerPid()
  if (!pid) throw new Error("Could not find the map server in slot 2's game container.")
  const lag = monitorEventLoopDelay({ resolution: 10 })
  lag.enable()
  /** @type {number[]} */ const mapCpu = []
  /** @type {number[]} */ const botCpu = []
  /** @type {number[]} */ const lagMs = []
  let map = mapServerReading(pid)
  let box = containerReading()
  let bot = botReading(world.launcherPid)
  const first = { map, box, events: watcher?.events() ?? 0, at: Date.now() }
  const end = Date.now() + seconds * 1000
  let refreshed = Date.now()
  while (Date.now() < end) {
    await sleep(interval * 1000)
    if (watcher && Date.now() - refreshed >= 30000) {
      refreshed = Date.now()
      await watcher.refresh()
    }
    const nextMap = mapServerReading(pid)
    if (map && nextMap) mapCpu.push(cpuShare(map, nextMap, (nextMap.at - map.at) / 1000))
    map = nextMap ?? map
    const nextBot = botReading(world.launcherPid)
    if (bot && nextBot) botCpu.push(Math.round(((nextBot.cpuSeconds - bot.cpuSeconds) / ((nextBot.at - bot.at) / 1000)) * 1000) / 10)
    bot = nextBot ?? bot
    lagMs.push(lag.percentile(95) / 1e6)
    lag.reset()
  }
  lag.disable()
  box = containerReading() ?? box
  const elapsed = (Date.now() - first.at) / 1000
  return {
    mapCpu: summary(mapCpu),
    mapRssMb: map?.rssKb !== undefined ? Math.round(map.rssKb / 102.4) / 10 : undefined,
    mapPeakRssMb: map?.peakRssKb !== undefined ? Math.round(map.peakRssKb / 102.4) / 10 : undefined,
    containerMemMb: box ? megabytes(box.memBytes) : undefined,
    netOutKbps: box && first.box ? Math.round((box.netOutBytes - first.box.netOutBytes) / 1024 / elapsed) : undefined,
    botCpu: summary(botCpu),
    botRssMb: bot ? megabytes(bot.rssBytes) : undefined,
    observerLagMs: watcher ? summary(lagMs) : undefined,
    observerEventsPerSecond: watcher ? Math.round((watcher.events() - first.events) / elapsed) : undefined,
  }
}

/** Writes the JSON and markdown under recordings/. @param {string} kind @param {any} report @param {string} markdown */
function save(kind, report, markdown) {
  const dir = path.join(root, "recordings")
  mkdirSync(dir, { recursive: true })
  const stamp = report.started.replace(/[:.]/g, "-")
  const base = path.join(dir, `population-${kind}-${stamp}`)
  writeFileSync(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`)
  writeFileSync(`${base}.md`, markdown)
  say(`\nWrote ${base}.json and ${base}.md`)
}

// ---- commands ----

async function check() {
  const world = await prove()
  say(`Slot 2 is proven: ${slot2.game} and ${slot2.db} are project ${slot2.project}, ports ${world.game.published.join(", ")}.`)
  say(`  Checkout: ${world.dir}`)
  say(`  Page: ${new URL(world.url).origin} (login ${new URL(world.url).searchParams.get("login")}); launcher pid ${world.launcherPid}`)
  say(`  Shell count asked: ${world.game.env.BIFROST_POPULATION_COUNT || "(unset; bifrost.conf gives 1000)"}; live: ${shellCountInDatabase() ?? "(no row yet)"}`)
  say(`  The host's world is ${(await hostUp()) ? "up: counts above " + besideHostMax + " and soak runs need --beside-host" : "down"}.`)
}

async function dbCheck() {
  await prove()
  const verdict = databaseScan()
  say(verdict.pollution.length ? `Shell ids in game tables:\n${verdict.pollution.map(row => `  ${row.table}.${row.column}: ${row.count}`).join("\n")}` : "No game table holds a shell's id.")
  if (verdict.logs.length) say(`In log tables (expected): ${verdict.logs.map(row => `${row.table}.${row.column} ${row.count}`).join(", ")}`)
  process.exitCode = verdict.pollution.length ? 1 : 0
}

async function sample() {
  const world = await prove()
  const where = /** @type {"none" | "near"} */ (flag("--observer") ?? "none")
  const started = new Date().toISOString()
  const watcher = await observer(world)
  try {
    const placed = await watcher.place(where)
    await watcher.timingReset()
    const measured = await measure(world, { seconds: number("--seconds", 120), interval: number("--interval", 5), watcher: where === "near" ? watcher : undefined })
    const stats = await watcher.stats()
    const timing = await watcher.timing()
    const log = logSince(started)
    const row = { count: Number(world.game.env.BIFROST_POPULATION_COUNT || 1000), observer: where, filled: shellCountInDatabase(), ...measured, sizeofKb: stats.sizeofKb, peAvgTickUs: timing.avgTotalUs, crashes: log.crashes.length, errors: log.errors.length, pollution: databaseScan().pollution.length }
    save("sample", { started, placed, row, stats, timing, log }, benchMarkdown({ started, counts: [row.count], rows: [row], notes: [`Observer: ${placed}.`] }))
  } finally {
    watcher.close()
  }
}

async function run() {
  const world = await prove()
  const counts = parseCounts(flag("--counts"))
  const observers = /** @type {("none" | "near")[]} */ ((flag("--observers") ?? "none,near").split(",").filter(item => item === "none" || item === "near"))
  const settle = number("--settle", 60)
  const seconds = number("--seconds", 120)
  const interval = number("--interval", 5)
  const dryRun = args.includes("--dry-run")
  if (counts.some(count => count > besideHostMax) && !args.includes("--beside-host") && (await hostUp())) {
    throw new Refusal(`The host's world is up, and counts above ${besideHostMax} would compete with it for this PC's CPU. Stop it first, or add --beside-host if the host agrees.`)
  }
  const before = world.game.env.BIFROST_POPULATION_COUNT || undefined
  const minutes = counts.reduce((total, count) => total + 3 + expectedFillSeconds(count) / 60 + observers.length * (settle + seconds) / 60, 0)
  say(`Benchmark on slot 2: counts ${counts.join(", ")}, observers ${observers.join(", ")}, about ${Math.round(minutes)} minutes. Slot 2's players and bots are signed out at each restart.`)
  if (dryRun) {
    for (const count of counts) await restartWithCount(world, Math.max(1, count), { dryRun })
    say(`  then would put BIFROST_POPULATION_COUNT back to ${before ?? "(unset)"}.`)
    return
  }
  const started = new Date().toISOString()
  /** @type {any[]} */
  const steps = []
  // The report is written after every step, so a run cut short (the PC went down once at the 500 step) keeps what it
  // measured.
  const write = () => {
    const rows = steps.map(step => step.row)
    const notes = steps.filter(step => step.short).map(step => `At ${step.row.count} shells asked, autosummon stopped at ${step.row.filled}.`)
    save("bench", { started, counts, observers, settle, seconds, interval, steps, perShell: perShell(rows.filter(row => row.observer === "none").map(row => ({ shells: row.filled, bytes: row.mapRssMb * 1024 * 1024 }))) }, benchMarkdown({ started, counts, rows, notes }))
  }
  try {
    for (const count of counts) {
      const stepStart = new Date().toISOString()
      await restartWithCount(world, Math.max(1, count))
      const watcher = await observer(world)
      try {
        let filled = { filled: 0, fillSeconds: 0, short: false }
        if (count === 0) await watcher.stop()
        else filled = { short: false, ...(await fill(count)) }
        for (const where of observers) {
          const placed = await watcher.place(where)
          await sleep(settle * 1000)
          await watcher.timingReset()
          const measured = await measure(world, { seconds, interval, watcher: where === "near" ? watcher : undefined })
          const stats = await watcher.stats()
          const timing = count === 0 ? { sections: [] } : await watcher.timing()
          const log = logSince(stepStart)
          const scan = databaseScan()
          const row = { count, observer: where, filled: count === 0 ? 0 : filled.filled, fillSeconds: filled.fillSeconds, ...measured, sizeofKb: stats.sizeofKb, peAvgTickUs: /** @type {any} */ (timing).avgTotalUs, crashes: log.crashes.length, errors: log.errors.length, pollution: scan.error ? undefined : scan.pollution.length }
          steps.push({ row, placed, short: filled.short, stats, timing, log: { ...log, errors: log.errors.slice(0, 20) }, scan })
          write()
          say(`  ${count} shells, observer ${where}: filled ${row.filled}, map CPU ${row.mapCpu?.mean ?? "-"}%, RSS ${row.mapRssMb ?? "-"} MB, crashes ${row.crashes}.`)
          if (log.crashes.length) throw new Error(`The game server crashed at ${count} shells: ${log.crashes[0]}`)
        }
      } finally {
        watcher.close()
      }
    }
  } finally {
    write()
    say(`Putting slot 2's shell count back to ${before ?? "(unset)"}.`)
    await restartWithCount(world, before === undefined ? undefined : Number(before))
  }
}

async function soak() {
  const world = await prove()
  if (!args.includes("--beside-host") && (await hostUp())) throw new Refusal("The host's world is up; a soak run holds this PC busy for its whole length. Stop it first, or add --beside-host if the host agrees.")
  const minutes = number("--minutes", 60)
  const interval = number("--interval", 30)
  const count = flag("--count") === undefined ? undefined : number("--count", 1000)
  const where = /** @type {"none" | "near"} */ (flag("--observer") ?? "near")
  const before = world.game.env.BIFROST_POPULATION_COUNT || undefined
  if (count !== undefined) {
    await restartWithCount(world, count)
    await fill(count)
  }
  const started = new Date().toISOString()
  const startedAt = inspectContainer(slot2.game)?.startedAt
  const scanBefore = databaseScan()
  const watcher = await observer(world)
  /** @type {any[]} */
  const samples = []
  try {
    const placed = await watcher.place(where)
    say(`Soak on slot 2 for ${minutes} minutes, observer ${placed}.`)
    const end = Date.now() + minutes * 60000
    while (Date.now() < end) {
      const measured = await measure(world, { seconds: interval, interval: Math.min(interval, 10), watcher: where === "near" ? watcher : undefined })
      const box = inspectContainer(slot2.game)
      const sampleRow = { at: new Date().toISOString(), shells: shellCountInDatabase(), restarted: box?.startedAt !== startedAt, health: box?.health, ...measured }
      samples.push(sampleRow)
      if (sampleRow.restarted || !box?.running) {
        say(`  The game container restarted or stopped at ${sampleRow.at}; ending the soak.`)
        break
      }
    }
  } finally {
    watcher.close()
  }
  const log = logSince(started)
  const scanAfter = databaseScan()
  const growth = perShell(samples.filter(row => row.mapRssMb !== undefined).map(row => ({ shells: (Date.parse(row.at) - Date.parse(started)) / 60000, bytes: row.mapRssMb * 1024 * 1024 })))
  const markdown = [
    `# Population Engine soak, ${started}`,
    "",
    `${samples.length} samples over ${minutes} minutes; shells ${samples[0]?.shells ?? "-"} to ${samples.at(-1)?.shells ?? "-"}.`,
    `Map server RSS ${samples[0]?.mapRssMb ?? "-"} MB to ${samples.at(-1)?.mapRssMb ?? "-"} MB; growth ${growth ? Math.round(growth.bytesPerShell / 1024) : "-"} KB a minute (r² ${growth?.r2 ?? "-"}).`,
    `Crashes in the log: ${log.crashes.length}. Kinds of error: ${log.errors.length}. Restarted: ${samples.some(row => row.restarted) ? "yes" : "no"}.`,
    `Shell ids in game tables: before ${scanBefore.pollution.length}, after ${scanAfter.pollution.length}.`,
    "",
  ].join("\n")
  save("soak", { started, minutes, interval, count, samples, growthPerMinute: growth, log: { ...log, errors: log.errors.slice(0, 50) }, scanBefore, scanAfter }, markdown)
  if (count !== undefined) await restartWithCount(world, before === undefined ? undefined : Number(before))
  process.exitCode = log.crashes.length || scanAfter.pollution.length ? 1 : 0
}

const usage = "Usage: node addons/population-engine/scripts/population-bench.mjs <check | db-check | sample | run | soak> --slot 2 [options]; see the comment at the top of this file."

async function main() {
  const [name] = args
  if (name === "check") return check()
  if (name === "db-check") return dbCheck()
  if (name === "sample") return sample()
  if (name === "run") return run()
  if (name === "soak") return soak()
  say(usage)
  process.exitCode = name && !["help", "--help", "-h"].includes(name) ? 1 : 0
}

if (path.resolve(process.argv[1] ?? "").toLowerCase() === import.meta.filename.toLowerCase()) {
  main().then(() => process.exit(process.exitCode ?? 0), error => {
    console.error(error instanceof Refusal ? error.message : (error.stack ?? error.message))
    process.exit(1)
  })
}
