// @ts-check
// Bifrost fork, living world (spec 01, "Overheard in town"): the observer, one of the two modules allowed to touch
// bots (perform.mjs, in phase 1d, is the other). It turns what a bot is and sees into plain data for the engine:
// where it stands, its facts, whether it is busy or free, and the players within hearing. It installs the wrapper
// round each bot's `say`, which asks the engine what to say and then speaks through the upstream's own `say`. And
// it notes when a bot hands a finished quest in, which his life memories can't tell from a quest just taken.
//
// It reads only public fields of his Bot (server/bots.mjs), and the seam tests fail when a rebase renames one. It
// must not make a bot do anything but say the line it was about to say, or a card's line in its place; it must not
// decide what is said (swap.mjs does), keep a bot's values past the moment, or let an error out into his code.
import { levelOf } from "../../bots/builds.mjs"
import { giverOf, questDone, questFailed } from "../../bots/quests.mjs"
import { listenerKey } from "./pace.mjs"

/**
 * @typedef {import("./facts.mjs").Cell} Cell
 * @typedef {{ key: string, id: number, name: string, at: Cell }} Player  a player character a bot sees
 * @typedef {(text: string, look: (reach: number) => import("./swap.mjs").Look) => string | undefined} Decide
 * @typedef {{ original: (text: string) => unknown, wrapper: (text: string) => unknown, questDoneAt?: number, done: Map<number, boolean> }} Notes
 */

/**
 * The observer of one bot process.
 * @param {object} world  what the upstream's `runBots` shares
 * @param {any[]} world.bots  his list of signed-in bots, which grows as they join
 * @param {Set<string>} world.humanMaps  the maps with a player on them (his `refreshHumanMaps`)
 * @param {Set<string>} world.names  every roster bot's character name, which tells bots from players
 */
export function createObserver({ bots, humanMaps, names }) {
  /** What the layer keeps about each wrapped bot. @type {Map<any, Notes>} */
  const wrapped = new Map()
  /** How many of `bots` were looked at; the list only grows. */
  let next = 0

  /**
   * Where a bot is now. Its `position` is where its walk ends, so a walking bot is placed part-way along the
   * straight line of its walk, as his private `#livePosition` does from the same public fields.
   * @param {any} bot
   * @param {number} now
   * @returns {Cell | undefined}
   */
  function cellOf(bot, now) {
    const { walkFrom, walkTo, walkStart, walkEnd, position } = bot
    if (!walkFrom || !walkTo || now >= walkEnd || walkEnd <= walkStart) return position ? { x: position.x, y: position.y } : undefined
    const part = Math.max(0, Math.min(1, (now - walkStart) / (walkEnd - walkStart)))
    return { x: Math.round(walkFrom.x + (walkTo.x - walkFrom.x) * part), y: Math.round(walkFrom.y + (walkTo.y - walkFrom.y) * part) }
  }

  /**
   * Whether a bot is busy (spec 01: "Busy bots don't speak"): dead, in an NPC dialog, in a party, at a stall, on
   * an errand, under a guild's order, or signed out.
   * @param {any} bot
   */
  const busy = bot => Boolean(bot.dead || bot.busyDialog || bot.party || bot.marketOpen || bot.errand || bot.guildOrder || bot.session?.idle)

  /**
   * Whether the director may cast a bot (spec 01, "The director"): not busy, not a hired companion, not on a trip
   * to another town, standing or sitting still, and not a battleground bot.
   * @param {any} bot
   * @param {number} now
   */
  const free = (bot, now) => !busy(bot) && !bot.companion && !bot.worldExplore && now >= (bot.walkEnd ?? 0) && bot.plan?.role !== "battleground"

  /**
   * The players a bot sees, as his `refreshHumanMaps` finds them: units of kind 0 that are neither the bot itself
   * nor a name on the roster. With `at` and `reach`, only those in the square `reach` cells round `at`, which is
   * who hears a line said there (rAthena's clif_send, AREA_CHAT_WOC).
   * @param {any} bot
   * @param {Cell} [at]
   * @param {number} [reach]
   * @returns {Player[]}
   */
  function playersSeen(bot, at, reach = 0) {
    /** @type {Player[]} */
    const found = []
    for (const unit of bot.units.values()) {
      if (unit.kind !== 0 || unit.id === bot.accountId || !unit.name || names.has(unit.name)) continue
      const cell = unit.position ?? unit.to
      if (!cell) continue
      if (at && (Math.abs(cell.x - at.x) > reach || Math.abs(cell.y - at.y) > reach)) continue
      found.push({ key: listenerKey(unit.id, unit.name), id: unit.id, name: unit.name, at: { x: cell.x, y: cell.y } })
    }
    return found
  }

  /**
   * A bot at the moment it speaks, as plain data.
   * @param {any} bot
   * @param {Notes} notes
   * @param {number} reach  how far its line is heard; 0 to leave the players out
   * @returns {import("./swap.mjs").Look}
   */
  function look(bot, notes, reach) {
    const now = Date.now()
    const at = cellOf(bot, now)
    const plan = bot.plan
    return {
      username: plan.username, name: plan.name, map: bot.map, at, busy: busy(bot),
      view: {
        username: plan.username, job: plan.job, role: plan.role, level: levelOf(plan), sitting: bot.sitting === true, map: bot.map,
        home: plan.home?.map, life: bot.life, questDoneAt: notes.questDoneAt,
      },
      // Not asked of his `humanMaps`: that set is up to 3 seconds behind a player who has just arrived.
      listeners: reach > 0 && at ? playersSeen(bot, at, reach) : [],
    }
  }

  /**
   * Wraps one bot's `say`. The wrapper is the bot's own property, over the method of his class, so every
   * `this.say(...)` in his code comes through it; what it says goes through the method it captured, so nothing the
   * fork says comes through the wrapper again. On any error it says his text unchanged.
   * @param {any} bot
   * @param {Decide} decide
   * @param {(where: string, error: unknown) => void} fault
   */
  function wrap(bot, decide, fault) {
    if (wrapped.has(bot) || bot.plan?.role === "battleground" || typeof bot.say !== "function") return false
    const original = bot.say
    /** @type {Notes} */
    const notes = { original, wrapper: original, done: new Map() }
    notes.wrapper = function say(/** @type {string} */ text) {
      let line = /** @type {string | undefined} */ (text)
      try {
        line = decide(text, reach => look(bot, notes, reach))
      } catch (error) {
        line = text
        try {
          fault("the say wrapper", error)
        } catch {}
      }
      return line === undefined ? undefined : original.call(bot, line)
    }
    bot.say = notes.wrapper
    wrapped.set(bot, notes)
    return true
  }

  return {
    /**
     * Wraps the bots that joined since the last look: they sign in over several minutes with no event to say so.
     * @param {Decide} decide
     * @param {(where: string, error: unknown) => void} fault
     * @returns {number} how many were wrapped
     */
    wrapNew(decide, fault) {
      let added = 0
      if (next > bots.length) next = 0
      for (; next < bots.length; next++) if (wrap(bots[next], decide, fault)) added++
      return added
    },
    /** Gives every bot its own `say` back. */
    unwrap() {
      for (const [bot, notes] of wrapped) if (bot.say === notes.wrapper) delete bot.say
      wrapped.clear()
      next = 0
    },
    /** How many bots are wrapped. */
    count: () => wrapped.size,
    /**
     * Notes the quests handed in since the last look: a quest whose kills were all counted has left the bot's
     * Quest Log. One whose giver's favor was spoiled meanwhile (Myu's Wild Roses) only left it, as his own hand-in
     * tells them apart (`questFailed`). A signed-out bot is skipped, since its Quest Log is sent again on sign-in.
     * @param {number} now  wall clock, ms, the clock his life memories use
     */
    noteQuests(now) {
      for (const [bot, notes] of wrapped) {
        const log = bot.questLog
        if (!log || (!log.size && !notes.done.size) || bot.session?.idle) continue
        for (const [id, spoiled] of notes.done) {
          if (log.has(id)) continue
          notes.done.delete(id)
          if (!spoiled) notes.questDoneAt = now
        }
        for (const [id, entry] of log) {
          // The cheap test first: most quests in a log are still being hunted, and his `giverOf` searches his table.
          if (!questDone(entry)) continue
          const giver = giverOf(id)
          if (giver?.fail !== id) notes.done.set(id, Boolean(giver && questFailed(giver, log)))
        }
      }
    },
    /**
     * The players on each map that has one, from one pass over the bots on his `humanMaps`. That set also holds
     * maps where a bot's party has a player in it, so a map can come back with nobody on it.
     * @returns {Map<string, Map<string, Player>>}
     */
    players() {
      /** @type {Map<string, Map<string, Player>>} */
      const found = new Map()
      for (const bot of bots) {
        if (!bot.map || !humanMaps.has(bot.map) || bot.session?.idle) continue
        let here = found.get(bot.map)
        if (!here) found.set(bot.map, (here = new Map()))
        for (const player of playersSeen(bot)) here.set(player.key, player)
      }
      return found
    },
    /** For the director (phase 1d): a bot's place and whether it may be cast. @param {any} bot @param {number} now */
    standing: (bot, now) => ({ at: cellOf(bot, now), busy: busy(bot), free: free(bot, now) }),
  }
}
