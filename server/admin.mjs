// Admin-only local HTTP server and API for managing Bifrost's Pre-Renewal rAthena server:
// server rates, gameplay rules, MOTD, registration lock, custom battle_conf, accounts, storages,
// characters, inventory, item grants with cards/refine, guilds, parties, live logs, and SQL backups.
//
// Security model:
// - Binds strictly to 127.0.0.1 on its own dedicated port (never exposed to --share / cloudflared).
// - Rejects any request carrying reverse-proxy headers (CF-Connecting-IP, X-Forwarded-For, Forwarded).
// - Every /api/* endpoint requires `Authorization: Bearer <adminToken>` checked in constant time.
import { spawnSync } from "node:child_process"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createLlmResponder, defaultLlmConfig } from "./bots/llm.mjs"
import { costumeGuide } from "./world/costume-guide.mjs"
import { qrSvg } from "./qr.mjs"
import { readVersion, updateStatus } from "./releases.mjs"

const uiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "admin-ui")
const ratesFile = root => path.join(root, ".bifrost", "admin-rates.json")

export const npcCatalog = Object.freeze([
  // Progression systems
  { key: "huntingBoard", group: "progression", name: "Bounty Board & Leveling Guide", detail: "Bracketed Lv 1-99 Pre-RE hunting quests awarding EXP, Zeny & Kafra Points (prontera 151,185)" },
  { key: "milestones", group: "progression", name: "Milestone Rewards Manager", detail: "One-time Lv 10/30/50/70/90/99 & Rebirth packs (prontera 148,185)" },
  { key: "mvpBounty", group: "progression", name: "MVP & Mini-Boss KP Bounties", detail: "Awards Kafra Points on every Pre-RE MVP (40 KP + 20 KP party) & Mini-Boss (10 KP) kill" },
  { key: "cashBoutique", group: "progression", name: "Kafra Reward Boutique", detail: "Earnable Cash Shop replacement using #KAFRAPOINTS (Manuals, Bubble Gum, Gym Pass, Enriched Ores, Headgears; prontera 158,185)" },
  { key: "restedExp", group: "progression", name: "Rested EXP", detail: "Bifrost's own: time logged out builds a bonus (faster in a town, up to 1.5 levels); monsters give double EXP until it is used up" },
  { key: "levelingGuide", group: "progression", name: "Where to Level guide", detail: "Bifrost's own: an in-game guide (Alt+L) to the fields and dungeons that suit a character's level, with the monsters, their weaknesses and the way there" },
  { key: "jobMaster", group: "progression", name: "Progressive Job Master", detail: "Changes job at authentic Job 10 / 40-50 / Lv 99 Rebirth milestones without free levels (prontera 153,193)" },
  // Quality of Life
  { key: "warper", group: "qol", name: "Warper NPC", detail: "Town (or Town + Field + Dungeon) warper in Prontera & towns" },
  { key: "healer", group: "qol", name: "Healer & Buffer", detail: "Full HP/SP restore plus Blessing & Increase AGI (prontera 146,193)" },
  { key: "stylist", group: "qol", name: "Stylist", detail: "Hair style, hair dye, and clothes palette changer (prontera 167,193)" },
  { key: "cardRemover", group: "qol", name: "Card Remover", detail: "Safely unslots compounded cards from gear (prontera 164,193)" },
  { key: "platinumSkills", group: "qol", name: "Platinum Skills NPC", detail: "Instant quest/platinum skills without doing the fetch quests (prontera 152,193)" },
  { key: "classSupplies", group: "qol", name: "Class Supply Sellers", detail: "Arrows, traps, gemstones, bullets, kunai, bottles, and standard potions (prontera 143-170,180)" },
  { key: "consumablesShop", group: "qol", name: "Consumables & MVP Shop", detail: "Yggdrasil Berries/Seeds, Convex Mirrors, Token of Siegfried, +10 Foods, Scrolls (prontera 155,180)" },
  // Sandbox / Build Testing
  { key: "trainer", group: "sandbox", name: "Sandbox Trainer", detail: "Instant max levels, any job with full skill points, max stats, free Zeny (prontera 149,193)" },
  { key: "refineMaster", group: "sandbox", name: "100% Safe Refine Master", detail: "Guaranteed +1 to +10 weapon/armor refining with zero break chance (prontera 161,193)" },
  { key: "itemSearch", group: "sandbox", name: "Global Item Search", detail: "Search and buy any Pre-RE item by ID or partial name across all categories (prontera 155,193)" },
  { key: "gearShops", group: "sandbox", name: "Weapons / Armor / Headgear Shops", detail: "Direct Zeny shops for all Pre-RE equipment (prontera 159-165,188)" },
  { key: "cardShops", group: "sandbox", name: "Normal Cards A-Z Shops", detail: "Alphabetical shops selling regular monster cards (prontera 140-149,188)" },
  { key: "mvpCardShop", group: "sandbox", name: "MVP Cards Shop", detail: "Direct shop selling Pre-RE MVP boss cards (prontera 152,188)" },
  // Battlegrounds
  { key: "bgRecruiter", group: "battleground", name: "Battleground Recruiter", detail: "Beside the Kafra of 14 towns without Maroll's own recruiter: sends players to the battleground lobby and explains the Battlegrounds window (Alt+B)" },
])

// Battleground bots (Bifrost's own): how their gear is chosen (server/bots/builds.mjs, gearForTier).
export const battlegroundTiers = Object.freeze(["budget", "standard", "bis"])

// Bifrost's own NPCs are off until the host turns them on, so a new server plays like the original game.
// The admin page and `npm start -- --helpers on` turn them on.
export const defaultNpcs = Object.freeze(Object.fromEntries(npcCatalog.map(item => [item.key, false])))
export const allNpcs = Object.freeze(Object.fromEntries(npcCatalog.map(item => [item.key, true])))

const npcsWith = enabledKeys => {
  const on = new Set(enabledKeys)
  return Object.freeze(Object.fromEntries(npcCatalog.map(item => [item.key, on.has(item.key)])))
}

export const defaultRates = Object.freeze({
  baseExp: 1,
  jobExp: 1,
  questExp: 1,
  mvpExp: 1,
  dropCommon: 1,
  dropEquip: 1,
  dropCard: 1,
  dropMvp: 1,
  dropHeal: 1,
  dropUse: 1,
  mvpHpRate: 100,
  maxAspd: 190,
  maxStat: 99,
  instantCastDex: 150,
  deathPenaltyBase: 1,
  deathPenaltyJob: 1,
  partyShareGap: 15,
  partyEvenBonus: 0,
  multiLevelUp: true,
  unlimitedArrows: false,
  noSkillItems: false,
  pkMode: false,
  playerCommands: false,
  allowRegister: true,
  helpers: false,
  startPoint: "prontera",
  warperMode: "all",
  npcs: defaultNpcs,
  // Bot players who wait in the KVM (Level 80 and up), Tierra Gorge and Flavius queues, so one player joining starts a match.
  battlegroundBots: false,
  battlegroundTier: "standard",
  // Broadcast server-wide announcements when a battleground queue is filling up or starting.
  battlegroundAnnounce: true,
  // Bifrost's own: strong bot players now and then form a squad and hunt an MVP on their own. Applies live.
  botMvpHunts: true,
  // Bifrost's own: each start of the bots gives a signed-out bot below its starting 5,000,000 zeny that back.
  // Applies at the bots' next start.
  botZenyRefill: false,
  // Optional LLM conversational chat for bot players (Ollama or OpenAI-compatible API). Applies live.
  llmEnabled: defaultLlmConfig.enabled,
  llmEndpoint: defaultLlmConfig.endpoint,
  llmModel: defaultLlmConfig.model,
  llmApiKey: defaultLlmConfig.apiKey,
  motd: "",
  customBattleConf: "",
})

export const ratePresets = Object.freeze([
  { id: "classic", name: "1x", rates: { baseExp: 1, jobExp: 1, questExp: 1, mvpExp: 1, dropCommon: 1, dropEquip: 1, dropCard: 1, dropMvp: 1, dropHeal: 1, dropUse: 1 } },
  { id: "low", name: "5x", rates: { baseExp: 5, jobExp: 5, questExp: 5, mvpExp: 5, dropCommon: 5, dropEquip: 5, dropCard: 3, dropMvp: 3, dropHeal: 5, dropUse: 5 } },
  { id: "mid", name: "10x", rates: { baseExp: 10, jobExp: 10, questExp: 10, mvpExp: 10, dropCommon: 10, dropEquip: 10, dropCard: 5, dropMvp: 5, dropHeal: 10, dropUse: 10 } },
  { id: "high", name: "50x", rates: { baseExp: 50, jobExp: 50, questExp: 50, mvpExp: 50, dropCommon: 25, dropEquip: 25, dropCard: 15, dropMvp: 10, dropHeal: 25, dropUse: 25 } },
  { id: "fun", name: "100x", rates: { baseExp: 100, jobExp: 100, questExp: 100, mvpExp: 100, dropCommon: 50, dropEquip: 50, dropCard: 25, dropMvp: 20, dropHeal: 50, dropUse: 50 } },
])

export const serverPresets = Object.freeze([
  {
    id: "kro",
    name: "Official 1x",
    summary: "1x rates, new characters start on the Novice training grounds, no helper NPCs.",
    patch: {
      baseExp: 1, jobExp: 1, questExp: 1, mvpExp: 1,
      dropCommon: 1, dropEquip: 1, dropCard: 1, dropMvp: 1, dropHeal: 1, dropUse: 1,
      mvpHpRate: 100, deathPenaltyBase: 1, deathPenaltyJob: 1, partyShareGap: 15, partyEvenBonus: 0,
      startPoint: "novice_grounds", warperMode: "towns_only", helpers: false, playerCommands: false,
      npcs: npcsWith([]),
    },
  },
  {
    id: "smooth",
    name: "5x with friends",
    summary: "5x EXP and drops, 3x cards and MVP drops, 20% more EXP for even-share parties. Bounty Board, Rested EXP and the Where to Level guide, milestones, Kafra Boutique and helper NPCs; no gear or card shops.",
    patch: {
      baseExp: 5, jobExp: 5, questExp: 5, mvpExp: 5,
      dropCommon: 5, dropEquip: 5, dropCard: 3, dropMvp: 3, dropHeal: 5, dropUse: 5,
      mvpHpRate: 100, deathPenaltyBase: 1, deathPenaltyJob: 1, partyShareGap: 15, partyEvenBonus: 20,
      startPoint: "prontera", warperMode: "towns_only", helpers: true, playerCommands: true,
      npcs: npcsWith(["huntingBoard", "restedExp", "levelingGuide", "milestones", "mvpBounty", "cashBoutique", "jobMaster", "warper", "healer", "stylist", "cardRemover", "classSupplies"]),
    },
  },
  {
    id: "midrate",
    name: "10x",
    summary: "10x EXP and drops, 5x cards and MVP drops, a Warper to every map, all progression and helper NPCs; no gear or card shops.",
    patch: {
      baseExp: 10, jobExp: 10, questExp: 10, mvpExp: 10,
      dropCommon: 10, dropEquip: 10, dropCard: 5, dropMvp: 5, dropHeal: 10, dropUse: 10,
      mvpHpRate: 100, deathPenaltyBase: 0, deathPenaltyJob: 0, partyShareGap: 20, partyEvenBonus: 25,
      startPoint: "prontera", warperMode: "all", helpers: true, playerCommands: true,
      npcs: npcsWith(["huntingBoard", "restedExp", "levelingGuide", "milestones", "mvpBounty", "cashBoutique", "jobMaster", "warper", "healer", "stylist", "cardRemover", "platinumSkills", "classSupplies", "consumablesShop"]),
    },
  },
  {
    id: "sandbox",
    name: "Sandbox",
    summary: "50x rates and every Prontera NPC: the Trainer, safe refining, item search, gear and card shops. For trying out builds.",
    patch: {
      baseExp: 50, jobExp: 50, questExp: 50, mvpExp: 50,
      dropCommon: 25, dropEquip: 25, dropCard: 15, dropMvp: 10, dropHeal: 25, dropUse: 25,
      mvpHpRate: 100, deathPenaltyBase: 0, deathPenaltyJob: 0, partyShareGap: 99, partyEvenBonus: 20,
      startPoint: "prontera", warperMode: "all", helpers: true, playerCommands: true,
      npcs: allNpcs,
    },
  },
])

export const preRenewalJobs = Object.freeze([
  { id: 0, name: "Novice", tier: "Novice" },
  { id: 1, name: "Swordman", tier: "First" },
  { id: 2, name: "Magician", tier: "First" },
  { id: 3, name: "Archer", tier: "First" },
  { id: 4, name: "Acolyte", tier: "First" },
  { id: 5, name: "Merchant", tier: "First" },
  { id: 6, name: "Thief", tier: "First" },
  { id: 7, name: "Knight", tier: "Second" },
  { id: 8, name: "Priest", tier: "Second" },
  { id: 9, name: "Wizard", tier: "Second" },
  { id: 10, name: "Blacksmith", tier: "Second" },
  { id: 11, name: "Hunter", tier: "Second" },
  { id: 12, name: "Assassin", tier: "Second" },
  { id: 14, name: "Crusader", tier: "Second" },
  { id: 15, name: "Monk", tier: "Second" },
  { id: 16, name: "Sage", tier: "Second" },
  { id: 17, name: "Rogue", tier: "Second" },
  { id: 18, name: "Alchemist", tier: "Second" },
  { id: 19, name: "Bard", tier: "Second" },
  { id: 20, name: "Dancer", tier: "Second" },
  { id: 4001, name: "Novice High", tier: "Transcendent" },
  { id: 4002, name: "Swordman High", tier: "Transcendent" },
  { id: 4003, name: "Magician High", tier: "Transcendent" },
  { id: 4004, name: "Archer High", tier: "Transcendent" },
  { id: 4005, name: "Acolyte High", tier: "Transcendent" },
  { id: 4006, name: "Merchant High", tier: "Transcendent" },
  { id: 4007, name: "Thief High", tier: "Transcendent" },
  { id: 4008, name: "Lord Knight", tier: "Transcendent" },
  { id: 4009, name: "High Priest", tier: "Transcendent" },
  { id: 4010, name: "High Wizard", tier: "Transcendent" },
  { id: 4011, name: "Whitesmith", tier: "Transcendent" },
  { id: 4012, name: "Sniper", tier: "Transcendent" },
  { id: 4013, name: "Assassin Cross", tier: "Transcendent" },
  { id: 4015, name: "Paladin", tier: "Transcendent" },
  { id: 4016, name: "Champion", tier: "Transcendent" },
  { id: 4017, name: "Professor", tier: "Transcendent" },
  { id: 4018, name: "Stalker", tier: "Transcendent" },
  { id: 4019, name: "Creator", tier: "Transcendent" },
  { id: 4020, name: "Clown", tier: "Transcendent" },
  { id: 4021, name: "Gypsy", tier: "Transcendent" },
  { id: 23, name: "Super Novice", tier: "Extended" },
  { id: 24, name: "Gunslinger", tier: "Extended" },
  { id: 25, name: "Ninja", tier: "Extended" },
  { id: 4046, name: "Taekwon", tier: "Extended" },
  { id: 4047, name: "Star Gladiator", tier: "Extended" },
  { id: 4049, name: "Soul Linker", tier: "Extended" },
])

const validJobIds = new Set(preRenewalJobs.map(job => job.id))

export const towns = Object.freeze([
  { map: "prontera", x: 155, y: 185, name: "Prontera" },
  { map: "payon", x: 152, y: 230, name: "Payon" },
  { map: "geffen", x: 119, y: 59, name: "Geffen" },
  { map: "morocc", x: 156, y: 93, name: "Morocc" },
  { map: "alberta", x: 117, y: 56, name: "Alberta" },
  { map: "izlude", x: 128, y: 114, name: "Izlude" },
  { map: "aldebaran", x: 140, y: 131, name: "Aldebaran" },
  { map: "yuno", x: 157, y: 182, name: "Juno" },
  { map: "comodo", x: 209, y: 143, name: "Comodo" },
  { map: "lighthalzen", x: 158, y: 92, name: "Lighthalzen" },
  { map: "rachel", x: 130, y: 110, name: "Rachel" },
  { map: "einbroch", x: 64, y: 200, name: "Einbroch" },
  { map: "hugel", x: 96, y: 145, name: "Hugel" },
  { map: "veins", x: 216, y: 123, name: "Veins" },
])

const usernamePattern = /^[a-zA-Z0-9]{4,23}$/
const passwordPattern = /^[\x21-\x7e]{4,23}$/
const mapPattern = /^[a-z0-9_@-]{1,11}$/i
const battleConfLine = /^\s*(?:\/\/.*|[a-z0-9_]+\s*:\s*[\w.,/+-]+(?:\s*\/\/.*)?)?\s*$/i

class AdminError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sqlString(value) {
  return `'${String(value).replaceAll("\\", "\\\\").replaceAll("'", "''")}'`
}

function parseIntInRange(value, min, max, label) {
  const num = Number(value)
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new AdminError(400, `${label} must be a whole number between ${min} and ${max}.`)
  }
  return num
}

export function validateRates(input = {}) {
  const rate = (key, label, min = 1, max = 1000) => parseIntInRange(input[key] ?? defaultRates[key], min, max, label)
  const bool = key => (input[key] === undefined ? defaultRates[key] : Boolean(input[key]))
  const motd = String(input.motd ?? defaultRates.motd).replace(/\r\n/g, "\n").slice(0, 1000)
  const customBattleConf = String(input.customBattleConf ?? defaultRates.customBattleConf).replace(/\r\n/g, "\n").slice(0, 4000)
  for (const line of customBattleConf.split("\n")) {
    if (!battleConfLine.test(line)) {
      throw new AdminError(400, `Invalid custom battle_conf line: ${line.trim().slice(0, 60)}`)
    }
  }
  const startPoint = input.startPoint === "novice_grounds" ? "novice_grounds" : "prontera"
  const warperMode = input.warperMode === "towns_only" ? "towns_only" : "all"
  const legacyHelpers = input.helpers === undefined ? defaultRates.helpers : Boolean(input.helpers)
  const rawNpcs = input.npcs && typeof input.npcs === "object" ? input.npcs : undefined
  const npcs = Object.fromEntries(npcCatalog.map(({ key }) => [
    key,
    rawNpcs && rawNpcs[key] !== undefined ? Boolean(rawNpcs[key]) : (rawNpcs ? defaultNpcs[key] : legacyHelpers),
  ]))
  const anyNpcEnabled = Object.values(npcs).some(Boolean)
  const llmEndpoint = String(input.llmEndpoint ?? defaultRates.llmEndpoint).trim().slice(0, 300)
  if (llmEndpoint && !/^https?:\/\/\S+$/i.test(llmEndpoint)) {
    throw new AdminError(400, "LLM endpoint must be an http:// or https:// URL.")
  }
  const llmModel = String(input.llmModel ?? defaultRates.llmModel).trim().slice(0, 120)
  const llmApiKey = String(input.llmApiKey ?? defaultRates.llmApiKey).trim().slice(0, 256)
  return {
    baseExp: rate("baseExp", "Base EXP rate"),
    jobExp: rate("jobExp", "Job EXP rate"),
    questExp: rate("questExp", "Quest EXP rate"),
    mvpExp: rate("mvpExp", "MVP EXP rate"),
    dropCommon: rate("dropCommon", "Common drop rate"),
    dropEquip: rate("dropEquip", "Equip drop rate"),
    dropCard: rate("dropCard", "Card drop rate"),
    dropMvp: rate("dropMvp", "MVP drop rate"),
    dropHeal: rate("dropHeal", "Heal item drop rate"),
    dropUse: rate("dropUse", "Usable item drop rate"),
    mvpHpRate: rate("mvpHpRate", "MVP HP Rate (%)", 10, 500),
    maxAspd: rate("maxAspd", "Max ASPD", 150, 199),
    maxStat: rate("maxStat", "Max Stat", 99, 255),
    instantCastDex: rate("instantCastDex", "Instant Cast DEX", 50, 500),
    deathPenaltyBase: rate("deathPenaltyBase", "Base Death EXP Penalty (%)", 0, 100),
    deathPenaltyJob: rate("deathPenaltyJob", "Job Death EXP Penalty (%)", 0, 100),
    partyShareGap: rate("partyShareGap", "Party Share Level Gap", 0, 99),
    partyEvenBonus: rate("partyEvenBonus", "Party EXP Bonus (%)", 0, 100),
    multiLevelUp: bool("multiLevelUp"),
    unlimitedArrows: bool("unlimitedArrows"),
    noSkillItems: bool("noSkillItems"),
    pkMode: bool("pkMode"),
    playerCommands: bool("playerCommands"),
    allowRegister: bool("allowRegister"),
    helpers: anyNpcEnabled,
    battlegroundBots: bool("battlegroundBots"),
    battlegroundTier: battlegroundTiers.includes(input.battlegroundTier) ? input.battlegroundTier : defaultRates.battlegroundTier,
    battlegroundAnnounce: bool("battlegroundAnnounce"),
    botMvpHunts: bool("botMvpHunts"),
    botZenyRefill: bool("botZenyRefill"),
    llmEnabled: bool("llmEnabled"),
    llmEndpoint: llmEndpoint || defaultRates.llmEndpoint,
    llmModel: llmModel || defaultRates.llmModel,
    llmApiKey,
    startPoint,
    warperMode,
    npcs,
    motd,
    customBattleConf,
  }
}

export function formatBattleConf(rates) {
  const pct = multiplier => Math.round(multiplier * 100)
  const lines = [
    "// Managed by Bifrost Admin Dashboard",
    `base_exp_rate: ${pct(rates.baseExp)}`,
    `job_exp_rate: ${pct(rates.jobExp)}`,
    `quest_exp_rate: ${pct(rates.questExp)}`,
    `mvp_exp_rate: ${pct(rates.mvpExp)}`,
    `item_rate_common: ${pct(rates.dropCommon)}`,
    `item_rate_common_boss: ${pct(rates.dropCommon)}`,
    `item_rate_heal: ${pct(rates.dropHeal)}`,
    `item_rate_heal_boss: ${pct(rates.dropHeal)}`,
    `item_rate_use: ${pct(rates.dropUse)}`,
    `item_rate_use_boss: ${pct(rates.dropUse)}`,
    `item_rate_equip: ${pct(rates.dropEquip)}`,
    `item_rate_equip_boss: ${pct(rates.dropEquip)}`,
    `item_rate_card: ${pct(rates.dropCard)}`,
    `item_rate_card_boss: ${pct(rates.dropCard)}`,
    `item_rate_mvp: ${pct(rates.dropMvp)}`,
    `item_rate_adddrop: ${pct(rates.dropCommon)}`,
    `item_rate_treasure: ${pct(rates.dropEquip)}`,
    `mvp_hp_rate: ${rates.mvpHpRate ?? 100}`,
    `max_aspd: ${rates.maxAspd}`,
    `max_parameter: ${rates.maxStat}`,
    `castrate_dex_scale: ${rates.instantCastDex}`,
    `death_penalty_base: ${rates.deathPenaltyBase * 100}`,
    `death_penalty_job: ${rates.deathPenaltyJob * 100}`,
    `party_share_level: ${rates.partyShareGap}`,
    `party_even_share_bonus: ${rates.partyEvenBonus}`,
    `multi_level_up: ${rates.multiLevelUp ? "yes" : "no"}`,
    `arrow_decrement: ${rates.unlimitedArrows ? 0 : 1}`,
    `item_check: ${rates.noSkillItems ? "no" : "yes"}`,
    `pk_mode: ${rates.pkMode ? 1 : 0}`,
  ]
  if (rates.customBattleConf?.trim()) {
    lines.push("// Custom admin overrides", ...rates.customBattleConf.trim().split("\n"))
  }
  lines.push("")
  return lines.join("\n")
}

export function formatLoginConf(rates) {
  return `new_account: ${rates.allowRegister ? "yes" : "no"}\n`
}

export function formatCharConf(rates) {
  if (rates.startPoint === "novice_grounds") {
    return "start_point: new_1-1,53,111\nstart_point_pre: new_1-1,53,111\n"
  }
  return "start_point: prontera,155,185\nstart_point_pre: prontera,155,185\n"
}

export function formatNpcsConf(rates) {
  const npcs = rates.npcs ?? defaultNpcs
  const lines = npcCatalog.map(({ key }) => `${key}=${npcs[key] ? 1 : 0}`)
  lines.push(`warperMode=${rates.warperMode === "towns_only" ? "towns_only" : "all"}`)
  lines.push(`battlegroundBots=${rates.battlegroundBots ? 1 : 0}`)
  lines.push(`battlegroundAnnounce=${rates.battlegroundAnnounce === false ? 0 : 1}`)
  return `${lines.join("\n")}\n`
}

export function formatGroupsYml(rates) {
  if (!rates.playerCommands) return ""
  return [
    "# Managed by Bifrost Admin Dashboard: safe quality-of-life @ commands for regular players (group 0).",
    "Header:",
    "  Type: PLAYER_GROUP_DB",
    "  Version: 1",
    "",
    "Body:",
    "  - Id: 0",
    "    Commands:",
    "      autoloot: true",
    "      alootid: true",
    "      autoloottype: true",
    "      showexp: true",
    "      showzeny: true",
    "      showdelay: true",
    "      commands: true",
    "      help: true",
    "      rates: true",
    "      mobinfo: true",
    "      iteminfo: true",
    "      whodrops: true",
    "      whereis: true",
    "      hominfo: true",
    "      homstats: true",
    "      servertime: true",
    "      uptime: true",
    "      noks: true",
    "      noask: true",
    "      refresh: true",
    "      duel: true",
    "      invite: true",
    "      accept: true",
    "      reject: true",
    "      leave: true",
    "",
  ].join("\n")
}

/**
 * Whether changing from `before` to `after` requires restarting rAthena.
 * NPC toggles, Warper mode, and battleground bots apply live via `bifrost_npc_state` and `onSettings`;
 * battle_conf rates/rules, player @ commands, registration lock, start point, and MOTD still need a restart.
 */
export function settingsRequireRestart(before, after) {
  if (formatBattleConf(before) !== formatBattleConf(after)) return true
  if (formatLoginConf(before) !== formatLoginConf(after)) return true
  if (formatCharConf(before) !== formatCharConf(after)) return true
  if (formatGroupsYml(before) !== formatGroupsYml(after)) return true
  if ((before.motd ?? "").trim() !== (after.motd ?? "").trim()) return true
  return false
}

/** SQL that updates `bifrost_npc_state` atomically and bumps `_version` so BifrostNpcControl applies it live. */
export function formatNpcStateSql(rates, version = String(Date.now())) {
  const npcs = rates.npcs ?? defaultNpcs
  const rows = [
    ["warperMode", rates.warperMode === "towns_only" ? "towns_only" : "all"],
    ["battlegroundBots", rates.battlegroundBots ? "1" : "0"],
    ["battlegroundAnnounce", rates.battlegroundAnnounce === false ? "0" : "1"],
    ...npcCatalog.map(({ key }) => [key, npcs[key] ? "1" : "0"]),
    ["_version", String(version)],
  ]
  const values = rows.map(([key, value]) => `(${sqlString(key)}, ${sqlString(value)})`).join(", ")
  return [
    "CREATE TABLE IF NOT EXISTS `bifrost_npc_state` (`key` VARCHAR(64) NOT NULL PRIMARY KEY, `value` VARCHAR(64) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;",
    `INSERT INTO \`bifrost_npc_state\` (\`key\`, \`value\`) VALUES ${values} ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`);`,
  ].join("\n")
}

export async function readSavedRates(root) {
  try {
    const raw = JSON.parse(await readFile(ratesFile(root), "utf8"))
    return validateRates(raw)
  } catch {
    return { ...defaultRates }
  }
}

export async function saveRates(root, rates) {
  const clean = validateRates(rates)
  await mkdir(path.dirname(ratesFile(root)), { recursive: true })
  await writeFile(ratesFile(root), `${JSON.stringify(clean, null, 2)}\n`)
  return clean
}

function unescapeTsv(cell) {
  if (cell === "\\N") return null
  return cell.replace(/\\([nt\\r0])/g, (_, ch) => (ch === "n" ? "\n" : ch === "t" ? "\t" : ch === "r" ? "\r" : ch === "0" ? "\0" : "\\"))
}

export function parseTsv(stdout) {
  const lines = stdout.replace(/\r\n/g, "\n").split("\n").filter(Boolean)
  if (lines.length < 2) return []
  const headers = lines[0].split("\t")
  return lines.slice(1).map(line => {
    const cells = line.split("\t")
    const row = {}
    headers.forEach((header, index) => { row[header] = unescapeTsv(cells[index] ?? "") })
    return row
  })
}

function defaultQueryDb(projectDir) {
  return sql => {
    const result = spawnSync("docker", [
      "compose", "exec", "-T", "-e", "MYSQL_PWD=ragnarok", "db",
      "mariadb", "--batch", "--user=ragnarok", "ragnarok",
    ], { cwd: projectDir, encoding: "utf8", input: sql, windowsHide: true })
    if (result.error) throw new AdminError(503, `Database command failed: ${result.error.message}`)
    if (result.status !== 0) {
      const detail = (result.stderr || "").trim()
      throw new AdminError(503, detail || "Could not reach the Bifrost MariaDB container.")
    }
    return parseTsv(result.stdout)
  }
}

function defaultWriteGameConfig(projectDir) {
  return (ratesConf, helpersValue, loginConf = "", motd = "", npcsConf = "", charConf = "", groupsYml = "") => {
    const write = (target, content) => {
      const result = spawnSync("docker", [
        "compose", "exec", "-T", "game", "sh", "-c", `mkdir -p /rathena/conf/import && cat > ${target}`,
      ], { cwd: projectDir, encoding: "utf8", input: content, windowsHide: true })
      if (result.error) throw new AdminError(503, `Game container command failed: ${result.error.message}`)
      if (result.status !== 0) throw new AdminError(503, (result.stderr || "Could not write config into the game container.").trim())
    }
    write("/rathena/conf/import/bifrost_rates.txt", ratesConf)
    write("/rathena/conf/import/bifrost_helpers", `${helpersValue}\n`)
    write("/rathena/conf/import/bifrost_login.txt", loginConf)
    if (npcsConf) write("/rathena/conf/import/bifrost_npcs.conf", npcsConf)
    if (charConf) write("/rathena/conf/import/bifrost_char.txt", charConf)
    if (groupsYml.trim()) {
      write("/rathena/conf/import/bifrost_groups.yml", groupsYml)
    } else {
      spawnSync("docker", ["compose", "exec", "-T", "game", "rm", "-f", "/rathena/conf/import/bifrost_groups.yml"], {
        cwd: projectDir, encoding: "utf8", windowsHide: true,
      })
    }
    if (motd.trim()) {
      write("/rathena/conf/import/bifrost_motd.txt", `${motd.trim()}\n`)
    } else {
      spawnSync("docker", ["compose", "exec", "-T", "game", "rm", "-f", "/rathena/conf/import/bifrost_motd.txt"], {
        cwd: projectDir, encoding: "utf8", windowsHide: true,
      })
    }
  }
}

function defaultRestartGame(projectDir) {
  return () => {
    const result = spawnSync("docker", ["compose", "restart", "game"], { cwd: projectDir, encoding: "utf8", windowsHide: true })
    if (result.error) throw new AdminError(503, `Could not restart game server: ${result.error.message}`)
    if (result.status !== 0) throw new AdminError(503, (result.stderr || "Could not restart the game container.").trim())
  }
}

function defaultServerStatus(projectDir) {
  return () => {
    const result = spawnSync("docker", ["compose", "ps", "--format", "{{.Service}}\t{{.State}}\t{{.Health}}"], {
      cwd: projectDir, encoding: "utf8", windowsHide: true,
    })
    if (result.error || result.status !== 0) return { running: false, status: "unreachable" }
    const line = result.stdout.split(/\r?\n/).find(entry => entry.startsWith("game\t"))
    if (!line) return { running: false, status: "stopped" }
    const [, state = "unknown", health = ""] = line.split("\t")
    return { running: state === "running", status: health ? `${state} (${health})` : state }
  }
}

function defaultReadLogs(projectDir) {
  return (lines = 150) => {
    const count = parseIntInRange(lines, 10, 1000, "Log line count")
    const result = spawnSync("docker", ["compose", "logs", "--no-color", `--tail=${count}`, "game"], {
      cwd: projectDir, encoding: "utf8", windowsHide: true,
    })
    if (result.error) throw new AdminError(503, `Could not read logs: ${result.error.message}`)
    return (result.stdout || result.stderr || "").trim()
  }
}

function defaultDumpDatabase(projectDir) {
  return () => {
    const result = spawnSync("docker", [
      "compose", "exec", "-T", "-e", "MYSQL_PWD=ragnarok", "db",
      "mariadb-dump", "--user=ragnarok", "--single-transaction", "ragnarok",
    ], { cwd: projectDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true })
    if (result.error) throw new AdminError(503, `Backup failed: ${result.error.message}`)
    if (result.status !== 0) throw new AdminError(503, (result.stderr || "Could not dump database.").trim())
    return result.stdout
  }
}

function defaultRestoreDatabase(projectDir) {
  return sql => {
    const result = spawnSync("docker", [
      "compose", "exec", "-T", "-e", "MYSQL_PWD=ragnarok", "db",
      "mariadb", "--user=ragnarok", "ragnarok",
    ], { cwd: projectDir, encoding: "utf8", input: sql, maxBuffer: 64 * 1024 * 1024, windowsHide: true })
    if (result.error) throw new AdminError(503, `Restore failed: ${result.error.message}`)
    if (result.status !== 0) throw new AdminError(503, (result.stderr || "Could not restore database.").trim())
  }
}

export async function syncRatesToContainer({
  root,
  projectDir = root,
  writeGameConfig = defaultWriteGameConfig(projectDir),
  restartGame = defaultRestartGame(projectDir),
  restart = false,
}) {
  const rates = await readSavedRates(root)
  const desiredConf = formatBattleConf(rates)
  const desiredHelpers = rates.helpers ? "on" : "off"
  const desiredLogin = formatLoginConf(rates)
  const desiredMotd = rates.motd.trim() ? `${rates.motd.trim()}\n` : ""
  const desiredNpcs = formatNpcsConf(rates)
  const desiredChar = formatCharConf(rates)
  const desiredGroups = formatGroupsYml(rates)
  const check = spawnSync("docker", [
    "compose", "exec", "-T", "game", "sh", "-c",
    "cat /rathena/conf/import/bifrost_rates.txt 2>/dev/null; printf '---H---\\n'; cat /rathena/conf/import/bifrost_helpers 2>/dev/null; printf '---L---\\n'; cat /rathena/conf/import/bifrost_login.txt 2>/dev/null; printf '---M---\\n'; cat /rathena/conf/import/bifrost_motd.txt 2>/dev/null; printf '---N---\\n'; cat /rathena/conf/import/bifrost_npcs.conf 2>/dev/null; printf '---C---\\n'; cat /rathena/conf/import/bifrost_char.txt 2>/dev/null; printf '---G---\\n'; cat /rathena/conf/import/bifrost_groups.yml 2>/dev/null",
  ], { cwd: projectDir, encoding: "utf8", windowsHide: true })
  const current = check.status === 0 ? check.stdout : ""
  const expected = `${desiredConf}---H---\n${desiredHelpers}\n---L---\n${desiredLogin}---M---\n${desiredMotd}---N---\n${desiredNpcs}---C---\n${desiredChar}---G---\n${desiredGroups}`
  if (current === expected && !restart) return { rates, changed: false }
  writeGameConfig(desiredConf, desiredHelpers, desiredLogin, rates.motd, desiredNpcs, desiredChar, desiredGroups)
  restartGame()
  return { rates, changed: true }
}

function createItemCatalog(root) {
  let list = null
  let byId = null
  async function load() {
    if (list) return { list, byId }
    const dir = path.join(root, ".bifrost", "locale", "en", "items")
    let files
    try {
      files = (await readdir(dir)).filter(name => /^\d+\.json$/.test(name))
    } catch {
      return { list: [], byId: new Map() }
    }
    const items = []
    const map = new Map()
    for (const file of files) {
      try {
        const chunk = JSON.parse(await readFile(path.join(dir, file), "utf8"))
        for (const item of Object.values(chunk)) {
          const entry = { id: item.id, name: item.name, type: item.type ?? "" }
          items.push(entry)
          map.set(item.id, entry)
        }
      } catch {
        // skip unreadable chunk
      }
    }
    items.sort((a, b) => a.id - b.id)
    list = items
    byId = map
    return { list, byId }
  }
  return {
    async search(query) {
      const q = String(query ?? "").trim().toLowerCase()
      if (!q) return []
      const { list: items } = await load()
      const matches = []
      for (const item of items) {
        if (String(item.id) === q || item.name.toLowerCase().includes(q)) {
          matches.push(item)
          if (matches.length >= 30) break
        }
      }
      return matches
    },
    async nameOf(id) {
      const { byId: map } = await load()
      return map.get(Number(id))?.name ?? `Item #${id}`
    },
  }
}

export function createAdminBackend({
  root,
  projectDir = root,
  queryDb = defaultQueryDb(projectDir),
  writeGameConfig = defaultWriteGameConfig(projectDir),
  restartGame = defaultRestartGame(projectDir),
  getServerStatus = defaultServerStatus(projectDir),
  readLogs = defaultReadLogs(projectDir),
  dumpDatabase = defaultDumpDatabase(projectDir),
  restoreDatabase = defaultRestoreDatabase(projectDir),
  itemCatalog = createItemCatalog(root),
  searchItems,
  // Told about every saved change, so the host can start or stop the battleground bots.
  onSettings = () => {},
} = {}) {
  const catalog = searchItems
    ? { search: searchItems, nameOf: async id => `Item #${id}` }
    : itemCatalog

  const storageTables = () => {
    const rows = queryDb("SHOW TABLES LIKE 'storage%';")
    return rows.map(row => Object.values(row)[0]).filter(name => /^storage(_\d+)?$/.test(name))
  }

  // BifrostNpcControl sets `_ready = '1'` in MariaDB once it starts polling `bifrost_npc_state`.
  // When absent (for example on an older game image before rebuild), NPC changes fall back to a restart.
  const liveNpcsReady = () => {
    try {
      const rows = queryDb("SELECT `value` FROM `bifrost_npc_state` WHERE `key` = '_ready' LIMIT 1;")
      return rows[0]?.value === "1"
    } catch {
      return false
    }
  }

  return {
    async overview() {
      const rates = await readSavedRates(root)
      const server = getServerStatus()
      let counts = { accounts: 0, characters: 0, online: 0, guilds: 0, parties: 0, bgBotsOnline: 0 }
      try {
        const [acc] = queryDb("SELECT COUNT(*) AS n FROM login WHERE account_id >= 2000000;")
        const [ch] = queryDb("SELECT COUNT(*) AS n, COALESCE(SUM(online > 0), 0) AS onl FROM `char`;")
        const [g] = queryDb("SELECT COUNT(*) AS n FROM guild;")
        const [p] = queryDb("SELECT COUNT(*) AS n FROM party;")
        const [bg] = queryDb("SELECT COALESCE(SUM(c.online > 0), 0) AS onl FROM `char` c JOIN login l ON l.account_id = c.account_id WHERE l.userid LIKE 'botbg%';")
        counts = {
          accounts: Number(acc?.n ?? 0),
          characters: Number(ch?.n ?? 0),
          online: Number(ch?.onl ?? 0),
          guilds: Number(g?.n ?? 0),
          parties: Number(p?.n ?? 0),
          bgBotsOnline: Number(bg?.onl ?? 0),
        }
      } catch {
        // database may still be starting
      }
      return { server, counts, rates, liveNpcs: liveNpcsReady(), presets: ratePresets, serverPresets, npcCatalog, jobs: preRenewalJobs, towns }
    },

    async updateRates(body) {
      const previous = await readSavedRates(root)
      const saved = await saveRates(root, body)
      onSettings(saved)
      const apply = body?.apply !== false
      let restarted = false
      if (apply) {
        writeGameConfig(formatBattleConf(saved), saved.helpers ? "on" : "off", formatLoginConf(saved), saved.motd, formatNpcsConf(saved), formatCharConf(saved), formatGroupsYml(saved))
        const needsRestart = body?.forceRestart === true || settingsRequireRestart(previous, saved)
        const npcsUnchanged = JSON.stringify(previous.npcs) === JSON.stringify(saved.npcs) && previous.warperMode === saved.warperMode
        if (!needsRestart && liveNpcsReady()) {
          queryDb(formatNpcStateSql(saved))
        } else if (!needsRestart && npcsUnchanged) {
          // Only battleground bot settings (or nothing) changed; onSettings already applied them live.
        } else {
          restartGame()
          restarted = true
        }
      }
      return { rates: saved, applied: apply, restarted }
    },

    restartServer() {
      restartGame()
      return { ok: true, server: getServerStatus() }
    },

    getLogs(lines) {
      return { logs: readLogs(lines) }
    },

    backupDatabase() {
      return dumpDatabase()
    },

    restoreDatabaseBackup(sql) {
      const text = String(sql ?? "").trim()
      if (!text) throw new AdminError(400, "Backup SQL file is empty.")
      if (!/\b(?:CREATE|INSERT|DROP|SET|USE|ALTER|LOCK)\b/i.test(text)) {
        throw new AdminError(400, "File does not look like a valid SQL backup.")
      }
      restoreDatabase(text)
      restartGame()
      return { ok: true, restarted: true }
    },

    async testLlmChat(body = {}, fetchImpl = globalThis.fetch) {
      const saved = await readSavedRates(root)
      const endpoint = String(body.llmEndpoint ?? saved.llmEndpoint ?? defaultLlmConfig.endpoint).trim()
      const model = String(body.llmModel ?? saved.llmModel ?? defaultLlmConfig.model).trim()
      const apiKey = String(body.llmApiKey ?? saved.llmApiKey ?? "").trim()
      if (!/^https?:\/\/\S+$/i.test(endpoint)) throw new AdminError(400, "LLM endpoint must be an http:// or https:// URL.")
      if (!model) throw new AdminError(400, "LLM model name is required.")
      const responder = createLlmResponder({
        getConfig: () => ({ enabled: true, endpoint, model, apiKey }),
        fetchImpl,
        timeoutMs: 12000,
      })
      const reply = await responder.ask({
        bot: { name: "Aldric", job: "Lord Knight", level: 92, map: "prontera", role: "wanderer" },
        speaker: "Host",
        text: "Hey, ready for an Endless Tower run?",
        channel: "whisper",
        bypassLimits: true,
      })
      if (!reply) throw new AdminError(502, "LLM returned an empty reply.")
      return { ok: true, reply }
    },

    listAccounts() {
      const rows = queryDb(`
        SELECT l.account_id, l.userid, l.sex, l.group_id, l.state, l.logincount, l.lastlogin,
               COUNT(c.char_id) AS char_count,
               COALESCE(MAX(kp.value), 0) AS kafra_points
        FROM login l
        LEFT JOIN \`char\` c ON c.account_id = l.account_id
        LEFT JOIN acc_reg_num kp ON kp.account_id = l.account_id AND kp.\`key\` = '#KAFRAPOINTS' AND kp.\`index\` = 0
        WHERE l.account_id >= 2000000
        GROUP BY l.account_id
        ORDER BY l.account_id ASC;
      `)
      return rows.map(row => ({
        accountId: Number(row.account_id),
        username: row.userid,
        sex: row.sex,
        groupId: Number(row.group_id),
        state: Number(row.state),
        banned: Number(row.state) === 5,
        loginCount: Number(row.logincount),
        lastLogin: row.lastlogin,
        charCount: Number(row.char_count),
        kafraPoints: Number(row.kafra_points ?? 0),
      }))
    },

    setKafraPoints(accountId, body = {}) {
      const id = parseIntInRange(accountId, 2000000, 2147483647, "Account ID")
      const mode = body.mode === "add" ? "add" : "set"
      const amount = parseIntInRange(body.points ?? 0, mode === "add" ? -1000000 : 0, 10000000, "Kafra Points")
      if (mode === "add") {
        queryDb(`
          INSERT INTO acc_reg_num (account_id, \`key\`, \`index\`, value)
          VALUES (${id}, '#KAFRAPOINTS', 0, GREATEST(0, ${amount}))
          ON DUPLICATE KEY UPDATE value = GREATEST(0, value + (${amount}));
        `)
      } else {
        queryDb(`
          INSERT INTO acc_reg_num (account_id, \`key\`, \`index\`, value)
          VALUES (${id}, '#KAFRAPOINTS', 0, ${amount})
          ON DUPLICATE KEY UPDATE value = ${amount};
        `)
      }
      return { ok: true, accountId: id }
    },

    createAccount(body = {}) {
      const username = String(body.username ?? "").trim()
      const password = String(body.password ?? "").trim()
      const sex = body.sex === "F" ? "F" : "M"
      const groupId = parseIntInRange(body.groupId ?? 0, 0, 99, "Group ID")
      if (!usernamePattern.test(username)) {
        throw new AdminError(400, "Username must be 4-23 ASCII letters or digits.")
      }
      if (!passwordPattern.test(password)) {
        throw new AdminError(400, "Password must be 4-23 printable ASCII characters (no spaces).")
      }
      const existing = queryDb(`SELECT account_id FROM login WHERE userid = ${sqlString(username)} LIMIT 1;`)
      if (existing.length) throw new AdminError(409, "That username already exists.")
      queryDb(`INSERT INTO login (userid, user_pass, sex, group_id) VALUES (${sqlString(username)}, ${sqlString(password)}, ${sqlString(sex)}, ${groupId});`)
      return { ok: true, username, sex, groupId }
    },

    updateAccount(accountId, body = {}) {
      const id = parseIntInRange(accountId, 2000000, 2147483647, "Account ID")
      const sets = []
      if (body.groupId !== undefined) {
        sets.push(`group_id = ${parseIntInRange(body.groupId, 0, 99, "Group ID")}`)
      }
      if (body.banned !== undefined) {
        sets.push(`state = ${body.banned ? 5 : 0}`)
      }
      if (body.password !== undefined && String(body.password).length > 0) {
        const password = String(body.password)
        if (!passwordPattern.test(password)) {
          throw new AdminError(400, "Password must be 4-23 printable ASCII characters (no spaces).")
        }
        sets.push(`user_pass = ${sqlString(password)}`)
      }
      if (!sets.length) throw new AdminError(400, "Nothing to update.")
      queryDb(`UPDATE login SET ${sets.join(", ")} WHERE account_id = ${id};`)
      return { ok: true, accountId: id }
    },

    async listStorage(accountId) {
      const id = parseIntInRange(accountId, 2000000, 2147483647, "Account ID")
      const tables = storageTables()
      const items = []
      for (const table of tables) {
        const rows = queryDb(`SELECT id, nameid, amount, refine, card0, card1, card2, card3 FROM \`${table}\` WHERE account_id = ${id} ORDER BY id ASC;`)
        for (const row of rows) {
          const itemId = Number(row.nameid)
          items.push({
            table,
            rowId: Number(row.id),
            itemId,
            name: await catalog.nameOf(itemId),
            amount: Number(row.amount),
            refine: Number(row.refine),
            cards: [Number(row.card0), Number(row.card1), Number(row.card2), Number(row.card3)].filter(Boolean),
          })
        }
      }
      return { accountId: id, items }
    },

    deleteStorageItem(accountId, table, rowId) {
      const id = parseIntInRange(accountId, 2000000, 2147483647, "Account ID")
      const entryId = parseIntInRange(rowId, 1, 2147483647, "Storage row ID")
      if (!/^storage(_\d+)?$/.test(String(table))) throw new AdminError(400, "Invalid storage table.")
      queryDb(`DELETE FROM \`${table}\` WHERE id = ${entryId} AND account_id = ${id};`)
      return { ok: true }
    },

    deleteAccount(accountId) {
      const id = parseIntInRange(accountId, 2000000, 2147483647, "Account ID")
      const charRows = queryDb(`SELECT char_id FROM \`char\` WHERE account_id = ${id};`)
      const charIds = charRows.map(row => Number(row.char_id)).filter(Number.isInteger)
      const statements = []
      if (charIds.length) {
        const list = charIds.join(",")
        for (const table of ["inventory", "cart_inventory", "skill", "hotkey", "quest", "sc_data", "bonus_script", "skillcooldown", "friends", "memo", "char_reg_num", "char_reg_str", "guild_member"]) {
          statements.push(`DELETE FROM ${table} WHERE char_id IN (${list});`)
        }
        statements.push(`DELETE FROM \`char\` WHERE account_id = ${id};`)
      }
      for (const table of storageTables()) {
        statements.push(`DELETE FROM ${table} WHERE account_id = ${id};`)
      }
      for (const table of ["acc_reg_num", "acc_reg_str", "global_acc_reg_num", "global_acc_reg_str"]) {
        statements.push(`DELETE FROM ${table} WHERE account_id = ${id};`)
      }
      statements.push(`DELETE FROM login WHERE account_id = ${id};`)
      queryDb(statements.join("\n"))
      return { ok: true, accountId: id, deletedCharacters: charIds.length }
    },

    wipeAllAccounts(body = {}) {
      if (body?.confirm !== "WIPE") {
        throw new AdminError(400, 'Type "WIPE" to confirm wiping all accounts.')
      }
      const tables = [
        "char", "inventory", "cart_inventory", "skill", "hotkey", "quest", "sc_data", "bonus_script",
        "skillcooldown", "friends", "memo", "mail", "mail_attachments", "pet", "homunculus",
        "skill_homunculus", "skillcooldown_homunculus", "mercenary", "mercenary_owner",
        "skillcooldown_mercenary", "elemental", "achievement", "party", "party_bookings",
        "guild", "guild_alliance", "guild_castle", "guild_expulsion", "guild_member",
        "guild_position", "guild_skill", "guild_storage", "auction", "vending_items",
        "vendings", "buyingstore_items", "buyingstores", "acc_reg_num", "acc_reg_str",
        "global_acc_reg_num", "global_acc_reg_str", "char_reg_num", "char_reg_str",
        ...storageTables(),
      ]
      const sql = [
        "DELETE FROM login WHERE account_id >= 2000000;",
        ...tables.map(table => `DELETE FROM \`${table}\`;`),
        "ALTER TABLE login AUTO_INCREMENT = 2000000;",
        "ALTER TABLE `char` AUTO_INCREMENT = 150000;",
      ].join("\n")
      queryDb(sql)
      return { ok: true }
    },

    listCharacters() {
      const rows = queryDb(`
        SELECT c.char_id, c.account_id, l.userid, c.name, c.class, c.base_level, c.job_level,
               c.zeny, c.str, c.agi, c.vit, c.\`int\` AS intel, c.dex, c.luk,
               c.status_point, c.skill_point, c.hp, c.max_hp, c.sp, c.max_sp,
               c.last_map, c.last_x, c.last_y, c.online
        FROM \`char\` c
        LEFT JOIN login l ON l.account_id = c.account_id
        ORDER BY c.char_id ASC;
      `)
      return rows.map(row => ({
        charId: Number(row.char_id),
        accountId: Number(row.account_id),
        username: row.userid ?? "",
        name: row.name,
        job: Number(row.class),
        baseLevel: Number(row.base_level),
        jobLevel: Number(row.job_level),
        zeny: Number(row.zeny),
        str: Number(row.str),
        agi: Number(row.agi),
        vit: Number(row.vit),
        int: Number(row.intel),
        dex: Number(row.dex),
        luk: Number(row.luk),
        statusPoints: Number(row.status_point),
        skillPoints: Number(row.skill_point),
        hp: Number(row.hp),
        maxHp: Number(row.max_hp),
        sp: Number(row.sp),
        maxSp: Number(row.max_sp),
        map: row.last_map,
        x: Number(row.last_x),
        y: Number(row.last_y),
        online: Number(row.online) > 0,
      }))
    },

    updateCharacter(charId, body = {}) {
      const id = parseIntInRange(charId, 1, 2147483647, "Character ID")
      const [current] = queryDb(`SELECT char_id, online FROM \`char\` WHERE char_id = ${id} LIMIT 1;`)
      if (!current) throw new AdminError(404, "Character not found.")
      if (Number(current.online) > 0 && !body.force) {
        throw new AdminError(409, "Character is currently online. Have the player log out first so edits are not overwritten.")
      }
      const sets = []
      if (body.job !== undefined) {
        const job = parseIntInRange(body.job, 0, 5000, "Job class")
        if (!validJobIds.has(job)) throw new AdminError(400, "Job class must be a valid Pre-Renewal class.")
        sets.push(`class = ${job}`)
      }
      if (body.baseLevel !== undefined) sets.push(`base_level = ${parseIntInRange(body.baseLevel, 1, 99, "Base level")}`)
      if (body.jobLevel !== undefined) sets.push(`job_level = ${parseIntInRange(body.jobLevel, 1, 70, "Job level")}`)
      if (body.zeny !== undefined) sets.push(`zeny = ${parseIntInRange(body.zeny, 0, 1000000000, "Zeny")}`)
      if (body.statusPoints !== undefined) sets.push(`status_point = ${parseIntInRange(body.statusPoints, 0, 5000, "Stat points")}`)
      if (body.skillPoints !== undefined) sets.push(`skill_point = ${parseIntInRange(body.skillPoints, 0, 500, "Skill points")}`)
      for (const [field, col, label] of [
        ["str", "str", "STR"], ["agi", "agi", "AGI"], ["vit", "vit", "VIT"],
        ["int", "`int`", "INT"], ["dex", "dex", "DEX"], ["luk", "luk", "LUK"],
      ]) {
        if (body[field] !== undefined) sets.push(`${col} = ${parseIntInRange(body[field], 1, 255, label)}`)
      }
      if (body.map !== undefined) {
        const map = String(body.map).trim().toLowerCase()
        if (!mapPattern.test(map)) throw new AdminError(400, "Invalid map name.")
        const x = parseIntInRange(body.x ?? 155, 1, 512, "Map X")
        const y = parseIntInRange(body.y ?? 185, 1, 512, "Map Y")
        sets.push(`last_map = ${sqlString(map)}`, `last_x = ${x}`, `last_y = ${y}`)
        if (body.updateSavePoint) {
          sets.push(`save_map = ${sqlString(map)}`, `save_x = ${x}`, `save_y = ${y}`)
        }
      }
      if (!sets.length) throw new AdminError(400, "Nothing to update.")
      queryDb(`UPDATE \`char\` SET ${sets.join(", ")} WHERE char_id = ${id};`)
      return { ok: true, charId: id }
    },

    characterAction(charId, body = {}) {
      const id = parseIntInRange(charId, 1, 2147483647, "Character ID")
      const [current] = queryDb(`SELECT char_id, online, base_level, job_level, class, max_hp, max_sp FROM \`char\` WHERE char_id = ${id} LIMIT 1;`)
      if (!current) throw new AdminError(404, "Character not found.")
      if (Number(current.online) > 0 && !body.force) {
        throw new AdminError(409, "Character is currently online. Have the player log out first.")
      }
      const action = String(body.action ?? "")
      if (action === "unstuck") {
        queryDb(`UPDATE \`char\` SET last_map='prontera', last_x=155, last_y=185, save_map='prontera', save_x=155, save_y=185 WHERE char_id = ${id};`)
        return { ok: true, message: "Character moved to Prontera (155, 185)." }
      }
      if (action === "heal") {
        queryDb(`UPDATE \`char\` SET hp = GREATEST(max_hp, 1), sp = GREATEST(max_sp, 1) WHERE char_id = ${id};`)
        return { ok: true, message: "Character HP and SP restored." }
      }
      if (action === "resetStats") {
        const level = Number(current.base_level) || 1
        const isHigh = Number(current.class) >= 4001 && Number(current.class) <= 4022
        let points = isHigh ? 100 : 48
        for (let lv = 1; lv < level; lv++) points += Math.floor(lv / 5) + 3
        queryDb(`UPDATE \`char\` SET str=1, agi=1, vit=1, \`int\`=1, dex=1, luk=1, status_point=${points} WHERE char_id = ${id};`)
        return { ok: true, message: `Stats reset to 1 with ${points} stat points refunded.` }
      }
      if (action === "resetSkills") {
        const [spent] = queryDb(`SELECT COALESCE(SUM(lv), 0) AS total FROM skill WHERE char_id = ${id} AND flag = 0;`)
        const refund = Number(spent?.total ?? 0)
        queryDb(`DELETE FROM skill WHERE char_id = ${id} AND flag = 0;\nUPDATE \`char\` SET skill_point = skill_point + ${refund} WHERE char_id = ${id};`)
        return { ok: true, message: `Skills reset (${refund} skill points refunded).` }
      }
      throw new AdminError(400, "Unknown character action.")
    },

    async listInventory(charId) {
      const id = parseIntInRange(charId, 1, 2147483647, "Character ID")
      const rows = queryDb(`SELECT id, nameid, amount, equip, refine, card0, card1, card2, card3 FROM inventory WHERE char_id = ${id} ORDER BY id ASC;`)
      const items = []
      for (const row of rows) {
        const itemId = Number(row.nameid)
        items.push({
          rowId: Number(row.id),
          itemId,
          name: await catalog.nameOf(itemId),
          amount: Number(row.amount),
          equipped: Number(row.equip) > 0,
          refine: Number(row.refine),
          cards: [Number(row.card0), Number(row.card1), Number(row.card2), Number(row.card3)].filter(Boolean),
        })
      }
      return { charId: id, items }
    },

    giveItem(charId, body = {}) {
      const id = parseIntInRange(charId, 1, 2147483647, "Character ID")
      const [current] = queryDb(`SELECT char_id, online FROM \`char\` WHERE char_id = ${id} LIMIT 1;`)
      if (!current) throw new AdminError(404, "Character not found.")
      if (Number(current.online) > 0 && !body.force) {
        throw new AdminError(409, "Character is currently online. Have the player log out before sending items directly to inventory.")
      }
      const itemId = parseIntInRange(body.itemId, 500, 999999, "Item ID")
      const amount = parseIntInRange(body.amount ?? 1, 1, 30000, "Amount")
      const refine = parseIntInRange(body.refine ?? 0, 0, 10, "Refine level")
      const card = key => (body[key] ? parseIntInRange(body[key], 0, 999999, key) : 0)
      const c0 = card("card0"), c1 = card("card1"), c2 = card("card2"), c3 = card("card3")
      queryDb(`INSERT INTO inventory (char_id, nameid, amount, identify, refine, card0, card1, card2, card3) VALUES (${id}, ${itemId}, ${amount}, 1, ${refine}, ${c0}, ${c1}, ${c2}, ${c3});`)
      return { ok: true, charId: id, itemId, amount, refine }
    },

    deleteInventoryItem(charId, rowId) {
      const id = parseIntInRange(charId, 1, 2147483647, "Character ID")
      const entryId = parseIntInRange(rowId, 1, 2147483647, "Inventory row ID")
      const [current] = queryDb(`SELECT online FROM \`char\` WHERE char_id = ${id} LIMIT 1;`)
      if (Number(current?.online ?? 0) > 0) {
        throw new AdminError(409, "Character is online. Have the player log out before removing items.")
      }
      queryDb(`DELETE FROM inventory WHERE id = ${entryId} AND char_id = ${id};`)
      return { ok: true }
    },

    deleteCharacter(charId) {
      const id = parseIntInRange(charId, 1, 2147483647, "Character ID")
      const statements = [
        "inventory", "cart_inventory", "skill", "hotkey", "quest", "sc_data",
        "bonus_script", "skillcooldown", "friends", "memo", "char_reg_num", "char_reg_str", "guild_member",
      ].map(table => `DELETE FROM ${table} WHERE char_id = ${id};`)
      statements.push(`DELETE FROM \`char\` WHERE char_id = ${id};`)
      queryDb(statements.join("\n"))
      return { ok: true, charId: id }
    },

    listGuilds() {
      // A guild led by one of Bifrost's bot founders (bifrost_guild_founders, server/bots/guilds.mjs) is a bot guild.
      // The table appears with the first founders, so a world with fewer bots has none.
      const [founders] = queryDb(`SELECT COUNT(*) AS n FROM information_schema.tables
        WHERE table_schema = DATABASE() AND table_name = 'bifrost_guild_founders';`)
      const botColumn = Number(founders?.n) ? "MAX(f.char_id IS NOT NULL)" : "0"
      const botJoin = Number(founders?.n) ? "LEFT JOIN bifrost_guild_founders f ON f.char_id = g.char_id" : ""
      const rows = queryDb(`
        SELECT g.guild_id, g.name, g.master, g.guild_lv, g.max_member,
               COUNT(DISTINCT m.char_id) AS member_count, ${botColumn} AS bot_guild
        FROM guild g
        LEFT JOIN guild_member m ON m.guild_id = g.guild_id
        ${botJoin}
        GROUP BY g.guild_id
        ORDER BY g.guild_id ASC;
      `)
      return rows.map(row => ({
        guildId: Number(row.guild_id),
        name: row.name,
        master: row.master,
        level: Number(row.guild_lv),
        maxMembers: Number(row.max_member),
        members: Number(row.member_count),
        bot: Number(row.bot_guild) === 1,
      }))
    },

    deleteGuild(guildId) {
      const id = parseIntInRange(guildId, 1, 2147483647, "Guild ID")
      queryDb([
        `UPDATE \`char\` SET guild_id = 0 WHERE guild_id = ${id};`,
        `DELETE FROM guild_member WHERE guild_id = ${id};`,
        `DELETE FROM guild_position WHERE guild_id = ${id};`,
        `DELETE FROM guild_skill WHERE guild_id = ${id};`,
        `DELETE FROM guild_alliance WHERE guild_id = ${id} OR alliance_id = ${id};`,
        `DELETE FROM guild_expulsion WHERE guild_id = ${id};`,
        `DELETE FROM guild_storage WHERE guild_id = ${id};`,
        `DELETE FROM guild_castle WHERE guild_id = ${id};`,
        `DELETE FROM guild WHERE guild_id = ${id};`,
      ].join("\n"))
      return { ok: true, guildId: id }
    },

    listParties() {
      const rows = queryDb(`
        SELECT p.party_id, p.name, c.name AS leader_name, COUNT(m.char_id) AS member_count
        FROM party p
        LEFT JOIN \`char\` c ON c.char_id = p.leader_char
        LEFT JOIN \`char\` m ON m.party_id = p.party_id
        GROUP BY p.party_id
        ORDER BY p.party_id ASC;
      `)
      return rows.map(row => ({
        partyId: Number(row.party_id),
        name: row.name,
        leader: row.leader_name ?? "",
        members: Number(row.member_count),
      }))
    },

    deleteParty(partyId) {
      const id = parseIntInRange(partyId, 1, 2147483647, "Party ID")
      queryDb(`UPDATE \`char\` SET party_id = 0 WHERE party_id = ${id};\nDELETE FROM party WHERE party_id = ${id};`)
      return { ok: true, partyId: id }
    },

    searchItems: q => catalog.search(q),
  }
}

const staticTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
}

function tokenMatches(provided, expected) {
  if (typeof provided !== "string" || !expected) return false
  const a = Buffer.from(provided, "utf8")
  const b = Buffer.from(expected, "utf8")
  return a.length === b.length && timingSafeEqual(a, b)
}

async function readTextBody(request, limit = 64 * 1024 * 1024) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new AdminError(413, "Request body is too large.")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString("utf8")
}

async function readJsonBody(request, limit = 65536) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new AdminError(413, "Request body is too large.")
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new AdminError(400, "Invalid JSON body.")
  }
}

function sendJson(response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload))
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  })
  response.end(body)
}

/**
 * Returns the running host's tokenized admin URL from `.bifrost/host.json` if it responds locally,
 * so `npm run admin` opens the live host dashboard instead of starting a disconnected second server.
 */
export async function findRunningAdmin(root, { fetchImpl = fetch } = {}) {
  try {
    const host = JSON.parse(await readFile(path.join(root, ".bifrost", "host.json"), "utf8"))
    if (typeof host?.admin !== "string") return undefined
    const probe = new URL("/", host.admin)
    if (probe.hostname !== "127.0.0.1") return undefined
    const response = await fetchImpl(probe, { method: "HEAD", signal: AbortSignal.timeout(1000) })
    return response.ok ? host.admin : undefined
  } catch {
    return undefined
  }
}

/**
 * Starts the admin-only HTTP server on 127.0.0.1.
 * Returns { server, port, token, url, close() }.
 */
export async function startAdmin({
  root,
  assets,
  projectDir = root,
  token = randomBytes(32).toString("hex"),
  port = 0,
  onSettings,
  backend = createAdminBackend({ root, projectDir, onSettings }),
  // The practice War of Emperium (Bifrost's own): woe(action, minutes) with "status", "start" or "stop" resolves
  // to whether one is on (server/spectate.mjs). Without it the admin page says it cannot.
  woe,
  world,
  checkUpdate,
  log = () => {},
} = {}) {
  // Cache GitHub release checks for 30 minutes so the admin panel can poll without hitting API rate limits.
  let cachedUpdate
  const getUpdateStatus = async (force = false) => {
    const now = Date.now()
    if (!force && cachedUpdate && now - cachedUpdate.at < 30 * 60_000) return cachedUpdate.value
    const current = await readVersion(root).catch(() => "0.0.0")
    const status = checkUpdate
      ? await checkUpdate({ current })
      : await updateStatus({ current })
    const value = { current, ...status }
    cachedUpdate = { at: now, value }
    return value
  }
  const server = createServer(async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff")
    response.setHeader("X-Frame-Options", "DENY")
    response.setHeader("Referrer-Policy", "no-referrer")
    response.setHeader("Cache-Control", "no-store")

    // Never allow access through a reverse proxy or tunnel (e.g. Cloudflare Tunnel).
    if (request.headers["cf-connecting-ip"] || request.headers["x-forwarded-for"] || request.headers.forwarded) {
      return sendJson(response, 403, { error: "Admin dashboard is local-only and cannot be accessed through a proxy or tunnel." })
    }

    const url = new URL(request.url, "http://127.0.0.1")
    const pathname = url.pathname

    try {
      if (pathname.startsWith("/api/")) {
        const auth = request.headers.authorization ?? ""
        const presented = auth.startsWith("Bearer ") ? auth.slice(7) : ""
        if (!tokenMatches(presented, token)) {
          return sendJson(response, 401, { error: "Admin token required." })
        }

        if (pathname === "/api/world/costumes/guide" && request.method === "GET") {
          const guide = assets && await costumeGuide(root, assets).catch(() => undefined)
          return sendJson(response, 200, { guide })
        }
        if (pathname === "/api/world/costumes" && world && ["GET", "POST"].includes(request.method)) {
          try {
            const input = request.method === "POST" ? await readJsonBody(request, 12000000) : undefined
            return sendJson(response, 200, await world.wardrobe.admin(input))
          } catch (error) { return sendJson(response, error.status ?? 400, { error: error.message }) }
        }
        if(pathname==="/api/world/map" && world && request.method==="GET") {
          try{return sendJson(response,200,await world.map(url.searchParams.get("name")))}catch(error){return sendJson(response,error.status??400,{error:error.message})}
        }
        if(pathname==="/api/world" && world && ["GET","POST"].includes(request.method)) {
          try{return sendJson(response,200,await world.admin(request.method,request.method==="POST"?await readJsonBody(request,1200000):{}))}catch(error){return sendJson(response,error.status??400,{error:error.message})}
        }
        if (request.method === "GET" && pathname === "/api/overview") {
          return sendJson(response, 200, await backend.overview())
        }
        if (request.method === "GET" && pathname === "/api/update") {
          return sendJson(response, 200, await getUpdateStatus(url.searchParams.get("force") === "1"))
        }
        if (request.method === "GET" && pathname === "/api/invite") {
          try {
            const host = JSON.parse(await readFile(path.join(root, ".bifrost", "host.json"), "utf8"))
            const primary = host.friends || host.invite || ""
            return sendJson(response, 200, {
              url: primary,
              local: host.invite || "",
              friends: host.friends || "",
              qrSvg: primary ? qrSvg(primary) : "",
            })
          } catch {
            return sendJson(response, 200, { url: "", local: "", friends: "", qrSvg: "" })
          }
        }
        if (request.method === "PUT" && pathname === "/api/rates") {
          return sendJson(response, 200, await backend.updateRates(await readJsonBody(request)))
        }
        if (pathname === "/api/woe" && (request.method === "GET" || request.method === "POST")) {
          if (!woe) return sendJson(response, 503, { error: "The practice War of Emperium needs the host started with npm start." })
          const { action, minutes } = request.method === "POST" ? await readJsonBody(request) ?? {} : {}
          if (request.method === "POST" && action !== "start" && action !== "stop") {
            return sendJson(response, 400, { error: "The action is start or stop." })
          }
          try {
            const on = await woe(request.method === "POST" ? action : "status", Number(minutes) || 60)
            return sendJson(response, 200, { on })
          } catch (error) {
            return sendJson(response, 503, { error: error.message })
          }
        }
        if (request.method === "POST" && pathname === "/api/server/restart") {
          const result=await backend.restartServer()
          if(world)await world.activate()
          return sendJson(response, 200, result)
        }
        if (request.method === "GET" && pathname === "/api/server/logs") {
          return sendJson(response, 200, await backend.getLogs(url.searchParams.get("lines") ?? 150))
        }
        if (request.method === "GET" && pathname === "/api/server/backup") {
          const sql = Buffer.from(await backend.backupDatabase(), "utf8")
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
          response.writeHead(200, {
            "Content-Type": "application/sql; charset=utf-8",
            "Content-Disposition": `attachment; filename="bifrost-backup-${stamp}.sql"`,
            "Content-Length": sql.length,
          })
          return response.end(sql)
        }
        if (request.method === "POST" && pathname === "/api/server/restore") {
          const raw = await readTextBody(request)
          const sql = (request.headers["content-type"] ?? "").includes("application/json")
            ? JSON.parse(raw || "{}").sql
            : raw
          return sendJson(response, 200, await backend.restoreDatabaseBackup(sql))
        }
        if (request.method === "POST" && pathname === "/api/llm/test") {
          return sendJson(response, 200, await backend.testLlmChat(await readJsonBody(request)))
        }
        if (request.method === "GET" && pathname === "/api/accounts") {
          return sendJson(response, 200, { accounts: await backend.listAccounts() })
        }
        if (request.method === "POST" && pathname === "/api/accounts") {
          return sendJson(response, 201, await backend.createAccount(await readJsonBody(request)))
        }
        if (request.method === "POST" && pathname === "/api/accounts/wipe") {
          return sendJson(response, 200, await backend.wipeAllAccounts(await readJsonBody(request)))
        }
        const kpMatch = /^\/api\/accounts\/(\d+)\/kafra-points$/.exec(pathname)
        if (kpMatch && request.method === "POST") {
          return sendJson(response, 200, await backend.setKafraPoints(kpMatch[1], await readJsonBody(request)))
        }
        const storageDelMatch = /^\/api\/accounts\/(\d+)\/storage\/(storage(?:_\d+)?)\/(\d+)$/.exec(pathname)
        if (storageDelMatch && request.method === "DELETE") {
          return sendJson(response, 200, await backend.deleteStorageItem(storageDelMatch[1], storageDelMatch[2], storageDelMatch[3]))
        }
        const storageMatch = /^\/api\/accounts\/(\d+)\/storage$/.exec(pathname)
        if (storageMatch && request.method === "GET") {
          return sendJson(response, 200, await backend.listStorage(storageMatch[1]))
        }
        const accountMatch = /^\/api\/accounts\/(\d+)$/.exec(pathname)
        if (accountMatch) {
          if (request.method === "PATCH") {
            return sendJson(response, 200, await backend.updateAccount(accountMatch[1], await readJsonBody(request)))
          }
          if (request.method === "DELETE") {
            return sendJson(response, 200, await backend.deleteAccount(accountMatch[1]))
          }
        }
        if (request.method === "GET" && pathname === "/api/characters") {
          return sendJson(response, 200, { characters: await backend.listCharacters() })
        }
        const charActionMatch = /^\/api\/characters\/(\d+)\/action$/.exec(pathname)
        if (charActionMatch && request.method === "POST") {
          return sendJson(response, 200, await backend.characterAction(charActionMatch[1], await readJsonBody(request)))
        }
        const charItemDelMatch = /^\/api\/characters\/(\d+)\/items\/(\d+)$/.exec(pathname)
        if (charItemDelMatch && request.method === "DELETE") {
          return sendJson(response, 200, await backend.deleteInventoryItem(charItemDelMatch[1], charItemDelMatch[2]))
        }
        const charItemsMatch = /^\/api\/characters\/(\d+)\/items$/.exec(pathname)
        if (charItemsMatch) {
          if (request.method === "GET") {
            return sendJson(response, 200, await backend.listInventory(charItemsMatch[1]))
          }
          if (request.method === "POST") {
            return sendJson(response, 201, await backend.giveItem(charItemsMatch[1], await readJsonBody(request)))
          }
        }
        const charMatch = /^\/api\/characters\/(\d+)$/.exec(pathname)
        if (charMatch) {
          if (request.method === "PATCH") {
            return sendJson(response, 200, await backend.updateCharacter(charMatch[1], await readJsonBody(request)))
          }
          if (request.method === "DELETE") {
            return sendJson(response, 200, await backend.deleteCharacter(charMatch[1]))
          }
        }
        if (request.method === "GET" && pathname === "/api/guilds") {
          return sendJson(response, 200, { guilds: await backend.listGuilds() })
        }
        const guildMatch = /^\/api\/guilds\/(\d+)$/.exec(pathname)
        if (guildMatch && request.method === "DELETE") {
          return sendJson(response, 200, await backend.deleteGuild(guildMatch[1]))
        }
        if (request.method === "GET" && pathname === "/api/parties") {
          return sendJson(response, 200, { parties: await backend.listParties() })
        }
        const partyMatch = /^\/api\/parties\/(\d+)$/.exec(pathname)
        if (partyMatch && request.method === "DELETE") {
          return sendJson(response, 200, await backend.deleteParty(partyMatch[1]))
        }
        if (request.method === "GET" && pathname === "/api/items") {
          return sendJson(response, 200, { items: await backend.searchItems(url.searchParams.get("q") ?? "") })
        }
        return sendJson(response, 404, { error: "Not found." })
      }

      if (!["GET", "HEAD"].includes(request.method)) {
        response.writeHead(405, { Allow: "GET, HEAD" })
        return response.end()
      }

      const fileMap = { "/": "index.html", "/index.html": "index.html", "/admin.css": "admin.css", "/admin.js": "admin.js", "/world.html": "world.html", "/world.js": "world.js",
        "/costumes.html": "costumes.html", "/costumes.js": "costumes.js", "/costumes.css": "costumes.css",
        "/costume-base.mjs": "../../client/render/costume-base.mjs" }
      Object.assign(fileMap, await import("../addons/atelier/admin/pages.mjs").then(atelier => atelier.pages, () => ({}))) // Atelier: the Town talk page's files (spec 01), which live in addons/atelier/admin.
      Object.assign(fileMap, await import("../addons/population-engine/admin/population-pages.mjs").then(atelier => atelier.pages, () => ({}))) // Atelier: the Population Engine tuner's page files, which live in addons/population-engine/admin.
      const target = fileMap[pathname]
      if (!target) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
        return response.end("Not found")
      }
      const fullPath = path.join(uiDir, target)
      const info = await stat(fullPath)
      const content = await readFile(fullPath)
      response.writeHead(200, {
        "Content-Type": staticTypes[path.extname(target)],
        "Content-Length": info.size,
      })
      response.end(request.method === "HEAD" ? undefined : content)
    } catch (error) {
      if (error instanceof AdminError) return sendJson(response, error.status, { error: error.message })
      log(`Admin API error: ${error.message}`)
      return sendJson(response, 500, { error: "Internal admin server error." })
    }
  })

  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", resolve)
  })
  const boundPort = server.address().port
  return {
    server,
    port: boundPort,
    token,
    url: `http://127.0.0.1:${boundPort}/#admin=${token}`,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}
