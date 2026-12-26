// The item links rAthena writes into chat text, as in the answers of @ii, @iteminfo and @whodrops.
//
// ItemDatabase::create_item_link (src/map/itemdb.cpp) names an item with a code for clients from 2016 on:
//   <ITEML> <equip places>.5 <is equipment>.1 <item id> [%<refine>] [&<look>] '<grade> )<card>... [+<option>...] </ITEML>
// with every number in base 62 (base62_encode in src/common/utilities.cpp: 0-9, then a-z, then A-Z). The client writes
// the item's name in its place. Only the id and the refine are read here: they are what the name shows.
// Nothing here touches the page, so the scene can use it too.
import { ui } from "./strings.mjs"

const digits = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
const linkPattern = /<ITEML>[0-9a-zA-Z]{5}[01]([0-9a-zA-Z]{1,6})(?:%([0-9a-zA-Z]{1,6}))?(?![0-9a-zA-Z])[^<]*<\/ITEML>/g

const base62 = text => [...text].reduce((value, digit) => value * 62 + digits.indexOf(digit), 0)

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

/** The text cut at its links: strings, and { itemId, name, text } for each item, as lineParts (ui/card-window.mjs) takes them. */
export function itemLinkParts(text, locale) {
  const parts = []
  let from = 0
  for (const link of text.matchAll(linkPattern)) {
    if (link.index > from) parts.push(text.slice(from, link.index))
    const itemId = base62(link[1])
    const name = itemDisplayName(locale.item(itemId), { refine: base62(link[2] ?? "0") })
    parts.push({ itemId, name, text: ui.chat.itemLink(name) })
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
