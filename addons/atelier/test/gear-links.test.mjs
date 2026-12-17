// @ts-check
// Atelier (gear links): the item link's code against rAthena's, the bots' answers with their gear as links, and the
// reader that turns the codes in the chat back into words and links, and a player's own items put in the chat. Item ids
// are rAthena's Pre-Renewal ones; no game data is read.
import assert from "node:assert/strict"
import test from "node:test"
import { createReader, linkPart, readLinks, waitMost } from "../web/chat-links.mjs"
import { itemLink, readItemLink, splitLinks } from "../web/item-link.mjs"
import { chatBytes, linkGear, linksAsWords, roomFor } from "../server/society/understand/links.mjs"
import { createShareClicks, createSharing, guildBound, insertLabel, ownedAt, roomFor as typedRoom, shareLabel } from "../web/share-links.mjs"
import { gearFilled, gearPieces } from "../server/society/understand/truth.mjs"
import { checkUnderstood } from "../server/society/understand/settings.mjs"

// A +10 Zweihander (1168) worn in both hands (34) with two Abysmal Knight Cards (4140), its look 3, worked out by hand
// from rAthena's create_item_link (src/map/itemdb.cpp) and base62_encode (src/common/utilities.cpp): 1168 is 18 * 62 +
// 52, "iQ"; 4140 is 1 * 62 * 62 + 4 * 62 + 48, "14M"; 34 is "y", padded to five; the refine 10 is "a", padded to two.
const zweihander = "<ITEML>0000y1iQ%0a&03'00)14M)14M)00)00</ITEML>"

test("an item link is written as rAthena writes it for PACKETVER 20220406", () => {
  assert.equal(itemLink({ id: 1168, refine: 10, cards: [4140, 4140], location: 34, look: 3 }), zweihander)
  // At +0 the refine is left out; an item that isn't gear has no look.
  assert.equal(itemLink({ id: 4140, gear: false }), "<ITEML>000000"+"14M'00)00)00)00)00</ITEML>")
  assert.equal(itemLink({ id: 2104, location: 32 }), "<ITEML>0000w1xW&00'00)00)00)00)00</ITEML>")
})

test("a link reads back to its item, and a code it can't believe is not one", () => {
  assert.deepEqual(readItemLink(zweihander.slice(7, -8)), { id: 1168, refine: 10, cards: [4140, 4140], location: 34, gear: true })
  // rAthena's random options after the cards are passed over.
  assert.deepEqual(readItemLink("0000y1iQ&03'00)00)00)00)00+01,02-03")?.id, 1168)
  for (const bad of ["", "0000y1", "0000y1iQ%0l", "0000y1iQ)00)00)00)00)00", "0000y1iQ#03", "0000y2iQ"]) assert.equal(readItemLink(bad), undefined, bad)
  // +21 is past rAthena's MAX_REFINE.
  assert.equal(readItemLink("0000y1iQ%0l"), undefined)
  assert.equal(readItemLink("0000y1iQ%0k")?.refine, 20)
})

test("a message splits at its links, and a code that isn't one stays text", () => {
  const parts = splitLinks(`It's a ${zweihander} and a <ITEML>nope</ITEML>.`)
  assert.equal(parts.length, 3)
  assert.equal(parts[0], "It's a ")
  assert.equal(typeof parts[1] === "object" && parts[1].item.id, 1168)
  assert.equal(parts[2], " and a <ITEML>nope</ITEML>.")
  assert.deepEqual(splitLinks("No links here."), ["No links here."])
})

// A bot's gear, as his worldView reads it, and the install's names for it.
const names = {
  item: (/** @type {number} */ id) => /** @type {Record<number, string>} */ ({
    1168: "Zweihander", 1201: "Knife", 2301: "Cotton Shirt", 2104: "Buckler", 2621: "Ring", 2626: "Earring", 2412: "Shoes", 2414: "Variant Shoes", 5019: "Corsair",
    31000: "Costume Bunny Band", 4140: "Abysmal Knight Card", 4058: "Thara Frog Card", 4044: "Smokie Card",
  })[id],
  isCard: (/** @type {number} */ id) => id >= 4000 && id < 5000,
  job: () => undefined,
}
const worn = [
  { id: 1168, refine: 10, location: 34, cards: [4140, 4140] },
  { id: 2621, location: 8, cards: [4044] },
  { id: 2626, location: 128 },
  { id: 5019, refine: 4, location: 256 },
  { id: 31000, location: 1024 },
]

test("a bot's pieces are named as its answers name them; its cards only when the cards are asked", () => {
  const pieces = gearPieces(worn, names)
  assert.deepEqual(pieces.map(piece => piece.words), ["+10 Zweihander", "Ring", "Earring", "+4 Corsair", "Bunny Band"])
  // The bot knows where a piece is worn but not its look's number, which a link carries as 0 then; the reader never uses it.
  assert.deepEqual(pieces[0].item, { id: 1168, refine: 10, cards: [4140, 4140], location: 34 })
  assert.deepEqual(gearPieces(worn, names, { cards: true }).slice(5).map(piece => piece.words), ["Abysmal Knight Card", "Smokie Card"])
  assert.deepEqual(gearPieces(undefined, names), [])
  assert.deepEqual(gearFilled({ asker: "Ana", "gear.weapon": "a +10 Zweihander", "gear.spot": "on my head", "gear.shield": null }), ["a +10 Zweihander"])
})

test("each piece a gear slot names becomes its link, in order, while the message has room", () => {
  const pieces = gearPieces(worn, names)
  const weapon = "a +10 Zweihander with two Abysmal Knight Cards in it"
  const text = `It's ${weapon}. I like it.`
  assert.equal(linkGear(text, { pieces, filled: [weapon], room: 200 }), `It's a ${zweihander.replace("&03", "&00")} with two Abysmal Knight Cards in it. I like it.`)
  // The line's own words are never linked, only what a slot filled.
  assert.equal(linkGear("Ring me later. It's a Ring.", { pieces, filled: ["a Ring"], room: 200 }).startsWith("Ring me later. It's a <ITEML>"), true)
  // "Ring" is not found inside "Earring", and the longest name wins its place.
  const accessories = "an Earring and a Ring with a Smokie Card in it"
  const linked = linkGear(accessories, { pieces, filled: [accessories], room: 200 })
  assert.deepEqual(splitLinks(linked).filter(part => typeof part === "object").map(part => typeof part === "object" && part.item.id), [2626, 2621])
  // No room: the first piece that fits is linked, the rest stay words, and the message never grows past the room.
  const tight = linkGear(accessories, { pieces, filled: [accessories], room: accessories.length + 40 })
  assert.ok(tight.length <= accessories.length + 40)
  assert.equal(splitLinks(tight).filter(part => typeof part === "object").length, 1)
  assert.equal(linkGear(accessories, { pieces, filled: [accessories], room: accessories.length }), accessories)
  // A costume is linked by the words the bot says it with.
  assert.match(linkGear("It's a costume: a Bunny Band.", { pieces, filled: ["a Bunny Band"], room: 200 }), /^It's a costume: a <ITEML>000gw1840/)
})

test("the room is what the chat takes: a whisper's 200, else less the bot's name and ' : '", () => {
  assert.equal(roomFor("whisper", "Ana"), chatBytes)
  assert.equal(roomFor("public", "Ana"), 200 - 6)
  assert.equal(roomFor("party", "Twentythree Letters Abc"), 200 - 26)
})

test("links are on by default, and can be switched off", () => {
  assert.equal(checkUnderstood(undefined).settings.links, true)
  assert.equal(checkUnderstood({ links: false }).settings.links, false)
  assert.deepEqual(checkUnderstood({ links: "no" }).problems, ["understood.links is true or false; using true"])
})

// The reader, with the install's names as a stand-in for the game's locale.
const labels = { link: (/** @type {string} */ words) => `[${words}]`, prefix: (/** @type {string} */ channel) => (channel === "party" ? "[Party] " : "") }
function fakeGame(loaded = [1168, 4140, 2104, 31000]) {
  const known = new Set(loaded)
  const lines = /** @type {any[]} */ ([])
  const asked = /** @type {number[][]} */ ([])
  /** @type {() => void} */
  let finish = () => {}
  const locale = {
    item: (/** @type {number} */ id) => ({ name: known.has(id) ? names.item(id) ?? `Unknown Item #${id}` : `Unknown Item #${id}` }),
    prepareItems: (/** @type {number[]} */ ids) => {
      asked.push(ids)
      return new Promise(done => { finish = () => { for (const id of ids) known.add(id); done(undefined) } })
    },
  }
  const state = { addChat(/** @type {any} */ entry) { lines.push(entry) } }
  return { game: { state, locale }, lines, asked, load: () => finish() }
}

test("a link reads as words, and as a link to the exact piece; a costume without 'Costume '", () => {
  const { game } = fakeGame()
  assert.deepEqual(linkPart({ id: 1168, refine: 10, cards: [4140, 4140] }, game.locale, labels), {
    words: "+10 Zweihander", part: { itemId: 1168, name: "Zweihander", text: "[+10 Zweihander]", item: { refine: 10, cards: [4140, 4140] } },
  })
  assert.equal(linkPart({ id: 31000, refine: 0, cards: [] }, game.locale, labels).words, "Bunny Band")
  // An id this install doesn't know is words, and links nothing.
  assert.deepEqual(linkPart({ id: 9999, refine: 0, cards: [] }, game.locale, labels), { words: "Unknown Item #9999" })
  const read = readLinks(`Ana : It's a ${zweihander}.`, game.locale, labels)
  assert.equal(read?.text, "Ana : It's a +10 Zweihander.")
  assert.equal(readLinks("Ana : hello", game.locale, labels), undefined)
})

test("a chat message's codes become words before the game applies it, and its chat line gets the links", () => {
  const { game, lines } = fakeGame()
  const reader = createReader(() => game, labels)
  const event = { type: "chat", id: 5, text: `Ana : It's a ${zweihander}.` }
  const replayed = /** @type {any[]} */ ([])
  assert.equal(reader.hold(event, held => replayed.push(held)), false, "names known: the game goes on with it now")
  assert.equal(event.text, "Ana : It's a +10 Zweihander.", "the words over a head and the chat log read words")
  game.state.addChat({ channel: "public", text: event.text })
  assert.deepEqual(lines[0].parts, ["Ana : It's a ", { itemId: 1168, name: "Zweihander", text: "[+10 Zweihander]", item: { refine: 10, cards: [4140, 4140] } }, "."])
  // A party line carries the owner's prefix itself, since a line of parts is drawn as its parts.
  const party = { type: "partyChat", text: `Ana : ${zweihander}` }
  reader.hold(party, () => {})
  game.state.addChat({ channel: "party", text: party.text })
  assert.equal(lines[1].parts[0], "[Party] ")
  // Other events, and chat without links, pass untouched.
  const walk = { type: "move", text: zweihander }
  assert.equal(reader.hold(walk, () => {}), false)
  assert.equal(walk.text, zweihander)
  game.state.addChat({ channel: "public", text: "Bo : hi" })
  assert.equal(lines[2].parts, undefined)
  assert.equal(replayed.length, 0)
})

test("a message naming an item not loaded waits for its name, and the chat after it waits behind it", async () => {
  const { game, lines, asked, load } = fakeGame([1168, 4140])
  const reader = createReader(() => game, labels, { wait: () => new Promise(() => {}) })
  /** @type {any[]} */
  const applied = []
  /** @param {any} event */
  const onEvent = event => {
    if (reader.hold(event, onEvent)) return
    applied.push(event)
    if (event.type === "chat") game.state.addChat({ channel: "public", text: event.text })
  }
  onEvent({ type: "chat", id: 1, text: `Ana : A <ITEML>0000w1xW&00'00)13s)00)00)00</ITEML>.` })
  onEvent({ type: "chat", id: 2, text: "Bo : after" })
  onEvent({ type: "move", id: 3 })
  assert.deepEqual(applied.map(event => event.id), [3], "only the chat waits")
  assert.deepEqual(asked, [[2104, 4058]])
  load()
  await new Promise(done => setTimeout(done, 0))
  assert.deepEqual(applied.map(event => event.id), [3, 1, 2], "in the order they came")
  assert.equal(lines[0].text, "Ana : A Buckler.")
  assert.equal(lines[0].parts[1].text, "[Buckler]")
  assert.equal(lines[1].parts, undefined)
})

test("names that never come let the message through as words after the wait", async () => {
  const { game, lines } = fakeGame([])
  const reader = createReader(() => game, labels, { wait: () => Promise.resolve() })
  /** @param {any} event */
  const onEvent = event => {
    if (reader.hold(event, onEvent)) return
    game.state.addChat({ channel: "public", text: event.text })
  }
  onEvent({ type: "chat", text: `Ana : ${zweihander}` })
  await new Promise(done => setTimeout(done, 0))
  assert.equal(lines[0].text, "Ana : Unknown Item #1168")
  assert.ok(waitMost <= 5000, "a moment at most")
})

test("the reader fails open: no game yet, or a broken one, and the event goes on as it came", () => {
  assert.equal(createReader(() => undefined, labels).hold({ type: "chat", text: zweihander }, () => {}), false)
  const broken = createReader(() => ({ state: {}, locale: { item() { throw new Error("broken") } } }), labels)
  const event = { type: "chat", text: `Ana : ${zweihander}` }
  const warn = console.warn
  console.warn = () => {}
  try {
    assert.equal(broken.hold(event, () => {}), false)
  } finally {
    console.warn = warn
  }
})

// A player's own items in the chat.
const buckler = { id: 2104, refine: 7, cards: [4058, 0, 0, 0], location: 32, identified: true }

test("an item a player shares is labelled as its link reads: refine and name, a costume without 'Costume '", () => {
  const { game } = fakeGame()
  assert.equal(shareLabel(buckler, game.locale, labels), "[+7 Buckler]")
  assert.equal(shareLabel({ id: 31000, location: 1024 }, game.locale, labels), "[Bunny Band]")
  // Not identified, or not named by the install: nothing to share.
  assert.equal(shareLabel({ ...buckler, identified: false }, game.locale, labels), undefined)
  assert.equal(shareLabel({ id: 9999 }, game.locale, labels), undefined)
})

test("a label goes in at the cursor, spaced, and only if the chat box has room for it", () => {
  const input = { value: "is this good?", maxLength: 150, selectionStart: 7, selectionEnd: 7 }
  assert.equal(insertLabel(input, "[+7 Buckler]"), true)
  assert.equal(input.value, "is this [+7 Buckler] good?")
  const full = { value: "x".repeat(140), maxLength: 150, selectionStart: 140, selectionEnd: 140 }
  assert.equal(insertLabel(full, "[+7 Buckler]"), false)
  assert.equal(full.value, "x".repeat(140))
})

test("on sending, each shared label becomes its item's link while the message has room; anything else stays words", () => {
  const sharing = createSharing()
  sharing.add("[+7 Buckler]", buckler)
  const code = "<ITEML>0000w1xW%07&00'00)13s)00)00)00</ITEML>"
  assert.equal(sharing.send("is [+7 Buckler] good?", 200), `is ${code} good?`)
  // A label typed by hand, or changed, links nothing.
  assert.equal(sharing.send("is [+8 Buckler] good?", 200), "is [+8 Buckler] good?")
  // The same item shared twice is two links, and the second without room stays words.
  sharing.add("[+7 Buckler]", buckler)
  const two = "[+7 Buckler] or [+7 Buckler]?"
  assert.equal(sharing.send(two, 200), `${code} or ${code}?`)
  assert.equal(sharing.send(two, two.length + code.length - 12), `${code} or [+7 Buckler]?`)
  assert.equal(sharing.count, 2)
  sharing.clear()
  assert.equal(sharing.send("is [+7 Buckler] good?", 200), "is [+7 Buckler] good?")
  assert.equal(typedRoom("Linktester"), 200 - 13)
})

test("the link a player sends reads back as the same piece, and a bot understands it as the words it shows", () => {
  const sharing = createSharing()
  sharing.add("[+7 Buckler]", buckler)
  const sent = sharing.send("what about [+7 Buckler]?", 200)
  const { game } = fakeGame([2104, 4058])
  const read = readLinks(sent, game.locale, labels)
  assert.equal(read?.text, "what about +7 Buckler?")
  assert.deepEqual(read?.parts[1], { itemId: 2104, name: "Buckler", text: "[+7 Buckler]", item: { refine: 7, cards: [4058] } })
  assert.equal(linksAsWords(sent, { item: id => names.item(id) }), "what about +7 Buckler?")
  assert.equal(linksAsWords(`a ${zweihander.replace("iQ", "zzz")}`, { item: () => undefined }), "a an item")
})

test("a line the game adds itself with a link in it, as a whisper the player sent, gets its links too", () => {
  const { game, lines } = fakeGame()
  const reader = createReader(() => game, labels)
  assert.equal(reader.watch(), true)
  game.state.addChat({ channel: "whisper", to: "Brynn", text: `is ${zweihander} good?` })
  assert.equal(lines[0].text, "is +10 Zweihander good?")
  assert.equal(lines[0].parts[1].text, "[+10 Zweihander]")
  game.state.addChat({ channel: "system", text: "plain" })
  assert.equal(lines[1].parts, undefined)
})

test("Shift and a click finds the item in the bag, storage, the cart or the equipment window, and nowhere else", () => {
  // A clicked element in a window: closest() answers for the selector of the window it sits in, as the page's does.
  const clicked = (/** @type {string} */ window, /** @type {Record<string, string>} */ dataset) => ({
    closest: (/** @type {string} */ selector) => (selector.startsWith(`.win-${window} `) ? { dataset } : null),
  })
  const knife = { id: 1201, equipped: 2 }
  const state = {
    items: new Map([[2, knife], [3, { id: 2301, equipped: 0 }]]),
    storage: { items: new Map([[3, { id: 2104, refine: 7 }]]) },
    cart: { items: new Map([[3, { id: 5019 }]]) },
  }
  const slots = { weapon: 2, armor: 16 }
  assert.equal(ownedAt(clicked("inventory", { index: "3" }), state, slots)?.id, 2301)
  assert.equal(ownedAt(clicked("storage", { index: "3" }), state, slots)?.id, 2104, "the same index means the storage's own item")
  assert.equal(ownedAt(clicked("cart", { index: "3" }), state, slots)?.id, 5019)
  assert.equal(ownedAt(clicked("equipment", { slot: "weapon" }), state, slots), knife)
  assert.equal(ownedAt(clicked("equipment", { slot: "armor" }), state, slots), undefined, "nothing worn there")
  // A trade or a shop window shares nothing, nor does a closed storage.
  assert.equal(ownedAt(clicked("trade", { index: "3" }), state, slots), undefined)
  assert.equal(ownedAt(clicked("storage", { index: "3" }), { ...state, storage: undefined }, slots), undefined)
  assert.equal(ownedAt(undefined, state, slots), undefined)
})

// The lead's review of the branch (2026-12-16), findings 1 to 3.

test("Shift and a double-click on an item neither uses it nor takes it off, and puts its label in once", () => {
  const { game } = fakeGame([1201, 2301])
  const state = { items: new Map([[2, { id: 1201, equipped: 2 }], [3, { id: 2301, equipped: 0 }]]) }
  const input = { value: "", maxLength: 150, selectionStart: 0, selectionEnd: 0, focus() {} }
  const sharing = createSharing()
  const clicks = createShareClicks({ game: () => ({ state, locale: game.locale }), chatBox: () => input, labels, equipSlots: { weapon: 2 }, sharing })
  /** A mouse event on an element of a window, as far as the handlers read it. */
  const on = (/** @type {string} */ window, /** @type {Record<string, string>} */ dataset, /** @type {Record<string, any>} */ more = {}) => {
    const event = { shiftKey: true, detail: 1, kept: false, ...more, target: { closest: (/** @type {string} */ selector) => (selector.startsWith(`.win-${window} `) ? { dataset } : null) } }
    return Object.assign(event, { preventDefault() {}, stopPropagation() { event.kept = true } })
  }
  // A double-click on the Cotton Shirt in the bag: two clicks, then the double-click itself.
  const first = on("inventory", { index: "3" })
  clicks.click(first)
  const second = on("inventory", { index: "3" }, { detail: 2 })
  clicks.click(second)
  const double = on("inventory", { index: "3" })
  clicks.doubleClick(double)
  assert.equal(input.value, "[Cotton Shirt] ", "one label")
  assert.ok(first.kept && second.kept && double.kept, "the game sees none of them, so the bag never uses the item")
  // The worn Knife in the equipment window is not taken off.
  const unequip = on("equipment", { slot: "weapon" })
  clicks.doubleClick(unequip)
  assert.ok(unequip.kept)
  // Without Shift, or away from an item, the game has its clicks as before.
  const plain = on("inventory", { index: "3" }, { shiftKey: false })
  clicks.doubleClick(plain)
  clicks.click(plain)
  assert.equal(plain.kept, false)
  const elsewhere = on("trade", { index: "3" })
  clicks.doubleClick(elsewhere)
  assert.equal(elsewhere.kept, false)
})

/** The game's handler for map events, as client/main.mjs runs it, with the reader in front. */
function playing(/** @type {ReturnType<typeof fakeGame>} */ fake, /** @type {ReturnType<typeof createReader>} */ reader) {
  /** @type {any[]} */
  const applied = []
  /** @param {any} event */
  const onEvent = event => {
    if (reader.hold(event, onEvent)) return
    fake.game.state.apply(event)
    applied.push(event)
    if (chatEvent.has(event.type)) fake.game.state.addChat({ channel: event.type === "chat" ? "public" : event.type, text: event.text })
  }
  return { applied, onEvent }
}
const chatEvent = new Set(["chat", "whisper", "partyChat", "guildChat"])
const buckler2104 = "<ITEML>0000w1xW&00'00)00)00)00)00</ITEML>"

test("one message that fails to be read while released goes through as it came, and the rest still come", async () => {
  const fake = fakeGame([])
  let loaded = false
  fake.game.locale.item = (/** @type {number} */ id) => ({ get name() { if (loaded && id === 2104) throw new Error("a broken name"); return loaded ? names.item(id) : `Unknown Item #${id}` } })
  fake.game.locale.prepareItems = async () => { loaded = true }
  Object.assign(fake.game.state, { apply() {}, reset() {} })
  const reader = createReader(() => fake.game, labels, { wait: () => new Promise(() => {}) })
  const { applied, onEvent } = playing(fake, reader)
  const warn = console.warn
  console.warn = () => {}
  try {
    onEvent({ type: "chat", id: 1, text: `Ana : a ${buckler2104}` })
    onEvent({ type: "chat", id: 2, text: "Bo : after" })
    await new Promise(done => setTimeout(done, 0))
  } finally {
    console.warn = warn
  }
  assert.deepEqual(applied.map(event => event.id), [1, 2])
  assert.equal(applied[0].text, `Ana : a ${buckler2104}`, "as it came")
})

test("held chat is let through as words before a map change, leaving a room or a sign-out, never after", async () => {
  for (const leave of [{ type: "changeMap", map: "geffen" }, { type: "chatRoomLeft" }, { type: "chatRoomGone" }, "reset", "apply"]) {
    const fake = fakeGame([])
    /** @type {string[]} */
    const order = []
    Object.assign(fake.game.state, { apply(/** @type {any} */ event) { order.push(event.type) }, reset() { order.push("reset") } })
    const reader = createReader(() => fake.game, labels, { wait: () => new Promise(() => {}) })
    const { onEvent } = playing(fake, reader)
    onEvent({ type: "chat", id: 1, text: `Ana : a ${buckler2104}` })
    onEvent({ type: "whisper", from: "Bo", text: "later" })
    assert.deepEqual(order, [], "waiting for the name")
    // A map change and a room's end come as events; a sign-out resets the game's state, and entering a map on
    // another server applies a map change straight to it (client/main.mjs).
    if (leave === "reset") fake.game.state.reset()
    else if (leave === "apply") fake.game.state.apply({ type: "changeMap", map: "geffen" })
    else onEvent(leave)
    const left = leave === "reset" ? "reset" : leave === "apply" ? "changeMap" : /** @type {{ type: string }} */ (leave).type
    assert.deepEqual(order, ["chat", "whisper", left], "the held chat first, where it was said")
    assert.equal(fake.lines[0].text, "Ana : a Unknown Item #2104", "words, not the code")
    assert.equal(fake.lines[0].parts, undefined, "and no link")
    // The wait that was cut short gives nothing back a second time.
    fake.load()
    await new Promise(done => setTimeout(done, 0))
    assert.equal(fake.lines.length, 2)
  }
})

test("a hidden server line doesn't wait behind held chat", () => {
  const fake = fakeGame([])
  Object.assign(fake.game.state, { apply() {}, reset() {} })
  const reader = createReader(() => fake.game, labels, { wait: () => new Promise(() => {}) })
  assert.equal(reader.hold({ type: "chat", text: `Ana : a ${buckler2104}` }, () => {}), true)
  assert.equal(reader.hold({ type: "message", text: "BIFROST_VITALS 1 2 3" }, () => {}), false, "applied at once")
  assert.equal(reader.hold({ type: "chat", text: "Bo : after" }, () => {}), true, "chat still keeps its order")
})

test("in guild chat a player's labels go as words; everywhere else as links", () => {
  // "$message" goes to the guild, and so does a plain line while the guild channel is chosen (client/ui/hud.mjs).
  assert.equal(guildBound("$ look at [Knife]", false), true)
  assert.equal(guildBound("look at [Knife]", true), true)
  assert.equal(guildBound("look at [Knife]", false), false)
  for (const line of ["/w Ana [Knife]", "%[Knife]", "#trade S> [Knife]", "/where"]) assert.equal(guildBound(line, true), false, line)
  const sharing = createSharing()
  sharing.add("[+7 Buckler]", buckler)
  assert.equal(sharing.send("$ my [+7 Buckler]", 200, { links: false }), "$ my [+7 Buckler]")
  assert.match(sharing.send("my [+7 Buckler]", 200), /<ITEML>/)
})
