// Bifrost's card-drop announcement in the chat, and the small window its card link opens. The map server
// tells everyone online when a player gets a card (ZC_BROADCASTING_SPECIAL_ITEM_OBTAIN, decoded in
// client/map-events.mjs; rathena/card-announce.py flags the cards). The line names the card as a link; the
// link opens the card's art, name and description over the game, the way an item link does in other online
// games. Neither the line's link nor the window is in the original client.
import { ui } from "../strings.mjs"
import { el } from "./dom.mjs"
import { itemTooltip } from "./inventory.mjs"

// The chat entry for an announcement: `text` is the whole line (the chat log saved by /chat and the page's
// snapshot read it), `parts` the same line with the item as { itemId, name, text } where the link goes.
export function announcement(event, nameOf) {
  const name = nameOf(event.itemId)
  const item = { itemId: event.itemId, name, text: ui.chat.itemLink(name) }
  const who = event.name
  const parts = event.source === "monster" && event.monster ? ui.chat.found.monster(who, item, event.monster)
    : event.source === "box" && event.box ? ui.chat.found.box(who, item, nameOf(event.box))
      : ui.chat.found.npc(who, item)
  return { channel: "drop", text: parts.map(part => (typeof part === "string" ? part : part.text)).join(""), parts }
}

// A chat line's parts as nodes: text stays text and the item becomes a button that opens its window.
export function lineParts(parts, onOpen) {
  return parts.map(part => (typeof part === "string" ? part : el("button", {
    type: "button", class: "item-link", textContent: part.text, title: ui.chat.itemLinkHint(part.name ?? part.text),
    dataset: { item: String(part.itemId) },
    onClick: event => {
      event.stopPropagation()
      onOpen?.(part.itemId, part.item) // Atelier: gear links, the piece's refine and cards (addons/atelier/web/gear-links.mjs).
    },
  })))
}

// One window at a time: opening another card replaces the one shown. It closes on Escape, on a click or tap
// outside it, and with its close button.
export function createCardWindow({ locale, assets }) {
  let backdrop
  let opened = 0
  const page = document.documentElement

  function close() {
    if (!backdrop) return
    backdrop.remove()
    backdrop = undefined
    delete page.dataset.modal
    removeEventListener("keydown", onKey, true)
  }

  // Escape closes only the card: the flag on the page keeps window.mjs from closing a game window with the
  // same key, and stopping the key here keeps it from the game's own keys (controls.mjs).
  function onKey(event) {
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopImmediatePropagation()
    close()
  }

  async function open(itemId, piece) { // Atelier: gear links, a linked piece's refine and cards.
    const seq = ++opened
    await locale.prepareItems([itemId, ...(piece?.cards ?? [])]).catch(() => {}) // Atelier: gear links, its cards' names.
    if (seq !== opened) return
    const info = locale.item(itemId)
    close()
    const closeButton = el("button", {
      type: "button", class: "card-window-close", textContent: String.fromCodePoint(0xd7),
      title: ui.cardWindow.close, "aria-label": ui.cardWindow.close, onClick: close,
    })
    const panel = el("section", { class: "tooltip card-window", role: "dialog", "aria-modal": "true", "aria-label": info.name },
      closeButton, itemTooltip(info, piece, locale, assets)) // Atelier: gear links, shown with its refine and cards.
    // A click, not a press: the whole click lands on the backdrop, so closing the card never also walks the
    // character to where the click was (the game moves on its canvas's click, controls.mjs).
    backdrop = el("div", {
      class: "card-window-backdrop",
      onClick: event => { if (event.target === backdrop) close() },
    }, panel)
    document.body.append(backdrop)
    page.dataset.modal = "card"
    addEventListener("keydown", onKey, true)
    closeButton.focus?.()
  }

  return { open, close, get isOpen() { return Boolean(backdrop) } }
}
