// @ts-check
// Atelier (gear links): turns the gear a bot names in an answer into the original client's item links
// (../../../web/item-link.mjs), as the line is said. The line is chosen, filled and split exactly as before; here a
// piece's words in a filled gear slot ("+10 Zweihander" in "a +10 Zweihander with two Abysmal Knight Cards in it")
// become its link, one piece after another in the order they are said, while the message stays within what the chat
// takes. A piece with no room stays words, so a link never costs a bot its line or adds a message. Only text a gear
// slot filled is looked at: a line's own words are never linked. The other way, a player's links are read back as
// the words they show before a message is understood. Pure: no bots, no files, no clock.
import { itemLink, mayHoldLink, splitLinks } from "../../../web/item-link.mjs"

/**
 * One piece a bot may name, as truth.mjs `gearPieces` gives it.
 * @typedef {{ words: string, item: import("../../../web/item-link.mjs").Linked }} Piece
 */

/**
 * A player's message with the item links in it read as the words they show ("is +7 Buckler good?"), so a question
 * about a linked item is understood as one typed out. An item the install doesn't name is "an item".
 * @param {string} text
 * @param {{ item(id: number): string | undefined }} names
 */
export function linksAsWords(text, names) {
  if (!mayHoldLink(text)) return text
  return splitLinks(text).map(part => {
    if (typeof part === "string") return part
    const name = names.item(part.item.id)
    return name ? `${part.item.refine > 0 ? `+${part.item.refine} ` : ""}${name.replace(/^Costume\s+/i, "")}` : "an item"
  }).join("")
}

/** The game's limit for one message's bytes, the speaker's "name : " counted in public and party chat (client/protocol.mjs). */
export const chatBytes = 200

/**
 * How many characters of message a bot has in a channel: a whisper's 200 are the message's own; public and party
 * chat count "name : " too.
 * @param {"public" | "party" | "whisper"} channel
 * @param {string} name  the bot's character name
 */
export const roomFor = (channel, name) => (channel === "whisper" ? chatBytes : chatBytes - name.length - " : ".length)

/** A letter or digit: a piece's words must not run on into one, so "Ring" is never found in "Earring". */
const wordy = /[\p{L}\p{N}]/u

/**
 * Where each filled gear slot's text stands in a message.
 * @param {string} text
 * @param {readonly string[]} filled
 */
function slotSpans(text, filled) {
  /** @type {{ at: number, end: number }[]} */
  const spans = []
  for (const value of filled) {
    if (!value) continue
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) spans.push({ at, end: at + value.length })
  }
  return spans
}

/**
 * A message with the gear it names as links, where there is room.
 * @param {string} text  the message as it is said today
 * @param {{ pieces: readonly Piece[], filled: readonly string[], room: number }} gear
 *   `pieces`: what the bot wears; `filled`: the text its gear slots were filled with
 * @returns {string}
 */
export function linkGear(text, { pieces, filled, room }) {
  if (!pieces.length || !filled.length) return text
  const slots = slotSpans(text, filled)
  /** @type {{ at: number, end: number, piece: Piece }[]} */
  const found = []
  // The longest words first, so a Hat inside a Party Hat is the Party Hat; each piece takes the first place left.
  for (const piece of [...pieces].sort((a, b) => b.words.length - a.words.length)) {
    if (!piece.words) continue
    for (let at = text.indexOf(piece.words); at >= 0; at = text.indexOf(piece.words, at + 1)) {
      const end = at + piece.words.length
      if (wordy.test(text[at - 1] ?? "") || wordy.test(text[end] ?? "")) continue
      if (!slots.some(slot => slot.at <= at && end <= slot.end)) continue
      if (found.some(other => at < other.end && end > other.at)) continue
      found.push({ at, end, piece })
      break
    }
  }
  found.sort((a, b) => a.at - b.at)
  let length = text.length
  let out = ""
  let from = 0
  for (const { at, end, piece } of found) {
    const code = itemLink(piece.item)
    const grown = length - (end - at) + code.length
    if (grown > room) continue
    length = grown
    out += text.slice(from, at) + code
    from = end
  }
  return out + text.slice(from)
}
