// @ts-check
// Atelier (gear links): the original client's item link, the code that stands for an item in a chat message.
// The pinned rAthena writes it in ItemDatabase::create_item_link (src/map/itemdb.cpp, 1ca3e77) for the answers of
// @iteminfo, @mobinfo, @whodrops and others, and passes a player's message on untouched (clif_process_message in
// src/map/clif.cpp). For our client version (PACKETVER 20220406) it is:
//
//   <ITEML> where-worn.5 is-gear.1 item-id ['%' refine.2] ['&' look.2] '\'' grade.2 (')' card.2){4}
//           ('+' option.2 ',' param.2 '-' value.2)* </ITEML>
//
// Every number is in base 62 (rathena::util::base62_encode, src/common/utilities.cpp), padded with zeros to the width
// given; a larger number takes more characters. The refine is left out at +0, and the look on an item that isn't gear.
// Item links came with later original clients (about 2015); Pre-Renewal had none. Pure, for the bots and the browser.

const digits = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
/** rAthena's MAX_REFINE (src/common/mmo.hpp): a code with more is not believed. */
export const refineMost = 20
const open = "<ITEML>"
const close = "</ITEML>"

/** A number in base 62, as rAthena writes it: nothing for 0. @param {number} value */
const base62 = value => {
  let out = ""
  for (let rest = Math.max(0, Math.floor(value)); rest > 0; rest = Math.floor(rest / 62)) out = digits[rest % 62] + out
  return out
}
/** @param {number} value @param {number} width */
const padded = (value, width) => base62(value).padStart(width, "0")
/** A run of base-62 digits as a number, or undefined. @param {string} text */
const fromBase62 = text => {
  if (!text) return 0
  let value = 0
  for (const char of text) {
    const digit = digits.indexOf(char)
    if (digit < 0) return undefined
    value = value * 62 + digit
  }
  return value
}

/**
 * An item, as far as a link carries it.
 * @typedef {object} Linked
 * @property {number} id
 * @property {number} [refine]
 * @property {readonly number[]} [cards]  the four card slots; empty ones 0
 * @property {number} [location]  where it is worn (rAthena writes where it can be worn)
 * @property {number} [look]  its look's number, for gear
 * @property {boolean} [gear]  whether it is something worn (rAthena's itemdb_isequip2); true unless said
 */

/**
 * The link for one item, as rAthena writes it for PACKETVER 20220406 with no random options and grade 0.
 * @param {Linked} item
 */
export function itemLink(item) {
  const gear = item.gear !== false
  let code = `${open}${padded(item.location ?? 0, 5)}${gear ? "1" : "0"}${base62(item.id)}`
  if ((item.refine ?? 0) > 0) code += `%${padded(item.refine ?? 0, 2)}`
  if (gear) code += `&${padded(item.look ?? 0, 2)}`
  code += `'${padded(0, 2)}`
  for (let slot = 0; slot < 4; slot++) code += `)${padded(item.cards?.[slot] ?? 0, 2)}`
  return code + close
}

/**
 * What one link's code says, or undefined when it isn't one this client version writes.
 * @param {string} body  the text between <ITEML> and </ITEML>
 * @returns {{ id: number, refine: number, cards: number[], location: number, gear: boolean } | undefined}
 */
export function readItemLink(body) {
  const head = /^([0-9a-zA-Z]{5})([01])([0-9a-zA-Z]+)/.exec(body)
  if (!head) return undefined
  const location = fromBase62(head[1])
  const id = fromBase62(head[3])
  if (location === undefined || !id) return undefined
  let refine = 0
  /** @type {number[]} */
  const cards = []
  // The rest is separator and number, again and again: % refine, & look, ' grade, ) a card, + , - an option.
  for (const [, separator, run] of body.slice(head[0].length).matchAll(/([%&')+,-])([0-9a-zA-Z]*)/g)) {
    const value = fromBase62(run)
    if (value === undefined) return undefined
    if (separator === "%") refine = value
    else if (separator === ")") cards.push(value)
  }
  const rebuilt = body.slice(head[0].length).replace(/[%&')+,-][0-9a-zA-Z]*/g, "")
  if (rebuilt || refine > refineMost || cards.length > 4) return undefined
  return { id, refine, cards: cards.filter(card => card > 0), location, gear: head[2] === "1" }
}

/**
 * A message split at its links: text stays text, and each link is what it says. A code this client version doesn't
 * write is left as text.
 * @param {string} text
 * @returns {(string | { code: string, item: NonNullable<ReturnType<typeof readItemLink>> })[]}
 */
export function splitLinks(text) {
  /** @type {(string | { code: string, item: NonNullable<ReturnType<typeof readItemLink>> })[]} */
  const parts = []
  let rest = ""
  let from = 0
  for (const found of text.matchAll(/<ITEML>([^<]{0,120})<\/ITEML>/g)) {
    const item = readItemLink(found[1])
    if (!item) continue
    rest += text.slice(from, found.index)
    if (rest) parts.push(rest)
    rest = ""
    parts.push({ code: found[0], item })
    from = (found.index ?? 0) + found[0].length
  }
  rest += text.slice(from)
  if (rest) parts.push(rest)
  return parts
}

/** Whether a message may hold a link: the cheap test before splitting it. @param {string} text */
export const mayHoldLink = text => typeof text === "string" && text.includes(open)
