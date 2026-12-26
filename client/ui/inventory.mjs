// Inventory and Equipment windows. What happens when an item is used, offered or dropped is decided by
// main.mjs (it depends on whether a trade or a shop is open); these windows show and pass on.
import { createGearSets, planGearSwap, setCount } from "../gear-sets.mjs"
import { itemDisplayName } from "../item-links.mjs"
import { equipSlots } from "../state.mjs"
import { ui } from "../strings.mjs"
import { el } from "./dom.mjs"
import { readDrag, startDrag } from "./drag.mjs"
import { bar } from "./hud.mjs"
import { gameIcon, icon, itemPicture } from "./icons.mjs"
import { attachTooltip, hideTooltip } from "./tooltip.mjs"
import { createWindow } from "./window.mjs"

export { itemDisplayName }

// rAthena item types as sent in the inventory list.
export const usable = new Set([0, 2, 11, 18])
export const gear = new Set([4, 5, 7, 8, 10, 12])
export const cardKind = 6
const tabOf = kind => (usable.has(kind) ? "items" : gear.has(kind) ? "equipment" : "other")

export const cardIdsOf = item => (item?.cards ?? []).filter(id => id > 0 && id !== 254 && id !== 255)

// Pre-Renewal rAthena refine table (db/pre-re/refine.yml):
// Weapons gain fixed ATK per refine by Weapon Level, plus a random over-upgrade bonus past the safe limit.
// Armors gain +0.7 DEF (70 hundredths) per refine.
const weaponRefineTable = {
  1: { perLevel: 2, safe: 7, overPerLevel: 3 },
  2: { perLevel: 3, safe: 6, overPerLevel: 5 },
  3: { perLevel: 5, safe: 5, overPerLevel: 8 },
  4: { perLevel: 7, safe: 4, overPerLevel: 13 },
}

export function refineBonus(info, item) {
  const refine = item?.refine ?? 0
  if (refine <= 0 || !info) return null
  const isWeapon = info.category === "weapon" || info.weaponLevel > 0 || item?.kind === 5 || /^weapon$/i.test(info.type ?? "")
  if (isWeapon) {
    let weaponLevel = info.weaponLevel
    if (!(weaponLevel >= 1 && weaponLevel <= 4)) {
      const match = (info.description ?? []).map(line => /^Weapon Level\s*:\s*([1-4])\b/i.exec(line.trim())).find(Boolean)
      weaponLevel = match ? Number(match[1]) : 1
    }
    const row = weaponRefineTable[weaponLevel] ?? weaponRefineTable[1]
    const atk = refine * row.perLevel
    const overMax = refine > row.safe ? (refine - row.safe) * row.overPerLevel : 0
    return { kind: "weapon", refine, weaponLevel, atk, overMax }
  }
  const isArmor = info.category === "armor" || info.armorLevel > 0 || item?.kind === 4 || /^armor$/i.test(info.type ?? "")
  if (isArmor) {
    const def100 = refine * 70
    return { kind: "armor", refine, def: Number((def100 / 100).toFixed(1)), def100 }
  }
  return null
}

export function formatRefineBonus(bonus) {
  if (!bonus) return ""
  if (bonus.kind === "weapon") {
    return bonus.overMax > 0 ? `+${bonus.atk} ATK (+0~${bonus.overMax} over)` : `+${bonus.atk} ATK`
  }
  return `+${bonus.def} DEF`
}

export function equippedRefineTotals(worn, locale) {
  let atk = 0
  let overMax = 0
  let def100 = 0
  const weapons = []
  const armors = []
  for (const item of worn) {
    if (!item?.refine) continue
    const info = locale?.item(item.id)
    const bonus = refineBonus(info, item)
    if (!bonus) continue
    const label = itemDisplayName(info, item)
    if (bonus.kind === "weapon") {
      atk += bonus.atk
      overMax += bonus.overMax
      weapons.push({ label, bonus })
    } else if (bonus.kind === "armor") {
      def100 += bonus.def100
      armors.push({ label, bonus })
    }
  }
  return { atk, overMax, def: Number((def100 / 100).toFixed(1)), weapons, armors }
}

const metaKeyPattern = /^(Type|Class|Defense|Attack|Magic Attack|MATK|Position|Location|Compound on|Equips on|Weight|Weapon Level|Armor Level|Slots|Required Level|Gender|Jobs|Applicable Job|Range|Element|Property)\s*:\s*(.+)$/i
const sectionHeadPattern = /^(Requirement|Requirements|Set Bonus|Class Bonus|Combo|When equipped|Refine Bonus|Effect|\[.+\])\s*:?$/i
const reqLinePattern = /^(Base Level|Job Level|All Jobs|Every Job|Transcendent|Novice|Swordman|Swordsman|Mage|Magician|Archer|Acolyte|Merchant|Thief|Knight|Priest|Wizard|Blacksmith|Hunter|Assassin|Crusader|Monk|Sage|Rogue|Alchemist|Bard|Dancer|Taekwon|Star Gladiator|Soul Linker|Ninja|Gunslinger|Super Novice|High |Lord |Paladin|Champion|Professor|Stalker|Creator|Clown|Gypsy|Sniper|Whitesmith)/i
const penaltyPattern = /(\b(STR|AGI|VIT|INT|DEX|LUK|ATK|MATK|DEF|MDEF|HIT|FLEE|CRIT|ASPD|Max ?HP|Max ?SP)\s*-\s*\d|^(Decreases|Reduces your|Drains|Cannot be|Unable to|Lose |Takes \d+% more))/i
const bonusPattern = /(\+\s*\d|%|\b(STR|AGI|VIT|INT|DEX|LUK|ATK|MATK|DEF|MDEF|HIT|FLEE|CRIT|ASPD|Max ?HP|Max ?SP|All Stats|Perfect Dodge|Critical Damage|Cast Time|Variable Cast|After Cast|Skill Delay|HP Recovery|SP Recovery)\b|^(Increases|Restores|Recovers|Adds|Enables|Grants|Reduces|Random chance|Chance to|Ignores|Pierces|Indestructible|Unbreakable|Allows|Gives|Cures|Removes|Prevents|Immunity|Immune))/i

function formatDescriptionLine(line) {
  const trimmed = line.trim()
  if (!trimmed) return el("p", { class: "tip-gap" })
  const meta = metaKeyPattern.exec(trimmed)
  if (meta) {
    const colonAt = trimmed.indexOf(":")
    return el("p", { class: "tip-meta" },
      el("span", { class: "tip-k", textContent: trimmed.slice(0, colonAt + 1) }),
      el("span", { class: "tip-v", textContent: trimmed.slice(colonAt + 1) }))
  }
  if (sectionHeadPattern.test(trimmed)) return el("p", { class: "tip-head", textContent: line })
  if (penaltyPattern.test(trimmed)) return el("p", { class: "tip-penalty", textContent: line })
  if (bonusPattern.test(trimmed)) return el("p", { class: "tip-bonus", textContent: line })
  if (reqLinePattern.test(trimmed)) return el("p", { class: "tip-req", textContent: line })
  return el("p", { class: "tip-lore", textContent: line })
}

function slotPips(info, item, locale) {
  const total = info?.slots ?? 0
  if (total <= 0) return null
  const cards = cardIdsOf(item)
  const chips = []
  for (let i = 0; i < total; i++) {
    const id = cards[i]
    if (id) {
      const name = locale?.item(id)?.name ?? `Card #${id}`
      chips.push(el("span", { class: "slot-pip filled", title: name }, el("i", { textContent: "◆" }), el("span", { textContent: name })))
    } else {
      chips.push(el("span", { class: "slot-pip empty", title: ui.inventory.emptySlot }, el("i", { textContent: "◇" }), el("span", { textContent: ui.inventory.emptySlot })))
    }
  }
  return el("div", { class: "tip-slot-row" }, ...chips)
}

export function itemTooltip(info, item, locale, assets) {
  if (item?.identified === false) {
    const basic = []
    if (info.type) basic.push(el("div", { class: "kv" }, el("span", { textContent: ui.tooltip.type }), el("span", { textContent: String(info.type) })))
    if (info.weight !== undefined) basic.push(el("div", { class: "kv" }, el("span", { textContent: ui.tooltip.weight }), el("span", { textContent: String(info.weight) })))
    return el("div", {}, el("h4", { class: "tip-title tip-unid", textContent: ui.tooltip.unidentified }), ...basic)
  }
  const rows = []
  // The English item text from the game usually spells out Type, Weight, Attack and so on itself; each fact
  // is shown once, from the text when it has it and from the item's data otherwise.
  const stated = label => (info.description ?? []).some(line => new RegExp(`^${label} ?:`, "i").test(line.trim()))
  const add = (label, value, cls = "") => value !== undefined && value !== null && value !== "" && !stated(label) && rows.push(el("div", { class: cls ? `kv ${cls}` : "kv" }, el("span", { textContent: label }), el("span", { textContent: String(value) })))
  add(ui.tooltip.type, info.type)
  add(ui.tooltip.weight, info.weight !== undefined ? info.weight : undefined)
  add(ui.tooltip.attack, info.atk || undefined, "tip-atk")
  add(ui.tooltip.defense, info.def || undefined, "tip-def")
  const rBonus = refineBonus(info, item)
  if (rBonus) {
    rows.push(el("div", { class: "kv tip-refine-bonus" },
      el("span", { textContent: ui.tooltip.refineBonus }),
      el("span", { textContent: formatRefineBonus(rBonus) })))
  }
  add(ui.tooltip.slots, info.slots || undefined, "tip-slots")
  add(ui.tooltip.requiredLevel, info.requiredLevel || undefined, "tip-req-kv")
  const cards = cardIdsOf(item)
  if (cards.length) {
    const names = cards.map(id => locale?.item(id)?.name ?? `Card #${id}`).join(", ")
    rows.push(el("div", { class: "kv tip-cards" }, el("span", { textContent: ui.inventory.cards }), el("span", { textContent: names })))
  }
  if (item?.damaged) {
    rows.push(el("p", { class: "tip-penalty tip-broken", textContent: ui.inventory.broken }))
  }
  const description = (info.description ?? []).map(formatDescriptionLine)
  const cat = info.category ? ` cat-${info.category}` : ""
  const titleParts = []
  if (item?.refine) titleParts.push(el("span", { class: "tip-refine", textContent: `+${item.refine}` }))
  titleParts.push(el("span", { textContent: info.name }))
  if (info.slots > 0) titleParts.push(el("span", { class: "tip-slot-tag", textContent: `[${info.slots}]` }))
  const heading = titleParts.length > 1
    ? el("h4", { class: `tip-title${cat}` }, ...titleParts)
    : el("h4", { class: `tip-title${cat}`, textContent: info.name })

  if (!assets) return el("div", {}, heading, ...rows, ...description)

  const pips = slotPips(info, item, locale)
  if (info.illustration) {
    const art = itemPicture(assets, info.illustration, { className: "tip-card-art", width: 180, height: 240 })
    return el("div", { class: "tip-card-wrap" }, art, el("div", { class: "tip-body" }, heading, ...rows, ...description))
  }
  if (info.collection) {
    const art = itemPicture(assets, info.collection, { className: "tip-item-art", width: 64, height: 85 })
    return el("div", { class: "tip-item-wrap" },
      el("div", { class: "tip-art-head" }, art, el("div", { class: "tip-head-meta" }, heading, ...rows)),
      pips,
      ...description)
  }
  return el("div", {}, heading, ...rows, pips, ...description)
}

// The slot bitmask a gear item requests: sending the full mask lets rAthena fill the free right
// accessory or Assassin offhand slot automatically.
// A pet's accessory (rAthena IT_PETARMOR). It has no place on the character: rAthena's equip request hands it
// to the pet out of its egg (clif_parse_EquipItem calls pet_equipitem before the place is read).
export const petArmorKind = 8

const locationBitByLabel = {
  "lower headgear": equipSlots.headBottom,
  "right hand": equipSlots.weapon,
  "garment": equipSlots.garment,
  "left accessory": equipSlots.accessoryLeft,
  "accessory": equipSlots.accessoryLeft | equipSlots.accessoryRight,
  "armor": equipSlots.armor,
  "left hand": equipSlots.shield,
  "shoes": equipSlots.shoes,
  "right accessory": equipSlots.accessoryRight,
  "upper headgear": equipSlots.headTop,
  "middle headgear": equipSlots.headMid,
  "costume upper headgear": equipSlots.costumeTop,
  "costume middle headgear": equipSlots.costumeMid,
  "costume lower headgear": equipSlots.costumeLow,
  "costume garment": equipSlots.costumeGarment,
  "ammunition": equipSlots.ammo,
}

export function wearLocation(item, info) {
  if (item?.location) return item.location
  if (item?.equipped) return item.equipped
  if (item?.kind === 10) return equipSlots.ammo
  let mask = 0
  for (const label of info?.locations ?? []) {
    mask |= locationBitByLabel[String(label).toLowerCase()] ?? 0
  }
  return mask
}

// One square slot with the item's icon and count, draggable onto the skill bar, the trade or the ground.
// `drag` names where the item is ("item" in the bag, "stored" in the storage), for whatever it is dropped on.
function slotGearMarks(item) {
  const ref = item?.refine > 0 ? el("span", { class: "slot-ref", textContent: `+${item.refine}`, "aria-hidden": "true" }) : null
  const cardCount = cardIdsOf(item).length
  const cards = cardCount > 0
    ? el("span", { class: "slot-cards", "aria-hidden": "true" }, ...Array.from({ length: Math.min(4, cardCount) }, () => el("i")))
    : null
  return [ref, cards]
}

/** Shift+click adds the item's link to the chat box. A double-click adds it once. */
function shareOnShift(node, item, onShare) {
  node.addEventListener("click", event => {
    if (event.shiftKey && !(event.detail > 1) && item.identified !== false) onShare?.(item)
  })
}

export function itemSlot({ item, info, assets, locale, onActivate, onMenu, onInspect, onCompoundDrop, onShare, offered = false, drag = "item" }) {
  const labelName = itemDisplayName(info, item)
  const [refMark, cardMark] = slotGearMarks(item)
  const node = el("div", {
    class: `slot${item.equipped ? " equipped" : ""}${offered ? " offered" : ""}`, role: "listitem", tabIndex: 0, draggable: !offered,
    dataset: { index: item.index, itemId: item.id }, "aria-label": `${labelName}${item.count > 1 ? ` ×${item.count}` : ""}`,
  }, icon(assets, info.icon), refMark, cardMark, item.count > 1 ? el("span", { class: "count", textContent: String(item.count) }) : null)
  attachTooltip(node, () => itemTooltip(info, item, locale, assets))
  let touchTap = false
  node.addEventListener("pointerdown", event => { touchTap = event.pointerType === "touch" })
  shareOnShift(node, item, onShare)
  node.addEventListener("click", event => {
    // On touchscreens (no mouse hover, no HTML5 drag-and-drop, flaky double-tap on small slots),
    // a single tap opens the item action menu (Inspect, Use/Equip, To skill bar, Store/Trade/Drop).
    if (!touchTap) return
    touchTap = false
    const box = node.getBoundingClientRect()
    const x = event.clientX || (box.left + box.width / 2)
    const y = event.clientY || (box.top + box.height / 2)
    if (onMenu) onMenu(item, x, y)
    else onInspect?.(info, item)
  })
  node.addEventListener("dblclick", event => { if (!(event.shiftKey && onShare)) onActivate?.(item) })
  node.addEventListener("keydown", event => {
    if (event.key !== "Enter") return
    event.preventDefault()
    event.stopPropagation()
    onActivate?.(item)
  })
  node.addEventListener("contextmenu", event => {
    event.preventDefault()
    if (onMenu) onMenu(item, event.clientX, event.clientY)
    else onInspect?.(info, item)
  })
  node.addEventListener("dragstart", event => startDrag(event, { kind: drag, index: item.index, id: item.id, isCard: item.kind === cardKind }))
  if (onCompoundDrop && gear.has(item.kind) && !item.equipped && info.slots > cardIdsOf(item).length) {
    node.addEventListener("dragover", event => {
      const payload = readDrag(event)
      if (payload?.kind === "item" && payload.isCard) {
        event.preventDefault()
        node.classList.add("drop-target")
      }
    })
    node.addEventListener("dragleave", () => node.classList.remove("drop-target"))
    node.addEventListener("drop", event => {
      node.classList.remove("drop-target")
      const payload = readDrag(event)
      if (payload?.kind !== "item" || !payload.isCard) return
      event.preventDefault()
      onCompoundDrop(payload.index, item.index)
    })
  }
  return node
}

export function createInventory({ state, locale, assets, onActivate, onMenu, onInspect, onCompoundDrop, onShare }) {
  let tab = "items"
  let query = ""
  let renderSeq = 0
  const grid = el("div", { class: "item-grid", role: "list" })
  const weight = bar("exp", { thin: true })
  const weightText = el("span")
  const zeny = el("span", { class: "zeny" })
  const search = el("input", {
    class: "inv-search", type: "search", placeholder: "Search name or ID (all tabs)…",
    "aria-label": "Search inventory by item name or ID", autocomplete: "off",
  })
  search.addEventListener("input", () => {
    query = search.value.trim().toLowerCase()
    render()
  })
  search.addEventListener("keydown", event => event.stopPropagation())
  const tabButtons = Object.entries(ui.inventory.tabs).map(([key, label]) => el("button", {
    type: "button", role: "tab", textContent: label, dataset: { tab: key },
    onClick: () => { tab = key; render() },
  }))
  const footer = el("div", { class: "inventory-foot", style: { display: "flex", width: "100%", gap: "14px", alignItems: "center" } },
    el("div", { class: "weight" }, weightText, weight.root), zeny)
  const win = createWindow({
    name: "inventory", title: ui.windows.inventory, hint: ui.windows.shortcuts.inventory, x: 280, y: 120, width: 362,
    content: el("div", {}, el("div", { class: "tabs", role: "tablist" }, ...tabButtons), search, grid, el("p", { class: "faint", style: { margin: "10px 0 0", fontSize: "11.5px" }, textContent: ui.inventory.hint })),
    footer, onOpen: () => render(),
  })

  function renderFooter() {
    if (!win.isOpen) return
    const { weight: carried, maxWeight, zeny: money } = state.self
    weight.set(carried, maxWeight)
    weightText.textContent = ui.inventory.weight(Math.floor(carried / 10), Math.floor(maxWeight / 10))
    zeny.textContent = ui.inventory.zeny(money.toLocaleString("en-US"))
  }

  async function render() {
    if (!win.isOpen) return
    const seq = ++renderSeq
    for (const button of tabButtons) button.setAttribute("aria-selected", String(!query && button.dataset.tab === tab))
    // When searching by name or ID, scan across every tab without needing to pick a category first.
    // A favorite sits in the Favorites tab only, as in the original client.
    const pool = [...state.items.values()].filter(item => !item.equipped && (query || (item.favorite ? "favorite" : tabOf(item.kind)) === tab)).sort((a, b) => a.index - b.index)
    const ids = pool.flatMap(item => [item.id, ...cardIdsOf(item)])
    await locale.prepareItems(ids)
    if (seq !== renderSeq || !win.isOpen) return
    const items = query
      ? pool.filter(item => String(item.id).includes(query) || locale.item(item.id).name.toLowerCase().includes(query))
      : pool
    const offered = new Set(state.trade?.mine.items.map(item => item.index) ?? [])
    hideTooltip()
    grid.replaceChildren(...(items.length
      ? items.map(item => itemSlot({ item, info: locale.item(item.id), assets, locale, onActivate, onMenu, onInspect, onCompoundDrop, onShare, offered: offered.has(item.index) }))
      : [el("p", { class: "empty-note", style: { gridColumn: "1 / -1" }, textContent: query ? ui.storage.noMatch : ui.inventory.empty })]))
    renderFooter()
  }

  state.on("inventory", () => render())
  state.on("self", () => renderFooter())
  state.on("trade", () => render())
  return win
}

// Original Ragnarok Online equipment paper-doll layout (matching equipwin_bg.bmp):
//   Row 1: Upper head    | Middle head
//   Row 2: Lower head    | Armor
//   Row 3: Right hand    | Left hand
//   Row 4: Garment       | Shoes
//   Row 5: Accessory (L) | Accessory (R)
//   Ammo sits centered in its own slot (above the portrait in Original skin, below the figure otherwise).
const leftSlots = ["headTop", "headBottom", "weapon", "garment", "accessoryLeft"]
const rightSlots = ["headMid", "armor", "shield", "shoes", "accessoryRight"]
const costumeLeftSlots = ["costumeTop", "costumeLow"]
const costumeRightSlots = ["costumeMid", "costumeGarment"]
const costumeMask = equipSlots.costumeTop | equipSlots.costumeMid | equipSlots.costumeLow | equipSlots.costumeGarment

// `drawSelf(canvas)` draws the character as they look now.
export function createEquipment({ state, locale, assets, session, onInspect, onShare, onNotice, drawSelf = () => {} }) {
  let equipTab = "gear"
  const left = el("div", { class: "column" })
  const right = el("div", { class: "column" })
  const ammoHost = el("div", { class: "column ammo-host" })
  const figure = el("div", { class: "figure" })
  const picture = el("canvas", { class: "portrait", width: 200, height: 240, "aria-hidden": "true" })
  const gearSets = createGearSets()
  const setsBar = el("div", { class: "gear-sets", role: "group", "aria-label": "Equipment swap sets" })
  const hintSpan = el("span", { textContent: ui.equipment.hint })
  const costumeCountBadge = el("span", { class: "equip-tab-badge", hidden: true })
  const tabGearBtn = el("button", {
    type: "button", role: "tab", class: "equip-tab", "aria-selected": "true",
    onClick: () => { equipTab = "gear"; render() },
  }, gameIcon(assets, locale, "shield", "equip-tab-ico"), el("span", { textContent: ui.equipment.tabs.gear }))
  const tabCostumeBtn = el("button", {
    type: "button", role: "tab", class: "equip-tab", "aria-selected": "false",
    onClick: () => { equipTab = "costume"; render() },
  }, gameIcon(assets, locale, "crown", "equip-tab-ico"), el("span", { textContent: ui.equipment.tabs.costume }), costumeCountBadge)
  const tabBar = el("div", { class: "tabs equip-tabs", role: "tablist" }, tabGearBtn, tabCostumeBtn)
  const paperDoll = el("div", { class: "paper-doll", dataset: { tab: "gear" } }, left, figure, right, ammoHost)
  let renderSeq = 0
  let drawnSelf = ""
  const win = createWindow({
    name: "equipment", title: ui.windows.equipment, hint: ui.windows.shortcuts.equipment, x: 660, y: 120, width: 496,
    content: el("div", { class: "equip-wrap" }, tabBar, paperDoll),
    footer: el("div", { class: "equip-foot" }, setsBar, hintSpan), onOpen: () => render(),
  })

  function equipSet(slot) {
    const sets = gearSets.list(state.characterId)
    const preset = sets[slot]
    if (!preset?.length) {
      const saved = gearSets.save(state.characterId, slot, state.items.values())
      onNotice?.(`Saved ${saved?.length ?? 0} equipped items to Set ${slot + 1}.`)
      renderSets()
      return
    }
    const { equip, missing } = planGearSwap(preset, state.items.values())
    equip.forEach((step, idx) => {
      setTimeout(() => session.equip(step.index, step.location), idx * 75)
    })
    if (!equip.length && !missing) onNotice?.(`Already wearing Set ${slot + 1}.`)
    else onNotice?.(`Swapping to Set ${slot + 1}${missing ? ` (${missing} item${missing === 1 ? "" : "s"} not in bag)` : ""}.`)
  }

  function renderSets() {
    const sets = gearSets.list(state.characterId)
    const nodes = [el("span", { class: "gear-sets-label", textContent: "Sets:" })]
    for (let i = 0; i < setCount; i++) {
      const saved = sets[i]
      const count = saved?.length ?? 0
      const applyBtn = el("button", {
        type: "button", class: `btn small${count ? "" : " muted"}`,
        textContent: count ? `Set ${i + 1} (${count})` : `Set ${i + 1}`,
        title: count ? `Equip Set ${i + 1} (right-click to clear)` : `Click to save current gear to Set ${i + 1}`,
        onClick: () => equipSet(i),
      })
      applyBtn.addEventListener("contextmenu", event => {
        event.preventDefault()
        if (!count) return
        gearSets.clear(state.characterId, i)
        onNotice?.(`Cleared Set ${i + 1}.`)
        renderSets()
      })
      const saveBtn = el("button", {
        type: "button", class: "btn small gear-save", textContent: "Save",
        title: `Overwrite Set ${i + 1} with currently worn gear`,
        onClick: () => {
          const captured = gearSets.save(state.characterId, i, state.items.values())
          onNotice?.(`Saved ${captured?.length ?? 0} equipped items to Set ${i + 1}.`)
          renderSets()
        },
      })
      nodes.push(el("span", { class: "gear-set-pill" }, applyBtn, saveBtn))
    }
    setsBar.replaceChildren(...nodes)
  }

  function slotRow(slot, side, worn) {
    const item = worn.find(entry => entry.equipped & equipSlots[slot])
    const info = item && locale.item(item.id)
    const [refMark, cardMark] = item ? slotGearMarks(item) : [null, null]
    const square = el("div", { class: `slot${item ? " filled" : ""}` }, info ? icon(assets, info.icon) : null, refMark, cardMark,
      item && item.count > 1 ? el("span", { class: "count", textContent: String(item.count) }) : null)
    const label = el("div", { class: "label" }, ui.equipment.slots[slot],
      el("strong", { class: info ? "" : "none", textContent: info ? itemDisplayName(info, item) : ui.equipment.empty }))
    const row = el("div", { class: `equip-slot ${side}`, dataset: { slot } }, square, label)
    if (item) {
      attachTooltip(row, () => itemTooltip(info, item, locale, assets))
      shareOnShift(row, item, onShare)
      row.addEventListener("dblclick", event => { if (!(event.shiftKey && onShare)) session.unequip(item.index) })
      row.addEventListener("contextmenu", event => {
        if (!onInspect) return
        event.preventDefault()
        onInspect(info, item)
      })
    }
    return row
  }

  function selfKey() {
    const { self } = state
    const d = self.derived
    return [
      self.name, self.level, self.job, self.hair, self.hairColor, self.clothesColor, self.headTop, self.headMid, self.headBottom, self.robe,
      d.atk, d.atk2, d.atkBonus, d.matk, d.matk2, d.matkBonus, d.def, d.def2, d.defBonus, d.mdef, d.mdef2, d.mdefBonus,
    ].join(":")
  }

  async function render() {
    if (!win.isOpen) return
    const seq = ++renderSeq
    const worn = state.equipment
    await locale.prepareItems(worn.flatMap(item => [item.id, ...cardIdsOf(item)]))
    if (seq !== renderSeq || !win.isOpen) return
    hideTooltip()
    const isCostume = equipTab === "costume"
    const wornCostumes = worn.filter(entry => entry.equipped & costumeMask).length
    costumeCountBadge.hidden = wornCostumes === 0
    if (wornCostumes > 0) costumeCountBadge.textContent = String(wornCostumes)
    tabGearBtn.setAttribute("aria-selected", String(!isCostume))
    tabCostumeBtn.setAttribute("aria-selected", String(isCostume))
    paperDoll.dataset.tab = equipTab
    left.replaceChildren(...(isCostume ? costumeLeftSlots : leftSlots).map(slot => slotRow(slot, "left", worn)))
    right.replaceChildren(...(isCostume ? costumeRightSlots : rightSlots).map(slot => slotRow(slot, "right", worn)))
    ammoHost.hidden = isCostume
    if (!isCostume) ammoHost.replaceChildren(slotRow("ammo", "ammo", worn))
    hintSpan.textContent = isCostume ? ui.equipment.costumeHint : ui.equipment.hint
    const { self } = state
    const d = self.derived
    const atk2 = d.atk2 ?? d.atkBonus ?? 0
    const matk2 = d.matk2 ?? d.matkBonus ?? 0
    const def2 = d.def2 ?? d.defBonus ?? 0
    const mdef2 = d.mdef2 ?? d.mdefBonus ?? 0
    const refineTotals = equippedRefineTotals(worn, locale)
    const stats = [
      ["ATK", atk2 ? `${d.atk ?? 0} + ${atk2}` : String(d.atk ?? 0)],
      ...(refineTotals.atk ? [[ui.equipment.refineAtk, refineTotals.overMax ? `+${refineTotals.atk} (+0~${refineTotals.overMax})` : `+${refineTotals.atk}`]] : []),
      ["MATK", `${d.matk ?? 0} ~ ${matk2}`],
      ["DEF", def2 ? `${d.def ?? 0} + ${def2}` : String(d.def ?? 0)],
      ...(refineTotals.def ? [[ui.equipment.refineDef, `+${refineTotals.def}`]] : []),
      ["MDEF", mdef2 ? `${d.mdef ?? 0} + ${mdef2}` : String(d.mdef ?? 0)],
    ]
    drawSelf(picture)
    figure.replaceChildren(
      picture,
      el("strong", { textContent: self.name }),
      el("span", { textContent: `${ui.hud.level(self.level)} ${locale.jobName(self.job)}` }),
      el("dl", {}, ...stats.flatMap(([label, text]) => [el("dt", { textContent: label }), el("dd", { textContent: text })])))
    renderSets()
    drawnSelf = selfKey()
  }

  state.on("inventory", () => render())
  state.on("self", () => { if (win.isOpen && selfKey() !== drawnSelf) render() })
  return win
}

// Authentic RO Item & Card Inspection Window: displays full card illustrations (`cardbmp/*.bmp`) and
// 75x100 collection portraits (`collection/*.bmp`), colored stats, clickable compounded card slots, and
// direct card compounding controls.
export function createInspectWindow({ state, locale, assets, onCompoundCard, onCompoundDirect }) {
  const body = el("div", { class: "inspect-body" })
  const footer = el("div", { class: "inspect-foot" })
  const win = createWindow({
    name: "inspect", title: ui.windows.inspect, x: Math.max(24, Math.round(innerWidth / 2 - 230)), y: 120, width: 460,
    content: body, footer,
  })
  let current = null
  const history = []
  let pickCardsOpen = false
  let renderSeq = 0

  async function render() {
    if (!current || !win.isOpen) return
    const seq = ++renderSeq
    // Refresh live inventory item if inspecting an owned item index.
    const live = current.item?.index !== undefined ? state.items.get(current.item.index) : undefined
    const item = live && live.id === current.info.id ? live : current.item
    const info = locale.item(current.info.id)
    const cards = cardIdsOf(item)
    const bagCards = [...state.items.values()].filter(entry => entry.kind === cardKind)
    await locale.prepareItems([info.id, ...cards, ...bagCards.map(entry => entry.id)])
    if (seq !== renderSeq || !win.isOpen) return
    const freshInfo = locale.item(info.id)
    win.setTitle(itemDisplayName(freshInfo, item))

    const rows = []
    const stated = label => (freshInfo.description ?? []).some(line => new RegExp(`^${label} ?:`, "i").test(line.trim()))
    const add = (label, value, cls = "") => value !== undefined && value !== null && value !== "" && !stated(label) && rows.push(el("div", { class: cls ? `kv ${cls}` : "kv" }, el("span", { textContent: label }), el("span", { textContent: String(value) })))
    if (item?.identified === false) {
      add(ui.tooltip.type, freshInfo.type)
      add(ui.tooltip.weight, freshInfo.weight)
      body.replaceChildren(el("div", { class: "inspect-text" }, el("h4", { class: "tip-title tip-unid", textContent: ui.tooltip.unidentified }), ...rows))
      footer.replaceChildren()
      return
    }
    add(ui.tooltip.type, freshInfo.type)
    add(ui.tooltip.weight, freshInfo.weight)
    add(ui.tooltip.attack, freshInfo.atk || undefined, "tip-atk")
    add(ui.tooltip.defense, freshInfo.def || undefined, "tip-def")
    const rBonus = refineBonus(freshInfo, item)
    if (rBonus) {
      rows.push(el("div", { class: "kv tip-refine-bonus" },
        el("span", { textContent: ui.tooltip.refineBonus }),
        el("span", { textContent: formatRefineBonus(rBonus) })))
    }
    add(ui.tooltip.slots, freshInfo.slots || undefined, "tip-slots")
    add(ui.tooltip.requiredLevel, freshInfo.requiredLevel || undefined, "tip-req-kv")

    const cat = freshInfo.category ? ` cat-${freshInfo.category}` : ""
    const titleParts = []
    if (item?.refine) titleParts.push(el("span", { class: "tip-refine", textContent: `+${item.refine}` }))
    titleParts.push(el("span", { textContent: freshInfo.name }))
    if (freshInfo.slots > 0) titleParts.push(el("span", { class: "tip-slot-tag", textContent: `[${freshInfo.slots}]` }))
    const heading = el("h4", { class: `tip-title${cat}` }, ...titleParts)
    const description = (freshInfo.description ?? []).map(formatDescriptionLine)
    const textCol = el("div", { class: "inspect-text" }, heading, ...rows, ...description)

    let artCol = null
    const isCard = Boolean(freshInfo.illustration) || freshInfo.category === "card"
    if (isCard && freshInfo.illustration) {
      const canvas = itemPicture(assets, freshInfo.illustration, { className: "inspect-card-art", width: 225, height: 300 })
      artCol = el("div", { class: "inspect-art-box card-box" }, canvas)
      win.root.style.width = "520px"
    } else if (freshInfo.collection) {
      const canvas = itemPicture(assets, freshInfo.collection, { className: "inspect-item-art", width: 75, height: 100 })
      artCol = el("div", { class: "inspect-art-box item-box" }, canvas)
      win.root.style.width = "430px"
    } else {
      win.root.style.width = "380px"
    }

    // Interactive Card Slots section for any slotted equipment.
    let slotsSection = null
    const totalSlots = freshInfo.slots ?? 0
    if (totalSlots > 0) {
      const hasFree = cards.length < totalSlots
      const canInsert = Boolean(live && !live.equipped && hasFree && onCompoundDirect)
      const list = el("div", { class: "inspect-slots-list" })
      for (let i = 0; i < totalSlots; i++) {
        const cardId = cards[i]
        if (cardId) {
          const cardInfo = locale.item(cardId)
          const btn = el("button", {
            type: "button", class: "inspect-slot filled",
            onClick: () => {
              history.push(current)
              pickCardsOpen = false
              current = { info: cardInfo, item: undefined }
              render()
            },
          }, icon(assets, cardInfo.icon), el("span", { textContent: cardInfo.name }))
          attachTooltip(btn, () => itemTooltip(cardInfo, undefined, locale, assets))
          list.append(btn)
        } else {
          const emptyBtn = el("button", {
            type: "button", class: "inspect-slot empty", disabled: !canInsert,
            onClick: () => { pickCardsOpen = !pickCardsOpen; render() },
          }, el("span", { class: "slot-gem", textContent: "◇" }), el("span", { textContent: canInsert ? `${ui.inventory.emptySlot} — ${ui.inventory.insertCard}` : ui.inventory.emptySlot }))
          list.append(emptyBtn)
        }
      }
      const picker = pickCardsOpen && canInsert
        ? el("div", { class: "inspect-card-picker" },
          el("p", { class: "faint", textContent: bagCards.length ? ui.inventory.compoundPickCard : ui.inventory.compoundNoCards }),
          ...bagCards.map(entry => {
            const cInfo = locale.item(entry.id)
            const row = el("button", {
              type: "button", class: "inspect-pick-card",
              onClick: () => {
                pickCardsOpen = false
                onCompoundDirect(entry, live)
              },
            }, icon(assets, cInfo.icon), el("span", { textContent: `${cInfo.name}${entry.count > 1 ? ` ×${entry.count}` : ""}` }))
            attachTooltip(row, () => itemTooltip(cInfo, entry, locale, assets))
            return row
          }))
        : null
      slotsSection = el("div", { class: "inspect-slots" },
        el("h5", { textContent: ui.inventory.slotsHeading(cards.length, totalSlots) }),
        list,
        picker)
    }

    body.replaceChildren(
      el("div", { class: `inspect-layout${isCard ? " is-card" : ""}` }, artCol, textCol),
      slotsSection,
    )

    // Footer buttons: Back (when navigated from a compounded card) + Compound Card (when inspecting an owned card).
    const actions = []
    if (history.length) {
      actions.push(el("button", {
        type: "button", class: "btn small", textContent: ui.inventory.inspectBack,
        onClick: () => {
          current = history.pop()
          pickCardsOpen = false
          render()
        },
      }))
    }
    const ownedCard = isCard ? (live ?? bagCards.find(entry => entry.id === freshInfo.id)) : undefined
    if (ownedCard && onCompoundCard) {
      actions.push(el("button", {
        type: "button", class: "btn primary small", textContent: ui.inventory.compound,
        onClick: () => onCompoundCard(ownedCard),
      }))
    }
    footer.replaceChildren(...actions)
  }

  // Allow dragging a card from Inventory directly onto an open Inspect window for an unequipped slotted item.
  win.root.addEventListener("dragover", event => {
    const live = current?.item?.index !== undefined ? state.items.get(current.item.index) : undefined
    const payload = readDrag(event)
    if (live && !live.equipped && payload?.kind === "item" && payload.isCard) event.preventDefault()
  })
  win.root.addEventListener("drop", event => {
    const live = current?.item?.index !== undefined ? state.items.get(current.item.index) : undefined
    const payload = readDrag(event)
    if (!live || live.equipped || payload?.kind !== "item" || !payload.isCard) return
    event.preventDefault()
    const card = state.items.get(payload.index)
    if (card && onCompoundDirect) onCompoundDirect(card, live)
  })

  state.on("inventory", () => { if (win.isOpen && current) render() })

  return Object.assign(win, {
    show(info, item) {
      if (!info) return
      history.length = 0
      pickCardsOpen = false
      current = { info, item }
      win.open()
      render()
    },
  })
}

// Modern Card Compounding Window: displays the card's painting & effects alongside every eligible
// unequipped slotted item from ZC_ITEMCOMPOSITION_LIST (0x017b), plus a 1-click "Take off" helper
// when the player forgot to unequip their slotted gear first.
export function createCardCompoundWindow({ state, locale, assets, session, onInspect }) {
  const body = el("div", { class: "compound-body" })
  const cancel = el("button", { type: "button", class: "btn", textContent: ui.dialog.cancel, onClick: () => win.close() })
  const footer = el("div", { style: { display: "flex", width: "100%", justifyContent: "flex-end" } }, cancel)
  const win = createWindow({
    name: "compound", title: ui.windows.compound, x: Math.max(24, Math.round(innerWidth / 2 - 270)), y: 120, width: 540,
    content: body, footer,
    onClose: () => state.closeCardCompound(),
  })
  let renderSeq = 0
  let requeryAfterUnequip = null

  async function render() {
    const flow = state.cardCompound
    if (!flow || flow.targets === undefined) return win.close()
    const card = state.items.get(flow.cardIndex)
    if (!card) return win.close()
    const seq = ++renderSeq
    const targets = flow.targets.map(index => state.items.get(index)).filter(Boolean)
    const worn = state.equipment
    const allIds = [
      card.id,
      ...targets.flatMap(item => [item.id, ...cardIdsOf(item)]),
      ...worn.flatMap(item => [item.id, ...cardIdsOf(item)]),
    ]
    await locale.prepareItems(allIds)
    if (seq !== renderSeq || state.cardCompound !== flow) return
    const cardInfo = locale.item(card.id)
    win.setTitle(ui.inventory.compoundTitle(cardInfo.name))

    const art = cardInfo.illustration
      ? itemPicture(assets, cardInfo.illustration, { className: "compound-card-art", width: 170, height: 226 })
      : icon(assets, cardInfo.icon)
    const left = el("div", { class: "compound-left" },
      art,
      el("strong", { class: "compound-card-name", textContent: cardInfo.name }),
      el("div", { class: "compound-card-desc" }, ...(cardInfo.description ?? []).map(formatDescriptionLine)))

    const list = el("div", { class: "compound-list" })
    if (targets.length) {
      list.append(el("p", { class: "compound-note", textContent: ui.inventory.compoundChoose }))
      for (const target of targets) {
        const info = locale.item(target.id)
        const row = el("div", { class: "compound-target" },
          icon(assets, info.icon),
          el("div", { class: "compound-target-info" },
            el("strong", { textContent: itemDisplayName(info, target) }),
            slotPips(info, target, locale)),
          el("button", {
            type: "button", class: "btn primary small", textContent: ui.inventory.compoundButton,
            onClick: () => session.cardCompound(card.index, target.index),
          }))
        attachTooltip(row, () => itemTooltip(info, target, locale, assets))
        row.addEventListener("contextmenu", event => {
          if (!onInspect) return
          event.preventDefault()
          onInspect(info, target)
        })
        list.append(row)
      }
    } else {
      list.append(el("p", { class: "empty-note", textContent: ui.inventory.compoundEmpty }))
      const wornOpen = worn.filter(item => {
        const info = locale.item(item.id)
        return (info.slots ?? 0) > cardIdsOf(item).length
      })
      if (wornOpen.length) {
        list.append(el("p", { class: "compound-note", textContent: ui.inventory.compoundWornHint }))
        for (const item of wornOpen) {
          const info = locale.item(item.id)
          const row = el("div", { class: "compound-target worn" },
            icon(assets, info.icon),
            el("div", { class: "compound-target-info" },
              el("strong", { textContent: itemDisplayName(info, item) }),
              slotPips(info, item, locale)),
            el("button", {
              type: "button", class: "btn small", textContent: ui.inventory.compoundUnequip,
              onClick: () => {
                requeryAfterUnequip = card.index
                session.unequip(item.index)
              },
            }))
          attachTooltip(row, () => itemTooltip(info, item, locale, assets))
          list.append(row)
        }
      }
    }

    body.replaceChildren(el("div", { class: "compound-layout" }, left, list))
    win.open()
  }

  state.on("cardCompound", () => render())
  state.on("inventory", () => {
    if (requeryAfterUnequip !== null && state.cardCompound?.cardIndex === requeryAfterUnequip) {
      const idx = requeryAfterUnequip
      requeryAfterUnequip = null
      session.cardTargets(idx)
    }
  })
  return win
}

// Magnifier / Item Appraisal picker (0x0177 -> 0x0178 -> 0x0179).
export function createIdentifyWindow({ state, locale, assets, session }) {
  const body = el("div", { class: "identify-body" })
  const cancel = el("button", { type: "button", class: "btn", textContent: ui.dialog.cancel, onClick: () => win.close() })
  const footer = el("div", { style: { display: "flex", width: "100%", justifyContent: "flex-end" } }, cancel)
  const win = createWindow({
    name: "identify", title: ui.windows.identify, x: Math.max(24, Math.round(innerWidth / 2 - 190)), y: 150, width: 380,
    content: body, footer,
    onClose: () => state.closeIdentify(),
  })
  let renderSeq = 0

  async function render() {
    const indices = state.identifyList
    if (!indices) return win.close()
    const seq = ++renderSeq
    const items = indices.map(index => state.items.get(index)).filter(Boolean)
    await locale.prepareItems(items.map(item => item.id))
    if (seq !== renderSeq || state.identifyList !== indices) return
    if (!items.length) {
      body.replaceChildren(el("p", { class: "empty-note", textContent: ui.inventory.identifyEmpty }))
      return win.open()
    }
    body.replaceChildren(
      el("p", { class: "compound-note", textContent: ui.inventory.identifyChoose }),
      el("div", { class: "identify-list" }, ...items.map(item => {
        const info = locale.item(item.id)
        return el("div", { class: "compound-target" },
          icon(assets, info.icon),
          el("div", { class: "compound-target-info" },
            el("strong", { textContent: ui.tooltip.unidentified }),
            el("span", { class: "faint", textContent: info.type ?? "" })),
          el("button", {
            type: "button", class: "btn primary small", textContent: ui.inventory.identifyButton,
            onClick: () => session.identifyItem(item.index),
          }))
      })),
    )
    win.open()
  }

  state.on("identify", () => render())
  return win
}

// Teleport / Warp Portal destination picker (0x011c / 0x0abe -> 0x011b).
export function createWarpWindow({ state, locale, session }) {
  const body = el("div", { class: "warp-body" })
  let picked = false
  const cancel = el("button", { type: "button", class: "btn", textContent: ui.dialog.cancel, onClick: () => win.close() })
  const footer = el("div", { style: { display: "flex", width: "100%", justifyContent: "flex-end" } }, cancel)
  const win = createWindow({
    name: "warp", title: ui.windows.warp, x: Math.max(24, Math.round(innerWidth / 2 - 165)), y: 160, width: 330,
    content: body, footer,
    onClose: () => {
      const flow = state.warpList
      state.closeWarpList()
      if (flow && !picked) session.selectWarp(flow.skill, "cancel")
      picked = false
    },
  })

  const labelFor = raw => {
    const low = raw.toLowerCase()
    if (low === "random") return ui.inventory.warpRandom
    if (low === "savepoint" || low === "save point") return ui.inventory.warpSave
    const map = raw.replace(/[.]gat$/i, "")
    const nice = locale.mapName(map)
    return nice && nice !== map ? `${nice} (${map})` : map
  }

  function render() {
    const flow = state.warpList
    if (!flow) return win.close()
    picked = false
    const skillName = locale.skill(flow.skill)?.name
    win.setTitle(skillName || ui.windows.warp)
    const buttons = flow.maps.map(raw => el("button", {
      type: "button", class: "warp-choice",
      textContent: labelFor(raw),
      onClick: () => {
        picked = true
        session.selectWarp(flow.skill, raw)
        win.close()
      },
    }))
    body.replaceChildren(
      el("p", { class: "compound-note", textContent: ui.inventory.warpChoose }),
      el("div", { class: "warp-list" }, ...buttons),
    )
    win.open()
    buttons[0]?.focus()
  }

  state.on("warp", () => render())
  return win
}
