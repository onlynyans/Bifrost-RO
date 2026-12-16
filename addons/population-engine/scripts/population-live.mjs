// @ts-check
// Atelier: what the Population Engine add-on's live checks share (addons/population-engine/qa.md): finding the
// second test-world slot and proving it is that slot, reading its database, making its test accounts, and playing a
// character in it through its own bridge with the client's session code, as client/test/rathena.test.mjs does. The
// live test (addons/population-engine/test/population-live.test.mjs) and the benchmark (addons/population-engine/scripts/population-bench.mjs)
// both start here. Nothing here starts, stops or rebuilds a container: every Docker call reads (inspect, logs, stats,
// a SELECT) or runs one statement in slot 2's database container, named by its container name after its Compose
// label has been checked. The host's world (project "bifrost", ports 6900, 6121, 5121, 8099 and 8100) is refused.
import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { GameSession } from "../../../client/session.mjs"
import * as loginCodec from "../../../client/login-codec.mjs"
import { slot2, targetProblems } from "./population-qa.mjs"

/** A refusal: the reason a live check will not go on, said plainly. */
export class Refusal extends Error {}

/**
 * docker with arguments, its output as text; never through a shell.
 * @param {string[]} args
 * @param {{ input?: string, env?: Record<string, string | undefined>, cwd?: string, timeout?: number }} [options]
 */
export function docker(args, { input, env, cwd, timeout = 60000 } = {}) {
  const run = spawnSync("docker", args, { encoding: "utf8", input, env: env ?? process.env, cwd, timeout, windowsHide: true, maxBuffer: 1 << 28 })
  return { status: run.status, stdout: run.stdout ?? "", stderr: `${run.stderr ?? ""}${run.error ? run.error.message : ""}` }
}

/**
 * A container's Compose project, service, folder, state and published ports, or undefined when there is none.
 * @param {string} name
 */
export function inspectContainer(name) {
  const run = docker(["inspect", name])
  if (run.status !== 0) return undefined
  const [box] = JSON.parse(run.stdout)
  const labels = box?.Config?.Labels ?? {}
  const published = Object.values(box?.NetworkSettings?.Ports ?? {}).flat().filter(Boolean).map(binding => Number(/** @type {any} */ (binding).HostPort))
  /** @type {Record<string, string>} */
  const env = Object.fromEntries((box?.Config?.Env ?? []).map((/** @type {string} */ line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]))
  return {
    name, project: labels["com.docker.compose.project"], service: labels["com.docker.compose.service"], dir: labels["com.docker.compose.project.working_dir"],
    running: box?.State?.Running === true, health: box?.State?.Health?.Status, startedAt: box?.State?.StartedAt, published, env,
  }
}

/**
 * Slot 2, proven: its game and database containers carry its Compose project, publish only its ports, and its
 * launcher's host.json (in the folder Compose recorded, or the one given) points at its page and login port. Throws a
 * Refusal naming every problem otherwise.
 * @param {{ dir?: string }} [options] the test world's checkout; by default the folder of its game container
 */
export function slot2World({ dir } = {}) {
  const game = inspectContainer(slot2.game)
  const db = inspectContainer(slot2.db)
  if (!game?.running || !db?.running) throw new Refusal(`Slot 2's containers (${slot2.game}, ${slot2.db}) are not running. Start it with: node addons/atelier/scripts/test-world.mjs start --slot 2`)
  const problems = [
    ...targetProblems({ project: game.project, ports: game.published }).map(problem => `${slot2.game}: ${problem}`),
    ...targetProblems({ project: db.project, ports: db.published }).map(problem => `${slot2.db}: ${problem}`),
  ]
  const want = [slot2.ports.login, slot2.ports.char, slot2.ports.map].sort()
  if (JSON.stringify([...new Set(game.published)].sort()) !== JSON.stringify(want)) problems.push(`${slot2.game} publishes ${game.published.join(", ") || "nothing"}, not ${want.join(", ")}`)
  const folder = dir ?? game.dir
  const file = folder ? path.join(folder, ".bifrost", "host.json") : undefined
  if (!file || !existsSync(file)) problems.push(`no launcher record at ${file ?? "(no folder)"}; is the test world's launcher running?`)
  const host = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
  if (file && existsSync(file)) problems.push(...targetProblems({ url: host.url }).map(problem => `host.json: ${problem}`))
  if (host.url && !host.token) problems.push("host.json has no invite token")
  if (problems.length) throw new Refusal(`This is not slot 2, or not all of it:\n  - ${problems.join("\n  - ")}`)
  return { dir: /** @type {string} */ (folder), url: String(host.url), token: String(host.token), launcherPid: Number(host.pid), game, db }
}

/**
 * One statement in slot 2's database, as its own user, with tab-separated rows back. The container is named, not the
 * project, and slot2World has checked its label, so this cannot reach the host's database.
 * @param {string} statement
 */
export function slot2Sql(statement) {
  const run = docker(["exec", "-i", "-e", "MYSQL_PWD=ragnarok", slot2.db, "mariadb", "--user=ragnarok", "--batch", "--skip-column-names", "ragnarok"], { input: statement })
  if (run.status !== 0) throw new Error(`Slot 2's database refused the statement: ${run.stderr.trim()}`)
  return run.stdout
}

const accountName = /^[A-Za-z0-9]{4,23}$/

/**
 * A fresh account in slot 2 (scripts/account.mjs does the same against the checkout's own project).
 * @param {string} username
 * @param {{ group?: number }} [options] 99 for an administrator, only while @commands are needed (AGENTS.md)
 */
export function slot2Account(username, { group = 0 } = {}) {
  const password = randomBytes(10).toString("hex")
  if (!accountName.test(username) || !Number.isInteger(group) || group < 0 || group > 99) throw new Error("Give a 4 to 23 letter account name and a group from 0 to 99.")
  slot2Sql(`INSERT INTO login (userid,user_pass,sex,group_id) VALUES ('${username}','${password}','M',${group});\n`)
  return { username, password }
}

/** Takes administrator rights away again. @param {string} username @param {number} group */
export function slot2AccountGroup(username, group) {
  if (!accountName.test(username) || !Number.isInteger(group)) throw new Error("Give an account name and a group.")
  slot2Sql(`UPDATE login SET group_id=${group} WHERE userid='${username}';\n`)
}

/** The live shell count the mod writes on each autosummon tick, or undefined before its table has a row. */
export function shellCountInDatabase() {
  const value = slot2Sql("SELECT active_count FROM cp_population_stats WHERE id = 1;").trim()
  return value === "" ? undefined : Number(value)
}

/** Characters rAthena marks online: the admin page's count, which leaves shells out. */
export const onlineCharacters = () => Number(slot2Sql("SELECT COUNT(*) FROM `char` WHERE online = 1;").trim())

/**
 * A character in slot 2: its session, every event it has had, and a way to wait for one. Shaped like
 * client/test/rathena.test.mjs's player(), plus the chat lines the server sends it (clif_displaymessage, 0x008e).
 * @param {{ url: string, token: string }} world
 * @param {{ onEvent?: (event: any) => void }} [options]
 */
export function slot2Player(world, { onEvent } = {}) {
  // GameSession reads the bridge's address and the login port from globalThis.location (client/session.mjs).
  /** @type {any} */ (globalThis).location = new URL(world.url)
  /** @type {any[]} */
  const events = []
  /** @type {(() => void) | undefined} */
  let wake
  const session = /** @type {any} */ (new GameSession(loginCodec, (/** @type {any} */ event) => {
    events.push(event)
    onEvent?.(event)
    wake?.()
  }))
  /**
   * @param {(event: any) => boolean} predicate
   * @param {string} description
   * @param {number} [start]
   * @param {number} [timeoutMs]
   * @returns {Promise<any>}
   */
  function until(predicate, description, start = 0, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        wake = undefined
        reject(new Error(`Timed out waiting for ${description}.`))
      }, timeoutMs)
      wake = () => {
        const event = events.slice(start).find(item => item.type === "error" || predicate(item))
        if (!event) return
        clearTimeout(timer)
        wake = undefined
        if (event.type === "error") reject(new Error(event.message))
        else resolve(event)
      }
      wake()
    })
  }
  /** The server's own lines to this character since `start`. @param {number} start */
  const serverLines = start => events.slice(start).filter(event => event.type === "chat" && event.self).map(event => String(event.text))
  return { session, events, until, count: () => events.length, serverLines, close: () => session.close() }
}

/**
 * Signs a new account in, makes its character and enters the map, as rathena.test.mjs's enter() does.
 * @param {{ url: string, token: string }} world
 * @param {string} name account and character name
 * @param {{ group?: number, onEvent?: (event: any) => void }} [options]
 */
export async function enterSlot2(world, name, { group = 0, onEvent } = {}) {
  const account = slot2Account(name, { group })
  const player = slot2Player(world, { onEvent })
  player.session.connect(world.token, account.username, account.password)
  await player.until(event => event.type === "characters", "the character list", 0, 30000)
  const before = player.count()
  player.session.create(name)
  const created = await player.until(event => event.type === "characters" && event.characters?.length, "character creation", before, 30000)
  player.session.select(created.characters[0].slot)
  const map = await player.until(event => event.type === "map", "map login", before, 30000)
  return { ...player, account, map, name }
}

/**
 * An @command, sent until the server answers in a way `done` accepts (rathena.test.mjs's command(), with a wait for
 * multi-line replies such as @populate stats). Returns the server's lines after the command.
 * @param {ReturnType<typeof slot2Player>} player
 * @param {string} name the character's name, which the server expects in front of chat
 * @param {string} text
 * @param {(lines: string[]) => boolean} done
 * @param {{ attempts?: number, waitMs?: number }} [options]
 */
export async function command(player, name, text, done, { attempts = 6, waitMs = 1500 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const mark = player.count()
    player.session.say(name, text)
    await new Promise(resolve => setTimeout(resolve, waitMs))
    const lines = player.serverLines(mark)
    if (done(lines)) return lines
  }
  throw new Error(`The server did not answer ${text}.`)
}

/** A short random suffix for account and character names. */
export const suffix = () => randomBytes(4).toString("hex")
