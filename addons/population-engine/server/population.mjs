// @ts-check
// Atelier, the Population Engine add-on's Node side (the host's request, 2026-12-12). The mod itself is C++ in
// the game server (rathena/addons/population-engine): socket-less "shell" players that wander, fight and vend. Two
// things here:
//
// 1. The launcher's switches. BIFROST_POPULATION (on/off) builds the mod in, BIFROST_RULESET (pre-re/re) picks its
//    data layer; both are build arguments (compose.yml), so the game image's label must change with them, or the
//    launcher would take an image built the other way for current (server/images.mjs). They are read where Compose
//    reads them: the environment first, then the checkout's .env.
// 2. Telling Bifrost's bots that shells are not humans. The bots know each other by name only (`names`, the roster's
//    names, in bots.mjs), and a player unit with another name counts as a human everywhere: it keeps a map at full
//    speed (adaptiveTickScale), and bots greet it, answer its chat through Being understood and the LLM, follow it as
//    a party leader and remember it. Shells have account ids the mod reserves, 95,000,000 to 99,999,999
//    (POPULATION_ENGINE_ACCOUNT_ID_BASE and _END in the mod's src/common/mmo.hpp), which no account reaches. So a shell's
//    name joins `names` the moment a bot sees it, and every one of those checks leaves it out without being changed.
//    A human whose character shares a shell's name (shells are not in the character table, so rAthena cannot stop
//    it) would be taken for a bot too; with generated shell names that is rare, and it only makes bots quieter.
import { readFileSync } from "node:fs"
import path from "node:path"

/** The account ids the mod gives its shells (src/common/mmo.hpp in rathena/addons/population-engine's patch). */
export const shellIds = Object.freeze({ from: 95000000, to: 100000000 })

/** Whether a unit's id is a Population Engine shell's. */
export const isShellId = (/** @type {unknown} */ id) => typeof id === "number" && id >= shellIds.from && id < shellIds.to

/**
 * A setting as Compose sees it: the environment, else the checkout's .env (KEY=value lines).
 * @param {string} root
 * @param {string} key
 * @param {Record<string, string | undefined>} env
 */
function composeSetting(root, key, env) {
  if (env[key] !== undefined && env[key] !== "") return env[key]
  try {
    for (const line of readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
      if (match?.[1] === key) return match[2].replace(/^(["'])(.*)\1$/, "$2")
    }
  } catch {}
  return undefined
}

/**
 * The add-on's switches, checked the way rathena/Dockerfile checks them, so a wrong value stops the launcher before
 * a build that would fail.
 * @param {{ root: string, env?: Record<string, string | undefined> }} options
 */
export function populationSettings({ root, env = process.env }) {
  const population = (composeSetting(root, "BIFROST_POPULATION", env) ?? "off").toLowerCase()
  const ruleset = (composeSetting(root, "BIFROST_RULESET", env) ?? "pre-re").toLowerCase()
  if (population !== "on" && population !== "off") throw new Error(`BIFROST_POPULATION must be on or off, not "${population}".`)
  if (ruleset !== "pre-re") throw new Error(`Bifrost builds Pre-Renewal only (BIFROST_RULESET=pre-re), not "${ruleset}".`)
  return { population, ruleset }
}

/**
 * The game images' label: the fingerprint of rathena/ as before when the mod is off, so nothing changes for a host
 * who leaves it off and the registry's prebuilt images still match; a suffix when it is on, which the registry never
 * has, so the launcher builds it here.
 * @param {string} source
 * @param {{ population: string, ruleset: string }} settings
 */
export const imageSource = (source, { population, ruleset }) => (population === "on" ? `${source}-population-${ruleset}` : source)

/**
 * What the launcher labels the game images with (server/host-session.mjs), saying so when the mod is on.
 * @param {string} source the fingerprint of rathena/
 * @param {{ root: string, log?: (line: string) => void, env?: Record<string, string | undefined> }} options
 */
export function launcherSource(source, { root, log = () => {}, env = process.env }) {
  const settings = populationSettings({ root, env })
  if (settings.population === "on") log(`  Population Engine: on (${settings.ruleset}).`)
  return imageSource(source, settings)
}

/**
 * A bot's event watcher that adds every shell it sees to `names`: units coming into sight, name answers and party
 * lists. bots.mjs calls it first for every event, so it looks at four event types and returns for the rest.
 * @param {Set<string>} names
 */
export function shellNoter(names) {
  const note = (/** @type {unknown} */ id, /** @type {unknown} */ name) => {
    if (isShellId(id) && typeof name === "string" && name) names.add(name)
  }
  return (/** @type {Record<string, any>} */ event) => {
    switch (event?.type) {
      case "entity":
      case "name":
        note(event.id, event.name)
        break
      case "party":
        for (const member of event.members ?? []) note(member?.accountId, member?.name)
        break
      case "partyMember":
        note(event.member?.accountId, event.member?.name)
        break
    }
  }
}
