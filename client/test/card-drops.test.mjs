// Bifrost's card-drop announcement: the map server's ZC_BROADCASTING_SPECIAL_ITEM_OBTAIN (0x07fd) becomes a chat
// line whose card name is a link, and the link opens a small window with the card over the game. The links rAthena
// itself writes into chat text (item-links.mjs) are shown the same way.
import assert from "node:assert/strict"
import { test } from "node:test"

// A small stand-in for the DOM: enough for el(), the chat line's parts and the card window.
class Node {
  constructor(tag) {
    this.tag = tag
    this.children = []
    this.textContent = ""
    this.className = ""
    this.dataset = {}
    this.style = {}
    this.attributes = {}
    this.listeners = {}
    this.parent = undefined
  }
  setAttribute(name, value) { this.attributes[name] = value }
  addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler) }
  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof Node) node.parent = this
      this.children.push(node)
    }
  }
  remove() {
    if (!this.parent) return
    this.parent.children = this.parent.children.filter(child => child !== this)
    this.parent = undefined
  }
  focus() { focused = this }
  fire(type, event = {}) {
    for (const handler of this.listeners[type] ?? []) handler({ target: this, stopPropagation() {}, ...event })
  }
  find(test) {
    if (test(this)) return this
    for (const child of this.children) {
      const found = child instanceof Node && child.find(test)
      if (found) return found
    }
  }
  get text() { return [this.textContent, ...this.children.map(child => (child instanceof Node ? child.text : child))].join(" ").trim() }
}
let focused
const windowListeners = []
// window.mjs closes the top game window on Escape; it asks what has the focus.
globalThis.HTMLInputElement = class {}
globalThis.HTMLTextAreaElement = class {}
globalThis.HTMLSelectElement = class {}
globalThis.document = { createElement: tag => new Node(tag), addEventListener() {}, body: new Node("body"), documentElement: new Node("html") }
globalThis.addEventListener = (type, handler, capture) => windowListeners.push({ type, handler, capture })
globalThis.removeEventListener = (type, handler) => {
  const at = windowListeners.findIndex(entry => entry.type === type && entry.handler === handler)
  if (at >= 0) windowListeners.splice(at, 1)
}

const { decodeMapPacket } = await import("../map-events.mjs")
const { PacketStream, chatMessage, lengths } = await import("../protocol.mjs")
const { createLinkedItems, itemLink, itemLinkIds, itemLinkParts, itemLinkText, showItemLinks } = await import("../item-links.mjs")
const { announcement, createCardWindow, lineParts } = await import("../ui/card-window.mjs")
const { itemSlot } = await import("../ui/inventory.mjs")

// The packet as rAthena's clif_broadcast_obtain_special_item builds it at PACKETVER 20220406.
function obtained({ type, itemId, name, monster, box }) {
  const field = (text, size) => {
    const bytes = new Uint8Array(size)
    bytes.set(new TextEncoder().encode(text).subarray(0, size - 1))
    return bytes
  }
  const parts = [[type], u32(itemId), [24], field(name, 24)]
  if (type === 0) parts.push([4], u32(box))
  else if (type === 1) parts.push([24], field(monster, 24), [0x7f]) // rAthena's length runs one byte past its struct
  else parts.push([0], [0x7f])
  const body = parts.flatMap(part => [...part])
  const bytes = new Uint8Array(4 + body.length)
  const data = new DataView(bytes.buffer)
  data.setUint16(0, 0x07fd, true)
  data.setUint16(2, bytes.length, true)
  bytes.set(body, 4)
  return bytes
}
function u32(value) {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, true)
  return bytes
}

const decodeAll = bytes => [...new PacketStream(lengths.map).push(bytes)].map(frame => decodeMapPacket(frame.id, frame.bytes))

test("a card from a monster decodes with the finder, the card and the monster, at the length rAthena sends", () => {
  const packet = obtained({ type: 1, itemId: 4120, name: "Turquita", monster: "Hydra" })
  assert.equal(packet.length, 60, "12 + 24 + 24, as clif.cpp counts it")
  // Followed by a second packet: the stream must cut the first at its own length.
  const events = decodeAll(new Uint8Array([...packet, ...obtained({ type: 1, itemId: 4035, name: "Bot Ana", monster: "Hydra" })]))
  assert.deepEqual(events[0], { type: "itemAnnounce", source: "monster", itemId: 4120, name: "Turquita", monster: "Hydra" })
  assert.equal(events[1].itemId, 4035)
  assert.equal(events[1].name, "Bot Ana")
})

test("a card from a box names the box, and one from an NPC names nothing else", () => {
  const [box] = decodeAll(obtained({ type: 0, itemId: 4147, name: "Turquita", box: 617 }))
  assert.deepEqual(box, { type: "itemAnnounce", source: "box", itemId: 4147, name: "Turquita", box: 617 })
  const [npc] = decodeAll(obtained({ type: 2, itemId: 4001, name: "Turquita" }))
  assert.deepEqual(npc, { type: "itemAnnounce", source: "npc", itemId: 4001, name: "Turquita" })
})

test("an announcement of an unknown kind is not turned into a line", () => {
  const packet = obtained({ type: 1, itemId: 4120, name: "Turquita", monster: "Hydra" })
  packet[4] = 9
  assert.equal(decodeMapPacket(0x07fd, packet), undefined)
})

test("the chat line names the finder and the monster, with the card as a link", () => {
  const names = { 4120: "Hydra Card", 617: "Old Purple Box" }
  const nameOf = id => names[id]
  const line = announcement({ type: "itemAnnounce", source: "monster", itemId: 4120, name: "Turquita", monster: "Hydra" }, nameOf)
  assert.equal(line.channel, "drop")
  assert.equal(line.text, "Turquita got [Hydra Card] from Hydra")
  assert.deepEqual(line.parts, ["Turquita got ", { itemId: 4120, name: "Hydra Card", text: "[Hydra Card]" }, " from Hydra"])
  assert.equal(announcement({ source: "box", itemId: 4120, name: "Turquita", box: 617 }, nameOf).text, "Turquita got [Hydra Card] from Old Purple Box")
  assert.equal(announcement({ source: "npc", itemId: 4120, name: "Turquita" }, nameOf).text, "Turquita got [Hydra Card]")
})

test("the link in the line opens the card it names", () => {
  const opened = []
  const nodes = lineParts(["Turquita got ", { itemId: 4120, name: "Hydra Card", text: "[Hydra Card]" }, " from Hydra"], id => opened.push(id))
  assert.equal(nodes[0], "Turquita got ")
  assert.equal(nodes[1].tag, "button")
  assert.equal(nodes[1].textContent, "[Hydra Card]")
  assert.equal(nodes[1].dataset.item, "4120")
  assert.equal(nodes[1].attributes.title, "Show Hydra Card")
  nodes[1].fire("click")
  assert.deepEqual(opened, [4120])
})

function cardWindow() {
  const hydra = {
    id: 4120, name: "Hydra Card", category: "card", type: "Card", weight: 1,
    illustration: "data/texture/x/cardbmp/hydra.bmp", description: ["Increases damage against Demi-Human monsters by 20%."],
  }
  const locale = { prepareItems: async () => {}, item: id => (id === 4120 ? hydra : { id, name: `Unknown Item #${id}`, description: [] }) }
  return createCardWindow({ locale, assets: undefined })
}
const shown = () => document.body.children.find(child => child.className === "card-window-backdrop")
const escape = () => {
  let stopped = false
  const event = { key: "Escape", preventDefault() {}, stopImmediatePropagation() { stopped = true } }
  for (const { handler } of windowListeners.filter(entry => entry.type === "keydown")) handler(event)
  return stopped
}

test("the card window shows the card's name and description, and Escape closes only it", async () => {
  const win = cardWindow()
  await win.open(4120)
  const backdrop = shown()
  assert.ok(backdrop, "the window is over the game")
  const panel = backdrop.find(node => node.attributes.role === "dialog")
  assert.equal(panel.attributes["aria-label"], "Hydra Card")
  assert.match(panel.text, /Hydra Card/)
  assert.match(panel.text, /Demi-Human monsters by 20%/)
  assert.equal(document.documentElement.dataset.modal, "card", "game windows leave Escape to the card")
  assert.equal(focused?.className, "card-window-close")
  assert.equal(escape(), true, "Escape stops at the card")
  assert.equal(shown(), undefined)
  assert.equal(win.isOpen, false)
  assert.equal(document.documentElement.dataset.modal, undefined)
  assert.equal(escape(), false, "with the window closed, Escape is the game's again")
})

test("a click outside the card or on its close button closes it, a click on the card does not", async () => {
  const win = cardWindow()
  await win.open(4120)
  const backdrop = shown()
  const panel = backdrop.find(node => node.attributes.role === "dialog")
  for (const handler of backdrop.listeners.click) handler({ target: panel })
  assert.equal(win.isOpen, true, "a click inside the card keeps it")
  backdrop.fire("click")
  assert.equal(win.isOpen, false)

  await win.open(4120)
  shown().find(node => node.className === "card-window-close").fire("click")
  assert.equal(win.isOpen, false)
  assert.equal(shown(), undefined)
})

test("opening another card replaces the one shown", async () => {
  const win = cardWindow()
  await win.open(4120)
  await win.open(4001)
  assert.equal(document.body.children.filter(child => child.className === "card-window-backdrop").length, 1)
  assert.match(shown().text, /Unknown Item #4001/)
  win.close()
})

// rAthena's links as create_item_link (src/map/itemdb.cpp) writes them at PACKETVER 20220406.
const knifeLink = "<ITEML>000021jn&02'00)00)00)00)00</ITEML>"
const cardLink = "<ITEML>00000012x'00)00)00)00)00</ITEML>"
const refinedLink = "<ITEML>000021jn%07&02'00)12x)00)00)00+01,00-05</ITEML>"

// A locale whose item names arrive when `load` is called, as the item tables do.
function lateLocale() {
  const table = { 1201: { name: "Knife", slots: 3 }, 4001: { name: "Poring Card", slots: 0 } }
  const waiting = []
  let loaded = false
  return {
    item: id => (loaded && table[id]) || { name: `Unknown Item #${id}` },
    prepareItems: () => new Promise(resolve => { loaded ? resolve() : waiting.push(resolve) }),
    async load() {
      loaded = true
      for (const resolve of waiting.splice(0)) resolve()
      await new Promise(resolve => setImmediate(resolve))
    },
  }
}

test("the answers of @ii and @whodrops name the item as a link instead of showing its code", async () => {
  const locale = lateLocale()
  await locale.load()
  const line = `Item: 'Knife'/'${knifeLink}' (1201) Type: Weapon | Extra Effect: None`
  assert.deepEqual(itemLinkParts(line, locale), [
    "Item: 'Knife'/'", { itemId: 1201, name: "Knife [3]", text: "[Knife [3]]", item: { refine: 0, cards: [0, 0, 0, 0] } }, "' (1201) Type: Weapon | Extra Effect: None",
  ])
  assert.equal(itemLinkText(`Item: '${cardLink}' (ID:4001)`, locale), "Item: '[Poring Card]' (ID:4001)")
})

test("a link's refine is in the name, and its cards and options are not taken for the item", async () => {
  const locale = lateLocale()
  await locale.load()
  assert.deepEqual(itemLinkIds(refinedLink + cardLink), [1201, 4001])
  assert.equal(itemLinkText(refinedLink + cardLink, locale), "[+7 Knife [3]][Poring Card]")
})

test("text without a whole link stays as it is", () => {
  const locale = lateLocale()
  for (const text of ["", "hello", "<b>hi</b>", "<ITEML></ITEML>", "<ITEML>000021jn'00)00", "1 < 2 > 0"]) {
    assert.equal(itemLinkText(text, locale), text)
    assert.deepEqual(itemLinkIds(text), [])
  }
})

test("a line is shown at once and again when its item names have loaded, and only then", async () => {
  const locale = lateLocale()
  const shown = []
  const show = text => showItemLinks(text, locale, () => shown.push(itemLinkText(text, locale)))
  show("hello")
  show(cardLink)
  assert.deepEqual(shown, ["hello", "[Unknown Item #4001]"])
  await locale.load()
  assert.deepEqual(shown.splice(0), ["hello", "[Unknown Item #4001]", "[Poring Card]"])
  show(cardLink)
  await locale.load()
  assert.deepEqual(shown, ["[Poring Card]"], "a name that is known is not drawn twice")
})

// ---- linking your own items with Shift+click ----

const knife = { id: 1201, kind: 5, location: 2, refine: 7, cards: [4001, 0, 0, 0], identified: true, index: 3, count: 1 }
const knifeName = "[+7 Knife [3]]"

test("an item's link is written as rAthena writes it, and is read back with its refine and cards", async () => {
  const locale = lateLocale()
  await locale.load()
  assert.equal(itemLink(knife), "<ITEML>000021jn%07&00'00)12x)00)00)00</ITEML>")
  assert.equal(itemLink({ id: 4001, kind: 6, location: 0, cards: [0, 0, 0, 0] }), cardLink, "no refine and no look on an item that isn't gear")
  assert.deepEqual(itemLinkParts(itemLink(knife), locale), [
    { itemId: 1201, name: "+7 Knife [3]", text: knifeName, item: { refine: 7, cards: [4001, 0, 0, 0] } },
  ])
})

test("a forged weapon's maker is not read as cards", () => {
  const forged = itemLink({ ...knife, cards: [255, 1280, 5000, 2] })
  assert.equal(forged, "<ITEML>000021jn%07&00'00)00)00)00)00</ITEML>")
  const [part] = itemLinkParts("<ITEML>000021jn&02'00)47)kE)1iE)02</ITEML>", lateLocale())
  assert.deepEqual(part.item.cards, [], "rAthena's own links name the maker there")
})

test("item names are replaced with links when the message is sent", () => {
  const linked = createLinkedItems()
  const plain = { ...knife, cards: [0, 0, 0, 0] }
  linked.add(knifeName, knife)
  linked.add(knifeName, plain)
  assert.equal(linked.send(`S> ${knifeName} or ${knifeName} cheap`, 180), `S> ${itemLink(knife)} or ${itemLink(plain)} cheap`)
  assert.equal(linked.send("S> [+8 Knife [3]]", 180), "S> [+8 Knife [3]]", "a name the player changed stays text")
  for (const command of ["@ii", "#item Nyx", "/organize", "%@ii", "$@ii", "/w Nyx @ii", "#trade @ii"]) {
    assert.equal(linked.send(`${command} ${knifeName}`, 180), `${command} ${knifeName}`, "a command takes names")
  }
  for (const prefix of ["%", "$", "/w Nyx ", '/w "Two Words" ', "#trade "]) {
    assert.equal(linked.send(`${prefix}${knifeName}`, 180), `${prefix}${itemLink(knife)}`)
  }
  linked.clear()
  assert.equal(linked.send(knifeName, 180), knifeName)
})

test("a link that would make the message too long is sent as the item's name", () => {
  const linked = createLinkedItems()
  linked.add(knifeName, knife)
  linked.add(knifeName, knife)
  const code = itemLink(knife)
  const room = code.length + 1 + knifeName.length
  assert.equal(linked.send(`${knifeName} ${knifeName}`, room), `${code} ${knifeName}`)
  const sent = linked.send(`\u2026\u00e9 ${knifeName}`, 5 + code.length)
  assert.equal(sent, `\u2026\u00e9 ${code}`)
  assert.equal(chatMessage("Nyx", sent).length, 5 + "Nyx : ".length + 5 + code.length, "counted as it is sent")
  assert.equal(linked.send(`\u2026\u00e9 ${knifeName}`, 4 + code.length), `\u2026\u00e9 ${knifeName}`)
})

test("Shift+click adds an item once, and Shift+double-click doesn't use it", () => {
  const shared = []
  const used = []
  const slot = (item, more = { onShare: it => shared.push(it) }) =>
    itemSlot({ item, info: { name: "Knife", slots: 3 }, locale: { item: () => ({}) }, onActivate: it => used.push(it), ...more })
  const node = slot(knife)
  node.fire("click", { shiftKey: true, detail: 1 })
  node.fire("click", { shiftKey: true, detail: 2 })
  node.fire("dblclick", { shiftKey: true })
  assert.deepEqual([shared.length, used.length], [1, 0])
  node.fire("click", { detail: 1 })
  node.fire("dblclick")
  assert.deepEqual([shared.length, used.length], [1, 1], "without Shift nothing changes")
  slot({ ...knife, identified: false }).fire("click", { shiftKey: true, detail: 1 })
  assert.equal(shared.length, 1, "an unidentified item is not named")
  slot(knife, {}).fire("dblclick", { shiftKey: true })
  assert.equal(used.length, 2, "a window that shares nothing keeps its double-click")
})

test("the window a link opens shows that item's refine and cards", async () => {
  const locale = lateLocale()
  await locale.load()
  const win = createCardWindow({ locale, assets: undefined })
  const [link] = lineParts(itemLinkParts(itemLink(knife), locale), win.open)
  link.fire("click")
  await new Promise(resolve => setImmediate(resolve))
  assert.match(shown().text, /\+7/)
  assert.match(shown().text, /Poring Card/)
  win.close()
})
