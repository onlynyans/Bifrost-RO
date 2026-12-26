// @ts-check
import { mapPacketLengths } from "./map-packets.mjs"

const variable = -1
export const lengths = {
  login: new Map([[0x0ac4, variable], [0x0081, 3], [0x083e, 26], [0x006a, 23]]),
  char: new Map([
    [0x006b, variable], [0x006c, 3], [0x006e, 3], [0x006f, 2], [0x0070, 3], [0x0081, 3], [0x020d, variable],
    [0x0828, 14], [0x082a, 10], [0x082c, 10], [0x082d, variable], [0x0840, variable], [0x08b9, 12], [0x09a0, 6],
    [0x0ac5, 156], [0x0b18, 4], [0x0b6f, 177], [0x0b72, variable],
  ]),
  map: mapPacketLengths,
}

export function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export class PacketStream {
  #pending = new Uint8Array()
  #account
  #table

  constructor(table, account) {
    this.#table = table
    this.#account = account
  }

  *push(chunk) {
    const bytes = new Uint8Array(this.#pending.length + chunk.length)
    bytes.set(this.#pending)
    bytes.set(chunk, this.#pending.length)
    this.#pending = new Uint8Array()
    const data = view(bytes)
    let offset = 0
    if (this.#account !== undefined) {
      if (bytes.length < 4) {
        this.#pending = bytes
        return
      }
      if (data.getUint32(0, true) !== this.#account) throw new Error("Character server returned a different account ID.")
      this.#account = undefined
      offset = 4
    }
    while (bytes.length - offset >= 2) {
      const id = data.getUint16(offset, true)
      let length = this.#table.get(id)
      if (length === undefined) throw new Error(`Unsupported packet 0x${id.toString(16).padStart(4, "0")}.`)
      if (length === variable) {
        if (bytes.length - offset < 4) break
        length = data.getUint16(offset + 2, true)
        if (length < 4) throw new Error("Invalid packet length.")
      }
      if (bytes.length - offset < length) break
      yield { id, bytes: bytes.subarray(offset, offset + length) }
      offset += length
    }
    this.#pending = bytes.slice(offset)
  }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
export function stringAt(bytes, offset, width) {
  const field = bytes.subarray(offset, offset + width)
  const end = field.indexOf(0)
  return decoder.decode(end < 0 ? field : field.subarray(0, end))
}

function packet(id, size) {
  const bytes = new Uint8Array(size)
  view(bytes).setUint16(0, id, true)
  return bytes
}

export function characterLogin(account) {
  const bytes = packet(0x0065, 17)
  const data = view(bytes)
  data.setUint32(2, account.accountId, true)
  data.setUint32(6, account.loginId1, true)
  data.setUint32(10, account.loginId2, true)
  bytes[16] = sexCode(account.sex)
  return bytes
}

export function selectCharacter(slot) {
  const bytes = packet(0x0066, 3)
  bytes[2] = slot
  return bytes
}

// Character deletion (rAthena char_clif.cpp, PACKETVER 20220406):
// 0x0827 reserves deletion (starts char_del_delay countdown), 0x0829 confirms with YYMMDD birthdate, 0x082b cancels.
export const deleteCharacterReserve = charId => withId(0x0827, charId)
export function deleteCharacterAccept(charId, birthdate = "000000") {
  const bytes = withId(0x0829, charId, 6)
  const digits = String(birthdate || "000000").replace(/\D/g, "").slice(0, 6).padEnd(6, "0")
  bytes.set(encoder.encode(digits), 6)
  return bytes
}
export const deleteCharacterCancel = charId => withId(0x082b, charId)

export function characterKeepalive() { return packet(0x0187, 6) }

// CH_MAKE_CHAR (0x0a39): the name, the slot, the hair's colour and style, the job (always the Novice here)
// and, since PACKETVER 20151001, the character's own sex, which rAthena takes from this packet
// (chclif_parse_createnewchar). rAthena checks neither hair number, so the game's own range is kept here.
export function createCharacter(name, slot, sex, { hair = 1, hairColor = 0 } = {}) {
  const encoded = encoder.encode(name)
  if (encoded.length < 4 || encoded.length > 23 || name.includes("\0")) {
    throw new Error("Use a character name between 4 and 23 UTF-8 bytes.")
  }
  const bytes = packet(0x0a39, 36)
  bytes.set(encoded, 2)
  bytes[26] = slot
  view(bytes).setUint16(27, Math.max(0, Math.min(8, hairColor)), true)
  view(bytes).setUint16(29, Math.max(1, Math.min(23, hair)), true)
  bytes[35] = sexCode(sex)
  return bytes
}

function sexCode(sex) {
  if (sex === "Female") return 0
  if (sex === "Male") return 1
  throw new Error("This account has an unsupported sex value.")
}

const characterSize = 175
export function readCharacters(bytes, offset) {
  if (bytes.length < offset || (bytes.length - offset) % characterSize !== 0) {
    throw new Error("Character list does not match PACKETVER 20220406.")
  }
  const data = view(bytes)
  const characters = []
  for (let start = offset; start < bytes.length; start += characterSize) {
    characters.push({
      id: data.getUint32(start, true),
      name: stringAt(bytes, start + 108, 24),
      slot: bytes[start + 138],
      level: data.getUint16(start + 92, true),
      exp: Number(data.getBigInt64(start + 4, true)),
      // Str, Agi, Vit, Int, Dex and Luk, one byte each, for the character select screen.
      stats: [...bytes.subarray(start + 132, start + 138)],
      map: stringAt(bytes, start + 142, 16),
      deleteDate: data.getInt32(start + 158, true),
      zeny: data.getInt32(start + 12, true),
      jobLevel: data.getInt32(start + 24, true),
      hp: Number(data.getBigInt64(start + 50, true)),
      maxHp: Number(data.getBigInt64(start + 58, true)),
      sp: Number(data.getBigInt64(start + 66, true)),
      maxSp: Number(data.getBigInt64(start + 74, true)),
      job: data.getUint16(start + 84, true),
      hair: data.getUint16(start + 86, true),
      weapon: data.getUint16(start + 90, true),
      headBottom: data.getUint16(start + 96, true),
      shield: data.getUint16(start + 98, true),
      headTop: data.getUint16(start + 100, true),
      headMid: data.getUint16(start + 102, true),
      hairColor: bytes[start + 139],
      clothesColor: data.getInt16(start + 106, true),
      robe: data.getUint32(start + 162, true),
      sex: bytes[start + 174] === 1 ? "Male" : "Female",
    })
  }
  return characters
}

export function readMapServer(bytes) {
  const data = view(bytes)
  return {
    characterId: data.getUint32(2, true),
    map: stringAt(bytes, 6, 16),
    ip: bytes.subarray(22, 26).join("."),
    port: data.getUint16(26, true),
  }
}

export function mapLogin(account, characterId, tick) {
  const bytes = packet(0x0436, 23)
  const data = view(bytes)
  data.setUint32(2, account.accountId, true)
  data.setUint32(6, characterId, true)
  data.setUint32(10, account.loginId1, true)
  data.setUint32(14, tick, true)
  bytes[22] = sexCode(account.sex)
  return bytes
}

export function mapReady() { return packet(0x007d, 2) }
export function progressDone() { return packet(0x02f1, 2) }

export function mapTick(tick) {
  const bytes = packet(0x0360, 6)
  view(bytes).setUint32(2, tick, true)
  return bytes
}

export function readPosition(bytes, offset) {
  return { x: (bytes[offset] << 2) | (bytes[offset + 1] >> 6), y: ((bytes[offset + 1] & 63) << 4) | (bytes[offset + 2] >> 4) }
}

export function readDestination(bytes, offset) {
  return { x: ((bytes[offset + 2] & 15) << 6) | (bytes[offset + 3] >> 2), y: ((bytes[offset + 3] & 3) << 8) | bytes[offset + 4] }
}

export function walkTo(x, y) {
  if (![x, y].every(value => Number.isInteger(value) && value >= 0 && value <= 1023)) {
    throw new Error("Tile is outside the coordinate range.")
  }
  const bytes = packet(0x035f, 5)
  bytes[2] = x >> 2
  bytes[3] = (x << 6) | (y >> 4)
  bytes[4] = y << 4
  return bytes
}

// Client requests sent to the map server. Packet ids follow rAthena's table for PACKETVER 20220406
// and were each confirmed against a live server (see client/test/rathena.test.mjs).
// Chat travels as Latin-1. Curly quotes, dashes and the ellipsis, which phones and language models write by themselves,
// are outside it and have a plain form; anything else outside it arrives as "?".
const plainForms = {
  "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u2013": "-", "\u2014": "-", "\u2026": "...",
}
const latin1 = text => Uint8Array.from(text.replace(/[\u2013-\u2026]/g, character => plainForms[character] ?? character), character => {
  const code = character.charCodeAt(0)
  return code < 256 ? code : 63
})

/** The size of a chat text in bytes, as it is sent. */
export const chatLength = text => latin1(text).length

export function chatMessage(name, message) {
  const body = latin1(`${name} : ${message}`)
  if (body.length > 200) throw new Error("Chat messages are limited to 200 characters.")
  const bytes = packet(0x00f3, 5 + body.length)
  view(bytes).setUint16(2, bytes.length, true)
  bytes.set(body, 4)
  return bytes
}

function withId(code, id, extra = 0) {
  const bytes = packet(code, 6 + extra)
  view(bytes).setUint32(2, id, true)
  return bytes
}

export const requestName = id => withId(0x088a, id)
export const npcClick = id => { const bytes = withId(0x0090, id, 1); bytes[6] = 1; return bytes }
export const npcNext = id => withId(0x00b9, id)
export const npcClose = id => withId(0x0146, id)
export function npcChoose(id, choice) {
  const bytes = withId(0x00b8, id, 1)
  bytes[6] = choice
  return bytes
}

export function raiseStat(stat) {
  const code = { str: 13, agi: 14, vit: 15, int: 16, dex: 17, luk: 18 }[stat]
  if (!code) throw new Error("Unknown stat.")
  const bytes = packet(0x00bb, 5)
  view(bytes).setUint16(2, code, true)
  bytes[4] = 1
  return bytes
}

export function raiseSkill(skillId) {
  const bytes = packet(0x0112, 4)
  view(bytes).setUint16(2, skillId, true)
  return bytes
}

export function useItem(index, accountId) {
  const bytes = packet(0x0439, 8)
  view(bytes).setUint16(2, index, true)
  view(bytes).setUint32(4, accountId, true)
  return bytes
}

export function equipItem(index, location) {
  const bytes = packet(0x0998, 8)
  view(bytes).setUint16(2, index, true)
  view(bytes).setUint32(4, location, true)
  return bytes
}

export function unequipItem(index) {
  const bytes = packet(0x00ab, 4)
  view(bytes).setUint16(2, index, true)
  return bytes
}

// Card compounding: ask for eligible unequipped gear (0x017a), then insert the card into one (0x017c).
export function cardTargets(cardIndex) {
  const bytes = packet(0x017a, 4)
  view(bytes).setUint16(2, cardIndex, true)
  return bytes
}

export function cardCompound(cardIndex, equipIndex) {
  const bytes = packet(0x017c, 6)
  const data = view(bytes)
  data.setUint16(2, cardIndex, true)
  data.setUint16(4, equipIndex, true)
  return bytes
}

// Item appraisal (Magnifier / MC_IDENTIFY): identify one unidentified inventory item.
export function identifyItem(index) {
  const bytes = packet(0x0178, 4)
  view(bytes).setUint16(2, index, true)
  return bytes
}

export function craftArrows(materialId) {
  const bytes = packet(0x01ae, 6)
  view(bytes).setUint32(2, materialId, true)
  return bytes
}

// Teleport / Warp Portal destination choice (0x011b) and /memo (0x011d).
export function selectWarp(skillId, mapName) {
  const bytes = packet(0x011b, 20)
  view(bytes).setUint16(2, skillId, true)
  bytes.set(latin1(mapName).subarray(0, 15), 4)
  return bytes
}

export const rememberWarp = () => packet(0x011d, 2)

// What a player can ask to do with CZ_REQUEST_ACT2. `attack` keeps hitting until the player walks away;
// the server walks the character into range by itself.
export const act = { attackOnce: 0, sit: 2, stand: 3, attack: 7 }

export function requestAction(id, action) {
  const bytes = withId(0x0437, id, 1)
  bytes[6] = action
  return bytes
}

// CZ_CHANGE_DIRECTION2 (0x0361): turns the character to face protocol direction 0..7 (N, NW, W, SW, S, SE, E, NE).
export function changeDirection(direction, headDirection = 0) {
  const bytes = packet(0x0361, 5)
  view(bytes).setUint16(2, headDirection & 3, true)
  bytes[4] = direction & 7
  return bytes
}

// CZ_REQ_EMOTION (0x00bf): displays an overhead emotion icon (requires Basic Skill level 2).
export function sendEmote(emote) {
  const bytes = packet(0x00bf, 3)
  bytes[2] = emote & 0xff
  return bytes
}

export const pickUpItem = id => withId(0x0362, id)

// 0 returns a dead character to its save point, 1 goes back to the character list.
export function restart(kind) {
  const bytes = packet(0x00b2, 3)
  bytes[2] = kind
  return bytes
}

// CZ_STANDING_RESURRECTION (0x0292): consumes a Token of Siegfried to revive on the spot.
export function autoRevive() { return packet(0x0292, 2) }

export function useSkillOn(skillId, level, targetId) {
  const bytes = packet(0x0438, 10)
  const data = view(bytes)
  data.setUint16(2, level, true)
  data.setUint16(4, skillId, true)
  data.setUint32(6, targetId, true)
  return bytes
}

export function useSkillAt(skillId, level, x, y) {
  const bytes = packet(0x0af4, 11)
  const data = view(bytes)
  data.setUint16(2, level, true)
  data.setUint16(4, skillId, true)
  data.setUint16(6, x, true)
  data.setUint16(8, y, true)
  return bytes
}

// ---- Homunculus commands (PACKETVER 20220406) ----

// CZ_REQUEST_MOVENPC (0x0232): walks a homunculus or mercenary to (x, y).
export function homunMove(gid, x, y) {
  const bytes = withId(0x0232, gid, 3)
  bytes[6] = x >> 2
  bytes[7] = (x << 6) | (y >> 4)
  bytes[8] = y << 4
  return bytes
}

// CZ_REQUEST_ACTNPC (0x0233): orders a homunculus or mercenary to attack `targetId`.
export function homunAttack(gid, targetId, continuous = true) {
  const bytes = withId(0x0233, gid, 5)
  view(bytes).setUint32(6, targetId, true)
  bytes[10] = continuous ? 1 : 0
  return bytes
}

// CZ_REQUEST_MOVETOOWNER (0x0234): calls a homunculus or mercenary back to its master.
export const homunFollow = gid => withId(0x0234, gid)

// CZ_COMMAND_MER (0x022d): 0 = info, 1 = feed, 2 = delete.
export function homunMenu(command) {
  const bytes = packet(0x022d, 5)
  bytes[4] = command & 0xff
  return bytes
}

// CZ_RENAME_MER (0x0231): renames the player's homunculus (once, before it has been renamed).
export function homunRename(name) {
  const bytes = packet(0x0231, 26)
  name24(bytes, 2, name)
  return bytes
}

// CZ_MER_COMMAND (0x029f): 1 = information, 2 = dismiss. rAthena's clif_parse_mercenary_action acts on 2 only;
// a mercenary moves, attacks and comes back with the homunculus commands above.
export function mercMenu(command) {
  const bytes = packet(0x029f, 3)
  bytes[2] = command & 0xff
  return bytes
}

// ---- Skills that ask the player to choose (rAthena clif.cpp: clif_parse_AutoSpell, clif_parse_WeaponRefine,
// clif_parse_RepairItem, clif_parse_ChangeCart and clif_parse_FeelSaveOk) ----

// CZ_SELECTAUTOSPELL (0x01ce): the spell Auto Spell takes, from its list.
export const selectAutoSpell = skillId => withId(0x01ce, skillId)

// rAthena packets_struct.hpp uses the client inventory index and a four-byte material
// id for CZ_REQ_REFINING. The last byte stays zero to decline Blacksmith Blessing.
export function smithSelect(index) {
  const bytes = packet(0x0aa1, 4)
  view(bytes).setUint16(2, index, true)
  return bytes
}

export function smithRefine(index, material) {
  const bytes = packet(0x0aa3, 9)
  view(bytes).setUint16(2, index, true)
  view(bytes).setUint32(4, material, true)
  return bytes
}

export const smithClose = () => packet(0x0aa4, 2)

// CZ_REQ_WEAPONREFINE (0x0222): refines the weapon at this index, from Weapon Refine's list.
export const refineWeapon = index => withId(0x0222, index)

// CZ_REQ_ITEMREPAIR2 (0x0b66 from PACKETVER 20200916): mends this entry of Weapon Repair's list. rAthena reads
// only the index; the item id and refine go back as the list gave them.
export function repairItem({ index, id, refine = 0 }) {
  const bytes = packet(0x0b66, 26)
  const data = view(bytes)
  data.setInt16(2, index, true)
  data.setUint32(4, id >>> 0, true)
  bytes[24] = refine & 0xff
  return bytes
}

// CZ_REQ_CHANGECART (0x01af): the cart look Change Cart picks, 1 to 5.
export function changeCart(type) {
  const bytes = packet(0x01af, 4)
  view(bytes).setUint16(2, type, true)
  return bytes
}

// CZ_AGREE_STARPLACE (0x0254): yes, this map becomes the place of the Sun (0), the Moon (1) or the Stars (2).
// rAthena takes the star from the skill level it remembers, not from this byte.
export function saveStarPlace(star) {
  const bytes = packet(0x0254, 3)
  bytes[2] = star & 0xff
  return bytes
}

// ---- Adoption (rAthena clif.cpp: clif_parse_Adopt_request and clif_parse_Adopt_reply) ----

// CZ_REQ_JOIN_BABY (0x01f9): asks the player of this account to become the couple's child.
export const adoptRequest = accountId => withId(0x01f9, accountId)

// CZ_JOIN_BABY (0x01f7): <asker>.L <asker's partner>.L <accepted>.L, the answer to ZC_REQ_BABY. rAthena checks
// that the first account is the one that asked.
export function adoptReply(asker, partner, accepted) {
  const bytes = packet(0x01f7, 14)
  const data = view(bytes)
  data.setUint32(2, asker >>> 0, true)
  data.setUint32(6, partner >>> 0, true)
  data.setUint32(10, accepted ? 1 : 0, true)
  return bytes
}

// ---- Rankings (rAthena clif.cpp: clif_parse_ranklist and clif_parse_SolveCharName) ----

// The rankings rAthena keeps, by the number CZ_REQ_RANKING and ZC_ACK_RANKING2 carry (e_rank in clif.hpp).
export const rankings = ["blacksmith", "alchemist", "taekwon", "pk"]

// CZ_INVENTORY_TAB (0x0907, clif_parse_MoveItem): <index>.W <type>.B moves an item into the inventory's
// favorites (type 0) or back to its normal tab (type 1).
export function setFavorite(index, favorite) {
  const bytes = packet(0x0907, 5)
  view(bytes).setUint16(2, index, true)
  bytes[4] = favorite ? 0 : 1
  return bytes
}

// CZ_DORIDORI (0x01e7, clif_parse_NoviceDoriDori): a sitting Super Novice, or a resting Taekwon, Star Gladiator
// or Soul Linker, shakes their head for a better next recovery; rAthena ignores it from anyone else.
export const doridori = () => packet(0x01e7, 2)

// CZ_REQ_RANKING (0x097c): asks for the top ten of a ranking (/blacksmith, /alchemist, /taekwon, /pk).
export function requestRanking(kind) {
  const bytes = packet(0x097c, 4)
  view(bytes).setUint16(2, Math.max(0, rankings.indexOf(kind)), true)
  return bytes
}

// CZ_REQNAME_BYGID2 (0x0369 in rAthena's clif_shuffle.hpp after 20180307): the name of a character by its
// number, online or not. The answer is ZC_ACK_REQNAME_BYGID (0x0af7).
export const requestCharacterName = charId => withId(0x0369, charId)

// ---- Pets (rAthena clif.cpp: clif_parse_CatchPet, clif_parse_PetMenu, clif_parse_ChangePetName,
// clif_parse_SelectEgg and clif_parse_SendEmotion) ----

// CZ_TRYCAPTURE_MONSTER (0x019f): tames `targetId` with the taming item just used.
export const catchPet = targetId => withId(0x019f, targetId)

// CZ_COMMAND_PET (0x01a1): 0 = status, 1 = feed, 2 = performance, 3 = return to the egg, 4 = take off the accessory.
export function petMenu(command) {
  const bytes = packet(0x01a1, 3)
  bytes[2] = command & 0xff
  return bytes
}

// CZ_RENAME_PET (0x01a5): renames the pet (once, unless the server allows more).
export function petRename(name) {
  const bytes = packet(0x01a5, 26)
  name24(bytes, 2, name)
  return bytes
}

// CZ_SELECT_PETEGG (0x01a7): hatches the egg at this inventory index, from the Pet Incubator's list.
export function selectPetEgg(index) {
  const bytes = packet(0x01a7, 4)
  view(bytes).setUint16(2, index, true)
  return bytes
}

// CZ_REQMAKINGITEM (0x018e, PACKETVER >= 20181121: 18B): Blacksmith forging & Alchemist pharmacy choice.
export function makeItem(itemId, materials = [0, 0, 0]) {
  const bytes = packet(0x018e, 18)
  const data = view(bytes)
  data.setUint32(2, itemId >>> 0, true)
  data.setUint32(6, (materials[0] ?? 0) >>> 0, true)
  data.setUint32(10, (materials[1] ?? 0) >>> 0, true)
  data.setUint32(14, (materials[2] ?? 0) >>> 0, true)
  return bytes
}

// CZ_EQUIPWIN_MICROSCOPE (0x02d6): requests another player's worn equipment window.
export const inspectEquipment = accountId => withId(0x02d6, accountId)

// CZ_CONFIG (0x02d8): server-side player configuration toggles (0 = allow others to view equipment).
export function setShowEquip(open) {
  const bytes = packet(0x02d8, 10)
  const data = view(bytes)
  data.setUint32(2, 0, true)
  data.setUint32(6, open ? 1 : 0, true)
  return bytes
}

// ---- NPC shops ----

// After ZC_SELECT_DEALTYPE: 0 opens the shop's goods, 1 the list of what the shop buys from the player.
export function shopDeal(npcId, sell) {
  const bytes = withId(0x00c5, npcId, 1)
  bytes[6] = sell ? 1 : 0
  return bytes
}

// Buys `{ id, amount }` items from the shop that is open.
export function shopBuy(items) {
  const bytes = packet(0x00c8, 4 + items.length * 6)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  items.forEach(({ id, amount }, slot) => {
    data.setUint16(4 + slot * 6, amount, true)
    data.setUint32(6 + slot * 6, id, true)
  })
  return bytes
}

// Sells `{ index, amount }` inventory entries to the shop that is open.
export function shopSell(items) {
  const bytes = packet(0x00c9, 4 + items.length * 4)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  items.forEach(({ index, amount }, slot) => {
    data.setUint16(4 + slot * 4, index, true)
    data.setUint16(6 + slot * 4, amount, true)
  })
  return bytes
}

export const shopClose = () => packet(0x09d4, 2)

// ---- trading ----

export const tradeRequest = accountId => withId(0x00e4, accountId)
export function tradeReply(accept) {
  const bytes = packet(0x00e6, 3)
  bytes[2] = accept ? 3 : 4
  return bytes
}
// Index 0 offers Zeny instead of an item.
export function tradeAdd(index, amount) {
  const bytes = packet(0x00e8, 8)
  view(bytes).setUint16(2, index, true)
  view(bytes).setInt32(4, amount, true)
  return bytes
}
export const tradeLock = () => packet(0x00eb, 2)
export const tradeCancel = () => packet(0x00ed, 2)
export const tradeCommit = () => packet(0x00ef, 2)

// ---- parties ----

function name24(bytes, offset, name) {
  const encoded = latin1(name).subarray(0, 23)
  bytes.set(encoded, offset)
}

// `shareItems`: every item goes to a random member instead of whoever picks it up.
export function partyCreate(name, { pickupShared = false, shareItems = false } = {}) {
  const bytes = packet(0x01e8, 28)
  name24(bytes, 2, name)
  bytes[26] = pickupShared ? 1 : 0
  bytes[27] = shareItems ? 1 : 0
  return bytes
}

export function partyInvite(characterName) {
  const bytes = packet(0x02c4, 26)
  name24(bytes, 2, characterName)
  return bytes
}

export function partyReply(partyId, accept) {
  const bytes = withId(0x02c7, partyId, 1)
  bytes[6] = accept ? 1 : 0
  return bytes
}

export const partyLeave = () => packet(0x0100, 2)

// CZ_PARTY_CONFIG (0x07d7, rAthena clif_parse_PartyChangeOption): leader changes EXP share and item distribution.
export function partyOption({ expShare = false, itemPickup = false, itemShare = false } = {}) {
  const bytes = packet(0x07d7, 8)
  view(bytes).setUint32(2, expShare ? 1 : 0, true)
  bytes[6] = itemPickup ? 1 : 0
  bytes[7] = itemShare ? 1 : 0
  return bytes
}

// CZ_PARTY_LEADER_CHANGE (0x07da, rAthena clif_parse_PartyChangeLeader): delegates party leadership to `accountId`.
export const partyDelegateLeader = accountId => withId(0x07da, accountId)

export function partyExpel(accountId, characterName) {
  const bytes = withId(0x0103, accountId, 24)
  name24(bytes, 6, characterName)
  return bytes
}

export function partyChat(name, message) {
  const body = latin1(`${name} : ${message}`)
  if (body.length > 200) throw new Error("Chat messages are limited to 200 characters.")
  const bytes = packet(0x0108, 5 + body.length)
  view(bytes).setUint16(2, bytes.length, true)
  bytes.set(body, 4)
  return bytes
}

// ---- quests ----

// CZ_ACTIVE_QUEST (0x02b6): puts a quest on hold (false) or takes it up again (true).
export function questActive(questId, active) {
  const bytes = withId(0x02b6, questId, 1)
  bytes[6] = active ? 1 : 0
  return bytes
}

// ---- guilds (rAthena clif_parse_Guild*; ids from clif_packetdb.hpp and packets.hpp at PACKETVER 20220406) ----

// CZ_REQ_MAKE_GUILD (0x0165): <char id>.L <guild name>.24B. The server takes an Emperium from the bag.
export function guildCreate(charId, name) {
  const bytes = withId(0x0165, charId, 24)
  name24(bytes, 6, name)
  return bytes
}
// CZ_REQ_GUILD_MENUINTERFACE: which tabs of the guild window this member may see.
export const guildMenu = () => packet(0x014d, 2)
// CZ_REQ_GUILD_MENU: 0 the guild and its allies, 1 the members, 2 the positions, 3 the skills, 4 the expelled.
export const guildPage = page => withId(0x014f, page)
// CZ_REQ_GUILD_EMBLEM_IMG
export const guildEmblem = guildId => withId(0x0151, guildId)
// CZ_REGISTER_GUILD_EMBLEM_IMG: <length>.W <zlib-packed bitmap> (the master's new emblem, client/guild-emblems.mjs).
export function guildEmblemUpload(packed) {
  const bytes = packet(0x0153, 4 + packed.length)
  view(bytes).setUint16(2, bytes.length, true)
  bytes.set(packed, 4)
  return bytes
}
// CZ_REQ_JOIN_GUILD2: invites a character by name (/guildinvite).
export function guildInvite(characterName) {
  const bytes = packet(0x0916, 26)
  name24(bytes, 2, characterName)
  return bytes
}
// CZ_JOIN_GUILD: <guild>.L <answer>.L, 1 joins.
export function guildReply(guildId, accept) {
  const bytes = withId(0x016b, guildId, 4)
  view(bytes).setInt32(6, accept ? 1 : 0, true)
  return bytes
}
// CZ_REQ_LEAVE_GUILD (0x0159) and CZ_REQ_BAN_GUILD (0x015b): <guild>.L <account>.L <char>.L <reason>.40B
function guildMember(code, guildId, accountId, charId, reason) {
  const bytes = withId(code, guildId, 48)
  view(bytes).setUint32(6, accountId, true)
  view(bytes).setUint32(10, charId, true)
  bytes.set(latin1(reason).subarray(0, 39), 14)
  return bytes
}
export const guildLeave = (guildId, accountId, charId, reason) => guildMember(0x0159, guildId, accountId, charId, reason)
export const guildExpel = (guildId, accountId, charId, reason) => guildMember(0x015b, guildId, accountId, charId, reason)
// CZ_GUILD_NOTICE: <guild>.L <subject>.60B <notice>.120B
export function guildNotice(guildId, subject, notice) {
  const bytes = withId(0x016e, guildId, 180)
  bytes.set(latin1(subject).subarray(0, 59), 6)
  bytes.set(latin1(notice).subarray(0, 119), 66)
  return bytes
}
// CZ_REG_CHANGE_GUILD_POSITIONINFO: { <position>.L <rights>.L <ranking>.L <tax>.L <name>.24B }*
export function guildPositions(positions) {
  const bytes = packet(0x0161, 4 + positions.length * 40)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  positions.forEach(({ id, mode, ranking = id, tax = 0, name }, slot) => {
    const at = 4 + slot * 40
    data.setInt32(at, id, true)
    data.setInt32(at + 4, mode, true)
    data.setInt32(at + 8, ranking, true)
    data.setInt32(at + 12, tax, true)
    name24(bytes, at + 16, name)
  })
  return bytes
}
// CZ_REQ_CHANGE_MEMBERPOS: { <account>.L <char>.L <position>.L }*
export function guildMemberPositions(members) {
  const bytes = packet(0x0155, 4 + members.length * 12)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  members.forEach(({ accountId, charId, position }, slot) => {
    data.setUint32(4 + slot * 12, accountId, true)
    data.setUint32(8 + slot * 12, charId, true)
    data.setInt32(12 + slot * 12, position, true)
  })
  return bytes
}
// CZ_GUILD_CHAT: "<name> : <message>", like the party's.
export function guildChat(name, message) {
  const body = latin1(`${name} : ${message}`)
  if (body.length > 200) throw new Error("Chat messages are limited to 200 characters.")
  const bytes = packet(0x017e, 5 + body.length)
  view(bytes).setUint16(2, bytes.length, true)
  bytes.set(body, 4)
  return bytes
}
// CZ_REQ_DISORGANIZE_GUILD: the guild's name, typed again, disbands it once the master is alone in it.
export function guildBreak(name) {
  const bytes = packet(0x015d, 42)
  bytes.set(latin1(name).subarray(0, 39), 2)
  return bytes
}
// CZ_REQ_ALLY_GUILD: <their account>.L <my account>.L <my char>.L; CZ_ALLY_GUILD: <inviter account>.L <answer>.L
export function guildAlly(targetId, accountId, charId) {
  const bytes = withId(0x0170, targetId, 8)
  view(bytes).setUint32(6, accountId, true)
  view(bytes).setUint32(10, charId, true)
  return bytes
}
export function guildAllyReply(inviterId, accept) {
  const bytes = withId(0x0172, inviterId, 4)
  view(bytes).setInt32(6, accept ? 1 : 0, true)
  return bytes
}
// CZ_REQ_HOSTILE_GUILD: the master of the other guild, nearby.
export const guildOppose = targetId => withId(0x0180, targetId)
// CZ_REQ_DELETE_RELATED_GUILD: <guild>.L <relation>.L (0 ally, 1 antagonist)
export function guildRelationDelete(guildId, relation) {
  const bytes = withId(0x0183, guildId, 4)
  view(bytes).setInt32(6, relation, true)
  return bytes
}

// ---- friends (clif_parse_FriendsList*) ----

// CZ_ADD_FRIENDS (0x0202 from the 2018-03-07 packet table on).
export function friendAdd(characterName) {
  const bytes = packet(0x0202, 26)
  name24(bytes, 2, characterName)
  return bytes
}
// CZ_ACK_REQ_ADD_FRIENDS: <account>.L <char>.L <answer>.L, 1 accepts.
export function friendReply(accountId, charId, accept) {
  const bytes = withId(0x0208, accountId, 8)
  view(bytes).setUint32(6, charId, true)
  view(bytes).setInt32(10, accept ? 1 : 0, true)
  return bytes
}
// CZ_DELETE_FRIENDS
export function friendRemove(accountId, charId) {
  const bytes = withId(0x0203, accountId, 4)
  view(bytes).setUint32(6, charId, true)
  return bytes
}

// ---- the original client's chat commands ----

// CZ_REQ_USER_COUNT (/who)
export const userCount = () => packet(0x00c1, 2)
// CZ_SETTING_WHISPER_PC (/ex name, /in name): <name>.24B <kind>.B, 0 blocks, 1 allows again.
export function whisperBlock(characterName, allow) {
  const bytes = packet(0x00cf, 27)
  name24(bytes, 2, characterName)
  bytes[26] = allow ? 1 : 0
  return bytes
}
// CZ_SETTING_WHISPER_STATE (/exall, /inall)
export function whisperBlockAll(allow) {
  const bytes = packet(0x00d0, 3)
  bytes[2] = allow ? 1 : 0
  return bytes
}
// CZ_REQ_WHISPER_LIST (/ex alone): the names blocked.
export const whisperBlockList = () => packet(0x00d3, 2)

// ---- the skill bar, which the server keeps with the character ----

// Slot `index` (0 to 37) of bar `tab`; `skill` false means an item. An empty slot has id 0.
export function setHotkey(tab, index, { skill = false, id = 0, count = 0 } = {}) {
  const bytes = packet(0x0b21, 13)
  const data = view(bytes)
  data.setUint16(2, tab, true)
  data.setUint16(4, index, true)
  bytes[6] = skill ? 1 : 0
  data.setUint32(7, id, true)
  data.setInt16(11, count, true)
  return bytes
}

export function dropItem(index, count) {
  const bytes = packet(0x0363, 6)
  view(bytes).setUint16(2, index, true)
  view(bytes).setUint16(4, count, true)
  return bytes
}

export function npcNumber(id, value) {
  const bytes = packet(0x0143, 10)
  view(bytes).setUint32(2, id, true)
  view(bytes).setInt32(6, value, true)
  return bytes
}

export function npcText(id, value) {
  const body = latin1(value)
  const bytes = packet(0x01d5, 9 + body.length)
  view(bytes).setUint16(2, bytes.length, true)
  view(bytes).setUint32(4, id, true)
  bytes.set(body, 8)
  return bytes
}

// ---- whispers ----

// A private message to the character called `name`. A name that starts with "npc:" reaches a script on the
// server instead (rAthena's OnWhisperGlobal), which is how Bifrost asks for one of several storages.
export function whisper(name, message) {
  const target = latin1(name)
  const body = latin1(message)
  if (!target.length || target.length > 23) throw new Error("A character name has 1 to 23 letters.")
  if (body.length > 200) throw new Error("Chat messages are limited to 200 characters.")
  const bytes = packet(0x0096, 28 + body.length + 1)
  view(bytes).setUint16(2, bytes.length, true)
  bytes.set(target, 4)
  bytes.set(body, 28)
  return bytes
}

// ---- storage ----

function moveItem(code, index, amount) {
  const bytes = packet(code, 8)
  view(bytes).setUint16(2, index, true)
  view(bytes).setUint32(4, amount, true)
  return bytes
}

// `index` is the item's index in the inventory, or in the storage, as the server listed it.
export const storagePut = (index, amount) => moveItem(0x0364, index, amount)
export const storageTake = (index, amount) => moveItem(0x0365, index, amount)
// CZ_CLOSE_STORE keeps the id it was given in 2005; 0x00f7, its first id, means something else by now.
export const storageClose = () => packet(0x0193, 2)

// Battleground queue (rAthena clif.cpp, feature.bgqueue). `name` is the battleground's Name in
// db/battleground_db.yml, such as "KVM (Level 80 and up)".
export const battlegroundQueueKinds = Object.freeze({ solo: 1, party: 2, guild: 4 })

// CZ_REQ_ENTRY_QUEUE_APPLY: 0x08d7 <queue type>.W <battleground name>.24B
export function battlegroundApply(name, kind = battlegroundQueueKinds.solo) {
  const bytes = packet(0x08d7, 28)
  view(bytes).setUint16(2, kind, true)
  name24(bytes, 4, name)
  return bytes
}

// CZ_REQ_ENTRY_QUEUE_CANCEL: 0x08da <battleground name>.24B
export function battlegroundCancel(name) {
  const bytes = packet(0x08da, 26)
  name24(bytes, 2, name)
  return bytes
}

// CZ_REPLY_LOBBY_ADMISSION: 0x08e0 <result>.B <battleground name>.24B <lobby name>.24B; 1 accepts, 2 declines.
export function battlegroundAdmission(accept, name, lobby = name) {
  const bytes = packet(0x08e0, 51)
  bytes[2] = accept ? 1 : 2
  name24(bytes, 3, name)
  name24(bytes, 27, lobby)
  return bytes
}


// ---- chat rooms (rAthena chat.cpp; clif_parse_CreateChatRoom and its neighbours in clif.cpp) ----

// CZ_CREATE_CHATROOM (0x00d5) and CZ_CHANGE_CHATROOM (0x00de): <length>.W <limit>.W <public>.B <password>.8B <title>.?B,
// the title without its terminating zero (rAthena reads packetSize - 15 bytes of it).
function chatRoomSettings(code, { title, limit, pub, password = "" }) {
  const name = latin1(title).subarray(0, 36)
  const bytes = packet(code, 15 + name.length)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  data.setUint16(4, Math.max(2, Math.min(20, limit)), true)
  bytes[6] = pub ? 1 : 0
  bytes.set(latin1(password).subarray(0, 8), 7)
  bytes.set(name, 15)
  return bytes
}
export const chatRoomCreate = settings => chatRoomSettings(0x00d5, settings)
export const chatRoomChange = settings => chatRoomSettings(0x00de, settings)
// CZ_REQ_ENTER_ROOM: <chat id>.L <password>.8B
export function chatRoomJoin(chatId, password = "") {
  const bytes = withId(0x00d9, chatId, 8)
  bytes.set(latin1(password).subarray(0, 8), 6)
  return bytes
}
// CZ_REQ_ROLE_CHANGE: <role>.L <name>.24B, role 0 makes that member the owner.
export function chatRoomOwner(name) {
  const bytes = withId(0x00e0, 0, 24)
  name24(bytes, 6, name)
  return bytes
}
// CZ_REQ_EXPEL_MEMBER: <name>.24B
export function chatRoomKick(name) {
  const bytes = packet(0x00e2, 26)
  name24(bytes, 2, name)
  return bytes
}
// CZ_EXIT_ROOM
export const chatRoomLeave = () => packet(0x00e3, 2)

// ---- the cart and vending (rAthena vending.cpp; clif_parse_OpenVending and its neighbours in clif.cpp) ----

// CZ_MOVE_ITEM_FROM_BODY_TO_CART and CZ_MOVE_ITEM_FROM_CART_TO_BODY: <index>.W <amount>.L, the bag's or the cart's index.
export const cartPut = (index, amount) => moveItem(0x0126, index, amount)
export const cartTake = (index, amount) => moveItem(0x0127, index, amount)
// CZ_MOVE_ITEM_FROM_CART_TO_STORE (0x0128) and CZ_MOVE_ITEM_FROM_STORE_TO_CART (0x0129): direct transfer between
// cart and open Kafra or Guild storage (rAthena clif_parse_MoveToKafraFromCart / clif_parse_MoveFromKafraToCart).
export const cartToStorage = (index, amount) => moveItem(0x0128, index, amount)
export const storageToCart = (index, amount) => moveItem(0x0129, index, amount)

// CZ_REQ_OPENSTORE2 (0x01b2): <length>.W <shop name>.80B <open>.B { <cart index>.W <amount>.W <price>.L }*. The
// shop opens with 1; 0 with no name gives up the shop the Vending skill offered (rAthena stops at the empty name).
export function vendingOpen(title, items) {
  const bytes = packet(0x01b2, 85 + items.length * 8)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  bytes.set(latin1(title).subarray(0, 79), 4)
  bytes[84] = 1
  items.forEach(({ index, amount, price }, slot) => {
    data.setUint16(85 + slot * 8, index, true)
    data.setUint16(87 + slot * 8, amount, true)
    data.setUint32(89 + slot * 8, price, true)
  })
  return bytes
}
export function vendingCancel() {
  const bytes = packet(0x01b2, 85)
  view(bytes).setUint16(2, bytes.length, true)
  return bytes
}
// CZ_REQ_CLOSESTORE
export const vendingClose = () => packet(0x012e, 2)
// CZ_REQ_BUY_FROMMC: <vendor's account>.L, which answers with the shop's goods.
export const vendingBrowse = accountId => withId(0x0130, accountId)
// CZ_PC_PURCHASE_ITEMLIST_FROMMC2 (0x0801): <length>.W <vendor's account>.L <shop number>.L { <amount>.W <cart index>.W }*
export function vendingBuy(accountId, shopId, items) {
  const bytes = packet(0x0801, 12 + items.length * 4)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  data.setUint32(4, accountId, true)
  data.setUint32(8, shopId, true)
  items.forEach(({ index, amount }, slot) => {
    data.setUint16(12 + slot * 4, amount, true)
    data.setUint16(14 + slot * 4, index, true)
  })
  return bytes
}

// ---- mail (RODEX; clif_parse_Mail_* in rAthena's clif.cpp for clients from 2017-04-19 on) ----

// A mail's number is 64 bits wide on the wire.
function withMail(code, size, mailId, inbox, inboxFirst) {
  const bytes = packet(code, size)
  const data = view(bytes)
  if (inboxFirst) {
    bytes[2] = inbox
    data.setBigUint64(3, BigInt(mailId), true)
  } else {
    data.setBigUint64(2, BigInt(mailId), true)
    bytes[10] = inbox
  }
  return bytes
}
// CZ_OPEN_MAILBOX2 (0x0ac0) and CZ_REQ_REFRESH_MAIL_LIST2 (0x0ac1): <mail id>.Q <unknown>.16B; the server answers with
// every mail (ZC_ACK_MAIL_LIST3).
export const mailOpen = () => packet(0x0ac0, 26)
export const mailRefresh = () => packet(0x0ac1, 26)
// CZ_CLOSE_MAILBOX
export const mailClose = () => packet(0x09e9, 2)
// CZ_REQ_READ_MAIL and CZ_REQ_DELETE_MAIL: <inbox>.B <mail id>.Q
export const mailRead = (mailId, inbox = 0) => withMail(0x09ea, 11, mailId, inbox, true)
export const mailDelete = (mailId, inbox = 0) => withMail(0x09f5, 11, mailId, inbox, true)
// CZ_REQ_ZENY_FROM_MAIL and CZ_REQ_ITEM_FROM_MAIL: <mail id>.Q <inbox>.B
export const mailTakeZeny = (mailId, inbox = 0) => withMail(0x09f1, 11, mailId, inbox, false)
export const mailTakeItems = (mailId, inbox = 0) => withMail(0x09f3, 11, mailId, inbox, false)
// CZ_REQ_OPEN_WRITE_MAIL: <receiver>.24B, which has to come before anything is attached or sent.
export function mailWrite(receiver) {
  const bytes = packet(0x0a08, 26)
  name24(bytes, 2, receiver)
  return bytes
}
// CZ_REQ_CANCEL_WRITE_MAIL
export const mailCancel = () => packet(0x0a03, 2)
// CZ_CHECKNAME2 (0x0b97): <name>.24B <own character>.B; ZC_CHECKNAME answers with the character's job and level.
export function mailCheckName(name) {
  const bytes = packet(0x0b97, 27)
  name24(bytes, 2, name)
  return bytes
}
// CZ_REQ_ADD_ITEM_TO_MAIL and CZ_REQ_REMOVE_ITEM_MAIL: <bag index>.W <amount>.W
function mailItem(code, index, amount) {
  const bytes = packet(code, 6)
  view(bytes).setUint16(2, index, true)
  view(bytes).setUint16(4, amount, true)
  return bytes
}
export const mailAttach = (index, amount) => mailItem(0x0a04, index, amount)
export const mailDetach = (index, amount) => mailItem(0x0a06, index, amount)
// CZ_REQ_WRITE_MAIL2 (0x0a6e): <length>.W <receiver>.24B <sender>.24B <zeny>.Q <title length>.W <text length>.W
// <receiver's char>.L <title>.?B <text>.?B. Both lengths count the closing zero (rAthena copies one byte less).
export function mailSend({ receiver, sender, zeny = 0, title, text = "", receiverId = 0 }) {
  const head = latin1(title).subarray(0, 39)
  const body = latin1(text).subarray(0, 499)
  const bytes = packet(0x0a6e, 68 + head.length + 1 + body.length + 1)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  name24(bytes, 4, receiver)
  name24(bytes, 28, sender)
  data.setBigUint64(52, BigInt(Math.max(0, Math.floor(zeny))), true)
  data.setUint16(60, head.length + 1, true)
  data.setUint16(62, body.length + 1, true)
  data.setUint32(64, receiverId, true)
  bytes.set(head, 68)
  bytes.set(body, 68 + head.length + 1)
  return bytes
}

// ---- the party booking board (clif_parse_PartyBooking* in rAthena's clif.cpp, party_booking_* in party.cpp) ----

// A job a party asks for is a job id; an empty place is -1.
const bookingJobs = jobs => Array.from({ length: 6 }, (_, slot) => jobs[slot] ?? -1)

// CZ_PARTY_BOOKING_REQ_REGISTER (0x0802): <level>.W <map>.W { <job>.W }*6. The packet table of this client version
// names only the first two positions, but rAthena keeps the jobs' position from the 2009 table, and reads them
// right (checked against the live server).
export function bookingRegister(level, map, jobs = []) {
  const bytes = packet(0x0802, 18)
  const data = view(bytes)
  data.setInt16(2, level, true)
  data.setInt16(4, map, true)
  bookingJobs(jobs).forEach((job, slot) => data.setInt16(6 + slot * 2, job, true))
  return bytes
}
// CZ_PARTY_BOOKING_REQ_UPDATE (0x0808): { <job>.W }*6
export function bookingUpdate(jobs = []) {
  const bytes = packet(0x0808, 14)
  const data = view(bytes)
  bookingJobs(jobs).forEach((job, slot) => data.setInt16(2 + slot * 2, job, true))
  return bytes
}
// CZ_PARTY_BOOKING_REQ_SEARCH (0x0804): <level>.W <map>.W <job>.W <from index>.L <how many>.W. Level 0, map 0 and job
// -1 match anything; rAthena matches a map or a job, never both at once.
export function bookingSearch({ level = 0, map = 0, job = -1, from = 0, count = 10 } = {}) {
  const bytes = packet(0x0804, 14)
  const data = view(bytes)
  data.setInt16(2, level, true)
  data.setInt16(4, map, true)
  data.setInt16(6, job, true)
  data.setUint32(8, from, true)
  data.setInt16(12, count, true)
  return bytes
}
// CZ_PARTY_BOOKING_REQ_DELETE (0x0806)
export const bookingDelete = () => packet(0x0806, 2)

// ---- buying stores (rAthena buyingstore.cpp, PACKETVER 20220406: 32-bit item ids) ----

// CZ_REQ_OPEN_BUYING_STORE (0x0811): <len>.W <zenyLimit>.L <result>.B <storeName>.80B { <itemId>.L <amount>.W <price>.L }*
export function buyingStoreOpen(title, zenyLimit, items) {
  const bytes = packet(0x0811, 89 + items.length * 10)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  data.setUint32(4, Math.max(0, Math.floor(zenyLimit)), true)
  bytes[8] = 1
  bytes.set(latin1(title).subarray(0, 79), 9)
  items.forEach(({ id, amount, price }, slot) => {
    const at = 89 + slot * 10
    data.setUint32(at, id >>> 0, true)
    data.setUint16(at + 4, amount, true)
    data.setUint32(at + 6, price >>> 0, true)
  })
  return bytes
}
export function buyingStoreCancel() {
  const bytes = packet(0x0811, 89)
  view(bytes).setUint16(2, bytes.length, true)
  return bytes
}
export const buyingStoreClose = () => packet(0x0815, 2)
export const buyingStoreBrowse = accountId => withId(0x0817, accountId)
// CZ_REQ_TRADE_BUYING_STORE (0x0819): <len>.W <AID>.L <storeId>.L { <index>.W <itemId>.L <amount>.W }*
export function buyingStoreSell(accountId, storeId, items) {
  const bytes = packet(0x0819, 12 + items.length * 8)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  data.setUint32(4, accountId >>> 0, true)
  data.setUint32(8, storeId >>> 0, true)
  items.forEach(({ index, id, amount }, slot) => {
    const at = 12 + slot * 8
    data.setInt16(at, index, true)
    data.setUint32(at + 2, id >>> 0, true)
    data.setUint16(at + 6, amount, true)
  })
  return bytes
}

// ---- Universal Catalog / Search Store (rAthena searchstore.cpp, PACKETVER 20220406) ----

// CZ_SEARCH_STORE_INFO (0x0835): <len>.W <searchType>.B <maxPrice>.L <minPrice>.L <itemsCount>.B <cardsCount>.B { <itemId>.L }*
export function searchStore({ searchType = 0, maxPrice = 0, minPrice = 0, items = [], cards = [] } = {}) {
  const all = [...items, ...cards]
  const bytes = packet(0x0835, 15 + all.length * 4)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  bytes[4] = searchType & 1
  data.setUint32(5, Math.max(0, Math.floor(maxPrice)), true)
  data.setUint32(9, Math.max(0, Math.floor(minPrice)), true)
  bytes[13] = items.length & 0xff
  bytes[14] = cards.length & 0xff
  all.forEach((id, i) => data.setUint32(15 + i * 4, id >>> 0, true))
  return bytes
}
export const searchStoreNextPage = () => packet(0x0838, 2)
export const searchStoreClose = () => packet(0x083b, 2)
export function searchStoreClick(accountId, storeId) {
  const bytes = packet(0x083c, 10)
  const data = view(bytes)
  data.setUint32(2, accountId >>> 0, true)
  data.setUint32(6, storeId >>> 0, true)
  return bytes
}

// ---- Cash Shops & NPC Market Shops (rAthena clif.cpp, PACKETVER 20220406) ----

// CZ_PC_BUY_CASH_POINT_ITEM (0x0288): <len>.W <kafraPoints>.L <count>.W { <amount>.W <itemId>.L }*
export function cashShopBuy(kafraPoints, items) {
  const bytes = packet(0x0288, 10 + items.length * 6)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  data.setUint32(4, Math.max(0, Math.floor(kafraPoints)), true)
  data.setUint16(8, items.length, true)
  items.forEach(({ id, amount }, slot) => {
    const at = 10 + slot * 6
    data.setUint16(at, amount, true)
    data.setUint32(at + 2, id >>> 0, true)
  })
  return bytes
}
export const mainCashShopOpen = () => packet(0x0844, 2)
export const mainCashShopList = () => packet(0x08c9, 2)
export const mainCashShopClose = () => packet(0x084a, 2)
// CZ_SE_PC_BUY_CASHITEM_LIST (0x0848): <len>.W <count>.W <kafraPoints>.L { <itemId>.L <amount>.L <tab>.W }*
export function mainCashShopBuy(kafraPoints, items) {
  const bytes = packet(0x0848, 10 + items.length * 10)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  data.setUint16(4, items.length, true)
  data.setUint32(6, Math.max(0, Math.floor(kafraPoints)), true)
  items.forEach(({ id, amount, tab = 0 }, slot) => {
    const at = 10 + slot * 10
    data.setUint32(at, id >>> 0, true)
    data.setUint32(at + 4, amount >>> 0, true)
    data.setUint16(at + 8, tab, true)
  })
  return bytes
}
// CZ_NPC_MARKET_PURCHASE (0x09d6): <len>.W { <itemId>.L <qty>.L }*
export function marketShopBuy(items) {
  const bytes = packet(0x09d6, 4 + items.length * 8)
  const data = view(bytes)
  data.setUint16(2, bytes.length, true)
  items.forEach(({ id, amount }, slot) => {
    const at = 4 + slot * 8
    data.setUint32(at, id >>> 0, true)
    data.setInt32(at + 4, amount, true)
  })
  return bytes
}
export const marketShopClose = () => packet(0x09d8, 2)

// ---- Auction House (rAthena clif_parse_Auction_*, PACKETVER 20220406) ----

// CZ_AUCTION_CREATE (0x024b): <type>.W (0 = cancel registration, 1 = close window)
export function auctionCancelReg(type = 1) {
  const bytes = packet(0x024b, 4)
  view(bytes).setUint16(2, type, true)
  return bytes
}
// CZ_AUCTION_ADD_ITEM (0x024c): <index>.W <amount>.L
export const auctionSetItem = (index, amount = 1) => moveItem(0x024c, index, amount)
// CZ_AUCTION_ADD (0x024d): <nowPrice>.L <buyNow>.L <hours>.W
export function auctionRegister(nowPrice, buyNow, hours = 12) {
  const bytes = packet(0x024d, 12)
  const data = view(bytes)
  data.setUint32(2, Math.max(1, Math.floor(nowPrice)), true)
  data.setUint32(6, Math.max(0, Math.floor(buyNow)), true)
  data.setUint16(10, Math.max(1, Math.min(48, Math.floor(hours))), true)
  return bytes
}
export const auctionCancel = auctionId => withId(0x024e, auctionId)
// CZ_AUCTION_BUY (0x024f): <auctionId>.L <money>.L
export function auctionBid(auctionId, money) {
  const bytes = withId(0x024f, auctionId, 4)
  view(bytes).setUint32(6, Math.max(1, Math.floor(money)), true)
  return bytes
}
// CZ_AUCTION_ITEM_SEARCH (0x0251): <type>.W <auctionId>.L <text>.24B <page>.W
export function auctionSearch({ type = 0, auctionId = 0, text = "", page = 1 } = {}) {
  const bytes = packet(0x0251, 34)
  const data = view(bytes)
  data.setUint16(2, type, true)
  data.setUint32(4, auctionId >>> 0, true)
  name24(bytes, 8, text)
  data.setUint16(32, Math.max(1, page), true)
  return bytes
}
// CZ_AUCTION_REQ_MY_INFO (0x025c): <type>.W (0 = selling, 1 = buying)
export function auctionMyInfo(type = 0) {
  const bytes = packet(0x025c, 4)
  view(bytes).setUint16(2, type, true)
  return bytes
}
export const auctionClose = auctionId => withId(0x025d, auctionId)
