// Bifrost's browser client: sign in through the host's bridge, choose a character and play.
import { fitScreens, interfaceArt, loadSkin, pickLoadingArt } from "./ui/skin.mjs"
import { Assets } from "./assets.mjs"
import { createAudio, defaultVolumes } from "./audio.mjs"
import { createDisplay, effectModes } from "./display.mjs"
import { createExpTracker } from "./exp-tracker.mjs"
import { askHost, createHostWatch } from "./host-watch.mjs"
import { preferences as localStorage, createPreferenceSync } from "./preferences.mjs"
import { createKeys } from "./keys.mjs"
import { Locale } from "./i18n.mjs"
import { createControls } from "./controls.mjs"
import * as loginCodec from "./login-codec.mjs"
import { rankings } from "./protocol.mjs"
import { comboGraceMs, createComboGate, nextInCombo } from "./combos.mjs"
import { lookOf } from "./render/look.mjs"
import { drawPortrait } from "./render/portrait.mjs"
import { Scene } from "./render/scene.mjs"
import { GameSession } from "./session.mjs"
import { WatchSession } from "./watch-session.mjs"
import { createSpectatePanel, sideOfCamp } from "./ui/spectate.mjs"
import { useGameEffects } from "./skill-effects.mjs"
import { uiSounds } from "./sounds.mjs"
import { GameState } from "./state.mjs"
import { ui } from "./strings.mjs"
import { announcement, createCardWindow } from "./ui/card-window.mjs"
import { createDeathWindow, reviveTokenIds } from "./ui/death.mjs"
import { createHud } from "./ui/hud.mjs"
import { cardKind, createCardCompoundWindow, createEquipment, createIdentifyWindow, createInspectWindow, createInventory, createWarpWindow, gear, itemDisplayName, petArmorKind, usable, wearLocation } from "./ui/inventory.mjs"
import { ask, askAmount, askText, chooseOption, openMenu } from "./ui/menu.mjs"
import { createNpcWindow } from "./ui/npc.mjs"
import { createCostumes } from "./render/costumes.mjs"
import { createWorldClient } from "./world-api.mjs"
import { createWorldNavigation } from "./world-navigation.mjs"
import { createWorldWindow } from "./ui/world.mjs"
import { createParty } from "./ui/party.mjs"
import { createBattleground } from "./ui/battleground.mjs"
import { createScreens } from "./ui/screens.mjs"
import { createQuests } from "./ui/quests.mjs"
import { createLeveling } from "./ui/leveling.mjs"
import { createQuestTracker } from "./ui/quest-tracker.mjs"
import { createGuild } from "./ui/guild.mjs"
import { createEmblems } from "./guild-emblems.mjs"
import { createQuestTracking } from "./quest-tracking.mjs"
import { parseSlash } from "./chat-commands.mjs"
import { emotionCommand, emotionPauseMs } from "./emotions.mjs"
import { createEmotions } from "./ui/emotions.mjs"
import { createToggles } from "./toggles.mjs"
import { createChatRoom } from "./ui/chatroom.mjs"
import { createCart } from "./ui/cart.mjs"
import { createCrafting } from "./ui/crafting.mjs"
import { createHomunculus } from "./ui/homunculus.mjs"
import { createPet } from "./ui/pet.mjs"
import { createRanking } from "./ui/ranking.mjs"
import { createWorldMap } from "./ui/worldmap.mjs"
import { spriteDirection, useGarmentLayers, useLayerPriority } from "./render/actor.mjs"
import { createMercenary } from "./ui/mercenary.mjs"
import { createEquipInspect, createSense } from "./ui/inspect.mjs"
import { createShopBrowser, createVending } from "./ui/vending.mjs"
import { createBuyingBrowser, createBuyingStore, createSearchStore } from "./ui/buying-store.mjs"
import { createAuction } from "./ui/auction.mjs"
import { createMail } from "./ui/mail.mjs"
import { createBooking } from "./ui/booking.mjs"
import { createShop } from "./ui/shop.mjs"
import { createSkillbar } from "./ui/skillbar.mjs"
import { createSkills } from "./ui/skills.mjs"
import { installCursors, installGameCursors } from "./ui/cursors.mjs"
import { installLongPress } from "./touch.mjs"
import { createOptions } from "./ui/options.mjs"
import { createStorage } from "./ui/storage.mjs"
import { readDrag } from "./ui/drag.mjs"
import { TidyStopped, tidyStorages } from "./storage-tidy.mjs"
import { createStatus } from "./ui/status.mjs"
import { createTrade } from "./ui/trade.mjs"

// Keeps a combo skill pressed before its window opens (client/combos.mjs).
const comboGate = createComboGate()
const boot = document.getElementById("boot")
const uiRoot = document.getElementById("ui")
const canvas = document.getElementById("stage")

// Opening a new invite link in a tab that already runs Bifrost only changes the hash, so start over with it.
addEventListener("hashchange", () => {
  if (new URLSearchParams(location.hash.slice(1)).has("invite")) location.reload()
})

// Keep the browser's native right-click menu from popping up over in-game right-click menus or camera drags,
// while leaving normal copy/paste context menus intact inside text inputs.
document.addEventListener("contextmenu", event => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target?.isContentEditable) return
  event.preventDefault()
})

// A change of map that takes longer than this gets the loading screen.
const loadingScreenAfterMs = 400

const fail = message => {
  boot.hidden = false
  boot.textContent = message
}

// The invite is taken out of the address as soon as it is read, so that it does not sit in the address
// bar. The tab keeps it until it is closed, so that a refresh still finds it.
const inviteKey = "bifrost.invite"
function readInvite() {
  const linked = new URLSearchParams(location.hash.slice(1)).get("invite")
  try {
    if (linked) sessionStorage.setItem(inviteKey, linked)
    return linked ?? sessionStorage.getItem(inviteKey)
  } catch {
    // No storage for this page: after a refresh the link has to be opened again.
    return linked
  }
}

// A spectator link carries `watch` beside the invite: an arena such as bat_c01, a player's name after "@", or
// "1" for the lobby (client/watch-session.mjs).
function readWatch() {
  const value = new URLSearchParams(location.hash.slice(1)).get("watch")
  if (!value) return undefined
  if (value.startsWith("@")) return { follow: value.slice(1) }
  return /^bat_[a-z0-9]+$/i.test(value) ? { arena: value.toLowerCase() } : {}
}

async function start() {
  const watching = readWatch()
  const invite = readInvite()
  if (!/^[a-f0-9]{32}$/.test(invite ?? "")) return fail(ui.inviteMissing)
  history.replaceState(null, "", location.pathname + location.search)

  const worldApi = createWorldClient(invite)
  const assets = new Assets(invite)
  const locale = await Locale.load(invite)
  if (!(await assets.bytes("data/prontera.gat"))) return fail(ui.inviteInvalid)

  useGameEffects(locale.skillEffects)
  useGarmentLayers(locale.garmentLayers)
  useLayerPriority(locale.layerPriority)
  const state = new GameState()
  // Bifrost's card window: a card link in the chat opens it over the game (client/ui/card-window.mjs).
  const cardWindow = createCardWindow({ locale, assets })
  const labels = document.createElement("div")
  labels.className = "name-tags"
  uiRoot.append(labels)
  let scene
  try {
    scene = new Scene(canvas, assets, locale, labels)
    scene.costumes = createCostumes(scene.gl, worldApi, invite)
  } catch (error) {
    console.error(error)
    return fail(ui.errors.webglMissing)
  }

  // How the world is drawn, as the player chose in the Options window.
  const display = createDisplay()
  // The window layouts are available immediately. Each compatible host bitmap becomes available
  // once the skin loader has decoded it.
  let skinReady = false
  let renewalBase = false
  let renewalHotbar = false
  const applySkin = settings => {
    const root = document.documentElement
    const usesSkin = (settings.theme === "original" || settings.theme === "prerenewal") && skinReady
    const era = settings.theme === "prerenewal" ? "classic" : "renewal"
    root.dataset.skin = usesSkin ? "on" : "off"
    root.dataset.skinEra = era
    if (document.body) document.body.dataset.skinEra = era
    if (skinReady) {
      // Keep the cleaner Basic Info layout (basewin_bg3 + icon dock) in Classic mode as well;
      // switch the hotkey bar back to the classic 280x29 shortcut_bg strip.
      root.dataset.skinBase = renewalBase ? "on" : "off"
      root.dataset.skinHotbar = settings.theme === "prerenewal" ? "off" : (renewalHotbar ? "on" : "off")
    }
  }
  // The install's interface skins; the one the player chose replaces the game's pictures where it has them.
  const skins = assets.skins().catch(() => [])
  let skinInUse
  const loadArt = settings => {
    skinInUse = settings.skin
    return skins.then(list => {
      assets.useSkin(list.find(skin => skin.name === settings.skin))
      return loadSkin(assets)
    }).then(ready => {
      skinReady = ready
      renewalBase = document.documentElement.dataset.skinBase === "on"
      renewalHotbar = document.documentElement.dataset.skinHotbar === "on"
      applySkin(display.settings)
    })
  }
  const applyDisplay = settings => {
    scene.setDisplay(settings)
    document.documentElement.dataset.theme = settings.theme
    applySkin(settings)
    if (skinInUse !== undefined && settings.skin !== skinInUse) loadArt(settings).catch(() => {})
  }
  applyDisplay(display.settings)
  display.onChange(applyDisplay)
  // /emblem hides or shows the guild emblems on name tags, and is remembered.
  localStorage.onRestore(() => { document.documentElement.dataset.emblems = localStorage.getItem("bifrost.emblems") === "off" ? "off" : "on" })
  try { document.documentElement.dataset.emblems = localStorage.getItem("bifrost.emblems") === "off" ? "off" : "on" } catch { /* private mode */ }
  // In the Original or Classic look the screens before the game wait for the art, so the login window does not show
  // in Bifrost's look first and then change.
  if (display.settings.theme !== "night") document.documentElement.dataset.skinPending = "on"
  loadArt(display.settings).catch(() => {}).finally(() => { delete document.documentElement.dataset.skinPending })
  // A phone turned on its side may now fit the game's own sign-in windows, or no longer.
  addEventListener("resize", () => fitScreens())
  // Which key does what, as the player set it in Options, and the pointers over what can be acted on.
  const keys = createKeys()
  // The original client's /loginout, /showname, /monsterhp and /notrade (client/toggles.mjs).
  const toggles = createToggles()
  installCursors()
  installGameCursors(assets).catch(() => {})
  // A finger held still is a right click everywhere (client/touch.mjs).
  installLongPress()

  // Sound: the music of the sign-in screen at first, then each map's own. A browser only lets a page
  // make sound after a click or a key press, so the first one of either switches it on.
  const audio = createAudio({ assets })
  scene.audio = audio
  const switchOn = () => {
    if (!audio.unlock()) return
    removeEventListener("pointerdown", switchOn, true)
    removeEventListener("keydown", switchOn, true)
    audio.prepare([uiSounds.click, uiSounds.levelUp, uiSounds.cast])
  }
  addEventListener("pointerdown", switchOn, true)
  addEventListener("keydown", switchOn, true)
  addEventListener("click", event => {
    if (event.target.closest?.("button, [role=tab]")) audio.play(uiSounds.click, { volume: 0.5 })
  }, true)
  audio.music(locale.titleMusic)

  let screens
  let character
  let entering
  let controls
  let hud
  let showOwnGear = () => {}
  let showVitals = () => {}
  const windows = {}
  const requests = []

  const tell = text => state.addChat({ channel: "system", text })
  // While the storages are being tidied: { stop } (set to true to end it after the load in hand).
  let tidying
  // Bifrost's own server says when the tabs of the Skill Tree open (client/skill-gates.mjs). Another
  // server has nobody of that name to ask and says so: after that the question is not asked again.
  const gatesAnswerMs = 5000
  let gatesAskedAt = -Infinity
  let noGates = false
  function askSkillGates() {
    if (noGates) return
    try {
      session.askSkillGates()
      gatesAskedAt = performance.now()
    } catch {
      // Not in the game just now: the Skill Tree asks again when the points change.
    }
  }
  // Bifrost's own server also reports live party members' HP and SP (client/party-vitals.mjs).
  let partyVitalsAskedAt = -Infinity
  let noPartyVitals = false
  let lastPartyMemberCount = 0
  // And says whether the leveling guide is on and how much Rested EXP a character has (client/leveling.mjs):
  // asked once a sign-in, and told again by the server after every kill while rested.
  let levelingAskedAt = -Infinity
  let noLeveling = false
  function askLeveling() {
    if (noLeveling || state.leveling) return
    try {
      session.askLeveling()
      levelingAskedAt = performance.now()
    } catch {
      // Not in the game just now: asked again on the next map.
    }
  }
  // And notifies everyone when a battleground queue fills up (npc:BifrostBgAnnounce).
  let bgAnnounceAskedAt = -Infinity
  let noBgAnnounce = false
  function notifyBattleground(kind, name, waiting = 0) {
    if (noBgAnnounce || !name) return
    try {
      session.battlegroundAnnounce(kind, name, waiting)
      bgAnnounceAskedAt = performance.now()
    } catch {
      // Session may be transitioning maps.
    }
  }
  function askPartyVitals() {
    if (noPartyVitals || !state.party || hud?.root.hidden) return
    try {
      session.askPartyVitals()
      partyVitalsAskedAt = performance.now()
    } catch {
      // Not in the game just now; the periodic poll retries once on a map.
    }
  }
  // Gently asks for nearby players' full details (0x0a30) once per map so other parties' names appear too.
  const askedPlayerNames = new Set()
  const playerNameQueue = []
  let playerNameTimer = 0
  function drainPlayerNames() {
    if (!playerNameQueue.length || hud?.root.hidden) {
      clearInterval(playerNameTimer)
      playerNameTimer = 0
      return
    }
    const id = playerNameQueue.shift()
    if (!state.entities.has(id)) return
    try {
      session.askName(id)
    } catch {
      playerNameQueue.length = 0
      clearInterval(playerNameTimer)
      playerNameTimer = 0
    }
  }
  function queuePlayerName(id) {
    if (id === state.accountId || askedPlayerNames.has(id)) return
    askedPlayerNames.add(id)
    playerNameQueue.push(id)
    if (!playerNameTimer) playerNameTimer = setInterval(drainPlayerNames, 50)
  }
  // The server answers a whisper without saying whom it was for, so the last one is remembered.
  let lastWhisper = ""
  let lastWhisperAt = -Infinity
  function sendWhisper(name, text) {
    if (name.toLowerCase() === state.self.name.toLowerCase()) return tell(ui.chat.whisperSelf)
    if (!unmuted()) return
    lastWhisper = name
    lastWhisperAt = performance.now()
    try {
      session.whisper(name, text)
      state.sentWhisper(name, text)
    } catch (error) {
      tell(error.message)
    }
  }
  const nameOf = id => locale.item(id).name
  // MC_CHANGECART, and the base level each cart needs to be above, from rAthena's clif_parse_ChangeCart
  // (Pre-Renewal: carts 1 to 5).
  const changeCartSkill = 154
  const cartLevels = [0, 40, 65, 80, 90]
  let choosingArrowMaterial = false
  // Which quests are kept on screen, per character (client/quest-tracking.mjs).
  const tracking = createQuestTracking()
  // Guild emblems, asked for once per guild and drawn on name tags and in the Guild window.
  const emblems = createEmblems({
    request: guildId => { try { session.guildEmblem(guildId) } catch { /* between maps: asked again on sight */ } },
    toUrl: ({ width, height, rgba }) => {
      const picture = document.createElement("canvas")
      Object.assign(picture, { width, height })
      picture.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
      return picture.toDataURL()
    },
  })
  scene.emblems = emblems
  emblems.onChange(guildId => scene.showEmblem(guildId))
  // The friends the server lists at sign-in are reported online right after; only later changes are told.
  let friendsListedAt = -Infinity
  // The guild's member list is asked for once a sign-in, for the character's own position under its name.
  let guildListed = false
  // The last skill the character was seen to use: the one a combo window follows (client/combos.mjs).
  let lastOwnSkill = 0
  // A combo window that arrived before the hit of the skill that opened it, and how long it waits for that hit.
  let pendingCombo
  const comboPairMs = 250
  // The follower may be used from the end of the delay until comboGraceMs later; one pressed sooner waits for it.
  function openCombo(skills, delay) {
    comboGate.open(skills, delay)
    skillbar.showCombo(skills, delay + comboGraceMs)
  }
  // Which way /doridori turned the head last (1 right, 2 left), so the next one turns it the other way.
  let doriHead = 0

  // Change Cart: rAthena only shows the skill; the original client then offers the carts the character's base
  // level allows, and rAthena's clif_parse_ChangeCart checks the same levels.
  function changeCartChoice(event) {
    if (event.skill !== changeCartSkill || event.source !== state.accountId || !event.ok) return
    const carts = cartLevels.map((level, n) => ({ label: ui.choose.cartStyle(n + 1, level), value: n + 1, level }))
      .filter(cart => (state.self.level ?? 1) > cart.level)
    chooseOption(ui.choose.cart, carts).then(type => { if (type !== undefined) session.changeCart(type) })
  }

  // Things that happen to the player and deserve a line in the chat log, or a question.
  function narrate(event) {
    switch (event.type) {
      case "arrowMaterials":
        if (event.items.length) windows.crafting.openArrowMaterials(event.items)
        break
      case "makableItems":
        if (event.items.length) windows.crafting.openRecipes(event.items)
        break
      case "makingResult":
        locale.prepareItems([event.itemId]).catch(() => {}).then(() => {
          const itemName = nameOf(event.itemId)
          tell(event.ok ? ui.crafting.ok(itemName) : ui.crafting.fail(itemName))
        })
        break
      case "showEquip":
        tell(event.open ? ui.inspectEquip.shown : ui.inspectEquip.hidden)
        break
      case "petCaptured":
        tell(event.success ? ui.pet.tamed : ui.pet.notTamed)
        break
      case "petFed":
        locale.prepareItems([event.itemId]).catch(() => {}).then(() => {
          tell(event.success ? ui.pet.fed(nameOf(event.itemId)) : ui.pet.noFood(nameOf(event.itemId)))
        })
        break
      case "petEggs": {
        // A Pet Incubator was used: the eggs to choose from, as the original client's egg list.
        const eggs = event.indexes.map(index => state.items.get(index)).filter(Boolean)
        if (!eggs.length) {
          tell(ui.pet.noEggs)
          break
        }
        locale.prepareItems(eggs.map(egg => egg.id)).catch(() => {}).then(() =>
          chooseOption(ui.pet.chooseEgg, eggs.map(egg => ({ label: nameOf(egg.id), value: egg.index }))))
          .then(index => { if (index !== undefined) session.hatchEgg(index) })
        break
      }
      case "petState":
        // The pet's unit is named on every map entered, without its details: those are asked for.
        if (event.kind === 0 && state.pet && !state.pet.name) session.petStatus()
        // An accessory put on or taken off comes as a look, not an item: the item is asked for.
        if (event.kind === 3 && event.id === state.pet?.gid) session.petStatus()
        break
      case "autoSpellList":
        if (event.skills.length) {
          chooseOption(ui.choose.autoSpell, event.skills.map(id => ({ label: locale.skill(id)?.name ?? `#${id}`, value: id })))
            .then(id => { if (id !== undefined) session.selectAutoSpell(id) })
        }
        break
      case "refineList":
      case "repairList": {
        if (!event.items.length) {
          if (event.type === "refineList") tell(ui.choose.noRefine)
          break
        }
        const label = item => `${item.refine ? `+${item.refine} ` : ""}${nameOf(item.id)}`
        locale.prepareItems(event.items.map(item => item.id)).catch(() => {}).then(() =>
          chooseOption(event.type === "refineList" ? ui.choose.refine : ui.choose.repair, event.items.map((item, n) => ({ label: label(item), value: n }))))
          .then(n => {
            const item = event.items[n]
            if (!item) return
            if (event.type === "refineList") session.refineWeapon(item.index)
            else session.repairItem(item)
          })
        break
      }
      case "refineResult": {
        const line = ui.choose.refineResult[event.result]
        if (line) locale.prepareItems([event.itemId]).catch(() => {}).then(() => tell(line(nameOf(event.itemId))))
        break
      }
      case "starPlaceAsk": {
        const map = locale.mapName(state.map) || state.map
        ask(ui.choose.savePlace(ui.choose.stars[event.star] ?? "", map), {
          accept: ui.dialog.ok, decline: ui.dialog.cancel, onAccept: () => session.saveStarPlace(event.star),
        })
        break
      }
      case "starSkill": {
        const star = ui.choose.stars[event.star] ?? ""
        const map = () => { const name = event.name.replace(/\.gat$/i, ""); return locale.mapName(name) || name }
        const line = {
          0: () => ui.choose.placeSaved(star, map()), 1: () => ui.choose.place(star, map()),
          10: () => ui.choose.targetSaved(star, event.name), 11: () => ui.choose.target(star, event.name),
          20: () => ui.choose.mission(event.name, event.star), 30: () => ui.choose.starsReset,
        }[event.result]
        if (line) tell(line())
        break
      }
      case "adoptAsk":
        ask(ui.adoption.ask(event.name), {
          accept: ui.adoption.accept, decline: ui.adoption.decline,
          onAccept: () => session.adoptReply(event.account, event.partner, true),
          onDecline: () => session.adoptReply(event.account, event.partner, false),
        })
        break
      case "adoptRefused":
        tell(ui.adoption.refused[event.reason] ?? ui.adoption.refused[0])
        break
      case "mapRefused":
        tell(ui.notices.mapRefused[event.reason] ?? ui.notices.mapRefused[0])
        break
      case "equipDamaged": {
        const worn = [...state.items.values()].find(item => item.equipped & event.location)
        if (!worn) {
          tell(ui.notices.equipDamagedSome)
          break
        }
        locale.prepareItems([worn.id]).catch(() => {}).then(() => tell(ui.notices.equipDamaged(nameOf(worn.id))))
        break
      }
      case "divorced":
        tell(ui.notices.divorced(event.name))
        break
      case "skillMessage": {
        const line = ui.notices.skillMessages[event.message]
        if (line) tell(line)
        break
      }
      case "mvpNoItem":
        tell(ui.notices.mvpNoItem)
        break
      // While a combo window is open the skill bar marks the skills that may follow the one that opened it
      // (client/combos.mjs). rAthena's skill_attack opens the window (ZC_COMBODELAY) before it shows the hit
      // of the skill, so the window waits for the hit that comes with it.
      case "attack":
      case "skillEffect":
        if (event.source === state.accountId && event.skill) {
          lastOwnSkill = event.skill
          if (pendingCombo) {
            clearTimeout(pendingCombo.timer)
            openCombo(nextInCombo(event.skill), pendingCombo.delay - (performance.now() - pendingCombo.at))
            pendingCombo = undefined
          }
        }
        if (event.type === "skillEffect") changeCartChoice(event)
        break
      case "comboDelay":
        if (event.id !== state.accountId) break
        clearTimeout(pendingCombo?.timer)
        // A hit that never comes leaves the last skill seen as the one the window follows.
        pendingCombo = {
          delay: event.delay, at: performance.now(),
          timer: setTimeout(() => { pendingCombo = undefined; openCombo(nextInCombo(lastOwnSkill), event.delay - comboPairMs) }, comboPairMs),
        }
        break
      case "mannerResult": {
        // 5 (a point received) is told by the 0x014b that follows it, with the giver's name.
        const line = { 0: ui.manner.given, 3: ui.manner.gmBlock, 4: ui.manner.spamBlock }[event.result]
        if (line) tell(line)
        break
      }
      case "mannerGiven":
        tell(event.muted ? ui.manner.mutedBy(event.by) : ui.manner.unmutedBy(event.by))
        break
      case "ranking":
      case "characterName":
        windows.ranking.handle(event)
        break
      case "rankingPoints": {
        const kind = rankings[event.ranking]
        if (kind) tell(ui.ranking.gained(ui.ranking.tabs[kind], event.points, event.total))
        break
      }
      case "talkieBox":
        if (event.text) tell(event.text)
        break
      case "clientMessage": {
        const text = locale.message(event.id, event.value)
        tell(event.skill ? `${locale.skill(event.skill).name}: ${text}` : text)
        break
      }
      case "itemAdded":
        if (tidying) break // items only pass through the bag on their way between storages
        locale.prepareItems([event.item.id]).then(() => tell(ui.combat.obtained(itemDisplayName(locale.item(event.item.id), event.item), event.item.count)))
        break
      // Bifrost's card-drop announcement: someone online got a card, and its name in the line is a link.
      case "itemAnnounce":
        locale.prepareItems([event.itemId, event.box].filter(Boolean)).catch(() => {})
          .then(() => state.addChat(announcement(event, id => locale.item(id).name)))
        break
      case "cardCompounded": {
        if (!event.ok) {
          tell(ui.inventory.compoundFailed)
          break
        }
        const equip = state.items.get(event.equipIndex)
        const cardId = equip?.cards?.filter(id => id > 0).at(-1)
        const ids = [equip?.id, cardId].filter(Boolean)
        locale.prepareItems(ids).then(() => {
          const cardName = cardId ? locale.item(cardId).name : "Card"
          const equipName = equip ? itemDisplayName(locale.item(equip.id), equip) : "equipment"
          tell(ui.inventory.compoundSuccess(cardName, equipName))
        })
        audio.play(uiSounds.equip, { volume: 0.9 })
        break
      }
      case "itemIdentified": {
        if (!event.ok) {
          tell(ui.inventory.identifyFailed)
          break
        }
        const item = state.items.get(event.index)
        if (item) {
          locale.prepareItems([item.id]).then(() => tell(ui.inventory.identified(itemDisplayName(locale.item(item.id), item))))
        }
        audio.play(uiSounds.equip, { volume: 0.7 })
        break
      }
      case "memoResult":
        tell(event.result === 0 ? ui.inventory.memoSaved : ui.inventory.memoFailed)
        break
      case "skillFailed": {
        const { basicNeeded, failures, failed } = ui.skills
        // Cause 0 names a Basic Skill limit only when the skill is Basic Skill itself (rAthena's clif_skill_fail: the
        // number is "only used when skill id = NV_BASIC and cause = 0"); for any other skill it is a plain failure,
        // such as Final Strike without Ninja Aura.
        tell(event.cause === 0 && event.skill === 1 ? basicNeeded[event.detail] ?? failed(locale.skill(event.skill).name)
          : failures[event.cause] ?? failed(locale.skill(event.skill).name))
        break
      }
      case "levelUp":
        if (event.id === state.accountId) tell(event.job ? ui.combat.jobLevelUp(state.self.jobLevel) : ui.combat.baseLevelUp(state.self.level))
        break
      case "vanish":
        if (event.id === state.accountId && event.reason === 1) tell(ui.combat.died)
        break
      case "shopResult":
        if (event.action === "buy") tell(ui.shop.buyResults[event.result] ?? ui.shop.buyFailed)
        else tell(event.result === 0 ? ui.shop.sold : ui.shop.sellFailed)
        if (event.action === "sell" && event.result === 0) windows.shop.close()
        break
      case "tradeRequest": {
        if (toggles.get("notrade")) {
          session.tradeReply(false)
          state.dropTrade()
          tell(ui.commands.tradeRefused(event.name))
          refusedQuietly = true
          break
        }
        const request = ask(ui.trade.asks(event.name, event.level), {
          accept: ui.trade.accept, decline: ui.trade.decline,
          onAccept: () => session.tradeReply(true),
          onDecline: () => {
            session.tradeReply(false)
            state.dropTrade()
          },
        })
        requests.push(request)
        break
      }
      case "tradeReply":
        // The server also answers the one who refused; after a /notrade refusal that has been said already.
        if (event.result === 4 && refusedQuietly) {
          refusedQuietly = false
          break
        }
        if (event.result !== 3) tell(ui.trade.replies[event.result] ?? ui.trade.failed)
        break
      case "tradeItemAck":
        if (event.result !== 0) tell(ui.trade.addFailed[event.result] ?? ui.trade.failed)
        break
      case "tradeCancelled":
        tell(ui.trade.cancelled)
        break
      case "tradeDone":
        tell(event.ok ? ui.trade.done : ui.trade.failed)
        break
      case "partyCreated":
        if (event.result === 0) {
          tell(ui.party.created(state.party?.name ?? ""))
          windows.party.open()
        } else {
          tell(ui.party.createFailed[event.result] ?? ui.party.createFailed[1])
        }
        break
      case "partyInvite": {
        const request = ask(ui.party.asks(event.name), {
          accept: ui.party.accept, decline: ui.party.decline,
          onAccept: () => session.partyReply(event.partyId, true),
          onDecline: () => session.partyReply(event.partyId, false),
        })
        requests.push(request)
        break
      }
      case "partyInviteResult": {
        const message = ui.party.inviteResults[event.result]
        tell(message ? message(event.name) : ui.party.inviteFailed(event.name))
        break
      }
      case "partyOption":
        if (event.expShare === 2) tell(ui.party.evenShareRefused)
        break
      case "guildStorageLog":
        windows.storage.showLog(event.entries)
        break
      case "whisperResult":
        // Nobody answers to the name the Skill Tree's question went to: this server has no such script.
        if (event.result !== 0 && !state.skillGates && gatesAskedAt > lastWhisperAt && performance.now() - gatesAskedAt < gatesAnswerMs) {
          noGates = true
          gatesAskedAt = -Infinity
          break
        }
        // Likewise when a non-Bifrost server has no BifrostParty script for live party SP.
        if (event.result !== 0 && !noPartyVitals && partyVitalsAskedAt > lastWhisperAt && performance.now() - partyVitalsAskedAt < gatesAnswerMs) {
          noPartyVitals = true
          partyVitalsAskedAt = -Infinity
          break
        }
        // Likewise when a server has no BifrostLeveling script: then there is no guide and no Rested EXP.
        if (event.result !== 0 && !noLeveling && levelingAskedAt > lastWhisperAt && performance.now() - levelingAskedAt < gatesAnswerMs) {
          noLeveling = true
          levelingAskedAt = -Infinity
          break
        }
        // Likewise when an older server lacks BifrostBgAnnounce.
        if (event.result !== 0 && !noBgAnnounce && bgAnnounceAskedAt > lastWhisperAt && performance.now() - bgAnnounceAskedAt < gatesAnswerMs) {
          noBgAnnounce = true
          bgAnnounceAskedAt = -Infinity
          break
        }
        if (event.result !== 0 && lastWhisper) tell((ui.chat.whisperFailed[event.result] ?? ui.chat.whisperFailed[1])(lastWhisper))
        break
      case "battlegroundQueue":
        notifyBattleground("queue", event.name, event.waiting)
        break
      case "battlegroundReady":
        notifyBattleground("ready", event.name)
        break
      case "partyLeave":
        if (event.result > 1) break
        if (event.accountId === state.accountId) tell(ui.party.youLeft)
        else tell(event.result === 1 ? ui.party.expelled(event.name) : ui.party.left(event.name))
        break
      // ---- quests ----
      case "quests":
        if (event.replace) tracking.seed(event.quests)
        if (event.added) {
          for (const quest of event.quests) {
            tracking.set(quest.id, true)
            tell(ui.quests.added(locale.quest(quest.id).title))
          }
        }
        break
      // ---- guilds ----
      case "guildCreated":
        if (event.result === 0) {
          tell(ui.guild.created)
          windows.guild.open()
        } else tell(ui.guild.createFailed[event.result] ?? ui.guild.createFailed[2])
        break
      case "guildBelong":
        if (!guildListed) {
          guildListed = true
          try { session.guildPage(1) } catch { /* asked again when the window opens */ }
        }
        break
      case "guildInvite": {
        requests.push(ask(ui.guild.asks(event.name), {
          accept: ui.guild.accept, decline: ui.guild.decline,
          onAccept: () => session.guildReply(event.guildId, true),
          onDecline: () => session.guildReply(event.guildId, false),
        }))
        break
      }
      case "guildInviteResult":
        tell(ui.guild.inviteResults[event.result] ?? ui.guild.inviteResults[1])
        break
      case "guildBroken":
        if (event.result !== 0) tell(ui.guild.breakFailed[event.result] ?? ui.guild.breakFailed[1])
        break
      case "guildNotice":
        if (event.subject || event.notice) tell(ui.guild.noticeLine(event.subject, event.notice))
        break
      case "guildAllyRequest": {
        requests.push(ask(ui.guild.allyAsks(event.name), {
          accept: ui.guild.allyAccept, decline: ui.guild.decline,
          onAccept: () => session.guildAllyReply(event.accountId, true),
          onDecline: () => session.guildAllyReply(event.accountId, false),
        }))
        break
      }
      case "guildAllyResult":
        tell(ui.guild.allyResults[event.result] ?? ui.guild.allyResults[1])
        if (event.result === 2) session.guildPage(0)
        break
      case "guildOppositionResult":
        tell(ui.guild.oppositionResults[event.result] ?? ui.guild.oppositionResults[3])
        if (event.result === 0) session.guildPage(0)
        break
      case "guildEmblem":
        emblems.receive(event)
        break
      // ---- friends ----
      case "friends":
        friendsListedAt = performance.now()
        break
      case "friendRequest": {
        requests.push(ask(ui.friends.asks(event.name), {
          accept: ui.friends.accept, decline: ui.friends.decline,
          onAccept: () => session.friendReply(event.accountId, event.charId, true),
          onDecline: () => session.friendReply(event.accountId, event.charId, false),
        }))
        break
      }
      case "friendAdded":
        tell((ui.friends.results[event.result] ?? ui.friends.results[1])(event.name))
        break
      case "friendOnline":
        if (performance.now() - friendsListedAt > 5000 && event.name && toggles.get("loginout")) tell(event.online ? ui.friends.signedIn(event.name) : ui.friends.signedOut(event.name))
        break
      // ---- the original client's chat commands ----
      case "userCount":
        tell(ui.commands.who(event.count))
        break
      case "whisperBlock":
        if (event.result !== 0) tell(ui.commands.blockFailed[event.result] ?? ui.commands.blockFailed[1])
        else if (event.all) tell(event.allow ? ui.commands.unblockedAll : ui.commands.blockedAll)
        else tell(event.allow ? ui.commands.unblocked(lastBlocked) : ui.commands.blocked(lastBlocked))
        break
      case "whisperBlockList":
        tell(ui.commands.blockList(event.names))
        break
      default:
    }
  }
  // The server answers /ex and /in without the name, so the last one is remembered.
  let lastBlocked = ""
  // A trade request /notrade turned down, whose answer from the server is not told again.
  let refusedQuietly = false

  // What changed in the guild, for the chat log, and the character's own guild line under its name.
  state.on("guild", detail => {
    if (detail?.type === "online") {
      if (toggles.get("loginout")) tell(detail.online ? ui.guild.signedIn(detail.name) : ui.guild.signedOut(detail.name))
    } else if (detail?.type === "left" || detail?.type === "expelled") {
      if (detail.self) tell(detail.type === "expelled" ? ui.guild.youExpelled(detail.reason) : ui.guild.youLeft)
      else tell((detail.type === "expelled" ? ui.guild.expelled : ui.guild.left)(detail.name, detail.reason))
    } else if (detail?.type === "broken") tell(ui.guild.broken)
    const guild = state.guild
    scene.setSelfGuild(guild?.name
      ? { guildName: guild.name, guildPosition: state.guildPositionOf(guild.members.get(state.characterId)), guildId: guild.id, emblem: guild.emblem }
      : undefined)
  })
  // Chat rooms: what happened to this character, and the rooms' signs over their owners (client/ui/chatroom.mjs).
  const roomSigns = new Set()
  state.on("chatRoom", detail => {
    if (detail?.type === "createFailed") tell(ui.chatRoom.createFailed[detail.result] ?? ui.chatRoom.createFailed[1])
    else if (detail?.type === "refused") tell(ui.chatRoom.refused[detail.result] ?? ui.chatRoom.refused[0])
    else if (detail?.type === "kicked") tell(ui.chatRoom.kicked)
    else if (detail?.type === "left") tell(ui.chatRoom.left)
    // The server tells a room's members nothing more of its sign (clif_dispchat sends to AREA_WOSC), so the sign of the
    // room this character is in is drawn from the room itself, over whoever owns it now.
    const own = state.chatRoom
    const signs = new Map([...state.chatRooms.values()].filter(room => room.kind !== 3 && room.id !== own?.id).map(room => [room.owner, room]))
    if (own) {
      const owner = own.members.find(member => member.owner)?.name
      const ownerId = owner === state.self.name ? state.accountId : [...state.entities.values()].find(entity => entity.kind === 0 && entity.name === owner)?.id
      if (ownerId !== undefined) signs.set(ownerId, { ...own, users: own.members.length })
    }
    for (const id of roomSigns) if (!signs.has(id)) scene.setSign(id, undefined)
    roomSigns.clear()
    for (const [id, room] of signs) {
      roomSigns.add(id)
      scene.setSign(id, { kind: "room", closed: room.kind === 0, text: ui.chatRoom.sign(room.title, room.users, room.limit) })
    }
  })
  // Vending: the shops' signs over their owners, the merchant's own among them, and what happened to its shop.
  const shopSigns = new Set()
  state.on("vending", detail => {
    if (detail?.type === "failed") tell(ui.vending.failed)
    else if (detail?.type === "buyFailed") tell(ui.vending.buyFailed[detail.result] ?? ui.vending.buyFailed[6])
    else if (detail?.type === "sold") {
      locale.prepareItems([detail.item.id]).then(() => tell(ui.vending.sold(itemDisplayName(locale.item(detail.item.id), detail.item), detail.amount, ui.shop.price(detail.zeny))))
      // The original client closes a shop that has sold everything (rAthena does it only for autotraders).
      if (detail.soldOut) {
        session.vendingClose()
        state.stopVending()
        tell(ui.vending.soldOut)
      }
    }
    const signs = new Map(state.shops)
    if (state.vending?.phase === "open") signs.set(state.accountId, state.vending.title)
    for (const id of shopSigns) if (!signs.has(id)) scene.setSign(id, undefined)
    shopSigns.clear()
    for (const [id, title] of signs) {
      shopSigns.add(id)
      scene.setSign(id, { kind: "shop", text: title })
    }
  })
  // Buying stores: signs over owners and chat feedback.
  const buyingSigns = new Set()
  state.on("buying", detail => {
    if (detail?.type === "failed") tell(ui.buying.failed)
    else if (detail?.type === "sellFailed") tell(ui.buying.sellFailed[detail.result] ?? ui.buying.sellFailed[1])
    else if (detail?.type === "sold") tell(ui.buying.soldNotice(detail.amount, ui.shop.price(detail.zeny)))
    else if (detail?.type === "bought") {
      locale.prepareItems([detail.id]).then(() => tell(ui.buying.boughtNotice(locale.item(detail.id).name, detail.amount, ui.shop.price(detail.zeny))))
    } else if (detail?.type === "closed") tell(ui.buying.closed)
    const signs = new Map(state.buyingShops)
    if (state.buying?.phase === "open") signs.set(state.accountId, state.buying.title)
    for (const id of buyingSigns) if (!signs.has(id)) scene.setSign(id, undefined)
    buyingSigns.clear()
    for (const [id, title] of signs) {
      buyingSigns.add(id)
      scene.setSign(id, { kind: "buying", text: title })
    }
  })
  state.on("searchStore", detail => {
    if (detail?.type === "pin") tell(ui.searchStore.pinNotice(detail.x, detail.y))
    else if (detail?.type === "failed") tell(ui.searchStore.failed[detail.reason] ?? ui.searchStore.failed[0])
  })
  state.on("shop", detail => {
    if (detail?.type === "cashResult") tell(detail.error === 0 ? ui.shop.buyResults[0] : ui.shop.cashFailed)
    else if (detail?.type === "mainCashResult") tell(detail.result === 0 ? ui.shop.buyResults[0] : ui.shop.cashFailed)
    else if (detail?.type === "marketResult") tell(detail.result === 0 ? ui.shop.buyResults[0] : ui.shop.marketFailed)
  })
  state.on("auction", detail => {
    if (detail?.type === "result") tell(ui.auction.results[detail.result] ?? ui.auction.results[2])
  })
  state.on("cart", detail => { if (detail?.type === "refused") tell(ui.cart.refused[detail.result] ?? ui.cart.refused[0]) })
  // The party booking board: what happened to this character's own entry.
  state.on("booking", detail => {
    const words = ui.booking
    if (detail?.type === "posted") tell(words.posted)
    else if (detail?.type === "postFailed") tell(words.postFailed[detail.result] ?? words.postFailed[1])
    else if (detail?.type === "takenDown") tell(words.takenDown)
    else if (detail?.type === "takeDownFailed") tell(words.takeDownFailed)
  })
  // Mail: what happened, told in the chat.
  state.on("mail", detail => {
    const words = ui.mail
    switch (detail?.type) {
      case "unread": if (!windows.mail.isOpen) tell(words.unread); break
      case "sent": tell(words.sent); break
      case "sendFailed": tell(words.sendFailed[detail.result] ?? words.sendFailed[1]); break
      case "noReceiver": tell(words.noReceiver); break
      case "writeRefused": tell(words.writeRefused); break
      case "attachFailed": tell(words.attachFailed[detail.result] ?? words.attachFailed[2]); break
      case "taken": tell(words.taken[detail.what]); break
      case "takeFailed": tell(words.takeFailed[detail.what]); break
      case "deleted": tell(words.deleted); break
      case "npcOnly": tell(words.npcOnly); break
    }
  })
  // A click on a sign over someone: the merchant's own shop, another's shop, or into a chat room (with its password
  // when it has one).
  scene.onSign = async id => {
    if (id === state.accountId && state.vending?.phase === "open") return windows.vending.open()
    if (id === state.accountId && state.buying?.phase === "open") return windows.buying.open()
    if (state.shops.has(id)) return session.vendingBrowse(id)
    if (state.buyingShops.has(id)) return session.buyingStoreBrowse(id)
    const room = state.chatRooms.get(id)
    if (!room || id === state.accountId || state.chatRoom) return
    if (room.kind !== 0) return session.chatRoomJoin(room.id, "")
    const password = await askText(ui.chatRoom.askPassword(room.title), { maxLength: 8, required: true, confirm: ui.chatRoom.join })
    if (password) session.chatRoomJoin(room.id, password)
  }
  state.on("quests", detail => {
    for (const objective of detail?.done ?? []) tell(ui.quests.huntDone(objective.monster, objective.max))
  })

  const onSessionEvent = event => {
    switch (event.type) {
      case "spectateArenas":
        spectatePanel?.setCounts(event.arenas)
        break
      case "error":
        if (watching) {
          leaveGame({ music: false })
          return fail(event.message)
        }
        // Losing the game is the first sign of a host that has closed. The music stays as it is until the
        // host has answered: the music of the sign-in screen is for a host that can be signed in to.
        leaveGame({ music: false })
        screens.showLogin(event.message, true)
        host.check({ sure: true }).then(answer => {
          if (answer === "here" && entering === undefined) titleMusic()
        })
        break
      case "status":
        screens.setStatus(event.message)
        break
      case "characters":
        screens.showCharacters(event.characters, event.canCreate, event.message, event.slots)
        break
      case "map":
        enterMap(event)
        break
      default:
        if (globalThis.atelierGearLinks?.hold(event, onSessionEvent)) break // Atelier: gear links, a chat message's item links read before the game applies it (addons/atelier/web/gear-links.mjs).
        state.apply(event)
        // What is said in a chat room is the room's, shown in its window and not over heads (client/ui/chatroom.mjs).
        if (!(event.type === "chat" && state.chatRoom)) scene.handle(event)
        controls.handle(event)
        narrate(event)
        if (event.type === "equipResult" && event.ok) audio.play(uiSounds.equip, { volume: 0.8 })
        if (event.type === "unequipResult" && event.ok) audio.play(uiSounds.unequip, { volume: 0.8 })
        if (event.type === "entity") {
          if (event.kind !== 0 && !event.name) session.askName(event.id)
          else if (event.kind === 0 && event.id !== state.accountId) queuePlayerName(event.id)
        }
    }
  }
  // A viewer of a spectator link has no character: the host's hidden camera plays for it (server/spectate.mjs).
  const session = watching ? new WatchSession(onSessionEvent, { invite }) : new GameSession(loginCodec, onSessionEvent, { comboGate })
  let spectatePanel

  // The host that served this page may close while the page stays open (client/host-watch.mjs). Then there
  // is nothing to sign in to: the page says so and makes no sound, until the host answers again.
  const host = createHostWatch({
    ask: () => askHost(invite),
    idle: () => session.idle,
    onChange(answer) {
      if (answer === "here") {
        screens.showLogin(ui.host.back)
        titleMusic()
        return
      }
      session.close()
      leaveGame()
      screens.showClosed(answer)
    },
  })
  function titleMusic() {
    if (host.state === "here") audio.music(locale.titleMusic)
    else audio.stopMusic()
  }

  const preferenceSync = createPreferenceSync({ invite, onAuthenticated: ticket => { worldApi.authenticate(ticket); if(ticket && windows.world?.isOpen)windows.world.refresh() }, whisper: (name, text) => { if (!state.npc) session.whisper(name, text) } })
  addEventListener("pagehide", () => preferenceSync.flush())

  async function enterMap(event) {
    const token = (entering = Symbol())
    const sameMap = !boot.hidden ? false : scene.map !== undefined && scene.map === event.map.replace(/[.]gat$/i, "")
    state.accountId = session.accountId
    worldApi.request("quests").then(value => locale.addWorldQuests(value)).catch(() => {})
    state.characterId = session.characterId ?? 0
    scene.costumes.start()
    state.apply({ type: "changeMap", map: event.map })
    state.position = event.position
    controls.reset()
    audio.music(locale.music(state.map))
    if (sameMap) {
      // A warp inside the map that is already on screen: nothing to load.
      scene.warp(event.position)
      hud.renderLocation()
      return
    }
    // The first map is waited for behind the loading screen. A change of map usually takes a moment, and
    // a loading screen flashing up for it is worse than the last picture standing still, so from then on
    // the screen only comes up when the map is slow in coming.
    let said = ui.loading
    const cover = () => {
      if (entering !== token) return
      boot.hidden = false
      boot.textContent = said
      if (document.documentElement.dataset.skin === "on") {
        pickLoadingArt(assets).then(url => {
          if (url && entering === token) boot.style.setProperty("--skin-loading-art", `url("${url}")`)
        }).catch(() => {})
      } else {
        boot.style.removeProperty("--skin-loading-art")
      }
    }
    const slow = scene.map === undefined || !boot.hidden ? (cover(), undefined) : setTimeout(cover, loadingScreenAfterMs)
    screens.hide()
    windows.npc?.close()
    try {
      await scene.enter({
        map: state.map, position: event.position, character, accountId: session.accountId,
        progress: message => {
          said = message
          if (entering === token && !boot.hidden) boot.textContent = message
        },
      })
    } catch (error) {
      clearTimeout(slow)
      console.error(error)
      if (entering !== token) return
      session.close()
      leaveGame()
      screens.showLogin(`${ui.errors.mapFailed} ${error.message}`, true)
      return
    }
    clearTimeout(slow)
    if (entering !== token) return
    boot.hidden = true
    hud.show()
    canvas.focus()
    showOwnGear()
    showVitals()
    askedPlayerNames.clear()
    playerNameQueue.length = 0
    for (const entity of state.entities.values()) {
      if (entity.kind === 0 && entity.id !== state.accountId) queuePlayerName(entity.id)
    }
    scene.setParty(state.party)
    askPartyVitals()
    askLeveling()
    if (!watching) preferenceSync.start(session.accountId, { characterId: session.characterId })
  }

  function leaveGame({ music = true } = {}) {
    preferenceSync.stop()
    scene.costumes.stop()
    assets.invalidateGenerated()
    worldNavigation?.stop()
    entering = undefined
    scene.stop()
    scene.map = undefined
    controls?.reset()
    hud?.hide()
    askedPlayerNames.clear()
    playerNameQueue.length = 0
    clearInterval(playerNameTimer)
    playerNameTimer = 0
    noPartyVitals = false
    partyVitalsAskedAt = -Infinity
    noBgAnnounce = false
    bgAnnounceAskedAt = -Infinity
    noLeveling = false
    levelingAskedAt = -Infinity
    lastPartyMemberCount = 0
    guildListed = false
    friendsListedAt = -Infinity
    scene.setSelfGuild(undefined)
    for (const request of requests.splice(0)) request.dismiss()
    state.reset()
    for (const window of Object.values(windows)) window.close()
    cardWindow.close()
    boot.hidden = true
    if (music) titleMusic()
  }

  screens = createScreens(uiRoot, {
    jobName: id => locale.jobName(id),
    mapName: map => locale.mapName(map),
    portrait: (canvas, entry, direction = 0) => drawPortrait(canvas, { assets, locale, look: lookOf(entry, entry.sex), direction }).catch(error => console.warn(error)),
    art: (file, className) => interfaceArt(assets, file, className),
    onLogin(username, password) {
      screens.busy(ui.login.connecting)
      try {
        session.connect(invite, username, password)
      } catch (error) {
        screens.showLogin(error.message, true)
      }
    },
    onRegister(name, password, sex) {
      screens.busy(ui.register.connecting)
      try {
        session.connect(invite, name, password, { register: sex })
      } catch (error) {
        screens.showLogin(error.message, true)
      }
    },
    onSelect(entry) {
      character = entry
      tracking.use(entry.name)
      state.reset(session.accountId)
      state.chooseCharacter(entry)
    expTracker.reset(state.self)
      session.select(entry.slot)
    },
    onCreate(name, look) {
      try {
        session.create(name, look)
        screens.setStatus(ui.characters.creating)
      } catch (error) {
        screens.setStatus(error.message, true)
      }
    },
    onDeleteReserve(entry) {
      session.deleteReserve(entry.id)
    },
    onDeleteAccept(entry, birthdate) {
      session.deleteAccept(entry.id, birthdate)
    },
    onDeleteCancel(entry) {
      session.deleteCancel(entry.id)
    },
    onDisconnect() {
      session.close()
      leaveGame()
      screens.showLogin()
    },
    onRetry() {
      const before = host.state
      screens.closedBusy(ui.host.checking)
      host.check().then(answer => {
        if (answer === "here") return
        screens.showClosed(answer, answer !== before ? "" : answer === "refused" ? ui.host.stillRefused : ui.host.still)
      })
    },
  })

  // ---- what items do ----

  async function offerItem(item) {
    const trade = state.trade
    if (trade?.phase !== "open" || trade.mine.locked || item.equipped) return
    await locale.prepareItems([item.id])
    const amount = await askAmount(ui.inventory.offerHow(nameOf(item.id)), item.count)
    if (!amount) return
    state.offerToTrade(item.index, amount)
    session.tradeAdd(item.index, amount)
  }

  async function dropItem(item) {
    if (item.equipped) return
    await locale.prepareItems([item.id])
    const amount = await askAmount(ui.inventory.dropHow(nameOf(item.id)), item.count, { initial: 1 })
    if (amount) session.drop(item.index, amount)
  }

  // ---- the cart ----

  async function putInCart(item) {
    if (!item || item.equipped || !state.cart) return
    await locale.prepareItems([item.id])
    const amount = item.count > 1 ? await askAmount(ui.cart.putHow(nameOf(item.id)), item.count) : 1
    if (amount && state.cart) session.cartPut(item.index, amount)
  }

  async function takeFromCart(carted) {
    if (!carted || !state.cart) return
    await locale.prepareItems([carted.id])
    const amount = carted.count > 1 ? await askAmount(ui.cart.takeHow(nameOf(carted.id)), carted.count) : 1
    if (amount && state.cart) session.cartTake(carted.index, amount)
  }

  // ---- mail ----

  async function attachToMail(item) {
    if (!item || item.equipped || !windows.mail.writing) return
    await locale.prepareItems([item.id])
    const amount = item.count > 1 ? await askAmount(ui.mail.attachHow(nameOf(item.id)), item.count) : 1
    if (amount && windows.mail.writing) session.mailAttach(item.index, amount)
  }

  // ---- storage ----

  async function takeFromStorage(stored) {
    if (tidying || !stored) return
    await locale.prepareItems([stored.id])
    const amount = stored.count > 1 ? await askAmount(ui.storage.takeHow(nameOf(stored.id)), stored.count) : 1
    if (amount && state.storage) session.storageTake(stored.index, amount)
  }

  async function storeItem(item) {
    if (tidying || !item || item.equipped || !state.storage) return
    await locale.prepareItems([item.id])
    const amount = item.count > 1 ? await askAmount(ui.storage.storeHow(nameOf(item.id)), item.count) : 1
    if (amount && state.storage) session.storagePut(item.index, amount)
  }

  async function storeFromCart(carted) {
    if (tidying || !carted || !state.storage || !state.cart) return
    await locale.prepareItems([carted.id])
    const amount = carted.count > 1 ? await askAmount(ui.storage.storeHow(nameOf(carted.id)), carted.count) : 1
    if (amount && state.storage && state.cart) session.cartToStorage(carted.index, amount)
  }

  async function takeStorageToCart(stored) {
    if (tidying || !stored || !state.storage || !state.cart) return
    await locale.prepareItems([stored.id])
    const amount = stored.count > 1 ? await askAmount(ui.cart.putHow(nameOf(stored.id)), stored.count) : 1
    if (amount && state.storage && state.cart) session.storageToCart(stored.index, amount)
  }

  // Carries everything from the later storages into the earlier ones; pressed again, it stops.
  async function tidyAll() {
    if (tidying) {
      tidying.stop = true
      return
    }
    const run = (tidying = { stop: false })
    const { tidying: words } = ui.storage
    windows.storage.setBusy(words.start)
    try {
      const result = await tidyStorages({
        state, session, count: locale.storages, prepare: ids => locale.prepareItems(ids),
        weightOf: id => Math.round((locale.item(id).weight ?? 0) * 10), stopped: () => run.stop,
        onProgress: step => windows.storage.setBusy(words.step(step.from, step.to, step.moved)),
      })
      tell(result.reason === "bag" ? words.bag(result.moved) : result.reason === "full" ? words.full(result.moved) : words.done(result.moved))
    } catch (error) {
      tell(error instanceof TidyStopped ? words.stopped : words.failed(error.message))
    } finally {
      tidying = undefined
      windows.storage.setBusy("")
      // The result is in the first storage, so that is the one to show.
      windows.storage.show(1)
    }
  }

  function startCompound(card) {
    if (!card || card.kind !== cardKind) return
    state.startCardCompound(card.index)
    session.cardTargets(card.index)
  }

  function compoundDirect(card, equip) {
    if (!card || !equip || card.kind !== cardKind || equip.equipped) return
    session.cardCompound(card.index, equip.index)
  }

  function inspectItem(info, item) {
    windows.inspect?.show(info, item)
  }

  function activateItem(item) {
    if (state.trade?.phase === "open") return offerItem(item)
    if (state.storage) return storeItem(item)
    if (state.cart && windows.cart.isOpen && !item.equipped) return putInCart(item)
    if (windows.mail.writing && !item.equipped) return attachToMail(item)
    if (reviveTokenIds.has(item.id)) {
      if (state.self.dead) session.autoRevive()
      return
    }
    if (item.kind === cardKind) return startCompound(item)
    if (item.equipped) session.unequip(item.index)
    else if (usable.has(item.kind)) session.use(item.index)
    else if (item.kind === petArmorKind) session.equip(item.index, 0)
    else if (gear.has(item.kind) && wearLocation(item, locale.item(item.id))) session.equip(item.index, wearLocation(item, locale.item(item.id)))
  }

  function firstEmptyHotkey() {
    const slot = state.hotkeys.findIndex(key => !key)
    return slot < 0 ? 0 : slot
  }

  function itemMenu(item, x, y) {
    const info = locale.item(item.id)
    const action = reviveTokenIds.has(item.id)
      ? (state.self.dead ? ui.inventory.use : undefined)
      : item.kind === cardKind ? ui.inventory.compound : item.equipped ? ui.inventory.unequip : usable.has(item.kind) ? ui.inventory.use : item.kind === petArmorKind || (gear.has(item.kind) && wearLocation(item, info)) ? ui.inventory.equip : undefined
    openMenu(x, y, [
      { label: ui.inventory.inspect, action: () => inspectItem(info, item) },
      action && { label: action, action: () => activateItem(item) },
      (usable.has(item.kind) || gear.has(item.kind)) && {
        label: ui.inventory.toBar, action: () => {
          const slot = firstEmptyHotkey()
          state.setHotkey(slot, { skill: false, id: item.id })
          session.setHotkey(0, slot, { skill: false, id: item.id })
        },
      },
      state.trade?.phase === "open" && !item.equipped && { label: ui.inventory.offer, action: () => offerItem(item) },
      state.storage && !item.equipped && { label: ui.storage.store, action: () => storeItem(item) },
      state.cart && !item.equipped && { label: ui.cart.put, action: () => putInCart(item) },
      windows.mail.writing && !item.equipped && { label: ui.mail.attach, action: () => attachToMail(item) },
      // The original client's favorites tab (CZ_INVENTORY_TAB): an item moves there and back.
      !item.equipped && { label: item.favorite ? ui.inventory.unfavorite : ui.inventory.favorite, action: () => session.setFavorite(item.index, !item.favorite) },
      !item.equipped && { label: ui.inventory.drop, danger: true, action: () => dropItem(item) },
    ], itemDisplayName(info, item))
  }

  // A skill bar slot: a skill is aimed (or used at once on oneself), an item used or worn.
  async function useHotkey(key) {
    if (state.self.dead) return
    if (key.skill) {
      const known = state.skills.get(key.id)
      if (!known?.level) return tell(ui.skills.failed(locale.skill(key.id).name))
      controls.aim({ id: key.id, level: Math.min(known.level, key.count || known.level), kind: known.kind, range: known.range, name: locale.skill(key.id).name })
      return
    }
    await locale.prepareItems([key.id])
    const item = [...state.items.values()].find(entry => entry.id === key.id && !entry.equipped)
      ?? [...state.items.values()].find(entry => entry.id === key.id)
    if (!item) return tell(ui.skillbar.missing(nameOf(key.id)))
    if (usable.has(item.kind)) session.use(item.index)
    else if (item.equipped) session.unequip(item.index)
    else if (gear.has(item.kind)) session.equip(item.index, wearLocation(item, locale.item(item.id)))
  }

  // A right click in the world.
  function worldMenu(target, x, y) {
    if (target.kind === "item") return openMenu(x, y, [{ label: ui.world.pickUp, action: () => controls.take(target.item) }], target.item.name)
    if (target.kind !== "actor") return
    const { actor } = target
    const name = actor.name.split("#")[0]
    if (actor.kind === "npc") return openMenu(x, y, [{ label: ui.party.talk(name), action: () => controls.talk(actor.id) }], name)
    if (!actor.dead && (actor.kind === "monster" || (actor.kind === "player" && !actor.self && state.isEnemy(actor.id)))) {
      const homun = state.homunculus
      return openMenu(x, y, [
        { label: ui.world.attack(name), action: () => controls.attack(actor) },
        actor.kind === "monster" && homun?.gid && !homun.vaporized && homun.alive !== false && {
          label: ui.homunculus.attack(name), action: () => session.homunAttack(homun.gid, actor.id, true),
        },
        actor.kind === "monster" && state.mercenary?.gid && {
          label: ui.mercenary.attack(name), action: () => session.homunAttack(state.mercenary.gid, actor.id, true),
        },
        actor.kind === "player" && { label: ui.inspectEquip.view, action: () => session.inspectEquipment(actor.id) },
      ], name)
    }
    // The player's own mercenary: its window, calling it back and letting it go.
    if (actor.kind === "mercenary" && state.mercenary?.gid === actor.id) {
      return openMenu(x, y, [
        { label: ui.windows.mercenary, action: () => windows.mercenary.open() },
        { label: ui.mercenary.follow, action: () => session.homunFollow(actor.id) },
      ], name)
    }
    // The player's own pet: the original client's pet menu.
    if (actor.kind === "pet" && state.pet?.gid === actor.id) {
      return openMenu(x, y, [
        { label: ui.windows.pet, action: () => windows.pet.open() },
        { label: ui.pet.feed, action: () => session.petFeed() },
        { label: ui.pet.perform, action: () => session.petPerform() },
        state.pet.accessory && { label: ui.pet.unequip, action: () => session.petUnequip() },
        { label: ui.pet.returnEgg, action: () => session.petReturn() },
      ], name)
    }
    // On the character itself: sitting, which has a key on a keyboard and nothing else on a phone.
    if (actor.self) {
      if (state.self.dead) return
      return openMenu(x, y, [{ label: state.self.sitting ? ui.world.standUp : ui.world.sitDown, action: () => session.sit(!state.self.sitting) }], state.self.name)
    }
    if (actor.kind !== "player") return
    const entity = state.entities.get(actor.id)
    const partyLeader = !state.party || state.party.members.get(state.accountId)?.leader
    const guild = state.guild
    // Adoption: rAthena's pc_try_adopt wants a married asker of level 70 or more and a Novice or first job
    // in the asker's party; the server checks the rest (marriage, rings) and says why it refuses.
    const adoptable = state.party?.members.has(actor.id) && (state.self.level ?? 0) >= 70 && (entity?.job ?? actor.look?.job) <= 6
    openMenu(x, y, [
      { label: ui.world.whisper(name), action: () => hud.whisperTo(name) },
      { label: ui.inspectEquip.view, action: () => session.inspectEquipment(actor.id) },
      !state.trade && {
        label: ui.trade.request(name), action: () => {
          state.requestTrade({ name, level: entity?.level ?? "?" })
          session.tradeRequest(actor.id)
        },
      },
      partyLeader && !state.party?.members.has(actor.id) && {
        label: ui.party.invitePlayer(name), action: () => {
          if (!state.party) return tell(ui.party.none)
          session.partyInvite(name)
        },
      },
      // A guild's master, or a member whose position may invite (the 0x01 right), asks a player from outside it.
      guild && (guild.master || guild.mode & 0x01) && !actor.guildId && {
        label: ui.guild.invitePlayer(name), action: () => session.guildInvite(name),
      },
      guild?.master && actor.guildId && actor.guildId !== guild.id && { label: ui.guild.allyPlayer(name), action: () => session.guildAlly(actor.id) },
      guild?.master && actor.guildId && actor.guildId !== guild.id && { label: ui.guild.opposePlayer(name), action: () => session.guildOppose(actor.id) },
      // pc_try_adopt refuses without a word when a parent's Wedding Ring (2634 or 2635) is not worn.
      adoptable && { label: ui.adoption.adopt(name), action: () => {
        const ring = [...state.items.values()].some(item => (item.id === 2634 || item.id === 2635) && item.equipped)
        if (ring) session.adoptRequest(actor.id)
        else tell(ui.adoption.ring)
      } },
      ![...state.friends.values()].some(entry => entry.name === name) && {
        label: ui.friends.addPlayer(name), action: () => {
          session.friendAdd(name)
          tell(ui.friends.asked(name))
        },
      },
    ], name)
  }

  const expTracker = createExpTracker()
  let lastMusicVolume = defaultVolumes.music
  let lastEffectsVolume = defaultVolumes.effects

  function handleSlashCommand(raw) {
    const cmd = raw.trim().toLowerCase()
    if (cmd === "/sit") {
      if (!state.self.dead) session.sit(true)
      return true
    }
    if (cmd === "/stand") {
      if (!state.self.dead) session.sit(false)
      return true
    }
    if (cmd === "/memo") {
      session.rememberWarp()
      return true
    }
    if (cmd === "/where") {
      const pos = scene.selfCell ? { x: Math.round(scene.selfCell.x), y: Math.round(scene.selfCell.y) } : state.position
      tell(`${locale.mapName(state.map)} (${state.map} ${pos.x}, ${pos.y})`)
      return true
    }
    if (cmd === "/clear") {
      hud.clearChat()
      return true
    }
    if (cmd === "/guide") {
      windows.leveling.open()
      return true
    }
    // The original client's battle mode: Q to O and A to L press the skill bar's third and fourth rows
    // (client/keys.mjs). Bifrost also takes /bm.
    if (cmd === "/battlemode" || cmd === "/bm") {
      tell(keys.setBattleMode(!keys.battleMode) ? ui.notices.battleModeOn : ui.notices.battleModeOff)
      return true
    }
    // The original client's /bangbang and /bingbing turn the character one step one way or the other where it
    // stands (CZ_CHANGE_DIRECTION2), with the head facing straight ahead.
    if (cmd === "/bangbang" || cmd === "/bingbing") {
      const self = scene.actors.get(state.accountId)
      if (!self || state.self.dead) return true
      const facing = (spriteDirection(self.direction) + (cmd === "/bangbang" ? 1 : 7)) % 8
      session.turn(facing, 0)
      scene.handle({ type: "turn", id: state.accountId, direction: facing })
      return true
    }
    // The original client's /doridori shakes the head left and right where the character stands. Sitting, it
    // asks rAthena for the head-shaking recovery bonus, which only a Super Novice, or a resting Taekwon, Star
    // Gladiator or Soul Linker, gets (clif_parse_NoviceDoriDori).
    if (cmd === "/doridori") {
      const self = scene.actors.get(state.accountId)
      if (!self || state.self.dead) return true
      const facing = spriteDirection(self.direction)
      doriHead = doriHead === 1 ? 2 : 1
      // rAthena tells only the others (clif_changed_dir, AREA_WOS), so the head turns here too.
      session.turn(facing, doriHead)
      self.headDir = doriHead
      setTimeout(() => {
        session.turn(facing, 0)
        if (!self.path) self.headDir = 0
      }, 250)
      if (state.self.sitting) session.doridori()
      return true
    }
    // Bifrost's own command for the World Map, beside its key.
    if (cmd === "/worldmap") {
      windows.worldmap.toggle()
      return true
    }
    if (cmd === "/fog") {
      // The original client's switch for the map's fog.
      scene.showFog(scene.fogShown === false)
      tell(scene.fogShown ? ui.fog.on : ui.fog.off)
      return true
    }
    if (cmd === "/eq" || cmd === "/equip") {
      session.setShowEquip(!state.showEquip)
      return true
    }
    if (cmd === "/bgm") {
      const cur = audio.volumes.music
      if (cur > 0) {
        lastMusicVolume = cur
        audio.set("music", 0)
        tell("BGM muted (/bgm to restore).")
      } else {
        audio.set("music", lastMusicVolume || defaultVolumes.music)
        tell("BGM enabled.")
      }
      return true
    }
    if (cmd === "/sound") {
      const cur = audio.volumes.effects
      if (cur > 0) {
        lastEffectsVolume = cur
        audio.set("effects", 0)
        tell("Sound effects muted (/sound to restore).")
      } else {
        audio.set("effects", lastEffectsVolume || defaultVolumes.effects)
        tell("Sound effects enabled.")
      }
      return true
    }
    if (cmd === "/effect" || cmd === "/effects") {
      const cur = display.settings.effects ?? "full"
      const next = effectModes[(effectModes.indexOf(cur) + 1) % effectModes.length]
      display.set("effects", next)
      tell(`Effects clarity set to ${ui.display.effectChoices[next] ?? next}.`)
      return true
    }
    if (cmd === "/ns" || cmd === "/noshift") {
      const on = controls.setNoShift(!controls.noShift)
      tell(on ? "No-shift (/ns) enabled: supportive skills can quick-cast onto locked enemies." : "No-shift (/ns) disabled.")
      return true
    }
    if (cmd === "/exp" || cmd === "/exp reset") {
      if (cmd === "/exp reset") {
        expTracker.reset(state.self)
        tell("Session EXP tracker reset.")
      } else {
        tell(expTracker.summary())
      }
      return true
    }
    return originalCommand(raw)
  }

  // The original client's chat commands for parties, guilds, friends and whispers, and a few of Bifrost's own
  // (/friend, /guildinvite, /savechat, /help). A command that needs a name and has none says how it is typed.
  function originalCommand(raw) {
    const typed = parseSlash(raw)
    if (!typed) return emotionLine(raw)
    const { command, argument: name } = typed
    const needs = usage => {
      if (name) return true
      tell(ui.commands.usage(usage))
      return false
    }
    switch (command) {
      // The original client's ranking commands, each opening the Ranking window on its ranking.
      case "blacksmith":
      case "alchemist":
      case "taekwon":
      case "pk":
        windows.ranking.show(command)
        return true
      case "who":
        session.userCount()
        return true
      case "organize":
        if (needs("/organize and the party's name")) session.partyCreate(name)
        return true
      case "invite":
        if (needs("/invite and a character's name")) session.partyInvite(name)
        return true
      case "leave":
        if (state.party) session.partyLeave()
        else if (character?.name) session.say(character.name, "@leave")
        else tell(ui.party.none)
        return true
      case "duel":
        if (character?.name) session.say(character.name, "@duel")
        return true
      case "duelinvite":
        if (needs("/duelinvite and a character's name") && character?.name) session.say(character.name, `@invite ${name}`)
        return true
      case "accept":
        if (character?.name) session.say(character.name, "@accept")
        return true
      case "reject":
        if (character?.name) session.say(character.name, "@reject")
        return true
      case "duelleave":
        if (character?.name) session.say(character.name, "@leave")
        return true
      case "expel": {
        if (!needs("/expel and a party member's name")) return true
        const member = [...(state.party?.members.values() ?? [])].find(entry => entry.name.toLowerCase() === name.toLowerCase())
        if (member) session.partyExpel(member.accountId, member.name)
        else tell(state.party ? ui.chat.whisperFailed[1](name) : ui.party.none)
        return true
      }
      case "guild":
        if (!name) windows.guild.open()
        else if (state.guild) tell(ui.guild.createFailed[1])
        else session.guildCreate(name)
        return true
      case "guildinvite":
        if (!needs("/guildinvite and a character's name")) return true
        if (state.guild) session.guildInvite(name)
        else tell(ui.guild.none)
        return true
      case "breakguild":
        if (!needs("/breakguild and your guild's name")) return true
        if (state.guild) session.guildBreak(name)
        else tell(ui.guild.none)
        return true
      case "emblem": {
        const hidden = document.documentElement.dataset.emblems !== "off"
        document.documentElement.dataset.emblems = hidden ? "off" : "on"
        try { localStorage.setItem("bifrost.emblems", hidden ? "off" : "on") } catch { /* private mode */ }
        tell(hidden ? ui.commands.emblemsOff : ui.commands.emblemsOn)
        return true
      }
      case "friend":
        if (needs("/friend and a character's name")) {
          session.friendAdd(name)
          tell(ui.friends.asked(name))
        }
        return true
      case "ex":
        if (!name) session.whisperBlockList()
        else {
          lastBlocked = name
          session.whisperBlock(name, false)
        }
        return true
      case "in":
        if (needs("/in and a character's name")) {
          lastBlocked = name
          session.whisperBlock(name, true)
        }
        return true
      case "exall":
        session.whisperBlockAll(false)
        return true
      case "inall":
        session.whisperBlockAll(true)
        return true
      case "savechat": {
        const lines = state.chat.map(entry => `[${new Date(entry.time).toLocaleTimeString()}] ${entry.from ? `${entry.from}: ` : entry.to ? `> ${entry.to}: ` : ""}${entry.text}`)
        const link = Object.assign(document.createElement("a"), {
          href: URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain" })),
          download: `chat-${state.self.name || "bifrost"}-${new Date().toISOString().slice(0, 10)}.txt`,
        })
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
        tell(ui.commands.chatSaved)
        return true
      }
      case "help":
      case "?":
        tell(ui.commands.help)
        return true
      case "emotion":
        windows.emotions.open()
        return true
      case "chat":
        windows.chatroom.open()
        return true
      case "mail":
        windows.mail.open()
        return true
      case "booking":
        windows.booking.open()
        return true
      case "cashshop":
        session.mainCashShopOpen()
        session.mainCashShopList()
        return true
      case "weather": {
        const next = !display.settings.weather
        display.set("weather", next)
        tell(next ? ui.weather.on : ui.weather.off)
        return true
      }
      case "q":
        if (state.chatRoom) session.chatRoomLeave()
        else tell(ui.chatRoom.none)
        return true
      case "loginout":
      case "monsterhp":
      case "notrade":
      case "showname":
        tell(ui.commands[command](toggles.flip(command)))
        return true
      default:
        return emotionLine(raw)
    }
  }

  // /!, /ok, /lv2 and the rest: a face over the character's head. False for a line that is no emotion.
  function emotionLine(raw) {
    const emotion = emotionCommand(raw)
    if (emotion === undefined) return false
    showEmotion(emotion)
    return true
  }

  // Shows an emotion, at most one a second as the server takes them (client/emotions.mjs).
  let emotedAt = -Infinity
  function showEmotion(id) {
    if (performance.now() - emotedAt < emotionPauseMs) return
    emotedAt = performance.now()
    session.emote(id)
  }

  // A muted character's manners are below 0, the minutes left (rAthena's SC_NOCHAT). The server drops what
  // they say without a word, so the client says why.
  function unmuted() {
    const manner = state.self.derived.manner ?? 0
    if (manner >= 0) return true
    tell(ui.manner.cannotChat(-manner))
    return false
  }

  const worldNavigation = createWorldNavigation({ state, api: worldApi, walk: point => controls.walkTo(point), mark: point => scene.markCell(point), notify: tell })
  const questTracker = createQuestTracker({ state, locale, tracking, onOpen: id => windows.quests.show(id) })
  hud = createHud(uiRoot, {
    state, locale, assets, windows, scene, questTracker, expTracker, onCancelAim: () => controls?.cancelAim(),
    // @commands too: rAthena's SC_NOCHAT takes battle_config.manner_system as its first value, whose
    // MANNER_NOCOMMAND bit (on by default) makes is_atcommand drop them.
    onChat: text => unmuted() && session.say(state.self.name, text),
    onPartyChat: text => unmuted() && session.partySay(state.self.name, text),
    onGuildChat: text => unmuted() && session.guildSay(state.self.name, text),
    onChannelChat: (target, text) => session.channelSay(target, text),
    onWhisper: sendWhisper,
    onWalk: (x, y) => { controls.reset(); controls.walkTo({ x, y }) },
    onSlash: handleSlashCommand,
    onProgressDone: () => session.progressDone(),
    onTargetClick: id => controls?.selectActor(id),
    onItemLink: (id, piece) => cardWindow.open(id, piece), // Atelier: gear links, the linked piece's refine and cards shown too.
    onTouchAction: {
      attack: () => controls?.attackNearest(),
      loot: () => controls?.lootNearest(),
      sit: () => controls?.toggleSit(),
      camera: () => controls?.resetCamera(),
    },
  })
  const skillbar = createSkillbar({
    state, locale, assets, session, keys, onUse: key => useHotkey(key), onNotice: tell,
    pointedSkill: () => windows.skills?.pointedSkill(),
  })
  hud.root.append(skillbar.root)
  Object.assign(windows, {
    world: createWorldWindow({ state, session, locale, assets, api: worldApi, costumes: scene.costumes, selfLook: () => scene.selfLook, navigation: worldNavigation, onNotice: tell }),
    inventory: createInventory({
      state, locale, assets, onActivate: activateItem, onMenu: itemMenu, onInspect: inspectItem,
      onCompoundDrop: (cardIndex, equipIndex) => compoundDirect(state.items.get(cardIndex), state.items.get(equipIndex)),
    }),
    equipment: createEquipment({
      state, locale, assets, session, onInspect: inspectItem, onNotice: tell,
      drawSelf: canvas => {
        const look = scene.selfLook ?? (character && lookOf(character, character.sex))
        if (look) drawPortrait(canvas, { assets, locale, look, costume: scene.costumes.current(state.characterId) }).catch(error => console.warn(error))
      },
    }),
    status: createStatus({ state, session, locale }),
    skills: createSkills({
      state, locale, assets, session, onUse: skill => { controls.aim(skill); canvas.focus() }, onShortcut: skill => skillbar.put(skill), onAskGates: askSkillGates,
    }),
    quests: createQuests({ state, locale, session, tracking, assets }),
    party: createParty({ state, locale, session, assets, onWhisper: name => hud.whisperTo(name), onNotice: tell, onBooking: () => windows.booking.open(), onSelectMember: id => controls?.selectActor(id) }),
    guild: createGuild({ state, locale, session, assets, emblems, onWhisper: name => hud.whisperTo(name), onNotice: tell }),
    battleground: createBattleground({ state, session, invite, onNotice: tell, spectating: Boolean(watching) }),
    leveling: createLeveling({ state, locale }),
    npc: createNpcWindow({ state, session, locale, assets }),
    shop: createShop({ state, locale, assets, session, onInspect: inspectItem }),
    trade: createTrade({ state, locale, assets, session, onOffer: offerItem, onInspect: inspectItem }),
    inspect: createInspectWindow({ state, locale, assets, onCompoundCard: startCompound, onCompoundDirect: compoundDirect }),
    compound: createCardCompoundWindow({ state, locale, assets, session, onInspect: inspectItem }),
    identify: createIdentifyWindow({ state, locale, assets, session }),
    warp: createWarpWindow({ state, locale, session }),
    death: createDeathWindow({ state, session, locale, assets }),
    options: createOptions({ audio, display, keys, skins }),
    emotions: createEmotions({ assets, keys, onEmote: showEmotion }),
    chatroom: createChatRoom({ state, session }),
    cart: createCart({
      state, locale, assets,
      onTake: carted => takeFromCart(carted),
      onPut: index => putInCart(state.items.get(index)),
      onTakeFromStorage: index => takeStorageToCart(state.storage?.items.get(index)),
      onInspect: inspectItem,
    }),
    crafting: createCrafting({ state, locale, assets, session, onNotice: tell }),
    homunculus: createHomunculus({
      state, session, locale, assets, onNotice: tell,
      onCastSkill: sk => { controls.aim({ ...sk, id: sk.id, level: sk.level, kind: sk.kind }); canvas.focus() },
    }),
    pet: createPet({ state, session, locale }),
    ranking: createRanking({ session }),
    worldmap: createWorldMap({ state, locale, assets }),
    mercenary: createMercenary({
      state, session, locale, assets,
      onCastSkill: skill => { controls.aim({ ...skill, name: locale.skill(skill.id)?.name || skill.name }); canvas.focus() },
    }),
    equipInspect: createEquipInspect({ state, locale, assets, onInspect: inspectItem }),
    sense: createSense({ state, locale }),
    vending: createVending({ state, locale, assets, session, onInspect: inspectItem }),
    shopbrowse: createShopBrowser({ state, locale, assets, session, onInspect: inspectItem }),
    buying: createBuyingStore({ state, locale, assets, session, onInspect: inspectItem }),
    buyingbrowse: createBuyingBrowser({ state, locale, assets, session, onInspect: inspectItem }),
    searchstore: createSearchStore({ state, locale, assets, session, worldApi, onInspect: inspectItem }),
    auction: createAuction({ state, locale, assets, session, onInspect: inspectItem }),
    mail: createMail({ state, locale, assets, session, onAttach: index => attachToMail(state.items.get(index)), onInspect: inspectItem }),
    booking: createBooking({ state, locale, session, onWhisper: name => hud.whisperTo(name) }),
    storage: createStorage({
      state, locale, assets, session, onTake: takeFromStorage, onStore: index => storeItem(state.items.get(index)),
      onStoreFromCart: index => storeFromCart(state.cart?.items.get(index)),
      onTidy: tidyAll, onInspect: inspectItem, onNotice: tell,
    }),
  })
  state.on("self", () => expTracker.observe(state.self))
  // An item dragged from the storage or the cart onto the bag is taken out.
  windows.inventory.root.addEventListener("dragover", event => {
    if (["stored", "carted"].includes(readDrag(event)?.kind)) event.preventDefault()
  })
  windows.inventory.root.addEventListener("drop", event => {
    const payload = readDrag(event)
    if (payload?.kind === "stored") takeFromStorage(state.storage?.items.get(payload.index))
    else if (payload?.kind === "carted") takeFromCart(state.cart?.items.get(payload.index))
    else return
    event.preventDefault()
  })
  controls = createControls({
    canvas, scene, session, state, keys, onHint: text => hud.setHint(text), onContext: worldMenu, onDropItem: dropItem,
  })
  // The windows that have a key say which in their title bar and on their button.
  // The guide opens only when the host has it on; otherwise its key and /guide say so.
  const openGuide = windows.leveling.open
  windows.leveling.open = () => (state.leveling?.guide ? openGuide() : tell(ui.leveling.off))
  // Rested EXP is told in the chat as it begins (at sign-in) and as it runs out.
  state.on("leveling", change => {
    if (!change) return
    const { before, after } = change
    if (!after.guide) windows.leveling.close()
    const pool = after.rested?.pool ?? 0
    if (!before && pool > 0) tell(ui.leveling.rested.start(pool.toLocaleString("en-US")))
    else if (before?.rested?.pool > 0 && after.rested && pool === 0) tell(ui.leveling.rested.ended)
  })
  // The windows that have a key say which in their title bar and on their button.
  const keyedWindows = ["inventory", "equipment", "status", "skills", "quests", "party", "guild", "battleground", "leveling", "options", "emotions", "chatroom", "cart", "homunculus", "pet", "mercenary", "booking", "worldmap"]
  const showKeys = bindings => {
    for (const name of keyedWindows) windows[name].setHint(bindings[name])
    hud.setShortcuts(bindings)
  }
  showKeys(keys.bindings)
  keys.onChange(showKeys)
  showVitals = () => scene.setSelfHealth(state.self.hp, state.self.maxHp, state.self.sp, state.self.maxSp)
  state.on("self", showVitals)
  // The weapon and shield in the character's hands, from what the inventory says is worn (2 is the
  // weapon hand, 32 the shield hand; a two-handed weapon fills both).
  showOwnGear = () => {
    if (!state.inventoryReady) return
    const worn = [...state.items.values()].filter(item => item.equipped)
    const weapon = worn.find(item => item.equipped & 2)
    const shield = worn.find(item => item.equipped & 32 && item !== weapon)
    scene.setSelfGear({ weapon: weapon?.id ?? 0, shield: shield?.id ?? 0 })
  }
  state.on("inventory", showOwnGear)
  // Battleground sides on the name tags; the team of a character can arrive before or after it appears.
  const showTeams = () => scene.setTeams(id => {
    // A spectator sees the two sides in their own colours; a player sees friend and foe.
    if (watching) {
      const side = sideOfCamp(state.battleground.camps, id)
      return side && `team-${side}`
    }
    return state.isEnemy(id) ? "enemy" : state.isTeammate(id) ? "ally" : undefined
  })
  state.on("battleground", showTeams)
  state.on("entities", entity => { if (entity && (state.battleground.camp || watching)) showTeams() })
  state.on("party", () => {
    scene.setParty(state.party)
    const count = state.party?.members.size ?? 0
    if (count > 0 && count !== lastPartyMemberCount) askPartyVitals()
    lastPartyMemberCount = count
  })
  uiRoot.append(...Object.values(windows).map(window => window.root), windows.battleground.scoreboard)

  addEventListener("keydown", event => {
    if (hud.chatFocused || hud.root.hidden || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return
    const action = keys.actionFor(event)
    if (keyedWindows.includes(action)) {
      event.preventDefault()
      if (action === "cart" && !state.cart && !windows.cart.isOpen) tell(ui.cart.none)
      else windows[action].toggle()
    } else if (action?.startsWith("macro")) {
      // Alt+1 to Alt+0: the line set for it in the Emotions window, sent as if typed.
      event.preventDefault()
      hud.send(windows.emotions.macro(Number(action.slice(5)) - 1))
    } else if (event.key === "Enter") {
      event.preventDefault()
      hud.focusChat()
    }
  })

  // The original client saves a picture of the game with Print Screen. Windows hands the page only the key's
  // release, so the picture is taken then; it is the game world, without the page's windows and chat.
  addEventListener("keyup", event => {
    if (hud.root.hidden || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
    const action = keys.actionFor(event)
    if (action !== "screenshot" && action !== "screenshotWindows") return
    event.preventDefault()
    takeScreenshot(action === "screenshotWindows")
  })
  // The whole tab, windows and chat with it, from the browser's tab capture; the browser asks for leave
  // each time and the capture ends as soon as one frame is taken.
  async function captureTab() {
    tell(ui.notices.screenshotAsk)
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "browser" }, audio: false, preferCurrentTab: true, selfBrowserSurface: "include" })
    try {
      const video = Object.assign(document.createElement("video"), { srcObject: stream, muted: true })
      await video.play()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const canvas = Object.assign(document.createElement("canvas"), { width: video.videoWidth, height: video.videoHeight })
      canvas.getContext("2d").drawImage(video, 0, 0)
      return await new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("no picture"))), "image/jpeg", 0.92))
    } finally {
      for (const track of stream.getTracks()) track.stop()
    }
  }
  function takeScreenshot(withWindows = false) {
    // The player's own clock, as the original client names its screenshots.
    const now = new Date()
    const two = value => String(value).padStart(2, "0")
    const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}_${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
    const name = `screen_${state.self.name || "bifrost"}_${stamp}.jpg`
    // A browser that refuses the tab capture (or has none, or the player says no) still gets the game's picture.
    let windowsLeftOut = withWindows && !navigator.mediaDevices?.getDisplayMedia
    const picture = withWindows && !windowsLeftOut
      ? captureTab().catch(() => { windowsLeftOut = true; return scene.capture() })
      : scene.capture()
    picture.then(blob => {
      const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name })
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      tell(windowsLeftOut ? ui.notices.screenshotNoWindows(name) : ui.notices.screenshot(name))
    }).catch(() => tell(ui.notices.screenshotFailed))
  }

  setInterval(() => {
    const cell = scene.selfCell
    if (!cell || hud.root.hidden) return
    const next = { x: Math.round(cell.x), y: Math.round(cell.y) }
    if (next.x !== state.position.x || next.y !== state.position.y) state.position = next
  }, 250)
  setInterval(() => askPartyVitals(), 1000)

  // A read-only view for automated checks; it never changes game state.
  window.bifrost = {
    state, scene, locale, controls, audio, display, host,
    snapshot: () => ({
      map: state.map, position: state.position, self: state.self, skills: [...state.skills.values()],
      items: [...state.items.values()], actors: [...scene.actors.values()].map(actor => ({
        id: actor.id, name: actor.name, partyName: actor.partyName || "", kind: actor.kind, cell: actor.position(performance.now()),
        action: actor.action, hp: actor.hp, maxHp: actor.maxHp, sp: actor.sp, maxSp: actor.maxSp,
      })),
      groundItems: [...scene.groundItems.values()].map(item => ({ id: item.id, name: item.name, count: item.count, x: item.x, y: item.y })),
      floaters: scene.floaters.map(floater => floater.element.textContent),
      chat: state.chat.map(entry => entry.text),
      shop: state.shop, trade: state.trade, hotkeys: state.hotkeys,
      statuses: [...state.statuses.values()].map(status => ({ ...status, name: locale.status(status.id).name })),
      storage: state.storage && { name: state.storage.name, count: state.storage.count, max: state.storage.max, ready: state.storage.ready, items: [...state.storage.items.values()] },
      party: state.party && { name: state.party.name, members: [...state.party.members.values()] },
      quests: [...state.quests.values()],
      guild: state.guild && { ...state.guild, members: [...state.guild.members.values()], positions: [...state.guild.positions.values()], places: [...state.guild.places] },
      friends: [...state.friends.values()],
    }),
  }

  if (watching) {
    // Nobody signs in: the camera's world is shown as it arrives, with the spectator's panel instead of the
    // player's own bars and buttons.
    document.documentElement.dataset.spectating = "on"
    scene.spectating = true
    character = { name: "", sex: "Male", job: 0, hair: 1, hairColor: 0, clothesColor: 0 }
    spectatePanel = createSpectatePanel({ state, session })
    uiRoot.append(spectatePanel.root)
    boot.hidden = false
    boot.textContent = ui.spectate.connecting
    session.start(watching)
    return
  }
  boot.hidden = true
  screens.showLogin()

  // At the sign-in screen no connection is open that could tell of a host that has closed, so the host is
  // asked now and then. A host that did not answer is asked again only when the player comes back to the
  // page (or presses "Check again"): a page that was left behind stays quiet and does nothing.
  host.start()
  const comeBack = () => {
    if (host.state !== "here" && document.visibilityState === "visible") host.check()
  }
  addEventListener("focus", comeBack)
  addEventListener("online", comeBack)
  document.addEventListener("visibilitychange", comeBack)
}

start().catch(error => {
  console.error(error)
  fail(`${ui.startFailed} ${error.message}`)
})
