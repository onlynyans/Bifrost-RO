// Starts everything a Bifrost session needs on the host: the rAthena stack, the English text tables, the
// web server that serves the client and the game's own resources, and the WebSocket bridge in front.
//
//   npm start                          the first time it asks where Ragnarok Online is, then remembers
//   npm start -- --share               also opens a public link for friends (needs cloudflared)
//   npm start -- --share lan           friends on the same network, with a QR code for phones
//   npm start -- --share tailscale     a private link that stays the same, for your tailnet
//   npm start -- --public-url <url>    behind a tunnel or proxy you run yourself (server/sharing.mjs)
//   npm start -- --port 8200 --no-open
//   npm start -- --bots 8              also signs in eight bot players (scripts/bots.mjs)
//   npm start -- --bg-bots standard    bot players wait in the KVM battleground queue (Bifrost's own)
import { customMapCells } from "../server/world/maps.mjs"
import { spawn, spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, rmSync } from "node:fs"
import { mkdir, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { openAssets } from "../server/assets.mjs"
import { withPatches } from "../server/patch/assets.mjs"
import { listPatches } from "../server/patch/make.mjs"
import { syncServerItems, takenItemIds, writeServerItems } from "../server/patch/server.mjs"
import { createBattlegroundCrew } from "../server/battleground-crew.mjs"
import { bridgeCheck, noBridgeProblem, platformKey, prepareBridge } from "../server/bridge.mjs"
import { prepareImages, sourceFingerprint } from "../server/images.mjs"
import { readVersion, updateStatus } from "../server/releases.mjs"
import {
  allNpcs, battlegroundTiers, defaultNpcs, readSavedRates, saveRates, startAdmin, syncRatesToContainer,
} from "../server/admin.mjs"
import { hdFolder, openHd } from "../server/hd.mjs"
import {
  askForGameFolder, checkGameFolder, describeProblems, dockerAccessDenied, dockerAccessProblem, dockerIsRunning, ensureDocker,
  findFreePort, findGameFolders, gameFolderFrom, hasCommand, minimumNode, nodeVersionOk, openBrowser, pickFolderInWindow,
  readConfig, saveConfig,
} from "../server/launcher.mjs"
import { buildLocale, localeIsCurrent } from "../server/locale/build.mjs"
import { fetchRathenaData } from "../server/locale/rathena-data.mjs"
import { openMapCache } from "../server/mapcache.mjs"
import { createPlayerPreferences } from "../server/player-preferences.mjs"
import { createWorldService } from "../server/world/service.mjs"
import { startWeb } from "../server/web.mjs"
import { createSpectateHub } from "../server/spectate.mjs"
import { MAX_BOT_COUNT } from "../server/bots/scale.mjs" // Bifrost fork: the most bots a host may run, 2,000 with the fork (server/fork/roster.mjs maxBots), his 1,000 without.
import { qrLines } from "../server/qr.mjs"
import { lanAddresses, shareFrom, tailscaleName, tailscaleServeArgs } from "../server/sharing.mjs"

const root = path.resolve(import.meta.dirname, "..")
const args = process.argv.slice(2)
const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
// How friends reach this host (server/sharing.mjs). `--share` alone is the Cloudflare link it always was.
const sharing = shareFrom(args)
if (sharing.problem) {
  console.error(sharing.problem)
  process.exit(1)
}
const share = sharing.mode
const hostDir = path.join(root, "host")
const binary = path.join(hostDir, "bin", process.platform === "win32" ? "bifrost-host.exe" : "bifrost-host")
const version = await readVersion(root)
const preferredPort = 8099
// Bifrost fork: a second world beside the first runs its game server on other ports (BIFROST_LOGIN_PORT and the rest,
// compose.yml). Its bridge lets players reach only those, and the page and the bots find its login server by the
// ?login= in their address (client/session.mjs). Unset, nothing changes.
const gamePorts = [process.env.BIFROST_LOGIN_PORT || "6900", process.env.BIFROST_CHAR_PORT || "6121", process.env.BIFROST_MAP_PORT || "5121"]
const pageQuery = gamePorts.join() === "6900,6121,5121" ? "" : `?login=${gamePorts[0]}`
// While the host runs, where it is and its invite, for the bots and the director (scripts/director.mjs).
const hostFile = path.join(root, ".bifrost", "host.json")

if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: npm start -- [options]

  --assets <folder>      your Ragnarok Online folder (asked once, then remembered)
  --port <number>        local port (default: 8099, or the next free one)
  --admin-port <number>  local-only admin dashboard port (default: 8100, or next free)
  --bots <number>        bot players across Rune-Midgarts (1 to ${MAX_BOT_COUNT}; none by default)
  --helpers <on|off>     turn every Bifrost helper NPC in Prontera on or off (off by default; remembered,
                         and the admin page's NPCs tab picks them one by one)
  --bg-bots <tier|off>   bot players fill the KVM (Level 80 and up), Tierra Gorge and Flavius queues, with
                         budget, standard or bis gear ("standard" when no tier is given; remembered; off by default)
  --share                also open a public link for friends, through Cloudflare (needs cloudflared)
  --share lan            let friends on the same Wi-Fi or network join; shows the link and a QR code for phones
  --share tailscale      a private link that stays the same, for the people in your tailnet (needs Tailscale)
  --public-url <url>     you run your own tunnel or proxy (playit.gg, ngrok, Caddy, a VPS) and it serves this
                         address; point it at http://127.0.0.1:<port>
  --no-open              do not open the browser
  --check                check this computer, the Ragnarok folder and whether a newer Bifrost is out, then stop
                         without starting anything`)
  process.exit(0)
}

// "--bots" alone means six.
const botArg = flag("--bots")
const botCount = !args.includes("--bots") ? 0 : botArg && !botArg.startsWith("--") ? Number(botArg) : 6
if (!Number.isInteger(botCount) || botCount < 0 || botCount > MAX_BOT_COUNT) {
  console.error(`--bots takes a number of bot players from 1 to ${MAX_BOT_COUNT}, for example: npm start -- --bots 1000`)
  process.exit(1)
}

// "--helpers" alone means on. The choice is saved with the admin page's settings, so it lasts until changed.
const helpersArg = flag("--helpers")
const helpers = !args.includes("--helpers") ? undefined : !helpersArg || helpersArg.startsWith("--") ? "on" : helpersArg.toLowerCase()
if (helpers !== undefined && helpers !== "on" && helpers !== "off") {
  console.error("--helpers takes on or off, for example: npm start -- --helpers on")
  process.exit(1)
}

// "--bg-bots" alone means standard gear; the choice is saved with the admin page's settings.
const bgBotsArg = flag("--bg-bots")
const bgBots = !args.includes("--bg-bots") ? undefined : !bgBotsArg || bgBotsArg.startsWith("--") ? "standard" : bgBotsArg.toLowerCase()
if (bgBots !== undefined && bgBots !== "off" && !battlegroundTiers.includes(bgBots)) {
  console.error(`--bg-bots takes ${battlegroundTiers.join(", ")} or off, for example: npm start -- --bg-bots standard`)
  process.exit(1)
}

function run(command, commandArgs, cwd = root) {
  const result = spawnSync(command, commandArgs, { cwd, stdio: "inherit" })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}.`)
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

const step = (number, text) => console.log(`\n[${number}/5] ${text}`)

// Folder from --assets, the environment, the saved settings, auto-detection, or (when someone is there to answer)
// a folder window or a question in the terminal. Returns { folder } or { problem }.
async function chooseGameFolder({ interactive = true } = {}) {
  const saved = (await readConfig(root)).assets
  let folder = flag("--assets") ?? process.env.BIFROST_GAME_ASSETS ?? saved
  if (!folder || folder.startsWith("--")) {
    folder = undefined
    const detected = await findGameFolders()
    if (detected.length === 1) {
      folder = detected[0]
      if (interactive) console.log(`  Found Ragnarok Online automatically: ${folder}`)
    } else if (interactive) {
      if (!detected.length && process.stdin.isTTY) {
        console.log("  Could not find Ragnarok Online. Choose its folder in the window that opens, or close it to type the path here.")
        folder = pickFolderInWindow()
      }
      folder ??= await askForGameFolder({ suggestions: detected })
    }
  }
  if (!folder) {
    return { problem: "Tell Bifrost where Ragnarok Online is: npm start -- --assets <folder>. The folder is the one that contains an unencrypted data.grf, and it is remembered after the first time. Bifrost does not include the game's files; they come from your own Ragnarok Online client." }
  }
  folder = await gameFolderFrom(folder)
  const result = await checkGameFolder(folder)
  return result.ok ? { folder } : { problem: result.problem }
}

// Everything the host needs before Docker starts, as { ok, label, problem } rows: npm start stops on the
// failed ones and --check prints them all.
function machineChecks() {
  const rows = []
  const add = (ok, label, problem) => rows.push({ ok, label, problem })
  add(nodeVersionOk(), `Node.js ${process.versions.node}`, `Node ${minimumNode.join(".")} or newer is required and this is ${process.versions.node}. Install a current version from https://nodejs.org.`)
  const docker = hasCommand("docker")
  add(docker, "Docker", "Docker is not installed. Install Docker Engine or Docker Desktop, then run npm start again.")
  if (docker) add(hasCommand("docker", ["compose", "version"]), "Docker Compose v2", "Docker Compose v2 is not installed. Install the Docker Compose plugin, then run npm start again.")
  if (share === "tailscale") add(hasCommand("tailscale", ["version"]), "Tailscale, for --share tailscale", "--share tailscale needs Tailscale. Install it from https://tailscale.com/download, sign in, or leave --share out.")
  if (share === "cloudflare") add(hasCommand("cloudflared"), "cloudflared, for --share", "--share needs cloudflared. Install it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ or leave --share out.")
  return rows
}

const hasGo = () => hasCommand("go", ["version"])

// npm start -- --check: every check at once, and nothing started.
async function check() {
  const update = updateStatus({ current: version })
  const rows = machineChecks()
  rows.push(await bridgeCheck({ hostDir, binary, version, hasGo }))
  if (rows.find(row => row.label === "Docker")?.ok) {
    const running = dockerIsRunning()
    rows.push({ ok: running, label: "Docker is running and this user can use it",
      problem: dockerAccessDenied() ? dockerAccessProblem : "Docker is not running. Start it (on Linux: sudo systemctl start docker, on Windows and macOS: open Docker Desktop)." })
  }
  const game = await chooseGameFolder({ interactive: false })
  rows.push({ ok: Boolean(game.folder), label: game.folder ? `Ragnarok Online folder: ${game.folder}` : "Ragnarok Online folder", problem: game.problem })
  console.log(`Bifrost v${version} check\n`)
  for (const row of rows) console.log(`  ${row.ok ? "✓" : "✗"} ${row.label}`)
  for (const port of [preferredPort, preferredPort + 1]) {
    const free = (await findFreePort(port, { tries: 1 }).catch(() => undefined)) === port
    console.log(`  ${free ? "✓" : "•"} Port ${port} ${free ? "is free" : "is in use; Bifrost will take the next free one"}`)
  }
  // A newer release is news, not a problem: this copy still runs.
  const { checked, newer, label } = await update
  console.log(`  ${checked && !newer ? "✓" : "•"} ${label}`)
  const problems = rows.filter(row => !row.ok).map(row => row.problem)
  console.log(problems.length ? `\n${describeProblems(problems)}` : "\nEverything Bifrost needs is here. Start it with ./start.sh (or npm start).")
  process.exitCode = problems.length ? 1 : 0
}

async function start() {
  console.log(`Bifrost v${version}`)
  // Looked up while everything starts, and told once the links are printed; it never holds the start up.
  const update = updateStatus({ current: version })
  step(1, "Checking this computer")
  const problems = machineChecks().filter(row => !row.ok).map(row => row.problem)
  // The bridge is downloaded or built in step 3; here only rule out a computer that can get it neither way.
  if (!platformKey() && !hasGo() && !existsSync(binary)) problems.push(noBridgeProblem)
  const { folder: game, problem } = await chooseGameFolder()
  if (problem) problems.push(problem)
  if (problems.length) {
    console.error(`\n${describeProblems(problems)}`)
    process.exitCode = 1
    return
  }
  if (game !== (await readConfig(root)).assets) await saveConfig(root, { assets: game })
  console.log(`  Ragnarok Online folder: ${game}`)

  step(2, "Starting Docker")
  const dockerProblem = await ensureDocker()
  if (dockerProblem) {
    console.error(`\n${describeProblems([dockerProblem])}`)
    process.exitCode = 1
    return
  }

  const preferences = createPlayerPreferences({ root })
  const world = createWorldService({ root, preferences })
  await import("../server/fork/admin/talk-actions.mjs").then(fork => fork.withTownTalk(world, { root, log: console.log })).catch(error => console.warn(`The Town talk page is off: ${error?.message ?? error}`)) // Bifrost fork: the Town talk page's actions (spec 01) wrap world.admin; world.handle, which serves players, is left alone.
  await world.prepare()
  step(3, "Starting the game server")
  // The bridge from the release that matches host/, or built with Go when there is none (server/bridge.mjs).
  const bridgeLog = message => console.log(`  ${message}`)
  const bridgeHow = await prepareBridge({ hostDir, binary, version, hasGo, log: bridgeLog })
  if (bridgeHow === "downloaded" || bridgeHow === "built") console.log(`  Bridge ${bridgeHow}: ${path.relative(root, binary)}`)
  // Download the images CI built from this exact rathena/ source, or build them here when that is not possible.
  const source = await sourceFingerprint(path.join(root, "rathena"))
  const images = prepareImages({ source, log: message => console.log(`  ${message}`) })
  if (images === "build") {
    const built = spawnSync("docker", ["image", "inspect", "bifrost-game"], { stdio: "ignore" }).status === 0
    if (!built) console.log("  First start: building the game server from source. This takes about 5 to 10 minutes and only happens once.")
    process.env.BIFROST_SOURCE = source
    run("docker", ["compose", ...(built ? ["--progress", "quiet"] : []), "build"])
  }
  // The look patches' costumes (npm run patch) go to the game server through its mounted import; written before it
  // starts, and a server already running restarts below when they changed.
  const patchItems = await writeServerItems({ root, taken: await takenItemIds(root), log: message => console.warn(`  ${message}`) })
  run("docker", ["compose", "up", "-d", "--wait", "--wait-timeout", "180"])
  if (await syncServerItems({ root })) {
    console.log(`  Loaded ${patchItems.length} costumes from look patches and restarted the game server.`)
    run("docker", ["compose", "up", "-d", "--wait", "--wait-timeout", "120"])
  }
  if (bgBots) {
    const saved = await readSavedRates(root)
    await saveRates(root, { ...saved, battlegroundBots: bgBots !== "off", battlegroundTier: bgBots === "off" ? saved.battlegroundTier : bgBots })
    console.log(`  Battleground bots: ${bgBots}. Change it in the admin page's NPCs tab.`)
  }
  if (helpers) {
    await saveRates(root, { ...(await readSavedRates(root)), npcs: helpers === "on" ? allNpcs : defaultNpcs })
    console.log(`  Helper NPCs: ${helpers}. Pick them one by one in the admin page's NPCs tab.`)
  }
  const synced = await syncRatesToContainer({ root, projectDir: root })
  if (synced.changed) {
    console.log("  Applied saved server rates and restarted the game server.")
    run("docker", ["compose", "up", "-d", "--wait", "--wait-timeout", "120"])
  }

  step(4, "Reading the game files and preparing the English text")
  // The look patches (npm run patch) add their headgear and garment looks after the install's own.
  const assets = await withPatches(await openAssets(game, { log: message => message.startsWith("Skipped") && console.log(`  ${message}`) }), (await listPatches(root)).map(patch => patch.folder))
  startupArchives = assets
  const localeDir = path.join(root, ".bifrost", "locale", "en")
  await world.activate()
  const rathena = await fetchRathenaData({ cacheDir: path.join(root, ".bifrost", "rathena"), projectDir: root })
  if (!(await localeIsCurrent({ assets, rathenaDir: rathena, outDir: localeDir }))) {
    console.log("  Building the English text tables (a few seconds)…")
    await buildLocale({ assets, rathenaDir: rathena, outDir: localeDir })
  }

  step(5, "Opening the doors")
  const requested = flag("--port")
  const port = requested ? Number(requested) : await findFreePort(preferredPort)
  if (requested && (await findFreePort(port, { tries: 1 }).catch(() => undefined)) === undefined) {
    throw new Error(`Port ${port} is busy. Pick another with --port, or leave it out and Bifrost will choose one.`)
  }
  if (!requested && port !== preferredPort) console.log(`  Port ${preferredPort} is busy, using ${port} instead.`)

  const token = randomBytes(16).toString("hex")
  // The game server's own walkable cells, so that the client plans walks on the map the server walks on.
  const mapCache = await openMapCache([path.join(root,".bifrost/world/runtime/map_cache.dat"), ...["db/import/map_cache.dat", "db/pre-re/map_cache.dat", "db/map_cache.dat"].map(file => path.join(rathena, file))])
  // Sharper map textures, where the host has made some (npm run upscale).
  const hd = await openHd(hdFolder(root))
  if (hd.count) console.log(`  Sharper map textures: ${hd.count}`)
  let bridgeAddress
  let stopping = false
  // The battleground bots run in a process of their own, which follows the saved settings: the admin page's and
  // the Battlegrounds window's (server/battleground-crew.mjs).
  const battlegroundCrew = createBattlegroundCrew({
    root,
    start: tier => {
      if (!bridgeAddress || stopping) return undefined
      console.log(`\nBattleground bots are taking turns in the KVM, Tierra Gorge and Flavius queues with ${tier} gear.`)
      const crew = spawn(process.execPath, [path.join(root, "scripts", "bots.mjs"), "--battleground", tier], {
        cwd: root, stdio: ["ignore", "inherit", "inherit", "ipc"],
        env: { ...process.env, BIFROST_URL: bridgeAddress.url, BIFROST_TOKEN: bridgeAddress.token, BIFROST_PARENT: String(process.pid) },
      })
      crew.on("exit", code => {
        if (!stopping && code) console.warn(`The battleground bots stopped (status ${code}).`)
      })
      return crew
    },
  })
  // Spectator links: a hidden camera per viewer, signed in once the bridge is up.
  const spectate = createSpectateHub({ root, log: console.warn })
  const web = await startWeb({
    assets, client: path.join(root, "client"), locale: path.dirname(localeDir), token, cells: async name => await customMapCells(root,name) ?? mapCache.cells(name), hd,
    preferences, world, battleground: battlegroundCrew, spectate, log: console.warn,
  })
  const requestedAdmin = flag("--admin-port")
  const adminPort = requestedAdmin ? Number(requestedAdmin) : await findFreePort(8100, { exclude: [port] })
  if (adminPort === port) throw new Error(`Admin port ${adminPort} cannot be the same as game port ${port}.`)
  const admin = await startAdmin({ root, projectDir: root, port: adminPort, log: console.warn, onSettings: battlegroundCrew.sync, woe: spectate.woe, world })
  const maxSessions = Math.max(1300, botCount + 256)
  // On a LAN share the bridge listens on every interface; otherwise only this computer and its tunnel reach it.
  // A page served from another address (a self-run tunnel) must be named to the bridge to open a game session.
  const bridgeArgs = ["-listen", `${share === "lan" ? "0.0.0.0" : "127.0.0.1"}:${port}`, "-token", token, "-max-sessions", String(maxSessions), "-web-upstream", `127.0.0.1:${web.address().port}`]
  if (sharing.publicUrl) bridgeArgs.push("-origin", new URL(sharing.publicUrl).host)
  if (pageQuery) bridgeArgs.push("-allow", gamePorts.map(port => `127.0.0.1:${port}`).join(",")) // Bifrost fork: see gamePorts.
  const bridge = spawn(binary, bridgeArgs, {
    cwd: root, stdio: ["ignore", "pipe", "inherit"],
  })
  let tunnel
  let bots
  let ratesWatch
  const stop = () => {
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
    console.log("\nBifrost stopped. The game server keeps running in Docker; stop it with: docker compose down")
  }
  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)
  // stop() closes the archives from here on.
  startupArchives = undefined
  bridge.on("error", error => {
    console.error(error.message)
    process.exitCode = 1
    stop()
  })
  bridge.on("exit", code => {
    if (!stopping && code !== 0) process.exitCode = code ?? 1
    stop()
  })
  readLine(bridge.stdout, /^listening (\S+) token (\S+)$/, ([, listening, bridgeToken]) => {
    // Listening on every interface (reported as 0.0.0.0, or [::] where IPv6 is on), the bridge is still reached
    // from this computer at 127.0.0.1.
    const address = listening.replace(/^(0\.0\.0\.0|\[::\]):/, "127.0.0.1:")
    const invite = new URLSearchParams({ invite: bridgeToken })
    const local = `http://${address}/${pageQuery}#${invite}`
    let publicURL
    const printLinks = () => {
      const lines = [
        "",
        `  Play here:   ${local}`,
        `  Admin panel: ${admin.url}  (local host only — never shared)`,
      ]
      if (publicURL) lines.push(`  Friends:     ${publicURL}/#${invite}`)
      console.log(`${lines.join("\n")}\n`)
    }
    const url = `http://${address}/${pageQuery}`
    const writeHostInfo = () => {
      const info = {
        url, token: bridgeToken, invite: local, admin: admin.url,
        ...(publicURL ? { friends: `${publicURL}/#${invite}` } : {}),
        pid: process.pid,
      }
      return mkdir(path.dirname(hostFile), { recursive: true })
        .then(() => writeFile(hostFile, `${JSON.stringify(info, null, 2)}\n`))
        .catch(error => console.warn(`Could not write ${hostFile}: ${error.message}`))
    }
    console.log(`
Bifrost is ready.

  Play here:   ${local}
  Admin panel: ${admin.url}  (local host only — never shared)

Everyone signs up on the sign-in screen by choosing "Create an account". Press Ctrl+C here to stop.`)
    update.then(({ newer, label }) => newer && console.log(`\n${label}`))
    writeHostInfo()
    bridgeAddress = { url, token: bridgeToken }
    spectate.connect(bridgeAddress)
    readSavedRates(root).then(battlegroundCrew.sync).catch(error => console.warn(error.message))
    // Also watch .bifrost/admin-rates.json so settings saved by a standalone admin process sync battleground bots too.
    const adminRatesPath = path.join(root, ".bifrost", "admin-rates.json")
    let lastRatesMtime = 0
    ratesWatch = setInterval(async () => {
      if (stopping) return
      const info = await stat(adminRatesPath).catch(() => undefined)
      if (!info || info.mtimeMs === lastRatesMtime) return
      lastRatesMtime = info.mtimeMs
      readSavedRates(root).then(battlegroundCrew.sync).catch(error => console.warn(error.message))
    }, 2000)
    ratesWatch.unref?.()
    if (botCount > 0) {
      console.log(`\nSigning in ${botCount} bot players. The first start makes their characters, which takes a little longer.`)
      bots = spawn(process.execPath, [path.join(root, "scripts", "bots.mjs")], {
        cwd: root, stdio: ["ignore", "pipe", "inherit"],
        env: { ...process.env, BIFROST_URL: url, BIFROST_TOKEN: bridgeToken, BIFROST_BOTS: String(botCount), BIFROST_PARENT: String(process.pid) },
      })
      bots.stdout.pipe(process.stdout)
      let linksReprinted = false
      readLine(bots.stdout, /bots are playing across/, () => {
        if (linksReprinted) return
        linksReprinted = true
        printLinks()
      })
      bots.on("exit", code => {
        if (!stopping && code) console.warn(`The bot players stopped (status ${code}).`)
      })
    }
    if (!args.includes("--no-open") && openBrowser(local)) console.log("\nOpening your browser…")
    const friendsAt = (url, note) => {
      publicURL = url
      writeHostInfo()
      console.log(`\n  Friends:     ${url}/#${invite}\n\n${note}`)
    }
    if (sharing.publicUrl) {
      friendsAt(sharing.publicUrl, `Point your tunnel or proxy at http://${address} and send friends that link. It stops working when you stop Bifrost.`)
      return
    }
    if (share === "lan") {
      const hosts = lanAddresses()
      if (!hosts.length) {
        console.log("\nThis computer has no local network address to share. Connect it to the Wi-Fi or network your friends use.")
        return
      }
      const [first, ...others] = hosts.map(host => `http://${host}:${port}`)
      friendsAt(first, "Friends on the same Wi-Fi or network open that link, or scan this with a phone:")
      console.log(`\n${qrLines(`${first}/#${invite}`).join("\n")}\n`)
      if (others.length) console.log(`If that address does not work for someone, try: ${others.map(url => `${url}/#${invite}`).join("  ")}`)
      console.log("If nobody can connect, allow Bifrost through this computer's firewall on port " + port + ".")
      return
    }
    if (share === "tailscale") {
      const tailnet = tailscaleName()
      if (tailnet.problem) {
        console.error(`\n${tailnet.problem}`)
        return
      }
      // In the foreground, so the serve ends with Bifrost and nothing stays in the host's Tailscale settings.
      tunnel = spawn("tailscale", tailscaleServeArgs(port), { cwd: root, stdio: ["ignore", "pipe", "pipe"] })
      // The first time, Tailscale asks the tailnet's owner to allow Serve and prints where; pass that on.
      const pass = text => { for (const line of String(text).split(/\r?\n/)) if (/https:\/\/login\.tailscale\.com|enable|error/i.test(line)) console.log(`  tailscale: ${line.trim()}`) }
      tunnel.stdout.on("data", pass)
      tunnel.stderr.on("data", pass)
      friendsAt(`https://${tailnet.name}`, "Only people in your tailnet can open it, and it stays the same every time you start Bifrost.")
    } else if (!share) {
      console.log("\nTo let friends join, stop and run again with --share (a Cloudflare link), --share lan (same Wi-Fi) or --share tailscale.")
      return
    } else {
      tunnel = spawn("cloudflared", ["tunnel", "--url", `http://${address}`], {
        cwd: root, stdio: ["ignore", "pipe", "pipe"],
      })
      const report = ([url]) => {
        if (publicURL) return
        publicURL = url
        writeHostInfo()
        console.log(`\n  Friends:     ${url}/#${invite}\n\nSend them that link. It stops working when you stop Bifrost.`)
      }
      const quickURL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
      readLine(tunnel.stdout, quickURL, report)
      readLine(tunnel.stderr, quickURL, report)
    }
    tunnel.on("error", error => {
      console.error(error.message)
      process.exitCode = 1
      stop()
    })
    tunnel.on("exit", code => {
      if (stopping) return
      console.error("The share tunnel closed.")
      process.exitCode = code || 1
      stop()
    })
  })
}

// The game archives start() has opened but not yet handed to its stop(), for the error path below.
let startupArchives

try {
  await (args.includes("--check") ? check() : start())
} catch (error) {
  console.error(`\n${error.message}`)
  process.exitCode = 1
  // Node 26 ends the process with ERR_INVALID_STATE when a FileHandle is left to garbage collection, which would
  // print over the error above, so the game archives a failed start opened are closed here.
  await startupArchives?.close().catch(() => {})
}
