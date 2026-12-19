// @ts-check
// Atelier (spec 02, "Settings"): Being understood's settings, kept under `understood` in the
// society's settings.json beside Town talk's (../settings.mjs reads the file and hands this section here). Every
// value is checked: a missing section gives the defaults, a value out of range gives that setting's default, and an
// unknown key is named and left out. Being understood is off by default; with it off, every hook in the owner's chat
// handlers returns false and his code runs as before. It must not read files or reach into bots.

/**
 * @typedef {object} Understood
 * @property {boolean} on  the switch
 * @property {boolean} crowd  answer a question put to the crowd in public (places and buffs)
 * @property {number} requestsPer10Minutes  accepted buff requests per player in 10 minutes (phase 2c)
 * @property {number} perMinute  answers the slice gives one player in a minute, from every bot and of every kind; an
 *   answer of two or three messages counts once (the lead's decision on 2b)
 * @property {number} perHour  and in an hour
 * @property {number} spReserve  the share of its SP a bot keeps for itself (phase 2c)
 * @property {boolean} hint  the whisper hint when a whisper isn't understood and his code would say nothing
 * @property {boolean} playUnreviewed  whether answer cards nobody has read yet may play; on only in the test world
 * @property {boolean} links  whether the gear a bot names in an answer is sent as the original client's item link, so a
 *   player can click it (links.mjs); with it off the answers are words alone, as before
 * @property {boolean} greetings  Atelier's change to Bifrost's behaviour (greetings, 2026-12-18): a player's greeting is
 *   answered by the bot it names, or the nearest free bot, in public, party chat and whispers (greet.mjs); with it off
 *   his `socialReply` answers greetings as before. On by default: the host's choice, 2026-12-18
 */

/** The defaults (spec 02, "Settings"). @type {Readonly<Understood>} */
export const understoodDefaults = Object.freeze({
  on: false,
  crowd: true,
  requestsPer10Minutes: 6,
  perMinute: 10,
  perHour: 120,
  spReserve: 0.25,
  hint: true,
  playUnreviewed: false,
  links: true,
  greetings: true,
})

/** What each number may be: lowest, highest, and whether it is whole. */
const ranges = /** @type {const} */ ({
  requestsPer10Minutes: [1, 60, true],
  perMinute: [1, 60, true],
  perHour: [1, 600, true],
  spReserve: [0, 0.9, false],
})

/**
 * Checks the `understood` section of the settings file.
 * @param {unknown} raw
 * @returns {{ settings: Understood, problems: string[] }}
 */
export function checkUnderstood(raw) {
  /** @type {Understood} */
  const settings = { ...understoodDefaults }
  /** @type {string[]} */
  const problems = []
  if (raw === undefined) return { settings, problems }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { settings, problems: ["understood is a map of settings; using the defaults"] }
  for (const [key, value] of Object.entries(raw)) {
    if (key === "on" || key === "crowd" || key === "hint" || key === "playUnreviewed" || key === "links" || key === "greetings") {
      if (typeof value === "boolean") settings[key] = value
      else problems.push(`understood.${key} is true or false; using ${understoodDefaults[key]}`)
    } else if (Object.hasOwn(ranges, key)) {
      const name = /** @type {keyof typeof ranges} */ (key)
      const [low, high, whole] = ranges[name]
      if (typeof value === "number" && value >= low && value <= high && (!whole || Number.isInteger(value))) settings[name] = value
      else problems.push(`understood.${key} is ${whole ? "a whole number" : "a number"} from ${low} to ${high}; using ${understoodDefaults[name]}`)
    } else problems.push(`unknown setting understood.${key}`)
  }
  return { settings, problems }
}
