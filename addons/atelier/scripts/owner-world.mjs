// @ts-check
// The test world's owner mode, its commands (addons/atelier/scripts/test-world.mjs start --owner, owner-checkout, and account
// while owner mode runs): the owner's clean code, his own launcher unchanged, in the test world's slot. The plain
// parts it uses are in owner-mode.mjs, the guard in his processes is owner-guard.mjs, and the stand-in for his
// bridge is owner-bridge.mjs.
//
// Every Docker command owner mode runs itself names --project-name bifrost-test, except `docker compose config`,
// which runs as his own calls will (named by the environment only) to prove what they act on, and only reads. The
// host's world is recorded before a start and compared after it is ready and after a stop, by reads alone
// (docker ps, docker image inspect, docker volume ls and inspect).
import { spawn, spawnSync } from "node:child_process"
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  bridgeContainer, checkoutProblems, composeFileValue, envFileText, goVersionOf, hostWorldChanges, hostWorldReads, inside,
  ownerConfigProblems, ownerDefaultBots, ownerEnv, ownerFiles, ownerImages, ownerPorts, ownerProject, ownerVolume, overrideText,
  readHostWorld, refreshRefusal, rosterNotReady, samePath, servingProblems,
} from "./owner-mode.mjs"
import {
  alive, borrowBridge, botCount, checkoutOf, commandLine, containers, crowdRefusal, files, flag, follow, gameFolder, hostWebPort, launcher, maxBots, maxBotsBesideHost, portAnswers,
  portTaken, ports, printWorld, readJson, refuse, say, stop, takeStartLock,
} from "./test-world.mjs"

const forkRoot = path.resolve(import.meta.dirname, "..", "..", "..")
const guardUrl = pathToFileURL(path.join(import.meta.dirname, "owner-guard.mjs")).href
const docker = (/** @type {string[]} */ args, options = {}) => spawnSync("docker", args, { encoding: "utf8", windowsHide: true, ...options })
const dockerRead = (/** @type {string[]} */ args) => docker(args)
// Reads only; GIT_OPTIONAL_LOCKS=0 keeps git status from refreshing the index of a checkout it only looks at.
const git = (/** @type {string} */ dir, /** @type {string[]} */ ...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } })
// The git commands owner-checkout changes things with; the tests pass their own, which runs nothing.
const runGit = (/** @type {string[]} */ args, /** @type {string} */ cwd) => spawnSync("git", args, { cwd, stdio: ["ignore", "inherit", "inherit"], windowsHide: true }).status

/** Where owner-checkout keeps his clean checkout: outside the repository and outside .claude\worktrees. */
export function defaultOwnerPlace() {
  const base = process.platform === "win32"
    ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    : process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share")
  return path.join(base, "bifrost-test-world", "owner")
}

// His release has no addons/ folder at all, so any is Atelier's: one add-on is enough to make a checkout not his.
const atelierFolders = ["addons"]
const foldersBeforeTheMove = ["server/fork", "scripts/fork", "server/patch", "client/fork"]

/** What git and the file system say about a folder, for owner-mode.mjs checkoutProblems. */
function checkoutFacts(/** @type {string} */ dir) {
  const { main, refusal } = checkoutOf(dir)
  const facts = { isMain: Boolean(main && refusal), gitRefusal: main ? undefined : refusal, forkFolders: /** @type {string[]} */ ([]), markedFiles: /** @type {string[]} */ ([]), forkCommits: /** @type {number | undefined} */ (undefined), changed: /** @type {string[]} */ ([]) }
  if (!main) return facts
  // Atelier's folders as they are now, and as they were before the folder move (server/fork and the rest): a
  // checkout of an older mine is not his clean code either, so both are looked for, for good.
  facts.forkFolders = [...atelierFolders, ...foldersBeforeTheMove].filter(folder => existsSync(path.join(dir, folder)))
  // Atelier marks every line it adds to his files "Atelier:", and before the move "Bifrost fork:"; his own prose
  // may say "Bifrost fork" otherwise.
  const marked = git(dir, "grep", "-I", "-l", "-e", "Atelier:", "-e", "Bifrost fork:")
  if (marked.status === 0) facts.markedFiles = marked.stdout.split(/\r?\n/).filter(Boolean)
  else if (marked.status !== 1) facts.gitRefusal = `git grep failed in ${dir}: ${marked.stderr.trim()}`
  const count = (/** @type {string[]} */ ...refs) => {
    const result = git(dir, "rev-list", "--count", "HEAD", ...refs.map(ref => `^${ref}`))
    return result.status === 0 ? Number(result.stdout.trim()) : undefined
  }
  const beyondMain = count("refs/remotes/origin/main")
  const beyondBoth = count("refs/remotes/origin/main", "refs/heads/mine")
  facts.forkCommits = beyondMain === undefined || beyondBoth === undefined ? undefined : beyondMain - beyondBoth
  const status = git(dir, "status", "--porcelain")
  if (status.status === 0) facts.changed = status.stdout.split(/\r?\n/).filter(Boolean).map(line => line.slice(3))
  else facts.gitRefusal = `git status failed in ${dir}: ${status.stderr.trim()}`
  return facts
}

function checkClean(/** @type {string} */ checkout) {
  if (!existsSync(checkout)) refuse(`There is no checkout at ${checkout}. Make one with: node addons/atelier/scripts/test-world.mjs owner-checkout`)
  const problems = checkoutProblems(checkoutFacts(checkout))
  if (problems.length) refuse(`${checkout} is not a clean checkout of the owner's code: it ${problems.join("; it ")}. Nothing was started.`)
  return git(checkout, "log", "-1", "--format=%h %s (%cs)").stdout.trim()
}

// His checkout borrows the main checkout's node_modules when both ask for the same packages.
function borrowModules(/** @type {string} */ main, /** @type {string} */ checkout) {
  const here = path.join(checkout, "node_modules")
  if (existsSync(here)) return
  const wants = (/** @type {string} */ dir) => JSON.stringify(readJson(path.join(dir, "package.json"))?.dependencies ?? {})
  if (wants(main) !== wants(checkout)) refuse(`His package.json asks for other packages than the main checkout's. Run npm ci in ${checkout}, then start again.`)
  spawnSync(process.platform === "win32" ? "cmd.exe" : "ln", process.platform === "win32" ? ["/c", "mklink", "/J", here, path.join(main, "node_modules")] : ["-s", path.join(main, "node_modules"), here], { stdio: "ignore", windowsHide: true })
  if (!existsSync(here)) refuse(`Could not link ${here} to the main checkout's node_modules.`)
  say(`  Borrowed node_modules from ${main}.`)
}

function hostSummary(/** @type {ReturnType<typeof readHostWorld>} */ world) {
  const lines = Object.entries(world.containers).map(([name, value]) => `container ${name} ${value.split(" ")[1]} (${value.split(" ")[0].slice(0, 12)})`)
  for (const [name, id] of Object.entries(world.images)) lines.push(`image ${name} ${id === "absent" ? "absent" : id.slice(0, 19)}`)
  for (const [name, created] of Object.entries(world.volumes)) lines.push(`volume ${name} (created ${created})`)
  return lines.map(line => `    ${line}`).join("\n")
}

// Proves what his launcher's docker compose calls, which name no project, will act on.
function proveOwner(/** @type {string} */ checkout, /** @type {Record<string, string | undefined>} */ env) {
  const result = docker(["compose", "--profile", "owner", "config", "--format", "json"], { cwd: checkout, env })
  if (result.status !== 0) refuse(`docker compose config failed: ${result.stderr.trim()}`)
  return ownerConfigProblems(JSON.parse(result.stdout), checkout)
}

/** Every Docker command a start runs, its own and his through the guard, for the dry run. */
async function plannedCommands(/** @type {string} */ checkout) {
  const { sourceFingerprint, registry } = await import("../../../server/images.mjs")
  const source = await sourceFingerprint(path.join(checkout, "rathena"))
  const project = `--project-name ${ownerProject}`
  const reads = [
    `docker ${hostWorldReads.containers.join(" ")}`,
    ...["bifrost-game", "bifrost-db", "bifrost-test-game", "bifrost-test-db"].map(name => `docker ${hostWorldReads.image(name).join(" ")}`),
    `docker ${hostWorldReads.volumes.join(" ")}`, "docker volume inspect --format {{.CreatedAt}} <each bifrost_ volume>",
  ]
  return [
    "Owner mode itself, before his launcher:",
    `docker ps --all --filter label=com.docker.compose.project=${ownerProject} (the test world's status)`,
    ...reads.map(line => `${line}   (recording the host's world)`),
    "docker compose --profile owner config --format json   (environment only, from his checkout: the proof)",
    `docker compose ${project} --profile owner build bridge   (his bridge, from his host/ source)`,
    `His launcher, through the guard (project and files from the environment; bifrost-game/db renamed):`,
    ...["db", "game"].map(service => `docker image inspect --format {{ index .Config.Labels "io.bifrost.source" }} ${ownerImages[/** @type {"db" | "game"} */ (service)]}`),
    ...["db", "game"].map(service => `docker pull --quiet ${registry}/bifrost-${service}:${source}`),
    ...["db", "game"].map(service => `docker tag ${registry}/bifrost-${service}:${source} ${ownerImages[/** @type {"db" | "game"} */ (service)]}`),
    "  or, when no prebuilt image exists: docker compose build",
    "docker compose up -d --wait --wait-timeout 180",
    "docker compose ps -a -q game; docker inspect --format … <id>; docker cp <id>:/rathena/… <his .bifrost>   (his rAthena data, for his text tables)",
    "docker compose exec -T -e MYSQL_PWD=ragnarok db mariadb …   (his admin page, world service, player preferences and bots)",
    "docker compose exec -T game sh -c …   (his admin page's settings, his bots' limit check)",
    "The bridge stand-in, through the guard:",
    `docker rm -f ${bridgeContainer}`,
    `docker compose ${project} run --rm -T --no-deps --name ${bridgeContainer} -e OWNER_WEB_PORT=<his web port> bridge -listen 0.0.0.0:${ownerPorts.bridge} -token <his token> -max-sessions <his limit> -web-upstream 127.0.0.1:<his web port>`,
    `every 3 seconds: docker compose ${project} ps -q game; docker inspect --format {{.State.StartedAt}} <id>`,
    "At stop:",
    `docker compose ${project} down --remove-orphans   (with the owner environment, from his checkout; the volume ${ownerVolume} stays)`,
    ...reads.map(line => `${line}   (comparing the host's world)`),
  ]
}

const envNames = ["COMPOSE_PROJECT_NAME", "COMPOSE_FILE", "COMPOSE_PATH_SEPARATOR", "BIFROST_OWNER_CHECKOUT", "NODE_OPTIONS"]

/** start --owner <checkout> [--bots N] [--assets <folder>] [--dry-run] */
export async function ownerStart(/** @type {string[]} */ args) {
  const given = flag(args, "--owner")
  if (!given || given.startsWith("--")) refuse("Give the owner's clean checkout: start --owner <folder>. Make one with: node addons/atelier/scripts/test-world.mjs owner-checkout")
  const checkout = path.resolve(given)
  const dryRun = args.includes("--dry-run")
  const bots = args.includes("--bots") ? botCount(args) : ownerDefaultBots
  if (bots === undefined) return refuse(`--bots takes a number of bot players from 0 to ${maxBots}.`)
  const crowd = crowdRefusal(bots, bots > maxBotsBesideHost && (await portAnswers(hostWebPort)))
  if (crowd) refuse(crowd)
  const { main, refusal } = checkoutOf(forkRoot)
  if (refusal || !main) return refuse(refusal ?? "No main checkout.")
  const head = checkClean(checkout)
  const of = ownerFiles(checkout)
  const goVersion = goVersionOf(readFileSync(of.goMod, "utf8"))
  const folder = gameFolder(args, main)
  const hostArgs = [of.launcher, "--port", String(ownerPorts.web), "--admin-port", String(ownerPorts.admin), "--no-open", "--assets", folder]
  if (bots) hostArgs.push("--bots", String(bots))
  if (dryRun) return dryRunReport({ checkout, head, goVersion, bots, hostArgs })

  const release = takeStartLock()
  try {
    const found = containers()
    const elsewhere = found.find(box => box.state === "running" && box.workingDir && !samePath(box.workingDir, checkout))
    if (elsewhere) refuse(`A test world is already running, from ${elsewhere.workingDir}. There is one at a time: stop it first with node addons/atelier/scripts/test-world.mjs stop`)
    const running = launcher(checkout)
    if (running.pid) {
      say(`Owner mode is already running from ${checkout}, with ${running.state.bots} bots.`)
      return printWorld(checkout, readJson(files(checkout).host))
    }
    const host = readJson(files(checkout).host)
    if (host?.pid && alive(host.pid)) refuse(`A Bifrost host is already running from ${checkout} (process ${host.pid}). Stop it first.`)
    rmSync(files(checkout).host, { force: true })
    // His own game server, left up after his launcher ended, may still publish the bridge's port.
    const ownGameUp = found.some(box => box.state === "running")
    const wanted = [ports.web, ports.admin, ports.char, ports.map, ...(ownGameUp ? [] : [ports.login])]
    const taken = []
    for (const port of wanted) if (await portTaken(port)) taken.push(port)
    if (taken.length) refuse(`The test world's port(s) ${taken.join(", ")} are taken on 127.0.0.1. Free them, then start again.`)

    say(`Starting the test world in owner mode: his clean code at ${checkout}\n  ${head}\n  with ${bots} bots.`)
    const before = readHostWorld(dockerRead)
    say(`  Recorded the host's world:\n${hostSummary(before)}`)
    borrowModules(main, checkout)
    await borrowBridge(main, checkout)
    const env = ownerEnv(process.env, { checkout, guardUrl })
    const envFile = path.join(checkout, ".env")
    const envText = existsSync(envFile) ? readFileSync(envFile, "utf8") : ""
    const nextEnv = envFileText(envText, { COMPOSE_PROJECT_NAME: ownerProject, COMPOSE_FILE: composeFileValue(checkout), COMPOSE_PATH_SEPARATOR: path.delimiter })
    if (nextEnv !== envText) writeFileSync(envFile, nextEnv)
    mkdirSync(of.dir, { recursive: true })
    writeFileSync(of.override, overrideText({ goVersion }))
    rmSync(of.refusals, { force: true })
    rmSync(of.standIn, { force: true })
    const problems = proveOwner(checkout, env)
    if (problems.length) refuse(`Not starting, because ${problems.join("; ")}. Nothing was started.`)
    say(`  Checked: his docker compose calls act on the ${ownerProject} project, volume ${ownerVolume}, images bifrost-owner-*, and publish only 127.0.0.1:${ownerPorts.bridge}.`)
    say("  Building his bridge's container from his host/ source…")
    const built = docker(["compose", "--project-name", ownerProject, "--profile", "owner", "build", "bridge"], { cwd: checkout, env, stdio: ["ignore", "inherit", "inherit"] })
    if (built.status !== 0) refuse(`Building his bridge's container failed (status ${built.status}).`)
    for (const name of ["bots.json", "bg-bots.json"]) {
      const file = path.join(checkout, ".bifrost", name)
      if (!existsSync(file)) continue
      const text = rosterNotReady(readFileSync(file, "utf8"))
      if (text === undefined) refuse(`His ${file} is not a list of bots, so it cannot be set to sign in afresh.`)
      writeFileSync(file, text)
    }

    const { log, state } = files(checkout)
    mkdirSync(path.dirname(log), { recursive: true })
    const out = openSync(log, "w")
    const child = spawn(process.execPath, hostArgs, { cwd: checkout, env, detached: true, stdio: ["ignore", out, out], windowsHide: true })
    closeSync(out)
    /** @type {number | undefined} */
    let exited
    child.once("exit", code => (exited = code ?? 1))
    child.unref()
    const owner = { checkout, head, override: of.override, hostSnapshot: before }
    writeFileSync(state, `${JSON.stringify({ pid: child.pid, started: new Date().toISOString(), bots, ports, project: ownerProject, owner }, null, 2)}\n`)
    try {
      await follow({ dir: checkout, child, bots, exited: () => exited })
    } catch (error) {
      say(`\nOwner mode did not come up, so it is being stopped.${existsSync(of.refusals) ? `\nThe guard refused:\n${readFileSync(of.refusals, "utf8").trimEnd()}` : ""}`)
      await endFailedStart(before)
      throw error
    }
    const refused = existsSync(of.refusals) ? readFileSync(of.refusals, "utf8").trim() : ""
    const serving = servingProblems(servingFacts(checkout))
    const changes = hostWorldChanges(before, readHostWorld(dockerRead))
    if (refused || serving.length || changes.length) {
      if (refused) say(`\nThe guard refused:\n${refused}`)
      if (serving.length) say(`\nHis bridge in the container is not the one serving: ${serving.join("; ")}.`)
      if (changes.length) say(`\nThe host's world changed while owner mode started:\n${changes.map(line => `  ${line}`).join("\n")}`)
      await endFailedStart(before)
      refuse("Owner mode was stopped.")
    }
    say(`  Checked: his bridge serves from its container (${bridgeContainer} running, the stand-in alive, his invite at 127.0.0.1:${ownerPorts.web}).`)
    say("  Checked: the host's world is as it was before the start.")
  } finally {
    release()
  }
}

async function dryRunReport(/** @type {{ checkout: string, head: string, goVersion: string, bots: number, hostArgs: string[] }} */ { checkout, head, goVersion, bots, hostArgs }) {
  say("Owner mode, dry run: nothing is started, and nothing is written in his checkout.")
  say(`\nHis checkout: ${checkout}\n  ${head}\n  Clean: none of Atelier's folders, no "Atelier:" or "Bifrost fork:" marker, no commit of mine, no changes of its own.`)
  const found = containers()
  const runningFrom = found.find(box => box.state === "running")?.workingDir
  say(runningFrom ? `\nThe test world is running, from ${runningFrom}: a start would be refused.` : "\nThe test world is not running.")
  const taken = []
  for (const port of Object.values(ports)) if (await portTaken(port)) taken.push(port)
  say(taken.length ? `Taken now: port(s) ${taken.join(", ")}.` : `Its ports are free: ${Object.values(ports).join(", ")}.`)
  say(`\nThe host's world now (recorded at a start, compared after it is ready and after a stop):\n${hostSummary(readHostWorld(dockerRead))}`)

  const temp = mkdtempSync(path.join(os.tmpdir(), "bifrost-owner-dry-"))
  try {
    const override = path.join(temp, "compose.owner.yml")
    const text = overrideText({ goVersion })
    writeFileSync(override, text)
    const real = ownerEnv(process.env, { checkout, guardUrl })
    say("\nThe environment of his launcher and everything it starts (besides the shell's own):")
    for (const name of envNames) say(`  ${name}=${real[name]}`)
    say(`\nThe override file, written at a start to ${ownerFiles(checkout).override}:\n${text.trimEnd().split("\n").map(line => `  | ${line}`).join("\n")}`)
    const problems = proveOwner(checkout, ownerEnv(process.env, { checkout, override, guardUrl }))
    say(problems.length
      ? `\nThe proof (docker compose config, with a copy of the override in ${temp}) FAILS: ${problems.join("; ")}.`
      : `\nThe proof (docker compose config, with a copy of the override in ${temp}) passes: project ${ownerProject}, volume ${ownerVolume}, images bifrost-owner-*, only 127.0.0.1:${ownerPorts.bridge} published.`)
    say(`\nHis launcher would run as:\n  ${process.execPath} ${hostArgs.join(" ")}`)
    say("\nThe Docker commands a start runs:")
    for (const line of await plannedCommands(checkout)) say(line.endsWith(":") ? `  ${line}` : `    ${line}`)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  say("\nNothing was started.")
}

/**
 * stop's part for owner mode: his containers down with the owner environment and project, from his checkout.
 * @param {string} checkout
 * @param {any} owner the owner part of the test world's state
 * @param {{ run?: typeof docker, list?: () => { name: string }[] }} [io] Docker and the test project's containers, for tests
 */
export function ownerStop(checkout, owner, { run = docker, list = containers } = {}) {
  const env = ownerEnv(process.env, { checkout, override: owner.override, guardUrl })
  if (existsSync(owner.override) && list().length) {
    say(`Taking down owner mode's game server, database and bridge (the volume ${ownerVolume} stays).`)
    const result = run(["compose", "--project-name", ownerProject, "down", "--remove-orphans"], { cwd: checkout, env, stdio: ["ignore", "inherit", "inherit"] })
    if (result.status !== 0) refuse(`docker compose --project-name ${ownerProject} down failed (status ${result.status}).`)
  }
  if (list().some(box => box.name === bridgeContainer)) run(["rm", "-f", bridgeContainer])
}

/**
 * The host's world compared with the record owner mode's start made; prints what changed.
 * @param {any} owner
 * @param {{ read?: () => ReturnType<typeof readHostWorld>, tell?: (text: string) => void }} [io]
 */
export function compareHostWorld(owner, { read = () => readHostWorld(dockerRead), tell = say } = {}) {
  if (!owner?.hostSnapshot) return []
  const changes = hostWorldChanges(owner.hostSnapshot, read())
  tell(changes.length
    ? `\nThe host's world is NOT as it was before owner mode started:\n${changes.map(line => `  ${line}`).join("\n")}\n(A change the host made in its own world meanwhile, such as its admin page restarting its game server, shows here too.)`
    : "Checked: the host's world (its containers, its images bifrost-game and bifrost-db, the test world's images and the bifrost volumes) is as it was before owner mode started.")
  return changes
}

/**
 * A start that failed or was refused: owner mode is stopped, and the host's world is compared with the record made
 * before the start, whatever the stop did. follow() may already have removed the state that held the record, so it
 * comes from memory.
 * @param {ReturnType<typeof readHostWorld>} before
 * @param {{ stopWorld?: (options: { compare: boolean }) => Promise<unknown>, read?: () => ReturnType<typeof readHostWorld>, tell?: (text: string) => void }} [io]
 */
export async function endFailedStart(before, { stopWorld = stop, read = () => readHostWorld(dockerRead), tell = say } = {}) {
  let failure
  try {
    await stopWorld({ compare: false })
  } catch (error) {
    failure = error
  }
  let changes = /** @type {string[]} */ ([])
  try {
    changes = compareHostWorld({ hostSnapshot: before }, { read, tell })
  } catch (error) {
    tell(`\nThe host's world could not be read after the failed start, so there is no telling whether it changed: ${/** @type {Error} */ (error).message}`)
  }
  if (failure) throw failure
  return changes
}

/** What servingProblems needs to know, read from Docker, his host.json and the stand-in's state. */
function servingFacts(/** @type {string} */ checkout) {
  const pid = readJson(ownerFiles(checkout).standIn)?.pid
  const running = docker(["ps", "--filter", `name=^/${bridgeContainer}$`, "--filter", "status=running", "--format", "{{.Names}}"]).stdout.trim()
  return {
    containerRunning: running === bridgeContainer,
    hostUrl: readJson(files(checkout).host)?.url,
    standIn: { pid, alive: Boolean(pid && alive(pid)), isStandIn: Boolean(pid && /owner-bridge\.mjs/i.test(commandLine(pid))) },
  }
}

/** account <name> while owner mode runs: his own scripts/account.mjs, against his database, under the guard. */
export async function ownerAccount(/** @type {string} */ checkout, /** @type {any} */ owner, /** @type {string[]} */ args) {
  const [name] = args
  Object.assign(process.env, ownerEnv(process.env, { checkout, override: owner.override, guardUrl }))
  await import("./owner-guard.mjs")
  const { provisionAccount, setAccountGroup } = await import(pathToFileURL(path.join(checkout, "scripts", "account.mjs")).href)
  if (args.includes("--admin") || args.includes("--player")) {
    setAccountGroup(name, args.includes("--admin") ? 99 : 0)
    say(args.includes("--admin")
      ? `In owner mode's world, ${name} is now an administrator (group 99). Set it back with --player when done.`
      : `In owner mode's world, ${name} is now a player (group 0).`)
    return
  }
  const { username, password } = provisionAccount(name)
  say(`An account in owner mode's world (his database):\n  Username: ${username}\n  Password: ${password}`)
}

/**
 * Why owner-checkout may not move an existing folder to his code, asked before any git command changes anything.
 * The cheap questions come first, so the main checkout and a fork worktree are refused from what HEAD says alone.
 */
export function placeRefusal(/** @type {string} */ place, /** @type {string} */ main) {
  if (samePath(place, main)) return refreshRefusal({ isMain: true, isWorktreeOfThisRepo: true, onBranch: undefined, problems: [] })
  const common = git(place, "rev-parse", "--path-format=absolute", "--git-common-dir")
  const branch = git(place, "symbolic-ref", "-q", "--short", "HEAD")
  const facts = {
    isMain: false,
    isWorktreeOfThisRepo: common.status === 0 && samePath(common.stdout.trim(), path.join(main, ".git")),
    onBranch: branch.status === 0 ? branch.stdout.trim() : undefined,
    problems: /** @type {string[]} */ ([]),
  }
  return refreshRefusal(facts) ?? refreshRefusal({ ...facts, problems: checkoutProblems(checkoutFacts(place)) })
}

/**
 * owner-checkout [--ref <ref>] [--place <folder>]: makes or refreshes his clean checkout, a worktree of this repo.
 * @param {string[]} args
 * @param {{ run?: (args: string[], cwd: string) => number | null }} [io] the git commands that change things, for tests
 */
export async function ownerCheckout(args, { run = runGit } = {}) {
  const { main, refusal } = checkoutOf(forkRoot)
  if (refusal || !main) return refuse(refusal ?? "No main checkout.")
  const ref = flag(args, "--ref") ?? "origin/main"
  const place = path.resolve(flag(args, "--place") ?? defaultOwnerPlace())
  // Every refusal comes before the first git command that changes anything (the fetch included).
  if (existsSync(place)) {
    const why = placeRefusal(place, main)
    if (why) refuse(`Not touching ${place}: ${why}. Nothing was changed.`)
    if (launcher(place).pid) refuse(`Owner mode is running from ${place}. Stop it first: node addons/atelier/scripts/test-world.mjs stop`)
  } else if (inside(place, main)) refuse(`${place} is inside the main checkout, where the host's own world runs. Nothing was changed.`)
  say(`Fetching origin (the owner's repository)…`)
  if (run(["fetch", "origin"], main) !== 0) refuse("git fetch origin failed.")
  if (!existsSync(place)) {
    mkdirSync(path.dirname(place), { recursive: true })
    if (run(["worktree", "add", "--detach", place, ref], main) !== 0) refuse(`git worktree add ${place} ${ref} failed.`)
  } else if (run(["checkout", "--detach", ref], place) !== 0) refuse(`git checkout --detach ${ref} failed in ${place}.`)
  borrowModules(main, place)
  const head = checkClean(place)
  say(`\nHis clean checkout: ${place}\n  ${head}\nStart it with: node addons/atelier/scripts/test-world.mjs start --owner "${place}"`)
}

