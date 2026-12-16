// Bot players for a running Bifrost host (see server/bots.mjs).
//
//   npm start -- --bots 8          the host starts them with itself
//   npm run bots -- --count 8      adds them to a host that is already running
//   npm run bots -- --battleground standard
//                                  battleground bots (Bifrost's own): a roster of 48 that takes turns in the
//                                  KVM (Level 80 and up), Tierra Gorge and Flavius queues, one short of a match
//                                  in each, so one player joining starts it (server/bots/battle.mjs); the gear
//                                  is budget, standard or bis (server/bots/builds.mjs, gearForTier)
//
// They join through the host's bridge with its invite, read from the environment (BIFROST_URL and
// BIFROST_TOKEN, which `npm start` sets) or from .bifrost/host.json, which a running host writes.
import { customMapCells } from "../server/world/maps.mjs"
import { spawnSync } from "node:child_process"
import { appendFileSync, mkdirSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { runBots } from "../server/bots.mjs"
import { inMatch } from "../server/bots/battle.mjs"
import { battlegroundRosterSize, gearTiers } from "../server/bots/builds.mjs"
import { MAX_BOT_COUNT } from "../server/bots/scale.mjs" // Atelier: the most bots a host may run, 2,000 with the fork (addons/atelier/server/roster.mjs maxBots), his 1,000 without.
import { openMapCache } from "../server/mapcache.mjs"

const root = path.resolve(import.meta.dirname, "..")
const args = process.argv.slice(2)
const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const battleground = args.includes("--battleground")
const log = message => console.log(`[${battleground ? "battleground bots" : "bots"}] ${message}`)

// Persist unexpected crashes to .bifrost/bots-error.log as well as stderr so bot exits are never silent.
function recordFatal(label, error) {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
  const entry = `[${new Date().toISOString()}] [${battleground ? "battleground bots" : "bots"}] ${label}: ${detail}\n`
  console.error(entry.trimEnd())
  try {
    mkdirSync(path.join(root, ".bifrost"), { recursive: true })
    appendFileSync(path.join(root, ".bifrost", "bots-error.log"), entry)
  } catch {}
}
process.on("uncaughtException", error => {
  recordFatal("uncaughtException", error)
  process.exit(1)
})
process.on("unhandledRejection", reason => {
  recordFatal("unhandledRejection", reason)
})

function checkMapServerFdLimit(count) {
  if (battleground || count <= 500) return
  try {
    const out = spawnSync("docker", [
      "compose", "exec", "-T", "game", "sh", "-c",
      'PID=$(pidof map-server 2>/dev/null | awk "{print \\$1}"); [ -n "$PID" ] && grep "Max open files" /proc/$PID/limits',
    ], { cwd: root, encoding: "utf8", timeout: 4000, windowsHide: true })
    const match = /Max open files\s+(\d+)/.exec(out.stdout ?? "")
    const softLimit = match ? Number(match[1]) : 0
    if (softLimit > 0 && softLimit < count + 128) {
      log(`Warning: map-server soft FD limit is ${softLimit} (needs >= ${count + 128} for ${count} bots + players). The game image predates the raised connection cap (--with-maxconn in rathena/Dockerfile); rebuild it: docker compose build game && docker compose up -d game`)
    }
  } catch {}
}

async function main() {
  const tierArg = flag("--battleground")
  const tier = (tierArg && !tierArg.startsWith("--") ? tierArg : process.env.BIFROST_BG_TIER ?? "standard").toLowerCase()
  if (battleground && !gearTiers.includes(tier)) throw new Error(`Battleground gear is one of ${gearTiers.join(", ")}: --battleground standard`)
  const count = Number(flag("--count") ?? (battleground ? battlegroundRosterSize : process.env.BIFROST_BOTS ?? 6))
  if (!Number.isInteger(count) || count < 1 || count > MAX_BOT_COUNT) throw new Error(`Give a number of bots from 1 to ${MAX_BOT_COUNT}: --count 1000`) // Atelier: the bot limit.
  checkMapServerFdLimit(count)
  // The host says which gear tier it wants (server/battleground-crew.mjs). Heard from the start, because a player
  // can choose while the bots are still signing in.
  let wanted = tier
  process.on("message", message => {
    if (!gearTiers.includes(message?.tier) || message.tier === wanted) return
    wanted = message.tier
    log(wanted === tier ? `Staying with ${tier} gear.` : `Changing to ${wanted} gear once no bot is in a match.`)
  })
  let url = process.env.BIFROST_URL
  let token = process.env.BIFROST_TOKEN
  if (!url || !token) {
    const host = JSON.parse(await readFile(path.join(root, ".bifrost", "host.json"), "utf8").catch(() => "null"))
    if (!host) throw new Error("No Bifrost host is running. Start one with npm start, or with npm start -- --bots 8.")
    ;({ url, token } = host)
  }
  const rathena = path.join(root, ".bifrost", "rathena")
  const mapCache = await openMapCache(["db/import/map_cache.dat", "db/pre-re/map_cache.dat", "db/map_cache.dat"].map(file => path.join(rathena, file)))
  const crew = await runBots({
    url, token, count, root, log, cells: async name => await customMapCells(root,name) ?? mapCache.cells(name),
    battleground: battleground ? { tier } : undefined,
  })

  const stop = async () => {
    await crew.stop()
    log("The bots have signed out.")
    setTimeout(() => process.exit(0), 300)
  }
  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)
  // Another tier signs the crew out once no bot is in a match, and the host starts the next crew with it.
  const leave = setInterval(() => {
    if (wanted === tier || inMatch(crew.bots)) return
    clearInterval(leave)
    log(`No bot is in a match: signing out to come back with ${wanted} gear.`)
    stop()
  }, 1000)
  // kill -USR2 <pid> prints where every bot is and what it is doing, for finding a stuck one.
  process.on("SIGUSR2", () => {
    for (const bot of crew.bots) {
      const at = bot.position ? `${bot.position.x},${bot.position.y}` : "?"
      log(`${bot.plan.name} (${bot.plan.job}): ${bot.map} ${at}, hp ${bot.hp}/${bot.maxHp}${bot.dead ? ", dead" : ""}${bot.camp ? `, team ${bot.camp}` : ""}${bot.guildId ? `, guild ${bot.guildId}` : ""}${bot.plan.role === "battleground" ? `, queue ${bot.queue}` : ""}${bot.session.idle ? ", signed out" : ""}`)
    }
  })
  // Started by the host: leave with it, even when it did not get the chance to say so.
  const parent = Number(process.env.BIFROST_PARENT)
  if (parent) {
    setInterval(() => {
      try {
        process.kill(parent, 0)
      } catch {
        stop()
      }
    }, 3000).unref()
  }
}

main().catch(error => {
  recordFatal("fatal", error)
  process.exitCode = 1
})
