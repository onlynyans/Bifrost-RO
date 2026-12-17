// @ts-check
// Atelier (spec 01, "The performer"): the performer, the second of the two modules allowed to
// touch bots (observe.mjs is the other). It makes a bot face a cell, emote and speak (and, for Being noticed, sit
// down and stand up with `session.sit`), through the upstream's own
// public functions: `session.turn` with his `facingDirection`, `session.emote` with his `emotes`, and the `say` the
// wrapper captured, so nothing the fork says passes through the wrapper again. It holds a cast bot in place for the
// length of its exchange, and it listens on a cast bot, through his `waiters`, for what must end an exchange.
//
// The hold is one own property on the bot, `townTalkHold`: the wall-clock time it ends. One marked line in his town
// routine (`#soloTick` in server/bots.mjs) waits while that time lies ahead. Because it is a time and never a flag,
// a hold ends by itself, 12 seconds after it was set at the latest, whatever becomes of the layer.
//
// Being understood (spec 02) speaks through it too: an answer is whispered with his session's `whisper`, said in a
// party with his `partySay`, or said aloud through the captured `say`; that slice makes a performer of its own, so
// its faults are counted apart from Town talk's.
//
// It must not decide anything: who speaks, what and when is the director's (director.mjs, play.mjs). It reads
// nothing but what it needs to act, keeps no bot past a call except the listeners it was asked to set, and lets no
// error out into his code: every function here catches, reports and answers false.
import { emotes } from "../../../../server/bots/builds.mjs"
import { facingDirection } from "../../../../server/bots/navigation.mjs"
import { holdLimit } from "./script.mjs"

export { holdLimit }
/** A player speaking publicly this close to a cast bot ends its exchange: his `#onPublicChat` answers within 7 cells. */
export const replyReach = 7
/** Why a listener ended an exchange. */
export const interruptions = Object.freeze(["partyInvite", "trade", "whisper", "attack", "mapChange", "death", "playerSpoke"])

/**
 * What an event means for a cast bot's exchange, or undefined when it means nothing. Each is told the way his
 * `#event` tells it (server/bots.mjs): a party invite; a trade request (he declines one unless it is the bot's
 * hirer's, and a bot someone wants to trade with is not left held); a whisper that isn't a roster bot's; an attack whose target
 * is the bot and whose source isn't; `map` and `changeMap`; a `vanish` of the bot itself with reason 1, which is a
 * death; and public chat from a player within his reply reach.
 * @param {any} bot
 * @param {any} event
 * @param {Set<string>} names  the roster's character names
 * @returns {string | undefined}
 */
function meaningOf(bot, event, names) {
  switch (event?.type) {
    case "partyInvite": return "partyInvite"
    case "tradeRequest": return "trade"
    case "whisper": return names.has(event.from) ? undefined : "whisper"
    case "attack": return event.target === bot.accountId && event.source !== bot.accountId ? "attack" : undefined
    case "map":
    case "changeMap": return "mapChange"
    case "vanish": return event.id === bot.accountId && event.reason === 1 ? "death" : undefined
    case "chat": {
      if (event.self) return undefined
      const speaker = bot.units?.get(event.id)
      if (!speaker || speaker.kind !== 0 || names.has(speaker.name) || !bot.position || !speaker.position) return undefined
      const away = Math.max(Math.abs(speaker.position.x - bot.position.x), Math.abs(speaker.position.y - bot.position.y))
      return away <= replyReach ? "playerSpoke" : undefined
    }
  }
  return undefined
}

/**
 * The performer of one bot process.
 * @param {object} world
 * @param {(username: string) => { bot: any, say: (text: string) => unknown } | undefined} world.actor  the observer's: the bot behind a username and its own `say`
 * @param {Set<string>} world.names  every roster bot's character name, which tells bots from players
 * @param {(where: string, error: unknown) => void} [world.fault]  counts an error
 */
export function createPerformer({ actor, names, fault = () => {} }) {
  /**
   * Runs one act on the bot behind `username`: false when the bot is gone or signed out, or when the act throws.
   * @param {string} username
   * @param {string} what
   * @param {(bot: any, say: (text: string) => unknown) => void} act
   * @param {boolean} [always]  also on a signed-out bot: lifting a hold must never be skipped
   */
  function through(username, what, act, always = false) {
    try {
      const found = actor(username)
      if (!found || (found.bot.session?.idle && !always)) return false
      act(found.bot, found.say)
      return true
    } catch (error) {
      try {
        fault(`the performer (${what})`, error)
      } catch {}
      return false
    }
  }

  return {
    /**
     * Says one message as the bot, through the `say` of his class.
     * @param {string} username
     * @param {string} text
     */
    say: (username, text) => through(username, "say", (bot, say) => void say.call(bot, text)),
    /**
     * Whispers one message from the bot to a player, through his session (Being understood, spec 02).
     * @param {string} username
     * @param {string} to  the player's character name
     * @param {string} text
     */
    whisper: (username, to, text) => through(username, "whisper", bot => void bot.session.whisper(to, text)),
    /**
     * Says one message in the bot's party chat, through his own `partySay` (Being understood, spec 02).
     * @param {string} username
     * @param {string} text
     */
    partySay: (username, text) => through(username, "partySay", bot => void bot.partySay(text)),
    /**
     * Turns the bot to face a cell, as his `#face` does; standing on that cell, it keeps its direction.
     * @param {string} username
     * @param {import("./facts.mjs").Cell} cell
     */
    face: (username, cell) => through(username, "face", bot => {
      const from = bot.position
      if (!from || (from.x === cell.x && from.y === cell.y)) return
      bot.session.turn(facingDirection(from, cell))
    }),
    /**
     * Shows one of his emotes over the bot, by its name in his `emotes`.
     * @param {string} username
     * @param {string} emote
     */
    emote: (username, emote) => through(username, "emote", bot => {
      if (!Object.hasOwn(emotes, emote)) throw new Error(`unknown emote ${emote}`)
      bot.session.emote(/** @type {Record<string, number>} */ (emotes)[emote])
    }),
    /**
     * Sits the bot down or stands it up, through his session's `sit`, as his own code does (Being noticed's sitting
     * together, spec 02 phase 2g).
     * @param {string} username
     * @param {boolean} sitting
     */
    sit: (username, sitting) => through(username, "sit", bot => void bot.session.sit(sitting)),
    /**
     * Holds the bot in place for `ms`, 12 seconds at most: its town routine waits, while its fighting, errands and
     * party behaviour go on as before.
     * @param {string} username
     * @param {number} ms
     */
    hold: (username, ms) => through(username, "hold", bot => {
      bot.townTalkHold = Date.now() + Math.max(0, Math.min(holdLimit, ms))
    }),
    /** Ends the bot's hold now. @param {string} username */
    release: username => through(username, "release", bot => {
      bot.townTalkHold = 0
    }, true),
    /**
     * Listens on the bot until the returned function is called: `ended` hears why its exchange must end, once for
     * each event that says so. The listener sits in his `waiters`, which `#event` calls with no catch of its own,
     * so it catches everything itself.
     * @param {string} username
     * @param {(reason: string) => void} ended
     * @returns {() => void} takes the listener off again
     */
    watch(username, ended) {
      /** @type {(() => void) | undefined} */
      let off
      through(username, "watch", bot => {
        const listen = (/** @type {any} */ event) => {
          try {
            const reason = meaningOf(bot, event, names)
            if (reason) ended(reason)
          } catch (error) {
            try {
              fault("an exchange's listener", error)
            } catch {}
          }
        }
        bot.waiters.push(listen)
        off = () => {
          try {
            // His `until` replaces the list instead of changing it, so the listener is taken off the same way.
            bot.waiters = bot.waiters.filter((/** @type {unknown} */ item) => item !== listen)
          } catch {}
        }
      })
      return () => off?.()
    },
  }
}
