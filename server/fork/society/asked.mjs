// @ts-check
// Bifrost fork, living world (spec 01, "Town talk"; the asker lead-in spec of 2026-12-13): a solo card may carry
// lead-ins (`asked` in schema.mjs), a question, a remark or a jab that another bot says first, so the card's own
// speaker says its line as an answer instead of announcing it to nobody. This module answers three things from plain
// data: whether a lead-in fits a pair of speakers, which bot near the speaker can ask (a bounded search), and what
// the two-beat exchange looks like. The form is played under the card's own id, so heard memory, strikes and the talk
// log treat the line asked and the line said alone as one line. It also takes the fingerprint of a card's line, which
// the content test compares so a reworded line gets its lead-ins read again. It must not reach into bots, read a
// clock or files, or decide when a card is asked: the director does that, after it has chosen the card.
import { holdsAll } from "./facts.mjs"
import { canFill, variantsFor } from "./lines.mjs"
import { partnerReach } from "./schema.mjs"

/**
 * The answer comes this many seconds after the lead-in. A fixed, short wait on the form's own beat, so the longest
 * form the schema allows (a two-message lead-in, then a three-message line) runs 8 seconds, well inside the 12-second
 * hold; the content test checks every lead-in against it.
 */
export const answerWait = 2
/** At most this many bots near the speaker are tested as the asker: a crowded plaza can hold twenty within reach. */
export const askersMost = 8

/**
 * @typedef {import("./schema.mjs").Card} Card
 * @typedef {import("./schema.mjs").Lead} Lead
 * @typedef {import("./facts.mjs").Facts} Facts
 * @typedef {import("./facts.mjs").Cell} Cell
 * @typedef {import("./lines.mjs").Fill} Fill
 */

/**
 * The half of a lead-in's fit that is about the card's own speaker alone: the lead-in may play at all, and the
 * speaker would say only variants that were read as answers to it (the ones that name no voice, and those of a voice
 * in `answers`). Asked once for a moment, before any asker is looked at.
 * @param {Card} card
 * @param {Lead} lead
 * @param {Fill} fill  with the speaker's voice set as part a
 * @param {boolean} [playUnreviewed]
 */
export function answerable(card, lead, fill, playUnreviewed = false) {
  if (lead.retired || (!lead.reviewed && !playUnreviewed)) return false
  for (const variant of variantsFor(card.beats[0], fill)) {
    if (variant.voices && !variant.voices.some(id => lead.answers.has(id))) return false
  }
  return true
}

/**
 * The other half, as what stands in the way, or undefined when nothing does: the asker isn't who `by` asks for
 * ("by"), doesn't stand where `needs` asks ("needs"), or has no variant of the lead-in in its own voice that fills
 * here ("variant").
 * @param {Lead} lead
 * @param {object} pair
 * @param {Fill} pair.fill  with both names and both voice sets: a the card's speaker, b the asker
 * @param {Facts} pair.asker  the asker's speaker facts
 * @param {() => Facts} pair.place  the place facts where the asker stands, asked for only when the lead-in has needs
 */
function misfit(lead, { fill, asker, place }) {
  if (!holdsAll(lead.by, asker)) return "by"
  if (lead.place.length && !holdsAll(lead.place, place())) return "needs"
  return canFill([lead.beat], fill) ? undefined : "variant"
}
/** How far a bot got with a lead-in before something stood in the way, for the counts. */
const misfitOrder = ["by", "needs", "variant"]

/**
 * Whether a lead-in can play between these two: both halves above.
 * @param {Card} card
 * @param {Lead} lead
 * @param {object} pair
 * @param {Fill} pair.fill  with both names and both voice sets: a the card's speaker, b the asker
 * @param {Facts} pair.asker  the asker's speaker facts
 * @param {() => Facts} pair.place  the place facts where the asker stands, asked for only when the lead-in has needs
 * @param {boolean} [pair.playUnreviewed]
 */
export function leadFits(card, lead, { fill, asker, place, playUnreviewed = false }) {
  return answerable(card, lead, fill, playUnreviewed) && misfit(lead, { fill, asker, place }) === undefined
}

/**
 * The card as a two-bot exchange: the asker (part b) says the lead-in, and the card's own speaker (part a) says the
 * card's line two seconds later. It keeps the card's id. The answer is a beat of the form's own that shares the
 * card's variants, so the speaker picks its words by its voice exactly as it does alone, and the wait is never
 * written onto the card.
 * @param {Card} card
 * @param {Lead} lead
 * @returns {Card}
 */
export function askedForm(card, lead) {
  return { ...card, moment: "exchange", asked: undefined, beats: [lead.beat, { ...card.beats[0], wait: answerWait }] }
}

/**
 * The bot that asks, and the lead-in it says: the first bot near the speaker that fits one of the card's lead-ins,
 * sitters first and then the nearest, as an exchange's partner is picked. One pass over the map's bots reads only
 * where each stands and what the caller's `ready` says; at most `askersMost` are then looked at closely, and the
 * search stops at the first that fits, so its cost doesn't grow with the crowd. No pair of bots is compared but the
 * speaker and each of those few.
 * @template {{ at: Cell, sitting: boolean, name: string }} Stand
 * @param {Card} card  a card with lead-ins
 * @param {object} around
 * @param {Stand} around.speaker  the card's own speaker
 * @param {ReadonlySet<string>} around.own  the speaker's voice and leaning
 * @param {readonly Stand[]} around.speakers  the bots on the map
 * @param {(other: Stand) => string | undefined} around.unready  why a bot may not be cast now, or undefined when it may
 *   and stands where the listener hears it
 * @param {(kind: "out" | "unready" | "misfit" | "could", what: string) => void} [around.note]  told why nobody asks,
 *   for the director's counts: the way out of this search ("out"), each bot within reach that wasn't ready and each
 *   ready one that didn't fit, by cause, and what might have found someone ("could", upper bounds: a ready bot a few cells further
 *   off, a bot stopped only by its voice having no variant, or every bot within reach held back by the same one cause, such as
 *   "only:walking")
 * @param {(other: Stand) => Facts | undefined} around.factsOf  a bot's speaker facts
 * @param {(other: Stand) => Facts} around.placeOf  the place facts where a bot stands
 * @param {(other: Stand, asker: Facts) => Fill} around.fillFor  the fill for the speaker and this asker
 * @param {(other: Stand) => boolean} [around.accept]  a last word on a bot that fits: its own listeners
 * @param {boolean} [around.playUnreviewed]
 * @param {() => number} around.random
 * @returns {{ asker: Stand, lead: Lead, fill: Fill } | undefined}
 */
export function findAsker(card, { speaker, own, speakers, unready, factsOf, placeOf, fillFor, accept, playUnreviewed, random, note }) {
  // What depends on the card's speaker alone is settled first, once: with no lead-in left, nobody near is looked at.
  const leads = (card.asked?.leads ?? []).filter(lead => answerable(card, lead, { voices: { a: own } }, playUnreviewed))
  if (!leads.length) return void note?.("out", "noAnswer")
  const away = (/** @type {Stand} */ other) => Math.max(Math.abs(other.at.x - speaker.at.x), Math.abs(other.at.y - speaker.at.y))
  /** @type {Stand[]} */
  const near = []
  let within = 0
  let further = Infinity
  /** @type {Set<string>} */
  const causes = new Set()
  for (const other of speakers) {
    if (other === speaker) continue
    const cells = away(other)
    if (cells > partnerReach) {
      // Counted only: how near the nearest ready bot past the reach stands, up to 12 cells.
      if (note && cells <= 12 && cells < further && !unready(other)) further = cells
      continue
    }
    within++
    const cause = unready(other)
    if (!cause) near.push(other)
    else if (note) {
      causes.add(cause)
      note("unready", cause)
    }
  }
  /**
   * Why nobody asks, and what might have found someone. These are upper bounds, since nothing past the reach and no
   * unready bot is checked for whether a lead-in fits it: at most this many tries could turn.
   * @param {string} out
   */
  const none = out => {
    if (!note) return undefined
    note("out", out)
    if (further <= 10) note("could", "readyWithin10")
    if (further <= 12) note("could", "readyWithin12")
    // Every bot within reach was held back by the same one cause: without it, one of them was ready.
    if (out === "noneReady" && causes.size === 1) note("could", `only:${[...causes][0]}`)
    return undefined
  }
  if (!near.length) return none(within ? "noneReady" : "nobodyNear")
  let refused = false
  let voiceOnly = false
  near.sort((one, other) => Number(other.sitting) - Number(one.sitting) || away(one) - away(other))
  for (let index = 0; index < near.length && index < askersMost; index++) {
    const other = near[index]
    const asker = factsOf(other)
    if (!asker) {
      note?.("misfit", "unknown")
      continue
    }
    const fill = fillFor(other, asker)
    /** @type {Facts | undefined} */
    let spot
    const pair = { fill, asker, place: () => (spot ??= placeOf(other)) }
    const stopped = leads.map(lead => misfit(lead, pair))
    const fitting = leads.filter((_, order) => stopped[order] === undefined)
    if (!fitting.length) {
      // The lead-in this bot got furthest with says what stopped it.
      const furthest = Math.max(...stopped.map(reason => misfitOrder.indexOf(reason ?? "")))
      if (furthest === 2) voiceOnly = true
      note?.("misfit", misfitOrder[furthest])
      continue
    }
    if (accept && !accept(other)) {
      refused = true
      continue
    }
    return { asker: other, lead: fitting[Math.floor(random() * fitting.length)], fill }
  }
  if (note && voiceOnly && !refused) note("could", "variant")
  return none(refused ? "listeners" : "noFit")
}

/**
 * The fingerprint of a card's line: r and 8 hex digits over every variant's voices and words, in order (FNV-1a, 32
 * bits). A card's `asked.read` holds the value from when its lead-ins were last read against the line; the content
 * test fails when the two differ, so a reworded line sends someone back to its lead-ins. The bot process never
 * compares them: a stale value must not switch Town talk off on a host.
 * @param {Card} card
 */
export function fingerprintOf(card) {
  const text = (card.beats[0]?.say ?? []).map(variant => `${variant.voices?.join(",") ?? (variant.neutral ? "neutral" : "")}:${variant.map(message => message.text).join(" | ")}`).join("\n")
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193)
  return `r${(hash >>> 0).toString(16).padStart(8, "0")}`
}
