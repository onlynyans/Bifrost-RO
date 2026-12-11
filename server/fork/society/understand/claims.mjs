// @ts-check
// Bifrost fork, living world (spec 02, "Limits on answers", "In memory only" and "Faults"): who answers which
// message, and how much one player is answered. Every bot that hears a public or party message reaches the hook;
// the first takes a pending claim keyed by the raw text before matching, decides once, and the others read what it
// decided. A whisper reaches one bot and takes no shared claim. The per-player budget counts every answer the slice
// gives that player once, keyed by character name, from every bot; a bot that said "not now" to a buff request is
// silent to the same player's next request for 30 seconds; the flood rule answers a player once in 4 seconds per
// bot and the same question in 30 seconds once more with "I just told you"; public answers come at most one per map
// in 2 seconds; the whisper hint comes at most once per player and bot in 10 minutes. All of it is kept in memory on
// the wall clock, capped, and starts empty when the bot process restarts. It must not reach into bots, read files or
// read a clock: the time is passed in.

/** How long a claim on a message lasts, ms: a crowd hears a message within this. */
export const claimFor = 3000
/** A player's messages to one bot are answered at most this often, ms. */
export const floodGap = 4000
/** The same question again within this long gets "I just told you" once, ms. */
export const repeatWindow = 30000
/** One public answer per map in this long, ms. */
export const mapGap = 2000
/** One whisper hint per player and bot in this long, ms. */
export const hintGap = 10 * 60000
/** The most players the limits keep: past it, the least recent go first. */
export const playersMost = 500

/**
 * @typedef {"pending" | "taken" | "declined" | "failed"} ClaimState  failed: the matcher threw while it was pending
 * @typedef {{ state: ClaimState, at: number, answerer?: string }} Claim
 * @typedef {{ minute: number[], hour: number[], seen: number }} Spend
 * @typedef {{ at: number, question: string, toldYou: boolean }} Last
 */

export function createClaims() {
  /** @type {Map<string, Claim>} */
  const claims = new Map()
  /** Lines sent to each player, by character name. @type {Map<string, Spend>} */
  const spent = new Map()
  /** The last answer to each player from each bot, by "player\nbot". @type {Map<string, Last>} */
  const last = new Map()
  /** The last public answer on each map. @type {Map<string, number>} */
  const mapAt = new Map()
  /** The last whisper hint to each player from each bot. @type {Map<string, number>} */
  const hinted = new Map()
  /** The last "not now" to a buff request, to each player from each bot. @type {Map<string, number>} */
  const notNow = new Map()

  /** @param {string} player @param {string} bot */
  const pair = (player, bot) => `${player}\n${bot}`

  return {
    /**
     * The claim on a public or party message: the one there is, or a new pending one when none is fresh (and then
     * this bot decides). Public claims are keyed by map, speaker and text; party claims by the party's name.
     * @param {string} key
     * @param {number} now
     * @returns {{ first: boolean, claim: Claim }}
     */
    claim(key, now) {
      const found = claims.get(key)
      if (found && now - found.at < claimFor) return { first: false, claim: found }
      /** @type {Claim} */
      const claim = { state: "pending", at: now }
      claims.set(key, claim)
      return { first: true, claim }
    },
    /** How many answers the budget still allows a player now. @param {string} player @param {number} now @param {{ perMinute: number, perHour: number }} limits */
    room(player, now, limits) {
      const spend = spent.get(player)
      if (!spend) return limits.perMinute
      const minute = spend.minute.filter(at => now - at < 60000).length
      const hour = spend.hour.filter(at => now - at < 3600000).length
      return Math.max(0, Math.min(limits.perMinute - minute, limits.perHour - hour))
    },
    /**
     * Counts one answer to a player, however many messages it has: "I just told you", the busy line and the hint
     * count the same as any other answer (the lead's decision on 2b).
     * @param {string} player @param {number} now
     */
    spend(player, now) {
      let spend = spent.get(player)
      if (!spend) spent.set(player, (spend = { minute: [], hour: [], seen: now }))
      spend.seen = now
      spend.minute.push(now)
      spend.hour.push(now)
    },
    /**
     * The flood rule for one player and bot: "ok", "wait" (answered under 4 seconds ago), "toldYou" (the same
     * question within 30 seconds, said once) or "quiet" (the same question again after "I just told you").
     * @param {string} player @param {string} bot @param {string} question @param {number} now
     * @returns {"ok" | "wait" | "toldYou" | "quiet"}
     */
    flood(player, bot, question, now) {
      const found = last.get(pair(player, bot))
      if (!found) return "ok"
      if (now - found.at < floodGap) return "wait"
      if (found.question === question && now - found.at < repeatWindow) return found.toldYou ? "quiet" : "toldYou"
      return "ok"
    },
    /** Notes an answer to a player from a bot. @param {string} player @param {string} bot @param {string} question @param {number} now @param {boolean} [toldYou] */
    answered(player, bot, question, now, toldYou = false) {
      const key = pair(player, bot)
      const found = last.get(key)
      last.set(key, toldYou && found ? { ...found, toldYou: true, at: now } : { at: now, question, toldYou: false })
    },
    /**
     * Takes back the note of an answer that never arrived (his send threw and the fallback asked "what was that?"),
     * so the player's repeat is answered, not met with "I just told you" (the checker's review of 2b).
     * @param {string} player @param {string} bot
     */
    unanswered: (player, bot) => void last.delete(pair(player, bot)),
    /** Whether a public answer may go on this map now. @param {string} map @param {number} now */
    mapFree: (map, now) => now - (mapAt.get(map) ?? -Infinity) >= mapGap,
    /** Notes a public answer on a map. @param {string} map @param {number} now */
    mapUsed: (map, now) => void mapAt.set(map, now),
    /** Whether the whisper hint may go to this player from this bot. @param {string} player @param {string} bot @param {number} now */
    hintFree: (player, bot, now) => now - (hinted.get(pair(player, bot)) ?? -Infinity) >= hintGap,
    /** @param {string} player @param {string} bot @param {number} now */
    hintUsed: (player, bot, now) => void hinted.set(pair(player, bot), now),
    /** Whether this bot may say "not now" to this player's buff request: not within 30 seconds of the last. @param {string} player @param {string} bot @param {number} now */
    notNowFree: (player, bot, now) => now - (notNow.get(pair(player, bot)) ?? -Infinity) >= repeatWindow,
    /** @param {string} player @param {string} bot @param {number} now */
    notNowUsed: (player, bot, now) => void notNow.set(pair(player, bot), now),
    /**
     * Forgets what is past its time, and the least recent players past the cap: every 10 seconds.
     * @param {number} now
     */
    prune(now) {
      for (const [key, claim] of claims) if (now - claim.at >= claimFor) claims.delete(key)
      for (const [key, at] of mapAt) if (now - at >= mapGap) mapAt.delete(key)
      for (const [key, found] of last) if (now - found.at >= repeatWindow) last.delete(key)
      for (const [key, at] of hinted) if (now - at >= hintGap) hinted.delete(key)
      for (const [key, at] of notNow) if (now - at >= repeatWindow) notNow.delete(key)
      for (const [player, spend] of spent) {
        spend.minute = spend.minute.filter(at => now - at < 60000)
        spend.hour = spend.hour.filter(at => now - at < 3600000)
        if (!spend.hour.length) spent.delete(player)
      }
      if (spent.size > playersMost) {
        const oldest = [...spent].sort((a, b) => a[1].seen - b[1].seen).slice(0, spent.size - playersMost)
        for (const [player] of oldest) spent.delete(player)
      }
    },
    /** Sizes, for the page and the tests. */
    sizes: () => ({ claims: claims.size, players: spent.size, pairs: last.size, maps: mapAt.size, hints: hinted.size, notNow: notNow.size }),
  }
}
