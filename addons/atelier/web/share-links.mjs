// @ts-check
// Atelier (gear links): a player's own item in the chat, as the original client does it with Shift and a click on
// an item. The item's name goes into the chat box as the label a link shows ("[+7 Buckler]"); when the message is
// sent, each label put there this way becomes the item's link (item-link.mjs), one after another, while the message
// stays within what the chat takes. A label with no room, or one the player has changed, is sent as the words it
// shows. Typing a label by hand links nothing. It needs no hooks in the owner's files: gear-links.mjs listens on the
// page itself. Pure: gear-links.mjs gives it the page.
import { itemLink } from "./item-link.mjs"

/** The game's limit for one message's bytes, the speaker's "name : " counted (client/protocol.mjs `chatMessage`). */
export const chatBytes = 200

/**
 * A bag or worn item as the game's state holds it (client/map-events.mjs).
 * @typedef {{ id: number, refine?: number, cards?: readonly number[], location?: number, identified?: boolean }} Owned
 */

// HOOK-LIMITED: sharing finds the item under a click by the owner's markup (a window's "win-<name>" class, a slot's
// data-index, an equipment row's data-slot), because no hook in his windows hands it over. With a hook: his itemSlot
// and equipment row would call Atelier with the item itself on Shift and a click, and ownedAt and shareFrom go.
/**
 * Where an item can be shared from, by its window's name (client/ui/window.mjs gives a window the class "win-<name>"):
 * each slot there holds its index in this list of the game's state (client/ui/inventory.mjs `itemSlot`).
 */
export const shareFrom = Object.freeze({
  inventory: (/** @type {any} */ state) => state.items,
  storage: (/** @type {any} */ state) => state.storage?.items,
  cart: (/** @type {any} */ state) => state.cart?.items,
})

/**
 * The item under a click: a slot in the bag, storage or the cart, or a row of the equipment window, which names the
 * place an item is worn (client/ui/inventory.mjs `createEquipment`). Undefined anywhere else.
 * @param {any} target  the clicked element
 * @param {any} state  the game's state
 * @param {Record<string, number>} equipSlots  the places items are worn, as client/state.mjs names them
 * @returns {Owned | undefined}
 */
export function ownedAt(target, state, equipSlots) {
  for (const [name, list] of Object.entries(shareFrom)) {
    const slot = target?.closest?.(`.win-${name} .slot[data-index]`)
    if (slot) return list(state)?.get(Number(slot.dataset.index))
  }
  const row = target?.closest?.(".win-equipment .equip-slot[data-slot]")
  const mask = row ? equipSlots[row.dataset.slot] ?? 0 : 0
  return mask ? [...state.items.values()].find(item => item.equipped & mask) : undefined
}

// HOOK-LIMITED: a player's links are sent as words in guild chat, because the owner's guild handler (#onGuildChat in
// server/bots.mjs) hands a message straight to his AI and no hook of Atelier's runs before it, so his AI would read the
// code. With a hook: one marked line there would hand the message to Atelier's reader (observe.mjs understandFor reads
// links as words for public, party and whisper chat), and guildBound goes.
/**
 * Whether a line from the chat box goes to the guild, as client/ui/hud.mjs sendLine decides it: "$message" does, and
 * so does a line with no prefix of its own while the guild channel is chosen (his channel button then has the class
 * "guild"). A whisper, a global channel, a party line or a command doesn't.
 * @param {string} text  the chat box's line
 * @param {boolean} guildChannel  whether the guild channel is chosen
 */
export function guildBound(text, guildChannel) {
  const line = text.trim()
  if (line.startsWith("$")) return true
  if (/^[/#%]/.test(line)) return false
  return guildChannel
}

/**
 * The label for an item in the chat box, the same words its link shows when read: "[+7 Buckler]". Undefined for an
 * item not identified, whose name the player doesn't know, or one the install doesn't name.
 * @param {Owned} item
 * @param {{ item(id: number): { name: string } }} locale
 * @param {{ link(words: string): string }} labels
 */
export function shareLabel(item, locale, labels) {
  if (item.identified === false) return undefined
  const name = locale.item(item.id).name
  if (!name || /^Unknown Item #/.test(name)) return undefined
  const refine = item.refine ?? 0
  return labels.link(`${refine > 0 ? `+${refine} ` : ""}${name.replace(/^Costume\s+/i, "")}`)
}

/**
 * How much of a typed message the chat takes. The whole line counts, a "/w Name" or "%" in front of it too, so it is
 * never too little: rAthena counts "name : message" in public, party and guild chat, and a whisper's message alone.
 * @param {string} name  the player's character name
 */
export const roomFor = name => chatBytes - name.length - " : ".length

/**
 * The items shared into one message, until it is sent.
 */
export function createSharing() {
  /** @type {{ label: string, item: Owned }[]} */
  let shared = []
  return {
    /** Remembers the item behind a label put in the chat box. @param {string} label @param {Owned} item */
    add(label, item) {
      shared.push({ label, item })
    },
    /** Forgets them: the message was sent or emptied. */
    clear() {
      shared = []
    },
    get count() {
      return shared.length
    },
    /**
     * The message as it is sent: each shared label, where it still stands, as its item's link while there is room.
     * @param {string} text
     * @param {number} room
     * @param {{ links?: boolean }} [options]  `links: false` sends every label as the words it shows (guild chat)
     */
    send(text, room, { links = true } = {}) {
      if (!links) return text
      /** @type {{ at: number, end: number, code: string }[]} */
      const found = []
      for (const { label, item } of shared) {
        let at = text.indexOf(label)
        while (at >= 0 && found.some(other => at < other.end && at + label.length > other.at)) at = text.indexOf(label, at + 1)
        if (at < 0) continue
        found.push({ at, end: at + label.length, code: itemLink({ id: item.id, refine: item.refine ?? 0, cards: (item.cards ?? []).slice(0, 4), location: item.location ?? 0, gear: (item.location ?? 0) > 0 }) })
      }
      found.sort((a, b) => a.at - b.at)
      let length = text.length
      let out = ""
      let from = 0
      for (const { at, end, code } of found) {
        const grown = length - (end - at) + code.length
        if (grown > room) continue
        length = grown
        out += text.slice(from, at) + code
        from = end
      }
      return out + text.slice(from)
    },
  }
}

/**
 * Puts a label into a text box at its cursor, if it fits the box's limit; false when it doesn't.
 * @param {{ value: string, maxLength: number, selectionStart: number | null, selectionEnd: number | null, setRangeText?: (text: string, start: number, end: number, mode: string) => void }} input
 * @param {string} label
 */
export function insertLabel(input, label) {
  const start = input.selectionStart ?? input.value.length
  const end = input.selectionEnd ?? start
  const before = input.value.slice(0, start)
  const after = input.value.slice(end)
  const spaced = `${before && !/\s$/.test(before) ? " " : ""}${label}${/^\s/.test(after) ? "" : " "}`
  if (input.maxLength > 0 && input.value.length - (end - start) + spaced.length > input.maxLength) return false
  if (input.setRangeText) input.setRangeText(spaced, start, end, "end")
  else {
    input.value = before + spaced + after
    input.selectionStart = input.selectionEnd = start + spaced.length
  }
  return true
}

/**
 * The page's handlers for Shift and a click on an item, listened to before the game's own. While Shift is held over
 * an item, the click and the double-click are the player's to share it, and the game never sees them: a Shift and a
 * double-click on a potion must not drink it, nor one on worn gear take it off (client/ui/inventory.mjs uses an item
 * on a double-click in the bag, storage and the cart, and takes worn gear off on one in the equipment window). A
 * double-click's second click puts no second label in.
 * @param {object} page
 * @param {() => { state: any, locale: any } | undefined} page.game
 * @param {() => any} page.chatBox  the chat box's input
 * @param {{ link(words: string): string }} page.labels
 * @param {Record<string, number>} page.equipSlots
 * @param {ReturnType<typeof createSharing>} page.sharing
 */
export function createShareClicks({ game, chatBox, labels, equipSlots, sharing }) {
  /** @param {any} event */
  const owned = event => {
    const found = game()
    return found?.state ? ownedAt(event.target, found.state, equipSlots) : undefined
  }
  /** @param {any} event */
  const keep = event => {
    event.preventDefault()
    event.stopPropagation()
  }
  return {
    /** @param {any} event */
    click(event) {
      if (!event.shiftKey) return
      const item = owned(event)
      if (!item) return
      keep(event)
      if ((event.detail ?? 1) > 1) return
      const input = chatBox()
      const label = input && shareLabel(item, /** @type {any} */ (game()).locale, labels)
      if (!label || !insertLabel(input, label)) return
      sharing.add(label, item)
      input.focus()
    },
    /** @param {any} event */
    doubleClick(event) {
      if (event.shiftKey && owned(event)) keep(event)
    },
  }
}
