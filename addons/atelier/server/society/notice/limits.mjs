// @ts-check
// Atelier (spec 02, "Keeping it from fawning, and from every bot reacting at once"; Being noticed, phase 2f): the
// limits on noticing, all on the wall clock and empty after a restart of the bot process. One claim per event, so
// many bots seeing one level up decide once; per bot and player, how often each kind of reaction may come; per
// player, one noticing line every 2 minutes from every bot together; an emote burst gets nothing until it stops; and
// casts from one player on one bot within 6 seconds are one event. Players are keyed by character name, as Being
// understood's budget keys them. It reads no clock (every call is given the time) and reaches into no bot.

/** The limits, ms (spec 02). A class change is always congratulated: it is rare. */
export const caps = Object.freeze({
  /** Per bot and player. */
  thanks: 10 * 60000,
  level: 30 * 60000,
  /** Sitting together (phase 2g). */
  sit: 30 * 60000,
  job: 0,
  emote: 2 * 60000,
  /** Per player, from every bot: one noticing line. */
  line: 2 * 60000,
  /** More than this many emotes from one player within `spamWindow` gets no reaction until they stop. */
  spamCount: 3,
  spamWindow: 10000,
  /** How long a claim on an event is kept. */
  claimFor: 3000,
  /** Casts from one player on one bot within this long are one event. */
  burst: 6000,
})
/** The most players the limits keep; past it, the oldest are forgotten first. */
export const playersMost = 500

/** @typedef {"thanks" | "level" | "job" | "emote" | "sit"} Kind */

export function createLimits() {
  /** Claims on events, by key, until when. @type {Map<string, number>} */
  const claims = new Map()
  /** The last reaction of a kind from a bot to a player: `kind|bot|player`. @type {Map<string, number>} */
  const pairs = new Map()
  /** The last noticing line any bot said to a player. @type {Map<string, number>} */
  const lines = new Map()
  /** A player's recent emotes. @type {Map<string, number[]>} */
  const emotes = new Map()
  /** Each emote already counted, and whether it was part of a burst. @type {Map<string, { until: number, bursting: boolean }>} */
  const emoteKeys = new Map()
  /** The last cast from a player on a bot: `bot|player`. @type {Map<string, number>} */
  const casts = new Map()

  /** Keeps a players' map under its cap, forgetting the entry set longest ago. @param {Map<string, any>} map */
  const capped = map => {
    while (map.size > playersMost * 4) map.delete(/** @type {string} */ (map.keys().next().value))
  }
  /** Sets a key anew, so the map keeps its order by time. @param {Map<string, any>} map @param {string} key @param {any} value */
  const renew = (map, key, value) => {
    map.delete(key)
    map.set(key, value)
    capped(map)
  }

  return {
    /**
     * Claims an event: true for the first to see it, false for every other bot that saw it.
     * @param {string} key
     * @param {number} now
     */
    claim(key, now) {
      const until = claims.get(key)
      if (until !== undefined && until > now) return false
      renew(claims, key, now + caps.claimFor)
      return true
    },
    /**
     * Whether a bot may react to a player in this way now.
     * @param {Kind} kind
     * @param {string} bot  its username
     * @param {string} player
     * @param {number} now
     */
    pairFree(kind, bot, player, now) {
      const last = pairs.get(`${kind}|${bot}|${player}`)
      return last === undefined || now - last >= caps[kind]
    },
    /** @param {Kind} kind @param {string} bot @param {string} player @param {number} now */
    pairUsed(kind, bot, player, now) {
      renew(pairs, `${kind}|${bot}|${player}`, now)
    },
    /** Whether any bot may say a noticing line to a player now. @param {string} player @param {number} now */
    lineFree(player, now) {
      const last = lines.get(player)
      return last === undefined || now - last >= caps.line
    },
    /** @param {string} player @param {number} now */
    lineUsed(player, now) {
      renew(lines, player, now)
    },
    /**
     * Notes an emote from a player, once however many bots saw it (`key` names the emote), and says whether they are
     * bursting: more than `spamCount` within `spamWindow`, this one included.
     * @param {string} player
     * @param {string} key
     * @param {number} now
     */
    emoteSeen(player, key, now) {
      const known = emoteKeys.get(key)
      if (known && known.until > now) return known.bursting
      const recent = (emotes.get(player) ?? []).filter(at => now - at < caps.spamWindow)
      recent.push(now)
      renew(emotes, player, recent.slice(-(caps.spamCount + 2)))
      const bursting = recent.length > caps.spamCount
      renew(emoteKeys, key, { until: now + caps.claimFor, bursting })
      return bursting
    },
    /**
     * Notes a cast from a player on a bot and says whether it is part of a burst already seen: one event.
     * @param {string} bot
     * @param {string} player
     * @param {number} now
     */
    inBurst(bot, player, now) {
      const key = `${bot}|${player}`
      const last = casts.get(key)
      renew(casts, key, now)
      return last !== undefined && now - last < caps.burst
    },
    /** Forgets what is past its time. @param {number} now */
    prune(now) {
      for (const [key, until] of claims) if (until <= now) claims.delete(key)
      const longest = Math.max(caps.thanks, caps.level, caps.emote, caps.sit)
      for (const [key, at] of pairs) if (now - at >= longest) pairs.delete(key)
      for (const [key, at] of lines) if (now - at >= caps.line) lines.delete(key)
      for (const [key, kept] of emoteKeys) if (kept.until <= now) emoteKeys.delete(key)
      for (const [key, list] of emotes) if (!list.some(at => now - at < caps.spamWindow)) emotes.delete(key)
      for (const [key, at] of casts) if (now - at >= caps.burst) casts.delete(key)
    },
    /** How much each map holds, for the status. */
    sizes: () => ({ claims: claims.size, pairs: pairs.size, lines: lines.size, emotes: emotes.size, casts: casts.size }),
  }
}
