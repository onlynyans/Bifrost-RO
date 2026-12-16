// Starts everything a Bifrost session needs on the host: the rAthena stack, the English text tables, the
// web server that serves the client and the game's own resources, and the WebSocket bridge in front. The steps
// themselves live in server/host-session.mjs, which the desktop app (launcher/) runs too; this script reads the
// command line, asks for the Ragnarok folder on the terminal, and prints the steps' events.
//
//   npm start                          the first time it asks where Ragnarok Online is, then remembers
//   npm start -- --share               also opens a public link for friends (needs cloudflared)
//   npm start -- --share lan           friends on the same network, with a QR code for phones
//   npm start -- --share tailscale     a private link that stays the same, for your tailnet
//   npm start -- --public-url <url>    behind a tunnel or proxy you run yourself (server/sharing.mjs)
//   npm start -- --port 8200 --no-open
//   npm start -- --bots 8              also signs in eight bot players (scripts/bots.mjs)
//   npm start -- --bg-bots standard    bot players wait in the KVM battleground queue (Bifrost's own)
import path from "node:path"
import { bridgeCheck } from "../server/bridge.mjs"
import { reportUrl } from "../server/error-log.mjs"
import { readVersion, updateStatus } from "../server/releases.mjs"
import { battlegroundTiers } from "../server/admin.mjs"
import {
  bridgeBinary, gameFilesChecks, hasGo, machineChecks, preferredPort, startHost, terminalLines,
} from "../server/host-session.mjs"
import {
  askForGameFolder, checkGameFolder, describeProblems, dockerAccessDenied, dockerAccessProblem, dockerIsRunning,
  findFreePort, findGameFolders, gameFolderFrom, pickFolderInWindow, readConfig,
} from "../server/launcher.mjs"
import { MAX_BOT_COUNT } from "../server/bots/scale.mjs" // Atelier: the most bots a host may run, 2,000 with the fork (addons/atelier/server/roster.mjs maxBots), his 1,000 without.
import { shareFrom } from "../server/sharing.mjs"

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
const binary = bridgeBinary(root)
const version = await readVersion(root)
// The program --share runs: cloudflared on the PATH, or the one BIFROST_CLOUDFLARED names (the desktop app's own).
const cloudflared = process.env.BIFROST_CLOUDFLARED || "cloudflared"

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
                         without starting anything

While Bifrost runs, npm run invite prints its links again.`)
  process.exit(0)
}

// "--bots" alone means six.
const botArg = flag("--bots")
const botCount = !args.includes("--bots") ? 0 : botArg && !botArg.startsWith("--") ? Number(botArg) : 6
if (!Number.isInteger(botCount) || botCount < 0 || botCount > MAX_BOT_COUNT) { // Atelier: the bot limit.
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

// npm start -- --check: every check at once, and nothing started.
async function check() {
  const update = updateStatus({ current: version })
  const rows = machineChecks({ share, cloudflared })
  rows.push(await bridgeCheck({ hostDir, binary, version, hasGo }))
  if (rows.find(row => row.label === "Docker")?.ok) {
    const running = dockerIsRunning()
    rows.push({ ok: running, label: "Docker is running and this user can use it",
      problem: dockerAccessDenied() ? dockerAccessProblem : "Docker is not running. Start it (on Linux: sudo systemctl start docker, on Windows and macOS: open Docker Desktop)." })
  }
  const game = await chooseGameFolder({ interactive: false })
  // Step 4 reads the game files and builds the English text from them; --check tries both, so it does not pass
  // while every start stops there.
  const files = game.folder ? await gameFilesChecks({ root, folder: game.folder }) : { rows: [], notes: [] }
  rows.push({ ok: Boolean(game.folder), label: game.folder ? `Ragnarok Online folder: ${game.folder}` : "Ragnarok Online folder", problem: game.problem })
  rows.push(...files.rows)
  console.log(`Bifrost v${version} check\n`)
  for (const row of rows) console.log(`  ${row.ok ? "✓" : "✗"} ${row.label}`)
  for (const note of files.notes) console.log(`  • ${note}`)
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

// The steps' events as the terminal has always shown them (server/host-session.mjs lists the events).
// .bifrost/error.log (server/error-log.mjs) is named after what went wrong, so it is the last thing a player reads.
let report
const pointToReport = () => {
  if (report?.failed) {
    console.error(`\nTo report this, open ${reportUrl}\nand attach the file ${report.file} (it has the details; invite links and tokens in it are hidden).`)
  }
}
function print(event) {
  if (event.type === "report") {
    report = event
    return
  }
  for (const [method, text] of terminalLines(event)) console[method](text)
  if (event.type === "problems") process.exitCode = 1
  if (event.type === "stopped" && event.code) {
    process.exitCode = event.code
    pointToReport()
  }
}

async function start() {
  const number = name => (flag(name) === undefined ? undefined : Number(flag(name)))
  const host = await startHost({
    root, chooseGameFolder, share, publicUrl: sharing.publicUrl, port: number("--port"), adminPort: number("--admin-port"),
    botCount, helpers, bgBots, open: !args.includes("--no-open"), cloudflared,
  }, print)
  if (!host) {
    pointToReport()
    return
  }
  process.once("SIGINT", host.stop)
  process.once("SIGTERM", host.stop)
}

try {
  await (args.includes("--check") ? check() : start())
} catch (error) {
  console.error(`\n${error.message}`)
  pointToReport()
  process.exitCode = 1
}
