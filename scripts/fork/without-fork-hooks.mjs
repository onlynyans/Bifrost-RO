// @ts-check
// Bifrost fork: the module-resolution hook behind scripts/fork/without-fork.mjs. In "gone" mode every module under
// server/fork/ or scripts/fork/ cannot be found, as if both folders were deleted. In "broken" mode only the fork's
// entry (server/fork/upstream.mjs) is replaced by a module that throws while it loads, as a fork with a fault would.
// In "inner" mode the entries are there but every other file of the fork is missing, as in a fork deleted in part.
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const folders = [path.join(root, "server", "fork"), path.join(root, "scripts", "fork")].map(folder => pathToFileURL(folder).href.toLowerCase() + "/")
const entry = pathToFileURL(path.join(root, "server", "fork", "upstream.mjs")).href.toLowerCase()
// The entries "inner" mode keeps: the fork's own (upstream.mjs), the bot classes' (classes/index.mjs) and the zeny
// refill's (zeny.mjs), which server/bots.mjs imports on marked lines of their own.
const entries = [entry, ...[["classes", "index.mjs"], ["zeny.mjs"]].map(parts => pathToFileURL(path.join(root, "server", "fork", ...parts)).href.toLowerCase())]
const broken = `data:text/javascript,${encodeURIComponent('throw new Error("a broken fork (the removal test)")')}`
// The removal test's own files stay reachable: `node --test` loads the hook again in each test file's process, and
// the probe is what runs under it (it imports only the owner's modules).
const own = ["without-fork.mjs", "without-fork-hooks.mjs", "removal-probe.mjs"].map(name => pathToFileURL(path.join(root, "scripts", "fork", name)).href.toLowerCase())

/**
 * What a resolved module becomes in `mode`.
 * @param {string} mode
 * @param {{ url: string }} resolved
 */
function check(mode, resolved) {
  const url = resolved.url.toLowerCase()
  if (mode === "broken") return url === entry ? { url: broken, shortCircuit: true } : resolved
  if (folders.some(folder => url.startsWith(folder)) && !own.includes(url) && !(mode === "inner" && entries.includes(url))) {
    const error = /** @type {Error & { code?: string, url?: string }} */ (new Error(`Cannot find module '${resolved.url}': the fork's folders are removed (scripts/fork/without-fork.mjs)`))
    error.code = "ERR_MODULE_NOT_FOUND"
    error.url = resolved.url
    throw error
  }
  return resolved
}

/**
 * A resolve hook for `mode`, for module.registerHooks (whose next step answers at once) or module.register (whose
 * next step answers with a promise).
 * @param {string} mode
 */
export function resolveWithout(mode) {
  return (/** @type {string} */ specifier, /** @type {any} */ context, /** @type {(specifier: string, context: any) => any} */ next) => {
    const resolved = next(specifier, context)
    return typeof resolved?.then === "function" ? resolved.then((/** @type {{ url: string }} */ value) => check(mode, value)) : check(mode, resolved)
  }
}

// For module.register, which loads this file in a thread of its own.
let mode = "gone"
/** @param {{ mode?: string }} [data] */
export function initialize(data) {
  mode = data?.mode ?? "gone"
}
/** @param {string} specifier @param {any} context @param {(specifier: string, context: any) => any} next */
export function resolve(specifier, context, next) {
  return resolveWithout(mode)(specifier, context, next)
}
