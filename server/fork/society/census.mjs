// @ts-check
// Bifrost fork, living world (spec 01, "The director"; the cast-anyone-in-town spec, phase 0): counts what kind of
// bot stands in a town at a time, and how long each kind stays, from the observer's plain views. A bot's kind says
// what it is doing there (observe.mjs `kindOf`): in its town routine, a visitor on a tour, resting, a hunter idling,
// travelling through, on an errand, walking, a vendor, in a party, a companion. The director samples each town with a
// player on it on its tick, and the sums go out with its tally, so the host's page and a test-world run can say how
// many bots the director may not cast today and why. It changes nothing a bot does. It must not reach into bots,
// read a clock or files: the views and the time come in.

/**
 * @typedef {{ username: string, at: import("./facts.mjs").Cell, kind?: string }} Counted
 * @typedef {{ samples: number, onMap: Record<string, number>, inHearing: Record<string, number> }} MapCount  sums over
 *   the samples: divide by `samples` for the bots of each kind on the map, and within hearing of a player, at a time
 * @typedef {{ count: number, ms: number, longest: number }} Stay  the stays of one kind that have ended
 */

export function createCensus() {
  /** @type {Map<string, MapCount>} */
  const maps = new Map()
  /** What each bot on a sampled map is doing now, and since when. @type {Map<string, Map<string, { kind: string, since: number }>>} */
  const doing = new Map()
  /** @type {Record<string, Stay>} */
  const stays = {}
  const ended = (/** @type {string} */ kind, /** @type {number} */ ms) => {
    const stay = (stays[kind] ??= { count: 0, ms: 0, longest: 0 })
    stay.count++
    stay.ms += ms
    if (ms > stay.longest) stay.longest = ms
  }
  return {
    /**
     * One look at one town: every bot on it by kind, and those within hearing of a player. A bot whose kind changed,
     * or that left the map, has ended a stay.
     * @param {string} map
     * @param {readonly Counted[]} speakers
     * @param {Iterable<{ at: import("./facts.mjs").Cell }>} players
     * @param {number} hearing
     * @param {number} now  play time, ms
     */
    sample(map, speakers, players, hearing, now) {
      let count = maps.get(map)
      if (!count) maps.set(map, (count = { samples: 0, onMap: {}, inHearing: {} }))
      count.samples++
      const before = doing.get(map) ?? new Map()
      /** @type {Map<string, { kind: string, since: number }>} */
      const after = new Map()
      const ears = [...players]
      for (const one of speakers) {
        const kind = one.kind ?? "unknown"
        count.onMap[kind] = (count.onMap[kind] ?? 0) + 1
        for (const player of ears) {
          if (Math.max(Math.abs(player.at.x - one.at.x), Math.abs(player.at.y - one.at.y)) > hearing) continue
          count.inHearing[kind] = (count.inHearing[kind] ?? 0) + 1
          break
        }
        const was = before.get(one.username)
        if (was && was.kind === kind) after.set(one.username, was)
        else {
          if (was) ended(was.kind, now - was.since)
          after.set(one.username, { kind, since: now })
        }
        before.delete(one.username)
      }
      // Whoever is left was here at the last look and isn't now.
      for (const was of before.values()) ended(was.kind, now - was.since)
      doing.set(map, after)
    },
    /** The sums so far, by map, and the stays that have ended, by kind. Stays still going on are not in it. */
    tally: () => ({ maps: Object.fromEntries([...maps].map(([map, count]) => [map, { samples: count.samples, onMap: { ...count.onMap }, inHearing: { ...count.inHearing } }])), stays: structuredClone(stays) }),
  }
}
