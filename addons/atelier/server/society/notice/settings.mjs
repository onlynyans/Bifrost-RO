// @ts-check
// Atelier (spec 02, "Settings"; Being noticed): Being noticed's settings, kept under `noticed` in the society's
// settings.json beside Town talk's and Being understood's (../settings.mjs reads the file and hands this section
// here). Phase 2f has one: the switch, off by default. Sitting together (2g) and remembered greetings (2h) add theirs
// when they are built, so the page never shows a switch that does nothing (the lead's decision, 2026-12-17). Every
// value is checked: a missing section gives the default, a wrong value gives the default, and an unknown key is named
// and left out. It must not read files or reach into bots.

/** @typedef {{ on: boolean }} Noticed */

/** The defaults: Being noticed is off. @type {Readonly<Noticed>} */
export const noticedDefaults = Object.freeze({ on: false })

/**
 * Checks the `noticed` section of the settings file.
 * @param {unknown} raw
 * @returns {{ settings: Noticed, problems: string[] }}
 */
export function checkNoticed(raw) {
  /** @type {Noticed} */
  const settings = { ...noticedDefaults }
  /** @type {string[]} */
  const problems = []
  if (raw === undefined) return { settings, problems }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { settings, problems: ["noticed is a map of settings; using the defaults"] }
  for (const [key, value] of Object.entries(raw)) {
    if (key === "on") {
      if (typeof value === "boolean") settings.on = value
      else problems.push(`noticed.on is true or false; using ${noticedDefaults.on}`)
    } else problems.push(`unknown setting noticed.${key}`)
  }
  return { settings, problems }
}
