// @ts-check
// Atelier, the Population Engine tuner (the host's request, 2026-12-13): a few safe settings for the mod's
// shells, shown on the admin page's Population Engine page (population.html). The mod itself has no web panel; its
// knobs are a battle config file and YAML. These seven are the ones a host needs, each checked before it is kept:
// how many shells, whether shells open shops and how many, the shops' prices and stock, whether dungeon shops sell
// equipment, and whether shells chat.
//
// They are kept in .bifrost/population.json and written into the game container as key=value lines in
// /rathena/conf/import/bifrost_population.conf, which rathena/addons/population-engine/start.sh reads at every start
// (it checks each value again and keeps its default for anything wrong). So a change needs a game server restart,
// which signs out everyone online; the page says so on its button. At each host start, syncPopulation writes the
// file again when the container's copy differs (a new container has none), restarting the game server only then.
//
// Like the Town talk page's actions (talk-actions.mjs), these answer POSTs to /api/world whose action begins with
// "population." and leave every other call to the upstream's world.admin.
import { spawnSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

/** Every action of the page begins with this. */
export const prefix = "population."

/** The settings, their limits and Bifrost's defaults (start.sh holds the same defaults). */
export const fields = Object.freeze({
  count: { kind: "number", min: 1, max: 30000, fallback: 2000, label: "Shells at most" },
  shops: { kind: "switch", fallback: true, label: "Shells open shops" },
  shopCount: { kind: "number", min: 1, max: 60, fallback: 18, label: "Number of shops" },
  pricePercent: { kind: "number", min: 50, max: 1000, fallback: 200, label: "Shop prices, % of the item's NPC sell price" },
  stockMax: { kind: "number", min: 1, max: 30000, fallback: 50, label: "Most of one item in a shop" },
  dungeonGear: { kind: "switch", fallback: false, label: "Dungeon shops sell equipment" },
  chatter: { kind: "switch", fallback: true, label: "Shells chat" },
})

/** The file keys start.sh reads, for each setting. */
const fileKeys = Object.freeze({ count: "count", shops: "shops", shopCount: "shop_count", pricePercent: "price_percent", stockMax: "stock_max", dungeonGear: "dungeon_gear", chatter: "chatter" })

export const defaults = Object.freeze(Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.fallback])))

const settingsFile = (/** @type {string} */ root) => path.join(root, ".bifrost", "population.json")
const containerFile = "/rathena/conf/import/bifrost_population.conf"
const builtMarker = "/rathena/conf/population_engine/start.sh"

class Refusal extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

/**
 * Checks settings: only known keys, each within its limits. Returns the full set (defaults for what is missing) and
 * every problem, so one bad value refuses the whole save with all its reasons.
 * @param {unknown} input
 */
export function checkSettings(input) {
  /** @type {Record<string, number | boolean>} */
  const settings = { ...defaults }
  /** @type {string[]} */
  const problems = []
  if (!input || typeof input !== "object" || Array.isArray(input)) return { settings, problems: ["settings: an object of named values"] }
  for (const [key, value] of Object.entries(input)) {
    const field = fields[/** @type {keyof typeof fields} */ (key)]
    if (!field) { problems.push(`${key}: not a setting`); continue }
    if (field.kind === "switch") {
      if (typeof value !== "boolean") problems.push(`${field.label}: on or off`)
      else settings[key] = value
    } else if (!Number.isInteger(value) || /** @type {number} */ (value) < /** @type {any} */ (field).min || /** @type {number} */ (value) > /** @type {any} */ (field).max) {
      problems.push(`${field.label}: a whole number from ${/** @type {any} */ (field).min} to ${/** @type {any} */ (field).max}`)
    } else settings[key] = /** @type {number} */ (value)
  }
  return { settings, problems }
}

/** The key=value lines start.sh reads. */
export function formatConf(/** @type {Record<string, number | boolean>} */ settings) {
  const lines = Object.entries(fileKeys).map(([key, fileKey]) => {
    const value = settings[key]
    return `${fileKey}=${typeof value === "boolean" ? (value ? "on" : "off") : value}`
  })
  return `# Written by the admin page's Population Engine page (addons/population-engine/admin/population-actions.mjs).\n${lines.join("\n")}\n`
}

/** The saved settings, or the defaults when there are none or the file is unreadable. */
export async function readSettings(/** @type {string} */ root) {
  try {
    return checkSettings(JSON.parse(await readFile(settingsFile(root), "utf8"))).settings
  } catch {
    return { ...defaults }
  }
}

/**
 * Docker commands for the world in `root` (Compose finds its project from the environment and the checkout's .env, as
 * every other docker compose call of the launcher does). Injected in tests.
 * @param {string} root
 */
export function composeRunner(root) {
  return (/** @type {string[]} */ args, /** @type {string} */ input = "") => {
    const run = spawnSync("docker", ["compose", ...args], { cwd: root, encoding: "utf8", input, windowsHide: true })
    return { status: run.status ?? 1, stdout: run.stdout ?? "", stderr: `${run.stderr ?? ""}${run.error?.message ?? ""}` }
  }
}

/**
 * The game container: whether its server was built with the mod, and the settings file it holds now.
 * @param {ReturnType<typeof composeRunner>} compose
 */
function readContainer(compose) {
  const run = compose(["exec", "-T", "game", "sh", "-c", `test -f ${builtMarker} && echo built; echo ---; cat ${containerFile} 2>/dev/null`])
  if (run.status !== 0 && !run.stdout.includes("---")) return { reachable: false, built: false, conf: "" }
  const [head, conf = ""] = run.stdout.split("---\n")
  return { reachable: true, built: head.includes("built"), conf }
}

/** Writes the file into the container and restarts the game server. */
function applyToContainer(/** @type {ReturnType<typeof composeRunner>} */ compose, /** @type {string} */ conf) {
  const write = compose(["exec", "-T", "game", "sh", "-c", `mkdir -p /rathena/conf/import && cat > ${containerFile}`], conf)
  if (write.status !== 0) throw new Refusal(`Could not write the settings into the game container: ${write.stderr.trim() || "docker failed"}`, 503)
  const restart = compose(["restart", "game"])
  if (restart.status !== 0) throw new Refusal(`The settings are written, but the game server did not restart: ${restart.stderr.trim() || "docker failed"}`, 503)
}

/**
 * At a host start: puts the saved settings into the game container when its copy differs and the server was built
 * with the mod, restarting the game server only then. Hosts that never saved settings change nothing.
 * @param {{ root: string, compose?: ReturnType<typeof composeRunner>, log?: (line: string) => void }} options
 */
export async function syncPopulation({ root, compose = composeRunner(root), log = () => {} }) {
  let saved
  try { saved = JSON.parse(await readFile(settingsFile(root), "utf8")) } catch { return { changed: false } }
  const container = readContainer(compose)
  if (!container.built) return { changed: false }
  const conf = formatConf(checkSettings(saved).settings)
  if (container.conf === conf) return { changed: false }
  applyToContainer(compose, conf)
  log("  Applied the saved Population Engine settings and restarted the game server.")
  return { changed: true }
}

/**
 * The page's actions.
 * @param {string} root
 * @param {{ compose?: ReturnType<typeof composeRunner> }} [options]
 */
export function createPopulationActions(root, { compose = composeRunner(root) } = {}) {
  return {
    /** @param {Record<string, unknown>} input */
    async run(input) {
      if (input.action === "population.status") {
        const container = readContainer(compose)
        return { built: container.built, reachable: container.reachable, settings: await readSettings(root), defaults, fields }
      }
      if (input.action === "population.save") {
        const { settings, problems } = checkSettings(input.settings)
        if (problems.length) throw new Refusal(problems.join("; "))
        const container = readContainer(compose)
        if (!container.built) throw new Refusal("This game server was built without the Population Engine. Set BIFROST_POPULATION=on and start the host again to build it in.", 409)
        await mkdir(path.dirname(settingsFile(root)), { recursive: true })
        await writeFile(settingsFile(root), `${JSON.stringify(settings, null, 2)}\n`)
        applyToContainer(compose, formatConf(settings))
        return { saved: settings, restarted: true }
      }
      throw new Refusal(`${String(input.action)}: not an action of the Population Engine page`)
    },
  }
}

/**
 * Wraps world.admin so the page's actions are answered here and everything else goes to the upstream's function.
 * @param {{ admin: (method: string, input: unknown) => unknown }} world
 * @param {{ root: string, log?: (line: string) => void, compose?: ReturnType<typeof composeRunner> }} options
 */
export function withPopulation(world, { root, log, compose }) {
  const his = world.admin
  if (typeof his !== "function") throw new Error("world.admin is no longer the admin's way in")
  const actions = createPopulationActions(root, { compose })
  world.admin = (method, input) => {
    const ours = method === "POST" && !!input && typeof input === "object" && typeof (/** @type {{ action?: unknown }} */ (input).action) === "string" && /** @type {{ action: string }} */ (input).action.startsWith(prefix)
    return ours ? actions.run(/** @type {Record<string, unknown>} */ (input)) : his.call(world, method, input)
  }
  log?.("  Population Engine tuner: the admin page's Population Engine link.")
  return world
}
