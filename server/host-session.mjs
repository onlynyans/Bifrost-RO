// A Bifrost host's five steps as a module: check this computer, start Docker, start the game server, read the
// game files, and open the doors (the web server, the admin page and the bridge, with the links). It reports what
// it does as events, so scripts/host.mjs prints them in a terminal exactly as `npm start` always has, and the
// desktop app (launcher/) runs the same steps in a worker process and shows them as progress and buttons.
//
// Events, each an object with a `type`:
//   { type: "step", number, total, text }        a step begins
//   { type: "log", level, text }                 a line for the terminal or the app's log (level log, warn or error)
//   { type: "progress", task, fraction, text }   how far a long task is: "bridge" and "images" downloads from 0 to
//                                                1, or undefined while there is no measure ("build", "wait")
//   { type: "problems", problems }               what stops the start, each with what to do; the start ends
//   { type: "links", local, friends, friendsNote, admin, share, notes, port }
//                                                the links, again whenever they change; `notes` are lines to show
//                                                under them, and { qr: text } among them stands for a QR code
//   { type: "update", newer, label, latest }     whether a newer Bifrost is out
//   { type: "stopped", code }                    the host stopped; a code other than 0 means it failed
//   { type: "report", file, text, failed }       .bifrost/error.log changed (error-log.mjs): its path and whole text,
//                                                and whether the start stopped or failed rather than only warned
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, rmSync } from "node:fs"
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { openAssets } from "./assets.mjs"
const patches = await import(new URL("../addons/look-patches/server/index.mjs", import.meta.url).href).catch(error => { if (error?.code === "ERR_MODULE_NOT_FOUND" && error.url === new URL("../addons/look-patches/server/index.mjs", import.meta.url).href) return undefined; throw error }) // Atelier: the look patches (npm run patch) add costumes and looks from another install; without their folder, nothing, and the launcher starts as his. A fault in them stops the launcher, as any broken import does.
import { createBattlegroundCrew } from "./battleground-crew.mjs"
import { noBridgeProblem, platformKey, prepareBridge } from "./bridge.mjs"
import { createErrorLog } from "./error-log.mjs"
import { prepareImages, projectImages, sourceFingerprint } from "./images.mjs"
import { readVersion, updateStatus } from "./releases.mjs"
import {
  allNpcs, defaultNpcs, readSavedRates, saveRates, startAdmin, syncRatesToContainer,
} from "./admin.mjs"
import { hdFolder, openHd } from "./hd.mjs"
import {
  bridgeAllow, describeProblems, ensureDocker, findFreePort, gameServerProblem, hasCommand, linksBlock, minimumNode,
  nodeVersionOk, openBrowser, parseComposePs, publishedGamePorts, readConfig, saveConfig,
} from "./launcher.mjs"
import { qrLines } from "./qr.mjs"
import { buildLocale, localeIsCurrent } from "./locale/build.mjs"
import { fetchRathenaData } from "./locale/rathena-data.mjs"
import { openMapCache } from "./mapcache.mjs"
import { createPlayerPreferences } from "./player-preferences.mjs"
import { createWorldService } from "./world/service.mjs"
import { customMapCells } from "./world/maps.mjs"
import { startWeb } from "./web.mjs"
import { createSpectateHub } from "./spectate.mjs"
import { lanAddresses, tailscaleName, tailscaleServeArgs } from "./sharing.mjs"

// Atelier: the Population Engine module failed to load. Missing, the label is the fingerprint, as before; broken, the same, said once, since BIFROST_POPULATION=on would then not rebuild the game server.
const populationUnread = (error, source, say) => { if (error?.code !== "ERR_MODULE_NOT_FOUND") say(`  Atelier: the Population Engine switches are not read (${error?.message ?? error}).`, "warn"); return source }

export const totalSteps = 5
export const stepTitles = Object.freeze([
  "Checking this computer",
  "Starting Docker",
  "Starting the game server",
  "Reading the game files and preparing the English text",
  "Opening the doors",
])
export const preferredPort = 8099

export const bridgeBinary = root => path.join(root, "host", "bin", process.platform === "win32" ? "bifrost-host.exe" : "bifrost-host")
export const hostInfoPath = root => path.join(root, ".bifrost", "host.json")
export const hasGo = () => hasCommand("go", ["version"])

// Everything the host needs before Docker starts, as { ok, label, problem } rows: a start stops on the failed ones
// and --check prints them all. `cloudflared` is the program --share runs: on the PATH, or the one the app brings.
export function machineChecks({ share, cloudflared = "cloudflared", has = hasCommand, node = process.versions.node } = {}) {
  const rows = []
  const add = (ok, label, problem) => rows.push({ ok, label, problem })
  add(nodeVersionOk(node), `Node.js ${node}`, `Node ${minimumNode.join(".")} or newer is required and this is ${node}. Install a current version from https://nodejs.org.`)
  const docker = has("docker")
  add(docker, "Docker", "Docker is not installed. Install Docker Engine or Docker Desktop, then run npm start again.")
  if (docker) add(has("docker", ["compose", "version"]), "Docker Compose v2", "Docker Compose v2 is not installed. Install the Docker Compose plugin, then run npm start again.")
  if (share === "tailscale") add(has("tailscale", ["version"]), "Tailscale, for --share tailscale", "--share tailscale needs Tailscale. Install it from https://tailscale.com/download, sign in, or leave --share out.")
  if (share === "cloudflare") add(has(cloudflared), "cloudflared, for --share", "--share needs cloudflared. Install it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ or leave --share out.")
  return rows
}

// How a terminal shows an event, as [console method, text] pairs: what npm start has always printed. The app
// shows the same events its own way, and keeps these lines as its log.
export function terminalLines(event) {
  switch (event.type) {
    case "step": return [["log", `\n[${event.number}/${event.total}] ${event.text}`]]
    case "log": return [[["warn", "error"].includes(event.level) ? event.level : "log", event.text]]
    case "problems": return [["error", `\n${describeProblems(event.problems)}`]]
    case "links": {
      const notes = event.notes.flatMap(note => (typeof note === "string" ? [note] : ["", ...qrLines(note.qr), ""]))
      return [["log", `\n${linksBlock(event)}\n`], ...(notes.length ? [["log", notes.join("\n")]] : [])]
    }
    case "update": return event.newer ? [["log", `\n${event.label}`]] : []
    case "stopped": return [["log", "\nBifrost stopped. The game server keeps running in Docker; stop it with: docker compose down"]]
    default: return []
  }
}

function readLine(stream, pattern, onMatch) {
  let pending = ""
  stream.setEncoding("utf8")
  stream.on("data", chunk => {
    const lines = (pending + chunk).split(/\r?\n/)
    pending = lines.pop()
    for (const line of lines) {
      const match = line.match(pattern)
      if (match) onMatch(match)
    }
  })
}

// Runs a command with the host's terminal (or, in the app, the worker's log) as its output, or with none when
// `quiet`, and resolves to its exit status.
// A stopped start (options.signal) ends the command at once: Node kills it and the promise rejects.
function run(command, commandArgs, { cwd, quiet = false, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd, stdio: quiet ? "ignore" : "inherit", signal })
    child.on("error", reject)
    child.on("close", code => resolve(code ?? 1))
  })
}

/**
 * What step 4 would meet, checked without starting anything (npm start -- --check): whether the game files open,
 * and whether the English text tables build from them. The trial build goes to a scratch folder, so the host's own
 * tables stay as they are. The game server's data is at hand only once a start has copied it (.bifrost/rathena), so
 * before the first start the tables wait. A player's --check once passed while every start stopped at step 4.
 * Resolves to { rows, notes }: rows as machineChecks gives them, notes the lines that are news, not problems.
 */
export async function gameFilesChecks({ root, folder }) {
  const rows = []
  const notes = []
  let assets
  try {
    assets = await openAssets(folder)
  } catch (error) {
    rows.push({ ok: false, label: "The game files open", problem: `Bifrost cannot read the game files in ${folder}: ${error.message}` })
    return { rows, notes }
  }
  try {
    rows.push({ ok: true, label: "The game files open" })
    const rathena = path.join(root, ".bifrost", "rathena")
    if (!existsSync(path.join(rathena, ".image"))) {
      notes.push("The English text tables are checked once a first start has copied the game server's data.")
      return { rows, notes }
    }
    const outDir = await mkdtemp(path.join(os.tmpdir(), "bifrost-check-"))
    const warned = []
    try {
      await buildLocale({ assets, rathenaDir: rathena, outDir, warn: text => warned.push(text) })
      const worked = warned.length ? ` (${warned.length} warning${warned.length === 1 ? "" : "s"} that Bifrost works around)` : ""
      rows.push({ ok: true, label: `The English text tables build${worked}` })
      notes.push(...warned)
    } catch (error) {
      rows.push({ ok: false, label: "The English text tables build", problem: `Bifrost cannot build the English text tables from this install: ${error.message}` })
    } finally {
      await rm(outDir, { recursive: true, force: true })
    }
  } finally {
    await assets.close?.()
  }
  return { rows, notes }
}

/**
 * What a share tunnel that closes means (startHost's openTunnel). With npm start --share, the link is what friends
 * were sent, so the host stops and says to start again, as it always has. In the desktop app (startHost's
 * shareCanFail), and for a link its Share switch asked for while the host runs, sharing is `optional`: only
 * sharing ends, and the switch turns off. Cloudflare refusing a new link (it limits how many quick tunnels one
 * address makes) once stopped the whole host. `linked`: the tunnel had given a link already. Returns
 * { stopHost, text } and, when only sharing ends, shareError, the short reason the app shows by its switch.
 */
export function whenTunnelCloses({ optional, linked, reason = "" }) {
  if (!optional) {
    return { stopHost: true, text: `\nThe share tunnel closed, so friends cannot join, and Bifrost stops. Start it again to make a new link.${reason}` }
  }
  const shareError = linked
    ? "The Cloudflare link closed, so sharing is off. Turn it on again for a new link."
    : "Cloudflare did not make a link, so sharing is off. Try again in a few minutes, or use Same Wi-Fi."
  return { stopHost: false, shareError, text: `\n${shareError} The Play here link still works.${reason}` }
}

// What a start that its caller stopped throws, so the caller can tell it from a failure.
export class StartStopped extends Error {
  constructor() {
    super("The start was stopped before Bifrost was ready.")
    this.name = "StartStopped"
  }
}

/**
 * Runs the five steps. Resolves to the running host, { stop, share, links, stopped }, or to undefined when
 * something stops the start (a "problems" event says what). Throws when a step fails outright; whatever it had
 * started by then is closed again.
 *
 * Options: root (the Bifrost folder); chooseGameFolder, an async function that resolves to { folder } or
 * { problem }; share ("cloudflare", "lan", "tailscale" or undefined) and publicUrl; port and adminPort when asked
 * for; botCount, helpers ("on"/"off") and bgBots (a tier or "off"); open, to open the browser on the invite; and
 * cloudflared, the program a Cloudflare link runs; shareCanFail, so that a share link that fails turns sharing off
 * instead of stopping the host (the desktop app); updates, which looks for a newer release (releases.mjs);
 * signal, an AbortSignal that stops the start: it throws StartStopped at the next step, and a download or Docker
 * command under way ends at once. A host that is already running is stopped with its own stop().
 */
export async function startHost(options, emitEvent = () => {}) {
  const { root, chooseGameFolder, botCount = 0, helpers, bgBots, open = true, cloudflared = "cloudflared", publicUrl, updates = updateStatus, signal, shareCanFail = false } = options
  // Every event also goes into .bifrost/error.log, which says what to send when something goes wrong.
  let errorLog
  const emit = event => {
    errorLog?.record(event)
    emitEvent(event)
  }
  const say = (text, level = "log") => emit({ type: "log", level, text })
  const stopIfAsked = () => {
    if (signal?.aborted) throw new StartStopped()
  }
  const step = number => {
    stopIfAsked()
    emit({ type: "step", number, total: totalSteps, text: stepTitles[number - 1] })
  }
  const progress = (task, fraction, text) => emit({ type: "progress", task, fraction, text })
  const problems = list => emit({ type: "problems", problems: list })
  const hostDir = path.join(root, "host")
  const binary = bridgeBinary(root)
  const hostFile = hostInfoPath(root)
  const version = await readVersion(root)
  errorLog = createErrorLog({ root, version, onReport: report => emitEvent({ type: "report", ...report }) })
  let share = options.share
  // The game archives this start has opened but not yet handed to the running host's stop(), and the same for the
  // servers and helpers it has started: left open, they would keep a failed start running with no link.
  let startupArchives
  const startupClosers = []

  try {
    say(`Bifrost v${version}`)
    // Looked up while everything starts, and told once the links are out; it never holds the start up.
    const update = updates({ current: version })
    step(1)
    const found = machineChecks({ share, cloudflared }).filter(row => !row.ok).map(row => row.problem)
    // The bridge is downloaded or built in step 3; here only rule out a computer that can get it neither way.
    if (!platformKey() && !hasGo() && !existsSync(binary)) found.push(noBridgeProblem)
    const { folder: game, problem } = await chooseGameFolder()
    if (problem) found.push(problem)
    if (found.length) {
      problems(found)
      return undefined
    }
    if (game !== (await readConfig(root)).assets) await saveConfig(root, { assets: game })
    say(`  Ragnarok Online folder: ${game}`)

    step(2)
    const dockerProblem = await ensureDocker({ log: say })
    if (dockerProblem) {
      problems([dockerProblem])
      return undefined
    }

    const preferences = createPlayerPreferences({ root })
    const world = createWorldService({ root, preferences })
    await import("../addons/atelier/admin/talk-actions.mjs").then(atelier => atelier.withTownTalk(world, { root, log: say })).catch(error => say(`The Town talk page is off: ${error?.message ?? error}`, "warn")) // Atelier: the Town talk page's actions (spec 01) wrap world.admin; world.handle, which serves players, is left alone.
    await import("../addons/population-engine/admin/population-actions.mjs").then(atelier => atelier.withPopulation(world, { root, log: say })).catch(error => say(`The Population Engine page is off: ${error?.message ?? error}`, "warn")) // Atelier: the Population Engine tuner's actions (population.*) wrap world.admin, as Town talk's do.
    await world.prepare()
    step(3)
    // The bridge from the release that matches host/, or built with Go when there is none (bridge.mjs).
    const bridgeHow = await prepareBridge({
      hostDir, binary, version, hasGo, log: message => say(`  ${message}`),
      progress: (received, total) => progress("bridge", total ? received / total : undefined, "Downloading the bridge"),
    })
    if (bridgeHow === "downloaded" || bridgeHow === "built") say(`  Bridge ${bridgeHow}: ${path.relative(root, binary)}`)
    // Download the images CI built from this exact rathena/ source, or build them here when that is not possible.
    const project = process.env.COMPOSE_PROJECT_NAME || "bifrost"
    const rathenaSource = await sourceFingerprint(path.join(root, "rathena")) // Atelier: the next line may add to it.
    const source = await import("../addons/population-engine/server/population.mjs").then(population => population.launcherSource(rathenaSource, { root, log: say }), error => populationUnread(error, rathenaSource, say)) // Atelier: the Population Engine add-on's build switches change what the game image holds, so they change its label too, and a wrong value stops here (addons/population-engine/server/population.mjs); without the fork, the fingerprint as before.
    const images = await prepareImages({
      source, project, log: message => say(`  ${message}`), signal,
      progress: fraction => progress("images", fraction, "Downloading the game server"),
    })
    // A download that was stopped looks like one that failed; it must not turn into a build.
    stopIfAsked()
    if (images === "build") {
      const built = (await run("docker", ["image", "inspect", projectImages(project).game], { cwd: root, quiet: true }).catch(() => 1)) === 0
      if (!built) say("  First start: building the game server from source. This takes about 5 to 10 minutes and only happens once.")
      else say("  Rebuilding the game server, because its source or a build switch such as BIFROST_POPULATION changed. This can take 5 to 10 minutes and prints nothing until it is done; leave it running.") // Atelier: a rebuild runs quietly, so without this line a long one looks frozen (the host stopped one, thinking it was).
      progress("build", undefined, "Building the game server")
      process.env.BIFROST_SOURCE = source
      const status = await run("docker", ["compose", ...(built ? ["--progress", "quiet"] : []), "build"], { cwd: root, signal })
      if (status !== 0) throw new Error(`docker exited with status ${status}.`)
    }
    say("  Waiting for the game server to be ready (under a minute on most computers, longer the first time)…")
    progress("wait", undefined, "Waiting for the game server")
    // Atelier: the look patches' costumes (npm run patch) go to the game server through its mounted import; written before it
    // starts, and a server already running restarts below when they changed.
    const patchItems = await patches?.writeServerItems({ root, taken: await patches.takenItemIds(root), log: message => say(`  ${message}`, "warn") }) ?? [] // Atelier: none without the look patches.
    await startGameServer(root, 5, signal)
    if (await patches?.syncServerItems({ root })) { // Atelier: nothing to load without the look patches.
      say(`  Loaded ${patchItems.length} costumes from look patches and restarted the game server.`)
      await startGameServer(root, 3, signal)
    }
    if (bgBots) {
      const saved = await readSavedRates(root)
      await saveRates(root, { ...saved, battlegroundBots: bgBots !== "off", battlegroundTier: bgBots === "off" ? saved.battlegroundTier : bgBots })
      say(`  Battleground bots: ${bgBots}. Change it in the admin page's NPCs tab.`)
    }
    if (helpers) {
      await saveRates(root, { ...(await readSavedRates(root)), npcs: helpers === "on" ? allNpcs : defaultNpcs })
      say(`  Helper NPCs: ${helpers}. Pick them one by one in the admin page's NPCs tab.`)
    }
    const synced = await syncRatesToContainer({ root, projectDir: root })
    if (synced.changed) {
      say("  Applied saved server rates and restarted the game server.")
      await startGameServer(root, 3, signal)
    }
    if (await import("../addons/population-engine/admin/population-actions.mjs").then(atelier => atelier.syncPopulation({ root, log: say })).then(result => result.changed, error => { say(`  The Population Engine settings were not applied: ${error?.message ?? error}`, "warn"); return false })) await startGameServer(root, 3, signal) // Atelier: the Population Engine page's saved settings go into a game container that lacks them, as the rates do.

    step(4)
    // Atelier: The look patches (npm run patch) add their headgear and garment looks after the install's own.
    const assets = await openAssets(game, { log: message => message.startsWith("Skipped") && say(`  ${message}`) }).then(async opened => patches ? patches.withPatches(opened, (await patches.listPatches(root)).map(patch => patch.folder)) : opened) // Atelier: the look patches' files after the install's own; without them, his assets as they are.
    startupArchives = assets
    const localeDir = path.join(root, ".bifrost", "locale", "en")
    await world.activate()
    const rathena = await fetchRathenaData({ cacheDir: path.join(root, ".bifrost", "rathena"), projectDir: root })
    if (!(await localeIsCurrent({ assets, rathenaDir: rathena, outDir: localeDir }))) {
      say("  Building the English text tables (a few seconds)…")
      // What the install lacks (untranslated items, quests or messages) is worked around and only warned about.
      await buildLocale({ assets, rathenaDir: rathena, outDir: localeDir, warn: (text, detail) => emit({ type: "log", level: "warn", text: `  ${text}`, detail }) })
    }

    step(5)
    const requested = options.port
    const port = requested !== undefined ? requested : await findFreePort(preferredPort)
    if (requested !== undefined && (await findFreePort(port, { tries: 1 }).catch(() => undefined)) === undefined) {
      throw new Error(`Port ${port} is busy. Pick another with --port, or leave it out and Bifrost will choose one.`)
    }
    if (requested === undefined && port !== preferredPort) say(`  Port ${preferredPort} is busy, using ${port} instead.`)

    const token = randomBytes(16).toString("hex")
    // The game server's own walkable cells, so that the client plans walks on the map the server walks on.
    const mapCache = await openMapCache([path.join(root, ".bifrost/world/runtime/map_cache.dat"), ...["db/import/map_cache.dat", "db/pre-re/map_cache.dat", "db/map_cache.dat"].map(file => path.join(rathena, file))])
    // Sharper map textures, where the host has made some (npm run upscale).
    const hd = await openHd(hdFolder(root))
    if (hd.count) say(`  Sharper map textures: ${hd.count}`)
    let bridgeAddress
    let stopping = false
    // The battleground bots run in a process of their own, which follows the saved settings: the admin page's and
    // the Battlegrounds window's (battleground-crew.mjs).
    const battlegroundCrew = createBattlegroundCrew({
      root,
      start: tier => {
        if (!bridgeAddress || stopping) return undefined
        say(`\nBattleground bots are taking turns in the KVM, Tierra Gorge and Flavius queues with ${tier} gear.`)
        const crew = spawn(process.execPath, [path.join(root, "scripts", "bots.mjs"), "--battleground", tier], {
          cwd: root, stdio: ["ignore", "inherit", "inherit", "ipc"],
          env: { ...process.env, BIFROST_URL: bridgeAddress.url, BIFROST_TOKEN: bridgeAddress.token, BIFROST_PARENT: String(process.pid) },
        })
        crew.on("exit", code => {
          if (!stopping && code) say(`The battleground bots stopped (status ${code}).`, "warn")
        })
        return crew
      },
    })
    startupClosers.push(() => battlegroundCrew.close())
    const warn = message => say(message, "warn")
    // Spectator links: a hidden camera per viewer, signed in once the bridge is up.
    const spectate = createSpectateHub({ root, log: warn })
    startupClosers.push(() => spectate.close())
    const web = await startWeb({
      assets, client: path.join(root, "client"), addons: path.join(root, "addons"), locale: path.dirname(localeDir), token, cells: async name => await customMapCells(root, name) ?? mapCache.cells(name), hd, // Atelier: the add-ons' pages.
      preferences, world, battleground: battlegroundCrew, spectate, log: warn,
    })
    startupClosers.push(() => web.close())
    const requestedAdmin = options.adminPort
    const adminPort = requestedAdmin !== undefined ? requestedAdmin : await findFreePort(8100, { exclude: [port] })
    if (adminPort === port) throw new Error(`Admin port ${adminPort} cannot be the same as game port ${port}.`)
    const admin = await startAdmin({ root, assets, projectDir: root, port: adminPort, log: warn, onSettings: battlegroundCrew.sync, woe: spectate.woe, world })
    startupClosers.push(() => admin.close())
    const maxSessions = Math.max(1300, botCount + 256)
    // The game server's ports when Docker publishes them elsewhere (a second Bifrost on one computer): the bridge
    // routes the usual ones there, so the client and rAthena never need to know.
    const allow = bridgeAllow(publishedGamePorts())
    // On a LAN share the bridge listens on every interface; otherwise only this computer and its tunnel reach it.
    // A page served from another address (a self-run tunnel) must be named to the bridge to open a game session.
    const bridgeArgs = lan => {
      const list = ["-listen", `${lan ? "0.0.0.0" : "127.0.0.1"}:${port}`, "-token", token, "-max-sessions", String(maxSessions), "-web-upstream", `127.0.0.1:${web.address().port}`]
      if (allow) list.push("-allow", allow)
      if (publicUrl) list.push("-origin", new URL(publicUrl).host)
      return list
    }
    // On Windows a file that is not a program, or one an antivirus blocks, makes spawn throw here rather than emit
    // "error" as a missing file does; both get the same message.
    const bridgeFile = path.relative(root, binary)
    const cannotRunBridge = error => `Could not run the bridge, ${bridgeFile}: ${error.message}. If an antivirus blocked or removed it, allow that file (or delete it, so Bifrost downloads it again) and start Bifrost again.`
    let bridge
    let tunnel
    let bots
    let ratesWatch
    let resolveStopped
    const stopped = new Promise(resolve => {
      resolveStopped = resolve
    })
    const stop = code => {
      if (stopping) return
      stopping = true
      clearInterval(ratesWatch)
      rmSync(hostFile, { force: true })
      bots?.kill()
      battlegroundCrew.close()
      spectate.close()
      tunnel?.kill()
      bridge.kill()
      admin.close()
      web.close()
      assets.close()
      emit({ type: "stopped", code })
      resolveStopped(code)
    }

    // What the links are now; `publish` sends them out and writes them to .bifrost/host.json for the bots, the
    // director and npm run invite.
    const links = { local: undefined, url: undefined, friends: undefined, friendsNote: undefined, admin: admin.url, share, port }
    let address
    let invite
    let publicURL = publicUrl
    const friendsLink = () => (publicURL ? `${publicURL}/#${invite}` : undefined)
    const writeHostInfo = () => {
      const info = {
        url: links.url, token: bridgeAddress?.token, invite: links.local, admin: admin.url,
        ...(publicURL ? { friends: friendsLink() } : {}),
        pid: process.pid,
      }
      return mkdir(path.dirname(hostFile), { recursive: true })
        .then(() => writeFile(hostFile, `${JSON.stringify(info, null, 2)}\n`))
        .catch(error => warn(`Could not write ${hostFile}: ${error.message}`))
    }
    // `shareError` says why sharing has just turned itself off (whenTunnelCloses), for the app to show by its switch.
    const publish = (notes = [], shareError) => {
      Object.assign(links, { friends: friendsLink(), share })
      writeHostInfo()
      emit({ type: "links", ...links, notes, ...(shareError ? { shareError } : {}) })
    }
    // What the Friends line says while there is no link for friends.
    const noFriends = "none; to let friends join, stop and start again with --share (a Cloudflare link), --share lan (same Wi-Fi) or --share tailscale"

    // Where friends join on the same network, with a QR code for phones, as notes under the links.
    const lanNotes = () => {
      const hosts = lanAddresses()
      if (!hosts.length) {
        publicURL = undefined
        links.friendsNote = "none; this computer has no local network address. Connect it to the Wi-Fi or network your friends use, then start Bifrost again."
        return []
      }
      const [first, ...others] = hosts.map(host => `http://${host}:${port}`)
      publicURL = first
      const notes = ["Friends on the same Wi-Fi or network open the Friends link, or scan this with a phone:", { qr: friendsLink() }]
      if (others.length) notes.push(`If that address does not work for someone, try: ${others.map(other => `${other}/#${invite}`).join("  ")}`)
      notes.push(`If nobody can connect, allow Bifrost through this computer's firewall on port ${port}.`)
      return notes
    }

    // The share tunnel: tailscale serve, or a Cloudflare quick tunnel whose link arrives a few seconds later.
    // `optional`: a link that fails only turns sharing off (whenTunnelCloses), as in the desktop app.
    const openTunnel = (mode, { optional = shareCanFail } = {}) => {
      // What the tunnel said went wrong, for the message when it closes.
      let said = () => ""
      let child
      if (mode === "tailscale" && publicURL) {
        // In the foreground, so the serve ends with Bifrost and nothing stays in the host's Tailscale settings.
        child = spawn("tailscale", tailscaleServeArgs(port), { cwd: root, stdio: ["ignore", "pipe", "pipe"] })
        // The first time, Tailscale asks the tailnet's owner to allow Serve and prints where; pass that on.
        const pass = text => { for (const line of String(text).split(/\r?\n/)) if (/https:\/\/login\.tailscale\.com|enable|error/i.test(line)) say(`  tailscale: ${line.trim()}`) }
        child.stdout.on("data", pass)
        child.stderr.on("data", pass)
      } else if (mode === "cloudflare") {
        child = spawn(cloudflared, ["tunnel", "--url", `http://${address}`], {
          cwd: root, stdio: ["ignore", "pipe", "pipe"],
        })
        // cloudflared's own errors, kept to say why no link came: its output is read only for the link otherwise.
        const errors = []
        const remember = text => {
          for (const line of String(text).split(/\r?\n/)) {
            if (!/\b(ERR|error|failed)\b/i.test(line)) continue
            errors.push(line.trim())
            if (errors.length > 3) errors.shift()
          }
        }
        child.stdout.on("data", remember)
        child.stderr.on("data", remember)
        said = () => (errors.length ? `\ncloudflared said:\n  ${errors.join("\n  ")}` : "")
        const report = ([found]) => {
          if (publicURL || child !== tunnel) return
          publicURL = found
          publish(["Send friends the whole Friends link, with its #invite=... part. It stops working when you stop Bifrost."])
        }
        const quickURL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
        readLine(child.stdout, quickURL, report)
        readLine(child.stderr, quickURL, report)
        setTimeout(() => {
          if (publicURL || stopping || child !== tunnel) return
          say(`\nStill waiting for Cloudflare's link. The Play here link already works on this computer. Check the internet connection, or use --share lan for friends on the same network.${said()}`)
        }, 45_000).unref()
      }
      if (!child) return undefined
      const closed = (code, reason = said()) => {
        if (stopping || child !== tunnel) return
        const after = whenTunnelCloses({ optional, linked: Boolean(publicURL), reason })
        if (after.stopHost) {
          say(after.text, "error")
          stop(code || 1)
          return
        }
        // Only sharing ends: this computer's Play here link and everyone already in the game stay.
        tunnel = undefined
        share = undefined
        publicURL = undefined
        links.friendsNote = noFriends
        say(after.text, "warn")
        publish([], after.shareError)
      }
      child.on("error", error => closed(1, `\n${error.message}`))
      child.on("exit", code => closed(code))
      return child
    }

    // Starts the bridge. Resolves once it says where it listens, or to undefined when it stops before that; a
    // bridge replaced by `share` (to listen on the local network or stop doing so) keeps the same port and invite,
    // so the links people have keep working.
    let bridgeReady = false
    let replacing
    const startBridge = lan => new Promise((resolve, reject) => {
      let child
      try {
        child = spawn(binary, bridgeArgs(lan), { cwd: root, stdio: ["ignore", "pipe", "inherit"] })
      } catch (error) {
        reject(new Error(cannotRunBridge(error)))
        return
      }
      bridge = child
      // stop() closes the archives and the servers from here on.
      startupArchives = undefined
      startupClosers.length = 0
      // Until the bridge says where it listens there is no invite, so a bridge that cannot run or stops early says
      // so plainly: otherwise the game server keeps running in Docker and nothing tells the host why no link came.
      child.on("error", error => {
        if (child !== bridge) return
        say(`\n${cannotRunBridge(error)}`, "error")
        stop(1)
        resolve(undefined)
      })
      child.on("exit", code => {
        if (child === replacing) return
        if (!stopping && !bridgeReady) {
          say(`\nThe bridge stopped before it was ready${code ? ` (status ${code})` : ""}, so there is no invite link. Its message is above. Start Bifrost again; npm start -- --check checks this computer.`, "error")
        }
        stop(!stopping && code !== 0 ? code ?? 1 : undefined)
        resolve(undefined)
      })
      readLine(child.stdout, /^listening (\S+) token (\S+)$/, ([, listening, bridgeToken]) => {
        bridgeReady = true
        resolve({ listening, bridgeToken })
      })
    })

    const first = await startBridge(share === "lan")
    if (!first) return undefined
    {
      // Listening on every interface (reported as 0.0.0.0, or [::] where IPv6 is on), the bridge is still reached
      // from this computer at 127.0.0.1.
      address = first.listening.replace(/^(0\.0\.0\.0|\[::\]):/, "127.0.0.1:")
      invite = new URLSearchParams({ invite: first.bridgeToken })
      links.local = `http://${address}/#${invite}`
      links.url = `http://${address}/`
      links.friendsNote = noFriends
      bridgeAddress = { url: links.url, token: first.bridgeToken }

      // Where friends join, when that is known at once; a Cloudflare link comes from cloudflared a few seconds
      // later. Notes about the link go under the links.
      let notes = []
      if (publicUrl) {
        notes.push(`Point your tunnel or proxy at http://${address} and send friends the Friends link. It stops working when you stop Bifrost.`)
      } else if (share === "lan") {
        notes = lanNotes()
      } else if (share === "tailscale") {
        const tailnet = tailscaleName()
        if (tailnet.problem) {
          links.friendsNote = "none; Tailscale is not ready (see below)"
          notes.push(tailnet.problem)
        } else {
          publicURL = `https://${tailnet.name}`
          notes.push("Only people in your tailnet can open the Friends link, and it stays the same every time you start Bifrost.")
        }
      } else if (share) {
        links.friendsNote = "(waiting for Cloudflare's link; it is printed here in a few seconds)"
      }

      publish(notes)
      update.then(status => emit({ type: "update", ...status }))
      spectate.connect(bridgeAddress)
      readSavedRates(root).then(battlegroundCrew.sync).catch(error => warn(error.message))
      // Also watch .bifrost/admin-rates.json so settings saved by a standalone admin process sync battleground bots too.
      const adminRatesPath = path.join(root, ".bifrost", "admin-rates.json")
      let lastRatesMtime = 0
      ratesWatch = setInterval(async () => {
        if (stopping) return
        const info = await stat(adminRatesPath).catch(() => undefined)
        if (!info || info.mtimeMs === lastRatesMtime) return
        lastRatesMtime = info.mtimeMs
        readSavedRates(root).then(battlegroundCrew.sync).catch(error => warn(error.message))
      }, 2000)
      ratesWatch.unref?.()
      if (botCount > 0) {
        say(`\nSigning in ${botCount} bot players. The first start makes their characters, which takes a little longer.`)
        bots = spawn(process.execPath, [path.join(root, "scripts", "bots.mjs")], {
          cwd: root, stdio: ["ignore", "pipe", "inherit"],
          env: { ...process.env, BIFROST_URL: links.url, BIFROST_TOKEN: first.bridgeToken, BIFROST_BOTS: String(botCount), BIFROST_PARENT: String(process.pid) },
        })
        bots.stdout.pipe(process.stdout)
        // The bots' sign-in pushes the links off the screen, so they come again once the bots are playing.
        let linksReprinted = false
        readLine(bots.stdout, /bots are playing across/, () => {
          if (linksReprinted) return
          linksReprinted = true
          publish()
        })
        bots.on("exit", code => {
          if (!stopping && code) say(`The bot players stopped (status ${code}).`, "warn")
        })
      }
      if (open && openBrowser(links.local)) say("\nOpening your browser…")
      tunnel = openTunnel(share)
    }

    // Changes how friends join while the host runs: "cloudflare", "lan" or undefined (only this computer). The
    // Play here link stays the same; the Friends link follows.
    const changeShare = async mode => {
      if (stopping || mode === share || share === "tailscale" || publicUrl) return links
      const wasLan = share === "lan"
      share = mode
      const old = tunnel
      tunnel = undefined
      old?.kill()
      publicURL = undefined
      links.friendsNote = noFriends
      if (wasLan !== (mode === "lan")) {
        replacing = bridge
        bridge.kill()
        await new Promise(resolve => (replacing.exitCode !== null || replacing.signalCode !== null ? resolve() : replacing.once("exit", resolve)))
        replacing = undefined
        if (stopping) return links
        bridgeReady = false
        if (!(await startBridge(mode === "lan"))) return links
      }
      let notes = []
      if (mode === "lan") notes = lanNotes()
      if (mode === "cloudflare") links.friendsNote = "(waiting for Cloudflare's link; it is printed here in a few seconds)"
      publish(notes)
      tunnel = openTunnel(mode, { optional: true })
      return links
    }

    return { stop: () => stop(), share: changeShare, links: () => ({ ...links }), stopped }
  } catch (error) {
    // A start the player stopped is not a failure to report.
    if (!(error instanceof StartStopped)) errorLog?.fail(error)
    // Node 26 ends the process with ERR_INVALID_STATE when a FileHandle is left to garbage collection, which would
    // print over the error, so the game archives a failed start opened are closed here.
    await startupArchives?.close().catch(() => {})
    for (const close of startupClosers.splice(0)) {
      try {
        close()
      } catch {
        // the error is what matters
      }
    }
    throw error
  }
}

// Starts the game server's containers and waits until they report ready. When that fails, Compose says only that
// a container is unhealthy or exited, so the containers it left are looked at to say what went wrong and what
// to do next, instead of "docker exited with status 1".
async function startGameServer(root, minutes, signal) {
  const status = await run("docker", ["compose", "up", "-d", "--wait", "--wait-timeout", String(minutes * 60)], { cwd: root, signal })
  if (status === 0) return
  const listed = await new Promise(resolve => {
    const child = spawn("docker", ["compose", "ps", "--all", "--format", "json"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] })
    let text = ""
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", chunk => (text += chunk))
    child.on("error", () => resolve(""))
    child.on("close", () => resolve(text))
  })
  const services = parseComposePs(listed)
  const busyPorts = []
  if (services.find(row => row.Service === "game")?.State !== "running") {
    for (const port of publishedGamePorts()) {
      if ((await findFreePort(port, { tries: 1 }).catch(() => undefined)) !== port) busyPorts.push(port)
    }
  }
  throw new Error(describeProblems([gameServerProblem({ services, busyPorts, minutes })]))
}
