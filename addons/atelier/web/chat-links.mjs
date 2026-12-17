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
  const name = locale.item(item.id).name
  if (unknownName.test(name)) return { words: name }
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


/**
 * The reader for one page. `game()` gives the game's state and locale once it has them (window.bifrost).
 * @param {() => { state: any, locale: any } | undefined} game
 * @param {Labels} labels
 * @param {{ wait?: (ms: number) => Promise<void> }} [options]
 */
export function createReader(game, labels, { wait = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
  /** The words and links of the message being applied, and the event, for its chat line. */
  let pending
  /** Chat events waiting behind one that waits for its names. */
  let queue = []
  let holding = false
  const wrapped = new WeakSet()

  // The chat line of the message being applied gets its links. A line the game adds itself with a link in it, as a
  // whisper the player sent with an item in it, is read here too. Wrapped on the game's own state object, once.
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
  }

  /** Reads the links in the lines the game adds itself, from now on: called once the game is there. */
  function watch() {
    const found = game()
    if (found?.state && found.locale) wrap(found.state, found.locale)
    return Boolean(found?.state)
  }

  /**
   * Called with each map event before the game applies it. True when the event is kept to be given back later
   * through `replay`; false lets the game go on with it now, its codes already replaced.
   * @param {any} event
   * @param {(event: any) => void} replay
   */
  function hold(event, replay) {
    try {
      // Given back after its wait, an event comes through here once more, its codes already words.
      if (pending?.event !== event) pending = undefined
      if (!chatKinds.has(event?.type) || typeof event.text !== "string") return false
      if (holding) {
        queue.push(event)
        return true
      }
      const found = game()
      if (!found?.state || !found.locale) return false
      const first = readLinks(event.text, found.locale, labels)
      if (!first) return false
      wrap(found.state, found.locale)
      const known = first.ids.every(id => !unknownName.test(found.locale.item(id).name))
      if (known) {
        event.text = first.text
        pending = { ...first, event }
        return false
      }
      holding = true
      queue.push(event)
      Promise.race([found.locale.prepareItems(first.ids), wait(waitMost)]).catch(() => {}).then(() => {
        holding = false
        const waiting = queue
        queue = []
        for (const held of waiting) {
          // Read again now that the names are in: a message still waiting makes the rest wait again behind it.
          if (holding) {
            queue.push(held)
            continue
          }
          if (held.type && mayHoldLink(held.text)) {
            const read = readLinks(held.text, found.locale, labels)
            if (read && read.ids.some(id => unknownName.test(found.locale.item(id).name)) && held !== event) {
              if (hold(held, replay)) continue
            } else if (read) {
              held.text = read.text
              pending = { ...read, event: held }
            }
          }
          try {
            replay(held)
          } catch (error) {
            console.warn(error)
          }
        }
      })
      return true
    } catch (error) {
      console.warn(error)
      return false
    }
  }

  return { hold, watch }
}
