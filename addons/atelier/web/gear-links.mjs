// Atelier (gear links): reads the original client's item links (item-link.mjs) in what arrives in the chat, so a
// bot's gear in its answer, and the items rAthena names in the answers of @iteminfo and its like, are links that open
// the item. Bifrost's own addition: before this nothing in the client read them, and the code showed as it is.
//
// The game's page loads this file with one script tag. One marked line in client/main.mjs hands each map event to
// `hold` before the game applies it: a chat message holding links has each code replaced by the item's words, so the
// words over a head, a chat room and the saved chat read as words, and its chat line gets the links as `parts`, the
// way the owner's card-drop announcement has them (client/ui/card-window.mjs). The names come from the install's item
// text, which loads in pieces: a message naming an item not loaded yet waits for it, a moment at most, and the chat
// that comes after it waits behind it so the order stays. Anything that goes wrong lets the event through as it came.
// The work is in chat-links.mjs; this file gives it the game and the owner's words.
import { ui } from "/strings.mjs"
import { createReader } from "./chat-links.mjs"

/** The owner's words for a line of links (client/ui/hud.mjs and card-window.mjs). */
const labels = {
  link: words => ui.chat.itemLink(words),
  prefix: channel => (channel === "party" ? `[${ui.chat.party}] ` : channel === "guild" ? `[${ui.chat.guild}] ` : channel === "broadcast" ? `${ui.chat.broadcast}: ` : ""),
}

// The page's reader, which client/main.mjs finds here. The game makes window.bifrost once it has read the install.
globalThis.atelierGearLinks = createReader(() => globalThis.bifrost, labels)
