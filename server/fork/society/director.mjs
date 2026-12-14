// @ts-check
// Bifrost fork, living world (spec 01, "The director"): adds lines and two-bot exchanges near players. Every 2
// seconds it looks at the maps with a player on them, towns with a fact sheet only, through the observer's plain
// views. For each listener who is due a line it picks, in this order: the moment (a solo line or an exchange), the
// speaker, for an exchange the nearest free partner, and then the card. That order never looks at pairs of bots.
//
// It adds a line only when a listener is due and no line came: a line of the upstream's that was swapped for a card
// has already been heard, and then the listener isn't due. It adds written cards only: the upstream's own tagged
// lines keep his pacer, and reach a listener when the wrapper swaps one in. It takes no turns from that pacer. A bot
// says a fork line at most once every 40 seconds outside an exchange. A player who hasn't moved for an hour isn't
// a listener here, though the upstream's own lines still play round them. After "nothing fit" a listener waits a
// gap, half a minute at most, and where no bot near them has a written card to say, nothing is tried at all.
//
// It also keeps the pace (spec 01, "The pace"): a listener's gap follows the cards a free bot near them can say,
// counted again every half minute. Exchanges are cast from bots sitting or standing still in their town routine,
// sitters first, and played by play.mjs. It must not reach into bots or act on them (the observer and the performer
// do), read a clock, or set a timer of its own.
//
// A solo card may be asked about (asked.mjs): once the card is chosen, and only then, the director looks for a bot
// near the speaker that can say one of the card's lead-ins. When there is one, for the host's share of those times,
// the card plays as a two-bot exchange under its own id: the lead-in, and then the reply written for it, which the
// card's speaker gives in place of its own line. In every other case the card's line is said alone, as it would have
// been. Choosing the card does no work for this.
import { askedForm, findAsker } from "./asked.mjs"
import { createCensus } from "./census.mjs"
import { chooseCard, countSayable } from "./choose.mjs"
import { districtAt, placeFacts, speakerFacts } from "./facts.mjs"
import { voicesOf } from "./lines.mjs"
import { gapFor, isDue } from "./pace.mjs"
import { partnerReach } from "./schema.mjs"
import { scriptOf } from "./script.mjs"

/** How often the director looks, ms (spec 01, "The director"). */
export const tickEvery = 2000
/**
 * A player who hasn't moved for this long, in play time, isn't a listener for the director. The spec began at 15
 * minutes; its goal has a player stand in a town for an hour and hear no line twice, so the lead set an hour on
 * 2026-12-10. Counting a line said or sitting down as being there can come later.
 */
export const stillFor = 60 * 60000
/** A bot says a fork line at most once in this long outside an exchange, play time. */
export const forkGap = 40000
/** The speaker is picked at random among this many of the nearest free bots. */
export const nearestFew = 5
/**
 * A listener's count of sayable cards is kept this long, or until they walk this many cells; and however far they
 * walk, it is taken at most once in `paceLeast`, so a player crossing a crowded plaza costs one count in 6 seconds,
 * not one every tick.
 */
export const paceKept = 30000
export const paceCells = 4
export const paceLeast = 6000
/** After "nothing fit" the next try comes a gap later, and this soon at the latest. */
export const retryMost = 30000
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
 * @property {number} retryAt  after "nothing fit": no new try before this; a new count clears it
 * @property {boolean} told  whether the record already says nothing fit, since the last moment they heard
 * @property {{ gap: number, sayable: number | undefined, addable: number | undefined, at: Cell, when: number, state: unknown } | undefined} pace
 *   `sayable` sets the gap; `addable` is how many of those are written cards, which the director may add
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
 * @property {(username: string) => boolean} [answering]  Being understood's (spec 02): a bot answering a player is not
 *   free until 5 seconds after its last line
 */

const cells = (/** @type {Cell} */ one, /** @type {Cell} */ other) => Math.max(Math.abs(one.x - other.x), Math.abs(one.y - other.y))

/** @param {DirectorDeps} deps */
export function createDirector({ observer, stage, state, heard, log, fits, playNow, wallNow, hearingMargin, random = Math.random, answering = () => false }) {
  /** @type {Map<string, Ears>} */
  const ears = new Map()
  /** When each bot last said a fork line outside an exchange, or ended one, in play time. @type {Map<string, number>} */
  const lastFork = new Map()
  const tally = { ticks: 0, maps: 0, listeners: 0, still: 0, solo: 0, exchangesCast: 0, nothingFit: 0, nothingToAdd: 0, notDue: 0, noSpeaker: 0, tooLong: 0, counts: 0, askedTried: 0, askedCast: 0, censusFaults: 0,
    /**
     * The exchanges, written or asked, that were cast with a visitor or a bot resting away from home in them, and
     * those one of the two opened: the director picks sitters first, and a resting bot sits, so it is picked more
     * often than its numbers. Beside exchangesCast and askedCast, for the host to judge in their own world.
     */
    castWith: { visitor: 0, resting: 0, first: 0 },
    /**
     * Why a try to have a line asked about fell back to the line said alone. `out`: one way out a try. `unready`: each
     * bot within 7 cells that couldn't be cast, by cause. `misfit`: each ready bot that fit no lead-in, by what stopped
     * it. `listeners`: each asker ruled out by its own listeners. `could`: the tries a small change might have turned, at most (a bot counted there was never checked for fit).
     */
    askedWhy: { out: /** @type {Record<string, number>} */ ({}), unready: /** @type {Record<string, number>} */ ({}), misfit: /** @type {Record<string, number>} */ ({}),
      listeners: /** @type {Record<string, number>} */ ({}), could: /** @type {Record<string, number>} */ ({}) } }
  /**
   * The same for written two-bot exchanges: the moments that were to be an exchange, and why one wasn't cast.
   * @type {{ tried: number, out: Record<string, number>, unready: Record<string, number>, could: Record<string, number> }}
   */
  const exchangeWhy = { tried: 0, out: {}, unready: {}, could: {} }
  const exWhy = (/** @type {"out" | "unready" | "could"} */ kind, /** @type {string} */ what) => void (exchangeWhy[kind][what] = (exchangeWhy[kind][what] ?? 0) + 1)
  const census = createCensus()
  /**
   * The kinds of bot that pass time in a town without living there. A visitor and a resting bot are cast when the
   * host's castVisitors is on (the observer marks them settled then); a hunter idling in town is only counted, since
   * the hold doesn't reach the hunting loop. One that is kept out only by its kind is counted as `would:<kind>`.
   */
  const wouldCast = new Set(["visitor", "resting", "idleHunter"])
  /** Counts the exchanges, written or asked, cast with a visitor or a resting bot in them, and those one opened. @param {Stand} first @param {Stand} second */
  const castWith = (first, second) => {
    const kinds = [first.kind, second.kind]
    if (kinds.includes("visitor")) tally.castWith.visitor++
    if (kinds.includes("resting")) tally.castWith.resting++
    if (kinds[0] === "visitor" || kinds[0] === "resting") tally.castWith.first++
  }
  /** The kinds that stay out: each is doing something a hold would break. */
  const keptOut = new Set(["party", "companion", "vendor", "errand", "busy", "travelling", "walking"])
  /**
   * Why a bot may not be cast as a partner or an asker now, or undefined when it may: the same answer as
   * `settled && ready && within hearing`, with the reason named for the counts. A bot kept out only by its kind, where
   * that kind is one the spec would cast, is `would:<kind>`: everything else about it was ready.
   * @param {Stand} other
   * @param {number} now
   * @param {Player} player
   * @param {number} hearing
   */
  function causeOf(other, now, player, hearing) {
    const kind = other.kind ?? "routine"
    if (keptOut.has(kind)) return kind
    if (other.settled && !other.free) return other.walking ? "walking" : "busy"
    if (stage.speaking(other.username)) return "speaking"
    if (answering(other.username)) return "answering"
    if (now - (lastFork.get(other.username) ?? -Infinity) < forkGap) return "gap40"
    if (cells(other.at, player.at) > hearing) return "outOfHearing"
    if (!other.settled || !other.free) return wouldCast.has(kind) ? `would:${kind}` : !other.settled ? "notSettled" : other.walking ? "walking" : "busy"
    return undefined
  }
  const why = (/** @type {keyof typeof tally.askedWhy} */ kind, /** @type {string} */ what) => void (tally.askedWhy[kind][what] = (tally.askedWhy[kind][what] ?? 0) + 1)

  /**
   * The gap of one listener, counted again when it is old, when they have walked on (at most once in 6 seconds), or
   * when settings or content changed. A new count ends the wait after "nothing fit": other bots may stand near now.
   * With a fixed gap nothing is counted.
   * @param {Ears} listener
   * @param {Stand[]} speakers  the bots on the listener's map
   * @param {string} map
   * @param {import("./swap.mjs").State} current
   * @param {number} now
   * @param {number} wall
   */
  function paceOf(listener, speakers, map, current, now, wall) {
    const kept = listener.pace
    if (kept && kept.state === current && (now - kept.when < paceLeast || (now - kept.when < paceKept && cells(kept.at, listener.at) < paceCells))) return kept
    /** @type {{ sayable: number, addable: number } | undefined} */
    let counted
    if (!current.fixedGap) {
      tally.counts++
      const near = speakers.filter(who => who.free && cells(who.at, listener.at) <= current.hearing - 1)
      counted = countSayable(current.content, near.map(who => {
        const view = observer.view(who.username)
        return {
          place: placeFacts(current.content.places, map, who.at, 0, current.world), facts: view ? speakerFacts(view, wall) : {},
          paired: who.settled && near.some(other => other !== who && other.settled && cells(other.at, who.at) <= partnerReach),
        }
      }), current)
    }
    listener.retryAt = 0
    return (listener.pace = { gap: gapFor(counted?.sayable ?? 0, { window: current.window, fixedGap: current.fixedGap, shortest: current.shortest }), sayable: counted?.sayable, addable: counted?.addable,
      at: listener.at, when: now, state: current })
  }

  /** Whether a bot may be given a line now: free, not in the middle of one, and past its 40 seconds. @param {Stand} who @param {number} now */
  const ready = (who, now) => who.free && !stage.speaking(who.username) && !answering(who.username) && now - (lastFork.get(who.username) ?? -Infinity) >= forkGap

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
      exchangeWhy.tried++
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
      if (!b) {
        // Counted only: why no pair stood ready, and whether one would have with the kinds the spec would cast.
        const near = scene.speakers.filter(other => cells(other.at, player.at) <= hearing)
        const causes = near.map(other => causeOf(other, now, player, hearing))
        for (const cause of causes) if (cause) exWhy("unready", cause)
        exWhy("out", settled.length ? "noPartner" : "noSettledSpeaker")
        const pool = near.filter((_, index) => causes[index] === undefined || causes[index]?.startsWith("would:")).slice(0, 40)
        // By kind: a pair with a bot of that kind in it, one of the two near enough to be its speaker.
        for (const kind of wouldCast) {
          const would = new Set(near.filter((_, index) => causes[index] === `would:${kind}`))
          if (would.size && pool.some((one, index) => pool.some((other, later) => later > index && (would.has(one) || would.has(other)) && cells(one.at, other.at) <= partnerReach
            && (cells(one.at, player.at) <= hearing - 1 || cells(other.at, player.at) <= hearing - 1)))) exWhy("could", `cast:${kind}`)
        }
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
    const place = placeFacts(content.places, map, a.at, 0, current.world)
    const first = { facts: speakerFacts(view, wall), at: a.at }
    const district = districtAt(content.places, map, a.at)?.name
    // Written cards only: the upstream's own lines are his pacer's to say.
    const basis = { place, heard, now, window: current.window, playUnreviewed: current.playUnreviewed, struck: current.struck, written: true, random }
    const cast = { a: { username: a.username, name: a.name } }
    if (b) {
      const other = observer.view(b.username)
      const second = other && { facts: speakerFacts(other, wall), at: b.at }
      const fill = { town: map, district, cast: { a: a.name, b: b.name }, names: current.names, siege: current.siege, features: current.content.places.towns.get(map)?.featureIds, voices: { a: voicesOf(first.facts), b: voicesOf(second?.facts ?? {}) } }
      const choice = second && chooseCard(content, "exchange", { ...basis, cast: { a: first, b: second }, listeners: present.map(one => one.key), fill })
      const script = choice ? scriptOf(choice.card, { fill, random, fits }) : undefined
      if (script && "problem" in script) tally.tooLong++
      else if (choice && script && stage.start({ kind: "exchange", card: choice.card, moment: "exchange", map, cast: { ...cast, b: { username: b.username, name: b.name } }, script, why: choice.why, added: true })) {
        listener.told = false
        castWith(a, b)
        return void tally.exchangesCast++
      }
      exWhy("out", choice ? "notStarted" : "noCard")
    }
    const fill = { town: map, district, cast: { a: a.name }, names: current.names, siege: current.siege, features: current.content.places.towns.get(map)?.featureIds, voices: { a: voicesOf(first.facts) } }
    const choice = chooseCard(content, "idle", { ...basis, cast: { a: first }, listeners: aloneWith.map(one => one.key), fill })
    const script = choice ? scriptOf(choice.card, { fill, random, fits }) : undefined
    if (!choice || !script || "problem" in script) {
      // Nothing fit, or what fit can't be said on this install: the listener waits a gap before the next try, half a
      // minute at the most, since another bot may fit by then. The record says so once, until they hear a moment again.
      if (choice) tally.tooLong++
      else tally.nothingFit++
      listener.retryAt = now + Math.min(listener.pace?.gap ?? retryMost, retryMost)
      if (!listener.told) {
        log.note({ at: wall, play: now, map, x: a.at.x, y: a.at.y, district, username: a.username, name: a.name, kind: "card", moment: "idle", heard: aloneWith.length,
          dropped: choice ? "tooLong" : "nothingFit", why: choice?.why ?? { candidates: 0 }, added: true })
      }
      listener.told = true
      return
    }
    // The card is chosen. If it can be asked about and a bot near the speaker can ask, it plays as their exchange.
    if (choice.card.asked?.length && a.settled && current.exchangeShare > 0) {
      if (current.askedShare > 0 && random() < current.askedShare && asked(choice, a, first.facts, aloneWith, player, scene, map, current, now, wall, fill)) {
        listener.told = false
        return void tally.askedCast++
      }
    }
    if (!stage.start({ kind: "solo", card: choice.card, moment: "idle", map, cast, script, why: choice.why, added: true })) return
    listener.told = false
    lastFork.set(a.username, now)
    tally.solo++
  }

  /**
   * Plays a chosen solo card as an asked exchange, when a bot near its speaker can ask: settled and ready like any
   * partner, within hearing of the listener, and with nobody in its own hearing who isn't due a line or has heard
   * this card within the window. False when nobody can, and then nothing was said or held and the card plays alone.
   * @param {import("./choose.mjs").Choice} choice
   * @param {Stand} a  the card's speaker
   * @param {import("./facts.mjs").Facts} facts  its speaker facts
   * @param {Player[]} aloneWith  the listeners in the speaker's hearing, already known to be due and new to the card
   * @param {Player} player
   * @param {import("./observe.mjs").Scene} scene
   * @param {string} map
   * @param {import("./swap.mjs").State} current
   * @param {number} now
   * @param {number} wall
   * @param {import("./lines.mjs").Fill} solo  the fill the card was chosen with
   */
  function asked(choice, a, facts, aloneWith, player, scene, map, current, now, wall, solo) {
    tally.askedTried++
    const { card } = choice
    const reach = current.hearing + hearingMargin
    const window = Math.max(current.window, card.repeat)
    const own = voicesOf(facts)
    const found = findAsker(card, {
      speaker: a, fill: { ...solo, voices: { a: own } }, speakers: scene.speakers, playUnreviewed: current.playUnreviewed, random,
      note: why,
      unready: other => causeOf(other, now, player, current.hearing),
      factsOf(other) {
        const view = observer.view(other.username)
        return view && speakerFacts(view, wall)
      },
      placeOf: other => placeFacts(current.content.places, map, other.at, 0, current.world),
      fillFor: (other, asker) => ({ ...solo, cast: { a: a.name, b: other.name }, voices: { a: own, b: voicesOf(asker) } }),
      accept(other) {
        for (const one of scene.players.values()) {
          if (aloneWith.includes(one) || cells(one.at, other.at) > reach) continue
          const before = heard.heardAt(one.key, card.id)
          if (before !== undefined && now - before < window) return why("listeners", "heardTheCard"), false
          const known = ears.get(one.key)
          if (known && !isDue(heard.lastLine(one.key), now, paceOf(known, scene.speakers, map, current, now, wall).gap)) return why("listeners", "notDue"), false
        }
        return true
      },
    })
    if (!found) return false
    const form = askedForm(card, found.lead)
    const script = scriptOf(form, { fill: found.fill, random, fits })
    if ("problem" in script) return void why("out", "script")
    const started = stage.start({ kind: "exchange", card: form, moment: "exchange", map, lead: found.lead.id, script, why: choice.why, added: true,
      cast: { a: { username: a.username, name: a.name }, b: { username: found.asker.username, name: found.asker.name } } })
    if (!started) why("out", "stage")
    else castWith(a, found.asker)
    return started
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
        // Counting only: it must never cost the town a tick.
        try {
          census.sample(map, scene.speakers, scene.players.values(), current.hearing, now)
        } catch {
          tally.censusFaults++
        }
        // First what every player on the map is doing, so each has a gap before any moment asks whether they are due.
        for (const player of scene.players.values()) {
          let known = ears.get(player.key)
          if (!known) ears.set(player.key, (known = { at: player.at, movedAt: now, seenAt: now, retryAt: 0, told: false, pace: undefined }))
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
          // Where no bot near them has a written card to say, the director has nothing to add and tries nothing.
          if (known.pace?.addable === 0) {
            tally.nothingToAdd++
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
    /**
     * The gap of a listener the director has met, for the wrapper's "not due yet"; undefined for one it hasn't met,
     * and Infinity where its count found nothing a bot near them can say.
     * @param {string} listener
     */
    gapOf: listener => ears.get(listener)?.pace?.gap,
    /** Notes that a bot said a fork line, or ended an exchange: it isn't given another for 40 seconds. @param {string} username @param {number} now */
    spoke(username, now) {
      lastFork.set(username, now)
    },
    /**
     * What the director did, and the pace of each listener it knows, for the Town talk page: the gap, the cards a
     * free bot near them could say when it was last counted, and how many of those the director may add (both null
     * under a fixed gap). No listener is named.
     */
    tally: () => ({
      ...structuredClone(tally), exchangeWhy: structuredClone(exchangeWhy), census: census.tally(),
      pace: [...ears.values()].map(known => ({ gapSeconds: known.pace && Number.isFinite(known.pace.gap) ? Math.round(known.pace.gap / 1000) : null,
        sayable: known.pace?.sayable ?? null, addable: known.pace?.addable ?? null })),
    }),
  }
}
