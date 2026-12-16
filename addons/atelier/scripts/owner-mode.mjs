// @ts-check
// The test world's owner mode (addons/atelier/scripts/test-world.mjs start --owner): the owner's clean code, his own launcher
// unchanged, in the test world's slot. This module holds its plain parts, tested without Docker: what the guard
// (owner-guard.mjs) lets through or refuses, the bridge stand-in's arguments (owner-bridge.mjs), the Compose override,
// the check of `docker compose config`, the clean-checkout check and the record of the host's world. It runs nothing.
//
// Why owner mode is built this way (the design note of 2026-12-12, approved by the lead): his client always dials
// 127.0.0.1:6900 and his bridge dials what it is asked, so on this PC his players and bots would reach the host's own
// login server. His bridge therefore runs in a container that shares the test game server's network, where
// 127.0.0.1:6900 is his own rAthena; his rAthena publishes nothing to the PC. His images are renamed so the host's
// bifrost-game and bifrost-db are never retagged, and every Docker call of his is held to the bifrost-test project.
import { realpathSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const ownerProject = "bifrost-test"
export const ownerImages = Object.freeze({ db: "bifrost-owner-db", game: "bifrost-owner-game", bridge: "bifrost-owner-bridge" })
// Its own database, apart from the fork test world's bifrost-test_database: his rAthena's schema can differ from the
// fork's, and his roster's names would meet the fork test world's accounts with other passwords.
export const ownerVolume = `${ownerProject}_owner-database`
export const bridgeContainer = `${ownerProject}-owner-bridge`
// 16900 is his bridge inside the game server's network, published on the PC; the stand-in passes 18099 through to
// it. 18100 is his admin page, his own Node process on the PC. 16121 and 15121 stay reserved for the slot.
export const ownerPorts = Object.freeze({ bridge: 16900, web: 18099, admin: 18100 })
export const ownerDefaultBots = 5
// The exit status of a process the guard stopped.
export const refusalStatus = 70

/** @typedef {Record<string, string | undefined>} Env An environment, as process.env holds it. */

export class OwnerRefusal extends Error {}
/** @param {string} reason @returns {never} */
const refuse = reason => {
  throw new OwnerRefusal(reason)
}

const canonical = (/** @type {string} */ place) => {
  let resolved = path.resolve(place)
  try {
    resolved = realpathSync.native(resolved)
  } catch {}
  resolved = resolved.replace(/[\\/]+$/, "")
  return process.platform === "win32" ? resolved.replaceAll("/", "\\").toLowerCase() : resolved
}
export const samePath = (/** @type {string} */ a, /** @type {string} */ b) => canonical(a) === canonical(b)

/** The files owner mode keeps in his checkout's .bifrost, which his .gitignore ignores, and the ones of his it names. */
export const ownerFiles = (/** @type {string} */ checkout) => ({
  dir: path.join(checkout, ".bifrost", "test-world"),
  override: path.join(checkout, ".bifrost", "test-world", "compose.owner.yml"),
  refusals: path.join(checkout, ".bifrost", "test-world", "refusals.log"),
  // The bridge stand-in's process id, written once it listens, so a start can check it is the one serving.
  standIn: path.join(checkout, ".bifrost", "test-world", "bridge.json"),
  compose: path.join(checkout, "compose.yml"),
  launcher: path.join(checkout, "scripts", "host.mjs"),
  bridge: path.join(checkout, "host", "bin", process.platform === "win32" ? "bifrost-host.exe" : "bifrost-host"),
  goMod: path.join(checkout, "host", "go.mod"),
})

/** COMPOSE_FILE for owner mode: his compose.yml, then the override. */
export const composeFileValue = (/** @type {string} */ checkout, override = ownerFiles(checkout).override) => [ownerFiles(checkout).compose, override].join(path.delimiter)

/**
 * The environment of owner mode's whole process tree: his launcher, his bots, his admin page's Docker calls.
 * @param {Env} base
 * @param {{ checkout: string, override?: string, guardUrl: string }} options
 */
export function ownerEnv(base, { checkout, override, guardUrl }) {
  const env = { ...base }
  // Settings meant for another world, or for Compose files other than these, are dropped.
  for (const name of ["BIFROST_URL", "BIFROST_TOKEN", "BIFROST_LOGIN_PORT", "BIFROST_CHAR_PORT", "BIFROST_MAP_PORT", "COMPOSE_PROFILES", "COMPOSE_PROJECT_DIRECTORY", "COMPOSE_ENV_FILES"]) delete env[name]
  env.COMPOSE_PROJECT_NAME = ownerProject
  env.COMPOSE_FILE = composeFileValue(checkout, override)
  env.COMPOSE_PATH_SEPARATOR = path.delimiter
  env.BIFROST_OWNER_CHECKOUT = checkout
  env.NODE_OPTIONS = [base.NODE_OPTIONS, `--import=${guardUrl}`].filter(Boolean).join(" ")
  return env
}

/** The environment a Docker call of his gets: the owner project and files, whatever he passed. */
export function forceComposeEnv(/** @type {Env} */ env, /** @type {string} */ composeFile) {
  return { ...env, COMPOSE_PROJECT_NAME: ownerProject, COMPOSE_FILE: composeFile, COMPOSE_PATH_SEPARATOR: path.delimiter }
}

// His launcher's own image names (server/images.mjs localImages), renamed so the host's are never inspected for
// his source, pulled over or retagged.
const renames = new Map([
  ["bifrost-db", ownerImages.db], ["bifrost-db:latest", `${ownerImages.db}:latest`],
  ["bifrost-game", ownerImages.game], ["bifrost-game:latest", `${ownerImages.game}:latest`],
])
// Names owner mode's own Docker objects carry. Any other bifrost name (the host's images bifrost-game and bifrost-db,
// its containers bifrost-game-1 and bifrost-db-1, its volume bifrost_database, the fork test world's images
// bifrost-test-game and bifrost-test-db and its volume bifrost-test_database) is refused.
const ownNames = [
  /^bifrost-owner-(db|game|bridge)(:[\w.-]+)?$/, new RegExp(`^${bridgeContainer}$`), /^bifrost-test-(db|game)-\d+$/,
  new RegExp(`^${ownerVolume}$`), /^bifrost-test_default$/, new RegExp(`^${ownerProject}$`),
]
/** Whether a Docker argument names a Docker object that is not owner mode's own (name:path and name:tag by the name). */
export const foreignName = (/** @type {string} */ arg) => {
  const name = arg.toLowerCase().split(":")[0]
  return (name === "bifrost" || /^bifrost[-_]/.test(name)) && !ownNames.some(own => own.test(name))
}

const hexId = /^[0-9a-f]{12,64}$/
const registryRef = (/** @type {string} */ arg) => arg.includes("/") && !arg.startsWith("-") && !/[\s{}]/.test(arg)
/** The operands of a Docker command, without its flags and the values of `valued` flags. */
function operands(/** @type {string[]} */ args, /** @type {string[]} */ valued) {
  const found = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (!arg.startsWith("-")) found.push(arg)
    else if (valued.includes(arg)) index++
  }
  return found
}

/**
 * What the guard does with a Docker call of his: the arguments to run (his image names renamed), or an
 * OwnerRefusal. Fail closed: a command it does not know, a Compose flag that could name other files or another
 * project, a project other than bifrost-test or a name not owner mode's is refused.
 * @param {readonly unknown[]} args
 * @param {Env} env the environment the call runs with, after forceComposeEnv
 * @param {{ composeFile: string, checkout: string }} expected
 * @returns {string[]}
 */
export function dockerDecision(args, env, { composeFile, checkout }) {
  const given = args.map(String)
  const no = (/** @type {string} */ why) => refuse(`docker ${given.join(" ")}: ${why}`)
  if (!given.length) no("no command, so there is no telling what it does")
  const list = given.map(arg => renames.get(arg.toLowerCase()) ?? arg)
  const foreign = list.find(foreignName)
  if (foreign) no(`it names ${foreign}, which is not one of owner mode's own Docker objects`)
  const [command, ...rest] = list
  if (command === "--version" || command === "version" || command === "info") return list
  if (command === "compose") {
    let project
    let index = 0
    for (; index < rest.length && rest[index].startsWith("-"); index++) {
      const [flag, inline] = rest[index].includes("=") ? [rest[index].slice(0, rest[index].indexOf("=")), rest[index].slice(rest[index].indexOf("=") + 1)] : [rest[index], undefined]
      const value = () => inline ?? rest[++index]
      if (flag === "-p" || flag === "--project-name") project = value()
      else if (["--profile", "--progress", "--ansi", "--parallel"].includes(flag)) value()
      else if (!["--dry-run", "--compatibility", "--all-resources"].includes(flag)) no(`Compose's ${flag} is not allowed: the project and its files come from owner mode's environment`)
    }
    const sub = rest[index]
    if (!sub) no("no Compose command, so there is no telling what it does")
    if (sub === "version") return list
    for (const name of ["COMPOSE_PROJECT_DIRECTORY", "COMPOSE_ENV_FILES"]) if (env[name]) no(`${name} is set, so Compose could read other files`)
    const effective = project ?? env.COMPOSE_PROJECT_NAME
    if (effective !== ownerProject) no(`its Compose project would be ${effective ? `"${effective}"` : "unnamed (compose.yml's bifrost)"}, not ${ownerProject}`)
    if (env.COMPOSE_FILE !== composeFile) no("its Compose files would not be his compose.yml and owner mode's override")
    if (!composeCommands.includes(sub)) no(`Compose's ${sub} is not one the owner's code or owner mode is known to run`)
    if (sub === "run") runFlagProblem(rest.slice(index + 1), checkout, no)
    return list
  }
  const valued = ["-f", "--format", "--type"]
  const named = operands(rest, valued)
  const own = (/** @type {string} */ arg) => ownNames.some(pattern => pattern.test(arg.toLowerCase()))
  if (command === "image" && rest[0] === "inspect") {
    const images = operands(rest.slice(1), valued)
    if (images.length && images.every(image => own(image) || registryRef(image))) return list
    no("it inspects an image that is not owner mode's")
  }
  if (command === "pull") {
    if (named.length === 1 && registryRef(named[0])) return list
    no("only an image from a registry may be pulled")
  }
  if (command === "tag") {
    if (named.length === 2 && registryRef(named[0]) && /^bifrost-owner-(db|game)(:latest)?$/.test(named[1])) return list
    no("only a registry image tagged as bifrost-owner-db or bifrost-owner-game may be tagged")
  }
  if (command === "inspect") {
    if (named.length && named.every(name => hexId.test(name) || own(name))) return list
    no("only a container by its id, or one of owner mode's own, may be inspected")
  }
  if (command === "cp") {
    // The target is a folder on the PC (C:\… keeps its drive letter); a second container would be name:path.
    if (named.length === 2 && /^[0-9a-f]{12,64}:/.test(named[0]) && !/^[^\\/:]{2,}:/.test(named[1])) return list
    no("only a copy out of a container, named by its id, is allowed")
  }
  if (command === "rm" && rest.length === 2 && ["-f", "--force"].includes(rest[0]) && rest[1] === bridgeContainer) return list
  return no("this is not a Docker command the owner's code is known to run")
}

// The Compose commands his launcher, admin page, bots and text build run, and owner mode's own (run for the bridge,
// down at stop). Anything else is refused, since there is no telling what it does to the host's machine.
const composeCommands = ["build", "up", "ps", "exec", "restart", "logs", "run", "down", "config", "stop", "start"]

/**
 * The flags of `docker compose run` that reach beyond the project: published ports, mounts of the host's
 * volumes or folders outside his checkout, and other networks.
 * @param {string[]} args the arguments after "run"
 * @param {string} checkout
 * @param {(why: string) => never} no
 */
function runFlagProblem(args, checkout, no) {
  for (let index = 0; index < args.length; index++) {
    const [flag, inline] = args[index].includes("=") && args[index].startsWith("--") ? [args[index].slice(0, args[index].indexOf("=")), args[index].slice(args[index].indexOf("=") + 1)] : [args[index], undefined]
    if (!flag.startsWith("-")) break
    if (["-p", "--publish", "--service-ports", "--network", "--net", "--mount", "--privileged", "--cap-add"].includes(flag)) no(`compose run's ${flag} reaches beyond the test world's own containers`)
    if (flag === "-v" || flag === "--volume") {
      const value = inline ?? args[++index] ?? ""
      const source = /^([A-Za-z]:[\\/][^:]*|[^:]*):/.exec(value)?.[1] ?? value
      const hostPath = /[\\/]/.test(source) || /^[A-Za-z]:/.test(source) || source.startsWith(".")
      if (hostPath ? !inside(source, checkout) : source !== ownerVolume) no(`compose run's ${flag} ${value} mounts what is not owner mode's (only his checkout's folders and ${ownerVolume})`)
    } else if (["-e", "--env", "--name", "-u", "--user", "-w", "--workdir", "--entrypoint", "-l", "--label"].includes(flag) && inline === undefined) index++
  }
}

// A Windows path (C:\… or \\server\share) is read by Windows' rules on every platform: on Linux, where the fork's CI
// runs, the platform's own rules would take C:\… for a relative name and put it inside any folder.
const windowsPath = (/** @type {string} */ place) => /^[A-Za-z]:/.test(place) || /^\\\\/.test(place)
const rulesFor = (/** @type {string[]} */ places, /** @type {typeof path} */ platformPath) => (places.some(windowsPath) ? path.win32 : platformPath)

/**
 * Whether a path is inside a folder (a relative one counts from the folder). Windows paths compare by Windows'
 * rules, case folded, on every platform, and never count as inside a folder that is not one. `platformPath` is the
 * platform's own rules, for the rest; the tests pass the other platform's.
 * @param {string} place
 * @param {string} folder
 * @param {typeof path} [platformPath]
 */
export function inside(place, folder, platformPath = path) {
  if (windowsPath(place) && !windowsPath(folder)) return false
  const rules = rulesFor([place, folder], platformPath)
  const fold = (/** @type {string} */ text) => (rules === path.win32 ? text.toLowerCase() : text)
  const relative = rules.relative(fold(rules.resolve(folder)), fold(rules.resolve(folder, place)))
  return relative !== "" && !relative.startsWith("..") && !rules.isAbsolute(relative)
}

/** Where a command names a file, from the folder it runs in, by the rules inside() uses. */
export function resolveIn(/** @type {string} */ folder, /** @type {string} */ place, platformPath = path) {
  return rulesFor([folder, place], platformPath).resolve(folder, place)
}

/** A command's file name, whichever separator its path uses (path.basename on Linux keeps C:\…\name whole). */
export const fileName = (/** @type {string} */ file) => file.split(/[\\/]/).pop() ?? file

/** A command line run through a shell: refused when it could run Docker or a bridge, since its words can't be checked. */
export function shellDecision(/** @type {string} */ commandLine) {
  if (/docker|compose|bifrost-host/i.test(commandLine)) refuse(`A shell command that runs Docker or a bridge cannot be checked: ${commandLine}`)
}

/**
 * Whether a run is his bridge: undefined when not, true when it is the one spawn the stand-in replaces. Anything
 * else that would run a bridge binary on this PC is refused, since a bridge here reaches the host's world.
 * @param {"spawn" | "spawnSync" | "execFile" | "execFileSync"} kind
 * @param {unknown} command
 * @param {readonly unknown[]} args
 * @param {{ checkout: string }} options
 */
export function bridgeDecision(kind, command, args, { checkout }) {
  const file = String(command)
  if (!/^bifrost-host(\.exe)?$/i.test(fileName(file))) return undefined
  if (kind !== "spawn") refuse(`${kind} of a bridge binary (${file}): on this PC a bridge reaches the host's world`)
  if (!samePath(file, ownerFiles(checkout).bridge)) refuse(`A bridge binary other than his launcher's own (${file})`)
  standInArgs(args.map(String))
  return true
}

// Shells whose words could run Docker, Compose or a bridge out of the guard's sight.
const shells = ["cmd", "powershell", "pwsh", "wsl", "bash", "sh"]

/**
 * What the guard runs in place of a call of his (owner-guard.mjs): Docker with owner mode's environment and renamed
 * images, the stand-in for his bridge, a Node process that loads the guard too, or the call as it came. Anything
 * refused throws an OwnerRefusal, and the guard stops the process.
 * @param {"spawn" | "spawnSync" | "execFile" | "execFileSync" | "fork"} kind
 * @param {unknown} command
 * @param {readonly unknown[]} args
 * @param {any} options
 * @param {{ checkout: string, composeFile: string, standIn: string, guardUrl: string, execPath: string, env: Env }} context
 * @returns {{ command: string, args: string[], options: any }}
 */
export function spawnPlan(kind, command, args, options, context) {
  const file = String(command)
  const list = args.map(String)
  const base = fileName(file).toLowerCase().replace(/\.(exe|cmd|bat|com)$/, "")
  if (options?.shell) shellDecision([file, ...list].join(" "))
  if (base === "docker-compose") refuse(`docker-compose (Compose v1) does not read owner mode's environment the same way: ${[file, ...list].join(" ")}`)
  if (base === "docker") {
    const env = forceComposeEnv(options?.env ?? context.env, context.composeFile)
    return { command: file, args: dockerDecision(list, env, context), options: { ...options, env } }
  }
  if (shells.includes(base) && /docker|compose|bifrost-host/i.test(list.join(" "))) refuse(`${base} running Docker, Compose or a bridge cannot be checked: ${list.join(" ")}`)
  if (kind !== "fork" && bridgeDecision(kind, file, list, context)) return { command: context.execPath, args: [context.standIn, ...list], options: nodeOptions(options, context) }
  if (/^(cloudflared|tailscale)$/.test(base)) refuse(`${base}: owner mode is local only, with no tunnel`)
  const node = kind === "fork" || samePath(file, context.execPath) || base === "node"
  if (node) return { command: file, args: list, options: nodeOptions(options, context) }
  // A bridge renamed or moved inside his checkout must not run here either: from his checkout only Node runs.
  const cwd = options?.cwd instanceof URL ? fileURLToPath(options.cwd) : String(options?.cwd ?? context.checkout)
  if (/[\\/]/.test(file) && inside(resolveIn(cwd, file), context.checkout)) refuse(`${resolveIn(cwd, file)} is an executable from his checkout, and only Node may run from there in owner mode`)
  return { command: file, args: list, options }
}

/** A Node process's options with the guard in its NODE_OPTIONS, whatever environment he passed it. */
function nodeOptions(/** @type {any} */ options, /** @type {{ checkout: string, guardUrl: string, env: Env }} */ context) {
  const env = { ...(options?.env ?? context.env) }
  const flag = `--import=${context.guardUrl}`
  if (!String(env.NODE_OPTIONS ?? "").split(/\s+/).includes(flag)) env.NODE_OPTIONS = [env.NODE_OPTIONS, flag].filter(Boolean).join(" ")
  env.BIFROST_OWNER_CHECKOUT = context.checkout
  return { ...options, env }
}

/**
 * Why the bridge serving owner mode is not the one in the container, after his launcher is ready: the bridge
 * container must be running, his host.json must name the stand-in's address, and the stand-in must be alive.
 * @param {{ containerRunning: boolean, hostUrl: string | undefined, standIn: { pid?: number, alive: boolean, isStandIn: boolean } }} facts
 */
export function servingProblems({ containerRunning, hostUrl, standIn }) {
  const problems = []
  if (!containerRunning) problems.push(`the bridge container ${bridgeContainer} is not running`)
  if (hostUrl !== `http://127.0.0.1:${ownerPorts.web}/`) problems.push(`his host.json names ${hostUrl ?? "no address"}, not the stand-in's http://127.0.0.1:${ownerPorts.web}/`)
  if (!standIn.pid || !standIn.alive || !standIn.isStandIn) problems.push(`the bridge stand-in (owner-bridge.mjs) is not running${standIn.pid ? ` as process ${standIn.pid}` : ""}`)
  return problems
}

/**
 * Why owner-checkout may not move an existing folder to his code, decided before any git command changes it.
 * @param {{ isMain: boolean, isWorktreeOfThisRepo: boolean, onBranch: string | undefined, problems: string[] }} facts
 */
export function refreshRefusal({ isMain, isWorktreeOfThisRepo, onBranch, problems }) {
  if (isMain) return "it is the repository's main checkout, where the host's own world runs"
  if (!isWorktreeOfThisRepo) return "it is not a worktree of this repository"
  if (onBranch) return `it is on the branch ${onBranch}, so it is a fork worktree; his clean checkout's HEAD is detached`
  if (problems.length) return `it ${problems.join("; it ")}`
  return undefined
}

/**
 * His launcher's bridge arguments, as the stand-in takes them (server/host-session.mjs: -listen, -token, -max-sessions,
 * -web-upstream, and -origin for a tunnel). Fail closed: an unknown flag or an address not on 127.0.0.1 is refused.
 * @param {readonly string[]} args
 */
export function standInArgs(args) {
  /** @type {Record<string, string>} */
  const values = {}
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index]
    if (!["-listen", "-token", "-max-sessions", "-web-upstream", "-origin"].includes(flag)) refuse(`The bridge stand-in does not know ${flag}`)
    if (args[index + 1] === undefined) refuse(`The bridge's ${flag} has no value`)
    values[flag] = args[index + 1]
  }
  const port = (/** @type {string | undefined} */ address, /** @type {string} */ name) => {
    const match = /^127\.0\.0\.1:(\d{1,5})$/.exec(address ?? "")
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) return refuse(`The bridge's ${name} must be 127.0.0.1:<port>, not ${address ?? "(none)"}: owner mode is local only`)
    return Number(match[1])
  }
  if (!values["-token"]) refuse("The bridge has no -token")
  const maxSessions = values["-max-sessions"] ?? "1024"
  if (!/^\d+$/.test(maxSessions)) refuse(`The bridge's -max-sessions is not a number: ${maxSessions}`)
  return {
    listenPort: port(values["-listen"], "-listen"), webPort: port(values["-web-upstream"], "-web-upstream"),
    token: values["-token"], maxSessions, origin: values["-origin"],
  }
}

/** The arguments of his bridge in the container: it listens on the published port, beside his rAthena. */
export function containerBridgeArgs(/** @type {ReturnType<typeof standInArgs>} */ parsed) {
  const args = ["-listen", `0.0.0.0:${ownerPorts.bridge}`, "-token", parsed.token, "-max-sessions", parsed.maxSessions, "-web-upstream", `127.0.0.1:${parsed.webPort}`]
  if (parsed.origin) args.push("-origin", parsed.origin)
  return args
}

/** His bridge's "listening <address> token <token>" line, told as the stand-in's address on the PC, or undefined. */
export function listeningLine(/** @type {string} */ line, /** @type {number} */ listenPort) {
  const match = /^listening (\S+) token (\S+)$/.exec(line.trim())
  return match ? `listening 127.0.0.1:${listenPort} token ${match[2]}` : undefined
}

/** The Go version his host/go.mod asks for, which names the image his bridge is built in. */
export function goVersionOf(/** @type {string} */ goMod) {
  const version = /^go (\d+\.\d+)(\.\d+)?\s*$/m.exec(goMod)?.[1]
  if (!version) return refuse("His host/go.mod names no Go version, so his bridge's build image is unknown")
  return version
}

/**
 * The Compose override, layered on his compose.yml (COMPOSE_FILE). Compose interpolates `$`, so the shell's own are
 * written `$$`. His bridge is built from his host/ source; socat inside forwards his web server's port to the PC,
 * because his bridge takes only a loopback web upstream (host/cmd/bifrost-host/main.go).
 * @param {{ goVersion: string }} options
 */
export function overrideText({ goVersion }) {
  return `# Atelier: the test world's owner mode (addons/atelier/scripts/test-world.mjs start --owner), generated. It is layered on
# the owner's compose.yml by COMPOSE_FILE; none of his files is edited.
name: ${ownerProject}
services:
  db:
    image: ${ownerImages.db}
  game:
    image: ${ownerImages.game}
    # His rAthena keeps its own 6900, 6121 and 5121 inside and publishes none of them: only his bridge, which runs in
    # this container's network, is published.
    ports: !override
      - "127.0.0.1:${ownerPorts.bridge}:${ownerPorts.bridge}"
  bridge:
    profiles: [owner]
    image: ${ownerImages.bridge}
    network_mode: "service:game"
    init: true
    build:
      context: ./host
      dockerfile_inline: |
        FROM golang:${goVersion}-alpine AS build
        WORKDIR /src
        COPY . .
        RUN CGO_ENABLED=0 go build -trimpath -o /out/bifrost-host ./cmd/bifrost-host
        FROM alpine:3.20
        RUN apk add --no-cache socat
        COPY --from=build /out/bifrost-host /usr/local/bin/bifrost-host
        ENTRYPOINT ["/bin/sh", "-c", "socat TCP-LISTEN:$\${OWNER_WEB_PORT},bind=127.0.0.1,fork,reuseaddr TCP:host.docker.internal:$\${OWNER_WEB_PORT} & exec bifrost-host \\"$$@\\"", "bifrost-host"]
volumes:
  database:
    name: ${ownerVolume}
`
}

/**
 * What `docker compose --profile owner config --format json` says owner mode would be, checked before it starts.
 * Besides the project, images and ports: no fixed container name, no host network, no network or volume that is
 * not the project's own, and no folder mounted from outside his checkout.
 * @param {any} config
 * @param {string} [checkout] his checkout, for the folders a service mounts
 */
export function ownerConfigProblems(config, checkout) {
  const problems = []
  if (config?.name !== ownerProject) problems.push(`the Compose project would be "${config?.name}", not ${ownerProject}`)
  const volume = config?.volumes?.database?.name
  if (volume !== ownerVolume) problems.push(`the database volume would be "${volume}", not ${ownerVolume}`)
  const services = config?.services ?? {}
  const names = Object.keys(services).sort().join()
  if (names !== "bridge,db,game") problems.push(`the services would be ${names || "none"}, not bridge, db and game`)
  for (const [service, image] of Object.entries(ownerImages)) {
    if (services[service] && services[service].image !== image) problems.push(`${service} would use the image "${services[service].image}", not ${image}`)
  }
  if (services.bridge && services.bridge.network_mode !== "service:game") problems.push(`the bridge would not share the game server's network (${services.bridge.network_mode})`)
  for (const [name, service] of Object.entries(services)) {
    const published = (/** @type {any} */ (service).ports ?? []).map((/** @type {any} */ port) => `${port.host_ip}:${port.published}:${port.target}`)
    const wanted = name === "game" ? [`127.0.0.1:${ownerPorts.bridge}:${ownerPorts.bridge}`] : []
    if (published.join() !== wanted.join()) problems.push(`${name} would publish ${published.join(", ") || "nothing"}, not ${wanted.join(", ") || "nothing"}`)
    const settings = /** @type {any} */ (service)
    if (settings.container_name) problems.push(`${name} would have the fixed container name ${settings.container_name}`)
    if (settings.network_mode && !(name === "bridge" && settings.network_mode === "service:game")) problems.push(`${name} would use the network mode ${settings.network_mode}`)
    const networks = Object.keys(settings.networks ?? {})
    if (networks.some(network => network !== "default")) problems.push(`${name} would join the networks ${networks.join(", ")}, not only the project's default`)
    for (const mount of settings.volumes ?? []) {
      if (mount.type === "volume" && !(mount.source in (config?.volumes ?? {}))) problems.push(`${name} would mount the volume ${mount.source}, which is not the project's`)
      else if (mount.type === "bind" && (!checkout || !inside(mount.source, checkout))) problems.push(`${name} would mount ${mount.source}, which is outside his checkout`)
      else if (!["volume", "bind"].includes(mount.type)) problems.push(`${name} would mount a ${mount.type}`)
    }
  }
  for (const [key, network] of Object.entries(config?.networks ?? {})) {
    const settings = /** @type {any} */ (network)
    if (settings?.external || !String(settings?.name ?? "").startsWith(`${ownerProject}_`)) problems.push(`the network ${key} would be ${settings?.external ? "an external one" : `"${settings?.name}"`}, not one of the ${ownerProject} project's own`)
  }
  for (const [key, volume] of Object.entries(config?.volumes ?? {})) {
    const settings = /** @type {any} */ (volume)
    if (settings?.external || !String(settings?.name ?? "").startsWith(`${ownerProject}_`)) problems.push(`the volume ${key} would be ${settings?.external ? "an external one" : `"${settings?.name}"`}, not one of the ${ownerProject} project's own`)
  }
  return problems
}

/**
 * Why a folder is not a clean checkout of his code, from what git and the file system say about it.
 * @param {{ isMain: boolean, gitRefusal?: string, forkFolders: string[], markedFiles: string[], forkCommits: number | undefined, changed: string[] }} facts
 */
export function checkoutProblems(facts) {
  if (facts.gitRefusal) return [facts.gitRefusal]
  const problems = []
  if (facts.isMain) problems.push("is the repository's main checkout, where the host's own world runs")
  if (facts.forkFolders.length) problems.push(`holds the fork's folders ${facts.forkFolders.join(", ")}`)
  if (facts.markedFiles.length) problems.push(`has the marker "Atelier:" or "Bifrost fork:" in ${facts.markedFiles.length} tracked file(s), such as ${facts.markedFiles.slice(0, 3).join(", ")}`)
  if (facts.forkCommits === undefined) problems.push("cannot be compared with origin/main and mine, so there is no telling whether it holds fork commits")
  else if (facts.forkCommits) problems.push(`has ${facts.forkCommits} commit(s) of the fork's branch mine in its history`)
  if (facts.changed.length) problems.push(`has changes of its own (${facts.changed.slice(0, 3).join(", ")}${facts.changed.length > 3 ? ", …" : ""})`)
  return problems
}

/**
 * His checkout's .env with owner mode's Compose settings, so docker compose typed by hand in that folder acts on the
 * test world, never on compose.yml's bifrost. A different value already there is refused, for a person to sort out.
 * @param {string} text
 * @param {Record<string, string>} values
 */
export function envFileText(text, values) {
  let out = text
  const missing = []
  for (const [name, value] of Object.entries(values)) {
    const found = new RegExp(`^[ \\t]*${name}[ \\t]*=[ \\t]*(.*?)[ \\t\\r]*$`, "m").exec(text)?.[1]
    if (found === undefined) missing.push(`${name}=${value}`)
    else if (found !== value) refuse(`His checkout's .env sets ${name}=${found}, and owner mode needs ${value}. Change that line, then start again.`)
  }
  if (!missing.length) return out
  if (out && !out.endsWith("\n")) out += "\n"
  return `${out}# The test world's owner mode (Atelier, addons/atelier/scripts/test-world.mjs): docker compose run here acts on the test world.\n${missing.join("\n")}\n`
}

/** His roster with every entry set to ready: false (the test world's rule), or undefined when it is not a list. */
export function rosterNotReady(/** @type {string} */ text) {
  let roster
  try {
    roster = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!Array.isArray(roster)) return undefined
  for (const entry of roster) if (entry && typeof entry === "object") entry.ready = false
  return `${JSON.stringify(roster, null, 2)}\n`
}

// The host's world, as owner mode records it before a start and after a stop. Only these reads are run.
export const hostImageNames = Object.freeze(["bifrost-game", "bifrost-db"])
// The fork test world's own images are recorded too: owner mode must never retag or rebuild them either.
export const testImageNames = Object.freeze(["bifrost-test-game", "bifrost-test-db"])
export const hostWorldReads = Object.freeze({
  containers: ["ps", "--all", "--no-trunc", "--filter", "label=com.docker.compose.project=bifrost", "--format", "{{.ID}}\t{{.Names}}\t{{.State}}"],
  image: (/** @type {string} */ name) => ["image", "inspect", "--format", "{{.Id}}", name],
  volumes: ["volume", "ls", "--format", "{{.Name}}"],
  volume: (/** @type {string} */ name) => ["volume", "inspect", "--format", "{{.CreatedAt}}", name],
})

/**
 * Reads the host's world: the bifrost project's containers, the host's and the test world's images and the bifrost
 * volumes. `docker(args)` runs one read and returns { status, stdout }.
 * @param {(args: string[]) => { status: number | null, stdout: string }} docker
 */
export function readHostWorld(docker) {
  const ask = (/** @type {string[]} */ args) => {
    const result = docker(args)
    if (result.status !== 0) refuse(`Could not read the host's world (docker ${args.join(" ")}), so there would be no telling whether owner mode touched it`)
    return result.stdout
  }
  /** @type {Record<string, string>} */
  const containers = {}
  for (const line of ask([...hostWorldReads.containers]).split(/\r?\n/).filter(Boolean)) {
    const [id, name, state] = line.split("\t")
    containers[name] = `${id} ${state}`
  }
  /** @type {Record<string, string>} */
  const images = {}
  for (const name of [...hostImageNames, ...testImageNames]) {
    const result = docker(hostWorldReads.image(name))
    images[name] = result.status === 0 ? result.stdout.trim() : "absent"
  }
  /** @type {Record<string, string>} */
  const volumes = {}
  for (const name of ask([...hostWorldReads.volumes]).split(/\r?\n/).filter(name => /^bifrost_/.test(name))) volumes[name] = ask(hostWorldReads.volume(name)).trim()
  return { containers, images, volumes }
}

/**
 * What changed in the host's world between two records, one sentence each.
 * @param {ReturnType<typeof readHostWorld>} before
 * @param {ReturnType<typeof readHostWorld>} after
 */
export function hostWorldChanges(before, after) {
  const changes = []
  for (const [kind, label] of /** @type {const} */ ([["containers", "container"], ["images", "image"], ["volumes", "volume"]])) {
    const old = before?.[kind] ?? {}
    const now = after?.[kind] ?? {}
    for (const name of new Set([...Object.keys(old), ...Object.keys(now)])) {
      if (!(name in now)) changes.push(`${label} ${name} is gone (it was ${old[name]})`)
      else if (!(name in old)) changes.push(`${label} ${name} is new (${now[name]})`)
      else if (old[name] !== now[name]) changes.push(`${label} ${name} changed: ${old[name]} -> ${now[name]}`)
    }
  }
  return changes
}
