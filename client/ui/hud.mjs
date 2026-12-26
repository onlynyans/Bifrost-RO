// The always-visible interface: the character card, the window buttons, the map and the chat.
import { preferences as localStorage } from "../preferences.mjs"
import { globalChannels, parseChannel, parseWhisper } from "../chat-commands.mjs"
import { formatCompact, formatDuration } from "../exp-tracker.mjs"
import { createLinkedItems, itemDisplayName, itemLinkParts, showItemLinks } from "../item-links.mjs"
import { restedShare } from "../leveling.mjs"
import { chatLength } from "../protocol.mjs"
import { ui } from "../strings.mjs"
import { lineParts } from "./card-window.mjs"
import { el } from "./dom.mjs"
import { menuIcon } from "./icons.mjs"
import { createMinimap } from "./minimap.mjs"
import { createStatuses } from "./statuses.mjs"
import { attachTooltip } from "./tooltip.mjs"

const percent = (value, max) => (max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0)

function bar(kind, { thin = false } = {}) {
  const fill = el("div", { class: "fill" })
  const value = thin ? null : el("div", { class: "value" })
  const root = el("div", { class: `bar ${kind}${thin ? " thin" : ""}`, role: "meter", "aria-valuemin": 0 }, fill, value)
  return {
    root,
    set(current, max, text) {
      const share = percent(current, max)
      fill.style.width = `${share}%`
      root.setAttribute("aria-valuenow", String(Math.round(share)))
      // Plain numbers, as the game writes them on its gauges ("92235 / 92235").
      if (value) value.textContent = text ?? `${current} / ${max}`
      root.classList.toggle("low", kind === "hp" && max > 0 && share < 25)
    },
  }
}

export { bar }

export function createHud(root, { state, locale, assets, windows, scene, questTracker, expTracker, onChat, onPartyChat, onGuildChat, onChannelChat, onWhisper, onWalk, onSlash, onProgressDone, onTargetClick, onCancelAim = () => {}, onTouchAction = {}, onItemLink }) {
  // ---- the character card ----
  const name = el("span", { class: "name" })
  const level = el("span", { class: "level" })
  // The job's name and its level apart, and each level again beside its experience: the original look
  // shows the levels there, as the game does, and the other looks show them by the name.
  const jobName = el("span", { class: "job-name" })
  const jobLevel = el("span", { class: "job-level" })
  const job = el("div", { class: "job" }, jobName, jobLevel)
  const baseLv = el("b", { class: "lv" })
  const jobLv = el("b", { class: "lv" })
  const hp = bar("hp")
  const sp = bar("sp")
  const baseExp = bar("exp", { thin: true })
  // Bifrost's Rested EXP: how far past the current EXP monsters give double, as a lighter stretch of the bar.
  const restedFill = el("div", { class: "rested", hidden: true })
  baseExp.root.append(restedFill)
  const jobExp = bar("job", { thin: true })
  const basePct = el("span", { class: "pct" })
  const jobPct = el("span", { class: "pct" })
  const weight = el("span")
  const zeny = el("span", { class: "zeny" })
  // Night and Original show percentages beside the gauges. Original also uses two lines for the purse.
  const hpShare = el("span", { class: "share" })
  const spShare = el("span", { class: "share" })
  const weightLine = el("span", { class: "line weight-line" })
  const zenyLine = el("span", { class: "line zeny-line-text" })
  const expRate = el("div", { class: "exp-rate", hidden: true })
  const expRows = el("div", { class: "exp-rows" },
    el("div", { class: "exp-row" }, el("span", {}, ui.hud.baseExp, baseLv), baseExp.root, basePct),
    el("div", { class: "exp-row" }, el("span", {}, ui.hud.jobExp, jobLv), jobExp.root, jobPct),
    expRate)
  if (expTracker) {
    attachTooltip(expRows, () => {
      const s = expTracker.stats()
      return el("div", {},
        el("h4", { textContent: "Session EXP" }),
        el("p", { textContent: `Base: +${Math.round(s.baseGained).toLocaleString("en-US")} (${formatCompact(s.basePerHour)}/hr)` }),
        el("p", { textContent: `Job: +${Math.round(s.jobGained).toLocaleString("en-US")} (${formatCompact(s.jobPerHour)}/hr)` }),
        Number.isFinite(s.etaMs) ? el("p", { textContent: `Next Base Lv in ~${formatDuration(s.etaMs)}` }) : null,
        el("p", { class: "muted", textContent: `Active ${formatDuration(s.elapsedMs)} · /exp reset to clear` }))
    })
  }
  const card = el("section", { class: "character-card-hud panel", "aria-label": ui.hud.card },
    el("span", { class: "card-dot", "aria-hidden": "true" }),
    el("div", { class: "who" }, name, level), job,
    el("div", { class: "meter-row" }, el("span", { textContent: ui.hud.hp }), hp.root, hpShare),
    el("div", { class: "meter-row" }, el("span", { textContent: ui.hud.sp }), sp.root, spShare),
    expRows,
    el("div", { class: "purse" }, weight, zeny, weightLine, zenyLine))

  // ---- the window buttons ----
  const dockButtons = {}
  const dockEntries = [
    ["status", ui.windows.status, "Stat"], ["equipment", ui.windows.equipment, "Equip"], ["inventory", ui.windows.inventory, "Items"],
    ["skills", ui.windows.skills, "Skills"], ["quests", ui.windows.quests, "Quest"], ["party", ui.windows.party, ""], ["guild", ui.windows.guild, "Guild"],
    ["battleground", ui.windows.battleground, "Battle"], ["leveling", ui.windows.leveling, "Guide"], ["options", ui.windows.options, ""], ["world", ui.world.title, "World"], ["worldmap", ui.windows.worldmap, "Map"],
    // The mailbox has its own button on the original client's menu (menu_icon/bt_mail.bmp); /mail opens it too.
    ["mail", ui.windows.mail, "Mail"],
  ]
  // Fallback glyphs if a game installation lacks the original party/option menu bitmaps.
  const glyphs = { party: String.fromCodePoint(0x25c6), options: String.fromCodePoint(0x2699) }
  // Night starts with the menu tucked away on phones where the grid would cover the player.
  // An explicit choice always wins, including one restored from the host.
  const compact = matchMedia("(max-width: 600px), (max-height: 500px)")
  const menuToggle = el("button", {
    class: "dock-toggle", type: "button", dataset: { label: ui.windows.menu },
    onClick: () => {
      const open = dock.dataset.open !== "true"
      setMenuOpen(open)
      localStorage.setItem("bifrost.menu", open ? "open" : "closed")
    },
  })
  function setMenuOpen(open) {
    dock.dataset.open = String(open)
    menuToggle.setAttribute("aria-expanded", String(open))
    menuToggle.setAttribute("aria-label", open ? ui.hud.menuClose : ui.hud.menuOpen)
    menuToggle.title = open ? ui.hud.menuClose : ui.hud.menuOpen
  }
  function restoreMenu() {
    const saved = localStorage.getItem("bifrost.menu")
    setMenuOpen(saved ? saved === "open" : document.documentElement.dataset.theme !== "night" || !compact.matches)
  }
  const dock = el("nav", { class: "dock panel", "aria-label": ui.windows.menu },
    menuToggle,
    el("div", { class: "dock-grid" }, ...dockEntries.map(([key, label, fallback]) => {
      const shortcut = ui.windows.shortcuts[key]
      const content = glyphs[key]
        ? menuIcon(assets, key, glyphs[key], `${key}-glyph`)
        : menuIcon(assets, key, fallback)
      const button = el("button", {
        type: "button", "aria-label": label, title: shortcut ? `${label} (${shortcut})` : label, "aria-pressed": "false",
        onClick: () => windows[key]?.toggle(),
      }, ...content.filter(Boolean))
      dockButtons[key] = button
      // The guide is Bifrost's own and the host turns it on; until the server says so its button stays away.
      if (key === "leveling") button.hidden = true
      return button
    })))
  restoreMenu()
  localStorage.onRestore(restoreMenu)
  compact.addEventListener("change", restoreMenu)
  // The key of each window, said when the pointer rests on its button.
  function setShortcuts(bindings) {
    for (const [key, label] of dockEntries) {
      dockButtons[key].title = bindings[key] ? `${label} (${bindings[key]})` : label
    }
  }
  // The buttons show which windows are open.
  setInterval(() => {
    for (const [key, button] of Object.entries(dockButtons)) button.setAttribute("aria-pressed", String(Boolean(windows[key]?.isOpen)))
  }, 300)

  // ---- the map ----
  const minimap = createMinimap({ state, locale, scene, onWalk })
  // Status effects sit right under the map, wherever its lower edge is.
  const statuses = createStatuses({ state, locale, assets })
  // Rested EXP sits with them as a buff would, a moon where a status has its picture.
  const restedBadge = el("div", { class: "status buff rested-badge", role: "listitem", "aria-label": ui.leveling.rested.name },
    el("span", { class: "st-art" }, el("span", { class: "letters moon", textContent: String.fromCodePoint(0x263e), "aria-hidden": "true" })),
    el("span", { class: "st-meta" }, el("span", { class: "st-name", textContent: ui.leveling.rested.name }), el("span", { class: "time" })))
  attachTooltip(restedBadge, () => el("div", {},
    el("h4", { textContent: ui.leveling.rested.name }),
    el("p", { textContent: ui.leveling.rested.now((state.leveling?.rested?.pool ?? 0).toLocaleString("en-US")) }),
    el("p", { class: "muted", textContent: ui.leveling.rested.how })))
  const placeStatuses = () => {
    const h = minimap.root.offsetHeight
    if (h >= 30) statuses.root.style.top = `${minimap.root.offsetTop + h + 8}px`
    else statuses.root.style.top = ""
  }
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(placeStatuses).observe(minimap.root)
  // The quests kept on screen sit under the status icons, wherever those end.
  const placeTracker = () => {
    if (!questTracker) return
    const below = statuses.root.offsetHeight > 0 ? statuses.root : minimap.root
    const bottom = below.offsetTop + below.offsetHeight
    questTracker.root.style.top = bottom >= 30 ? `${bottom + 8}px` : ""
  }
  if (questTracker && typeof ResizeObserver !== "undefined") {
    const watch = new ResizeObserver(placeTracker)
    watch.observe(minimap.root)
    watch.observe(statuses.root)
  }

  // ---- chat ----
  let channel = "say"
  let tab = "all"
  // Who whispers go to while the whisper channel is chosen.
  let whisperTo = ""
  const globalByKey = new Map(globalChannels.map(entry => [entry.key, entry]))
  const channelKeys = ["general", "trade", "lfg", "bg", "party", "guild", "whisper"]
  const visible = entry => {
    if (tab === "all") return true
    if (tab === "system") return entry.channel === "system" || entry.channel === "broadcast" || entry.channel === "drop"
    return entry.channel === tab
  }
  const log = el("div", { class: "chat-log", role: "log", "aria-live": "polite" })
  const tabs = el("div", { class: "tabs", role: "tablist" }, ...Object.entries(ui.hud.chatTabs).map(([key, label]) => el("button", {
    type: "button", role: "tab", textContent: label, "aria-selected": String(key === tab), dataset: { tab: key },
    onClick: () => {
      if (chatCollapsed) setChatCollapsed(false)
      tab = key
      for (const button of tabs.children) button.setAttribute("aria-selected", String(button.dataset.tab === tab))
      if (globalByKey.has(key)) setChannel(key)
      else if (key === "party" && state.party) setChannel("party")
      else if (key === "guild" && state.guild) setChannel("guild")
      else if (key === "whisper" && (whisperTo || state.whisperPartner)) setChannel("whisper")
      redraw()
    },
  })))
  const input = el("input", { type: "text", maxLength: 150, placeholder: ui.hud.chatPlaceholder, autocomplete: "off", "aria-label": ui.hud.chatPlaceholder })
  // Items added with Shift+click. Cleared when the message is sent or deleted.
  const linkedItems = createLinkedItems()
  input.addEventListener("input", () => { if (!input.value) linkedItems.clear() })
  function linkItem(item) {
    const label = ui.chat.itemLink(itemDisplayName(locale.item(item.id), item))
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const spaced = `${/\S$/.test(input.value.slice(0, start)) ? " " : ""}${label} `
    if (chatCollapsed) setChatCollapsed(false)
    if (input.value.length - (end - start) + spaced.length <= input.maxLength) {
      input.setRangeText(spaced, start, end, "end")
      linkedItems.add(label, item)
    }
    input.focus()
  }
  const channelButton = el("button", { type: "button", class: "channel", title: ui.hud.channelHint, onClick: () => nextChannel() })
  function setChannel(value) {
    if (value === "whisper") whisperTo ||= state.whisperPartner
    if (globalByKey.has(value)) channel = value
    else channel = value === "party" && state.party ? "party" : value === "guild" && state.guild ? "guild" : value === "whisper" && whisperTo ? "whisper" : "say"
    channelButton.textContent = ui.hud.channels[channel]
    for (const key of channelKeys) channelButton.classList.toggle(key, channel === key)
    input.placeholder = ui.hud.channelPlaceholders?.[channel]
      ?? (channel === "party" ? ui.hud.partyPlaceholder : channel === "whisper" ? ui.hud.whisperPlaceholder(whisperTo) : ui.hud.chatPlaceholder)
  }
  // Say, global channels, then party, guild and whisper partner if present.
  function nextChannel() {
    const order = ["say", "general", "trade", "lfg", "bg", state.party && "party", state.guild && "guild", (whisperTo || state.whisperPartner) && "whisper"].filter(Boolean)
    setChannel(order[(order.indexOf(channel) + 1) % order.length])
  }
  function whisperWith(name) {
    whisperTo = name
    setChannel("whisper")
  }
  setChannel("say")
  // A line from the chat box, or one sent for it (a chat shortcut): a whisper, a channel, a command or talk.
  function sendLine(text) {
    const typed = parseWhisper(text)
    const typedChannel = parseChannel(text)
    // "/w Name message" whispers, "#trade message" / "#g message" posts to a global channel,
    // "%message" goes to the party and "$message" to the guild (as in the original client), whatever the
    // active channel.
    if (typed) {
      whisperWith(typed.to)
      if (typed.text) onWhisper(typed.to, typed.text)
    } else if (/^[/]w(hisper)?\b/i.test(text)) {
      state.addChat({ channel: "system", text: ui.chat.whisperHelp })
    } else if (typedChannel) {
      setChannel(typedChannel.channel)
      if (typedChannel.text) onChannelChat?.(typedChannel.target, typedChannel.text)
    } else if (text.startsWith("/") && onSlash?.(text)) {
      // Handled as a local/protocol slash command (/sit, /stand, /memo, /where, /clear).
    } else if (text.startsWith("%") && state.party) onPartyChat(text.slice(1).trim())
    else if (text.startsWith("$") && state.guild) onGuildChat?.(text.slice(1).trim())
    else if (text && globalByKey.has(channel)) onChannelChat?.(globalByKey.get(channel).target, text)
    else if (text && channel === "whisper") onWhisper(whisperTo, text)
    else if (text && channel === "party") onPartyChat(text)
    else if (text && channel === "guild") onGuildChat?.(text)
    else if (text) onChat(text)
  }
  const readChatCollapsed = () => {
    try {
      const saved = localStorage.getItem("bifrost.chat")
      if (saved === "collapsed") return true
      if (saved === "open") return false
    } catch { /* private mode */ }
    // On small touchscreens, start with chat tucked into a single strip so the battlefield stays open.
    return matchMedia("(pointer: coarse)").matches && compact.matches
  }
  let chatCollapsed = readChatCollapsed()
  let unreadChat = 0
  const chatUnread = el("span", { class: "chat-unread", hidden: true })
  const chatToggle = el("button", {
    class: "icon-btn chat-toggle", type: "button",
    textContent: chatCollapsed ? "+" : "–",
    "aria-expanded": String(!chatCollapsed),
    "aria-label": chatCollapsed ? ui.hud.chatOpen : ui.hud.chatClose,
    title: chatCollapsed ? ui.hud.chatOpen : ui.hud.chatClose,
    onClick: () => setChatCollapsed(!chatCollapsed),
  })
  const chatBar = el("div", { class: "chat-bar" }, tabs, chatUnread, chatToggle)
  const chat = el("section", { class: `chat panel${chatCollapsed ? " collapsed" : ""}`, "aria-label": "Chat" }, chatBar, log,
    el("form", {
      class: "chat-form",
      onSubmit: event => {
        event.preventDefault()
        // The limit is 200 bytes, including "name : " (protocol.mjs chatMessage). Whispers and channel messages don't
        // send all of that, so the result is always within the limit.
        sendLine(linkedItems.send(input.value.trim(), 200 - chatLength(`${state.self.name} : `)))
        linkedItems.clear()
        input.value = ""
        input.blur()
      },
    }, channelButton, input, el("button", { class: "btn small", type: "submit", textContent: ui.hud.chatSend })))
  function setChatCollapsed(collapsed, { save = true } = {}) {
    chatCollapsed = Boolean(collapsed)
    chat.classList.toggle("collapsed", chatCollapsed)
    hud.dataset.chat = chatCollapsed ? "collapsed" : "open"
    chatToggle.textContent = chatCollapsed ? "+" : "–"
    chatToggle.setAttribute("aria-expanded", String(!chatCollapsed))
    chatToggle.setAttribute("aria-label", chatCollapsed ? ui.hud.chatOpen : ui.hud.chatClose)
    chatToggle.title = chatCollapsed ? ui.hud.chatOpen : ui.hud.chatClose
    if (!chatCollapsed) {
      unreadChat = 0
      chatUnread.hidden = true
      log.scrollTop = log.scrollHeight
    }
    if (save) {
      try { localStorage.setItem("bifrost.chat", chatCollapsed ? "collapsed" : "open") } catch { /* private mode */ }
    }
  }
  localStorage.onRestore(() => setChatCollapsed(readChatCollapsed(), { save: false }))
  compact.addEventListener("change", () => {
    if (document.activeElement !== input) setChatCollapsed(readChatCollapsed(), { save: false })
  })
  input.addEventListener("keydown", event => {
    event.stopPropagation()
    if (event.key === "Escape") input.blur()
    if (event.key === "Tab") {
      event.preventDefault()
      nextChannel()
    }
  })

  // The entry's text after what the channel puts in front of it, with the items it links to as links.
  function write(node, before, text) {
    showItemLinks(text, locale, () => node.replaceChildren(before, ...lineParts(itemLinkParts(text, locale), onItemLink)))
  }
  const line = entry => {
    const node = el("p", { class: entry.blue ? `${entry.channel} blue` : entry.channel })
    if (entry.channel === "whisper") {
      // Clicking a whisper answers it.
      const partner = entry.from ?? entry.to
      write(node, `${entry.from ? ui.chat.whisperFrom(entry.from) : ui.chat.whisperTo(entry.to)}: `, entry.text)
      node.addEventListener("click", () => {
        whisperWith(partner)
        input.focus()
      })
      return node
    }
    // Bifrost's card-drop announcement: the card's name is a link that opens its window (card-window.mjs).
    if (entry.parts) {
      node.append(...lineParts(entry.parts, onItemLink))
      return node
    }
    write(node, entry.channel === "broadcast" ? `${ui.chat.broadcast}: ` : entry.channel === "party" ? `[${ui.chat.party}] ` : entry.channel === "guild" ? `[${ui.chat.guild}] ` : "", entry.text)
    return node
  }
  function redraw() {
    log.replaceChildren(...state.chat.filter(visible).slice(-200).map(line))
    log.scrollTop = log.scrollHeight
  }
  function addLine(entry) {
    if (!visible(entry)) return
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 24
    log.append(line(entry))
    while (log.childElementCount > 200) log.firstElementChild.remove()
    if (stick) log.scrollTop = log.scrollHeight
    if (chatCollapsed && entry.channel !== "system") {
      unreadChat = Math.min(99, unreadChat + 1)
      chatUnread.textContent = String(unreadChat)
      chatUnread.hidden = false
    }
  }

  // ---- the target: the monster being fought, or else the one under the pointer ----
  const targetBadge = el("span", { class: "mvp-badge", textContent: "MVP", hidden: true })
  const targetName = el("span", { class: "name" })
  const targetLevel = el("span", { class: "level" })
  const targetHp = bar("hp")
  const targetDmg = el("div", { class: "target-dmg", hidden: true })
  let focusId
  const target = el("section", {
    class: "target-frame", hidden: true, "aria-label": ui.hud.target,
    onClick: () => { if (focusId !== undefined) onTargetClick?.(focusId) },
  },
    el("div", { class: "who" }, el("span", { class: "title-wrap" }, targetBadge, targetName), targetLevel), targetHp.root, targetDmg)
  function renderTarget() {
    const focus = scene.focus
    focusId = focus?.id
    target.hidden = !focus
    if (!focus) return
    targetBadge.hidden = !focus.mvp
    targetName.textContent = focus.name
    targetLevel.textContent = focus.level ? ui.hud.level(focus.level) : ""
    target.classList.toggle("fought", focus.fought)
    target.classList.toggle("mvp", Boolean(focus.mvp))
    target.title = focus.mvp ? "Click to target or cast aimed skill on this MVP" : ""
    targetHp.root.hidden = !(focus.maxHp > 0)
    if (focus.maxHp > 0) {
      const pct = percent(focus.hp, focus.maxHp)
      const label = focus.mvp
        ? `${focus.hp.toLocaleString("en-US")} / ${focus.maxHp.toLocaleString("en-US")} (${pct.toFixed(1)}%)`
        : undefined
      targetHp.set(focus.hp, focus.maxHp, label)
    }
    const dealt = state.dealtTo(focus.id)
    if (focus.mvp && dealt > 0) {
      const share = focus.maxHp > 0 ? ` (${Math.min(100, (dealt / focus.maxHp) * 100).toFixed(1)}% HP)` : ""
      targetDmg.textContent = `Your Damage: ${dealt.toLocaleString("en-US")}${share}`
      targetDmg.hidden = false
    } else {
      targetDmg.hidden = true
    }
  }

  // ---- Official kRO Quest Progress Bar (0x02f0 / 0x02f1 / 0x02f2) & Instance Timer Pill (0x02cb-0x02ce) ----
  const progFill = el("div", { class: "quest-progress-fill" })
  const progLabel = el("span", { class: "quest-progress-label" })
  const progBox = el("div", { class: "quest-progress panel", hidden: true },
    el("div", { class: "quest-progress-track" }, progFill), progLabel)
  let progTimer
  function renderProgress() {
    clearTimeout(progTimer)
    const prog = state.progress
    if (!prog) {
      progBox.hidden = true
      return
    }
    const elapsed = Date.now() - prog.start
    const left = Math.max(0, prog.duration - elapsed)
    if (left <= 0) {
      progBox.hidden = true
      return
    }
    progBox.hidden = false
    progFill.style.transition = "none"
    progFill.style.width = `${Math.min(100, (elapsed / prog.duration) * 100)}%`
    progFill.style.background = prog.color && prog.color !== "#000000" ? prog.color : ""
    void progFill.offsetWidth
    progFill.style.transition = `width ${left}ms linear`
    progFill.style.width = "100%"
    progLabel.textContent = `${(left / 1000).toFixed(1)}s`
    progTimer = setTimeout(() => {
      if (state.progress === prog) {
        state.progress = undefined
        progBox.hidden = true
        onProgressDone?.()
      }
    }, left)
  }

  const instPill = el("div", { class: "instance-pill panel", hidden: true })
  function renderInstance() {
    const inst = state.instance
    if (!inst) { instPill.hidden = true; return }
    if (inst.queue > 0) {
      instPill.hidden = false
      instPill.textContent = `${inst.name} · Queue #${inst.queue}`
      return
    }
    const remSec = Math.max(0, Math.floor(((inst.destroyAt || 0) - Date.now()) / 1000))
    if (remSec <= 0) { instPill.hidden = true; return }
    const h = Math.floor(remSec / 3600)
    const m = Math.floor((remSec % 3600) / 60)
    const s = remSec % 60
    const clock = h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(s).padStart(2, "0")}`
    instPill.hidden = false
    instPill.textContent = `${inst.name} · ${clock}`
  }

  // Touch quick-action buttons (shown only on coarse-pointer screens via CSS): one-tap target/attack,
  // nearest-item loot with live count badge, sit/stand toggle and camera angle reset.
  const lootBadge = el("span", { class: "touch-badge", hidden: true })
  const touchTarget = el("button", {
    type: "button", class: "touch-btn", "aria-label": "Cycle target", title: "Cycle target",
    onClick: () => onTouchAction.target?.(),
  }, el("span", { class: "touch-glyph", textContent: "\u2316", "aria-hidden": "true" }), el("span", { class: "touch-label", textContent: "Next" }))
  const touchAttack = el("button", {
    type: "button", class: "touch-btn primary", "aria-label": ui.hud.touch.attack, title: ui.hud.touch.attack,
    onClick: () => onTouchAction.attack?.(),
  }, el("span", { class: "touch-glyph", textContent: "\u2694", "aria-hidden": "true" }), el("span", { class: "touch-label", textContent: "Atk" }))
  const touchLoot = el("button", {
    type: "button", class: "touch-btn", "aria-label": ui.hud.touch.loot, title: ui.hud.touch.loot,
    onClick: () => onTouchAction.loot?.(),
  }, el("span", { class: "touch-glyph", textContent: "\u270b", "aria-hidden": "true" }), el("span", { class: "touch-label", textContent: "Loot" }), lootBadge)
  const touchSit = el("button", {
    type: "button", class: "touch-btn", "aria-label": ui.hud.touch.sit, title: ui.hud.touch.sit, "aria-pressed": "false",
    onClick: () => onTouchAction.sit?.(),
  }, el("span", { class: "touch-glyph", textContent: "\u25be", "aria-hidden": "true" }), el("span", { class: "touch-label", textContent: "Sit" }))
  const touchCam = el("button", {
    type: "button", class: "touch-btn", "aria-label": ui.hud.touch.camera, title: ui.hud.touch.camera,
    onClick: () => onTouchAction.camera?.(),
  }, el("span", { class: "touch-glyph", textContent: "\u21bb", "aria-hidden": "true" }), el("span", { class: "touch-label", textContent: "Cam" }))
  const touchFull = document.fullscreenEnabled ? el("button", {
    type: "button", class: "touch-btn touch-full", "aria-label": "Toggle fullscreen", title: "Toggle fullscreen",
    onClick: () => {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
      else document.documentElement.requestFullscreen?.().catch(() => {})
    },
  }, el("span", { class: "touch-glyph", textContent: "\u26f6", "aria-hidden": "true" }), el("span", { class: "touch-label", textContent: "Full" })) : null
  const touchPad = el("div", { class: "touch-pad", role: "toolbar", "aria-label": "Touch controls" }, touchTarget, touchAttack, touchLoot, touchSit, touchCam, touchFull)

  // While a skill is aimed: what to do with it. A tap on it drops the skill, as Esc does (a phone has no Esc).
  const hint = el("p", { class: "hint", role: "status", hidden: true, onClick: () => onCancelAim() })
  // The character's place on a PvP map, as the original client counts it at the top of the screen. A hidden
  // character's place comes as 0xffffffff and reads "--".
  const pvpRank = el("p", { class: "pvp-rank", role: "status", hidden: true })
  state.on("pvpRank", () => {
    const place = state.pvpRank
    // @pvpoff tells each player place 0 (atcommand_pvpoff_sub): the count goes away.
    pvpRank.hidden = !place?.rank
    if (!place?.rank) return
    // rAthena's users_pvp counts only players who entered the map while PvP was on, so after @pvpon the total
    // can be 0 or below the place itself (pc_calc_pvprank).
    const hidden = place.rank === 0xffffffff
    const total = hidden ? Math.max(1, place.total) : Math.max(place.rank, place.total)
    pvpRank.textContent = hidden ? ui.notices.pvpHidden(total) : ui.notices.pvpRank(place.rank, total)
  })
  const hud = el("div", { id: "hud", hidden: true, dataset: { chat: chatCollapsed ? "collapsed" : "open" } }, card, dock, minimap.root, statuses.root, questTracker?.root, target, instPill, progBox, hint, pvpRank, chat, touchPad)
  root.append(hud)
  setInterval(() => {
    if (!hud.hidden) {
      renderTarget()
      renderInstance()
      const drops = scene.groundItems?.size ?? 0
      lootBadge.hidden = drops === 0
      if (drops > 0) lootBadge.textContent = String(Math.min(99, drops))
      touchLoot.classList.toggle("has-loot", drops > 0)
      const sitting = Boolean(state.self.sitting)
      touchSit.setAttribute("aria-pressed", String(sitting))
      touchSit.querySelector(".touch-label").textContent = sitting ? "Stand" : "Sit"
      touchAttack.classList.toggle("aiming", Boolean(document.documentElement.dataset.aiming))
      if (touchFull) touchFull.setAttribute("aria-pressed", String(Boolean(document.fullscreenElement)))
      if (expTracker) {
        const s = expTracker.stats()
        const show = s.baseGained > 0 || s.jobGained > 0
        expRate.hidden = !show
        if (show) {
          const eta = Number.isFinite(s.etaMs) ? ` · ${formatDuration(s.etaMs)}` : ""
          expRate.textContent = `${formatCompact(s.basePerHour)}/hr${eta}`
        }
      }
      if (state.progress && !progBox.hidden) {
        const left = Math.max(0, state.progress.duration - (Date.now() - state.progress.start))
        progLabel.textContent = `${(left / 1000).toFixed(1)}s`
      }
    }
  }, 120)

  function renderSelf() {
    const { self } = state
    name.textContent = self.name
    level.textContent = ui.hud.level(self.level)
    jobName.textContent = locale.jobName(self.job)
    jobLevel.textContent = ` · ${ui.hud.jobLevel(self.jobLevel)}`
    baseLv.textContent = ` ${ui.hud.level(self.level)}`
    jobLv.textContent = ` ${ui.hud.level(self.jobLevel)}`
    hp.set(self.hp, self.maxHp)
    sp.set(self.sp, self.maxSp)
    baseExp.set(self.baseExp, self.nextBaseExp)
    renderLeveling()
    jobExp.set(self.jobExp, self.nextJobExp)
    basePct.textContent = self.nextBaseExp ? `${percent(self.baseExp, self.nextBaseExp).toFixed(1)}%` : ""
    jobPct.textContent = self.nextJobExp ? `${percent(self.jobExp, self.nextJobExp).toFixed(1)}%` : ""
    const carried = Math.floor(self.weight / 10)
    const limit = Math.floor(self.maxWeight / 10)
    weight.textContent = `${ui.hud.weight} ${carried} / ${limit}`
    weight.classList.toggle("heavy", limit > 0 && carried >= limit / 2)
    weight.title = limit > 0 && carried >= limit / 2 ? ui.hud.overweight : ""
    zeny.textContent = ui.inventory.zeny(self.zeny.toLocaleString("en-US"))
    weightLine.textContent = ui.hud.weightLine(carried, limit)
    weightLine.classList.toggle("heavy", limit > 0 && carried >= limit / 2)
    zenyLine.textContent = ui.hud.zenyLine(self.zeny.toLocaleString("en-US"))
    hpShare.textContent = self.maxHp > 0 ? `${Math.floor(percent(self.hp, self.maxHp))}%` : ""
    spShare.textContent = self.maxSp > 0 ? `${Math.floor(percent(self.sp, self.maxSp))}%` : ""
  }

  // The guide's button, and Rested EXP on the bar and with the statuses, as Bifrost's leveling script last said.
  function renderLeveling() {
    const { self } = state
    const pool = state.leveling?.rested?.pool ?? 0
    const share = restedShare(self.baseExp, self.nextBaseExp, pool)
    restedFill.hidden = !(share > 0)
    restedFill.style.left = `${percent(self.baseExp, self.nextBaseExp)}%`
    restedFill.style.width = `${share * 100}%`
    statuses.setExtra("rested", pool > 0 ? restedBadge : undefined)
    dockButtons.leveling.hidden = !state.leveling?.guide
  }

  state.on("self", renderSelf)
  state.on("leveling", renderLeveling)
  state.on("chat", entry => entry && addLine(entry))
  state.on("party", () => { if (!state.party && channel === "party") setChannel("say") })
  state.on("guild", () => { if (!state.guild && channel === "guild") setChannel("say") })
  state.on("progress", renderProgress)
  state.on("instance", renderInstance)

  return {
    root: hud,
    focusChat: () => { if (chatCollapsed) setChatCollapsed(false); input.focus() },
    linkItem,
    // Sends a line as if it had been typed in the chat box (Alt+1 to Alt+0, client/emotions.mjs).
    send: text => { if (text?.trim()) sendLine(text.trim()) },
    // Chooses the whisper channel for one player and puts the cursor in the chat box.
    whisperTo(name) {
      if (chatCollapsed) setChatCollapsed(false)
      whisperWith(name)
      input.focus()
    },
    show() {
      hud.hidden = false
      redraw()
      renderSelf()
      minimap.render()
      placeStatuses()
      placeTracker()
    },
    hide() { hud.hidden = true },
    renderLocation: () => minimap.render(),
    renderSelf,
    clearChat() {
      state.chat.length = 0
      log.replaceChildren()
    },
    setShortcuts,
    setHint(text) {
      hint.textContent = text
      hint.hidden = !text
    },
    get chatFocused() { return document.activeElement === input },
  }
}
