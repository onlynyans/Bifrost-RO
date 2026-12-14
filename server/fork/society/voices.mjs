// @ts-check
// Bifrost fork, living world (spec 01, "Voices, after the fe-dialogue voices study"): the voice every bot talks in,
// and for ten of the voices the leaning inside it. Both are the fork's own: the 27 voice ids, their shares and the
// leanings come from the fe-dialogue skill (docs/living-world/skills/fe-dialogue/references/casting.md and
// voices.md, as the host approved them on 2026-12-10). A bot's voice is a weighted pick from a hash of its username,
// so it never changes: the casting page's base shares, plus a bonus for each voice its temperament, aspiration and
// class lean towards, less for those they lean away from. Its leaning is picked the same way with a hash salted
// differently, nudged by temperament. The pick depends on every weight and on the table's order, so a bot keeps the
// voice it was first given: `createVoiceBook` remembers it, and the layer saves the book (index.mjs). The pick is only
// for a bot the book doesn't know yet. It reads plain values and must not reach into bots, read files or a clock.

/** The 27 voice ids (casting.md, "The ids"), in the skill's order. */
export const voices = Object.freeze([
  "plain", "verdict", "devoted", "blunt", "proud", "precise", "courteous", "caretaker", "grand", "vain", "eager", "hearty",
  "teasing", "easy", "gentle", "shy", "ominous", "cold-certain", "polite-contempt", "indifferent", "sarcastic", "cutting",
  "arrogant", "gloomy", "mean", "direct", "mercenary",
])

/**
 * Each voice's share of the whole population before any leaning, in percent (casting.md, "How common each voice
 * is"). They add up to 100.
 * @type {Readonly<Record<string, number>>}
 */
export const baseShares = Object.freeze({
  plain: 18,
  gentle: 4, teasing: 4, caretaker: 4, eager: 4, easy: 4,
  hearty: 4, courteous: 4, blunt: 4, precise: 4,
  direct: 4, indifferent: 4, sarcastic: 4,
  devoted: 3, verdict: 3, proud: 3, shy: 3,
  gloomy: 3, mercenary: 3,
  grand: 2, vain: 2, ominous: 2,
  "cold-certain": 2, "polite-contempt": 2, arrogant: 2, mean: 2, cutting: 2,
})

/**
 * How much a leaning moves a voice's weight. The casting page gives the directions, not the sizes; these were set
 * so `plain` stays the most common single voice and each strong voice stays near its 2% (the population test in
 * server/fork/test/fork-society-voices.test.mjs holds them to it). "Above all" counts one and a half times.
 */
export const towards = 2
export const aboveAll = 3
export const awayFactor = 0.5

/** Temperament leanings (casting.md, "Temperament"). */
const byTemperament = {
  patient: { towards: ["gentle", "courteous", "devoted", "verdict", "precise", "cold-certain", "indifferent", "gloomy"], away: ["eager", "vain", "mean"] },
  curious: { towards: ["eager", "precise", "teasing", "easy", "sarcastic", "cutting", "direct"], away: ["verdict", "proud", "indifferent"] },
  bold: { towards: ["blunt", "proud", "grand", "hearty", "vain", "arrogant", "mean", "direct", "mercenary"], away: ["shy", "gentle", "gloomy"] },
  sociable: { towards: ["teasing", "hearty", "caretaker", "vain", "eager", "sarcastic", "polite-contempt"], away: ["verdict", "devoted", "cold-certain", "indifferent"] },
}

/** Aspiration leanings (casting.md, "Aspiration"). */
const byAspiration = {
  explore: ["eager", "teasing", "plain", "direct", "sarcastic"],
  collect: ["precise", "vain", "easy", "indifferent", "mercenary"],
  help: ["caretaker", "devoted", "gentle", "courteous", "direct"],
  prosper: ["teasing", "vain", "easy", "precise", "mercenary", "polite-contempt", "arrogant"],
  hunt: ["blunt", "verdict", "proud", "hearty", "cold-certain", "mean", "cutting"],
}

/**
 * Class leanings (casting.md, "Class"), one row per line of classes, so a bot keeps its voice if its class moves
 * within the line (a Blacksmith who becomes a Whitesmith). The page is followed as written: `towards` is every voice
 * the row leans to for both classes; `only` a voice it names for one class alone ("cold-certain for a Paladin"),
 * an ordinary lean for that class; `aboveAll` the voices it marks "above all" for one class, which that class leans
 * to more than the row does ("cold-certain, mercenary and indifferent, above all for an Assassin Cross" is a lean for
 * every Assassin and more for an Assassin Cross, the same shape as the Wizard's and the Sage's rows). The contrasts
 * the page suggests are left to the base shares, which already make them rare. Stalkers, Clowns and Gypsies take the
 * rows of the classes they grow from.
 * @type {Record<string, { jobs: string[], towards: string[], only?: Record<string, string[]>, aboveAll?: Record<string, string[]> }>}
 */
const byClass = {
  knight: { jobs: ["Knight", "Lord Knight"], towards: ["courteous", "blunt", "hearty", "devoted", "direct", "cold-certain"] },
  crusader: { jobs: ["Crusader", "Paladin"], towards: ["courteous", "devoted", "caretaker", "grand"], only: { Paladin: ["cold-certain"] } },
  priest: { jobs: ["Priest", "High Priest"], towards: ["gentle", "caretaker", "courteous", "plain", "gloomy"] },
  monk: { jobs: ["Monk", "Champion"], towards: ["blunt", "hearty", "verdict", "direct", "mean"] },
  wizard: { jobs: ["Wizard", "High Wizard"], towards: ["proud", "precise", "grand", "vain", "arrogant"], aboveAll: { "High Wizard": ["arrogant"] } },
  sage: { jobs: ["Sage", "Professor"], towards: ["precise", "grand", "easy", "teasing", "cutting", "indifferent", "arrogant"], aboveAll: { Professor: ["cutting", "indifferent"] } },
  hunter: { jobs: ["Hunter", "Sniper"], towards: ["verdict", "gentle", "precise", "eager", "direct", "indifferent"] },
  bard: { jobs: ["Bard", "Clown"], towards: ["teasing", "grand", "vain", "easy", "sarcastic"] },
  dancer: { jobs: ["Dancer", "Gypsy"], towards: ["teasing", "eager", "vain", "hearty", "sarcastic", "polite-contempt"] },
  assassin: { jobs: ["Assassin", "Assassin Cross"], towards: ["verdict", "devoted", "ominous", "blunt", "cold-certain", "mercenary", "indifferent"], aboveAll: { "Assassin Cross": ["cold-certain", "mercenary", "indifferent"] } },
  rogue: { jobs: ["Rogue", "Stalker"], towards: ["teasing", "easy", "blunt", "mercenary", "sarcastic", "mean"] },
  blacksmith: { jobs: ["Blacksmith", "Whitesmith"], towards: ["hearty", "blunt", "precise", "easy", "mercenary", "direct", "gloomy"] },
  alchemist: { jobs: ["Alchemist", "Creator"], towards: ["precise", "eager", "ominous", "shy", "indifferent", "cutting"] },
}
/** @type {Map<string, { towards: string[], only?: Record<string, string[]>, aboveAll?: Record<string, string[]> }>} */
const classOfJob = new Map()
for (const row of Object.values(byClass)) for (const job of row.jobs) classOfJob.set(job, row)

/**
 * The leanings of the ten newer voices (voices.md, each voice's "Leanings"), by id. The skill names them in words;
 * these ids are the fork's, one for each version the host kept. `nudge` says which temperament each suits, as the
 * casting page decided on 2026-12-10: bold bots toward the harshest leaning, patient ones toward the shortest or
 * quietest, sociable ones toward the one that ends in a deed or an offer. A voice none of whose leanings ends in a
 * deed gets no sociable nudge.
 * @type {Readonly<Record<string, readonly { id: string, means: string, nudge?: "bold" | "patient" | "sociable" }[]>>}
 */
export const leanings = Object.freeze({
  "cold-certain": [
    { id: "one-sentence", means: "says it in one sentence", nudge: "patient" },
    { id: "two-messages", means: "two messages, with the rule given" },
    { id: "three-messages", means: "three messages: the report and the terms", nudge: "bold" },
  ],
  "polite-contempt": [
    { id: "never-softens", means: "never softens", nudge: "bold" },
    { id: "disguised-deed", means: "softens by a deed it disguises as impatience", nudge: "sociable" },
    { id: "drops-manners", means: "drops the manners for one sentence", nudge: "patient" },
  ],
  indifferent: [
    { id: "oblivious", means: "oblivious, almost polite", nudge: "patient" },
    { id: "why-told", means: "says outright it doesn't see why it was told", nudge: "bold" },
    { id: "costless-offer", means: "indifferent words, and an offer that costs it nothing", nudge: "sociable" },
  ],
  sarcastic: [
    { id: "then-kindness", means: "with the friend, then a kindness", nudge: "sociable" },
    { id: "then-advice", means: "at the friend, then the real advice", nudge: "patient" },
    { id: "sore-spot", means: "at the sore spot, no softening", nudge: "bold" },
  ],
  cutting: [
    { id: "cuts-anyway", means: "cuts a friend who is down anyway", nudge: "bold" },
    { id: "cuts-then-stays", means: "cuts, then stays", nudge: "sociable" },
    { id: "for-someone-else", means: "holds the cut for someone else", nudge: "patient" },
  ],
  arrogant: [
    { id: "sweet", means: "sweet and courtly, with an endearment" },
    { id: "flat", means: "flat and correct", nudge: "patient" },
    { id: "open", means: "openly cutting, the mistake counted out loud", nudge: "bold" },
  ],
  gloomy: [
    { id: "one-sorry", means: "no comfort beyond one plain sorry", nudge: "patient" },
    { id: "stays", means: "offers to stay", nudge: "sociable" },
    { id: "bleak-joke", means: "a bleak joke first", nudge: "bold" },
  ],
  mean: [
    { id: "no-reason", means: "an insult with no reason", nudge: "bold" },
    { id: "real-complaint", means: "an insult with a real complaint inside it", nudge: "patient" },
    { id: "grudging-yes", means: "an insult followed by a grudging yes", nudge: "sociable" },
  ],
  direct: [
    { id: "bare-reason", means: "the bare reason", nudge: "patient" },
    { id: "admits-weakness", means: "a reason that admits a weakness" },
    { id: "offer-later", means: "an offer for later", nudge: "sociable" },
  ],
  mercenary: [
    { id: "full-price", means: "the price stays whole", nudge: "bold" },
    { id: "forgets-to-collect", means: "the price stays, but is quietly forgotten", nudge: "patient" },
    { id: "cut-for-friend", means: "the price is cut openly, as affection", nudge: "sociable" },
  ],
})

/** Every leaning as a card names it: the voice, a dot, and the leaning, such as `gloomy.stays`. */
export const leaningIds = Object.freeze(Object.entries(leanings).flatMap(([voice, list]) => list.map(leaning => `${voice}.${leaning.id}`)))

/** How much the temperament's nudge adds to a leaning's weight; every leaning starts at 1. */
export const leaningNudge = 1

/**
 * FNV-1a, 32 bits, then MurmurHash3's finalizer, so that names differing only in their last letter land far apart:
 * FNV-1a alone leaves its top bits, which the weighted pick reads first, nearly unchanged by the last letter.
 * @param {string} text
 */
export function fnv1a(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x85ebca6b) >>> 0
  hash ^= hash >>> 13
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0
  hash ^= hash >>> 16
  return hash >>> 0
}

/**
 * Picks from weighted entries with a 32-bit hash, so the same hash always gives the same pick.
 * @param {readonly [string, number][]} weighted
 * @param {number} hash
 */
function pickBy(weighted, hash) {
  const total = weighted.reduce((sum, [, weight]) => sum + weight, 0)
  let roll = (hash / 4294967296) * total
  for (const [id, weight] of weighted) {
    roll -= weight
    if (roll < 0) return id
  }
  return weighted[weighted.length - 1][0]
}

/**
 * The weight of every voice for a bot of this temperament, aspiration and job.
 * @param {{ temperament?: string, aspiration?: string, job?: string }} bot
 * @returns {[string, number][]}
 */
export function voiceWeights({ temperament, aspiration, job }) {
  const weights = new Map(voices.map(voice => [voice, baseShares[voice]]))
  const add = (/** @type {string} */ voice, /** @type {number} */ bonus) => weights.set(voice, (weights.get(voice) ?? 0) + bonus)
  const leanT = temperament ? byTemperament[/** @type {keyof typeof byTemperament} */ (temperament)] : undefined
  for (const voice of leanT?.towards ?? []) add(voice, towards)
  for (const voice of byAspiration[/** @type {keyof typeof byAspiration} */ (aspiration ?? "")] ?? []) add(voice, towards)
  const row = job ? classOfJob.get(job) : undefined
  for (const voice of row?.towards ?? []) add(voice, towards)
  // "Above all" is the stronger lean: on top of the row's own lean where the row has one, and whole where it hasn't.
  for (const voice of (job && row?.only?.[job]) ?? []) add(voice, towards)
  for (const voice of (job && row?.aboveAll?.[job]) ?? []) add(voice, row?.towards.includes(voice) ? aboveAll - towards : aboveAll)
  // Leaning away comes last, so a voice both leant to and away from ends between the two.
  for (const voice of leanT?.away ?? []) weights.set(voice, (weights.get(voice) ?? 0) * awayFactor)
  return [...weights]
}

/**
 * A bot's voice and, for the ten newer voices, its leaning. Undefined while its temperament or aspiration isn't
 * known (his life record comes with the bot's first world pulse), so a voice never changes once it is given.
 * @param {{ username: string, job?: string, temperament?: string, aspiration?: string }} bot
 * @returns {{ voice: string, leaning?: string } | undefined}
 */
export function castVoice({ username, job, temperament, aspiration }) {
  if (!username || !temperament || !aspiration) return undefined
  const voice = pickBy(voiceWeights({ temperament, aspiration, job }), fnv1a(`voice:${username.toLowerCase()}`))
  const leaning = leaningOf(voice, username, temperament)
  return leaning ? { voice, leaning } : { voice }
}

/**
 * The leaning a bot of this voice and temperament gets, or undefined for a voice without leanings. The same pick
 * serves a first cast and a saved voice whose leaning the table no longer knows (the 1e merge review, D6).
 * @param {string} voice
 * @param {string} username
 * @param {string} temperament
 */
function leaningOf(voice, username, temperament) {
  const list = leanings[voice]
  if (!list) return undefined
  const weighted = list.map(leaning => /** @type {[string, number]} */ ([leaning.id, 1 + (leaning.nudge === temperament ? leaningNudge : 0)]))
  return `${voice}.${pickBy(weighted, fnv1a(`leaning:${username.toLowerCase()}`))}`
}

/**
 * Whether what was read from voices.json is a book at all: a file that is, but holds entries the table no longer
 * knows, is still read, entry by entry.
 * @param {unknown} saved
 */
export const isVoiceBook = saved => Boolean(saved && typeof saved === "object" && Array.isArray(/** @type {any} */ (saved).bots))

/**
 * @typedef {{ voice: string, leaning?: string }} Cast
 * @typedef {{ username: string, job?: string, temperament?: string, aspiration?: string }} Castable
 */

/** The most bots the book remembers; a roster is at most a few thousand. */
export const bookMost = 20000

/**
 * The voices given so far, by username (lower case). A bot keeps the voice it was first given, whatever the table
 * says later and whatever class it moves to; the pick is only for a bot not in the book. Saved by the layer as
 * voices.json in its own folder. A saved voice whose leaning the table no longer knows keeps its voice and has its
 * leaning picked again, as a first cast would pick it; a saved entry the table doesn't know at all is left out, and
 * counted, so the layer can tell the host.
 * @param {unknown} [saved]  what toJSON gave before
 */
export function createVoiceBook(saved) {
  /** @type {Map<string, Cast>} */
  const book = new Map()
  /** Saved voices whose leaning must be picked again, once the bot's temperament is known. */
  const repick = new Set()
  const known = new Set([...voices])
  const leaningKnown = new Set(leaningIds)
  let changed = false
  let skipped = 0
  const entries = isVoiceBook(saved) ? /** @type {any} */ (saved).bots : []
  for (const entry of entries) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || !known.has(entry[1])) {
      skipped++
      continue
    }
    const fits = leaningKnown.has(entry[2]) && String(entry[2]).startsWith(`${entry[1]}.`)
    book.set(entry[0], { voice: entry[1], ...(fits ? { leaning: entry[2] } : {}) })
    if (!fits && leanings[entry[1]]) repick.add(entry[0])
  }
  return {
    /** The bot's voice: the one in the book, or a new pick, remembered. Undefined until its life record is known. @param {Castable} one */
    castOf(one) {
      if (!one.username) return undefined
      const key = one.username.toLowerCase()
      const kept = book.get(key)
      if (kept && repick.has(key) && one.temperament) {
        const again = { voice: kept.voice, leaning: leaningOf(kept.voice, key, one.temperament) }
        book.set(key, again)
        repick.delete(key)
        changed = true
        return again
      }
      if (kept) return kept
      const cast = castVoice(one)
      if (!cast) return undefined
      if (book.size >= bookMost) book.delete(/** @type {string} */ (book.keys().next().value))
      book.set(key, cast)
      changed = true
      return cast
    },
    /** Whether the book changed since it was last saved; clears the mark. */
    takeChanged() {
      const was = changed
      changed = false
      return was
    },
    /** Puts the mark back, for a save that failed. */
    markChanged() {
      changed = true
    },
    size: () => book.size,
    /** How many saved entries were left out because the table doesn't know their voice. */
    skipped: () => skipped,
    toJSON: () => ({ version: 1, bots: [...book].map(([username, cast]) => (cast.leaning ? [username, cast.voice, cast.leaning] : [username, cast.voice])) }),
  }
}

/**
 * How long each of the ten newer voices runs, in words a message (voices.md, "All voices at a glance"). The content
 * check warns about a variant written only for one of them that runs past its range, allowing two words either way
 * for natural speech: the review of phase 1e found them running as long as the ordinary voice.
 * @type {Readonly<Record<string, readonly [number, number]>>}
 */
export const voiceWords = Object.freeze({
  "cold-certain": [9, 14], "polite-contempt": [12, 18], indifferent: [8, 14], sarcastic: [8, 15], cutting: [10, 16],
  arrogant: [10, 15], gloomy: [8, 13], mean: [8, 14], direct: [7, 12], mercenary: [8, 14],
})
export const voiceWordsSlack = 2

/**
 * How long a voice runs in a two-bot exchange, in words a message: a beat of an exchange card, a lead-in, or a reply
 * to one. A line said to someone carries more than a conversation turn does, and how much depends on the voice (the
 * host, 2026-12-13: long for the formal voices, short for mean, blunt and direct; the host's own example replies run
 * to 25 or 30 words in one message, which the turn ranges above twice forced into two).
 *
 * The lowest of each range is the voice's conversation turn, as in `voiceWords`, and 1 where the skill gives the
 * voice no range. The longest starts from the fe-dialogue skill's town-line ranges (references/voices.md, each
 * voice's "Length": cold-certain 20 to 30, polite-contempt to 25, arrogant 14 to 20, gloomy 13 to 20, mean 15 to 20,
 * direct 12 to 18, mercenary 14 to 20; indifferent, sarcastic and cutting are given none, so keep their turn), and
 * the host's two groups are then set over them: the formal voices (arrogant, proud, polite-contempt, precise, grand,
 * courteous, cold-certain, vain) run to 30, and mean, blunt and direct stay at 20, 20 and 18. The content check
 * (cards.mjs `styleOf`) warns past these with the same two words of slack; it never refuses.
 * @type {Readonly<Record<string, readonly [number, number]>>}
 */
export const exchangeWords = Object.freeze({
  // The formal voices: up to about 30 words in one message.
  arrogant: [10, 30], "polite-contempt": [12, 30], "cold-certain": [9, 30], proud: [1, 30], precise: [1, 30], grand: [1, 30], courteous: [1, 30], vain: [1, 30],
  // The short ones.
  mean: [8, 20], blunt: [1, 20], direct: [7, 18],
  // The rest of the ten newer voices: the skill's town-line length where it gives one, else their turn.
  gloomy: [8, 20], mercenary: [8, 20], indifferent: [8, 14], sarcastic: [8, 15], cutting: [10, 16],
})
