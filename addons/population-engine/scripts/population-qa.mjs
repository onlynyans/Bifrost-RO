// @ts-check
// Atelier: the Population Engine add-on's QA helpers that touch nothing (addons/population-engine/qa.md). The
// live test (addons/population-engine/test/population-live.test.mjs) and the benchmark (addons/population-engine/scripts/population-bench.mjs)
// read the game server through text: @populate's replies, @who3's list, `docker stats`, the map server's /proc files,
// its log and a read-only scan of the database. Each of those readings is parsed here, without Docker or a socket, so
// addons/population-engine/test/population-qa.test.mjs can check them on synthetic text. The one rule that guards the host's
// world lives here too: `targetProblems` names every way a target could be anything but the second test-world slot.
import { hostPorts, slots } from "../../atelier/scripts/test-world.mjs"

/** The second test-world slot, the only world the live test and the benchmark may act on (test-world.mjs). */
export const slot2 = Object.freeze({
  project: slots[2].project,
  game: `${slots[2].project}-game-1`,
  db: `${slots[2].project}-db-1`,
  ports: slots[2].ports,
})

/** The host's own Compose project, which no QA tool may name. */
export const hostProject = "bifrost"

/** Shell ids, as the mod reserves them (POPULATION_ENGINE_ACCOUNT_ID_BASE and _END, src/common/mmo.hpp in the patch). */
export const shellRange = Object.freeze({ from: 95000000, to: 100000000 })

/** @param {unknown} id */
export const isShell = id => typeof id === "number" && id >= shellRange.from && id < shellRange.to

/**
 * Every reason a target is not slot 2. An empty list means the tools may go on. A target is what a tool would
 * connect to or act on: the Compose project, the bridge's page and the login port the page names. The host's
 * ports (6900, 6121, 5121, 8099, 8100) are refused wherever they appear, so a host.json copied from the host's
 * checkout cannot slip through.
 * @param {{ project?: string, url?: string, ports?: number[] }} target
 */
export function targetProblems({ project, url, ports = [] }) {
  /** @type {string[]} */
  const problems = []
  if (project !== undefined && project !== slot2.project) problems.push(`the Compose project is "${project}", not ${slot2.project}`)
  if (project === hostProject) problems.push("that is the host's own project")
  if (url !== undefined) {
    let page
    try {
      page = new URL(url)
    } catch {
      problems.push(`"${url}" is not an address`)
    }
    if (page) {
      if (!["127.0.0.1", "localhost"].includes(page.hostname)) problems.push(`the page is on ${page.hostname}, not this computer`)
      if (Number(page.port) !== slot2.ports.web) problems.push(`the page answers on port ${page.port || "(default)"}, not slot 2's ${slot2.ports.web}`)
      const login = Number(page.searchParams.get("login"))
      if (login !== slot2.ports.login) problems.push(`the page names login port ${login || "(none, so 6900)"}, not slot 2's ${slot2.ports.login}`)
      ports = [...ports, Number(page.port), login]
    }
  }
  for (const port of new Set(ports)) if (hostPorts.includes(port)) problems.push(`port ${port} is the host's`)
  return problems
}

// ---- @populate's replies (src/custom/atcommand.inc in the patch) ----

/** @param {string} text */
const numbers = text => [...text.matchAll(/-?\d+(?:\.\d+)?/g)].map(match => Number(match[0]))

/**
 * `@populate stats`. `sizeofKb` is sizeof(map_session_data) as the mod's own estimate implies: it multiplies the
 * live count by sizeof, so the per-shell figure is the struct's size alone, not what each shell really holds.
 * @param {string[]} lines
 */
export function parsePopulateStats(lines) {
  /** @type {{ active?: number, created?: number, errors?: number, chatLines?: number, walkFailures?: number, nameRetries?: number, heapKb?: number, heapShells?: number, sizeofKb?: number }} */
  const stats = {}
  for (const line of lines) {
    if (/Active \/ created \/ errors/.test(line)) [stats.active, stats.created, stats.errors] = numbers(line.split(":").at(-1) ?? "")
    else if (/Chat lines emitted/.test(line)) stats.chatLines = numbers(line).at(-1)
    else if (/Walk failures/.test(line)) stats.walkFailures = numbers(line).at(-1)
    else if (/Name blocklist retries/.test(line)) stats.nameRetries = numbers(line).at(-1)
    else if (/Est\. heap/.test(line)) {
      const [shells, kb] = numbers(line)
      stats.heapShells = shells
      stats.heapKb = kb
      if (shells > 0) stats.sizeofKb = Math.round((kb / shells) * 10) / 10
    }
  }
  return stats
}

/** `@populate status`: "running", "stopped", or undefined when the reply is not there. @param {string[]} lines */
export function parsePopulateStatus(lines) {
  for (const line of lines) {
    if (/Population engine is RUNNING/.test(line)) return "running"
    if (/Population engine is NOT running|Population engine is not running/.test(line)) return "stopped"
  }
  return undefined
}

/**
 * `@populate timing`: the wander tick profile and the PE_PERF_SCOPE sections.
 * @param {string[]} lines
 */
export function parsePopulateTiming(lines) {
  /** @type {{ ticks?: number, window?: number, avgTotalUs?: number, lastTotalUs?: number, worstTotalUs?: number, sections: { name: string, calls: number, totalUs: number, avgUs: number, lastUs: number, worstUs: number }[] }} */
  const timing = { sections: [] }
  let inSections = false
  for (const line of lines) {
    if (/Ticks recorded \/ window/.test(line)) [timing.ticks, timing.window] = numbers(line)
    else if (/Avg total \/ tick/.test(line)) timing.avgTotalUs = numbers(line)[0]
    else if (/Last tick total/.test(line)) timing.lastTotalUs = numbers(line)[0]
    else if (/Worst tick total/.test(line)) timing.worstTotalUs = numbers(line)[0]
    else if (/=== Population perf sections ===/.test(line)) inSections = true
    else if (inSections && /^\s*=+\s*$/.test(line)) inSections = false
    else if (inSections) {
      const match = /^\s*(\S+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(\d+)\s*$/.exec(line)
      if (match && match[1] !== "section") {
        const [, name, calls, totalUs, avgUs, lastUs, worstUs] = match
        timing.sections.push({ name, calls: Number(calls), totalUs: Number(totalUs), avgUs: Number(avgUs), lastUs: Number(lastUs), worstUs: Number(worstUs) })
      }
    }
  }
  return timing
}

/**
 * rAthena's @who3 list (atcommand.cpp's who, display type 3: name, then location) and its closing count. An
 * administrator sees each line led by "(CID:<char>/AID:<account>)", which gives the account id, and so tells shells
 * from players. Lines that are neither are left out, so the reply can be read out of a session's mixed chat.
 * @param {string[]} lines
 */
export function parseWho(lines) {
  /** @type {{ name: string, accountId?: number, map?: string, x?: number, y?: number }[]} */
  const players = []
  let count
  for (const line of lines) {
    const found = /^(?:No player found|(\d+) players? found)\.?$/i.exec(line.trim())
    if (found) {
      count = found[1] === undefined ? 0 : Number(found[1])
      continue
    }
    const name = /^\s*(?:\(CID:\d+\/AID:(\d+)\))?Name: (.+?)(?: \([^)]*\))?\s*(?:\||$)/.exec(line)
    if (!name) continue
    const at = /Location: (\S+) (\d+) (\d+)/.exec(line)
    const player = { name: name[2].trim(), ...(name[1] ? { accountId: Number(name[1]) } : {}) }
    players.push(at ? { ...player, map: at[1], x: Number(at[2]), y: Number(at[3]) } : player)
  }
  return { players, count }
}

// ---- docker stats and the map server's /proc files ----

const units = /** @type {Record<string, number>} */ ({
  b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4,
})

/** "419.8MiB", "74.8MB", "0B" in bytes; NaN for anything else. @param {string} text */
export function parseSize(text) {
  const match = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(text ?? "")
  if (!match) return NaN
  const unit = units[(match[2] || "b").toLowerCase()]
  return unit === undefined ? NaN : Math.round(Number(match[1]) * unit)
}

/**
 * One line of `docker stats --no-stream --format "{{json .}}"`.
 * @param {string} line
 */
export function parseDockerStats(line) {
  const row = JSON.parse(line)
  const [mem, limit] = String(row.MemUsage ?? "").split("/")
  const [netIn, netOut] = String(row.NetIO ?? "").split("/")
  const [blockIn, blockOut] = String(row.BlockIO ?? "").split("/")
  return {
    name: String(row.Name ?? ""),
    cpuPercent: Number.parseFloat(String(row.CPUPerc ?? "")),
    memBytes: parseSize(mem),
    memLimitBytes: parseSize(limit),
    netInBytes: parseSize(netIn),
    netOutBytes: parseSize(netOut),
    blockInBytes: parseSize(blockIn),
    blockOutBytes: parseSize(blockOut),
    pids: Number(row.PIDs),
  }
}

/** /proc/<pid>/status: resident and peak memory in KiB, and the thread count. @param {string} text */
export function parseProcStatus(text) {
  const field = (/** @type {string} */ name) => {
    const match = new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)
    return match ? Number(match[1]) : undefined
  }
  return { rssKb: field("VmRSS"), peakRssKb: field("VmHWM"), dataKb: field("VmData"), threads: field("Threads") }
}

/**
 * /proc/<pid>/stat: CPU time in clock ticks. The second field is the command in parentheses and may hold spaces
 * and parentheses itself, so the fields are counted from the last ")".
 * @param {string} text
 */
export function parseProcStat(text) {
  const rest = text.slice(text.lastIndexOf(")") + 2).trim().split(/\s+/)
  // After the command: state is field 3, utime 14 and stime 15, so 11 and 12 here (counted from 0).
  return { utime: Number(rest[11]), stime: Number(rest[12]) }
}

/**
 * The share of one core a process used between two /proc/<pid>/stat readings, in percent.
 * @param {{ utime: number, stime: number }} before
 * @param {{ utime: number, stime: number }} after
 * @param {number} seconds wall time between them
 * @param {number} [hz] clock ticks a second (CLK_TCK; 100 on the Linux kernels Docker runs)
 */
export const cpuShare = (before, after, seconds, hz = 100) =>
  seconds > 0 ? Math.round((((after.utime + after.stime) - (before.utime + before.stime)) / hz / seconds) * 1000) / 10 : NaN

/**
 * The bot process and its parent's other children, from PowerShell's
 * `Get-CimInstance Win32_Process | Select ProcessId,ParentProcessId,CommandLine,UserModeTime,KernelModeTime,WorkingSetSize | ConvertTo-Json`.
 * CPU times there are in 100-nanosecond units.
 * @param {string} json
 */
export function parseWindowsProcesses(json) {
  const rows = json.trim() ? JSON.parse(json) : []
  return (Array.isArray(rows) ? rows : [rows]).map(row => ({
    pid: Number(row.ProcessId), parent: Number(row.ParentProcessId), command: String(row.CommandLine ?? ""),
    cpuSeconds: (Number(row.UserModeTime ?? 0) + Number(row.KernelModeTime ?? 0)) / 1e7, rssBytes: Number(row.WorkingSetSize ?? 0),
  }))
}

/**
 * The same from `ps -A -o pid=,ppid=,time=,rss=,args=` on Linux and macOS (time as [[dd-]hh:]mm:ss, rss in KiB).
 * @param {string} text
 */
export function parsePosixProcesses(text) {
  return text.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const [pid, parent, time, rss, ...args] = line.trim().split(/\s+/)
    const [days, clock] = time.includes("-") ? time.split("-") : ["0", time]
    const seconds = clock.split(":").map(Number).reduce((total, part) => total * 60 + part, 0) + Number(days) * 86400
    return { pid: Number(pid), parent: Number(parent), command: args.join(" "), cpuSeconds: seconds, rssBytes: Number(rss) * 1024 }
  })
}

/**
 * The Bifrost bot process under a launcher: the child that runs scripts/bots.mjs (scripts/host.mjs spawns it).
 * @param {{ pid: number, parent: number, command: string, cpuSeconds: number, rssBytes: number }[]} processes
 * @param {number} launcher
 */
export const botProcess = (processes, launcher) =>
  processes.find(row => row.parent === launcher && /[\\/]scripts[\\/]bots\.mjs\b/.test(row.command))

// ---- the game server's log ----

/**
 * Lines the game server prints at every start of this build that say nothing new: the mod's Renewal-only gear
 * (addons/population-engine/release.md, "Known gaps") and rAthena's own warnings about Bifrost's data. They are counted,
 * not reported.
 */
export const knownLogNoise = Object.freeze([
  /Occurred in file 'db\/population_gear_sets\.yml'/,
  /Unknown item name '[^']+' in equipment pool/,
  /itemdb_parse_roulette_db: Level \d+ has 0 items/,
  /is an armor, but does not have an armor level/,
  /Using the default user\/password s1\/p1 is NOT RECOMMENDED/,
])

/** Signs that a server process died or memory went wrong. Any one fails a run. */
export const crashSigns = Object.freeze([
  /Segmentation fault|SIGSEGV|core dumped|Aborted \(core|terminate called|double free|corrupted (?:size|double-linked)|stack smashing/i,
  /\[Fatal Error\]/i,
  /Assertion .* failed/i,
  /--- nullpo info ---|nullpo_/i,
  /(?:map|char|login)-server (?:has )?(?:exited|crashed|died)/i,
])

/** Lines the add-on's own code prints when something it does fails (doc/population_engine.txt, 8. Notes). */
export const populationSigns = Object.freeze([
  /population combat replica did not start/i,
  /Failed to save inventory\/cart\/storage data \(AID: 9\d{7}/,
  /population/i,
])

/**
 * Sorts a stretch of the game server's log: crashes, errors and SQL faults to look at, the add-on's own lines, and
 * how many known lines were passed over. Errors are grouped by their text with the numbers taken out, so a line
 * repeated for every shell reads as one entry with a count.
 * @param {string} text
 */
export function classifyLog(text) {
  const crashes = []
  /** @type {Map<string, number>} */
  const errors = new Map()
  /** @type {Map<string, number>} */
  const population = new Map()
  let known = 0
  let lines = 0
  const shape = (/** @type {string} */ line) => line.replace(/\d+/g, "N").trim().slice(0, 200)
  const add = (/** @type {Map<string, number>} */ map, /** @type {string} */ line) => map.set(shape(line), (map.get(shape(line)) ?? 0) + 1)
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    lines++
    if (crashSigns.some(sign => sign.test(line))) {
      crashes.push(line.trim())
      continue
    }
    if (knownLogNoise.some(sign => sign.test(line))) {
      known++
      continue
    }
    if (/\[(?:Error|SQL)\]|Sql_ShowDebug|\[Debug\]/.test(line)) add(errors, line)
    else if (populationSigns.some(sign => sign.test(line)) && /\[(?:Warning|Error|Info|Status)\]/.test(line) && !/Loading|Done reading/.test(line)) add(population, line)
  }
  const sorted = (/** @type {Map<string, number>} */ map) => [...map].sort((a, b) => b[1] - a[1]).map(([line, count]) => ({ line, count }))
  return { lines, known, crashes, errors: sorted(errors), population: sorted(population) }
}

// ---- the database: shells must leave no rows ----

/**
 * Columns that hold an account or character id in rAthena's schema (sql-files/main.sql and logs.sql at
 * RATHENA_REF). A shell's ids are both in the reserved range, so any of these holding one means a shell's state
 * reached the database, which the patch's chrif and intif guards are there to stop.
 */
export const idColumns = Object.freeze([
  "account_id", "char_id", "src_accountid", "src_charid", "dst_charid", "leader_id", "leader_char", "send_id", "dest_id",
  "friend_id", "friend_account", "src_id", "partner_id", "father", "mother", "child", "owner_id", "seller_id", "buyer_id",
])

/**
 * Tables where a shell's id is expected and harmless: rAthena's logs, which record a sale from a shell's shop or a
 * whisper to it like any other, and the mod's own count. They are reported, never failed.
 */
export const logTables = Object.freeze(new Set([
  "picklog", "zenylog", "chatlog", "branchlog", "cashlog", "mvplog", "npclog", "atcommandlog", "feedinglog", "loginlog", "cp_population_stats",
]))

/** The query that lists every id column of the game's database, for `shellRowsQuery`. */
export const idColumnsQuery = `SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME IN (${idColumns.map(name => `'${name}'`).join(", ")}) ORDER BY TABLE_NAME, COLUMN_NAME;`

/**
 * One read-only query that counts, for each table and column, the rows holding a shell's id. Names come from
 * information_schema, so they are checked to be plain identifiers before they go into SQL.
 * @param {{ table: string, column: string }[]} columns
 */
export function shellRowsQuery(columns) {
  const plain = /^[A-Za-z0-9_]+$/
  const parts = columns.filter(({ table, column }) => plain.test(table) && plain.test(column))
    .map(({ table, column }) => `SELECT '${table}', '${column}', COUNT(*) FROM \`${table}\` WHERE \`${column}\` >= ${shellRange.from} AND \`${column}\` < ${shellRange.to}`)
  return parts.length ? `${parts.join("\nUNION ALL\n")};` : "SELECT 'none', 'none', 0;"
}

/** Rows of mariadb's --batch --skip-column-names output (tab-separated). @param {string} text */
export const tsvRows = text => text.split(/\r?\n/).filter(line => line.trim()).map(line => line.split("\t"))

/**
 * The verdict on a scan: rows in game tables are pollution; rows in log tables are listed for the record.
 * @param {string[][]} rows table, column, count
 */
export function shellRowsVerdict(rows) {
  const counted = rows.map(([table, column, count]) => ({ table, column, count: Number(count) })).filter(row => row.count > 0)
  return { pollution: counted.filter(row => !logTables.has(row.table)), logs: counted.filter(row => logTables.has(row.table)) }
}

// ---- benchmark arithmetic and its report ----

/** The shell counts the benchmark steps through unless told otherwise (addons/population-engine/qa.md, B1). */
export const defaultCounts = Object.freeze([0, 250, 500, 1000, 2000, 4000])

/**
 * The counts from --counts, checked: whole numbers from 0 to 30000 (BIFROST_POPULATION_COUNT takes 1 to 30000;
 * 0 is a server started with 1 and then `@populate stop`).
 * @param {string | undefined} text
 */
export function parseCounts(text) {
  if (text === undefined) return [...defaultCounts]
  const counts = text.split(",").map(part => part.trim()).filter(Boolean).map(Number)
  if (!counts.length || counts.some(count => !Number.isInteger(count) || count < 0 || count > 30000)) {
    throw new Error(`--counts takes whole numbers from 0 to 30000 separated by commas, not "${text}".`)
  }
  return counts
}

/** Mean, median, 95th percentile and largest of a list; undefined for an empty one. @param {number[]} values */
export function summary(values) {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b)
  if (!sorted.length) return undefined
  const at = (/** @type {number} */ share) => sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)]
  const round = (/** @type {number} */ value) => Math.round(value * 100) / 100
  return { n: sorted.length, mean: round(sorted.reduce((total, value) => total + value, 0) / sorted.length), p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1) ?? NaN) }
}

/**
 * The least-squares line through (shells, bytes): the slope is what one more shell costs. With fewer than two
 * distinct shell counts there is no line.
 * @param {{ shells: number, bytes: number }[]} points
 */
export function perShell(points) {
  const usable = points.filter(point => Number.isFinite(point.shells) && Number.isFinite(point.bytes))
  if (new Set(usable.map(point => point.shells)).size < 2) return undefined
  const n = usable.length
  const mx = usable.reduce((total, point) => total + point.shells, 0) / n
  const my = usable.reduce((total, point) => total + point.bytes, 0) / n
  const sxx = usable.reduce((total, point) => total + (point.shells - mx) ** 2, 0)
  const sxy = usable.reduce((total, point) => total + (point.shells - mx) * (point.bytes - my), 0)
  const syy = usable.reduce((total, point) => total + (point.bytes - my) ** 2, 0)
  const slope = sxy / sxx
  return { bytesPerShell: Math.round(slope), baseBytes: Math.round(my - slope * mx), r2: syy ? Math.round(((sxy * sxy) / (sxx * syy)) * 1000) / 1000 : 1 }
}

/**
 * How long autosummon should take to reach `count`: 100 shells every 10 seconds after the first run 100 ms after
 * start (doc/population_engine.txt 5.2, and population_engine_autosummon_batch_size in bifrost.conf's parent).
 * @param {number} count
 * @param {{ batch?: number, everySeconds?: number }} [options]
 */
export const expectedFillSeconds = (count, { batch = 100, everySeconds = 10 } = {}) => Math.max(0, Math.ceil(count / batch) - 1) * everySeconds

/**
 * One row per step for the markdown report.
 * @typedef {{ count: number, observer: string, filled?: number, fillSeconds?: number, mapCpu?: ReturnType<typeof summary>, mapRssMb?: number, containerMemMb?: number, netOutKbps?: number, botCpu?: ReturnType<typeof summary>, botRssMb?: number, observerLagMs?: ReturnType<typeof summary>, observerEventsPerSecond?: number, sizeofKb?: number, peAvgTickUs?: number, crashes?: number, errors?: number, pollution?: number }} StepRow
 */

/**
 * The benchmark's markdown table and its per-shell memory line.
 * @param {{ started: string, counts: number[], rows: StepRow[], notes?: string[] }} report
 */
export function benchMarkdown({ started, counts, rows, notes = [] }) {
  const cell = (/** @type {unknown} */ value) => (value === undefined || value === null || Number.isNaN(value) ? "-" : String(value))
  const pair = (/** @type {ReturnType<typeof summary>} */ value) => (value ? `${value.mean} / ${value.p95}` : "-")
  const lines = [
    `# Population Engine benchmark, ${started}`,
    "",
    `Shell counts: ${counts.join(", ")}. CPU is the map server's share of one core (mean / p95). Memory is the map server's resident set.`,
    "",
    "| Shells asked | Observer | Filled | Fill s | Map CPU % | Map RSS MB | Container MB | Net out KB/s | Bot CPU % | Bot RSS MB | Observer lag ms | Observer events/s | sizeof KB | PE tick us | Crashes | Errors | DB rows |",
    "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map(row => `| ${row.count} | ${row.observer} | ${cell(row.filled)} | ${cell(row.fillSeconds)} | ${pair(row.mapCpu)} | ${cell(row.mapRssMb)} | ${cell(row.containerMemMb)} | ${cell(row.netOutKbps)} | ${pair(row.botCpu)} | ${cell(row.botRssMb)} | ${pair(row.observerLagMs)} | ${cell(row.observerEventsPerSecond)} | ${cell(row.sizeofKb)} | ${cell(row.peAvgTickUs)} | ${cell(row.crashes)} | ${cell(row.errors)} | ${cell(row.pollution)} |`),
  ]
  const memory = perShell(rows.filter(row => row.observer === "none" && row.filled !== undefined && row.mapRssMb !== undefined)
    .map(row => ({ shells: /** @type {number} */ (row.filled), bytes: /** @type {number} */ (row.mapRssMb) * 1024 * 1024 })))
  lines.push("", memory
    ? `Measured memory per shell (map server RSS against filled shells, no observer): ${Math.round(memory.bytesPerShell / 1024)} KB (r² ${memory.r2}). The mod's docs say 70 to 110 KB; reading rAthena's structs gave 200 to 300 KB.`
    : "Measured memory per shell: not enough steps without an observer to fit a line.")
  for (const note of notes) lines.push("", note)
  return `${lines.join("\n")}\n`
}
