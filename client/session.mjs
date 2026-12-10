import { gatesQuestion } from "./skill-gates.mjs"
import { levelingQuestion } from "./leveling.mjs"
import { partyVitalsQuestion } from "./party-vitals.mjs"
import { registrationName } from "./accounts.mjs"
import { decodeMapPacket } from "./map-events.mjs"
import {
  auctionBid, auctionCancel, auctionCancelReg, auctionClose, auctionMyInfo, auctionRegister, auctionSearch, auctionSetItem,
  battlegroundAdmission, battlegroundApply, battlegroundCancel, buyingStoreBrowse, buyingStoreCancel, buyingStoreClose, buyingStoreOpen, buyingStoreSell, cashShopBuy, chatRoomChange, chatRoomCreate, chatRoomJoin, chatRoomKick, chatRoomLeave, chatRoomOwner, bookingDelete, bookingRegister, bookingSearch, bookingUpdate, cartPut, cartTake, cartToStorage, friendAdd, mailAttach, mailCancel, mailCheckName, mailClose, mailDelete, mailDetach, mailOpen, mailRead, mailRefresh, mailSend, mailTakeItems, mailTakeZeny, mailWrite, friendRemove, friendReply,
  guildAlly, guildAllyReply, guildBreak, guildChat, guildCreate, guildEmblem, guildEmblemUpload, guildExpel, guildInvite, guildLeave, guildMemberPositions,
  guildMenu, guildNotice, guildOppose, guildPage, guildPositions, guildRelationDelete, guildReply, mainCashShopBuy, mainCashShopClose, mainCashShopList, mainCashShopOpen, marketShopBuy, marketShopClose, questActive, searchStore, searchStoreClick, searchStoreClose, searchStoreNextPage, userCount, whisperBlock, whisperBlockAll, whisperBlockList,
  PacketStream, act, autoRevive, cardCompound, cardTargets, catchPet, changeDirection, characterKeepalive, characterLogin, chatMessage, craftArrows, createCharacter, deleteCharacterAccept, deleteCharacterCancel, deleteCharacterReserve, dropItem, equipItem, homunAttack, homunFollow, homunMenu, homunMove, homunRename, identifyItem, mercMenu, petMenu, petRename, selectPetEgg, selectAutoSpell, smithSelect, smithRefine, smithClose, refineWeapon, repairItem, changeCart, saveStarPlace, requestRanking, requestCharacterName, setFavorite, doridori, adoptRequest, adoptReply, inspectEquipment, lengths, makeItem, mapLogin, setShowEquip,
  mapReady, mapTick, npcChoose, npcClick, npcClose, npcNext, npcNumber, npcText, partyChat, partyCreate, partyDelegateLeader, partyExpel, partyInvite,
  partyLeave, partyOption, partyReply, pickUpItem, progressDone, raiseSkill, raiseStat, readCharacters, readMapServer, rememberWarp, requestAction, requestName, restart,
  selectCharacter, selectWarp, sendEmote, setHotkey, shopBuy, shopClose, shopDeal, shopSell, stringAt, tradeAdd, tradeCancel, tradeCommit, tradeLock,
  tradeReply, tradeRequest, unequipItem, useItem, useSkillAt, useSkillOn, view, walkTo,
  storageClose, storagePut, storageTake, storageToCart, vendingBrowse, vendingBuy, vendingCancel, vendingClose, vendingOpen, whisper,
} from "./protocol.mjs"
import { ui } from "./strings.mjs"

const tick = () => Math.floor(performance.now()) >>> 0

// Bifrost fork: the login server listens on 6900 unless the page's own address names another port, ?login=16900, as
// a second world beside the first does (scripts/host.mjs). The bots' address carries it too.
const loginPort = () => {
  const port = Number(new URLSearchParams(globalThis.location?.search).get("login"))
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 6900
}

export class GameSession {
  #codec
  #notify
  #socket
  #timer
  #deadline
  #token
  #account
  #map
  #characterId
  #characters = []
  #slots = 0
  #phase = "idle"
  #registering = false
  #onFrame
  #comboGate

  // `onFrame(id, bytes)`, when given, also hears every map server packet as it arrived, before it is decoded:
  // the host's spectator cameras pass them on to viewers unchanged (server/spectate.mjs). `comboGate`, when
  // given, keeps a combo skill pressed before its window opens (client/combos.mjs).
  constructor(codec, notify, { onFrame, comboGate } = {}) {
    this.#codec = codec
    this.#notify = notify
    this.#onFrame = onFrame
    this.#comboGate = comboGate
  }

  // With `register` ("Male" or "Female") the login server creates the account first and signs the player in.
  connect(token, username, password, { register } = {}) {
    const encoder = new TextEncoder()
    const name = register ? registrationName(username, register) : username
    if ([name, password].some(value => !value || value.includes("\0") || encoder.encode(value).length > 23)) {
      throw new Error("Username and password must be between 1 and 23 UTF-8 bytes.")
    }
    this.close()
    this.#token = token
    this.#registering = Boolean(register)
    this.#phase = "login"
    this.#open("login", `127.0.0.1:${loginPort()}`, this.#codec.encodeLogin(name, password))
  }

  close() {
    clearTimeout(this.#deadline)
    clearInterval(this.#timer)
    const socket = this.#socket
    this.#socket = undefined
    socket?.close()
    this.#phase = "idle"
    this.#account = undefined
    this.#map = undefined
    this.#characters = []
    this.#slots = 0
    this.#token = undefined
  }

  select(slot) {
    if (this.#phase !== "characters" || !this.#characters.some(character => character.slot === slot)) return
    this.#phase = "entering"
    this.#send(selectCharacter(slot))
    this.#expect("Timed out waiting for the map server address.")
  }

  // `look` is what the original create window chooses: { sex, hair, hairColor }. Without it the character
  // takes the account's sex and the first hair style, as before.
  create(name, look = {}) {
    if (this.#phase !== "characters") return
    const slot = this.#freeSlot()
    if (slot === undefined) throw new Error("There are no free character slots.")
    const bytes = createCharacter(name, slot, look.sex ?? this.#account.sex, look)
    this.#phase = "creating"
    this.#send(bytes)
    this.#expect("Timed out waiting for character creation.")
  }

  deleteReserve(charId) {
    if (this.#phase !== "characters") return
    this.#send(deleteCharacterReserve(charId))
    this.#expect("Timed out waiting for character deletion reservation.")
  }

  deleteAccept(charId, birthdate = "000000") {
    if (this.#phase !== "characters") return
    this.#send(deleteCharacterAccept(charId, birthdate))
    this.#expect("Timed out waiting for character deletion.")
  }

  deleteCancel(charId) {
    if (this.#phase !== "characters") return
    this.#send(deleteCharacterCancel(charId))
    this.#expect("Timed out waiting to cancel character deletion.")
  }

  get accountId() { return this.#account?.accountId }
  /** The character in play (its char id), once the map server has been reached. */
  get characterId() { return this.#characterId }

  /** No connection is open or being opened: the player is at the sign-in screen. */
  get idle() { return this.#phase === "idle" }

  // Requests only make sense once the character is standing in a map.
  #act(build) {
    if (this.#phase !== "playing") return false
    this.#send(build())
    return true
  }

  move(x, y) { return this.#act(() => walkTo(x, y)) }
  say(name, message) { return this.#act(() => chatMessage(name, message)) }
  askName(id) { return this.#act(() => requestName(id)) }
  talkToNpc(id) { return this.#act(() => npcClick(id)) }
  npcContinue(id) { return this.#act(() => npcNext(id)) }
  npcCancel(id) { return this.#act(() => npcClose(id)) }
  npcSelect(id, choice) { return this.#act(() => npcChoose(id, choice)) }
  npcInput(id, kind, value) { return this.#act(() => (kind === "number" ? npcNumber(id, Number.parseInt(value, 10) || 0) : npcText(id, String(value)))) }
  progressDone() { return this.#act(() => progressDone()) }
  addStat(stat) { return this.#act(() => raiseStat(stat)) }
  addSkillPoint(skillId) { return this.#act(() => raiseSkill(skillId)) }
  use(index) { return this.#act(() => useItem(index, this.#account.accountId)) }
  equip(index, location) { return this.#act(() => equipItem(index, location)) }
  unequip(index) { return this.#act(() => unequipItem(index)) }
  cardTargets(cardIndex) { return this.#act(() => cardTargets(cardIndex)) }
  cardCompound(cardIndex, equipIndex) { return this.#act(() => cardCompound(cardIndex, equipIndex)) }
  identifyItem(index) { return this.#act(() => identifyItem(index)) }
  craftArrows(materialId) { return this.#act(() => craftArrows(materialId)) }
  makeItem(itemId, materials) { return this.#act(() => makeItem(itemId, materials)) }
  inspectEquipment(accountId) { return this.#act(() => inspectEquipment(accountId)) }
  setShowEquip(open) { return this.#act(() => setShowEquip(open)) }
  selectWarp(skillId, mapName) { return this.#act(() => selectWarp(skillId, mapName)) }
  rememberWarp() { return this.#act(() => rememberWarp()) }
  // Keeps attacking until the player walks away; the server walks the character into range.
  attack(id) { return this.#act(() => requestAction(id, act.attack)) }
  sit(sitting) { return this.#act(() => requestAction(0, sitting ? act.sit : act.stand)) }
  turn(direction, headDirection = 0) { return this.#act(() => changeDirection(direction, headDirection)) }
  emote(id) { return this.#act(() => sendEmote(id)) }
  pickUp(id) { return this.#act(() => pickUpItem(id)) }
  // Sends a dead character back to its save point, or revives them in place with a Token of Siegfried.
  respawn() { return this.#act(() => restart(0)) }
  autoRevive() { return this.#act(() => autoRevive()) }
  useSkill(skillId, level, targetId) {
    if (this.#phase === "playing" && this.#comboGate?.hold(skillId, () => this.useSkill(skillId, level, targetId))) return true
    return this.#act(() => useSkillOn(skillId, level, targetId))
  }
  useSkillAt(skillId, level, x, y) { return this.#act(() => useSkillAt(skillId, level, x, y)) }
  homunMove(gid, x, y) { return this.#act(() => homunMove(gid, x, y)) }
  homunAttack(gid, targetId, continuous = true) { return this.#act(() => homunAttack(gid, targetId, continuous)) }
  homunFollow(gid) { return this.#act(() => homunFollow(gid)) }
  homunFeed() { return this.#act(() => homunMenu(1)) }
  homunDelete() { return this.#act(() => homunMenu(2)) }
  homunRename(name) { return this.#act(() => homunRename(name)) }
  // The player's mercenary: moving, attacking and calling it back use the homunculus commands with its id.
  mercDismiss() { return this.#act(() => mercMenu(2)) }
  // The player's pet.
  catchPet(targetId) { return this.#act(() => catchPet(targetId)) }
  petStatus() { return this.#act(() => petMenu(0)) }
  petFeed() { return this.#act(() => petMenu(1)) }
  petPerform() { return this.#act(() => petMenu(2)) }
  petReturn() { return this.#act(() => petMenu(3)) }
  petUnequip() { return this.#act(() => petMenu(4)) }
  petRename(name) { return this.#act(() => petRename(name)) }
  hatchEgg(index) { return this.#act(() => selectPetEgg(index)) }
  // Skills that ask the player to choose: Auto Spell, Weapon Refine, Weapon Repair, Change Cart, Feeling.
  selectAutoSpell(skillId) { return this.#act(() => selectAutoSpell(skillId)) }
  smithSelect(index) { return this.#act(() => smithSelect(index)) }
  smithRefine(index, material) { return this.#act(() => smithRefine(index, material)) }
  smithClose() { return this.#act(() => smithClose()) }
  refineWeapon(index) { return this.#act(() => refineWeapon(index)) }
  repairItem(item) { return this.#act(() => repairItem(item)) }
  changeCart(type) { return this.#act(() => changeCart(type)) }
  saveStarPlace(star) { return this.#act(() => saveStarPlace(star)) }
  // Rankings: the top ten of one (client/protocol.mjs rankings), and a ranked character's name by number.
  requestRanking(kind) { return this.#act(() => requestRanking(kind)) }
  setFavorite(index, favorite) { return this.#act(() => setFavorite(index, favorite)) }
  doridori() { return this.#act(() => doridori()) }
  requestCharacterName(charId) { return this.#act(() => requestCharacterName(charId)) }
  // Adoption: asking a player to become the couple's child, and answering such a question.
  adoptRequest(accountId) { return this.#act(() => adoptRequest(accountId)) }
  adoptReply(asker, partner, accepted) { return this.#act(() => adoptReply(asker, partner, accepted)) }
  drop(index, count) { return this.#act(() => dropItem(index, count)) }
  setHotkey(tab, index, key) { return this.#act(() => setHotkey(tab, index, key)) }
  // NPC shops.
  shopDeal(npcId, sell) { return this.#act(() => shopDeal(npcId, sell)) }
  shopBuy(items) { return items.length > 0 && this.#act(() => shopBuy(items)) }
  shopSell(items) { return items.length > 0 && this.#act(() => shopSell(items)) }
  shopClose() { return this.#act(() => shopClose()) }
  // Trading with another player.
  tradeRequest(accountId) { return this.#act(() => tradeRequest(accountId)) }
  tradeReply(accept) { return this.#act(() => tradeReply(accept)) }
  tradeAdd(index, amount) { return this.#act(() => tradeAdd(index, amount)) }
  tradeLock() { return this.#act(() => tradeLock()) }
  tradeCancel() { return this.#act(() => tradeCancel()) }
  tradeCommit() { return this.#act(() => tradeCommit()) }
  // Parties.
  partyCreate(name, options) { return this.#act(() => partyCreate(name, options)) }
  partyInvite(characterName) { return this.#act(() => partyInvite(characterName)) }
  partyReply(partyId, accept) { return this.#act(() => partyReply(partyId, accept)) }
  partyLeave() { return this.#act(() => partyLeave()) }
  partyOption(options) { return this.#act(() => partyOption(options)) }
  partyDelegateLeader(accountId) { return this.#act(() => partyDelegateLeader(accountId)) }
  partyExpel(accountId, characterName) { return this.#act(() => partyExpel(accountId, characterName)) }
  partySay(name, message) { return this.#act(() => partyChat(name, message)) }
  // Quests: put on hold, or taken up again.
  questActive(questId, active) { return this.#act(() => questActive(questId, active)) }
  // Guilds.
  guildCreate(name) { return this.#act(() => guildCreate(this.#characterId ?? 0, name)) }
  guildMenu() { return this.#act(() => guildMenu()) }
  guildPage(page) { return this.#act(() => guildPage(page)) }
  guildEmblem(guildId) { return this.#act(() => guildEmblem(guildId)) }
  guildEmblemUpload(packed) { return this.#act(() => guildEmblemUpload(packed)) }
  guildInvite(characterName) { return this.#act(() => guildInvite(characterName)) }
  guildReply(guildId, accept) { return this.#act(() => guildReply(guildId, accept)) }
  guildLeave(guildId, reason = "") { return this.#act(() => guildLeave(guildId, this.#account.accountId, this.#characterId ?? 0, reason)) }
  guildExpel(guildId, member, reason = "") { return this.#act(() => guildExpel(guildId, member.accountId, member.charId, reason)) }
  guildNotice(guildId, subject, notice) { return this.#act(() => guildNotice(guildId, subject, notice)) }
  guildPositions(positions) { return positions.length > 0 && this.#act(() => guildPositions(positions)) }
  guildMemberPositions(members) { return members.length > 0 && this.#act(() => guildMemberPositions(members)) }
  guildSay(name, message) { return this.#act(() => guildChat(name, message)) }
  guildBreak(name) { return this.#act(() => guildBreak(name)) }
  guildAlly(targetId) { return this.#act(() => guildAlly(targetId, this.#account.accountId, this.#characterId ?? 0)) }
  guildAllyReply(inviterId, accept) { return this.#act(() => guildAllyReply(inviterId, accept)) }
  guildOppose(targetId) { return this.#act(() => guildOppose(targetId)) }
  guildRelationDelete(guildId, relation) { return this.#act(() => guildRelationDelete(guildId, relation)) }
  // Friends.
  friendAdd(characterName) { return this.#act(() => friendAdd(characterName)) }
  friendReply(accountId, charId, accept) { return this.#act(() => friendReply(accountId, charId, accept)) }
  friendRemove(accountId, charId) { return this.#act(() => friendRemove(accountId, charId)) }
  // The original client's /who, /ex and /in.
  userCount() { return this.#act(() => userCount()) }
  whisperBlock(name, allow) { return this.#act(() => whisperBlock(name, allow)) }
  whisperBlockAll(allow) { return this.#act(() => whisperBlockAll(allow)) }
  whisperBlockList() { return this.#act(() => whisperBlockList()) }
  // Chat rooms: `settings` is { title, limit, pub, password }.
  chatRoomCreate(settings) { return this.#act(() => chatRoomCreate(settings)) }
  chatRoomChange(settings) { return this.#act(() => chatRoomChange(settings)) }
  chatRoomJoin(chatId, password) { return this.#act(() => chatRoomJoin(chatId, password)) }
  chatRoomOwner(name) { return this.#act(() => chatRoomOwner(name)) }
  chatRoomKick(name) { return this.#act(() => chatRoomKick(name)) }
  chatRoomLeave() { return this.#act(() => chatRoomLeave()) }
  // The cart: `index` is the item's index in the bag (put) or in the cart (take).
  cartPut(index, amount) { return this.#act(() => cartPut(index, amount)) }
  cartTake(index, amount) { return this.#act(() => cartTake(index, amount)) }
  // Vending: a merchant's shop from the cart, and buying from another's.
  vendingOpen(title, items) { return items.length > 0 && this.#act(() => vendingOpen(title, items)) }
  vendingCancel() { return this.#act(() => vendingCancel()) }
  vendingClose() { return this.#act(() => vendingClose()) }
  vendingBrowse(accountId) { return this.#act(() => vendingBrowse(accountId)) }
  vendingBuy(accountId, shopId, items) { return items.length > 0 && this.#act(() => vendingBuy(accountId, shopId, items)) }
  // Buying stores: posting a list of wanted items and selling into another player's buying store.
  buyingStoreOpen(title, zenyLimit, items) { return items.length > 0 && this.#act(() => buyingStoreOpen(title, zenyLimit, items)) }
  buyingStoreCancel() { return this.#act(() => buyingStoreCancel()) }
  buyingStoreClose() { return this.#act(() => buyingStoreClose()) }
  buyingStoreBrowse(accountId) { return this.#act(() => buyingStoreBrowse(accountId)) }
  buyingStoreSell(accountId, storeId, items) { return items.length > 0 && this.#act(() => buyingStoreSell(accountId, storeId, items)) }
  // Universal Catalog / Search Store.
  searchStore(query) { return this.#act(() => searchStore(query)) }
  searchStoreNextPage() { return this.#act(() => searchStoreNextPage()) }
  searchStoreClose() { return this.#act(() => searchStoreClose()) }
  searchStoreClick(accountId, storeId) { return this.#act(() => searchStoreClick(accountId, storeId)) }
  // Cash shops & NPC market shops.
  cashShopBuy(kafraPoints, items) { return items.length > 0 && this.#act(() => cashShopBuy(kafraPoints, items)) }
  mainCashShopOpen() { return this.#act(() => mainCashShopOpen()) }
  mainCashShopList() { return this.#act(() => mainCashShopList()) }
  mainCashShopBuy(kafraPoints, items) { return items.length > 0 && this.#act(() => mainCashShopBuy(kafraPoints, items)) }
  mainCashShopClose() { return this.#act(() => mainCashShopClose()) }
  marketShopBuy(items) { return items.length > 0 && this.#act(() => marketShopBuy(items)) }
  marketShopClose() { return this.#act(() => marketShopClose()) }
  // Auction house.
  auctionCancelReg(type = 1) { return this.#act(() => auctionCancelReg(type)) }
  auctionSetItem(index, amount = 1) { return this.#act(() => auctionSetItem(index, amount)) }
  auctionRegister(nowPrice, buyNow, hours = 12) { return this.#act(() => auctionRegister(nowPrice, buyNow, hours)) }
  auctionCancel(auctionId) { return this.#act(() => auctionCancel(auctionId)) }
  auctionBid(auctionId, money) { return this.#act(() => auctionBid(auctionId, money)) }
  auctionSearch(filter) { return this.#act(() => auctionSearch(filter)) }
  auctionMyInfo(type = 0) { return this.#act(() => auctionMyInfo(type)) }
  auctionClose(auctionId) { return this.#act(() => auctionClose(auctionId)) }
  // Mail (RODEX): the mailbox, reading and taking what came with a mail, and writing one.
  mailOpen() { return this.#act(() => mailOpen()) }
  mailRefresh() { return this.#act(() => mailRefresh()) }
  mailClose() { return this.#act(() => mailClose()) }
  mailRead(mailId, inbox) { return this.#act(() => mailRead(mailId, inbox)) }
  mailDelete(mailId, inbox) { return this.#act(() => mailDelete(mailId, inbox)) }
  mailTakeZeny(mailId, inbox) { return this.#act(() => mailTakeZeny(mailId, inbox)) }
  mailTakeItems(mailId, inbox) { return this.#act(() => mailTakeItems(mailId, inbox)) }
  mailWrite(receiver) { return this.#act(() => mailWrite(receiver)) }
  mailCancel() { return this.#act(() => mailCancel()) }
  mailCheckName(name) { return this.#act(() => mailCheckName(name)) }
  mailAttach(index, amount) { return this.#act(() => mailAttach(index, amount)) }
  mailDetach(index, amount) { return this.#act(() => mailDetach(index, amount)) }
  // `mail` is { receiver, zeny, title, text, receiverId }; the sender is this character.
  mailSend(sender, mail) { return this.#act(() => mailSend({ ...mail, sender })) }
  // The party booking board: post a party looking for members, change the jobs it wants, take it down, look.
  bookingRegister(level, map, jobs) { return this.#act(() => bookingRegister(level, map, jobs)) }
  bookingUpdate(jobs) { return this.#act(() => bookingUpdate(jobs)) }
  bookingDelete() { return this.#act(() => bookingDelete()) }
  bookingSearch(filter) { return this.#act(() => bookingSearch(filter)) }
  // A private message to one character by name.
  whisper(name, message) { return this.#act(() => whisper(name, message)) }
  // A message to one of the server's global chat channels (#general, #trade, #lfg, #bg).
  channelSay(target, message) { return this.#act(() => whisper(target, message)) }
  // Tells Bifrost's server-side battleground announcer about a filling queue or starting match.
  battlegroundAnnounce(kind, name, waiting = 0) {
    const payload = kind === "ready" ? `ready|${name}` : `queue|${name}|${waiting}`
    return this.#act(() => whisper("npc:BifrostBgAnnounce", payload))
  }
  // Storage: `index` is the item's index in the bag (put) or in the storage (take).
  storagePut(index, amount) { return this.#act(() => storagePut(index, amount)) }
  storageTake(index, amount) { return this.#act(() => storageTake(index, amount)) }
  cartToStorage(index, amount) { return this.#act(() => cartToStorage(index, amount)) }
  storageToCart(index, amount) { return this.#act(() => storageToCart(index, amount)) }
  storageClose() { return this.#act(() => storageClose()) }
  // Asks the server's Bifrost storage script for storage `number` (1 is the ordinary one).
  storageOpen(number) { return this.#act(() => whisper("npc:BifrostStorage", String(number))) }
  // Asks the same script for the guild's storage, Bifrost's addition; when it says no, it says why in a system line.
  guildStorageOpen() { return this.#act(() => whisper("npc:BifrostStorage", "guild")) }
  // Asks Bifrost's own server when the tabs of the Skill Tree open. The answer comes as a system line.
  askSkillGates() { return this.#act(() => whisper(gatesQuestion.to, gatesQuestion.text)) }
  // Asks Bifrost's own server for live party members' HP and SP. The answer comes as a system line.
  askPartyVitals() { return this.#act(() => whisper(partyVitalsQuestion.to, partyVitalsQuestion.text)) }
  // Asks Bifrost's own server whether the leveling guide is on and how much Rested EXP is left (client/leveling.mjs).
  askLeveling() { return this.#act(() => whisper(levelingQuestion.to, levelingQuestion.text)) }
  // Battleground queue: join by the battleground's name, leave it, and answer the "match is ready" call.
  battlegroundJoin(name, kind) { return this.#act(() => battlegroundApply(name, kind)) }
  battlegroundLeave(name) { return this.#act(() => battlegroundCancel(name)) }
  battlegroundAnswer(accept, name, lobby) { return this.#act(() => battlegroundAdmission(accept, name, lobby)) }

  #open(stage, target, firstPacket, accountId) {
    clearInterval(this.#timer)
    const old = this.#socket
    const url = new URL("/ws", location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    url.search = new URLSearchParams({ to: target, token: this.#token })
    const socket = new WebSocket(url)
    const stream = new PacketStream(lengths[stage], accountId)
    this.#socket = socket
    old?.close()
    socket.binaryType = "arraybuffer"
    socket.onopen = () => {
      if (socket === this.#socket) this.#send(firstPacket)
    }
    socket.onmessage = ({ data }) => {
      if (socket !== this.#socket) return
      try {
        for (const frame of stream.push(new Uint8Array(data))) {
          if (stage === "login") this.#login(frame)
          if (stage === "char") this.#character(frame)
          if (stage === "map") this.#world(frame)
          if (socket !== this.#socket) break
        }
      } catch (error) {
        this.#fail(error.message)
      }
    }
    socket.onclose = () => {
      if (socket === this.#socket) this.#fail(`Lost the ${stage} connection. Check the invite and server status.`)
    }
    this.#expect(`Timed out connecting to the ${stage} server.`)
  }

  #send(bytes) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(bytes)
  }

  #expect(message) {
    clearTimeout(this.#deadline)
    this.#deadline = setTimeout(() => this.#fail(message), 12000)
  }

  #fail(message) {
    this.close()
    this.#notify({ type: "error", message })
  }

  // rAthena answers every failed registration with code 1 (the name is taken) or 3 (too many registrations).
  #refusal(id, code, until) {
    if (this.#registering && id === 0x083e) {
      if (code === 1) return ui.register.taken
      if (code === 3) return ui.register.limited
    }
    if (id === 0x0081) return ui.login.closed[code] ?? ui.login.unknownRefusal(code)
    if (code <= 1) return ui.login.refused
    if (code === 6) return ui.login.barred(until || "further notice")
    return ui.login.refusals[code] ?? ui.login.unknownRefusal(code)
  }

  #login({ id, bytes }) {
    if (id !== 0x0ac4) {
      const code = id === 0x083e ? view(bytes).getUint32(2, true) : bytes[2]
      throw new Error(this.#refusal(id, code, id === 0x083e ? stringAt(bytes, 6, 20) : ""))
    }
    const account = this.#codec.decodeLoginReply(bytes)
    const server = account.servers[0]
    if (!server) throw new Error("The login server has no available character servers.")
    this.#account = account
    this.#phase = "loadingCharacters"
    this.#notify({ type: "status", message: "Loading characters…" })
    this.#open("char", `${server.ip}:${server.port}`, characterLogin(account), account.accountId)
  }

  #freeSlot() {
    for (let slot = 0; slot < this.#slots; slot++) {
      if (!this.#characters.some(character => character.slot === slot)) return slot
    }
  }

  #showCharacters(message) {
    clearTimeout(this.#deadline)
    this.#phase = "characters"
    this.#notify({
      type: "characters", characters: [...this.#characters], canCreate: this.#freeSlot() !== undefined, slots: this.#slots, message,
    })
  }

  #character({ id, bytes }) {
    switch (id) {
      case 0x082d:
        if (bytes.length !== 29) throw new Error("Unexpected character slot packet.")
        this.#slots = bytes[7]
        break
      case 0x006b:
        this.#characters = readCharacters(bytes, 27)
        this.#showCharacters()
        clearInterval(this.#timer)
        this.#timer = setInterval(() => this.#send(characterKeepalive()), 10000)
        break
      case 0x0b6f:
        this.#characters.push(...readCharacters(bytes, 2))
        this.#showCharacters()
        break
      case 0x006e:
        this.#showCharacters(ui.characters.createRefusals[bytes[2]] ?? ui.characters.createUnknown(bytes[2]))
        break
      case 0x0828: {
        const data = view(bytes)
        const cid = data.getUint32(2, true)
        const result = data.getInt32(6, true)
        const date = data.getUint32(10, true)
        if (result === 1) {
          const target = this.#characters.find(c => c.id === cid)
          if (target) target.deleteDate = date || 1
          const mins = Math.ceil(date / 60)
          const wait = date > 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : date > 0 ? `${date}s` : ""
          this.#showCharacters(ui.characters.deleteQueued(wait))
        } else {
          this.#showCharacters(ui.characters.deleteErrors[result] ?? ui.characters.deleteErrors[0])
        }
        break
      }
      case 0x082a: {
        const data = view(bytes)
        const cid = data.getUint32(2, true)
        const result = data.getInt32(6, true)
        if (result === 1) {
          this.#characters = this.#characters.filter(c => c.id !== cid)
          this.#showCharacters(ui.characters.deleted)
        } else {
          this.#showCharacters(ui.characters.deleteErrors[result] ?? ui.characters.deleteErrors[0])
        }
        break
      }
      case 0x082c: {
        const data = view(bytes)
        const cid = data.getUint32(2, true)
        const result = data.getInt32(6, true)
        if (result === 1) {
          const target = this.#characters.find(c => c.id === cid)
          if (target) target.deleteDate = 0
          this.#showCharacters(ui.characters.deleteCancelled)
        } else {
          this.#showCharacters(ui.characters.deleteErrors[result] ?? ui.characters.deleteErrors[0])
        }
        break
      }
      case 0x006f:
        this.#showCharacters(ui.characters.deleted)
        break
      case 0x0070:
        this.#showCharacters(ui.characters.deleteErrors[bytes[2]] ?? ui.characters.deleteErrors[0])
        break
      case 0x006c:
      case 0x0081:
        throw new Error(ui.characters.rejected)
      case 0x08b9:
        if (view(bytes).getUint16(10, true) !== 0) throw new Error("This server requires a character PIN. Disable character PINs for the Bifrost demo.")
        break
      case 0x0840:
        this.#showCharacters("The character’s map is unavailable.")
        break
      case 0x0ac5: {
        const target = readMapServer(bytes)
        this.#map = target.map
        this.#characterId = target.characterId
        this.#notify({ type: "status", message: `Entering ${this.#map}…` })
        this.#open("map", `${target.ip}:${target.port}`, mapLogin(this.#account, target.characterId, tick()))
        break
      }
    }
  }

  #world({ id, bytes }) {
    this.#onFrame?.(id, bytes)
    const data = view(bytes)
    switch (id) {
      case 0x006a:
      case 0x0074:
      case 0x0081:
        throw new Error(ui.characters.mapRejected)
      case 0x02eb:
        this.#expect("Timed out waiting for the map coordinates.")
        clearInterval(this.#timer)
        this.#timer = setInterval(() => this.#send(mapTick(tick())), 10000)
        break
      case 0x0091:
        this.#map = stringAt(bytes, 2, 16)
        this.#enterMap({ x: data.getUint16(18, true), y: data.getUint16(20, true) })
        break
      default: {
        const event = decodeMapPacket(id, bytes)
        if (event) this.#notify(event)
      }
    }
  }

  #enterMap(position) {
    clearTimeout(this.#deadline)
    this.#phase = "playing"
    this.#send(mapReady())
    this.#notify({ type: "map", map: this.#map, position, accountId: this.#account.accountId })
  }
}
