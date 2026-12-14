// @ts-check
// Bifrost fork, living world (spec 01, "Town talk"; the asker lead-in spec of 2026-12-13, draft 4): a solo card may
// carry lead-ins (`asked` in schema.mjs): a question, a remark or a jab that another bot says first, each with the
// replies the card's own speaker gives to it. The card's own line, written to be said unprompted, still plays when
// the bot speaks alone. This module answers three things from plain data: whether a lead-in fits a pair of speakers,
// which bot near the speaker can ask (a bounded search), and what the two-beat exchange looks like. The exchange is
// played under the card's own id, so heard memory, strikes and the talk log treat the card asked about and the card
// said alone as one line. It must not reach into bots, read a clock or files, or decide when a card is asked: the
// director does that, after it has chosen the card.
import { holdsAll } from "./facts.mjs"
import { canFill } from "./lines.mjs"
import { partnerReach } from "./schema.mjs"

export { answerWait } from "./schema.mjs"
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
 * The half of a lead-in's fit that is about the card's own speaker alone: the lead-in may play at all, and it has a
 * reply the speaker may say in its voice (its own variant, else a plain one, and for the ten newer voices only their
 * own or a neutral one) that fills where the speaker stands. Asked once for a moment, before any asker is looked at,
 * so a reply that can't be given is never counted against the askers.
 * @param {Lead} lead
 * @param {Fill} fill  the fill the card was chosen with: the speaker's place, name and voice set as part a
 * @param {boolean} [playUnreviewed]
 */
export function answerable(lead, fill, playUnreviewed = false) {
  if (lead.retired || (!lead.reviewed && !playUnreviewed)) return false
  // The asker isn't known yet, and a reply may name it ({b}): any name fills that slot.
  return canFill([lead.reply], { ...fill, cast: { ...fill.cast, b: fill.cast?.b ?? "" } })
}

/**
 * The other half, as what stands in the way, or undefined when nothing does: the asker isn't who `by` asks for
 * ("by"), doesn't stand where `needs` asks ("needs"), or has no variant of the lead-in in its own voice
 * that fills here ("variant").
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
 * @param {Lead} lead
 * @param {object} pair
 * @param {Fill} pair.fill  with both names and both voice sets: a the card's speaker, b the asker
 * @param {Facts} pair.asker  the asker's speaker facts
 * @param {() => Facts} pair.place  the place facts where the asker stands, asked for only when the lead-in has needs
 * @param {boolean} [pair.playUnreviewed]
 */
export function leadFits(lead, { fill, asker, place, playUnreviewed = false }) {
  return answerable(lead, fill, playUnreviewed) && misfit(lead, { fill, asker, place }) === undefined
}

/**
 * The card as a two-bot exchange: the asker (part b) says the lead-in, and the card's own speaker (part a) says one
 * of the lead-in's replies two seconds later. It keeps the card's id; the card's own line is not part of it.
 * @param {Card} card
 * @param {Lead} lead
 * @returns {Card}
 */
export function askedForm(card, lead) {
  return { ...card, moment: "exchange", asked: undefined, beats: [lead.beat, lead.reply] }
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
 * @param {Fill} around.fill  the fill the card was chosen with, the speaker's voice set in it as part a
 * @param {readonly Stand[]} around.speakers  the bots on the map
 * @param {(other: Stand) => string | undefined} around.unready  why a bot may not be cast now, or undefined when it may
 *   and stands where the listener hears it
 * @param {(kind: "out" | "unready" | "misfit" | "could", what: string) => void} [around.note]  told why nobody asks,
 *   for the director's counts: the way out of this search ("out"), each bot within reach that wasn't ready and each
 *   ready one that didn't fit, by cause, and what might have found someone ("could", upper bounds: a ready bot a few cells further
 *   off, an asker stopped only by its own voice having no variant of the lead-in, or every bot within reach held back by the same one cause, such as
 *   "only:walking")
 * @param {(other: Stand) => Facts | undefined} around.factsOf  a bot's speaker facts
 * @param {(other: Stand) => Facts} around.placeOf  the place facts where a bot stands
 * @param {(other: Stand, asker: Facts) => Fill} around.fillFor  the fill for the speaker and this asker
 * @param {(other: Stand) => boolean} [around.accept]  a last word on a bot that fits: its own listeners
 * @param {boolean} [around.playUnreviewed]
 * @param {() => number} around.random
 * @returns {{ asker: Stand, lead: Lead, fill: Fill } | undefined}
 */
export function findAsker(card, { speaker, fill: solo, speakers, unready, factsOf, placeOf, fillFor, accept, playUnreviewed, random, note }) {
  // What depends on the card's speaker alone is settled first, once: with no lead-in left, nobody near is looked at.
  const leads = (card.asked ?? []).filter(lead => answerable(lead, solo, playUnreviewed))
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
    // One of them was kept out only by its kind, which the cast-anyone-in-town spec would let the director cast.
    for (const cause of causes) if (cause.startsWith("would:")) note("could", `cast:${cause.slice(6)}`)
    return undefined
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
