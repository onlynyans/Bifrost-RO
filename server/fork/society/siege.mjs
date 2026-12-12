// @ts-check
// Bifrost fork, living world (spec 01, "The siege day is a slot"): the War of Emperium's weekly schedule, and what a
// line may say about it. A written line never names a siege day or hour; it uses {siege.day}, {siege.last} or
// {siege.hour}, filled here from the schedule, and a card may ask for the facts siege.on, siege.today and
// siege.yesterday. The schedule is rAthena's own unless the host's Town talk settings give another. Times are read
// on the game server's clock, in its time zone (a setting, UTC by default: the game server's image sets none). It
// reads plain values and the time it is given, never a clock, and must not reach into bots.
//
// What it can't see: a practice War of Emperium the host starts from the admin page (Bifrost's own,
// rathena/npc/bifrost_spectate.txt). The game tells only the host process whether one is on, so siege.on holds
// during the weekly hours alone until the host process passes that on (`practiceUntil` below).

/**
 * rAthena's weekly War of Emperium, both editions, as the build pinned in rathena/Dockerfile loads them
 * (npc/scripts_guild.conf, imported by npc/pre-re/scripts_main.conf; Bifrost leaves both as they are):
 * - the first (npc/guild/agit_controller.txt, lines 36-47): Tuesday and Thursday 21:00 to 23:00, Saturday 16:00 to
 *   18:00;
 * - the second (npc/guild2/agit_start_se.txt): Tuesday and Thursday 18:00 to 21:00, Saturday 21:00 to 23:00.
 * On Tuesday and Thursday the two run back to back, so a player sees one siege from six to eleven; parseSchedule
 * joins windows that touch.
 */
export const rathenaSchedule = "tuesday 18-21, tuesday 21-23, thursday 18-21, thursday 21-23, saturday 16-18, saturday 21-23"

export const weekdays = Object.freeze(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"])
const dayNames = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"])
/** An hour the way people say it: "nine", not "21:00" or "9 pm" (spec 01). */
const hourWords = Object.freeze(["twelve", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"])

/** The longest each siege slot can be filled, for the length check: "Wednesday" and "eleven". */
export const siegeSlotLongest = Object.freeze({
  "siege.day": Math.max(...dayNames.map(name => name.length)),
  "siege.last": Math.max(...dayNames.map(name => name.length)),
  "siege.hour": Math.max(...hourWords.map(word => word.length)),
})

/** @typedef {{ day: number, start: number, end: number }} Window  a weekday (0 is Sunday) and whole hours, end after start */

/**
 * Reads a schedule written the way the setting holds it: windows separated by commas, each a weekday and its hours,
 * "tuesday 21-23". "none" is a host with no weekly siege. Returns the windows, or a problem in words.
 * @param {unknown} text
 * @returns {{ windows: Window[] } | { problem: string }}
 */
export function parseSchedule(text) {
  if (typeof text !== "string") return { problem: "siegeSchedule is text, such as \"tuesday 21-23, saturday 16-18\", or none" }
  if (text.trim().toLowerCase() === "none") return { windows: [] }
  /** @type {Window[]} */
  const windows = []
  for (const part of text.split(",")) {
    const found = /^\s*([a-z]+)\s+(\d{1,2})\s*-\s*(\d{1,2})\s*$/i.exec(part)
    const day = found ? weekdays.indexOf(found[1].toLowerCase()) : -1
    const start = found ? Number(found[2]) : NaN
    const end = found ? Number(found[3]) : NaN
    if (day < 0 || !(start >= 0 && start <= 23) || !(end >= 1 && end <= 24) || end <= start) {
      return { problem: `siegeSchedule: "${part.trim()}" is not a weekday and its hours, such as "tuesday 21-23"` }
    }
    windows.push({ day, start, end })
  }
  if (!windows.length) return { problem: "siegeSchedule names no siege; write none for a host without one" }
  // Windows on one day that touch or overlap are one siege, as a player sees it.
  windows.sort((one, other) => one.day - other.day || one.start - other.start)
  /** @type {Window[]} */
  const joined = []
  for (const window of windows) {
    const last = joined[joined.length - 1]
    if (last && last.day === window.day && window.start <= last.end) last.end = Math.max(last.end, window.end)
    else joined.push({ ...window })
  }
  return { windows: joined }
}

/** Whether a time zone is one this Node knows. @param {unknown} zone */
export function knownZone(zone) {
  if (typeof zone !== "string" || !zone) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** @type {Map<string, Intl.DateTimeFormat>} */
const formats = new Map()
/**
 * The weekday and hour of `at` on the game server's clock.
 * @param {number} at  ms
 * @param {string} zone
 */
function clockAt(at, zone) {
  let format = formats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", hour: "numeric", hourCycle: "h23" })
    formats.set(zone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(new Date(at)).map(part => [part.type, part.value]))
  return { day: weekdays.indexOf(parts.weekday.toLowerCase()), hour: Number(parts.hour) % 24 }
}

/**
 * The siege facts and slot fills at one moment.
 * @typedef {object} Siege
 * @property {{ "siege.on": boolean, "siege.today": boolean, "siege.yesterday": boolean, "siege.endedToday": boolean }} facts
 * @property {{ day?: string, last?: string, hour?: string }} fill  undefined where a host has no weekly siege
 */

/**
 * Where `at` stands against the weekly schedule. Hours are whole, so the moment is looked at by the hour: a siege
 * running now is one whose window holds this hour. `{siege.day}` is the day of the next siege to start and
 * `{siege.last}` the day of the most recent one that has ended, and neither is filled when that day is today: "see
 * you on Tuesday" said on a Tuesday is false. A card that speaks of today asks for `siege.today` or
 * `siege.endedToday` instead (the lead's review of phase 1e). `{siege.hour}` is when the next one starts. A practice
 * siege sets `siege.on` only.
 * @param {readonly Window[]} windows
 * @param {string} zone  the game server's time zone
 * @param {number} at  wall clock, ms
 * @param {number} [practiceUntil]  wall clock, ms: the end of a practice siege the host started, if one is on
 * @returns {Siege}
 */
export function siegeAt(windows, zone, at, practiceUntil = 0) {
  const now = clockAt(at, zone)
  const hourOfWeek = now.day * 24 + now.hour
  const week = 7 * 24
  let on = practiceUntil > at
  let today = false
  let yesterday = false
  let endedToday = false
  /** @type {Window | undefined} */
  let next
  let nextIn = Infinity
  /** @type {Window | undefined} */
  let last
  let lastAgo = Infinity
  for (const window of windows) {
    const start = window.day * 24 + window.start
    const end = window.day * 24 + window.end
    if (hourOfWeek >= start && hourOfWeek < end) on = true
    if (window.day === now.day && now.hour < window.start) today = true
    if (window.day === (now.day + 6) % 7) yesterday = true
    if (window.day === now.day && now.hour >= window.end) endedToday = true
    const until = (start - hourOfWeek + week) % week || week
    if (until < nextIn) [next, nextIn] = [window, until]
    const since = (hourOfWeek - end + week) % week
    if (since < lastAgo) [last, lastAgo] = [window, since]
  }
  return {
    facts: { "siege.on": on, "siege.today": today, "siege.yesterday": yesterday, "siege.endedToday": endedToday },
    fill: next && last ? {
      ...(next.day === now.day ? {} : { day: dayNames[next.day] }),
      // Withheld on its own weekday even when it was a week ago: with one siege a week, "the last one was on
      // Saturday" said on a Saturday is false until that day's siege is over, and odd after (the 1e merge review, D5).
      ...(last.day === now.day ? {} : { last: dayNames[last.day] }),
      hour: hourWords[next.start % 12],
    } : {},
  }
}
