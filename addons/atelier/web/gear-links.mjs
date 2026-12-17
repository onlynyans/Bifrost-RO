// Atelier (gear links): the page's script for item links in the chat.
//
// SHARING YOUR OWN ITEMS NEEDS NO HOOKS. No line of the owner's was added or changed for it. Shift and a click on an
// item in the bag, the equipment window, storage or the cart, and the sending of the chat box, are caught by the
// listeners at the end of this file, on the page itself, before the game's own handlers see them. All it uses is the
// script tag in client/index.html that loads this file, which was there already for reading links. Reading the links
// that arrive is the part that does use marked lines in the owner's files; release-gear-links.md lists them.
//
// Reading: the original client's item links (item-link.mjs) in what arrives in the chat, so a bot's gear in its answer,
// a player's shared item, and the items rAthena names in the answers of @iteminfo and its like, are links that open the
// item. Bifrost's own addition: before this nothing in the client read them, and the code showed as it is. One marked
// line in client/main.mjs hands each map event to `hold` before the game applies it: a chat message holding links has
// each code replaced by the item's words, so the words over a head, a chat room and the saved chat read as words, and
// its chat line gets the links as `parts`, the way the owner's card-drop announcement has them
// (client/ui/card-window.mjs). The names come from the install's item text, which loads in pieces: a message naming an
// item not loaded yet waits for it, a moment at most, and the chat that comes after it waits behind it so the order
// stays. Anything that goes wrong lets the event through as it came.
//
// Sharing: a player shares an item of their own as the original client does. Shift and a click on it in the bag, the
// equipment window, storage or the cart puts its label in the chat box, and sending turns the label into its link
// (share-links.mjs).
//
// The work is in chat-links.mjs and share-links.mjs; this file gives them the game and the owner's words.
import { equipSlots } from "/state.mjs"
import { ui } from "/strings.mjs"
import { createReader } from "./chat-links.mjs"
import { createShareClicks, createSharing, guildBound, roomFor } from "./share-links.mjs"

/** The owner's words for a line of links (client/ui/hud.mjs and card-window.mjs). */
const labels = {
  link: words => ui.chat.itemLink(words),
  prefix: channel => (channel === "party" ? `[${ui.chat.party}] ` : channel === "guild" ? `[${ui.chat.guild}] ` : channel === "broadcast" ? `${ui.chat.broadcast}: ` : ""),
}

// The page's reader, which client/main.mjs finds here. The game makes window.bifrost once it has read the install.
const reader = createReader(() => globalThis.bifrost, labels)
globalThis.atelierGearLinks = reader
const watching = setInterval(() => reader.watch() && clearInterval(watching), 500)

const sharing = createSharing()
const chatBox = () => document.querySelector(".chat-form input")

// HOOK-LIMITED: these listeners sit on the page before the game's own, because no hook in the owner's windows or chat
// box offers Shift and a click, or the line about to be sent. With hooks: his windows would hand Atelier the item on
// Shift and a click, his chat box would hand it the line in sendLine, and these listeners go.
// Shift and a click on an item: its label goes into the chat box, and nothing else happens to the click, or to a
// Shift and a double-click (share-links.mjs createShareClicks). Listened to before the game's own handlers, so only
// clicks on an item while Shift is held are kept from them.
const clicks = createShareClicks({ game: () => globalThis.bifrost, chatBox, labels, equipSlots, sharing })
for (const [type, handle] of [["click", clicks.click], ["dblclick", clicks.doubleClick]]) {
  addEventListener(type, event => {
    try {
      handle(event)
    } catch (error) {
      console.warn(error)
    }
  }, true)
}

// Sending: the labels become links before the game reads the chat box (client/ui/hud.mjs sends on the form's submit).
addEventListener("submit", event => {
  try {
    const input = event.target?.matches?.(".chat-form") ? chatBox() : undefined
    if (!input || !sharing.count) return
    // HOOK-LIMITED: in guild chat the labels go as words (share-links.mjs guildBound says why). The channel is read
    // from the owner's channel button, whose class names it.
    const guild = guildBound(input.value, Boolean(event.target.querySelector(".channel")?.classList.contains("guild")))
    input.value = sharing.send(input.value, roomFor(globalThis.bifrost?.state?.self?.name ?? ""), { links: !guild })
    sharing.clear()
  } catch (error) {
    console.warn(error)
  }
}, true)
addEventListener("input", event => {
  if (event.target === chatBox() && !event.target.value) sharing.clear()
}, true)
