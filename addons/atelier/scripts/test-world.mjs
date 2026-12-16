// The test world (living-world spec 01, phase 0): a second, separate Bifrost world on this computer, run from the
// checkout this script is in, so an agent checks its own branch there and never in the host's own world.
//
//   node addons/atelier/scripts/test-world.mjs start [--bots N] [--assets <folder>]   20 bots unless told; up to 2,000, or 1,000 beside the host's world
//   node addons/atelier/scripts/test-world.mjs start --slot 2 [...]                    the second slot, beside the first (see slots below)
//   node addons/atelier/scripts/test-world.mjs status                                   exits 0 while it runs, 3 when not
//   node addons/atelier/scripts/test-world.mjs stop
//   node addons/atelier/scripts/test-world.mjs account <name> [--admin | --player]      a new test account, or its group
//   node addons/atelier/scripts/test-world.mjs start --owner <checkout> [--dry-run]     the owner's clean code in this slot (owner-world.mjs)
//   node addons/atelier/scripts/test-world.mjs owner-checkout [--ref <ref>]             make or refresh that clean checkout
//
// It is the host's own npm start (scripts/host.mjs) with other settings, left running in the background:
// - Its own Compose project, bifrost-test, so its own containers, images, database volume and accounts. Every
//   docker compose call in its process tree (the launcher's, the admin page's, the bots') acts on that project,
//   because COMPOSE_PROJECT_NAME ranks above compose.yml's `name:`. Start proves it with `docker compose config`
//   before anything runs, and writes the name into this checkout's .env too, so docker compose run here by
//   anything else (the director, scripts/account.mjs, an agent's own command) acts on the test world as well.
// - Its own game server ports, which rAthena listens on and tells the client (compose.yml, rathena/start.sh). Its
//   bridge lets players reach only those, and its web and admin pages have ports of their own.
// - This checkout's own .bifrost folder: its own bot passwords, settings and English text tables.
// It refuses to start in the repository's main checkout, where the host's world runs, and when its ports are taken.
// Every Docker command here names the test project or reads only; none acts on the host's (bifrost). In a checkout
// that has run it, start the world with this script rather than npm start, which would not move the ports; Docker
// refuses those while the host's world holds them.
import { spawn, spawnSync } from "node:child_process"
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { samePath } from "./owner-mode.mjs"

// Two slots, so two branches can each have a test world beside the host's (the host's request, 2026-12-12: the main
// branch's test world stays up while the Population Engine branch is tried). Slot 1 is the test world as it always
// was; slot 2 has its own project, volume and ports, 10,000 above slot 1's. A checkout keeps the slot it first started
// in, because its .env names the slot's project (nameProjectInEnvFile), so status and stop need no --slot after that.
export const slots = Object.freeze({
  1: Object.freeze({ project: "bifrost-test", ports: Object.freeze({ login: 16900, char: 16121, map: 15121, web: 18099, admin: 18100 }) }),
  2: Object.freeze({ project: "bifrost-test-2", ports: Object.freeze({ login: 26900, char: 26121, map: 25121, web: 28099, admin: 28100 }) }),
})

/**
 * The slot for this run: --slot, else BIFROST_TEST_SLOT, else the slot whose project this checkout's .env names, else 1.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @param {string | undefined} dir the checkout, whose .env is read last; undefined skips it
 */
export function chooseSlot(argv, env, dir) {
  const given = argv.includes("--slot") ? argv[argv.indexOf("--slot") + 1] : env.BIFROST_TEST_SLOT
  if (given !== undefined && given !== "") {
    if (!(given in slots)) throw new Error(`There are test world slots 1 and 2, not "${given}".`)
    return Number(given)
  }
  if (dir === undefined) return 1
  const file = path.join(dir, ".env")
  const named = existsSync(file) ? readFileSync(file, "utf8").match(/^[ \t]*COMPOSE_PROJECT_NAME[ \t]*=[ \t]*(\S*)[ \t\r]*$/m)?.[1] : undefined
  return Number(Object.keys(slots).find(key => slots[/** @type {1 | 2} */ (Number(key))].project === named) ?? 1)
}

// The checkout's .env counts only for this command itself: a module that imports this one (a test, the benchmark)
// gets slot 1 unless its own command line or BIFROST_TEST_SLOT says otherwise, so a checkout in slot 2 still tests slot 1's values.
const ranAsCommand = path.resolve(process.argv[1] ?? "").toLowerCase() === import.meta.filename.toLowerCase()
export const slot = chooseSlot(process.argv.slice(2), process.env, ranAsCommand ? path.resolve(import.meta.dirname, "..", "..", "..") : undefined)
export const project = slots[/** @type {1 | 2} */ (slot)].project
export const ports = slots[/** @type {1 | 2} */ (slot)].ports
// The host's world: never published, listened on or signed into from here.
export const hostPorts = Object.freeze([6900, 6121, 5121, 8099, 8100])
export const defaultBots = 20
// Measured on 2026-12-10 beside the host's world and its 2,000 bots: about 1,300 test bots into the sign-in wave,
// Windows ran out of loopback ports (WSAEADDRINUSE and WSAENOBUFS in the test bridge's log). Every connection on the
// PC draws on those, so new connections to either world can fail while it lasts. 1,000 stays below that, and it is
// the most while the host's world is up. With the host's world stopped there is no second crowd, and the test world
// takes what the fork's own launcher does (scripts/host.mjs): the 2,000-bot checks of the living world need that.
export const maxBots = 2000
export const maxBotsBesideHost = 1000
// The host's world counts as up while its launcher's web port answers: that process runs its bots and its bridge.
// Its game server's containers may stay up after it; they hold no bot connections.
export const hostWebPort = 8099

// Why a crowd is refused, or undefined when it may start.
export function crowdRefusal(bots, hostUp) {
  if (!hostUp || bots <= maxBotsBesideHost) return undefined
  return `The host's world is running (its page answers on port ${hostWebPort}), and more than ${maxBotsBesideHost} test bots beside it can run this PC out of loopback ports. Start with --bots ${maxBotsBesideHost} or fewer, or wait until the host's world is stopped.`
}

const root = path.resolve(import.meta.dirname, "..", "..", "..")
export const files = dir => ({
  state: path.join(dir, ".bifrost", "test-world.json"),
  log: path.join(dir, ".bifrost", "test-world.log"),
  host: path.join(dir, ".bifrost", "host.json"),
  launcher: path.join(dir, "scripts", "host.mjs"),
})
// One start at a time on this computer, whichever checkout it runs from.
const startLock = path.join(os.tmpdir(), "bifrost-test-world-start.json")

// The environment of everything the test world runs. The invite of whatever world the caller's shell knew is
// dropped, so nothing here can reach it.
export function worldEnv(base = process.env) {
  const env = { ...base, COMPOSE_PROJECT_NAME: project }
  env.BIFROST_LOGIN_PORT = String(ports.login)
  env.BIFROST_CHAR_PORT = String(ports.char)
  env.BIFROST_MAP_PORT = String(ports.map)
  delete env.BIFROST_URL
  delete env.BIFROST_TOKEN
  return env
}

// What `docker compose config --format json` says the test world would be, checked before it starts: its own
// project and volume, the test ports and nothing of the host's.
export function configProblems(config) {
  const problems = []
  if (config?.name !== project) problems.push(`the Compose project would be "${config?.name}", not ${project}`)
  const volume = config?.volumes?.database?.name
  if (volume !== `${project}_database`) problems.push(`the database volume would be "${volume}", not ${project}_database`)
  const game = [ports.login, ports.char, ports.map].map(port => `127.0.0.1:${port}:${port}`)
  const published = (config?.services?.game?.ports ?? []).map(port => `${port.host_ip}:${port.published}:${port.target}`)
  if ([...published].sort().join() !== [...game].sort().join()) {
    problems.push(`the game server would publish ${published.join(", ") || "no ports"}, not ${game.join(", ")}`)
  }
  for (const [name, service] of Object.entries(config?.services ?? {})) {
    for (const port of service.ports ?? []) {
      if (hostPorts.includes(Number(port.published))) problems.push(`${name} would publish the host's port ${port.published}`)
    }
  }
  const environment = config?.services?.game?.environment ?? {}
  for (const [name, port] of [["BIFROST_LOGIN_PORT", ports.login], ["BIFROST_CHAR_PORT", ports.char], ["BIFROST_MAP_PORT", ports.map]]) {
    if (environment[name] !== String(port)) problems.push(`rAthena would get ${name}=${environment[name] || "(unset)"}, not ${port}`)
  }
  return problems
}

// Whether a process's command line is the launcher of the checkout at `dir`. A process id alone could have been
// reused by anything since, the host's own world included.
export function isLauncherOf(commandLine, dir) {
  const flat = text => String(text ?? "").replaceAll("\\", "/").toLowerCase()
  return flat(commandLine).includes(flat(files(dir).launcher))
}

export { samePath }

// --bots N: a whole number from 0 to 2,000, 20 when not given; undefined when it is not one.
export function botCount(args) {
  if (!args.includes("--bots")) return defaultBots
  const value = args[args.indexOf("--bots") + 1]
  const count = /^\d+$/.test(value ?? "") ? Number(value) : NaN
  return count <= maxBots ? count : undefined
}

export const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
export const readJson = file => {
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return undefined
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const say = text => console.log(text)
class Refusal extends Error {}
export const refuse = text => {
  throw new Refusal(text)
}

export function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === "EPERM"
  }
}

export function commandLine(pid) {
  const result = process.platform === "win32"
    ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`], { encoding: "utf8", windowsHide: true })
    : spawnSync("ps", ["-o", "args=", "-p", String(Number(pid))], { encoding: "utf8" })
  return result.status === 0 ? result.stdout.trim() : ""
}

// The launcher a checkout's state file names, when that process is still running and still that launcher.
export function launcher(dir) {
  const state = readJson(files(dir).state)
  if (!state?.pid || !alive(state.pid)) return { state }
  return { state, pid: isLauncherOf(commandLine(state.pid), dir) ? state.pid : undefined }
}

// Ends the launcher and everything it started (the bridge and the bots). On Windows no signal reaches a Node
// process's handlers, so the whole tree ends at once, as the host's own stop() ends its bots.
async function endTree(pid) {
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true })
  else {
    try {
      process.kill(-pid, "SIGTERM")
    } catch {}
  }
  for (let tries = 0; tries < 40 && alive(pid); tries++) await sleep(250)
  if (alive(pid) && process.platform !== "win32") {
    try {
      process.kill(-pid, "SIGKILL")
    } catch {}
  }
}

// The test project's containers, wherever they were started from (Compose labels each with its folder).
export function containers() {
  const format = ["{{.Names}}", "{{.State}}", "{{.Status}}", '{{.Label "com.docker.compose.service"}}', '{{.Label "com.docker.compose.project.working_dir"}}'].join("\t")
  const result = spawnSync("docker", ["ps", "--all", "--filter", `label=com.docker.compose.project=${project}`, "--format", format], { encoding: "utf8", windowsHide: true })
  if (result.error || result.status !== 0) refuse(`Docker did not answer (${(result.stderr || result.error?.message || "").trim()}). Is it running?`)
  return result.stdout.split(/\r?\n/).filter(Boolean).map(line => {
    const [name, state, status, service, workingDir] = line.split("\t")
    return { name, state, status, service, workingDir }
  })
}

// docker compose for the test project only, named twice: by flag and by environment.
const compose = (args, options = {}) => spawnSync("docker", ["compose", "--project-name", project, ...args], {
  cwd: root, env: worldEnv(), encoding: "utf8", windowsHide: true, ...options,
})

// Proves what the launcher's own docker compose calls, which name no project, will act on.
function proveProject() {
  const result = spawnSync("docker", ["compose", "config", "--format", "json"], { cwd: root, env: worldEnv(), encoding: "utf8", windowsHide: true })
  if (result.status !== 0) refuse(`docker compose config failed: ${result.stderr.trim()}`)
  const problems = configProblems(JSON.parse(result.stdout))
  if (problems.length) refuse(`Not starting, because ${problems.join("; ")}. Nothing was started.`)
}

// The repository's main checkout, where the host's world runs, and why `dir` may not start a test world, if so.
export function checkoutOf(dir) {
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", windowsHide: true })
    return result.status === 0 ? result.stdout.trim() : undefined
  }
  const gitDir = git("rev-parse", "--absolute-git-dir")
  const common = git("rev-parse", "--git-common-dir")
  if (!gitDir || !common) return { refusal: `${dir} is not a git checkout, so there is no telling whether it is the host's own. Start the test world from a git worktree.` }
  const commonDir = path.resolve(dir, common)
  const main = path.dirname(commonDir)
  if (samePath(gitDir, commonDir) || samePath(dir, main)) {
    return { main, refusal: `${dir} is the repository's main checkout, where the host's own world runs. Start the test world from a git worktree of it instead.` }
  }
  return { main }
}

// Is anything on 127.0.0.1:port? Something answering, or a port this process cannot listen on, counts as taken.
export function portTaken(port) {
  return new Promise(resolve => {
    const probe = net.connect({ port, host: "127.0.0.1" })
    probe.setTimeout(1500)
    probe.once("connect", () => {
      probe.destroy()
      resolve(true)
    })
    probe.once("timeout", () => {
      probe.destroy()
      resolve(true)
    })
    probe.once("error", () => {
      const server = net.createServer()
      server.once("error", () => resolve(true))
      server.listen({ port, host: "127.0.0.1", exclusive: true }, () => server.close(() => resolve(false)))
    })
  })
}

// Does anything answer on 127.0.0.1:port? Only a connection is tried, and it is closed at once: this is asked of
// the host's own web port, which this script never listens on. A port that hangs counts as answering.
export function portAnswers(port) {
  return new Promise(resolve => {
    const probe = net.connect({ port, host: "127.0.0.1" })
    const done = answer => {
      probe.destroy()
      resolve(answer)
    }
    probe.setTimeout(1500)
    probe.once("connect", () => done(true))
    probe.once("timeout", () => done(true))
    probe.once("error", () => done(false))
  })
}

// A new worktree has no node_modules: it borrows the main checkout's, as the local pre-push hook does.
function borrowNodeModules(main) {
  const here = path.join(root, "node_modules")
  const there = path.join(main, "node_modules")
  if (existsSync(here) || !existsSync(there)) return
  symlinkSync(there, here, "junction")
  say(`  Borrowed node_modules from ${main}.`)
}

// The bridge for this checkout's host/ source: the main checkout's copy when it was built from the same source,
// instead of a download or a Go build. Otherwise the launcher gets one as it always does (server/bridge.mjs).
export async function borrowBridge(main, dir = root) {
  const { bridgeFingerprint, builtFrom } = await import("../../../server/bridge.mjs")
  const name = process.platform === "win32" ? "bifrost-host.exe" : "bifrost-host"
  const here = path.join(dir, "host", "bin", name)
  const there = path.join(main, "host", "bin", name)
  const source = await bridgeFingerprint(path.join(dir, "host"))
  if ((await builtFrom(here)) === source || !existsSync(there) || (await builtFrom(there)) !== source) return
  mkdirSync(path.dirname(here), { recursive: true })
  copyFileSync(there, here)
  writeFileSync(`${here}.source`, `${source}\n`)
  say(`  Copied the bridge from ${main}, built from the same host/ source.`)
}

// This checkout's .env names the test project, so any docker compose run here acts on it; Compose reads .env
// itself. Another project name already there is left for a person to sort out.
function nameProjectInEnvFile() {
  const file = path.join(root, ".env")
  const text = existsSync(file) ? readFileSync(file, "utf8") : ""
  const named = text.match(/^[ \t]*COMPOSE_PROJECT_NAME[ \t]*=[ \t]*(\S*)[ \t\r]*$/m)?.[1]
  if (named === project) return
  if (named !== undefined) refuse(`This checkout's .env names the Compose project "${named}", and the test world's is ${project}. Change that line, then start again.`)
  const lead = text && !text.endsWith("\n") ? "\n" : ""
  writeFileSync(file, `${text}${lead}# The test world (addons/atelier/scripts/test-world.mjs): docker compose run in this checkout acts on its own project.\nCOMPOSE_PROJECT_NAME=${project}\n`)
  say(`  This checkout's .env now names the ${project} project, for every docker compose run here.`)
}

// The Ragnarok Online folder: --assets, BIFROST_GAME_ASSETS, this checkout's saved one, or else the main
// checkout's. Only that one setting is read from the main checkout.
export function gameFolder(args, main) {
  const given = flag(args, "--assets")
  if (given && !given.startsWith("--")) return given
  const saved = dir => readJson(path.join(dir, ".bifrost", "config.json"))?.assets
  const folder = process.env.BIFROST_GAME_ASSETS || saved(root) || saved(main)
  if (!folder) refuse("Tell the test world where Ragnarok Online is: start --assets <folder>.")
  return folder
}

export function takeStartLock() {
  const held = readJson(startLock)
  if (held?.pid && held.pid !== process.pid && alive(held.pid)) {
    refuse(`Another test world is starting, from ${held.root}. Wait for it, then see: node addons/atelier/scripts/test-world.mjs status`)
  }
  writeFileSync(startLock, JSON.stringify({ pid: process.pid, root }))
  return () => {
    if (readJson(startLock)?.pid === process.pid) rmSync(startLock, { force: true })
  }
}

// The end of a log, read without loading all of it: a long run with 1,000 bots writes a lot.
function tail(file, bytes = 256 * 1024) {
  let fd
  try {
    const size = statSync(file).size
    const buffer = Buffer.alloc(Math.min(size, bytes))
    fd = openSync(file, "r")
    const read = readSync(fd, buffer, 0, buffer.length, size - buffer.length)
    return buffer.subarray(0, read).toString("utf8")
  } catch {
    return ""
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

const lastBotReport = text => [...text.matchAll(/^\[bots\] (\d+ (?:of|\/) \d+ bots (?:are playing across|online).*)$/gm)].at(-1)?.[1]

export function printWorld(dir, host) {
  say(`  Play here:   ${host?.invite ?? "(not yet)"}`)
  say(`  Admin panel: ${host?.admin ?? "(not yet)"}`)
  say(`  Game server: Compose project ${project}, ports ${ports.login}, ${ports.char} and ${ports.map}`)
  say(`  Log:         ${files(dir).log}`)
}

async function start(args) {
  if (args.includes("--owner")) return (await import("./owner-world.mjs")).ownerStart(args)
  const bots = botCount(args)
  if (bots === undefined) refuse(`--bots takes a number of bot players from 0 to ${maxBots}, for example: start --bots 200.`)
  const crowd = crowdRefusal(bots, bots > maxBotsBesideHost && (await portAnswers(hostWebPort)))
  if (crowd) refuse(crowd)
  const { main, refusal } = checkoutOf(root)
  if (refusal) refuse(refusal)
  const release = takeStartLock()
  try {
    const found = containers()
    const elsewhere = found.find(box => box.state === "running" && box.workingDir && !samePath(box.workingDir, root))
    if (elsewhere) refuse(`A test world is already running, from ${elsewhere.workingDir}. There is one at a time: stop it first with node addons/atelier/scripts/test-world.mjs stop`)
    const running = launcher(root)
    if (running.pid) {
      say(`The test world is already running from this checkout, with ${running.state.bots} bots.`)
      printWorld(root, readJson(files(root).host))
      if (args.includes("--bots") && bots !== running.state.bots) refuse("Stop it first to start it with another number of bots.")
      return
    }
    const host = readJson(files(root).host)
    if (host?.pid && alive(host.pid)) refuse(`A Bifrost host is already running from this checkout (process ${host.pid}). Stop it first.`)
    rmSync(files(root).host, { force: true })
    // The test project's own game server may still hold its ports, left up after its launcher ended; the launcher's
    // docker compose up takes it over. Every other port must be free.
    const ownGameUp = found.some(box => box.state === "running")
    const wanted = ownGameUp ? [ports.web, ports.admin] : Object.values(ports)
    const taken = []
    for (const port of wanted) if (await portTaken(port)) taken.push(port)
    if (taken.length) refuse(`The test world's port${taken.length > 1 ? "s" : ""} ${taken.join(", ")} ${taken.length > 1 ? "are" : "is"} taken on 127.0.0.1. Free ${taken.length > 1 ? "them" : "it"}, or stop what runs there, then start again.`)

    say(`Starting the test world from ${root}, with ${bots} bots.`)
    borrowNodeModules(main)
    await borrowBridge(main)
    nameProjectInEnvFile()
    const folder = gameFolder(args, main)
    proveProject()
    say(`  Checked: docker compose here acts on the ${project} project, on ports ${ports.login}, ${ports.char} and ${ports.map}.`)

    const { log, state, launcher: script } = files(root)
    mkdirSync(path.dirname(log), { recursive: true })
    const out = openSync(log, "w")
    const hostArgs = [script, "--port", String(ports.web), "--admin-port", String(ports.admin), "--no-open", "--assets", folder]
    if (bots) hostArgs.push("--bots", String(bots))
    const child = spawn(process.execPath, hostArgs, { cwd: root, env: worldEnv(), detached: true, stdio: ["ignore", out, out], windowsHide: true })
    closeSync(out)
    let exited
    child.once("exit", code => (exited = code ?? 1))
    child.unref()
    writeFileSync(state, `${JSON.stringify({ pid: child.pid, started: new Date().toISOString(), bots, ports, project }, null, 2)}\n`)
    await follow({ child, bots, exited: () => exited })
  } finally {
    release()
  }
}

// Passes on the launcher's progress until it is ready and, with bots, until they are all playing.
export async function follow({ dir = root, child, bots, exited }) {
  const { log, host: hostFile } = files(dir)
  let offset = 0
  let pending = ""
  let ready
  let report
  const readyBy = Date.now() + 25 * 60_000
  const botsBy = () => ready + (3 * 60 + bots) * 1000
  const fresh = () => {
    let fd
    try {
      const size = statSync(log).size
      if (size <= offset) return ""
      const buffer = Buffer.alloc(size - offset)
      fd = openSync(log, "r")
      const read = readSync(fd, buffer, 0, buffer.length, offset)
      offset += read
      return buffer.subarray(0, read).toString("utf8")
    } catch {
      return ""
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  for (;;) {
    const lines = (pending + fresh()).split(/\r?\n/)
    pending = lines.pop()
    for (const line of lines) {
      if (!ready && line.trim() && !/^\s*(Play here|Admin panel|Everyone signs up)/.test(line)) say(`  | ${line}`)
      else if (ready && !/bots are playing across/.test(line) && /^\[bots\] .*(Preparing|Prepared|bots online)|error|failed|stopped/i.test(line)) say(`  | ${line}`)
      report = lastBotReport(`${line}\n`) ?? report
    }
    if (exited() !== undefined) {
      say(`\nThe test world's launcher ended (status ${exited()})${ready ? " while its bots were signing in" : ""}. The end of its log:`)
      say(tail(log, 4000).trimEnd().split(/\r?\n/).slice(-25).map(line => `  | ${line}`).join("\n"))
      rmSync(files(dir).state, { force: true })
      refuse(`${ready ? "It is no longer running" : "It did not start"}. Read ${log}, then run node addons/atelier/scripts/test-world.mjs stop to clear what was left.`)
    }
    if (!ready && readJson(hostFile)?.pid === child.pid) {
      ready = Date.now()
      say("\nThe test world is ready.")
      printWorld(dir, readJson(hostFile))
      if (!bots) break
      say(`\nSigning in ${bots} bots…`)
    }
    if (ready && bots && report && /are playing across/.test(report)) {
      say(`  ${report}`)
      break
    }
    if (!ready && Date.now() > readyBy) refuse(`The test world is not ready after 25 minutes. Read ${log}; stop it with node addons/atelier/scripts/test-world.mjs stop`)
    if (ready && bots && Date.now() > botsBy()) {
      say(`  The bots are still signing in${report ? ` (${report})` : ""}. See: node addons/atelier/scripts/test-world.mjs status`)
      break
    }
    await sleep(1000)
  }
  say("\nStop it with: node addons/atelier/scripts/test-world.mjs stop")
}

function status() {
  const found = containers()
  const dir = found.find(box => box.workingDir)?.workingDir ?? root
  const { state, pid } = launcher(dir)
  const host = pid ? readJson(files(dir).host) : undefined
  const game = found.find(box => box.service === "game")
  const running = Boolean(pid && host && game?.state === "running")
  if (running) say(`The test world is running, from ${dir}.`)
  else if (pid) say(`The test world is starting, from ${dir} (its launcher is process ${pid}; its log says how far it is).`)
  else if (found.some(box => box.state === "running")) say("The test world is not running, but its game server is still up. Clear it with: node addons/atelier/scripts/test-world.mjs stop")
  else say("The test world is not running.")
  if (running) {
    printWorld(dir, host)
    const report = lastBotReport(tail(files(dir).log))
    say(`  Bots:        ${state.bots} asked${report ? `; last report: ${report}` : ""}`)
    say(`  Started:     ${state.started}`)
    if (state.owner) say(`  Mode:        owner mode, the owner's clean code at ${state.owner.head}`)
  } else if (pid) say(`  Log:         ${files(dir).log}`)
  for (const box of found) say(`  Container:   ${box.name}, ${box.status}`)
  process.exitCode = running ? 0 : 3
}

// compare: false when owner mode's failed start compares the host's world itself (owner-world.mjs endFailedStart).
export async function stop({ compare = true } = {}) {
  const found = containers()
  const places = [root, ...found.map(box => box.workingDir).filter(Boolean)]
  const dirs = places.filter((dir, index) => places.findIndex(other => samePath(other, dir)) === index)
  const owners = []
  for (const dir of dirs) {
    const { state, pid } = launcher(dir)
    if (!state) continue
    if (pid) {
      say(`Ending the test world's launcher (process ${pid}), its bridge and its bots.`)
      await endTree(pid)
    } else if (state.pid && alive(state.pid)) {
      say(`Process ${state.pid} is no longer the test world's launcher; leaving it alone.`)
    }
    if (readJson(files(dir).host)?.pid === state.pid) rmSync(files(dir).host, { force: true })
    rmSync(files(dir).state, { force: true })
    if (state.owner) owners.push({ dir, owner: state.owner })
  }
  // Owner mode's containers go down with its own Compose files (owner-world.mjs), from the owner's checkout.
  const ownerWorld = owners.length ? await import("./owner-world.mjs") : undefined
  for (const { dir, owner } of owners) ownerWorld?.ownerStop(dir, owner)
  if (containers().length) {
    say(`Taking down the ${project} game server and database containers (the database volume stays).`)
    const result = compose(["down", "--remove-orphans"], { stdio: ["ignore", "inherit", "inherit"] })
    if (result.status !== 0) refuse(`docker compose --project-name ${project} down failed (status ${result.status}).`)
  }
  const left = containers()
  if (left.length) refuse(`Still there: ${left.map(box => box.name).join(", ")}.`)
  say("The test world is stopped.")
  const changed = compare ? owners.flatMap(({ owner }) => ownerWorld?.compareHostWorld(owner) ?? []) : []
  if (changed.length) refuse("Owner mode is stopped, and the host's world is not as it was before it started; what changed is listed above.")
}

// scripts/account.mjs against the test world's database.
async function account(args) {
  const [name] = args
  if (!name || name.startsWith("--")) refuse("Give the account's name: account <name> [--admin | --player]")
  // While owner mode runs, the account goes into the owner's database, made by his own scripts/account.mjs.
  const dir = containers().find(box => box.workingDir)?.workingDir
  const state = dir ? readJson(files(dir).state) : undefined
  if (state?.owner) return (await import("./owner-world.mjs")).ownerAccount(dir, state.owner, args)
  Object.assign(process.env, worldEnv())
  const { provisionAccount, setAccountGroup } = await import("../../../scripts/account.mjs")
  if (args.includes("--admin") || args.includes("--player")) {
    setAccountGroup(name, args.includes("--admin") ? 99 : 0)
    say(args.includes("--admin")
      ? `In the test world, ${name} is now an administrator (group 99). Set it back with --player when done.`
      : `In the test world, ${name} is now a player (group 0).`)
    return
  }
  const { username, password } = provisionAccount(name)
  say(`A test world account:\n  Username: ${username}\n  Password: ${password}`)
}

const usage = `Usage: node addons/atelier/scripts/test-world.mjs <command>

  start [--bots N] [--assets <folder>]   start the test world from this checkout (${defaultBots} bots unless told, 0 to ${maxBots}; ${maxBotsBesideHost} at most while the host's world is up)
  --slot 2                               with any command: the second test world slot (its own project and ports); a checkout keeps the slot it started in
  status                                 whether it runs, its invite link and its bots (exit status 0 running, 3 not)
  stop                                   stop it, wherever it was started from; its database volume stays
  account <name> [--admin | --player]    make a test world account, or change its group (in owner mode, in his database)

  start --owner <checkout> [--bots N] [--assets <folder>] [--dry-run]
                                         the owner's clean code, his own launcher, in the test world's slot (5 bots unless told);
                                         --dry-run prints its environment, override file and Docker commands, and starts nothing
  owner-checkout [--ref <ref>] [--place <folder>]
                                         make or refresh his clean checkout (origin/main unless told) outside the repository`

async function main(argv) {
  const [command, ...args] = argv
  if (command === "start") return start(args)
  if (command === "status") return status()
  if (command === "stop") return stop({ compare: true })
  if (command === "account") return account(args)
  if (command === "owner-checkout") return (await import("./owner-world.mjs")).ownerCheckout(args)
  say(usage)
  process.exitCode = command && !["help", "--help", "-h"].includes(command) ? 1 : 0
}

// owner-world.mjs imports this module back; should Node ever load it a second time under another spelling of its
// path, the commands still run once.
const ran = Symbol.for("bifrost.test-world.main")
if (path.resolve(process.argv[1] ?? "").toLowerCase() === import.meta.filename.toLowerCase() && !globalThis[ran]) {
  globalThis[ran] = true
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Refusal ? error.message : (error.stack ?? error.message))
    process.exitCode = 1
  })
}
