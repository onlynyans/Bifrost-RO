// @ts-check
// Bifrost fork, living world (spec 01, "Exchanges"): plays a script (script.mjs) step by step: a two-bot exchange
// the director cast, or the further messages of a solo thought. It works from plain data: the observer answers how
// a bot stands by its username, and the performer acts on it.
//
// An exchange: both bots turn to each other, are held in place for its length and a moment more (12 seconds at
// most, perform.mjs) and are listened on. Before every step both are checked again: still free, on the map, within
// reach of each other, with a listener in hearing, Town talk still on and the card not struck. An exchange that
// can't go on ends quietly, with nothing said about it in the game. A party invite, a player's whisper, an attack,
// a map change, a death, or a player speaking within reply reach ends it at once, and so does the layer going off.
// An exchange that is cut off has its holds lifted at once; one that plays to its end leaves them to run out by
// themselves a moment after the last word. Either way the listeners are taken off. Everyone who heard any step
// counts as having heard the card.
//
// A card that was asked about (asked.mjs) is an exchange of two beats under the card's own id: another bot's lead-in,
// then the reply its speaker gives. The reply gets the check a solo line gets: it isn't said to a player who heard the card
// within the no-repeat window before this playing began, such as one who walked up after the lead-in. The exchange
// ends there instead, so the card asked about and the card said alone never both reach one listener within the window.
//
// A solo thought of several messages has no hold and no listener; it stops when its speaker gets busy or leaves, and
// before a message that would reach a player who heard the card within the no-repeat window: a speaker may walk
// on between two messages, and no listener hears a card twice within the window.
//
// It must not reach into bots, pick who speaks or what (director.mjs and swap.mjs do), or let a timer throw: the
// `schedule` it is given catches for it.
import { districtAt } from "./facts.mjs"
import { partnerReach } from "./schema.mjs"

/**
 * A cast bot stays held this long after its exchange's last step, within the limit, so it doesn't walk off on its
 * last word. The hold is set once, at the start, for the script's length and this tail; a finished exchange leaves
 * it to run out by itself, which a time does without help.
 */
export const holdTail = 800

/**
 * @typedef {{ username: string, name: string }} Actor
 * @typedef {object} Playing  what to play
 * @property {"exchange" | "solo"} kind
 * @property {import("./schema.mjs").Card} card
 * @property {string} moment  the card's moment, for the talk log
 * @property {string} map
 * @property {Record<string, Actor>} cast  a, and b for an exchange
 * @property {import("./script.mjs").Script} script
 * @property {number} [from]  the first step to play; 1 when the wrapper has said the first message itself
 * @property {number} [since]  play time its first message was said, when the wrapper said it
 * @property {import("./log.mjs").Line["why"]} [why]
 * @property {boolean} [added]  the director added it, rather than the wrapper putting it in place of a line of the upstream's
 * @property {string} [lead]  for a card that was asked about: the lead-in's id; its `card` is the two-beat form (asked.mjs)
 *
 * @typedef {object} StageDeps
 * @property {{ stand(username: string, now: number, reach?: number): import("./observe.mjs").Standing | undefined }} observer
 * @property {ReturnType<typeof import("./perform.mjs").createPerformer>} performer
 * @property {() => import("./swap.mjs").State} state
 * @property {{ record(listener: string, card: string, now: number): void, heardAt(listener: string, card: string): number | undefined }} heard
 * @property {{ note(line: import("./log.mjs").Line): void }} log
 * @property {() => number} playNow
 * @property {() => number} wallNow
 * @property {(work: () => void, ms: number) => (() => void)} schedule  runs `work` later, catching what it throws; returns how to cancel
 * @property {number} hearingMargin  cells past hearing that still count as listening (swap.mjs)
 * @property {number} holdLimit  the longest hold, ms (perform.mjs)
 * @property {(playing: Playing, reason: string | undefined) => void} [ended]  told when a script ends; `reason` when it was cut off
 *
 * @typedef {{ playing: Playing, next: number, since: number, cancel?: () => void, off: (() => void)[], held: boolean, over: boolean }} Run
 */

/** @param {StageDeps} deps */
export function createStage({ observer, performer, state, heard, log, playNow, wallNow, schedule, hearingMargin, holdLimit, ended }) {
  /** What each bot is playing, by username: a bot plays one script at a time. @type {Map<string, Run>} */
  const playing = new Map()
  const tally = {
    exchanges: { started: 0, finished: 0, cutOff: 0, reasons: /** @type {Record<string, number>} */ ({}) },
    /** The exchanges that were a card asked about: counted in `exchanges` too, and here by themselves. */
    asked: { started: 0, finished: 0, cutOff: 0 },
    solos: { started: 0, finished: 0, cutOff: 0 },
    said: 0,
    holds: { set: 0, liftedEarly: 0, longestMs: 0 },
  }
  const cells = (/** @type {import("./facts.mjs").Cell} */ one, /** @type {import("./facts.mjs").Cell} */ other) => Math.max(Math.abs(one.x - other.x), Math.abs(one.y - other.y))

  /**
   * Why a script can't go on, or undefined when it can; with the bots as they stand now.
   * @param {Playing} script
   * @param {number} wall
   */
  function check(script, wall) {
    const current = state()
    if (!current.on) return { reason: "switchedOff" }
    if (current.struck.has(script.card.id)) return { reason: "struck" }
    const reach = current.hearing + hearingMargin
    const a = observer.stand(script.cast.a.username, wall, reach)
    if (!a?.at || a.map !== script.map) return { reason: "gone" }
    // An errand's line is said by a bot on that errand, which counts as busy; any other solo thought stops there.
    if (script.kind === "solo") return a.busy && !script.moment.startsWith("errand.") ? { reason: "busy" } : { a }
    const b = observer.stand(script.cast.b.username, wall, reach)
    if (!b?.at || b.map !== script.map) return { reason: "gone" }
    if (!a.free || !b.free) return { reason: a.busy || b.busy ? "busy" : "walkedOff" }
    if (cells(a.at, b.at) > partnerReach) return { reason: "apart" }
    if (!a.listeners.length && !b.listeners.length) return { reason: "noListener" }
    return { a, b }
  }

  /**
   * Ends a script: its timer and its listeners go, and its bots are free to be cast again. A script that was cut
   * off has its holds lifted now; one that played to its end keeps them for the tail they were set with.
   * @param {Run} run
   * @param {string} [reason]  why it was cut off; undefined when it played to its end
   */
  function end(run, reason) {
    if (run.over) return
    run.over = true
    run.cancel?.()
    for (const off of run.off) off()
    const script = run.playing
    for (const actor of Object.values(script.cast)) {
      if (playing.get(actor.username) === run) playing.delete(actor.username)
      if (run.held && reason !== undefined) performer.release(actor.username)
    }
    const counts = script.kind === "exchange" ? tally.exchanges : tally.solos
    if (script.lead !== undefined) tally.asked[reason === undefined ? "finished" : "cutOff"]++
    if (reason === undefined) counts.finished++
    else {
      counts.cutOff++
      if (script.kind === "exchange") {
        tally.exchanges.reasons[reason] = (tally.exchanges.reasons[reason] ?? 0) + 1
        if (run.held) tally.holds.liftedEarly++
        // For the live feed alone: the exchange stopped before this beat, and why.
        const a = script.cast.a
        log.note({ at: wallNow(), play: playNow(), map: script.map, username: a.username, name: a.name, kind: "card", moment: script.moment, card: script.card.id, lead: script.lead,
          beat: script.script.steps[run.next]?.beat, heard: 0, dropped: "cutOff", cut: reason, added: script.added })
      }
    }
    ended?.(script, reason)
  }

  /**
   * Plays the step that is due, then waits for the next. A step that throws ends its script first, so no bot stays
   * held, listened on or counted as speaking, and then lets the error on to be counted.
   * @param {Run} run
   */
  function step(run) {
    try {
      play(run)
    } catch (error) {
      end(run, "error")
      throw error
    }
  }

  /** @param {Run} run */
  function play(run) {
    if (run.over) return
    const script = run.playing
    const wall = wallNow()
    const stands = check(script, wall)
    if ("reason" in stands) return end(run, stands.reason)
    const { steps } = script.script
    const now = playNow()
    const due = steps[run.next]
    const speaker = script.cast[due.who]
    const stand = due.who === "b" && stands.b ? stands.b : stands.a
    // A solo line, and the answer of a card that was asked about: not to a player who heard the card before this began.
    if ((script.kind === "solo" || (script.lead !== undefined && due.who === "a")) && due.text !== undefined) {
      const window = Math.max(state().window, script.card.repeat)
      for (const listener of stand.listeners) {
        const before = heard.heardAt(listener.key, script.card.id)
        if (before !== undefined && before < run.since && now - before < window) return end(run, "repeat")
      }
    }
    if (due.text !== undefined && !performer.say(speaker.username, due.text)) return end(run, "gone")
    if (due.emote) performer.emote(speaker.username, due.emote)
    if (due.text !== undefined) {
      tally.said++
      // Whoever hears a step has heard the card, a listener who arrived mid-exchange included.
      for (const listener of stand.listeners) heard.record(listener.key, script.card.id, now)
      const places = state().content.places
      log.note({
        at: wall, play: now, map: script.map, x: stand.at?.x, y: stand.at?.y, district: stand.at ? districtAt(places, script.map, stand.at)?.name : undefined,
        username: speaker.username, name: speaker.name, kind: "card", moment: script.moment, card: script.card.id, lead: script.lead, beat: due.beat,
        part: due.messages > 1 ? due.message : undefined, text: due.text, heard: stand.listeners.length, why: run.next === 0 ? script.why : undefined, added: script.added,
        voice: due.voice, own: due.own,
      })
    }
    run.next++
    if (run.next >= steps.length) return end(run)
    run.cancel = schedule(() => step(run), steps[run.next].at - due.at)
  }

  return {
    /** Whether a bot is in the middle of an exchange or a solo thought: its own idle lines are dropped meanwhile. @param {string} username */
    speaking: username => playing.has(username),
    /**
     * Starts playing a script. An exchange's first step plays at once; false when it can't start, and then nothing
     * was said or held.
     * @param {Playing} script
     */
    start(script) {
      const actors = Object.values(script.cast)
      if (actors.some(actor => playing.has(actor.username))) return false
      const from = script.from ?? 0
      if (from >= script.script.steps.length) return false
      /** @type {Run} */
      const run = { playing: script, next: from, since: script.since ?? playNow(), off: [], held: false, over: false }
      if (script.kind === "exchange") {
        const stands = check(script, wallNow())
        if ("reason" in stands || !stands.b?.at || !stands.a.at) return false
        const { a, b } = script.cast
        performer.face(a.username, stands.b.at)
        performer.face(b.username, stands.a.at)
        const ms = Math.min(holdLimit, script.script.length + holdTail)
        run.held = true
        for (const actor of actors) {
          performer.hold(actor.username, ms)
          run.off.push(performer.watch(actor.username, reason => end(run, reason)))
        }
        tally.holds.set += actors.length
        tally.holds.longestMs = Math.max(tally.holds.longestMs, ms)
        tally.exchanges.started++
        if (script.lead !== undefined) tally.asked.started++
      } else tally.solos.started++
      for (const actor of actors) playing.set(actor.username, run)
      if (from === 0) step(run)
      else run.cancel = schedule(() => step(run), script.script.steps[from].at - script.script.steps[from - 1].at)
      return true
    },
    /**
     * Ends what one bot is playing, an exchange or a solo thought, so it can answer a player (spec 02: a bot asked in
     * the middle of a thought or exchange ends it first). Returns whether something was playing.
     * @param {string} username
     * @param {string} reason
     */
    endFor(username, reason) {
      const run = playing.get(username)
      if (!run) return false
      end(run, reason)
      return true
    },
    /** Ends everything that is playing, quietly: when the layer stops. @param {string} [reason] */
    endAll(reason = "stopped") {
      for (const run of new Set(playing.values())) end(run, reason)
    },
    /** How many scripts are playing now. */
    count: () => new Set(playing.values()).size,
    tally: () => structuredClone(tally),
  }
}
