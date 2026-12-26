// The item links in chat text: the ones rAthena writes, as in the answers of @ii, @iteminfo and @whodrops, and the
// ones a player adds with Shift+click on an item.
//
// ItemDatabase::create_item_link (src/map/itemdb.cpp) names an item with a code for clients from 2016 on:
//   <ITEML> <equip places>.5 <is equipment>.1 <item id> [%<refine>] [&<look>] '<grade> )<card>... [+<option>...] </ITEML>
// with every number in base 62 (base62_encode in src/common/utilities.cpp: 0-9, then a-z, then A-Z). The client writes
// the item's name in its place. The name uses the id and the refine. The item's window also shows the cards.
// rAthena forwards a player's link unchanged (clif_process_message in src/map/clif.cpp).
// Nothing here touches the page, so the scene can use it too.
import { parseChannel, parseWhisper } from "./chat-commands.mjs"
import { chatLength } from "./protocol.mjs"
import { ui } from "./strings.mjs"

const digits = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
const linkPattern = /<ITEML>[0-9a-zA-Z]{5}[01]([0-9a-zA-Z]{1,6})(?:%([0-9a-zA-Z]{1,6}))?(?![0-9a-zA-Z])([^<]*)<\/ITEML>/g
// CARD0_FORGE, CARD0_CREATE and CARD0_PET (src/map/itemdb.hpp): the card slots contain a maker or pet id, not cards.
const notCards = new Set([0x00ff, 0x00fe, 0x0100])

// itemdb_isequip2 (src/map/itemdb.cpp): armor, weapons, ammunition and shadow gear, by the item kinds packets carry.
const gearKinds = new Set([4, 5, 10, 12])

const base62 = text => [...text].reduce((value, digit) => value * 62 + digits.indexOf(digit), 0)
const toBase62 = (value, width) => {
  let text = ""
  for (let rest = value; rest > 0; rest = Math.floor(rest / 62)) text = digits[rest % 62] + text
  return text.padStart(width, "0")
}
const cardsIn = slots => (notCards.has(slots[0]) ? [] : slots.slice(0, 4))

// Classic RO display name: "+7 Valkyrie Helm [1]" (or "Unidentified item").
export function itemDisplayName(info, item) {
  if (item?.identified === false) return ui.tooltip.unidentified
  const refine = item?.refine ? `+${item.refine} ` : ""
  const slots = info?.slots > 0 ? ` [${info.slots}]` : ""
  return `${refine}${info?.name ?? ""}${slots}`
}

/** The ids of the items a text links to. */
export function itemLinkIds(text) {
  return [...text.matchAll(linkPattern)].map(link => base62(link[1]))
}

/** The text cut at its links: strings, and { itemId, name, text, item } for each item, as lineParts (ui/card-window.mjs) takes them. */
export function itemLinkParts(text, locale) {
  const parts = []
  let from = 0
  for (const link of text.matchAll(linkPattern)) {
    if (link.index > from) parts.push(text.slice(from, link.index))
    const itemId = base62(link[1])
    const cards = cardsIn([...link[3].matchAll(/\)([0-9a-zA-Z]{1,6})/g)].map(card => base62(card[1])))
    const item = { refine: base62(link[2] ?? "0"), cards }
    const name = itemDisplayName(locale.item(itemId), item)
    parts.push({ itemId, name, text: ui.chat.itemLink(name), item })
    from = link.index + link[0].length
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

/** The text with each link as the item's name, for places that show no links. The names must be loaded (prepareItems). */
export function itemLinkText(text, locale) {
  return itemLinkParts(text, locale).map(part => (typeof part === "string" ? part : part.text)).join("")
}

/**
 * Calls `show` at once, so chat lines keep their order, and again when the text has links whose names had to be loaded.
 */
export function showItemLinks(text, locale, show) {
  show()
  const ids = itemLinkIds(text)
  if (!ids.length) return
  const before = itemLinkText(text, locale)
  locale.prepareItems(ids).then(() => { if (itemLinkText(text, locale) !== before) show() }).catch(() => {})
}

/**
 * The link for an item the player has, as create_item_link writes it. The grade and the look are sent as 0: the
 * server doesn't send the client the look for every item, and this client uses neither.
 */
export function itemLink(item) {
  const gear = gearKinds.has(item.kind)
  const cards = cardsIn(item.cards ?? [])
  return `<ITEML>${toBase62(item.location ?? 0, 5)}${gear ? 1 : 0}${toBase62(item.id, 1)}`
    + `${item.refine > 0 ? `%${toBase62(item.refine, 2)}` : ""}${gear ? "&00" : ""}'00`
    + `${[0, 1, 2, 3].map(slot => `)${toBase62(cards[slot] ?? 0, 2)}`).join("")}</ITEML>`
}

/**
 * Whether a typed line is a command, ignoring a whisper, channel, party or guild prefix. rAthena runs @ and # commands
 * in all of them (atcommand_symbol and charcommand_symbol in src/map/atcommand.cpp).
 */
function isCommand(line) {
  const message = parseWhisper(line)?.text ?? parseChannel(line)?.text ?? line.replace(/^[%$]\s*/, "")
  return /^[@#/]/.test(message)
}

/**
 * The items added to the message being typed. The chat box shows their names, and `send` replaces the names with links.
 */
export function createLinkedItems() {
  let linked = []
  return {
    add(label, item) { linked.push({ label, item }) },
    clear() { linked = [] },
    /**
     * Returns the text to send. A name stays plain text if the player edited it, or if its link would make the message
     * longer than `room` bytes. Commands (@ii) are not changed, since they take names.
     */
    send(text, room) {
      if (isCommand(text)) return text
      const found = []
      for (const { label, item } of linked) {
        let at = text.indexOf(label)
        while (found.some(other => other.at === at)) at = text.indexOf(label, at + 1)
        if (at >= 0) found.push({ at, label, code: itemLink(item) })
      }
      let length = chatLength(text)
      let sent = ""
      let from = 0
      for (const { at, label, code } of found.sort((a, b) => a.at - b.at)) {
        const longer = code.length - chatLength(label)
        if (length + longer > room) continue
        length += longer
        sent += text.slice(from, at) + code
        from = at + label.length
      }
      return sent + text.slice(from)
    },
  }
}
