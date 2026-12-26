// The Cart window (Alt+W), as the original client's: what a merchant's pushcart holds, how many kinds of item and
// how much weight it carries. An item is taken out by double-clicking it or dragging it onto the bag, and put in by
// dragging it here from the bag. Taking and putting are decided by main.mjs (they ask how many); this window shows
// and passes on. The cart's contents come from the server (clif_cartlist and its neighbours in rAthena's clif.cpp).
import { ui } from "../strings.mjs"
import { el } from "./dom.mjs"
import { readDrag } from "./drag.mjs"
import { itemSlot } from "./inventory.mjs"
import { createWindow } from "./window.mjs"

export function createCart({ state, locale, assets, onTake, onPut, onTakeFromStorage = () => {}, onInspect, onShare }) {
  const words = ui.cart
  const count = el("span", { class: "cart-count" })
  const grid = el("div", { class: "item-grid cart-grid", role: "list" })
  const content = el("div", { class: "cart-window" }, el("div", { class: "cart-tools" }, el("span", { class: "faint", textContent: words.hint }), count), grid)
  const win = createWindow({
    name: "cart", title: ui.windows.cart, hint: ui.windows.shortcuts.cart, x: Math.max(20, innerWidth - 420), y: 340, width: 396, content,
    onOpen: () => render(),
  })
  let drawing

  async function render() {
    const cart = state.cart
    if (!win.isOpen || !cart) return
    const token = (drawing = Symbol())
    // The server counts weight in tenths, as it does the bag's.
    count.textContent = words.count(cart.items.size, cart.max, Math.floor(cart.weight / 10), Math.floor(cart.maxWeight / 10))
    const items = [...cart.items.values()].sort((a, b) => a.index - b.index)
    await locale.prepareItems(items.flatMap(item => [item.id, ...(item.cards ?? []).filter(id => id > 0 && id !== 254 && id !== 255)]))
    if (token !== drawing) return
    grid.replaceChildren(...(items.length
      ? items.map(item => itemSlot({ item, info: locale.item(item.id), assets, locale, drag: "carted", onActivate: onTake, onInspect, onShare }))
      : [el("p", { class: "empty-note", style: { gridColumn: "1 / -1" }, textContent: words.empty })]))
  }

  // An item dragged over from the bag or open storage goes directly into the cart.
  win.root.addEventListener("dragover", event => {
    if (["item", "stored"].includes(readDrag(event)?.kind)) event.preventDefault()
  })
  win.root.addEventListener("drop", event => {
    const payload = readDrag(event)
    if (payload?.kind === "item") {
      event.preventDefault()
      onPut(payload.index)
    } else if (payload?.kind === "stored") {
      event.preventDefault()
      onTakeFromStorage(payload.index)
    }
  })

  state.on("cart", () => {
    if (!state.cart) win.close()
    else render()
  })
  return win
}
