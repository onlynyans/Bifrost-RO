// @ts-check
// Bifrost fork, living world (spec 01, "The director"; the cast-anyone-in-town spec, phase 0): counts what kind of
// bot stands in a town at a time, and how long each kind stays, from the observer's plain views. A bot's kind says
// what it is doing there (observe.mjs `kindOf`): in its town routine, a visitor on a tour, resting, a hunter idling,
// travelling through, on an errand, walking, a vendor, in a party, a companion. The director samples each town with a
// player on it on its tick, and the sums go out with its tally, so the host's page and a test-world run can say how
// many bots the director may not cast today and why. A stay is unbroken time in one kind, which every stroll breaks;
// a span is how long a bot was seen on one tour or one rest, whatever it did meanwhile. It changes nothing a bot does. It must not reach into bots,
// read a clock or files: the views and the time come in.

/**
 * @typedef {{ username: string, at: import("./facts.mjs").Cell, kind?: string, spell?: { what: string, until: number } }} Counted
 * @typedef {{ samples: number, onMap: Record<string, number>, inHearing: Record<string, number> }} MapCount  sums over
 *   the samples: divide by `samples` for the bots of each kind on the map, and within hearing of a player, at a time
 * @typedef {{ count: number, ms: number, longest: number }} Stay  the stays of one kind that have ended
 */

/** A map not looked at for this long has a gap in its count: what its bots were doing before is forgotten, not carried over. */
export const gapMost = 10000

export function createCensus() {
  /** When each map was last looked at. @type {Map<string, number>} */
  const lastLook = new Map()
  /** @type {Map<string, MapCount>} */
  const maps = new Map()
  /** What each bot on a sampled map is doing now, and since when. @type {Map<string, Map<string, { kind: string, since: number }>>} */
  const doing = new Map()
  /** @type {Record<string, Stay>} */
  const stays = {}
  /** The tour or rest each bot on a sampled map is on, when it was first seen on it and when last. @type {Map<string, Map<string, { what: string, until: number, from: number, to: number }>>} */
  const spells = new Map()
  /** How long bots were seen on a tour or a rest that has ended, by which. @type {Record<string, Stay>} */
  const spans = {}
  const spanned = (/** @type {{ what: string, from: number, to: number }} */ spell) => {
    const span = (spans[spell.what] ??= { count: 0, ms: 0, longest: 0 })
    span.count++
    span.ms += spell.to - spell.from
    if (spell.to - spell.from > span.longest) span.longest = spell.to - spell.from
  }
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
      // After a gap (the player left the map, or Town talk was off) a stay or a span is not counted across it.
      if (now - (lastLook.get(map) ?? -Infinity) > gapMost) {
        doing.delete(map)
        spells.delete(map)
      }
      lastLook.set(map, now)
      const before = doing.get(map) ?? new Map()
      /** @type {Map<string, { kind: string, since: number }>} */
      const after = new Map()
      const ears = [...players]
      const onSpell = spells.get(map) ?? new Map()
      /** @type {typeof onSpell} */
      const stillOn = new Map()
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
        const spell = onSpell.get(one.username)
        if (one.spell && spell && spell.what === one.spell.what && spell.until === one.spell.until) stillOn.set(one.username, Object.assign(spell, { to: now }))
        else {
          if (spell) spanned(spell)
          if (one.spell) stillOn.set(one.username, { what: one.spell.what, until: one.spell.until, from: now, to: now })
        }
        onSpell.delete(one.username)
      }
      // Whoever is left was here at the last look and isn't now.
      for (const was of before.values()) ended(was.kind, now - was.since)
      doing.set(map, after)
      for (const spell of onSpell.values()) spanned(spell)
      spells.set(map, stillOn)
    },
    /** The sums so far, by map, and the stays and spans that have ended. What is still going on is not in it. */
    tally: () => ({ maps: Object.fromEntries([...maps].map(([map, count]) => [map, { samples: count.samples, onMap: { ...count.onMap }, inHearing: { ...count.inHearing } }])), stays: structuredClone(stays), spans: structuredClone(spans) }),
  }
}
