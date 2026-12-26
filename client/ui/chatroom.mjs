// The Chat Room window (Alt+C, /chat), as the original client's: without a room it opens one (a title, how many
// may come in, public or with a password); in a room it shows who is there, with the owner first, what they say,
// and a line to talk in. The owner changes the room's settings, hands it over and kicks members out from the
// member list. Closing the window leaves the room, as it does in the original client. Rooms are rAthena's
// (chat.cpp): a character in one stands still and talks only to its members.
import { itemLinkParts, showItemLinks } from "../item-links.mjs"
import { ui } from "../strings.mjs"
import { lineParts } from "./card-window.mjs"
import { el } from "./dom.mjs"
import { openMenu } from "./menu.mjs"
import { createWindow } from "./window.mjs"

const maxMembers = 20

export function createChatRoom({ state, session, locale, onItemLink }) {
  const words = ui.chatRoom
  // Settings being edited by the owner: the form stays while the room changes underneath it.
  let editing = false
  const content = el("div", { class: "chatroom-window" })
  const win = createWindow({
    name: "chatroom", title: words.title, hint: ui.windows.shortcuts.chatroom, x: Math.max(20, Math.round(innerWidth / 2 - 190)), y: 140, width: 380, content,
    onOpen: () => render(),
    onClose: () => {
      editing = false
      if (state.chatRoom) session.chatRoomLeave()
    },
  })

  function settingsForm(room) {
    const title = el("input", { class: "input", maxLength: 36, value: room?.title ?? "", placeholder: words.roomTitle, "aria-label": words.roomTitle, autocomplete: "off", spellcheck: false, required: true })
    const limit = el("input", { class: "input num", type: "number", min: 2, max: maxMembers, value: room?.limit ?? maxMembers, "aria-label": words.limit })
    const pub = el("input", { type: "checkbox", checked: room ? room.kind !== 0 : true })
    const password = el("input", { class: "input", maxLength: 8, placeholder: words.password, "aria-label": words.password, autocomplete: "off", spellcheck: false, disabled: room ? room.kind !== 0 : true })
    pub.addEventListener("change", () => { password.disabled = pub.checked })
    for (const input of [title, limit, password]) input.addEventListener("keydown", event => event.stopPropagation())
    const cancel = room ? el("button", { class: "btn", type: "button", textContent: ui.dialog.cancel, onClick: () => { editing = false; render() } }) : null
    return el("form", {
      class: "chatroom-form",
      onSubmit: event => {
        event.preventDefault()
        const settings = {
          title: title.value.trim(), limit: Math.max(2, Math.min(maxMembers, Math.floor(Number(limit.value)) || maxMembers)),
          pub: pub.checked, password: pub.checked ? "" : password.value,
        }
        if (!settings.title) return title.focus()
        if (room) {
          session.chatRoomChange(settings)
          editing = false
          render()
        } else {
          state.requestChatRoom(settings)
          session.chatRoomCreate(settings)
        }
      },
    },
    room ? null : el("p", { class: "muted small", textContent: words.createHint }),
    el("label", { class: "field" }, el("span", { textContent: words.roomTitle }), title),
    el("div", { class: "chatroom-options" },
      el("label", { class: "field" }, el("span", { textContent: words.limit }), limit),
      el("label", { class: "check" }, pub, el("span", { textContent: words.pub })),
      el("label", { class: "field" }, el("span", { textContent: words.password }), password)),
    el("div", { class: "actions" }, cancel, el("button", { class: "btn primary", type: "submit", textContent: room ? words.save : words.open })))
  }

  const log = el("div", { class: "chatroom-log", role: "log", "aria-live": "polite" })
  const say = el("input", { class: "input", maxLength: 180, placeholder: words.say, "aria-label": words.say, autocomplete: "off", spellcheck: false })
  say.addEventListener("keydown", event => event.stopPropagation())
  const talk = el("form", {
    class: "row-form",
    onSubmit: event => {
      event.preventDefault()
      const text = say.value.trim()
      if (!text) return
      session.say(state.self.name, text)
      say.value = ""
    },
  }, say, el("button", { class: "btn primary small", type: "submit", textContent: words.send }))

  function line(entry) {
    if (entry.note) return el("p", { class: "note", textContent: words.notes[entry.note.type]?.(entry.note.name) ?? "" })
    const node = el("p", { class: entry.self ? "self" : "" })
    showItemLinks(entry.text, locale, () => node.replaceChildren(...lineParts(itemLinkParts(entry.text, locale), onItemLink)))
    return node
  }

  function render() {
    const room = state.chatRoom
    win.setTitle(room ? `${words.title} · ${room.title}` : words.title)
    if (!room) {
      content.replaceChildren(settingsForm(undefined))
      return
    }
    if (editing) {
      content.replaceChildren(settingsForm(room))
      return
    }
    const owner = state.ownsChatRoom
    const members = room.members.map(member => {
      const row = el("li", { class: member.owner ? "owner" : "" },
        member.owner ? el("span", { class: "crown", title: words.owner, textContent: String.fromCodePoint(0x265b) }) : null,
        el("span", { textContent: member.name }))
      if (owner && member.name !== state.self.name) {
        row.addEventListener("contextmenu", event => {
          event.preventDefault()
          openMenu(event.clientX, event.clientY, [
            { label: words.makeOwner, action: () => session.chatRoomOwner(member.name) },
            { label: words.kick, danger: true, action: () => session.chatRoomKick(member.name) },
          ], member.name)
        })
      }
      return row
    })
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 24
    log.replaceChildren(...room.lines.map(line))
    if (stick || !log.childElementCount) log.scrollTop = log.scrollHeight
    content.replaceChildren(
      el("div", { class: "chatroom-head" },
        el("span", { class: "kind", textContent: room.kind === 0 ? words.private : words.public }),
        el("span", { class: "count", textContent: words.count(room.members.length, room.limit) })),
      el("div", { class: "chatroom-body" }, el("ul", { class: "chatroom-members", "aria-label": words.members }, ...members), log),
      talk,
      el("div", { class: "actions" },
        owner ? el("button", { class: "btn small", type: "button", textContent: words.change, onClick: () => { editing = true; render() } }) : null,
        owner ? el("span", { class: "faint small", textContent: words.ownerHint }) : null,
        el("button", { class: "btn danger small", type: "button", textContent: words.leave, onClick: () => session.chatRoomLeave() })))
  }

  state.on("chatRoom", detail => {
    if (detail?.type === "opened" || detail?.type === "joined") {
      editing = false
      win.open()
    }
    if (!state.chatRoom) editing = false
    if (detail?.type === "left" || detail?.type === "kicked") win.close()
    else if (win.isOpen) render()
  })
  return win
}
