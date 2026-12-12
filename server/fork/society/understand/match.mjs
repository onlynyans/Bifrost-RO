// @ts-check
// Bifrost fork, living world (spec 02, "How a question is recognised without an AI", steps 5 to 9 and "How misreads
// are avoided"): from a player's words to one of the eight intents, or nothing. It finds the entities (buffs, places,
// gear parts, a "+10") from closed lists, then the bot names left over (only bots in hearing are addressed; a bot
// name that is a game word never is, but by the leading forms; a name not in hearing blocks a "you" question), then
// each intent's groups, its form and its blocked words, and understands a message only when exactly one intent
// matches. Its job is to be right when it answers and to step aside when it isn't sure. It reads compiled tables and
// plain context, in microseconds: it must not reach into bots, read files or keep state between messages.
import { applyShorthand, compileShorthand, leadingAddress, stripPrefix, words } from "./normalize.mjs"

/** Over this many words, a message is understood only when it is addressed to the bot (spec 02). */
export const longestUnaddressed = 14
/** Words a bare request may hold beside its entities ("agi?", "bless agi please", "kyrie me"). */
const bareFiller = new Set(["?", "please", "and", "n", "me", "plus", "also", "too", "some", "a", "an"])
/** Words that name a bot, and words that name a person, for the bot question's polarity. */
const botWords = ["bot", "ai", "npc", "script", "robot", "botting", "chatgpt"]
const humanWords = ["real", "human", "person", "player"]
/** The kinds of entity a message can hold. */
export const entityKinds = Object.freeze(["buff", "place", "part", "refine"])

/**
 * @typedef {{ kind: string, id: string, at: number, end: number }} Entity  `at` and `end`: its words' places
 * @typedef {{ words: string[], ask?: string | Record<string, unknown>, place?: string, ordered?: boolean, adjacent?: boolean }} Group
 *   `ordered`: its words must come in this order; `adjacent`: next to each other, in this order
 * @typedef {{ words: string[], unless: string[], ordered: boolean }} NotWhen  a pattern that says the message isn't
 *   this intent ("anyone need agi?" is an offer, not a request), unless one of `unless` is there too
 * @typedef {object} Intent  one intent from intents.yaml, checked (content.mjs)
 * @property {string} id
 * @property {"question" | "request" | "either"} form
 * @property {string[]} markers
 * @property {boolean} you
 * @property {Record<string, "one" | "many" | "optional">} entities
 * @property {string} [ask]  what it asks when no group says
 * @property {Group[]} groups
 * @property {{ text: string, ask?: string }[]} whole  whole messages, and what each asks
 * @property {string} [bare]
 * @property {string[]} veto  the "@" lists' words: the message is not a question or request of this kind at all
 * @property {string[]} block  its own words that block it; it still counts for the one-intent rule
 * @property {NotWhen[]} notWhen
 * @property {boolean} forSelf  it asks for something done to the speaker, so any other name in it blocks it
 * @typedef {object} Lexicon  what the matcher is built from
 * @property {Record<string, string>} shorthand
 * @property {Record<string, string[]>} lists
 * @property {Record<string, string[]>} parts  each gear part's words
 * @property {{ to: string, when: string[] }} [ar]  the "ar" rule
 * @property {Intent[]} intents
 * @property {{ id: string, aliases: string[] }[]} buffs  each buff's names and aliases, lowercase
 * @property {{ id: string, aliases: string[] }[]} places  every place a player can ask for, with its names, lowercase
 * @typedef {object} Context  who heard the message
 * @property {"whisper" | "public" | "party"} channel
 * @property {string} [self]  the bot whispered
 * @property {Iterable<string> | (() => Iterable<string>)} hearing  bots that can hear it: within 7 cells in public, in
 *   the party, the bot whispered. A function is called only when a bot's name is in the message, so finding who
 *   hears a public line waits until the line names one (the review of 2b: most lines name nobody)
 * @property {boolean} [smith]  the bot whispered is a Blacksmith or Whitesmith ("ar" is Adrenaline Rush to it)
 * @typedef {object} Understood
 * @property {true} understood
 * @property {string} intent
 * @property {string | undefined} ask  what it asks: a part, level or job, going or here, bot or human
 * @property {boolean} follow  "follow me", "come with me"
 * @property {boolean} [compliment]  a gear question that opens with a compliment ("so cute!! what are you wearing?")
 * @property {string[]} buffs  buff ids, in the order asked
 * @property {string | undefined} place
 * @property {string | undefined} from  where a route starts, when the message says "from" a town
 * @property {boolean} refine  it asks about a "+10"
 * @property {string | undefined} addressedTo  the bot it names as addressed, if any
 * @property {boolean} you  it asks about the bot itself
 * @property {boolean} crowd  put to whoever is near: public or party, and addressed to no bot
 * @typedef {{ understood: false, reason: string, intents?: string[] }} NotUnderstood
 * @typedef {Understood | NotUnderstood} Reading
 */

/**
 * Builds the matcher from the content's tables and the install's names.
 * @param {Lexicon} lexicon
 * @param {{ roster?: Iterable<string>, gameWords?: ReadonlySet<string> }} [names]  every bot's name; the game-word list, lowercase
 */
export function createMatcher(lexicon, { roster = [], gameWords = new Set() } = {}) {
  /** @type {Map<string, { words: string[], entity: { kind: string, id: string } }[]>} */
  const phrases = new Map()
  const addPhrase = (/** @type {string} */ text, /** @type {string} */ kind, /** @type {string} */ id) => {
    const list = words(text).filter(word => word !== "?")
    if (!list.length) return
    const entries = phrases.get(list[0]) ?? []
    if (!entries.some(entry => entry.words.join(" ") === list.join(" "))) entries.push({ words: list, entity: { kind, id } })
    entries.sort((a, b) => b.words.length - a.words.length)
    phrases.set(list[0], entries)
  }
  for (const buff of lexicon.buffs) for (const alias of buff.aliases) addPhrase(alias, "buff", buff.id)
  for (const place of lexicon.places) for (const alias of place.aliases) addPhrase(alias, "place", place.id)
  for (const [part, list] of Object.entries(lexicon.parts)) for (const word of list) addPhrase(word, "part", part)
  const known = new Set([...phrases.values()].flatMap(list => list.flatMap(entry => entry.words)))
  for (const intent of lexicon.intents) for (const group of intent.groups) for (const word of group.words) known.add(word)
  for (const list of Object.values(lexicon.lists)) for (const word of list) known.add(word)
  const shorthand = compileShorthand(lexicon.shorthand, known)
  const questionWords = new Set(lexicon.lists.question ?? [])
  const requestWords = new Set(lexicon.lists.request ?? [])
  const complimentWords = lexicon.lists.compliment ?? []
  const intents = lexicon.intents.map(intent => ({
    ...intent,
    vetoed: new Set(intent.veto),
    blocked: new Set(intent.block),
    markerSet: new Set(intent.markers),
    wholeAsk: new Map(intent.whole.map(entry => [entry.text.split(" ").filter(Boolean).join(" "), entry.ask])),
  }))
  /** @type {Map<string, string>} */
  const rosterNames = new Map()
  const setRoster = (/** @type {Iterable<string>} */ list) => {
    rosterNames.clear()
    for (const name of list) rosterNames.set(name.toLowerCase(), name)
  }
  setRoster(roster)
  const ar = lexicon.ar

  /**
   * The entities in the words, longest phrase first at each place; the rest stays words.
   * @param {import("./normalize.mjs").Token[]} tokens
   * @param {boolean} arIsBuff  whether "ar" is Adrenaline Rush in this message
   */
  function entitiesOf(tokens, arIsBuff) {
    /** @type {Entity[]} */
    const found = []
    /** @type {(string | Entity)[]} */
    const seq = []
    for (let index = 0; index < tokens.length;) {
      const word = tokens[index].word
      if (/^\+\d{1,2}$/.test(word)) {
        const entity = { kind: "refine", id: word.slice(1), at: index, end: index + 1 }
        found.push(entity)
        seq.push(entity)
        index++
        continue
      }
      if (word === "ar" && arIsBuff && ar) {
        const entity = { kind: "buff", id: ar.to, at: index, end: index + 1 }
        found.push(entity)
        seq.push(entity)
        index++
        continue
      }
      const phrase = phrases.get(word)?.find(entry => entry.words.every((part, offset) => tokens[index + offset]?.word === part))
      if (phrase) {
        const entity = { ...phrase.entity, at: index, end: index + phrase.words.length }
        found.push(entity)
        seq.push(entity)
        index += phrase.words.length
        continue
      }
      seq.push(word)
      index++
    }
    return { found, seq }
  }

  /**
   * Reads one message.
   * @param {string} text  as the packet carries it: "Name : text" in public and party chat, the text in a whisper
   * @param {Context} context
   * @returns {Reading}
   */
  function understand(text, context) {
    const whisper = context.channel === "whisper"
    // Only public and party packets carry "Name : "; a whisper's text is the player's own, colons and all.
    const body = whisper ? text.trim() : stripPrefix(text).body
    if (!body) return { understood: false, reason: "empty" }
    // Text in another script is not understood (spec 02, edge cases); his code gets it as today.
    if (/[^\x00-\x7f]/.test(body)) return { understood: false, reason: "not plain ASCII" }
    /** @type {Set<string> | undefined} */
    let heard
    const hearing = {
      /** @param {string} name */
      has: name => (heard ??= new Set([...(typeof context.hearing === "function" ? context.hearing() : context.hearing)].map(one => one.toLowerCase()))).has(name),
    }
    const self = context.self?.toLowerCase()
    let addressedTo = whisper ? context.self : undefined
    let addressed = false
    let rest = body
    const lead = leadingAddress(body, rosterNames)
    if (lead) {
      const to = lead.to.toLowerCase()
      if (whisper ? to !== self : !hearing.has(to)) return { understood: false, reason: "addressed to another bot" }
      addressedTo = lead.to
      addressed = true
      rest = lead.rest
    }
    const typed = words(rest)
    const count = typed.filter(word => word !== "?").length
    if (!count) return { understood: false, reason: "no words" }
    const tokens = applyShorthand(typed, shorthand, word => rosterNames.has(word))
    const firstPass = entitiesOf(tokens, false)
    // Bot names after entities (step 6): a name in hearing addresses that bot; a game word never does; any other
    // roster name is someone else, which blocks a question about "you". Any roster name but the one addressed, game
    // words included, may be who a buff is for ("bless Aria pls"), so it blocks a request for the speaker.
    let otherName = false
    let someoneNamed = false
    for (const [index, item] of firstPass.seq.entries()) {
      if (typeof item !== "string") continue
      const name = rosterNames.get(item)
      if (!name) continue
      // A name right after a buff ("bless Mira pls") may be who the buff is for, so it is never a request for the speaker.
      const before = firstPass.seq[index - 1]
      if (before === "buff" || (typeof before === "object" && before.kind === "buff")) someoneNamed = true
      const isAddressee = addressedTo !== undefined && addressedTo.toLowerCase() === item
      if (gameWords.has(item)) {
        if (!isAddressee) someoneNamed = true
        continue
      }
      if (!hearing.has(item) || (addressedTo && !isAddressee)) {
        otherName = true
        someoneNamed = true
      } else {
        addressedTo = name
        addressed = true
      }
    }
    // "ar" is Adrenaline Rush only beside a buff word, when the message is addressed, or whispered to a smith.
    const plain = new Set(tokens.map(token => token.word))
    const arIsBuff = Boolean(ar) && plain.has("ar") && (plain.has("buff") || firstPass.found.some(entity => entity.kind === "buff")
      || (addressed && (ar?.when.includes("addressed") ?? false)) || (whisper && Boolean(context.smith)))
    const { found, seq } = arIsBuff ? entitiesOf(tokens, true) : firstPass
    /** @type {string[]} */
    const left = []
    for (const item of seq) {
      if (typeof item !== "string") left.push(`{${item.kind}}`)
      else if (/^\d+$/.test(item)) left.push("{number}")
      else if (!rosterNames.has(item) || gameWords.has(item)) left.push(item)
    }
    if (count > longestUnaddressed && !addressedTo) return { understood: false, reason: "long and not addressed" }
    const present = new Set(left)
    const sequence = left.join(" ")
    const hasQuestion = left.some(word => word === "?" || questionWords.has(word))
    const hasRequest = left.some(word => requestWords.has(word))
    /**
     * Whether a group's words are all there: in order when it says so, and next to each other when it says that.
     * @param {{ words: string[], ordered?: boolean, adjacent?: boolean }} group
     */
    const fits = group => {
      if (group.adjacent) {
        for (let start = left.indexOf(group.words[0]); start !== -1; start = left.indexOf(group.words[0], start + 1)) {
          if (group.words.every((word, offset) => left[start + offset] === word)) return true
        }
        return false
      }
      if (!group.ordered) return group.words.every(word => present.has(word))
      let at = -1
      for (const word of group.words) {
        at = left.indexOf(word, at + 1)
        if (at === -1) return false
      }
      return true
    }
    /** @type {{ intent: (typeof intents)[number], group: Group | undefined, ask: string | undefined, blocked: boolean }[]} */
    const matched = []
    for (const intent of intents) {
      // A veto (negation, past tense, thanks, an opinion, first or third person) means the message isn't this kind
      // of question or request at all, and an offer, stat talk or a buff for someone else isn't a request.
      if (left.some(word => intent.vetoed.has(word))) continue
      if (intent.notWhen.some(rule => fits(rule) && !rule.unless.some(word => present.has(word)))) continue
      if (intent.forSelf && someoneNamed) continue
      let best
      for (const group of intent.groups) {
        if (fits(group) && (!best || group.words.length > best.words.length)) best = group
      }
      const whole = intent.wholeAsk.has(sequence)
      // A message of buff names alone is a request when it is more than a word said on its own: two of them, or one
      // with "?", "please" or "me" ("agi?", "bless agi"). "blessing" alone may be someone just talking.
      const bareWords = left.filter(word => word === `{${intent.bare}}`).length
      const bare = Boolean(intent.bare) && bareWords > 0 && left.every(word => word === `{${intent.bare}}` || bareFiller.has(word))
        && (bareWords > 1 || left.some(word => word === "?" || word === "please" || word === "me"))
      if (!best && !whole && !bare) continue
      const marked = left.some(word => intent.markerSet.has(word))
      const formOk = whole || (intent.form === "question" ? hasQuestion || marked
        : intent.form === "request" ? hasRequest || bare || marked
          : hasQuestion || hasRequest || marked || bare)
      if (!formOk) continue
      if (intent.you && otherName) continue
      // Its own block words stop it, but it still counts as asked: "party? also what level are you" asks two things.
      matched.push({ intent, group: best, ask: best ? askOf(best, intent) : intent.wholeAsk.get(sequence) ?? intent.ask, blocked: left.some(word => intent.blocked.has(word)) })
    }
    if (!matched.length) return { understood: false, reason: "no intent" }
    // One intent per message (spec 02): two whose words both match is not understood, whatever their entities.
    if (matched.length > 1) return { understood: false, reason: "two intents", intents: matched.map(entry => entry.intent.id) }
    const { intent, group, ask, blocked } = matched[0]
    if (blocked) return { understood: false, reason: "blocked", intents: [intent.id] }
    // Entities the intent doesn't ask for block it; several places need "from" (step 8).
    const reading = readEntities(intent, group, found, tokens)
    if (!reading) return { understood: false, reason: "entities do not fit", intents: [intent.id] }
    // A bot question that names both a bot and a person ("are you real or a bot") is answered without a yes or no.
    const both = intent.id === "bot" && botWords.some(word => present.has(word)) && humanWords.some(word => present.has(word))
    return {
      understood: true, intent: intent.id, ...reading, addressedTo, you: intent.you,
      crowd: !whisper && !addressedTo,
      ask: both ? "either" : reading.ask ?? ask,
      follow: typeof group?.ask === "object" && group.ask !== null && group.ask.follow === true,
      compliment: intent.id === "gear" && complimentWords.some(word => present.has(word)),
    }
  }

  return { understand, setRoster }
}

/**
 * What a group asks, or the intent's default.
 * @param {Group | undefined} group
 * @param {Intent} intent
 */
function askOf(group, intent) {
  if (typeof group?.ask === "string") return group.ask
  return intent.ask
}

/**
 * The entities an intent takes from a message, or undefined when they don't fit it.
 * @param {Intent} intent
 * @param {Group | undefined} group
 * @param {Entity[]} found
 * @param {import("./normalize.mjs").Token[]} tokens
 */
function readEntities(intent, group, found, tokens) {
  /** @type {Record<string, Entity[]>} */
  const byKind = { buff: [], place: [], part: [], refine: [] }
  for (const entity of found) byKind[entity.kind].push(entity)
  for (const kind of entityKinds) {
    const rule = intent.entities[kind] ?? (kind === "refine" && intent.entities.part ? "optional" : undefined)
    if (!rule && byKind[kind].length) return undefined
  }
  let place
  let from
  // The same place named twice ("the kafra moved, where is the kafra") is one place.
  const places = byKind.place.filter((entity, index, all) => all.findIndex(other => other.id === entity.id) === index)
  if (places.length === 1) place = places[0].id
  else if (places.length === 2) {
    // "how do I get to Geffen from Prontera": one after "to", the other after "from", which must be a town.
    const after = (/** @type {Entity} */ entity, /** @type {string} */ word) => tokens[entity.at - 1]?.word === word
    // The town after "from" is where the route starts; the other place is where it goes.
    const start = places.find(entity => after(entity, "from"))
    const to = places.find(entity => entity !== start)
    if (!to || !start || !start.id.startsWith("town:")) return undefined
    place = to.id
    from = start.id
  } else if (places.length > 2) return undefined
  if (!place && group?.place) place = group.place
  if (intent.entities.place === "one" && !place) return undefined
  if (intent.entities.buff === "one" && byKind.buff.length !== 1) return undefined
  // Two parts are one question only when one is the cards ("what cards are in your weapon"): the cards are asked.
  const parts = [...new Set(byKind.part.map(entity => entity.id))]
  if (parts.length > 2 || (parts.length === 2 && !parts.includes("cards"))) return undefined
  const buffs = [...new Set(byKind.buff.map(entity => entity.id))]
  const part = parts.length === 2 ? "cards" : parts[0]
  return { buffs, place, from, refine: byKind.refine.length > 0, ask: intent.id === "gear" ? part : undefined }
}

/**
 * Who a question about "you" is put to (spec 02, "Who 'you' is"). In a whisper, the bot whispered; addressed, that
 * bot; unaddressed in public, only when exactly one wrapped bot and no other player stand within 3 cells of the
 * speaker; unaddressed in party chat, only when the party holds exactly one roster bot and the asker is the only
 * other player online in it. Undefined when it isn't clear.
 * @param {Understood} reading
 * @param {{ channel: "whisper" | "public" | "party", self?: string, near?: { bots: string[], players: number },
 *   party?: { bots: string[], players: number } }} scene  public: bots and other players within 3 cells; party: its
 *   roster bots and online players besides the asker
 * @returns {string | undefined}
 */
export function youIs(reading, scene) {
  if (!reading.you) return undefined
  if (scene.channel === "whisper") return scene.self
  if (reading.addressedTo) return reading.addressedTo
  if (scene.channel === "public") return scene.near && scene.near.bots.length === 1 && scene.near.players === 0 ? scene.near.bots[0] : undefined
  return scene.party && scene.party.bots.length === 1 && scene.party.players === 0 ? scene.party.bots[0] : undefined
}
