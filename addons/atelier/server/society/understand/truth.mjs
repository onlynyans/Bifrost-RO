// @ts-check
// Atelier (spec 02, "Truth"): the fact readers for answers about the bot itself, as pure functions
// over plain views the observer builds (phase 2b): the gear it has on, its level and class, whether it would join a
// player's party and stay, where it is going, and which of the buffs asked for it may cast. Every answer is built
// from these at the moment it is given, never from a written claim or the player's words. The upstream's values (his
// gear masks, map rules, party and hiring conditions) are read from his exports or worked out the way his private
// methods do, never copied. It must not reach into bots, read files or read a clock.
import { wear } from "../../../../../server/bots/builds.mjs"
import { isBattlegroundMap } from "../../../../../server/bots/battle.mjs"
import { isCastleMap } from "../../../../../server/bots/siege.mjs"
import { isReborn } from "../facts.mjs"

/**
 * One item the bot wears, as his `worldView` reads it, with its card slots.
 * @typedef {{ id: number, refine?: number, location: number, cards?: readonly number[] }} Worn
 * @typedef {object} NameLookups  the install's names (install.mjs `installNames`)
 * @property {(id: number) => string | undefined} item
 * @property {(id: number) => boolean} isCard
 * @property {(id: number) => string | undefined} job
 * @property {(id: number) => string | undefined} [monster]
 * @property {(id: string) => string | undefined} [map]
 * @property {(id: number) => string | undefined} [skill]
 */

/** The gear parts a player can ask about, in the order "show me everything" lists them. */
export const gearParts = Object.freeze(["weapon", "shield", "armor", "garment", "shoes", "accessories", "headgear"])
/**
 * Which of his wear masks (server/bots/builds.mjs `wear`) make each part; costumes and arrows are left out, as in his
 * `worldView`. Costumes are a fact of their own (`costume`), since they are what a player sees on a bot's head.
 */
const partMasks = Object.freeze({
  weapon: wear.rightHand,
  shield: wear.leftHand,
  armor: wear.armor,
  garment: wear.garment,
  shoes: wear.shoes,
  accessories: wear.accLeft | wear.accRight,
  headgear: wear.headTop | wear.headMid | wear.headLow,
})
const numberWords = ["no", "one", "two", "three", "four"]

/**
 * Whether an item's name is a plural ("Variant Shoes", "Sunglasses"): the thing named ends in a single "s". In "Skin
 * of Ventus" that is the skin, and a name like Gladius, Damascus, Nemesis or Kronos is one thing. @param {string} name
 */
const isPlural = name => {
  const thing = name.split(" of ")[0]
  return /[^s]s$/.test(thing) && !/(?:us|is|os)$/.test(thing)
}

/**
 * A name with its article, the way a player types it out: "a +10 Zweihander", "an Orcish Axe", "+9 Variant Shoes"
 * (a plural takes none).
 * @param {string} name
 * @param {number} refine
 */
export function withArticle(name, refine) {
  const plural = isPlural(name)
  if (refine > 0) return plural ? `+${refine} ${name}` : `a +${refine} ${name}`
  if (plural) return name
  // The article goes by the sound: "a Unicorn Horn", "a Used Mage Coat", "a Europe Baseball Cap", "an Honor Gold Ring".
  const vowel = /^(?:hono|hour)/i.test(name) || (/^[aeiou]/i.test(name) && !/^(?:uni[^mn]|use|eu|one\b)/i.test(name))
  return `${vowel ? "an" : "a"} ${name}`
}

/**
 * Cards counted and named: "two Abysmal Knight Cards and a Mantis Card". Ids the install doesn't list as cards are
 * skipped: a slot can hold a marker for a forged or named item, which is not a card (spec 02, "Truth"). Undefined
 * when a card has no name on this install.
 * @param {readonly number[]} ids
 * @param {NameLookups} names
 */
export function cardsPhrase(ids, names) {
  /** @type {Map<number, number>} */
  const counts = new Map()
  for (const id of ids) if (Number.isInteger(id) && id > 0 && names.isCard(id)) counts.set(id, (counts.get(id) ?? 0) + 1)
  /** @type {string[]} */
  const parts = []
  for (const [id, count] of counts) {
    const name = names.item(id)
    if (!name) return undefined
    parts.push(count === 1 ? withArticle(name, 0) : `${numberWords[count] ?? count} ${name.endsWith("s") ? name : `${name}s`}`)
  }
  return joinAnd(parts)
}

/** "a", "a and b", "a, b and c". @param {readonly string[]} list */
export function joinAnd(list) {
  if (list.length <= 1) return list[0] ?? ""
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`
}

/** "a", "a or b", "a, b or c": what a bot lacks ("I don't have Increase AGI or Gloria", never "and"). @param {readonly string[]} list */
export function joinOr(list) {
  if (list.length <= 1) return list[0] ?? ""
  return `${list.slice(0, -1).join(", ")} or ${list.at(-1)}`
}

/** The costume headgear slots, upper, middle and lower: Pre-Renewal has no costume garments (builds.mjs `costumes`). */
const costumeMask = wear.costumeTop | wear.costumeMid | wear.costumeLow

/**
 * The gear formatter: each part's phrase (refine, name, counted cards), null for a part with nothing on it, and
 * `cards` for every card in the gear. Undefined when the inventory hasn't arrived yet after sign-in; a part whose
 * item has no name on this install is undefined, so an answer about it passes to his code. `costume` names the
 * costume headgear it wears, upper first, without the install's "Costume " ("a Bunny Band and Sunglasses"): Bifrost's
 * bots wear look-only copies of Pre-Renewal headgear in the costume slots (builds.mjs `costumeFor`), and that is
 * what a player sees on a bot's head, not its real headgear.
 * @param {readonly Worn[] | undefined} equipped
 * @param {NameLookups} names
 * @returns {Record<string, string | null | undefined> | undefined}
 */
export function gearFacts(equipped, names) {
  if (!equipped) return undefined
  /** @type {Record<string, string | null | undefined>} */
  const facts = {}
  /** @type {number[]} */
  const allCards = []
  let cardsKnown = true
  for (const part of gearParts) {
    const mask = partMasks[/** @type {keyof typeof partMasks} */ (part)]
    // A two-handed weapon covers both hands; it is the weapon, not a shield.
    const items = equipped.filter(item => (item.location & mask) && !(part === "shield" && item.location & wear.rightHand))
    if (!items.length) {
      facts[part] = null
      continue
    }
    const phrases = items.map(item => itemPhrase(item, names))
    for (const item of items) allCards.push(...(item.cards ?? []))
    facts[part] = phrases.every(Boolean) ? joinAnd(/** @type {string[]} */ (phrases)) : undefined
    if (facts[part] === undefined) cardsKnown = false
  }
  const cards = cardsKnown ? cardsPhrase(allCards, names) : undefined
  facts.cards = cards === undefined ? undefined : cards || null
  facts.costume = costumePhrase(equipped.filter(item => item.location & costumeMask), names)
  return facts
}

/**
 * One worn item as a player types it out: "a +10 Zweihander with two Abysmal Knight Cards in it", "Variant Shoes
 * with a Verit Card in them" (the same plural test withArticle uses). Undefined when the install doesn't name it.
 * @param {Worn} item @param {NameLookups} names
 */
function itemPhrase(item, names) {
  const name = names.item(item.id)
  const cards = cardsPhrase(item.cards ?? [], names)
  if (!name || cards === undefined) return undefined
  return cards ? `${withArticle(name, item.refine ?? 0)} with ${cards} in ${isPlural(name) ? "them" : "it"}` : withArticle(name, item.refine ?? 0)
}

/**
 * What the bot wears, each piece with the words its gear phrase names it by ("+10 Zweihander", "Variant Shoes", and a
 * costume as "Bunny Band", without the install's "Costume "), for its link in the chat (links.mjs). With `cards`, its
 * cards too, each once, named as a card answer names one alone ("Mantis Card"): asked about cards, the cards are what
 * is linked; in an answer about a piece, they stay words after it, and the piece's window shows them.
 * @param {readonly Worn[] | undefined} equipped
 * @param {NameLookups} names
 * @param {{ cards?: boolean }} [options]
 * @returns {import("./links.mjs").Piece[]}
 */
export function gearPieces(equipped, names, { cards = false } = {}) {
  /** @type {import("./links.mjs").Piece[]} */
  const pieces = []
  for (const item of equipped ?? []) {
    const name = names.item(item.id)
    if (!name) continue
    const costume = Boolean(item.location & costumeMask)
    const refine = costume ? 0 : item.refine ?? 0
    const words = costume ? name.replace(/^Costume\s+/i, "") : refine > 0 ? `+${refine} ${name}` : name
    pieces.push({ words, item: { id: item.id, refine, cards: (item.cards ?? []).slice(0, 4), location: item.location } })
  }
  if (cards) {
    const seen = new Set()
    for (const id of (equipped ?? []).flatMap(item => item.cards ?? [])) {
      const name = names.item(id)
      if (seen.has(id) || !name || !names.isCard(id)) continue
      seen.add(id)
      pieces.push({ words: name, item: { id, gear: false } })
    }
  }
  return pieces
}

/**
 * The text a gear answer's slots were filled with, where its pieces' links may go (links.mjs): every `gear.*` slot
 * but the place on the head it names.
 * @param {Record<string, string | null | undefined>} slots
 */
export const gearFilled = slots => Object.entries(slots).filter(([key, value]) => key.startsWith("gear.") && key !== "gear.spot" && typeof value === "string" && value).map(([, value]) => /** @type {string} */ (value))

/** Costume pieces, upper first, without the install's "Costume ": null for none, undefined for one it doesn't name. @param {readonly Worn[]} worn @param {NameLookups} names */
function costumePhrase(worn, names) {
  if (!worn.length) return null
  const looks = [...worn].sort((a, b) => a.location - b.location).map(item => names.item(item.id)?.replace(/^Costume\s+/i, ""))
  return looks.every(Boolean) ? joinAnd(looks.map(look => withArticle(/** @type {string} */ (look), 0))) : undefined
}

/**
 * Where on the head a player can ask about, by the game's three headgear positions: upper (ears, ribbons, hats),
 * middle (glasses), lower (masks, beards), and the face (middle and lower together). Each names its real headgear
 * slot and its costume slot (server/bots/builds.mjs `wear`), and where it is, in words a line can say.
 */
export const headPositions = Object.freeze({
  // Each place says only that position, so "nothing there" stays true with something worn elsewhere on the head.
  upper: { real: wear.headTop, costume: wear.costumeTop, spot: "on top of my head" },
  middle: { real: wear.headMid, costume: wear.costumeMid, spot: "over my eyes" },
  lower: { real: wear.headLow, costume: wear.costumeLow, spot: "around my mouth" },
  face: { real: wear.headMid | wear.headLow, costume: wear.costumeMid | wear.costumeLow, spot: "on my face" },
  // The whole head, for "what's on your head?" and "what are you wearing?": which costume shows, and which real
  // headgear still shows beside it (a test world bot wore costume over its upper and lower headgear and real
  // Sunglasses in plain sight; "it's just costume headgear" was not true of those).
  head: { real: wear.headTop | wear.headMid | wear.headLow, costume: wear.costumeTop | wear.costumeMid | wear.costumeLow, spot: "on my head" },
})

/** Each single headgear position, with its real and costume slots, for telling hidden real headgear from shown. */
const singlePositions = [headPositions.upper, headPositions.middle, headPositions.lower]

/**
 * What a bot wears at one position of its head (the face is the middle and lower together): the costume piece a
 * player sees there; the real headgear a costume hides (in the same single position); and the real headgear that
 * still shows, where no costume covers it. An item that spans several positions counts at each; one that is covered
 * in any of them counts as hidden. Undefined when the inventory hasn't arrived or the install doesn't name an item.
 * @param {readonly Worn[] | undefined} equipped
 * @param {keyof typeof headPositions} position
 * @param {NameLookups} names
 * @returns {{ costume: string | null, hidden: string | null, shown: string | null, spot: string } | undefined}
 */
export function headPiece(equipped, position, names) {
  if (!equipped) return undefined
  const at = headPositions[position]
  const costume = costumePhrase(equipped.filter(item => item.location & at.costume), names)
  const covered = singlePositions.filter(one => (one.real & at.real) && equipped.some(item => item.location & one.costume)).reduce((mask, one) => mask | one.real, 0)
  const reals = equipped.filter(item => item.location & at.real)
  /** @param {readonly Worn[]} list */
  const phrase = list => {
    if (!list.length) return null
    const phrases = list.map(item => itemPhrase(item, names))
    return phrases.every(Boolean) ? joinAnd(/** @type {string[]} */ (phrases)) : undefined
  }
  const hidden = phrase(reals.filter(item => item.location & covered))
  const shown = phrase(reals.filter(item => !(item.location & covered)))
  if (costume === undefined || hidden === undefined || shown === undefined) return undefined
  return { costume, hidden, shown, spot: at.spot }
}


/**
 * Level and class: base level, the class in the install's words, the job level (the build's, which every bot is set
 * up at), and whether it is reborn. The class is the server's job id (`look.job`), not his roster's, so a bot that
 * plays a new class is named as it plays.
 * @param {{ level: number, jobId: number, jobLevel?: number }} view
 * @param {NameLookups} names
 */
export function levelFacts(view, names) {
  return {
    level: String(view.level),
    job: names.job(view.jobId),
    jobLevel: Number.isInteger(view.jobLevel) ? String(view.jobLevel) : undefined,
    trans: isReborn(view.jobId),
  }
}

/**
 * @typedef {{ name: string, accountId?: number, online?: boolean, leader?: boolean }} Member
 * @typedef {object} PartyView
 * @property {string} [role]  his roster role ("battleground" for battleground bots)
 * @property {number} [accountId]  the bot's own
 * @property {{ members: readonly Member[] } | undefined} [party]
 * @property {{ owner?: { accountId?: number, name?: string }, benched?: boolean } | undefined} [companion]
 */

/**
 * His `#partyLeader`, worked out again from the same fields (it is private; a seam test reads its source in 2b): the
 * leader who is a player, else an online player, else the leader.
 * @param {readonly Member[]} members
 * @param {{ has(name: string): boolean }} roster  bot names
 */
export function partyLeader(members, roster) {
  return members.find(member => member.leader && !roster.has(member.name))
    ?? members.find(member => !roster.has(member.name) && member.online)
    ?? members.find(member => member.leader)
}

/**
 * His `#withParty`: some other online member is a player.
 * @param {PartyView} view
 * @param {{ has(name: string): boolean }} roster
 */
export function withPlayers(view, roster) {
  return Boolean(view.party?.members.some(member => member.online && member.accountId !== view.accountId && !roster.has(member.name)))
}

/**
 * Whether the bot would join this player's party and stay (spec 02, "Will you party with me?"): `#onPartyInvite`'s
 * conditions (not a battleground bot; not in a party whose leader is an online player) and the hiring rule his
 * `worldPulse` applies afterwards (a benched companion leaves any party; a hired one leaves a party its hirer
 * doesn't lead).
 * @param {PartyView} view
 * @param {{ has(name: string): boolean }} roster
 * @param {{ name: string, accountId?: number }} asker
 * @returns {"yes" | "inParty" | "withYou" | "hired" | "battleground"}
 */
export function partyAnswer(view, roster, asker) {
  if (view.role === "battleground") return "battleground"
  const owner = view.companion?.owner
  if (view.companion?.benched) return "hired"
  if (owner && !(owner.accountId !== undefined && owner.accountId === asker.accountId) && !(owner.name && owner.name === asker.name)) return "hired"
  const leader = view.party ? partyLeader(view.party.members, roster) : undefined
  if (leader && leader.online && !roster.has(leader.name)) return leader.name === asker.name ? "withYou" : "inParty"
  return "yes"
}

/**
 * Whether the bot keeps where it is to itself: a hired bot, or one in a party with a player, never tells anyone
 * outside that party where it is or where it's going, since that is where its player is (spec 02, rule 10).
 * @param {PartyView} view
 * @param {{ has(name: string): boolean }} roster
 * @param {{ name: string }} asker
 */
export function keepsWhereaboutsPrivate(view, roster, asker) {
  const hired = Boolean(view.companion?.owner) && !view.companion?.benched
  const inside = view.party?.members.some(member => member.name === asker.name) ?? false
  return (hired || withPlayers(view, roster)) && !inside
}

/**
 * Where the bot is going and what it's doing, from his fields: the errand's current step, quest, MVP hunt or hunting
 * ground; a tour; a route's goal; home. Never his `life.goal` alone, which is a score, not a destination.
 * @typedef {object} GoingView
 * @property {string} map
 * @property {string} [home]  his `plan.home.map`
 * @property {{ kind: string, step?: string, giver?: { npc?: string, map?: string, mob?: number },
 *   mvp?: { mob?: number, map?: string }, ground?: string }} [errand]  `step`: his `steps[0]`
 * @property {string} [explore]  `worldExplore.zone.map`
 * @property {string} [routeGoal]  `route.goal`
 * @property {boolean} [resting]  sitting with the rest goal
 * @param {GoingView} view
 * @param {NameLookups} names
 * @returns {{ kind: string, place?: string, giver?: string, monster?: string, map?: string }}
 */
export function goingFacts(view, names) {
  const mapName = (/** @type {string | undefined} */ id) => (id ? names.map?.(id) : undefined)
  const errand = view.errand
  if (errand) {
    switch (errand.kind) {
      case "town":
        if (errand.step === "shop") return { kind: "shop", place: "the Tool Dealer" }
        if (errand.step === "storage") return { kind: "storage", place: "the Kafra" }
        if (errand.step === "save") return { kind: "save", place: "the Kafra" }
        return { kind: "unknown" }
      case "quest": {
        const giver = errand.giver?.npc
        const monster = errand.giver?.mob ? names.monster?.(errand.giver.mob) : undefined
        return giver && monster ? { kind: "quest", giver, monster, map: mapName(errand.giver?.map) } : { kind: "unknown" }
      }
      case "mvp": {
        const monster = errand.mvp?.mob ? names.monster?.(errand.mvp.mob) : undefined
        const map = mapName(errand.mvp?.map)
        return monster && map ? { kind: "mvp", monster, map } : { kind: "unknown" }
      }
      case "party": {
        const map = mapName(errand.ground)
        return map ? { kind: "hunt", map } : { kind: "unknown" }
      }
      default:
        // An errand kind the fork doesn't know: "I'm in the middle of something", which is true (spec 02, "Truth").
        return { kind: "unknown" }
    }
  }
  if (view.explore && view.explore !== view.map) {
    const map = mapName(view.explore)
    return map ? { kind: "explore", map } : { kind: "unknown" }
  }
  if (view.routeGoal && view.routeGoal !== view.map) {
    const map = mapName(view.routeGoal)
    if (view.routeGoal === view.home && map) return { kind: "home", map }
    return map ? { kind: "travel", map } : { kind: "unknown" }
  }
  if (view.resting) return { kind: "rest" }
  return { kind: "nothing" }
}

/**
 * The fork's PvP rule (spec 02, "Who may ask"): rAthena's PvP and arena map names. The bot code has no PvP list;
 * phase 2c checks this against the server's map flags, and a list read from the server replaces it only if that
 * check finds a map the rule misses.
 * @param {string} map
 */
export const isPvpMap = map => /^(pvp_|guild_vs)/i.test(String(map ?? ""))

/** A map where no requested buff is cast: a castle (his `isCastleMap`), a battleground (his `isBattlegroundMap`) or PvP. @param {string} map */
export const isNoActMap = map => isCastleMap(map) || isBattlegroundMap(map) || isPvpMap(map)

/**
 * One buff row from buffs.yaml, checked (content.mjs).
 * @typedef {object} Buff
 * @property {string} id  his skill's key in `skills` (server/bots/builds.mjs)
 * @property {number} skill  its id
 * @property {boolean} anyone  it reaches a player outside the caster's party
 * @property {readonly number[]} sp  SP by level, level 1 first
 * @property {readonly string[]} [noMaps]  map rules that forbid it beyond the general ones ("gvg")
 */

/**
 * @typedef {object} CasterView  the bot, as far as casting goes
 * @property {string} map
 * @property {ReadonlyMap<number, number> | undefined} skills  learned skill levels; undefined until the list arrives
 * @property {number} sp
 * @property {number} maxSp
 * @property {boolean} [dead]
 * @property {boolean} [inParty]  in any party
 * @property {boolean} [hired]
 * @property {boolean} [battleground]
 * @property {boolean} [fighting]  a target set, or hit in the last 5 seconds
 * @property {boolean} [busy]  at a vending stall or browsing one, in an NPC dialog, or in a Town talk script
 * @property {boolean} [away]  on an errand, touring, or not settled in its town routine ("walking somewhere")
 */

/**
 * Which of the buffs asked for the bot may cast, and if none, why (spec 02, "Which bots act" and "How often, and the
 * cost to the bot"). `state` is the reason the bot can't act at all, or "free"; each buff is "cast", "missing" (not
 * learned, or the skill list not in yet), "partyOnly" or "lowSp". SP is checked against the skill's cost at the
 * level the bot knows, keeping `reserve` of its SP for itself.
 * @param {CasterView} caster
 * @param {readonly Buff[]} asked
 * @param {{ reserve?: number }} [options]
 */
export function buffPlan(caster, asked, { reserve = 0.25 } = {}) {
  /** @type {"free" | "dead" | "noActMap" | "withSomeone" | "fighting" | "busy" | "away" | "noSkills"} */
  let state = "free"
  if (caster.dead) state = "dead"
  else if (caster.battleground || isNoActMap(caster.map)) state = "noActMap"
  else if (caster.inParty || caster.hired) state = "withSomeone"
  else if (caster.fighting) state = "fighting"
  else if (caster.busy) state = "busy"
  else if (caster.away) state = "away"
  else if (!caster.skills) state = "noSkills"
  let spLeft = caster.sp
  const keep = caster.maxSp * reserve
  const buffs = asked.map(buff => {
    const level = caster.skills?.get(buff.skill) ?? 0
    if (level <= 0) return { id: buff.id, status: "missing", level: 0 }
    if (!buff.anyone) return { id: buff.id, status: "partyOnly", level }
    const cost = buff.sp[Math.min(level, buff.sp.length) - 1] ?? Infinity
    if (spLeft - cost < keep) return { id: buff.id, status: "lowSp", level }
    spLeft -= cost
    return { id: buff.id, status: "cast", level }
  })
  return { state, buffs }
}
