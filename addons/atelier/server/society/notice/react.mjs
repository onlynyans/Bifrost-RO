// @ts-check
// Atelier (spec 02, "Being noticed", phase 2f): the rules of Being noticed, from plain events and views to what is
// true enough to react to. A buff or a heal is thanked only when the server says a player cast it on the bot and it
// worked; Kyrie Eleison names its target as its own caster (rAthena src/map/skills/acolyte/kyrieeleison.cpp at the
// pinned commit), so its caster is the source of the `cast` packet that came before it, which rAthena sends for every
// targeted skill "even if no cast time" (unit.cpp). A class change counts only when the allow-list of advancements
// (content/understand/notice/advances.yaml) has it, so a mount or an outfit, which change the class the server shows
// too (status_set_viewdata), is never congratulated. An emote has no target in RO: it is taken as aimed at a bot only
// when the player stands within 3 cells, faces the bot (his `unit.facing`, with one step either side, as his Back
// Stab reads a facing), and no other unit stands nearer in that direction. The table of emotes given back is keyed by
// rAthena's emotion number (clif.hpp `emotion_type`) and gives back a name in his `emotes`, since his names and
// rAthena's differ (his `ok` is ET_BEST, his `nod` ET_OK). It reads no clock and reaches into no bot.
import { emotes } from "../../../../../server/bots/builds.mjs"
import { isBattlegroundMap } from "../../../../../server/bots/battle.mjs"
import { supportBuffs } from "../../../../../server/bots/buffs.mjs"
import { distance, facingDirection } from "../../../../../server/bots/navigation.mjs"
import { isCastleMap } from "../../../../../server/bots/siege.mjs"

/**
 * @typedef {import("../observe.mjs").Noticed} Noticed
 * @typedef {import("../observe.mjs").SeenUnit} SeenUnit
 * @typedef {import("../facts.mjs").Cell} Cell
 */

/**
 * The skills a player casts on someone outside a party that are thanked: his buffs whose `reach` is "anyone"
 * (server/bots/buffs.mjs), by skill id, with the name his table gives them. Party skills and songs reach only a
 * party or a square round the performer, so no `skillEffect` names the bot as their target from a stranger.
 * @type {ReadonlyMap<number, { name: string, heal: boolean }>}
 */
export const thankedSkills = new Map(supportBuffs.filter(buff => buff.reach === "anyone").map(buff => [buff.skill, { name: buff.name, heal: buff.id === "heal" }]))
/** Kyrie Eleison's skill id: the one whose effect names the bot as its own caster. */
export const kyrieSkill = /** @type {number} */ (supportBuffs.find(buff => buff.id === "kyrie")?.skill)
/** A cast's effect may come this long after its cast time ends, ms. */
export const castSlack = 1500
/** Casts from one player on one bot within this long are one event (spec 02: "a burst"), ms. */
export const burstMs = 6000
/** The reach of each reaction, cells (spec 02): a level up or class change beside the bot, an emote at it. */
export const levelReach = 5
export const emoteReach = 3
/** rAthena's ET_CHAT_PROHIBIT: the red "..." the server shows over a muted character. Never answered. */
export const mutedEmote = 34

/**
 * A map where nothing is noticed (spec 02): a castle and a battleground, by his own tests (bots/siege.mjs,
 * bots/battle.mjs), and rAthena's PvP rooms (npc/custom/pvp: maps named pvp_...). A town never is one, so this guards
 * a bot that left town between the listener pass and an event, or between deciding and reacting.
 * @param {string} map
 */
export const isFightMap = map => isCastleMap(map) || isBattlegroundMap(map) || /^pvp_/i.test(map)

/** A player's unit: a character on the map, named, not a roster bot or a shell. @param {SeenUnit | undefined} unit */
export const isPlayer = unit => Boolean(unit && unit.kind === 0 && unit.name && !unit.bot)

/**
 * Who cast an effect on the bot, or undefined when it wasn't a player outside the bot's party. `cast` is the last
 * `cast` of that skill on this bot, kept by the slice.
 * @param {Noticed} seen  a `skillEffect` on the bot
 * @param {{ unit: SeenUnit, at: number, duration: number } | undefined} cast
 * @returns {SeenUnit | undefined}
 */
export function casterOf(seen, cast) {
  if (!seen.self) return isPlayer(seen.unit) && !seen.unit?.party ? seen.unit : undefined
  if (seen.skill !== kyrieSkill || !cast) return undefined
  if (seen.at - cast.at > cast.duration + castSlack || seen.at < cast.at) return undefined
  // A cast by the bot itself is its own Kyrie, never a player's.
  if (cast.unit.id === seen.noticer.accountId) return undefined
  return isPlayer(cast.unit) && !cast.unit.party ? cast.unit : undefined
}

/**
 * Whether an effect on the bot is one to thank for (spec 02, reaction 1): a thanked skill that worked, cast by a
 * player; Heal with an amount above 0. The thanks are for the cast: a recast that starts no new status is thanked too.
 * @param {Noticed} seen
 * @param {{ unit: SeenUnit, at: number, duration: number } | undefined} cast
 * @returns {{ player: SeenUnit, skill: number, name: string, heal: boolean } | undefined}
 */
export function thanksFor(seen, cast) {
  if (seen.type !== "skillEffect" || !seen.ok || seen.skill === undefined) return undefined
  const known = thankedSkills.get(seen.skill)
  if (!known) return undefined
  if (known.heal && !((seen.amount ?? 0) > 0)) return undefined
  const player = casterOf(seen, cast)
  return player ? { player, skill: seen.skill, name: known.name, heal: known.heal } : undefined
}

/**
 * The allow-list of advancements, read from its file: job id to the ids it may advance to.
 * @param {unknown} raw  the file's `advances`
 * @returns {{ table: Map<number, Set<number>>, problems: string[] }}
 */
export function readAdvances(raw) {
  /** @type {Map<number, Set<number>>} */
  const table = new Map()
  /** @type {string[]} */
  const problems = []
  if (!Array.isArray(raw)) return { table, problems: ["advances: a list of { from, to: [...] }"] }
  const job = (/** @type {unknown} */ id) => Number.isInteger(id) && /** @type {number} */ (id) >= 0 && /** @type {number} */ (id) < 10000
  for (const [index, row] of raw.entries()) {
    if (!row || typeof row !== "object" || !job(row.from) || !Array.isArray(row.to) || !row.to.length || !row.to.every(job)) {
      problems.push(`advances[${index}]: { from: a job id, to: [job ids] }`)
      continue
    }
    if (table.has(row.from)) problems.push(`advances[${index}]: job ${row.from} is listed twice`)
    table.set(row.from, new Set([...(table.get(row.from) ?? []), ...row.to]))
  }
  return { table, problems }
}

/**
 * Whether a change of class is a real advancement. Anything not on the list is silent.
 * @param {number | undefined} from
 * @param {number | undefined} to
 * @param {ReadonlyMap<number, ReadonlySet<number>>} table
 */
export const isAdvance = (from, to, table) => from !== undefined && to !== undefined && from !== to && Boolean(table.get(from)?.has(to))

/**
 * Whether a player's emote is aimed at the bot (spec 02, reaction 4).
 * @param {SeenUnit} player
 * @param {Cell | undefined} target  where the bot stands
 * @param {readonly Cell[]} others  every other unit near the player (the bot's own cell may be among them: it is skipped)
 */
export function aimedAt(player, target, others) {
  const from = player.at
  if (!from || !target || player.facing === undefined) return false
  if (from.x === target.x && from.y === target.y) return false
  const away = distance(from, target)
  if (away > emoteReach) return false
  const facing = player.facing
  const faces = (/** @type {Cell} */ cell) => [0, 1, 7].includes((facingDirection(from, cell) - facing + 8) % 8)
  if (!faces(target)) return false
  for (const cell of others) {
    if ((cell.x === target.x && cell.y === target.y) || (cell.x === from.x && cell.y === from.y)) continue
    if (distance(from, cell) < away && faces(cell)) return false
  }
  return true
}

/**
 * @typedef {{ id: number, called?: string, back?: string, line?: "thanks" | "anger" }} EmoteRow
 *   `back`: the emote given back, by his name; `line`: the kind of line said instead (`notice.emote`)
 */

/**
 * The table of emotes given back, read from its file and checked: every emote given back is a name in his `emotes`
 * (the performer refuses any other), and the muted mark is never answered.
 * @param {unknown} raw  the file's `emotes`
 * @returns {{ table: Map<number, EmoteRow>, problems: string[] }}
 */
export function readEmoteTable(raw) {
  /** @type {Map<number, EmoteRow>} */
  const table = new Map()
  /** @type {string[]} */
  const problems = []
  if (!Array.isArray(raw)) return { table, problems: ["emotes: a list of { id, back or line }"] }
  for (const [index, row] of raw.entries()) {
    const where = `emotes[${index}]`
    if (!row || typeof row !== "object" || !Number.isInteger(row.id) || row.id < 0 || row.id > 255) {
      problems.push(`${where}: id is rAthena's emotion number`)
      continue
    }
    for (const key of Object.keys(row)) if (!["id", "called", "back", "line"].includes(key)) problems.push(`${where}: unknown key ${key}`)
    if (row.id === mutedEmote) problems.push(`${where}: ${mutedEmote} is the server's mark over a muted character, never a player's emote`)
    if (row.back !== undefined && !Object.hasOwn(emotes, row.back)) problems.push(`${where}: unknown emote ${row.back}: ${Object.keys(emotes).join(", ")}`)
    if (row.line !== undefined && row.line !== "thanks" && row.line !== "anger") problems.push(`${where}: line is thanks or anger`)
    if (row.back === undefined && row.line === undefined) problems.push(`${where}: gives back an emote, a line, or both`)
    if (row.called !== undefined && typeof row.called !== "string") problems.push(`${where}: called is the player's command, as text`)
    if (table.has(row.id)) problems.push(`${where}: ${row.id} is listed twice`)
    if (!problems.some(problem => problem.startsWith(`${where}:`))) table.set(row.id, { id: row.id, called: row.called, back: row.back, line: row.line })
  }
  return { table, problems }
}

/**
 * What a bot gives back for an emote, or undefined when it doesn't answer it.
 * @param {number | undefined} id
 * @param {ReadonlyMap<number, EmoteRow>} table
 */
export const emoteReply = (id, table) => (id === undefined || id === mutedEmote ? undefined : table.get(id))
