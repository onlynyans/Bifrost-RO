// @ts-check
// Atelier (gear links): the reader of item links in the chat, for gear-links.mjs, which gives it the game and the
// owner's chat words. Kept apart from the page's file so Node can test it: it imports nothing of the game's.
import { mayHoldLink, splitLinks } from "./item-link.mjs"

/**
 * The owner's chat words a line of links needs (client/strings.mjs `ui.chat`).
 * @typedef {object} Labels
 * @property {(words: string) => string} link  a link's text: "[+10 Zweihander]"
 * @property {(channel: string) => string} prefix  what his chat line puts before a party, guild or broadcast line
 *   (client/ui/hud.mjs), which a line of parts must carry itself
 */

/** The events that carry chat: the only ones looked at. */
const chatKinds = new Set(["chat", "partyChat", "guildChat", "whisper", "message"])
/** The longest a message waits for its names before it is shown anyway, ms. */
export const waitMost = 3000
/** The install's word for an id it doesn't know (client/i18n.mjs `item`). */
const unknownName = /^Unknown Item #/

/**
 * The words for a linked item, and its chat part, from the install's names: "+10 Zweihander"; a costume without the
 * install's "Costume ", as the bots name it. An item this install doesn't know is words, and links nothing.
 * @param {{ id: number, refine: number, cards: number[] }} item
 * @param {{ item(id: number): { name: string } }} locale
 * @param {Labels} labels
 */
export function linkPart(item, locale, labels) {
  const name = String(locale.item(item.id)?.name ?? "")
  if (!name || unknownName.test(name)) return { words: name || `Unknown Item #${item.id}` }
  const words = `${item.refine > 0 ? `+${item.refine} ` : ""}${name.replace(/^Costume\s+/i, "")}`
  return { words, part: { itemId: item.id, name, text: labels.link(words), item: { refine: item.refine, cards: item.cards } } }
}

/**
 * A message's text with its codes as words, and its parts with them as links; undefined when it holds none.
 * @param {string} text
 * @param {{ item(id: number): { name: string } }} locale
 * @param {Labels} labels
 */
export function readLinks(text, locale, labels) {
  if (!mayHoldLink(text)) return undefined
  const split = splitLinks(text)
  if (!split.some(piece => typeof piece !== "string")) return undefined
  /** @type {(string | object)[]} */
  const parts = []
  let words = ""
  for (const piece of split) {
    if (typeof piece === "string") {
      words += piece
      parts.push(piece)
      continue
    }
    const read = linkPart(piece.item, locale, labels)
    words += read.words
    parts.push(read.part ?? read.words)
  }
  return { text: words, parts, ids: split.flatMap(piece => (typeof piece === "string" ? [] : [piece.item.id, ...piece.item.cards])) }
}


/** Events after which chat held from before must not be applied: a map change, and leaving a chat room. */
const leaving = new Set(["changeMap", "chatRoomLeft", "chatRoomGone"])

/**
 * The reader for one page. `game()` gives the game's state and locale once it has them (window.bifrost).
 * @param {() => { state: any, locale: any } | undefined} game
 * @param {Labels} labels
 * @param {{ wait?: (ms: number) => Promise<void> }} [options]
 */
export function createReader(game, labels, { wait = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
  /** The words and links of the message being applied, and the event, for its chat line. */
  let pending
  /** Chat events waiting behind one that waits for its names. @type {any[]} */
  let queue = []
  let holding = false
  /** Which wait is the current one: a wait that ended early by a flush must not release a later wait's chat. */
  let round = 0
  /** How the game takes an event back (client/main.mjs hands it with each event). @type {(event: any) => void} */
  let replay = () => {}
  /** Events let through as they are: hold() passes them over once, unread. */
  const passing = new WeakSet()
  const wrapped = new WeakSet()

  /** Gives one held event back to the game; an error in the game's handling is its own and is only told. */
  function giveBack(event) {
    try {
      replay(event)
    } catch (error) {
      console.warn(error)
    }
  }

  /**
   * Lets everything held through at once, in order, as words without links: before a sign-out, a map change or
   * leaving a chat room, so a line held from before is applied where it was said, never in the next character's
   * session or over a head after its room is gone.
   */
  function flush() {
    if (!holding && !queue.length) return
    holding = false
    round++
    const waiting = queue
    queue = []
    const found = game()
    for (const held of waiting) {
      try {
        const read = found?.locale ? readLinks(held.text, found.locale, labels) : undefined
        if (read) held.text = read.text
      } catch (error) {
        console.warn(error)
      }
      passing.add(held)
      giveBack(held)
    }
  }

  // HOOK-LIMITED: the reader wraps three methods of the owner's state object (addChat, apply, reset) instead of being
  // called by them, because his code has no hook there: one in addChat to give a chat line its links, and one where he
  // signs out or changes map to let held chat through. With hooks: those calls would be marked lines in his
  // client/state.mjs and client/main.mjs, and wrap() goes.
  // The chat line of the message being applied gets its links. A line the game adds itself with a link in it, as a
  // whisper the player sent with an item in it, is read here too. Held chat is let through before a sign-out (the
  // game resets its state) and before a map change or leaving a room. Wrapped on the game's own state object, once.
  function wrap(state, locale) {
    if (wrapped.has(state)) return
    wrapped.add(state)
    const addChat = state.addChat.bind(state)
    state.addChat = entry => {
      const read = pending
      pending = undefined
      if (read && entry && !entry.parts && entry.text === read.text) return addChat({ ...entry, parts: [labels.prefix(entry.channel), ...read.parts].filter(Boolean) })
      try {
        const own = entry && !entry.parts ? readLinks(entry.text, locale, labels) : undefined
        if (own) return addChat({ ...entry, text: own.text, parts: [labels.prefix(entry.channel), ...own.parts].filter(Boolean) })
      } catch (error) {
        console.warn(error)
      }
      return addChat(entry)
    }
    if (typeof state.apply === "function") {
      const apply = state.apply.bind(state)
      state.apply = event => {
        if (leaving.has(event?.type)) flush()
        return apply(event)
      }
    }
    if (typeof state.reset === "function") {
      const reset = state.reset.bind(state)
      state.reset = (...args) => {
        flush()
        return reset(...args)
      }
    }
  }

  /** Reads the links in the lines the game adds itself, from now on: called once the game is there. */
  function watch() {
    const found = game()
    if (found?.state && found.locale) wrap(found.state, found.locale)
    return Boolean(found?.state)
  }

  /**
   * Gives back what a wait held, once the names are in or the wait is over. Each event on its own: one that fails to
   * be read goes through as it came, and the rest go on.
   * @param {any} first  the event the wait was for
   * @param {any} found  the game
   */
  function release(first, found) {
    holding = false
    const waiting = queue
    queue = []
    for (const held of waiting) {
      // A message still waiting for names makes the rest wait again behind it.
      if (holding) {
        queue.push(held)
        continue
      }
      try {
        const read = mayHoldLink(held.text) ? readLinks(held.text, found.locale, labels) : undefined
        if (read && held !== first && read.ids.some(id => unknownName.test(String(found.locale.item(id)?.name ?? "")))) {
          if (hold(held, replay)) continue
          passing.add(held)
        } else if (read) {
          held.text = read.text
          pending = { ...read, event: held }
        }
      } catch (error) {
        console.warn(error)
        pending = undefined
        passing.add(held)
      }
      giveBack(held)
    }
  }

  /**
   * Called with each map event before the game applies it. True when the event is kept to be given back later
   * through `again`; false lets the game go on with it now, its codes already replaced.
   * @param {any} event
   * @param {(event: any) => void} again
   */
  function hold(event, again) {
    try {
      if (again) replay = again
      if (passing.has(event)) {
        passing.delete(event)
        return false
      }
      // Given back after its wait, an event comes through here once more, its codes already words.
      if (pending?.event !== event) pending = undefined
      if (leaving.has(event?.type)) flush()
      if (!chatKinds.has(event?.type) || typeof event.text !== "string") return false
      if (holding) {
        // A server line without a link doesn't wait: the game reads some of them and never shows them (Bifrost's
        // hidden lines for the leveling guide, party vitals and the skill tree, client/state.mjs).
        if (event.type === "message" && !mayHoldLink(event.text)) return false
        queue.push(event)
        return true
      }
      const found = game()
      if (!found?.state || !found.locale) return false
      const first = readLinks(event.text, found.locale, labels)
      if (!first) return false
      wrap(found.state, found.locale)
      const known = first.ids.every(id => !unknownName.test(String(found.locale.item(id)?.name ?? "")))
      if (known) {
        event.text = first.text
        pending = { ...first, event }
        return false
      }
      holding = true
      queue.push(event)
      const mine = ++round
      Promise.race([found.locale.prepareItems(first.ids), wait(waitMost)]).catch(() => {}).then(() => {
        if (mine === round) release(event, found)
      })
      return true
    } catch (error) {
      console.warn(error)
      return false
    }
  }

  return { hold, watch, flush }
}
