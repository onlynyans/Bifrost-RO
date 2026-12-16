// @ts-check
// The test world's owner mode: the stand-in for the owner's bridge (addons/atelier/scripts/test-world.mjs start --owner).
// owner-guard.mjs runs it in place of his launcher's spawn of host/bin/bifrost-host, with the same arguments.
//
// His bridge itself runs in a container that shares the test game server's network (the override's `bridge`
// service), built from his host/ source: there 127.0.0.1:6900, which his client always dials, is his own rAthena and
// not the host's world. The container listens on 16900, published on 127.0.0.1. This stand-in listens where his
// launcher asked (127.0.0.1:18099), passes the TCP through to 16900, and tells his launcher the bridge's
// "listening … token …" line with that address, so his invite, his bots and his spectate hub all use it. It listens
// itself, rather than the game container publishing 18099, because his launcher checks that its --port is free after
// `docker compose up`.
//
// When his admin page restarts the game container (saving rates), the bridge container loses that network; this
// runs it again. It ends when his launcher does. It runs under the guard too, so its Docker calls are checked.
import { execFile, spawn, spawnSync } from "node:child_process"
import { rmSync, writeFileSync } from "node:fs"
import net from "node:net"
import { promisify } from "node:util"
import { bridgeContainer, containerBridgeArgs, listeningLine, ownerFiles, ownerPorts, ownerProject, refusalStatus, standInArgs } from "./owner-mode.mjs"

const run = promisify(execFile)
const say = (/** @type {string} */ text) => process.stderr.write(`[owner bridge] ${text}\n`)

let parsed
try {
  parsed = standInArgs(process.argv.slice(2))
} catch (error) {
  say(`Refused: ${/** @type {Error} */ (error).message}`)
  process.exit(refusalStatus)
}
const compose = ["compose", "--project-name", ownerProject]
const parent = process.ppid
/** @type {any} */
let bridge
let stopping = false
let announced = false
let gameStarted = ""

function startBridge() {
  if (stopping) return
  spawnSync("docker", ["rm", "-f", bridgeContainer], { stdio: "ignore", windowsHide: true })
  const args = [...compose, "run", "--rm", "-T", "--no-deps", "--name", bridgeContainer, "-e", `OWNER_WEB_PORT=${parsed.webPort}`, "bridge", ...containerBridgeArgs(parsed)]
  bridge = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
  let pending = ""
  bridge.stdout.setEncoding("utf8")
  bridge.stdout.on("data", (/** @type {string} */ chunk) => {
    const lines = (pending + chunk).split(/\r?\n/)
    pending = lines.pop() ?? ""
    for (const line of lines) {
      const told = listeningLine(line, parsed.listenPort)
      if (told && !announced) {
        announced = true
        process.stdout.write(`${told}\n`)
      } else if (!told && line.trim()) say(line)
    }
  })
  bridge.stderr?.pipe(process.stderr)
  bridge.once("exit", (/** @type {number | null} */ code) => {
    bridge = undefined
    if (stopping) return
    say(`His bridge's container ended (status ${code}); starting it again in 3 seconds.`)
    setTimeout(startBridge, 3000)
  })
}

const proxy = net.createServer(socket => {
  const upstream = net.connect({ host: "127.0.0.1", port: ownerPorts.bridge })
  const end = () => {
    socket.destroy()
    upstream.destroy()
  }
  socket.pipe(upstream).pipe(socket)
  for (const side of [socket, upstream]) {
    side.once("error", end)
    side.once("close", end)
  }
})
proxy.once("error", error => {
  say(`Could not listen on 127.0.0.1:${parsed.listenPort}: ${error.message}`)
  finish(1)
})
const stateFile = ownerFiles(process.env.BIFROST_OWNER_CHECKOUT ?? ".").standIn
proxy.listen({ host: "127.0.0.1", port: parsed.listenPort, exclusive: true }, () => {
  writeFileSync(stateFile, `${JSON.stringify({ pid: process.pid, port: parsed.listenPort })}\n`)
  startBridge()
})

// The game container's start time; a new one means it restarted and took the bridge's network with it.
let watching = false
/** @type {any} */
const watcher = setInterval(async () => {
  if (watching || stopping) return
  watching = true
  try {
    const id = (await run("docker", [...compose, "ps", "-q", "game"], { windowsHide: true })).stdout.trim().split(/\r?\n/)[0]
    const started = id ? (await run("docker", ["inspect", "--format", "{{.State.StartedAt}}", id], { windowsHide: true })).stdout.trim() : ""
    if (gameStarted && started && started !== gameStarted) {
      say("The game server restarted; starting his bridge again in its new network.")
      bridge?.kill()
    }
    if (started) gameStarted = started
  } catch {}
  watching = false
}, 3000)
watcher.unref()

// His launcher ends the bridge when it stops; on Windows that ends this process without a signal, and the test
// world's stop takes the container down. Here, when his launcher is gone, so is the stand-in.
setInterval(() => {
  try {
    process.kill(parent, 0)
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EPERM") finish(0)
  }
}, 2000)

function finish(/** @type {number} */ code) {
  stopping = true
  bridge?.kill()
  spawnSync("docker", ["rm", "-f", bridgeContainer], { stdio: "ignore", windowsHide: true })
  rmSync(stateFile, { force: true })
  process.exit(code)
}
process.once("SIGINT", () => finish(0))
process.once("SIGTERM", () => finish(0))
