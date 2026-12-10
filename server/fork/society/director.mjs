// @ts-check
// Bifrost fork, living world (spec 01, "The director"): adds lines and two-bot exchanges near players. Every 2
// seconds it looks at the maps with a player on them, towns with a fact sheet only, through the observer's plain
// views. For each listener who is due a line it picks, in this order: the moment (a solo line or an exchange), the
// speaker, for an exchange the nearest free partner, and then the card. That order never looks at pairs of bots.
//
// It adds a line only when a listener is due and no line came: a line of the upstream's that was swapped for a card
// has already been heard, and then the listener isn't due. It takes no turns from the upstream's chat pacer. A bot
// says a fork line at most once every 40 seconds outside an exchange. A player who hasn't moved for 15 minutes
// isn't a listener here, though the upstream's own lines still play round them. After "nothing fit" a listener
// waits one full gap.
//
// It also keeps the pace (spec 01, "The pace"): a listener's gap follows the cards a free bot near them can say,
// counted again every half minute. Exchanges are cast from bots sitting or standing still in their town routine,
// sitters first, and played by play.mjs. It must not reach into bots or act on them (the observer and the performer
// do), read a clock, or set a timer of its own.
import { chooseCard, countSayable } from "./choose.mjs"
import { districtAt, placeFacts, speakerFacts } from "./facts.mjs"
import { gapFor, isDue } from "./pace.mjs"
import { partnerReach } from "./schema.mjs"
import { scriptOf } from "./script.mjs"

/** How often the director looks, ms (spec 01, "The director"). */
export const tickEvery = 2000
/** A player who hasn't moved for this long, in play time, isn't a listener for the director. */
export const stillFor = 15 * 60000
/** A bot says a fork line at most once in this long outside an exchange, play time. */
export const forkGap = 40000
/** The speaker is picked at random among this many of the nearest free bots. */
export const nearestFew = 5
/** A listener's count of sayable cards is kept this long, or until they walk this many cells. */
export const paceKept = 30000
export const paceCells = 4
/** A listener nobody has seen for this long is forgotten. */
const forgetAfter = 20 * 60000

/**
 * @typedef {import("./observe.mjs").Stand} Stand
 * @typedef {import("./observe.mjs").Player} Player
 * @typedef {import("./facts.mjs").Cell} Cell
 * @typedef {object} Ears  what the director keeps about one player
 * @property {Cell} at
 * @property {number} movedAt  play time they last changed cell
 * @property {number} seenAt
 * @property {number} retryAt  after "nothing fit": no new try before this
 * @property {{ gap: number, fitting: number | undefined, at: Cell, when: number, state: unknown } | undefined} pace
 *
 * @typedef {object} DirectorDeps
 * @property {{ scenes(now: number): Map<string, import("./observe.mjs").Scene>, view(username: string): import("./facts.mjs").SpeakerView | undefined }} observer
 * @property {{ speaking(username: string): boolean, start(playing: import("./play.mjs").Playing): boolean }} stage
 * @property {() => import("./swap.mjs").State} state
 * @property {ReturnType<typeof import("./pace.mjs").createHeard>} heard
 * @property {{ note(line: import("./log.mjs").Line): void }} log
 * @property {(name: string, text: string) => boolean} fits
 * @property {() => number} playNow
 * @property {() => number} wallNow
 * @property {number} hearingMargin  cells past hearing that still count as listening (swap.mjs)
 * @property {() => number} [random]
 */

const cells = (/** @type {Cell} */ one, /** @type {Cell} */ other) => Math.max(Math.abs(one.x - other.x), Math.abs(one.y - other.y))

/** @param {DirectorDeps} deps */
export function createDirector({ observer, stage, state, heard, log, fits, playNow, wallNow, hearingMargin, random = Math.random }) {
  /** @type {Map<string, Ears>} */
  const ears = new Map()
  /** When each bot last said a fork line outside an exchange, or ended one, in play time. @type {Map<string, number>} */
  const lastFork = new Map()
  const tally = { ticks: 0, maps: 0, listeners: 0, still: 0, solo: 0, exchanges: 0, nothingFit: 0, notDue: 0, noSpeaker: 0, tooLong: 0 }

  /**
   * The gap of one listener, counted again when it is old, when they have walked on, or when settings or content
   * changed. With a fixed gap nothing is counted.
   * @param {Ears} listener
   * @param {Stand[]} speakers  the bots on the listener's map
   * @param {string} map
   * @param {import("./swap.mjs").State} current
   * @param {number} now
   * @param {number} wall
   */
  function paceOf(listener, speakers, map, current, now, wall) {
    const kept = listener.pace
    if (kept && kept.state === current && now - kept.when < paceKept && cells(kept.at, listener.at) < paceCells) return kept
    /** @type {number | undefined} */
    let fitting
    if (!current.fixedGap) {
      const near = speakers.filter(who => who.free && cells(who.at, listener.at) <= current.hearing - 1)
      fitting = countSayable(current.content, near.map(who => {
        const view = observer.view(who.username)
        return {
          place: placeFacts(current.content.places, map, who.at), facts: view ? speakerFacts(view, wall) : {},
          paired: who.settled && near.some(other => other !== who && other.settled && cells(other.at, who.at) <= partnerReach),
        }
      }), current)
    }
    return (listener.pace = { gap: gapFor(fitting ?? 0, { window: current.window, fixedGap: current.fixedGap }), fitting, at: listener.at, when: now, state: current })
  }

  /** Whether a bot may be given a line now: free, not in the middle of one, and past its 40 seconds. @param {Stand} who @param {number} now */
  const ready = (who, now) => who.free && !stage.speaking(who.username) && now - (lastFork.get(who.username) ?? -Infinity) >= forkGap

  /**
   * One moment for one due listener: the moment, the speaker, the partner, the card.
   * @param {Player} player
   * @param {Ears} listener
   * @param {import("./observe.mjs").Scene} scene
   * @param {string} map
   * @param {import("./swap.mjs").State} current
   * @param {number} now
   * @param {number} wall
   */
  function moment(player, listener, scene, map, current, now, wall) {
    const { content, hearing } = current
    const byDistance = (/** @type {Stand} */ one, /** @type {Stand} */ other) => cells(one.at, player.at) - cells(other.at, player.at)
    const candidates = scene.speakers.filter(who => ready(who, now) && cells(who.at, player.at) <= hearing - 1).sort(byDistance)
    if (!candidates.length) return void tally.noSpeaker++
    // 1. The moment: an exchange for the host's share of moments, when two bots stand close enough.
    /** @type {Stand | undefined} */
    let a
    /** @type {Stand | undefined} */
    let b
    if (random() < current.exchangeShare) {
      // 2. The speaker of an exchange: one the hold reaches, sitters first, among the nearest few.
      const settled = candidates.filter(who => who.settled).sort((one, other) => Number(other.sitting) - Number(one.sitting) || byDistance(one, other)).slice(0, nearestFew * 2)
      const first = Math.floor(random() * Math.min(nearestFew, settled.length))
      for (let turn = 0; turn < settled.length && !b; turn++) {
        const speaker = settled[(first + turn) % settled.length]
        // 3. The partner: the nearest free one within reach of the speaker and within hearing of the listener, sitters first.
        for (const other of scene.speakers) {
          if (other === speaker || !other.settled || !ready(other, now) || cells(other.at, speaker.at) > partnerReach || cells(other.at, player.at) > hearing) continue
          if (!b || Number(other.sitting) - Number(b.sitting) > 0 || (other.sitting === b.sitting && cells(other.at, speaker.at) < cells(b.at, speaker.at))) b = other
        }
        if (b) a = speaker
      }
    }
    // 2. The speaker of a solo line: at random among the nearest few.
    if (!a) a = candidates[Math.floor(random() * Math.min(nearestFew, candidates.length))]
    // A moment needs every listener within hearing of its speakers to be due.
    const reach = hearing + hearingMargin
    const hears = (/** @type {Stand | undefined} */ who) => [...scene.players.values()].filter(other => who && cells(other.at, who.at) <= reach)
    const aloneWith = hears(a)
    const present = b ? [...new Set([...aloneWith, ...hears(b)])] : aloneWith
    for (const other of present) {
      const known = ears.get(other.key)
      if (known && !isDue(heard.lastLine(other.key), now, paceOf(known, scene.speakers, map, current, now, wall).gap)) return void tally.notDue++
    }
    // 4. The card.
    const view = observer.view(a.username)
    if (!view) return void tally.noSpeaker++
    const place = placeFacts(content.places, map, a.at)
    const first = { facts: speakerFacts(view, wall), at: a.at }
    const district = districtAt(content.places, map, a.at)?.name
    const basis = { place, heard, now, window: current.window, playUnreviewed: current.playUnreviewed, struck: current.struck, random }
    const cast = { a: { username: a.username, name: a.name } }
    if (b) {
      const other = observer.view(b.username)
      const fill = { town: map, district, cast: { a: a.name, b: b.name }, names: current.names }
      const choice = other && chooseCard(content, "exchange", { ...basis, cast: { a: first, b: { facts: speakerFacts(other, wall), at: b.at } }, listeners: present.map(one => one.key), fill })
      const script = choice ? scriptOf(choice.card, { fill, random, fits }) : undefined
      if (script && "problem" in script) tally.tooLong++
      else if (choice && script && stage.start({ kind: "exchange", card: choice.card, moment: "exchange", map, cast: { ...cast, b: { username: b.username, name: b.name } }, script, why: choice.why, added: true })) {
        return void tally.exchanges++
      }
    }
    const fill = { town: map, district, cast: { a: a.name }, names: current.names }
    const choice = chooseCard(content, "idle", { ...basis, cast: { a: first }, listeners: aloneWith.map(one => one.key), fill })
    const script = choice ? scriptOf(choice.card, { fill, random, fits }) : undefined
    if (!choice || !script || "problem" in script) {
      // Nothing fit, or what fit can't be said on this install: the listener waits one full gap before the next try.
      if (choice) tally.tooLong++
      else tally.nothingFit++
      listener.retryAt = now + (listener.pace?.gap ?? 0)
      log.note({ at: wall, play: now, map, x: a.at.x, y: a.at.y, district, username: a.username, name: a.name, kind: "card", moment: "idle", heard: aloneWith.length,
        dropped: choice ? "tooLong" : "nothingFit", why: choice?.why ?? { candidates: 0 }, added: true })
      return
    }
    if (!stage.start({ kind: "solo", card: choice.card, moment: "idle", map, cast, script, why: choice.why, added: true })) return
    lastFork.set(a.username, now)
    tally.solo++
  }

  return {
    /** One look at every map with a player on it. Does nothing while Town talk is off, or on a map without a player. */
    tick() {
      const current = state()
      if (!current.on) return
      const now = playNow()
      const wall = wallNow()
      tally.ticks++
      let listeners = 0
      let still = 0
      for (const [map, scene] of observer.scenes(wall)) {
        if (!current.content.places.towns.has(map) || !scene.players.size) continue
        tally.maps++
        // First what every player on the map is doing, so each has a gap before any moment asks whether they are due.
        for (const player of scene.players.values()) {
          let known = ears.get(player.key)
          if (!known) ears.set(player.key, (known = { at: player.at, movedAt: now, seenAt: now, retryAt: 0, pace: undefined }))
          if (known.at.x !== player.at.x || known.at.y !== player.at.y) Object.assign(known, { at: player.at, movedAt: now })
          known.seenAt = now
          paceOf(known, scene.speakers, map, current, now, wall)
        }
        for (const player of scene.players.values()) {
          const known = /** @type {Ears} */ (ears.get(player.key))
          listeners++
          if (now - known.movedAt >= stillFor) {
            still++
            continue
          }
          if (now < known.retryAt || !isDue(heard.lastLine(player.key), now, known.pace?.gap ?? Infinity)) continue
          moment(player, known, scene, map, current, now, wall)
        }
      }
      Object.assign(tally, { listeners, still })
      if (tally.ticks % 30) return
      for (const [key, known] of ears) if (now - known.seenAt > forgetAfter) ears.delete(key)
      for (const [username, at] of lastFork) if (now - at > forkGap) lastFork.delete(username)
    },
    /** The gap of a listener the director has met, for the wrapper's "not due yet". @param {string} listener */
    gapOf: listener => ears.get(listener)?.pace?.gap,
    /** Notes that a bot said a fork line, or ended an exchange: it isn't given another for 40 seconds. @param {string} username @param {number} now */
    spoke(username, now) {
      lastFork.set(username, now)
    },
    /**
     * What the director did, and the pace of each listener it knows, for the Town talk page: the gap, and the cards
     * a free bot near them could say when it was last counted (null under a fixed gap). No listener is named.
     */
    tally: () => ({
      ...tally,
      pace: [...ears.values()].map(known => ({ gapSeconds: known.pace && Number.isFinite(known.pace.gap) ? Math.round(known.pace.gap / 1000) : null, sayable: known.pace?.fitting ?? null })),
    }),
  }
}
