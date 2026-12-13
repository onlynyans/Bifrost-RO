// @ts-check
// Bifrost fork, living world (spec 01, "The out-of-place fix" and "Town talk"): what becomes of a line a bot is
// about to say. The observer's wrapper round each bot's `say` asks here, with the line and a plain view of the
// speaker, and says what comes back through the upstream's own `say`, or nothing.
//
// - A line that isn't one of the upstream's idle or errand lines passes as it is: greetings, replies, party and
//   quest lines. That costs one lookup.
// - With Town talk off, and anywhere outside a town with a fact sheet, his idle or errand line passes too, unless
//   the always-on fix (fix.mjs) finds its place doesn't fit. That is the whole of the off state.
// - With Town talk on, on a map with no player, his idle or errand line is dropped on every map, towns and fields
//   alike, and isn't noted, so that map's feed stays quiet (the host, 2026-12-12, IDEA-001). His other lines pass.
// - With Town talk on, in a town, his idle or errand line is replaced by a fitting card for the same moment. It is
//   dropped when the speaker is busy or in the middle of an exchange, when a player within hearing isn't due a
//   line yet (errand lines too, since 2026-12-12: the host's "never more often than every N seconds" covers them),
//   and when no card fits; his own text is never said there. A card's line may be a
//   thought of up to three messages: the first is said in his line's place, and the rest are handed on to be said
//   after it (play.mjs).
//
// Every line is noted for the talk log. It must not reach into bots, read a clock or touch files: the view, the
// times and the state all come in from index.mjs, which also catches whatever this throws and says his text.
import { errandPools } from "./cards.mjs"
import { chooseCard, countFitting } from "./choose.mjs"
import { districtAt, placeFacts, speakerFacts } from "./facts.mjs"
import { pickVariant, voiceIn, voicesOf } from "./lines.mjs"
import { gapFor, isDue } from "./pace.mjs"
import { gapAfter } from "./script.mjs"

/**
 * The speaker at the moment it speaks, as the observer sees it: plain data, never a bot.
 * @typedef {object} Look
 * @property {string} username
 * @property {string} name  its character name
 * @property {string} map
 * @property {import("./facts.mjs").Cell | undefined} at  where it is now, a walking bot part-way along its walk
 * @property {boolean} busy  dead, in a party, in an NPC dialog, at a stall, on an errand or signed out
 * @property {import("./facts.mjs").SpeakerView} view
 * @property {{ key: string, at: import("./facts.mjs").Cell }[]} listeners  the players within hearing
 * @property {boolean} peopled  whether a player is on the speaker's map, as far as the observer knows
 *
 * What the layer is doing right now; index.mjs rebuilds it when settings or content change.
 * @typedef {object} State
 * @property {import("./cards.mjs").Content} content
 * @property {ReturnType<typeof import("./fix.mjs").createFix>} fix
 * @property {boolean} on  Town talk plays: the switch is on, the content is good, and the layer hasn't switched itself off
 * @property {boolean} logging  whether lines are noted; off without the lock and once the layer switched itself off
 * @property {number} hearing  how far chat is heard, in cells each way
 * @property {number} window  the no-repeat window, ms
 * @property {number | undefined} fixedGap  the host's fixed gap, ms, or undefined to match the writing
 * @property {number} [shortest]  matching the writing, the shortest gap a listener has, ms (`paceDefaults.shortest` when left out)
 * @property {boolean} playUnreviewed
 * @property {ReadonlySet<string>} struck  the ids of the cards the host struck, which are never chosen
 * @property {number} exchangeShare  the share of the director's moments that are two-bot exchanges
 * @property {number} askedShare  how often a line is asked about when a bot that can ask stands near
 * @property {import("./lines.mjs").Names} names
 * @property {import("./facts.mjs").WorldFacts} world  the War of Emperium's facts now (siege.mjs)
 * @property {{ day?: string, last?: string, hour?: string }} siege  its slots now
 *
 * @typedef {object} SwapDeps
 * @property {() => State} state
 * @property {(text: string) => { kind: string, pool?: string }} kindOf  what a line that isn't idle or errand is
 * @property {ReturnType<typeof import("./pace.mjs").createHeard>} heard
 * @property {{ note(line: import("./log.mjs").Line): void }} log
 * @property {(name: string, text: string) => boolean} fits  whether the game's chat packet takes the line
 * @property {() => number} playNow  play time, ms
 * @property {() => number} wallNow  wall clock, ms
 * @property {() => number} [random]
 * @property {(listener: string) => number | undefined} [gapOf]  the director's gap for a listener it has met, ms
 * @property {(username: string) => boolean} [speaking]  whether the bot is in the middle of an exchange or a solo thought
 * @property {(username: string, now: number) => void} [spoke]  told when a bot says a card's line, for the director's 40 seconds between fork lines
 * @property {(playing: import("./play.mjs").Playing) => boolean} [follow]  says the further messages of a thought after its first
 */

const escaped = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Tells his other lines apart, for the talk log, from his live `lines` (server/bots/social.mjs): a line of his
 * `greetings` pool is a greeting, and anything else is "other", with its pool when it has one. A line in no pool
 * is a reply to a player (his `socialReply`, or an AI's, which can echo the player's words) or one of the lines
 * his code builds in place, such as a story quest's progress; the wrapper can't tell those apart, so the log keeps
 * neither's text. His pools mark what they fill in with %s, %n and the like.
 * @param {Record<string, unknown>} lines
 * @returns {(text: string) => { kind: string, pool?: string }}
 */
export function speechKinds(lines) {
  /** @type {Map<string, string>} */
  const fixed = new Map()
  /** @type {[string, RegExp][]} */
  const filled = []
  for (const [pool, list] of Object.entries(lines)) {
    for (const text of Array.isArray(list) ? list : [list]) {
      if (typeof text !== "string") continue
      if (!/%[a-z]/.test(text)) fixed.set(text, pool)
      else filled.push([pool, new RegExp(`^${text.split(/%[a-z]/).map(escaped).join(".+")}$`, "s")])
    }
  }
  return text => {
    const pool = fixed.get(text) ?? filled.find(([, pattern]) => pattern.test(text))?.[0]
    return { kind: pool === "greetings" ? "greeting" : "other", pool }
  }
}

/**
 * Players this many cells past hearing count as listeners too. A walking bot or player is placed by a straight
 * line along its walk, which can be a cell or two off; counting someone who didn't quite hear a line only keeps a
 * card from them for the window, while missing someone who did would let it repeat.
 */
export const hearingMargin = 2

/** @param {SwapDeps} deps */
export function createSwap({ state, kindOf, heard, log, fits, playNow, wallNow, random = Math.random, gapOf, speaking, spoke, follow }) {
  const tally = {
    /** His other lines, passed as they are. */
    other: 0,
    /** His idle and errand lines where only the fix applies: kept, and dropped as out of place. */
    kept: 0, outOfPlace: 0,
    /** Town talk: lines swapped for a card, and dropped for each reason. */
    swapped: 0, notDue: 0, nothingFit: 0, busy: 0, tooLong: 0, inExchange: 0,
    /** With Town talk on, his idle and errand lines dropped on a map with no player, and not noted. */
    noPlayer: 0,
    /** Each of his place-bound lines: where it was kept and where it was dropped, by map. */
    placeBound: /** @type {Record<string, { kept: Record<string, number>, dropped: Record<string, number> }>} */ ({}),
  }
  /**
   * @param {string} text
   * @param {string} map
   * @param {boolean} keep
   */
  const countPlaceBound = (text, map, keep) => {
    const entry = (tally.placeBound[text] ??= { kept: {}, dropped: {} })
    const side = keep ? entry.kept : entry.dropped
    side[map] = (side[map] ?? 0) + 1
  }
  /**
   * What to say in place of `text`: the same text, a card's line, or undefined for nothing.
   * @param {string} text  what the upstream's code is about to say
   * @param {(reach: number) => Look} look  the speaker, with the players within `reach` cells; asked only when needed
   * @returns {string | undefined}
   */
  function decide(text, look) {
    const current = state()
    const pool = current.fix.poolOf(text)
    if (!pool && !current.logging) return text
    const seen = look(current.logging || current.on ? current.hearing + hearingMargin : 0)
    const { content } = current
    const town = content.places.towns.has(seen.map)
    /** @param {Partial<import("./log.mjs").Line> & { kind: string }} line */
    const note = line => {
      if (!current.logging) return
      log.note({
        at: wallNow(), play: playNow(), map: seen.map, x: seen.at?.x, y: seen.at?.y, username: seen.username, name: seen.name, heard: seen.listeners.length,
        district: town && seen.at ? districtAt(content.places, seen.map, seen.at)?.name : undefined, ...line,
      })
    }
    if (!pool) {
      tally.other++
      note(kindOf(text))
      return text
    }
    const moment = /** @type {Record<string, string>} */ (errandPools)[pool] ?? "idle"
    const kind = moment === "idle" ? "idle" : "errand"
    // A bot with no map at all is between maps: nothing can be judged, so his line passes, as it always has.
    if (!seen.map) return text
    // Nobody hears a line on a map with no player, so with Town talk on nothing is said there and nothing is noted.
    // Asked before the bot's cell, so a bot whose position isn't known yet is silent on an empty map too.
    if (current.on && !seen.peopled) {
      tally.noPlayer++
      return undefined
    }
    // A bot with a map but no cell yet can't be placed: his line passes.
    if (!seen.at) return text
    if (!current.on || !town) {
      const verdict = current.fix.check(text, seen.map, seen.at)
      if (verdict.card?.place.length) countPlaceBound(text, seen.map, verdict.keep)
      if (verdict.keep) tally.kept++
      else tally.outOfPlace++
      note({ kind, pool, moment, card: verdict.card?.id, text, dropped: verdict.keep ? undefined : "place" })
      return verdict.keep ? text : undefined
    }
    /** @param {"busy" | "notDue" | "nothingFit" | "tooLong" | "inExchange"} reason @param {import("./log.mjs").Line["why"]} [why] */
    const drop = (reason, why) => {
      tally[reason]++
      note({ kind, pool, moment, dropped: reason, why })
      return undefined
    }
    if (kind === "idle" && seen.busy) return drop("busy")
    // A bot in the middle of an exchange, or of a thought of several messages, says nothing of its own between them.
    const midway = speaking?.(seen.username) === true
    if (kind === "idle" && midway) return drop("inExchange")
    const now = playNow()
    // Every listener within hearing must be due, for an errand line as for an idle one: the host's shortest gap is
    // "never more often than every N seconds" (IDEA-002), and a bot leaving on an errand may leave without a word.
    for (const listener of seen.listeners) {
      // The director's gap counts the cards a free bot near the listener can say. A listener it hasn't met yet (it
      // looks every 2 seconds) gets the count by place alone, and so does one where its count found nothing: this
      // speaker may stand a few cells past the bots it counted and still be heard, and Town talk must never leave
      // a spot quieter than the upstream's own bots would.
      const directed = gapOf?.(listener.key)
      const gap = directed !== undefined && Number.isFinite(directed) ? directed
        : gapFor(countFitting(content, placeFacts(content.places, seen.map, listener.at, current.hearing, current.world), { playUnreviewed: current.playUnreviewed, struck: current.struck, moments: ["idle"] }),
          { window: current.window, fixedGap: current.fixedGap, shortest: current.shortest })
      if (!isDue(heard.lastLine(listener.key), now, gap)) return drop("notDue")
    }
    const facts = speakerFacts(seen.view, wallNow())
    const fill = { town: seen.map, district: districtAt(content.places, seen.map, seen.at)?.name, cast: { a: seen.name }, names: current.names, siege: current.siege, features: content.places.towns.get(seen.map)?.featureIds, voices: { a: voicesOf(facts) } }
    const choice = chooseCard(content, moment, {
      place: placeFacts(content.places, seen.map, seen.at, 0, current.world), cast: { a: { facts, at: seen.at } },
      listeners: seen.listeners.map(listener => listener.key), heard, now, window: current.window, playUnreviewed: current.playUnreviewed,
      struck: current.struck, fill, random,
    })
    if (!choice) return drop("nothingFit", { candidates: 0 })
    const { card } = choice
    const picked = pickVariant(card.beats[0], fill, random)
    const messages = picked?.messages
    const voice = voiceIn(fill.voices.a)
    // The content checks keep every message within the game's limit beside the longest name, so this only catches
    // an install whose own names for things run very long.
    if (!messages?.length || messages.some(line => !fits(seen.name, line))) return drop("tooLong", choice.why)
    for (const listener of seen.listeners) heard.record(listener.key, card.id, now)
    tally.swapped++
    spoke?.(seen.username, now)
    note({ kind: "card", moment, card: card.id, beat: 0, part: messages.length > 1 ? 0 : undefined, text: messages[0], why: choice.why, voice, own: picked?.own })
    if (messages.length > 1 && !midway && follow) {
      let at = 0
      const steps = messages.map((text, index) => ({ at: index ? (at += gapAfter(messages[index - 1].length)) : 0, who: "a", beat: 0, message: index, messages: messages.length, text, voice, own: picked?.own }))
      follow({ kind: "solo", card, moment, map: seen.map, cast: { a: { username: seen.username, name: seen.name } }, script: { steps, length: at }, from: 1, since: now })
    }
    return messages[0]
  }
  return { decide, tally: () => structuredClone(tally) }
}
