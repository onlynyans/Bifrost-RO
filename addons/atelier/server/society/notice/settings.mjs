// @ts-check
// Atelier (spec 02, "Settings"; Being noticed): Being noticed's settings, kept under `noticed` in the society's
// settings.json beside Town talk's and Being understood's (../settings.mjs reads the file and hands this section
// here): the switch, off by default, and sitting together (phase 2g), on by default and applying only while Being
// noticed is on (spec 02, "Settings"). Remembered greetings (2h) add theirs when built, so the page never shows a
// switch that does nothing (the lead's decision, 2026-12-17). Every
// value is checked: a missing section gives the default, a wrong value gives the default, and an unknown key is named
// and left out. It must not read files or reach into bots.

/** @typedef {{ on: boolean, sitting: boolean }} Noticed */

/** The defaults: Being noticed is off; sitting together is on, for when it is. @type {Readonly<Noticed>} */
export const noticedDefaults = Object.freeze({ on: false, sitting: true })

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
    if (key === "on" || key === "sitting") {
      if (typeof value === "boolean") settings[key] = value
      else problems.push(`noticed.${key} is true or false; using ${noticedDefaults[key]}`)
    } else problems.push(`unknown setting noticed.${key}`)
  }
  return { settings, problems }
}
