// @ts-check
// The test world's owner-mode guard (addons/atelier/scripts/test-world.mjs start --owner). It is loaded with --import into the
// owner's own launcher and, by NODE_OPTIONS, into every Node process it starts (his bots, the stand-in), and it is
// the only fork code in them besides the stand-in and the fork's item text. It holds his processes to the test
// world and stops them, fail closed, at anything else:
// - Every Docker call runs with owner mode's project and Compose files, his image names renamed (bifrost-game ->
//   bifrost-owner-game), and anything owner-mode.mjs `dockerDecision` refuses stops the process.
// - His bridge on this PC would reach the host's world (his client dials 127.0.0.1:6900): its one spawn by his
//   launcher becomes owner-bridge.mjs, the stand-in, and any other run of a bridge binary stops the process.
// - In his launcher's process only, the fork's English item text joins his item table before his locale build,
//   which otherwise refuses the iRO client's table (server/locale/build.mjs).
// A refusal is written to stderr and to his checkout's .bifrost/test-world/refusals.log, and the process exits with
// status 70. His launcher also stops when any process it started was refused.
import childProcess from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, realpathSync, statSync, writeSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { OwnerRefusal, composeFileValue, ownerFiles, refusalStatus, samePath, shellDecision, spawnPlan } from "./owner-mode.mjs"

const checkout = process.env.BIFROST_OWNER_CHECKOUT ?? ""
const files = ownerFiles(checkout || ".")
const standIn = path.join(import.meta.dirname, "owner-bridge.mjs")

/**
 * @param {string} reason
 * @returns {never}
 */
function stop(reason) {
  const line = `[owner guard] Refused, and stopping ${path.basename(process.argv[1] ?? "node")} (process ${process.pid}): ${reason}\n`
  try {
    writeSync(2, line)
  } catch {}
  try {
    mkdirSync(files.dir, { recursive: true })
    appendFileSync(files.refusals, `${new Date().toISOString()} ${line}`)
  } catch {}
  process.exit(refusalStatus)
  throw new OwnerRefusal(reason)
}

if (!checkout || !existsSync(files.launcher)) stop(`BIFROST_OWNER_CHECKOUT does not name the owner's checkout (${checkout || "unset"}), so there is no telling what to guard`)
// Atelier's hooks in his files would load addons/atelier/server/upstream.mjs (server/fork/upstream.mjs before the
// folder move); in a clean checkout neither exists.
for (const entry of [["addons", "atelier", "server", "upstream.mjs"], ["server", "fork", "upstream.mjs"]]) {
  if (existsSync(path.join(checkout, ...entry))) stop(`${checkout} holds Atelier's ${entry.slice(0, -1).join("/")}, so it is not his clean code`)
}
const composeFile = composeFileValue(checkout)
// Tests and the stand-in can see that the guard is loaded in a process.
Object.defineProperty(globalThis, Symbol.for("bifrost.owner-guard"), { value: process.pid })

const original = {
  spawn: childProcess.spawn, spawnSync: childProcess.spawnSync, execFile: childProcess.execFile,
  execFileSync: childProcess.execFileSync, exec: childProcess.exec, execSync: childProcess.execSync, fork: childProcess.fork,
}

const context = { checkout, composeFile, standIn, guardUrl: import.meta.url, execPath: process.execPath, env: process.env }

/**
 * What runs instead of a call of his (owner-mode.mjs spawnPlan), or nothing: a refusal stops the process.
 * @param {"spawn" | "spawnSync" | "execFile" | "execFileSync" | "fork"} kind
 * @param {unknown} command
 * @param {unknown[]} args
 * @param {any} options
 */
function decide(kind, command, args, options) {
  try {
    return spawnPlan(kind, command, args, options, context)
  } catch (error) {
    if (error instanceof OwnerRefusal) stop(error.message)
    throw error
  }
}

// (command, args?, options?) as child_process takes them.
const split = (/** @type {any[]} */ rest) => (Array.isArray(rest[0]) ? [rest[0], rest[1]] : [[], rest[0]])

const spawn = /** @type {any} */ (function spawn(/** @type {any} */ command, /** @type {any[]} */ ...rest) {
  const [args, options] = split(rest)
  const run = decide("spawn", command, args, options)
  return original.spawn(run.command, run.args, run.options ?? {})
})
const spawnSync = /** @type {any} */ (function spawnSync(/** @type {any} */ command, /** @type {any[]} */ ...rest) {
  const [args, options] = split(rest)
  const run = decide("spawnSync", command, args, options)
  return original.spawnSync(run.command, run.args, run.options ?? {})
})
const execFileSync = /** @type {any} */ (function execFileSync(/** @type {any} */ command, /** @type {any[]} */ ...rest) {
  const [args, options] = split(rest)
  const run = decide("execFileSync", command, args, options)
  return original.execFileSync(run.command, run.args, run.options ?? {})
})
const execFile = /** @type {any} */ (function execFile(/** @type {any} */ command, /** @type {any[]} */ ...rest) {
  const callback = typeof rest.at(-1) === "function" ? rest.pop() : undefined
  const [args, options] = split(rest)
  const run = decide("execFile", command, args, options)
  return original.execFile(run.command, run.args, run.options ?? {}, callback)
})
// promisify(execFile) resolves with { stdout, stderr }, as Node's own does (server/locale/rathena-data.mjs reads it).
Object.defineProperty(execFile, promisify.custom, {
  value: (/** @type {any} */ command, /** @type {any[]} */ ...rest) => new Promise((resolve, reject) => {
    execFile(command, ...rest, (/** @type {any} */ error, /** @type {any} */ stdout, /** @type {any} */ stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr })))
  }),
})
const exec = /** @type {any} */ (function exec(/** @type {any} */ commandLine, /** @type {any[]} */ ...rest) {
  try {
    shellDecision(String(commandLine))
  } catch (error) {
    if (error instanceof OwnerRefusal) stop(error.message)
    throw error
  }
  return /** @type {any} */ (original.exec)(commandLine, ...rest)
})
Object.defineProperty(exec, promisify.custom, {
  value: (/** @type {any} */ commandLine, /** @type {any[]} */ ...rest) => new Promise((resolve, reject) => {
    exec(commandLine, ...rest, (/** @type {any} */ error, /** @type {any} */ stdout, /** @type {any} */ stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr })))
  }),
})
const execSync = /** @type {any} */ (function execSync(/** @type {any} */ commandLine, /** @type {any[]} */ ...rest) {
  try {
    shellDecision(String(commandLine))
  } catch (error) {
    if (error instanceof OwnerRefusal) stop(error.message)
    throw error
  }
  return /** @type {any} */ (original.execSync)(commandLine, ...rest)
})
// fork() starts Node with his module; its environment gets the guard like any other Node process.
const fork = /** @type {any} */ (function fork(/** @type {any} */ modulePath, /** @type {any[]} */ ...rest) {
  const [args, options] = split(rest)
  const run = decide("fork", modulePath, args, options)
  return original.fork(run.command, run.args, run.options ?? {})
})
Object.assign(childProcess, { spawn, spawnSync, execFile, execFileSync, exec, execSync, fork })
// His modules import named functions from node:child_process; this makes those names the wrappers above.
syncBuiltinESMExports()

if (process.argv[1] && samePath(process.argv[1], files.launcher)) {
  // His item table is a Map his locale reader imports (server/locale/items.mjs). Node loads his launcher by its real
  // path, so the same real path names the same module here, and the fork's entries join it in place; his own entries
  // win where both have one (addons/atelier/server/locale/items.mjs withAtelierItemTranslations).
  const table = pathToFileURL(path.join(realpathSync(checkout), "server", "locale", "item-translations.mjs")).href
  const { itemTranslations } = await import(table)
  const { withAtelierItemTranslations } = await import("../server/locale/items.mjs")
  const before = itemTranslations.size
  withAtelierItemTranslations(itemTranslations)
  console.log(`[owner guard] Owner mode: his Docker calls are held to the test world, and the fork's English item text joined his table (${itemTranslations.size - before} items added).`)
  // A refusal in any process he started stops his launcher too.
  const size = () => {
    try {
      return statSync(files.refusals).size
    } catch {
      return 0
    }
  }
  const start = size()
  /** @type {any} */
  const watcher = setInterval(() => {
    if (size() > start) stop(`a process it started was refused; see ${files.refusals}`)
  }, 2000)
  watcher.unref()
}
