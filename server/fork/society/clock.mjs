// @ts-check
// Bifrost fork, living world (spec 01, "Heard memory and play time"): play time, the host's running time, which
// heard memory and the pace count in (CONVENTIONS, "Named clocks"). Each step adds the wall time that passed since
// the last one, at most 10 seconds, so a sleeping PC, a paused process or a clock set forward doesn't count, and a
// clock set back adds nothing. It goes to and from plain JSON for the store (clock.json). It must not read a clock
// or touch files: callers pass the wall time, and index.mjs saves it.

/** The longest one step may add, ms (spec 01: "at most 10 seconds per step"). */
export const longestStep = 10000

/** @typedef {{ version: 1, playTime: number }} ClockJson */

/**
 * Play time, carried on from what was saved.
 * @param {unknown} saved  what `toJSON` gave on an earlier run; anything else starts play time at 0
 * @param {number} wallNow  wall clock, ms
 */
export function createClock(saved, wallNow) {
  const kept = /** @type {Partial<ClockJson> | undefined} */ (saved)
  const earlier = kept?.playTime
  let play = kept?.version === 1 && typeof earlier === "number" && Number.isFinite(earlier) && earlier >= 0 ? earlier : 0
  let last = wallNow
  return {
    /**
     * Adds the wall time passed since the last step, capped, and returns play time.
     * @param {number} now  wall clock, ms
     */
    step(now) {
      const passed = now - last
      last = now
      if (passed > 0) play += Math.min(passed, longestStep)
      return play
    },
    /** Play time as of the last step, ms. */
    now() {
      return play
    },
    /** @returns {ClockJson} */
    toJSON() {
      return { version: 1, playTime: Math.round(play) }
    },
  }
}
