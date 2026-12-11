// @ts-check
// Bifrost fork, living world (spec 01, "Choosing a card"): picks the card for one moment, a solo line or a two-bot
// exchange, from plain facts. It keeps the cards whose needs are met, whose cast fits the bots given and that no
// listener present heard within the no-repeat window; keeps the highest tier; weighs the rest (more needs and
// preferences matched, and longer since the listeners present heard them, weigh more); and picks at random by
// weight, since a strict order would give every new player the same sequence. Play time and the random function
// are passed in. It must not reach into bots or read a clock, and it runs on the hot path: no allocation per card
// beyond the list it picks from.
import { holds, holdsAll } from "./facts.mjs"
import { canFill, isNewer, variantsFor, voicesOf } from "./lines.mjs"

/**
 * How much more a card weighs when it has a line written for the speaker's own voice or leaning: a bot prefers its
 * own voice (the lead's review of phase 1e). 4 makes a bot with a handful of own cards among sixty ordinary ones say
 * its own about a quarter of the time; the harness reports the share heard, by voice.
 */
export const ownVoiceWeight = 4

/**
 * One moment, as the director (phase 1d) or the swap (phase 1b) sees it.
 * @typedef {object} Moment
 * @property {import("./facts.mjs").Facts} place  place facts where the first speaker stands
 * @property {Record<string, Speaker>} cast  `a`, and `b` for an exchange: the bots the director picked
 * @property {readonly string[]} listeners  every listener within hearing of the speakers
 * @property {{ heardAt(listener: string, card: string): number | undefined }} heard  heard memory (pace.mjs)
 * @property {number} now  play time, ms
 * @property {number} window  the host's no-repeat window, ms
 * @property {boolean} [playUnreviewed]  whether cards the host hasn't read may play (on in the test world)
 * @property {ReadonlySet<string>} [struck]  the ids of the cards the host struck, which are never chosen
 * @property {boolean} [written]  only written cards: the upstream's own tagged lines are left out, as for what the director adds
 * @property {import("./lines.mjs").Fill} [fill]  for cards with slots: the town, the district and the install's names
 * @property {() => number} random
 * @typedef {{ facts: import("./facts.mjs").Facts, at?: import("./facts.mjs").Cell }} Speaker
 * @typedef {{ tier: string, matched: string[], candidates: number }} Why
 * @typedef {{ card: import("./cards.mjs").Card, why: Why }} Choice
 */

/**
 * Whether the bots given can play the card's parts: each meets its part's needs, and an exchange's b stands within
 * the card's reach of a (cells, as the game counts them: the larger of the two distances).
 * @param {import("./cards.mjs").Card} card
 * @param {Record<string, Speaker>} cast
 */
function castFits(card, cast) {
  for (const part in card.cast) {
    const speaker = cast[part]
    if (!speaker || !holdsAll(card.cast[part], speaker.facts)) return false
  }
  if (card.moment !== "exchange") return true
  const first = cast.a?.at
  const second = cast.b?.at
  if (!first || !second) return false
  return Math.max(Math.abs(first.x - second.x), Math.abs(first.y - second.y)) <= card.within
}

/**
 * How many of the card's preferences hold.
 * @param {import("./cards.mjs").Card} card
 * @param {Moment} moment
 */
function preferred(card, moment) {
  let count = 0
  for (const condition of card.preferPlace) if (holds(condition, moment.place)) count++
  for (const part in card.preferCast) {
    const speaker = moment.cast[part]
    if (speaker) for (const condition of card.preferCast[part]) if (holds(condition, speaker.facts)) count++
  }
  return count
}

/**
 * A card's weight: 1, and one more for each need and each preference met, times how long since the listeners
 * present last heard it: 3 if none of them has, falling to 1 for one heard just past the window.
 * @param {import("./cards.mjs").Card} card
 * @param {Moment} moment
 * @param {number} since  ms since the most recent hearing among the listeners present, Infinity if none
 * @param {number} window
 */
function weightOf(card, moment, since, window) {
  const age = since === Infinity ? 3 : Math.min(3, 1 + (since - window) / window)
  return (1 + card.specificity + preferred(card, moment)) * age * (ownVoice(card, moment) ? ownVoiceWeight : 1)
}

/**
 * Whether a card has a line written for one of its speakers' own voices.
 * @param {import("./cards.mjs").Card} card
 * @param {Moment} moment
 */
function ownVoice(card, moment) {
  for (const part in card.named) {
    const named = card.named[part]
    const own = moment.fill?.voices?.[part]
    if (own && named.size) for (const id of own) if (named.has(id)) return true
  }
  return false
}

/**
 * The needs and preferences a chosen card met, for the talk log's "why".
 * @param {import("./cards.mjs").Card} card
 * @param {Moment} moment
 */
function matchedOf(card, moment) {
  const said = (/** @type {string} */ part, /** @type {import("./facts.mjs").Condition} */ condition) =>
    `${part}${condition.fact} ${"values" in condition ? `${condition.op} ${condition.values.join("|")}` : condition.value ? "yes" : "no"}`
  const matched = card.place.map(condition => said("", condition))
  for (const part in card.cast) for (const condition of card.cast[part]) matched.push(said(`${part}.`, condition))
  for (const condition of card.preferPlace) if (holds(condition, moment.place)) matched.push(`prefer ${said("", condition)}`)
  for (const part in card.preferCast) {
    const speaker = moment.cast[part]
    for (const condition of card.preferCast[part]) if (speaker && holds(condition, speaker.facts)) matched.push(`prefer ${said(`${part}.`, condition)}`)
  }
  return matched
}

/** Per content, by moment and town: the cards of that moment that may fit in that town, in content order. */
const townPools = new WeakMap()

/**
 * Whether a card's `any` need on `fact` (of the place, or of part a) leaves room for `value`: true when it has none.
 * @param {readonly import("./facts.mjs").Condition[]} conditions
 * @param {string} fact
 * @param {string | undefined} value  undefined: unknown, so only cards without the need are sure to fit
 */
const leavesRoom = (conditions, fact, value) => {
  const need = conditions.find(condition => condition.fact === fact && condition.op === "any")
  return !need || (value !== undefined && "values" in need && need.values.includes(value))
}

/**
 * The cards of `moment` worth checking in `town` ("" outside a town) for a speaker of `job` and `family`: those that
 * name no town or this one, and whose part a names no job and no family or this speaker's. Every town's and every
 * class's cards are in one list per moment, so without this a choice would check every other town's and class's cards
 * too; with 22 towns, most of them. Built the first time a town and class ask, kept with the content, in content
 * order, so it changes nothing about which card is chosen. Needs on b are left to the full check.
 * @param {import("./cards.mjs").Content} content
 * @param {string} moment
 * @param {string} town
 * @param {string | undefined} job
 * @param {string | undefined} family
 * @returns {readonly import("./cards.mjs").Card[]}
 */
function poolFor(content, moment, town, job, family) {
  let byMoment = townPools.get(content)
  if (!byMoment) townPools.set(content, (byMoment = new Map()))
  let byKey = byMoment.get(moment)
  if (!byKey) byMoment.set(moment, (byKey = new Map()))
  const key = `${town}|${job ?? ""}|${family ?? ""}`
  let pool = byKey.get(key)
  if (!pool) {
    pool = (content.byMoment.get(moment) ?? []).filter(card =>
      leavesRoom(card.place, "place.town", town) &&
      (job === undefined || leavesRoom(card.cast.a ?? [], "speaker.job", job)) &&
      (family === undefined || leavesRoom(card.cast.a ?? [], "speaker.family", family)))
    byKey.set(key, pool)
  }
  return pool
}

/** The one value of a fact known as a set of one, or undefined. @param {unknown} value */
const only = value => (value instanceof Set && value.size === 1 ? String([...value][0]) : undefined)

/**
 * Picks the card for a moment, or undefined when none fits ("nothing fit", which the talk log records).
 * @param {import("./cards.mjs").Content} content
 * @param {string} moment  idle, errand.shop, errand.storage, errand.save, errand.back or exchange
 * @param {Moment} at
 * @returns {Choice | undefined}
 */
export function chooseCard(content, moment, at) {
  const towns = at.place["place.town"]
  const town = only(towns)
  const facts = at.cast.a?.facts
  const pool = town !== undefined || !towns ? poolFor(content, moment, town ?? "", only(facts?.["speaker.job"]), only(facts?.["speaker.family"])) : content.byMoment.get(moment)
  if (!pool?.length) return undefined
  let rank = -1
  let total = 0
  /** @type {{ card: import("./cards.mjs").Card, weight: number }[]} */
  const eligible = []
  // A speaker of the newer voices says only its own and the neutral variants, so every card is checked for it.
  const newer = isNewer(at.fill?.voices?.a) || isNewer(at.fill?.voices?.b)
  for (const card of pool) {
    if (card.rank < rank || (!card.reviewed && !at.playUnreviewed) || at.struck?.has(card.id) || (at.written && card.pool)) continue
    if (!holdsAll(card.place, at.place) || !castFits(card, at.cast)) continue
    const window = card.repeat > at.window ? card.repeat : at.window
    let since = Infinity
    let heard = false
    for (const listener of at.listeners) {
      const when = at.heard.heardAt(listener, card.id)
      if (when === undefined) continue
      if (at.now - when < window) heard = true
      else if (at.now - when < since) since = at.now - when
    }
    if (heard || ((card.slotted || card.voiced || newer) && !canFill(card.beats, at.fill ?? {}))) continue
    if (card.rank > rank) {
      rank = card.rank
      eligible.length = 0
      total = 0
    }
    const weight = weightOf(card, at, since, window)
    eligible.push({ card, weight })
    total += weight
  }
  if (!eligible.length) return undefined
  let roll = at.random() * total
  let picked = eligible[eligible.length - 1]
  for (const entry of eligible) {
    roll -= entry.weight
    if (roll < 0) {
      picked = entry
      break
    }
  }
  return { card: picked.card, why: { tier: picked.card.tier, matched: matchedOf(picked.card, at), candidates: eligible.length } }
}

/**
 * How many cards could play at a listener's spot by its place alone: those of the director's moments whose place
 * needs are met somewhere within hearing. `spot` is `placeFacts` for the hearing square. The pace counted this way
 * until phase 1d; it is still what the wrapper falls back on for a listener the director hasn't met yet, and what
 * the harness reports as a spot's pool.
 * @param {import("./cards.mjs").Content} content
 * @param {import("./facts.mjs").Facts} spot
 * @param {{ playUnreviewed?: boolean, struck?: ReadonlySet<string>, moments?: readonly string[] }} [options]
 */
export function countFitting(content, spot, { playUnreviewed = false, struck, moments = ["idle", "exchange"] } = {}) {
  let count = 0
  for (const moment of moments) {
    for (const card of content.byMoment.get(moment) ?? []) if ((card.reviewed || playUnreviewed) && !struck?.has(card.id) && holdsAll(card.place, spot)) count++
  }
  return count
}

/**
 * A free bot near a listener, for the pace: the place facts where it stands, its speaker facts, and whether another
 * free bot stands close enough to be its partner in an exchange.
 * @typedef {{ place: import("./facts.mjs").Facts, facts: import("./facts.mjs").Facts, paired: boolean }} Nearby
 */

/**
 * How many cards a free bot near a listener can say (spec 01, "The pace", as changed on 2026-12-10): a solo card
 * counts when one of the bots meets its place needs where it stands and its part's needs; an exchange counts when
 * one bot with a partner in reach can be its a and another such bot its b. Counting by place alone asked the
 * Priests at the church for more lines than they could say. It is an estimate for the pace, not a casting: who
 * stands next to whom is asked only as `paired`.
 *
 * Two counts come back. `sayable` is every such card, the upstream's tagged lines included, since the wrapper says
 * those in place of his own: it sets the gap. `addable` leaves his lines out: it is what the director itself may
 * add, and with none of those it has nothing to try.
 * @param {import("./cards.mjs").Content} content
 * @param {readonly Nearby[]} nearby
 * @param {{ playUnreviewed?: boolean, struck?: ReadonlySet<string> }} [options]
 * @returns {{ sayable: number, addable: number }}
 */
export function countSayable(content, nearby, { playUnreviewed = false, struck } = {}) {
  const counts = { sayable: 0, addable: 0 }
  if (!nearby.length) return counts
  // A card counts for a bot only when each of its beats for that part leaves the bot something to say in its voice.
  const voiceSets = new Map(nearby.map(who => [who, voicesOf(who.facts)]))
  const speaks = (/** @type {import("./cards.mjs").Card} */ card, /** @type {Nearby} */ who, /** @type {string} */ part = "a") => {
    const own = voiceSets.get(who)
    if (!card.voiced && !isNewer(own)) return true
    const fill = { voices: { [part]: own ?? new Set() } }
    return card.beats.every(beat => beat.who !== part || !beat.say.length || variantsFor(beat, fill).length > 0)
  }
  const paired = nearby.filter(who => who.paired)
  const count = (/** @type {import("./cards.mjs").Card} */ card) => {
    counts.sayable++
    if (!card.pool) counts.addable++
  }
  for (const card of content.byMoment.get("idle") ?? []) {
    if ((!card.reviewed && !playUnreviewed) || struck?.has(card.id)) continue
    if (nearby.some(who => holdsAll(card.cast.a, who.facts) && holdsAll(card.place, who.place) && speaks(card, who))) count(card)
  }
  if (paired.length < 2) return counts
  for (const card of content.byMoment.get("exchange") ?? []) {
    if ((!card.reviewed && !playUnreviewed) || struck?.has(card.id)) continue
    const first = paired.findIndex(who => holdsAll(card.cast.a, who.facts) && holdsAll(card.place, who.place) && speaks(card, who))
    if (first >= 0 && paired.some((who, index) => index !== first && holdsAll(card.cast.b, who.facts) && speaks(card, who, "b"))) count(card)
  }
  return counts
}
