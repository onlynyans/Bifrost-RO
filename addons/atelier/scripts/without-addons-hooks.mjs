// @ts-check
// Atelier: the module-resolution hook behind addons/atelier/scripts/without-addons.mjs. In "gone" mode every module under
// addons/atelier/server/ or addons/atelier/scripts/ cannot be found, as if both folders were deleted. In "broken" mode only the fork's
// entry (addons/atelier/server/upstream.mjs) is replaced by a module that throws while it loads, as a fork with a fault would.
// In "inner" mode the entry is there but every other file of the fork is missing, as in a fork deleted in part.
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
const folders = [path.join(root, "addons", "atelier", "server"), path.join(root, "addons", "atelier", "scripts"), path.join(root, "addons", "look-patches", "server")].map(folder => pathToFileURL(folder).href.toLowerCase() + "/")
const entry = pathToFileURL(path.join(root, "addons", "atelier", "server", "upstream.mjs")).href.toLowerCase()
const broken = `data:text/javascript,${encodeURIComponent('throw new Error("a broken fork (the removal test)")')}`
// The removal test's own files stay reachable: `node --test` loads the hook again in each test file's process, and
// the probe is what runs under it (it imports only the owner's modules).
const own = ["without-addons.mjs", "without-addons-hooks.mjs", "removal-probe.mjs"].map(name => pathToFileURL(path.join(root, "addons", "atelier", "scripts", name)).href.toLowerCase())

/**
 * What a resolved module becomes in `mode`.
 * @param {string} mode
 * @param {{ url: string }} resolved
 */
function check(mode, resolved) {
  const url = resolved.url.toLowerCase()
  if (mode === "broken") return url === entry ? { url: broken, shortCircuit: true } : resolved
  if (folders.some(folder => url.startsWith(folder)) && !own.includes(url) && !(mode === "inner" && url === entry)) {
    const error = /** @type {Error & { code?: string, url?: string }} */ (new Error(`Cannot find module '${resolved.url}': the fork's folders are removed (addons/atelier/scripts/without-addons.mjs)`))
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
