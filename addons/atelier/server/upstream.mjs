// @ts-check
// Atelier: the one module through which the owner's files reach the fork's names, town layout, roster and item
// text. Each of his files loads it with one line, a top-level `await import(...)` that gives `undefined` when the fork
// is gone or does not load, and every hook in his code then gives his own value (CONVENTIONS §1, "The fork is an
// add-on"). Because every hook imports this same module, the fork is either all there or all gone in a process.
//
// Two rules keep that safe:
// - Nothing this module imports, directly or further down, is outside addons/atelier/server/ (only node: builtins). His
//   modules wait on this import while they load, so a fork module that imported one of his would never finish
//   loading. addons/atelier/test/upstream.test.mjs walks the imports and fails if one ever does.
// - The hooks that run while his modules load (`whileLoading`) catch a fault: they log one line, give his value, and
//   switch their part of the fork off for the rest of the process. A part is the roster (names, towns, layout, the
//   bot limit), the city districts, or the item text, so a fault in one never leaves the others half applied. The
//   hooks that run while a roster is planned (`whilePlanning`) are not caught: a fallback in the middle of
//   `planRoster` would save a roster half planned by the fork and half by the owner. They give `undefined` (his
//   value at the call site) once their part is off.
import { localeDir, keptTranslation, withAtelierItemTranslations } from "./locale/items.mjs"
import { fitIdentities, fitIdentity, newBotName, sexFor, takeName, withAtelierNames } from "./names.mjs"
import { fitSavedBots, maxBots } from "./roster.mjs"
import { atelierHomeLayout, homeScore, roleFor, withAtelierDistricts, withAtelierTowns } from "./towns.mjs"

/** Which parts of the fork are on in this process. */
const on = { roster: true, districts: true, items: true }

/**
 * A hook that runs while the owner's modules load: on a fault it logs one line, switches `part` off, and gives
 * `fallback`'s value, his own.
 * @param {keyof typeof on} part
 * @param {(...args: any[]) => any} hook
 * @param {(...args: any[]) => any} fallback
 * @returns {(...args: any[]) => any}
 */
function whileLoading(part, hook, fallback) {
  return (...args) => {
    if (!on[part]) return fallback(...args)
    try {
      return hook(...args)
    } catch (error) {
      on[part] = false
      console.warn(`Atelier: ${hook.name} failed (${error?.message ?? error}), so the fork's ${part} is off until the next start and the owner's own is used.`)
      return fallback(...args)
    }
  }
}

/**
 * A hook that runs while a roster is planned or the item text is read: as the fork's own while `part` is on,
 * `undefined` (his value at the call site) once it is off.
 * @param {keyof typeof on} part
 * @param {(...args: any[]) => any} hook
 * @returns {(...args: any[]) => any}
 */
function whilePlanning(part, hook) {
  return (...args) => (on[part] ? hook(...args) : undefined)
}

/** What the owner's files call. Each call site gives his own value when this is `undefined` or returns `undefined`. */
export const hooks = Object.freeze({
  // server/bots/world.mjs, while it loads.
  withAtelierNames: whileLoading("roster", withAtelierNames, list => list),
  withAtelierTowns: whileLoading("roster", withAtelierTowns, zones => zones),
  atelierHomeLayout: whileLoading("roster", atelierHomeLayout, () => undefined),
  // server/bots/scale.mjs, while it loads: the most world bots a host may run.
  get maxBots() {
    return on.roster ? maxBots : undefined
  },
  // server/bots/cities.mjs, while it loads.
  withAtelierDistricts: whileLoading("districts", withAtelierDistricts, () => undefined),
  // server/locale/item-translations.mjs, while it loads.
  withAtelierItemTranslations: whileLoading("items", withAtelierItemTranslations, () => undefined),
  // server/locale/build.mjs, while it loads: the folder its fingerprint adds.
  get localeDir() {
    return on.items ? localeDir : undefined
  },
  // While a roster is planned (server/bots/world.mjs placeHome, server/bots/builds.mjs).
  homeScore: whilePlanning("roster", homeScore),
  fitSavedBots: whilePlanning("roster", fitSavedBots),
  newBotName: whilePlanning("roster", newBotName),
  roleFor: whilePlanning("roster", roleFor),
  sexFor: whilePlanning("roster", sexFor),
  takeName: whilePlanning("roster", takeName),
  fitIdentity: whilePlanning("roster", fitIdentity),
  // server/bots.mjs, before bots are provisioned.
  fitIdentities: whilePlanning("roster", fitIdentities),
  // server/locale/items.mjs readItemInfo. Its call site asks `items` first, because `undefined` from it means "keep
  // the installed line", not "use his".
  keptTranslation: whilePlanning("items", keptTranslation),
  get items() {
    return on.items
  },
})
