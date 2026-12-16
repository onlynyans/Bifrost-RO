// @ts-check
// Atelier: a headcount of every town in the running world (the host's request, 2026-12-14): how many Bifrost bots,
// Population Engine shells and other players (people) stand in each town, and the totals.
//
//   node addons/population-engine/scripts/headcount.mjs              the world of the checkout it is run from (npm start's)
//   node addons/population-engine/scripts/headcount.mjs --towns prontera,izlude
//
// It signs a character of its own in through the launcher's bridge (.bifrost/host.json), with the client's own
// session code, hides it (@hide, so nobody sees it), and asks @whomap3 for each town. A shell is a player whose account
// id is in the mod's range (95,000,000 and up); a bot is a player named in the bot roster (.bifrost/bots.json); anyone
// else is a person. Shells are in no database table, so asking the map server is the only way to count them.
//
// The account is its own: made on the first run (headcount + a few letters), kept in .bifrost/headcount.json, and given
// administrator rights (group 99) only while it counts, then set back to 0 (AGENTS.md), even when the count fails.
// Its character stays hidden wherever it last stood.
import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { GameSession } from "../../../client/session.mjs"
import * as loginCodec from "../../../client/login-codec.mjs"

const root = path.resolve(import.meta.dirname, "..", "..", "..")

/** Pre-Renewal's towns, the novice grounds and the towns Bifrost's bots live in; every town of the shell layout too. */
export const defaultTowns = Object.freeze([
  "prontera", "izlude", "geffen", "payon", "alberta", "morocc", "aldebaran", "yuno", "comodo", "umbala", "niflheim",
  "xmas", "amatsu", "gonryun", "louyang", "ayothaya", "lighthalzen", "einbroch", "einbech", "hugel", "rachel", "veins",
  "moscovia", "brasilis", "new_1-1", "new_1-2", "new_1-3",
])

/** The mod's shell account ids (POPULATION_ENGINE_ACCOUNT_ID_BASE and _END in its src/common/mmo.hpp). */
export const isShellAccount = (/** @type {number} */ id) => id >= 95000000 && id < 100000000

/**
 * Sorts @whomap3's lines into bots, shells and people. Each player line reads "(CID:1/AID:2)Name: Someone| Location:
 * prontera 150 180" as an administrator sees it.
 * @param {string[]} lines
 * @param {Set<string>} botNames
 * @param {string} self the counting character's own name, left out
 */
export function sortPlayers(lines, botNames, self) {
  const tally = { bots: 0, shells: 0, people: 0 }
  for (const line of lines) {
    const match = /\(CID:\d+\/AID:(\d+)\)Name: (.*?)\| Location:/.exec(line)
    if (!match || match[2] === self) continue
    if (isShellAccount(Number(match[1]))) tally.shells++
    else if (botNames.has(match[2])) tally.bots++
    else tally.people++
  }
  return tally
}

/** The table printed, one row per town with anyone in it, and the totals. */
export function formatTable(/** @type {{ town: string, bots: number, shells: number, people: number }[]} */ rows) {
  const shown = rows.filter(row => row.bots + row.shells + row.people > 0)
  const total = shown.reduce((sum, row) => ({ bots: sum.bots + row.bots, shells: sum.shells + row.shells, people: sum.people + row.people }), { bots: 0, shells: 0, people: 0 })
  const line = (/** @type {string} */ town, /** @type {{ bots: number, shells: number, people: number }} */ row) =>
    `${town.padEnd(12)} ${String(row.bots).padStart(6)} ${String(row.shells).padStart(7)} ${String(row.bots + row.shells).padStart(13)} ${String(row.people).padStart(7)}`
  return [
    `${"Town".padEnd(12)} ${"Bots".padStart(6)} ${"Shells".padStart(7)} ${"Bots+shells".padStart(13)} ${"People".padStart(7)}`,
    ...shown.map(row => line(row.town, row)),
    line("All towns", total),
  ].join("\n")
}

/** One statement in this world's database, through docker compose as the admin page does (server/admin.mjs). */
function sql(/** @type {string} */ statement) {
  const run = spawnSync("docker", ["compose", "exec", "-T", "-e", "MYSQL_PWD=ragnarok", "db", "mariadb", "--batch", "--skip-column-names", "--user=ragnarok", "ragnarok"], { cwd: root, encoding: "utf8", input: statement, windowsHide: true })
  if (run.status !== 0) throw new Error(`The database refused a statement: ${(run.stderr || run.error?.message || "").trim()}`)
  return run.stdout
}

/** This tool's account: from .bifrost/headcount.json, or made now and saved there. */
function account() {
  const file = path.join(root, ".bifrost", "headcount.json")
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"))
  const made = { username: `headcount${randomBytes(3).toString("hex")}`, password: randomBytes(10).toString("hex"), character: `Headcount${randomBytes(2).toString("hex")}` }
  sql(`INSERT INTO login (userid,user_pass,sex,group_id) VALUES ('${made.username}','${made.password}','M',0);\n`)
  writeFileSync(file, `${JSON.stringify(made, null, 2)}\n`)
  return made
}

async function main(/** @type {string[]} */ argv) {
  const hostFile = path.join(root, ".bifrost", "host.json")
  if (!existsSync(hostFile)) throw new Error("No .bifrost/host.json: start the world from this checkout first (npm start).")
  const host = JSON.parse(readFileSync(hostFile, "utf8"))
  const townsAt = argv.indexOf("--towns")
  const towns = townsAt >= 0 ? argv[townsAt + 1].split(",").map(town => town.trim()).filter(Boolean) : [...defaultTowns]
  const roster = existsSync(path.join(root, ".bifrost", "bots.json")) ? JSON.parse(readFileSync(path.join(root, ".bifrost", "bots.json"), "utf8")) : []
  const botNames = new Set((Array.isArray(roster) ? roster : []).map((/** @type {{ name: string }} */ bot) => bot.name))
  const mine = account()
  sql(`UPDATE login SET group_id=99 WHERE userid='${mine.username}';\n`)
  // GameSession reads the bridge's address from globalThis.location (client/session.mjs).
  Object.assign(globalThis, { location: new URL(host.url) })
  /** @type {any[]} */
  const events = []
  /** @type {(() => void) | undefined} */
  let wake
  const session = /** @type {any} */ (new GameSession(loginCodec, (/** @type {any} */ event) => { events.push(event); wake?.() }))
  const until = (/** @type {(event: any) => boolean} */ found, /** @type {string} */ what, start = 0, ms = 20000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${what}.`)), ms)
    wake = () => {
      const event = events.slice(start).find(item => item.type === "error" || found(item))
      if (!event) return
      clearTimeout(timer)
      wake = undefined
      if (event.type === "error") reject(new Error(event.message))
      else resolve(event)
    }
    wake()
  })
  try {
    session.connect(host.token, mine.username, mine.password)
    let list = /** @type {any} */ (await until(event => event.type === "characters", "the character list"))
    if (!list.characters?.length) {
      const before = events.length
      session.create(mine.character)
      list = await until(event => event.type === "characters" && event.characters?.length, "the counting character", before)
    }
    const name = list.characters[0].name
    const before = events.length
    session.select(list.characters[0].slot)
    await until(event => event.type === "map", "entering the world", before)
    // Each command waits for its answer: the map server drops a command sent while the one before is still answered,
    // and the first @whomap3 sent right behind @hide came back empty. A town that never answers is asked again.
    const hideStart = events.length
    session.say(name, "@hide")
    await until(event => event.type === "chat" && event.self && /invisible/i.test(String(event.text)), "@hide", hideStart, 5000).catch(() => undefined)
    const rows = []
    for (const town of towns) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const start = events.length
        session.say(name, `@whomap3 ${town}`)
        const answered = await until(event => event.type === "chat" && event.self && /players? found|No player found|not found/i.test(String(event.text)), `@whomap3 ${town}`, start, 8000).then(() => true, () => false)
        if (!answered) continue
        const lines = events.slice(start).filter(event => event.type === "chat" && event.self).map(event => String(event.text))
        rows.push({ town, ...sortPlayers(lines, botNames, name) })
        break
      }
    }
    console.log(formatTable(rows))
  } finally {
    session.close()
    sql(`UPDATE login SET group_id=0 WHERE userid='${mine.username}';\n`)
  }
}

if (path.resolve(process.argv[1] ?? "").toLowerCase() === import.meta.filename.toLowerCase()) {
  main(process.argv.slice(2)).then(() => process.exit(0), error => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
