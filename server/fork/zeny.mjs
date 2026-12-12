// @ts-check
// Bifrost fork, the zeny refill (the host's request, 2026-12-10): a bot's zeny is set back to 5,000,000 each time the
// bot process starts, so no bot runs dry on potions, wings, supplies or Mammonite between the owner's setups. His code
// gives every bot 5,000,000 when it sets the bot up and never again; bots earn little from loot (they sell it at a
// Tool Dealer on their town trips), so every hunter slowly spends its purse.
//
// One database statement per start, before the bots sign in, for the roster being started (the world's or the
// battleground crew's). rAthena keeps an online character's zeny in memory and writes it back when it saves, so only
// characters signed out are changed; one still held by the game server from a stop seconds ago is refilled at the
// next start. A bot with more than 5,000,000 keeps it. The switch, .bifrost/world/zeny.json `{ "on": true }`, is off
// by default (node scripts/fork/zeny.mjs on). Without the fork his code never refills, as before.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

/** What a bot's purse is refilled to: what the owner's setup gives (builds.mjs batchCharacterStatements). */
export const purse = 5000000

const settingsFile = (/** @type {string} */ root) => path.join(root, ".bifrost", "world", "zeny.json")

/** Whether the refill is on; off when the file is missing or unreadable. */
export function readSwitch(/** @type {string} */ root) {
  try {
    return JSON.parse(readFileSync(settingsFile(root), "utf8"))?.on === true
  } catch {
    return false
  }
}

/** Writes the switch (scripts/fork/zeny.mjs). */
export function writeSwitch(/** @type {string} */ root, /** @type {boolean} */ on) {
  const file = settingsFile(root)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, `${JSON.stringify({ on }, null, 2)}\n`)
  renameSync(`${file}.tmp`, file)
}

/**
 * The statement that refills the bots of `roster` (their account names), or "" for none. Account names that are not
 * plain letters and digits are left out, so nothing from a file reaches the SQL unquoted.
 * @param {{ username?: unknown }[]} roster
 */
export function refillStatement(roster) {
  const users = [...new Set(roster.map(plan => String(plan.username ?? "").toLowerCase()).filter(user => /^[a-z0-9_]+$/.test(user)))]
  if (!users.length) return ""
  return `UPDATE \`char\` c JOIN login l ON l.account_id = c.account_id SET c.zeny = ${purse}`
    + ` WHERE c.online = 0 AND c.zeny < ${purse} AND LOWER(l.userid) IN (${users.map(user => `'${user}'`).join(", ")});`
}

/**
 * The hook in bots.mjs `runBots` (after the roster is planned): refills the roster's bots while the switch is on and
 * the fork's entry loads, in a database call of its own, so a fault here never stops the owner's start.
 * @param {{ roster: { username?: unknown }[], root: string, database: (statement: string, root: string) => unknown, log?: (text: string) => void }} host
 */
export async function refill({ roster, root, database, log = console.log }) {
  if (!readSwitch(root)) return
  // The fork is all there or all off in a process: when its entry does not load, neither does the refill.
  if (!(await import("./upstream.mjs").then(() => true, () => false))) {
    log("Bifrost fork: the zeny refill is off this start, as the fork's entry (server/fork/upstream.mjs) did not load.")
    return
  }
  const statement = refillStatement(roster)
  if (!statement) return
  try {
    database(statement, root)
    log(`Bots signed out have their zeny back at ${purse.toLocaleString("en")}.`)
  } catch (error) {
    log(`Bifrost fork: the zeny refill failed (${error instanceof Error ? error.message : error})`)
  }
}
