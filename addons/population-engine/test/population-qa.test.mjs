// @ts-check
// Atelier: the Population Engine add-on's QA helpers (addons/population-engine/scripts/population-qa.mjs) on synthetic text: the
// guard that keeps the live test and the benchmark off the host's world, and the readers of @populate, @who3,
// docker stats, /proc, process lists, the game server's log and the database scan. No Docker, no socket, no game
// data: every reply below is written here in the shape the patch's atcommand.inc and rAthena print.
import assert from "node:assert/strict"
import test from "node:test"
import {
  benchMarkdown, botProcess, classifyLog, cpuShare, expectedFillSeconds, idColumnsQuery, isShell, parseCounts, parseDockerStats,
  parsePopulateStats, parsePopulateStatus, parsePopulateTiming, parsePosixProcesses, parseProcStat, parseProcStatus, parseSize,
  parseWho, parseWindowsProcesses, perShell, shellRowsQuery, shellRowsVerdict, slot2, summary, targetProblems, tsvRows,
} from "../scripts/population-qa.mjs"

test("only slot 2 is a target: the host's project and ports are refused wherever they appear", () => {
  assert.equal(slot2.project, "bifrost-test-2")
  assert.equal(slot2.game, "bifrost-test-2-game-1")
  assert.deepEqual(targetProblems({ project: "bifrost-test-2", url: "http://127.0.0.1:28099/?login=26900", ports: [26900, 26121, 25121] }), [])
  assert.match(targetProblems({ project: "bifrost" }).join("; "), /host's own project/)
  assert.match(targetProblems({ project: "bifrost-test" }).join("; "), /not bifrost-test-2/)
  assert.match(targetProblems({ url: "http://127.0.0.1:8099/" }).join("; "), /port 8099 is the host's/)
  assert.match(targetProblems({ url: "http://127.0.0.1:8099/" }).join("; "), /6900/, "a page without ?login= reaches the host's login port")
  assert.match(targetProblems({ url: "http://127.0.0.1:28099/?login=6900" }).join("; "), /port 6900 is the host's/)
  assert.match(targetProblems({ url: "http://play.example.com:28099/?login=26900" }).join("; "), /not this computer/)
  assert.match(targetProblems({ project: "bifrost-test-2", ports: [26900, 5121] }).join("; "), /port 5121 is the host's/)
  assert.match(targetProblems({ url: "not a url" }).join("; "), /not an address/)
})

test("shell ids are the mod's reserved range", () => {
  assert.equal(isShell(95000000), true)
  assert.equal(isShell(99999999), true)
  assert.equal(isShell(100000000), false)
  assert.equal(isShell(2000001), false)
  assert.equal(isShell("95000001"), false)
})

test("@populate status, stats and timing read as the patch prints them", () => {
  assert.equal(parsePopulateStatus(["Population engine is RUNNING"]), "running")
  assert.equal(parsePopulateStatus(["Population engine is NOT running"]), "stopped")
  assert.equal(parsePopulateStatus(["something else"]), undefined)
  const stats = parsePopulateStats([
    "=== Population engine stats ===",
    "  Active / created / errors : 300 / 312 / 0",
    "  Chat lines emitted        : 1234",
    "  Walk failures             : 7",
    "  Name blocklist retries    : 2",
    "  Est. heap (map_session_data x 300) : ~75000 KB",
    "================================",
  ])
  assert.deepEqual(stats, { active: 300, created: 312, errors: 0, chatLines: 1234, walkFailures: 7, nameRetries: 2, heapShells: 300, heapKb: 75000, sizeofKb: 250 })
  const timing = parsePopulateTiming([
    "=== Population wander tick profile ===",
    "  Ticks recorded / window      : 120 / 64",
    "  Avg total / tick             : 812.5 \u00b5s   (0.81 ms)",
    "    avg map_search_freecell    : 100.0 \u00b5s   (12.3%)",
    "  Last tick total              : 790 \u00b5s  (proc 300, exam 300)",
    "  Worst tick total             : 4100 \u00b5s  (proc 300)",
    "=======================================",
    "=== Population perf sections ===",
    "  section                           calls     total_us     avg_us    last_us   worst_us",
    "  chat_tick                            60        12000      200.0        180        900",
    "  autosummon                            6        90000    15000.0      14000      30000",
    "================================",
  ])
  assert.equal(timing.ticks, 120)
  assert.equal(timing.window, 64)
  assert.equal(timing.avgTotalUs, 812.5)
  assert.equal(timing.lastTotalUs, 790)
  assert.equal(timing.worstTotalUs, 4100)
  assert.deepEqual(timing.sections.map(section => [section.name, section.calls, section.avgUs]), [["chat_tick", 60, 200], ["autosummon", 6, 15000]])
})

test("@who3 gives names and places, and its closing count", () => {
  const who = parseWho([
    "Name: Aldric | Location: prontera 150 180",
    "Name: PeQa1234 (GM) | Location: prt_fild08 99 100",
    "Name: Brena",
    "Some unrelated chat",
    "(CID:95000270/AID:95000270)Name: Blraen| Location: prontera 225 332",
    "4 players found.",
  ])
  assert.deepEqual(who.players, [{ name: "Aldric", map: "prontera", x: 150, y: 180 }, { name: "PeQa1234", map: "prt_fild08", x: 99, y: 100 }, { name: "Brena" }, { name: "Blraen", accountId: 95000270, map: "prontera", x: 225, y: 332 }])
  assert.equal(who.count, 4)
  assert.equal(parseWho(["1 player found."]).count, 1)
  assert.equal(parseWho(["No player found."]).count, 0)
})

test("docker stats, /proc and process lists read into numbers", () => {
  assert.equal(parseSize("419.8MiB"), Math.round(419.8 * 1024 * 1024))
  assert.equal(parseSize("74.8MB"), 74800000)
  assert.equal(parseSize("0B"), 0)
  assert.ok(Number.isNaN(parseSize("lots")))
  const stats = parseDockerStats(JSON.stringify({ Name: "bifrost-test-2-game-1", CPUPerc: "5.36%", MemUsage: "419.8MiB / 15.5GiB", NetIO: "74.8MB / 88.9MB", BlockIO: "0B / 0B", PIDs: "5" }))
  assert.equal(stats.cpuPercent, 5.36)
  assert.equal(stats.netOutBytes, 88900000)
  assert.equal(stats.pids, 5)
  assert.deepEqual(parseProcStatus("Name:\tmap-server\nVmHWM:\t  402000 kB\nVmRSS:\t  398000 kB\nVmData:\t 500000 kB\nThreads:\t3\n"), { rssKb: 398000, peakRssKb: 402000, dataKb: 500000, threads: 3 })
  const stat = parseProcStat("1234 (map server) S 1 1234 1234 0 -1 4194560 100 0 0 0 4500 1500 0 0 20 0 3 0 100 0")
  assert.deepEqual(stat, { utime: 4500, stime: 1500 })
  assert.equal(cpuShare({ utime: 0, stime: 0 }, { utime: 450, stime: 50 }, 10), 50)
  const windows = parseWindowsProcesses(JSON.stringify([
    { ProcessId: 10, ParentProcessId: 1, CommandLine: "node scripts/host.mjs", UserModeTime: 0, KernelModeTime: 0, WorkingSetSize: 1 },
    { ProcessId: 11, ParentProcessId: 10, CommandLine: "\"C:\\node.exe\" C:\\x\\scripts\\bots.mjs", UserModeTime: 30000000, KernelModeTime: 10000000, WorkingSetSize: 2048 },
  ]))
  assert.equal(botProcess(windows, 10)?.pid, 11)
  assert.equal(botProcess(windows, 10)?.cpuSeconds, 4)
  assert.equal(botProcess(windows, 99), undefined)
  const posix = parsePosixProcesses("  10     1 00:00:01  1000 node scripts/host.mjs\n  11    10 1-00:01:05 2000 /usr/bin/node /x/scripts/bots.mjs\n")
  assert.equal(botProcess(posix, 10)?.cpuSeconds, 86465)
  assert.equal(botProcess(posix, 10)?.rssBytes, 2048000)
})

test("the log is sorted into crashes, errors, the add-on's own lines and known start-up noise", () => {
  const log = classifyLog([
    "[Error]: Occurred in file 'db/population_gear_sets.yml' on line 46 and column 8.",
    "[Error]: Unknown item name 'P_Dagger1' in equipment pool (Job 0) - entry skipped.",
    "[Status]: Loading 'db/population_names.yml'...",
    "[Warning]: population combat replica did not start (reject 3)",
    "[Warning]: population combat replica did not start (reject 4)",
    "[Error]: Failed to save inventory/cart/storage data (AID: 2000001, type: 0).",
    "[SQL]: DB error - Duplicate entry '95000001' for key 'PRIMARY'",
    "Segmentation fault (core dumped)",
    "[Info]: Saved char 150008 - Isolde: status.",
  ].join("\n"))
  assert.equal(log.known, 2)
  assert.deepEqual(log.crashes, ["Segmentation fault (core dumped)"])
  assert.equal(log.errors.length, 2)
  assert.deepEqual(log.population, [{ line: "[Warning]: population combat replica did not start (reject N)", count: 2 }])
  assert.equal(classifyLog("[Info]: all quiet\n").crashes.length, 0)
})

test("the database scan counts shell ids per column and fails only game tables", () => {
  assert.match(idColumnsQuery, /information_schema\.COLUMNS/)
  assert.match(idColumnsQuery, /'char_id'/)
  const query = shellRowsQuery([{ table: "inventory", column: "char_id" }, { table: "picklog", column: "char_id" }, { table: "bad`name", column: "char_id" }])
  assert.match(query, /FROM `inventory` WHERE `char_id` >= 95000000 AND `char_id` < 100000000/)
  assert.match(query, /UNION ALL/)
  assert.doesNotMatch(query, /bad`name/, "names that are not plain identifiers never reach SQL")
  assert.match(shellRowsQuery([]), /SELECT 'none'/)
  assert.doesNotMatch(query, /\b(?:INSERT|UPDATE|DELETE|DROP)\b/i, "the scan only reads")
  const verdict = shellRowsVerdict(tsvRows("inventory\tchar_id\t0\npicklog\tchar_id\t4\nvendings\taccount_id\t1\n"))
  assert.deepEqual(verdict.pollution, [{ table: "vendings", column: "account_id", count: 1 }])
  assert.deepEqual(verdict.logs, [{ table: "picklog", column: "char_id", count: 4 }])
})

test("benchmark arithmetic: counts, summaries, memory per shell, fill time and the report", () => {
  assert.deepEqual(parseCounts(undefined), [0, 250, 500, 1000, 2000, 4000])
  assert.deepEqual(parseCounts("0, 300,1000"), [0, 300, 1000])
  assert.throws(() => parseCounts("100,-1"), /whole numbers/)
  assert.throws(() => parseCounts("40000"), /whole numbers/)
  assert.deepEqual(summary([3, 1, 2, 10]), { n: 4, mean: 4, p50: 2, p95: 10, max: 10 })
  assert.equal(summary([]), undefined)
  const line = perShell([{ shells: 0, bytes: 100e6 }, { shells: 1000, bytes: 300e6 }, { shells: 2000, bytes: 500e6 }])
  assert.deepEqual(line, { bytesPerShell: 200000, baseBytes: 100000000, r2: 1 })
  assert.equal(perShell([{ shells: 5, bytes: 1 }, { shells: 5, bytes: 2 }]), undefined)
  assert.equal(expectedFillSeconds(1000), 90)
  assert.equal(expectedFillSeconds(50), 0)
  const markdown = benchMarkdown({
    started: "2026-12-13T00:00:00Z", counts: [0, 1000],
    rows: [
      { count: 0, observer: "none", filled: 0, mapRssMb: 300, mapCpu: summary([2, 3]) },
      { count: 1000, observer: "none", filled: 1000, mapRssMb: 500, mapCpu: summary([20, 30]) },
      { count: 1000, observer: "near", filled: 1000, mapRssMb: 520 },
    ],
  })
  assert.match(markdown, /\| 1000 \| none \| 1000 \|/)
  assert.match(markdown, /Measured memory per shell .*: 205 KB/)
})
