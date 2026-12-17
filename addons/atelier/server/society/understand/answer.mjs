// @ts-check
// Atelier (spec 02, "Slots and moments" and "How a card is chosen"): from a reading and the bot's
// plain views to the moment, facts and slots an answer is built from, then picks an answer card and fills it. A
// card's variants are the ones the bot's voice and leaning may say, as Town talk decides it (../lines.mjs
// `variantsFor`: its own voice's variants when the card has any, else the ordinary ones, and for the ten newer voices
// only those marked neutral). Among the cards that fit (the moment, their needs, a variant that fills), cards with
// variants in the bot's own voice come first; then cards this player hasn't heard within the no-repeat window; then
// those with the most needs met; one of those is picked at random. A card is never refused for want of a fresh one:
// if every fitting card was heard recently, the least recently heard is said, because an answer must come. A filled
// message longer than the chat allows is split at a sentence end, into at most three messages. Facts, slots, the
// clock and the random function are passed in; it must not reach into bots, read files or read a clock.
import { articleOf, lineLimit, messagesMost, variantsFor } from "../lines.mjs"
import { placeFacts, whereInTown } from "./places.mjs"
import { gearFacts, gearFilled, gearPieces, goingFacts, headPiece, headPositions, joinAnd, joinOr, keepsWhereaboutsPrivate, levelFacts, partyAnswer } from "./truth.mjs"

/**
 * @typedef {import("./schema.mjs").AnswerCard} AnswerCard
 * @typedef {object} Ask
 * @property {string} moment
 * @property {Record<string, string | boolean | undefined>} facts  answer facts (schema.mjs `answerFacts`)
 * @property {Record<string, string | null | undefined>} slots  slot fills; undefined or null can't be filled
 * @property {ReadonlySet<string>} [voices]  the bot's voice and leaning (the observer's `cast`)
 * @property {string} listener  the player's character name, as heard memory keys a listener
 * @property {{ heardAt(listener: string, card: string): number | undefined }} [heard]  Town talk's heard memory
 * @property {number} now
 * @property {number} window  the no-repeat window, ms
 * @property {boolean} [playUnreviewed]  whether cards the host hasn't read may play
 * @property {() => number} random
 */

/**
 * Whether a card's needs hold.
 * @param {AnswerCard} card
 * @param {Ask} ask
 */
function needsHold(card, ask) {
  for (const need of card.needs) {
    if (need.op === "is") {
      const value = Object.hasOwn(ask.slots, need.fact) ? ask.slots[need.fact] : ask.facts[need.fact]
      const present = need.fact in ask.slots ? value !== undefined && value !== null && value !== "" : value === true
      if (present !== need.value) return false
      continue
    }
    const value = ask.facts[need.fact]
    const has = typeof value === "string" && need.values.includes(value)
    if (need.op === "none" ? has : !has) return false
  }
  return true
}

/** An article written right before a slot: "a {job}", "An {place.name}". */
const articleBefore = /(^|[^A-Za-z'])(a|an|A|An) $/

/**
 * A message filled, or undefined when a slot can't be. An "a" or "an" written right before a slot becomes the article
 * the filled name takes, by Town talk's own rule (../lines.mjs `articleOf`): "a {job}" says "an Acolyte" and "a
 * Knight", "a {place.name}" says "an Inn". Capitalised when the line wrote "A".
 * @param {import("./schema.mjs").Message} message
 * @param {Record<string, string | null | undefined>} slots
 */
function fillMessage(message, slots) {
  let text = ""
  for (const part of message.parts) {
    if ("text" in part) {
      text += part.text
      continue
    }
    const value = slots[part.slot]
    if (value === undefined || value === null || value === "") return undefined
    const written = articleBefore.exec(text)
    if (written) {
      const an = articleOf(value)
      text = `${text.slice(0, text.length - written[2].length - 1)}${written[2].startsWith("A") ? an[0].toUpperCase() + an.slice(1) : an} `
    }
    text += value
  }
  return text
}

/**
 * Splits a message longer than the chat allows at sentence ends, packing sentences into as few messages as fit.
 * Undefined when one sentence alone is too long.
 * @param {string} text
 */
export function splitMessage(text) {
  if (text.length <= lineLimit) return [text]
  const sentences = text.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g)?.map(sentence => sentence.trim()).filter(Boolean) ?? [text]
  /** @type {string[]} */
  const out = []
  for (const sentence of sentences) {
    if (sentence.length > lineLimit) return undefined
    const last = out.at(-1)
    if (last !== undefined && last.length + 1 + sentence.length <= lineLimit) out[out.length - 1] = `${last} ${sentence}`
    else out.push(sentence)
  }
  return out
}

/**
 * A variant filled into chat messages, or undefined when it can't be filled or won't fit in three.
 * @param {import("./schema.mjs").Variant} variant
 * @param {Record<string, string | null | undefined>} slots
 */
export function fillVariant(variant, slots) {
  /** @type {string[]} */
  const out = []
  for (const message of variant) {
    const text = fillMessage(message, slots)
    if (text === undefined) return undefined
    const pieces = splitMessage(text)
    if (!pieces) return undefined
    out.push(...pieces)
  }
  return out.length <= messagesMost ? out : undefined
}

/**
 * The variants of a card's beat this bot may say and that fill, and whether they are its own voice's.
 * @param {AnswerCard} card
 * @param {Ask} ask
 */
function fillable(card, ask) {
  const beat = card.beats[0]
  /** @type {string[][]} */
  const found = []
  if (!beat) return { found, own: false }
  // Town talk's rule reads only a variant's `voices` and `neutral`, so the answer unit's messages pass through as they are.
  const may = /** @type {import("./schema.mjs").Variant[]} */ (/** @type {unknown} */ (variantsFor({ who: "a", say: /** @type {any} */ (beat.say) }, { voices: ask.voices ? { a: ask.voices } : undefined })))
  const voices = ask.voices
  const own = Boolean(voices) && may.some(variant => variant.voices?.some(id => /** @type {ReadonlySet<string>} */ (voices).has(id)))
  for (const variant of may) {
    const messages = fillVariant(variant, ask.slots)
    if (messages) found.push(messages)
  }
  return { found, own }
}

/**
 * Picks and fills an answer card, or undefined when none fits (the caller then has no line, and must not have
 * claimed the message: spec 02, "Every path that takes a message ends in a line").
 * @param {ReadonlyMap<string, readonly AnswerCard[]>} byMoment  the unit's playable cards (content.mjs)
 * @param {Ask} ask
 * @returns {{ card: AnswerCard, messages: string[], emote?: string } | undefined}
 */
export function chooseAnswer(byMoment, ask) {
  /** @type {{ card: AnswerCard, variants: string[][], heardAt: number | undefined }[]} */
  const own = []
  /** @type {typeof own} */
  const ordinary = []
  for (const card of byMoment.get(ask.moment) ?? []) {
    if (card.retired || (!card.reviewed && !ask.playUnreviewed)) continue
    if (!needsHold(card, ask)) continue
    const { found, own: inOwnVoice } = fillable(card, ask)
    if (!found.length) continue
    const entry = { card, variants: found, heardAt: ask.heard?.heardAt(ask.listener, card.id) }
    ;(inOwnVoice ? own : ordinary).push(entry)
  }
  const preferred = own.length ? own : ordinary
  if (!preferred.length) return undefined
  // Cards heard within the window go first (the lead's review of 2a): a lone fuller card must not repeat while
  // others fit. Then the cards with the most needs met, as Town talk weighs a card by its needs (spec 01): a fuller
  // answer ("you'll need job level 40 as a Mage") is said when its facts are there, the shorter one only when not.
  const fresh = preferred.filter(entry => entry.heardAt === undefined || ask.now - entry.heardAt >= ask.window)
  const pool = fresh.length ? fresh : preferred
  const most = Math.max(...pool.map(entry => entry.card.needs.length))
  const fitting = pool.filter(entry => entry.card.needs.length === most)
  const chosen = fresh.length
    ? fitting[Math.floor(ask.random() * fitting.length)]
    : fitting.reduce((oldest, entry) => ((entry.heardAt ?? 0) < (oldest.heardAt ?? 0) ? entry : oldest))
  return { card: chosen.card, messages: chosen.variants[Math.floor(ask.random() * chosen.variants.length)], emote: chosen.card.beats[0]?.emote }
}

/**
 * Everything an answer is built from, as plain views (the observer builds them in phase 2b).
 * @typedef {object} Scene
 * @property {{ name: string, accountId?: number, cell?: import("./places.mjs").Cell }} asker  `cell`: where the bot sees them, if it does
 * @property {object} self  the bot answering, as plain values
 * @property {string} self.map
 * @property {import("./places.mjs").Cell} self.position
 * @property {number} self.level
 * @property {number} self.jobId  the server's job id (`look.job`)
 * @property {number} [self.jobLevel]
 * @property {readonly import("./truth.mjs").Worn[]} [self.equipped]  undefined until the inventory arrives
 * @property {ReadonlyMap<number, number>} [self.skills]  undefined until the skill list arrives
 * @property {import("./truth.mjs").PartyView} self.party
 * @property {import("./truth.mjs").GoingView} self.going
 * @property {{ width: number, height: number }} [size]  the bot's map grid
 * @property {(map: string, cell: import("./places.mjs").Cell) => { name: string, kind?: string } | undefined} [districtAt]
 * @property {(helper: string, map: string) => readonly import("./places.mjs").Cell[]} [seen]
 * @property {{ warper?: { position: import("./places.mjs").Cell, mode: "all" | "towns_only" } }} [routing]
 * @property {{ has(name: string): boolean }} roster  every bot's name
 * @property {ReturnType<typeof import("./install.mjs").installNames>} names
 * @property {import("./content.mjs").Tables} tables
 * @property {ReturnType<typeof import("./places.mjs").createRoutes>} [routes]
 * @property {ReadonlySet<string>} [towns]  the town maps, for "where are you"
 * @typedef {{ moment: string, facts: Ask["facts"], slots: Ask["slots"], links?: { pieces: import("./links.mjs").Piece[], filled: string[] } }} Composed
 *   `links`: for a gear answer, what the bot wears and the text its gear slots were filled with, for its links (links.mjs)
 */

/**
 * The moment, facts and slots for answering a reading, from the bot's real state at this moment (spec 02, "Truth").
 * Undefined when a fact the answer needs is not known yet (the inventory or the skill list not in after sign-in),
 * so the message passes to his code. A buff request never comes here: his bots cast it (spec 02 rule 3).
 * @param {import("./match.mjs").Understood} reading
 * @param {Scene} scene
 * @returns {Composed | undefined}
 */
export function composeAnswer(reading, scene) {
  const { self: me, names } = scene
  /** @type {Ask["slots"]} */
  const slots = { asker: scene.asker.name }
  /** @type {Ask["facts"]} */
  const facts = { "ask.crowd": reading.crowd }
  switch (reading.intent) {
    case "gear": {
      const gear = gearFacts(me.equipped, names)
      if (!gear) return undefined
      // The whole outfit is listed from a weapon and an armor; a bot missing either answers as to "what are you
      // using", weapon first, which has a line for no weapon too.
      const part = reading.ask === "all" && (!gear.weapon || !gear.armor) ? "unspecified" : reading.ask ?? "unspecified"
      // One position of the head ("what ears are those?", "what's your mouth item?"): only what is there, the costume
      // a player sees and the real headgear under it.
      if (Object.hasOwn(headPositions, part) && part !== "head") {
        const piece = headPiece(me.equipped, /** @type {keyof typeof headPositions} */ (part), names)
        if (!piece) return undefined
        const filled = { ...slots, "gear.pieceCostume": piece.costume, "gear.pieceHidden": piece.hidden, "gear.pieceShown": piece.shown, "gear.spot": piece.spot }
        return { moment: "answer.gear", facts: { ...facts, "ask.part": part }, slots: filled, links: { pieces: gearPieces(me.equipped, names), filled: gearFilled(filled) } }
      }
      const slot = part === "accessory" ? "accessories" : part === "unspecified" || part === "all" ? "weapon" : part
      // A part whose item has no name on this install is passed to his code (spec 02, "Truth").
      if (gear[slot] === undefined) return undefined
      for (const [key, value] of Object.entries(gear)) slots[`gear.${key}`] = value
      // The whole head, split as a position is: which costume shows, which real headgear it hides, which still shows.
      const head = headPiece(me.equipped, "head", names)
      if (head) Object.assign(slots, { "gear.pieceCostume": head.costume, "gear.pieceHidden": head.hidden, "gear.pieceShown": head.shown })
      return { moment: "answer.gear", facts: { ...facts, "ask.part": part }, slots, links: { pieces: gearPieces(me.equipped, names, { cards: part === "cards" }), filled: gearFilled(slots) } }
    }
    case "level": {
      const level = levelFacts(me, names)
      return { moment: "answer.level", facts: { ...facts, "ask.what": reading.ask ?? "level", "level.trans": level.trans }, slots: { ...slots, level: level.level, job: level.job, jobLevel: level.jobLevel } }
    }
    case "bot":
      return { moment: "answer.bot", facts: { ...facts, "ask.polarity": reading.ask === "human" || reading.ask === "either" ? reading.ask : "bot" }, slots }
    case "party": {
      const answer = partyAnswer(me.party, scene.roster, scene.asker)
      if (answer === "hired") return { moment: "answer.party.hired", facts, slots }
      if (answer === "inParty" || answer === "battleground") return { moment: "answer.party.no", facts: { ...facts, "party.answer": answer }, slots }
      if (reading.follow && answer === "yes") return { moment: "answer.party.follow", facts: { ...facts, "ask.follow": true }, slots }
      return { moment: "answer.party", facts: { ...facts, "party.answer": answer, "ask.follow": reading.follow }, slots }
    }
    case "going": {
      if (keepsWhereaboutsPrivate(me.party, scene.roster, scene.asker)) return { moment: "answer.withSomeone", facts, slots }
      if (reading.ask === "here") {
        const town = scene.towns?.has(me.map) ? names.map(me.map) : undefined
        const where = town ? whereInTown(scene.districtAt?.(me.map, me.position), me.position, scene.size) : undefined
        return { moment: "answer.here", facts, slots: { ...slots, "here.town": town ?? names.map(me.map), "here.where": where } }
      }
      const going = goingFacts(me.going, names)
      return {
        moment: "answer.going", facts: { ...facts, "ask.what": reading.ask ?? "going", "going.kind": going.kind },
        slots: { ...slots, "going.place": going.place, "going.giver": going.giver, "going.monster": going.monster, "going.map": going.map },
      }
    }
    case "where": {
      if (!reading.place) return undefined
      const from = reading.from?.slice("town:".length)
      const elsewhere = from !== undefined && from !== me.map
      // A hired bot, or one in a party with a player, never gives away where it is (rule 10): a place answer
      // measured from its own position, to someone who can't see it, is kept to itself; one measured from a town
      // the asker named may still be given (the lead's decision on 2b).
      if (!elsewhere && !scene.asker.cell && keepsWhereaboutsPrivate(me.party, scene.roster, scene.asker)) return { moment: "answer.withSomeone", facts, slots }
      const place = placeFacts(reading.place, {
        map: elsewhere ? from : me.map, origin: elsewhere ? undefined : scene.asker.cell ?? me.position,
        fromPlayer: !elsewhere && Boolean(scene.asker.cell), size: elsewhere ? undefined : scene.size,
        districtAt: scene.districtAt, seen: scene.seen, routing: elsewhere ? undefined : scene.routing,
      }, { places: scene.tables.places, names, routes: scene.routes })
      if (place.kind === "unknown") return { moment: "answer.unknown", facts, slots }
      const type = reading.place.includes(":") ? reading.place.split(":")[0] : scene.tables.places.helpers.some(row => row.id === reading.place) ? "helper" : "service"
      return {
        moment: "answer.where",
        facts: {
          ...facts, "place.kind": place.kind, "place.type": type, "place.fromPlayer": !elsewhere && Boolean(scene.asker.cell),
          "route.kind": place.routeKind, "route.arrives": place.routeArrives, "route.fromHere": !elsewhere,
        },
        slots: {
          ...slots, "place.name": place.name, "place.direction": place.direction, "place.distance": place.distance,
          "place.where": place.where, "place.town": place.town, "place.others": place.others, "place.needs": place.needs,
          "route.first": place.routeFirst, "route.to": place.routeTo,
        },
      }
    }
    case "hasBuff": {
      if (!me.skills) return undefined
      const skills = me.skills
      const asked = scene.tables.buffs.filter(buff => reading.buffs.includes(buff.id))
      if (asked.length === 1) {
        const name = names.skill(asked[0].skill)
        if (!name) return undefined
        return { moment: "answer.hasBuff", facts: { ...facts, "hasBuff.has": (skills.get(asked[0].skill) ?? 0) > 0 }, slots: { ...slots, "buff.name": name } }
      }
      // "Do you have any buffs?": the ones it has that reach a player outside its party. Several asked: the ones it
      // has, and the ones it lacks by name, never "any buffs" when it has others (the lead's review of 2a).
      const pool = asked.length ? asked : scene.tables.buffs.filter(buff => buff.anyone)
      const had = pool.filter(buff => (skills.get(buff.skill) ?? 0) > 0).map(buff => names.skill(buff.skill))
      const lacked = asked.filter(buff => !((skills.get(buff.skill) ?? 0) > 0)).map(buff => names.skill(buff.skill))
      if (had.some(name => !name) || lacked.some(name => !name)) return undefined
      return {
        moment: "answer.hasBuff", facts: { ...facts, "hasBuff.has": had.length > 0 },
        slots: {
          ...slots, "buff.list": had.length ? joinAnd(/** @type {string[]} */ (had)) : undefined,
          "buff.missing": lacked.length ? joinOr(/** @type {string[]} */ (lacked)) : undefined,
        },
      }
    }
    default:
      return undefined
  }
}
