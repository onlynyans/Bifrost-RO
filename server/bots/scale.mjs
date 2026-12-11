// @ts-check
// Scaling & performance helpers for running up to 1,000 live bots with zero impact on human players:
//   - Shared map walkability cache so all bots on a map share one raw + door-masked Uint8Array pair
//   - Human-presence adaptive tick scheduler so human-occupied maps and active events run at full speed
//     while empty background maps tick calmly with staggered intervals.
import { withoutDoors } from "./navigation.mjs"

export const MAX_BOT_COUNT = await import(new URL("../fork/upstream.mjs", import.meta.url).href).then(module => module.hooks?.maxBots, error => { if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== new URL("../fork/upstream.mjs", import.meta.url).href) console.warn(`Bifrost fork: off (${error?.message ?? error})`) }) ?? 1000 // Bifrost fork: up to 2,000 bots with its names and layout (fork/roster.mjs maxBots); without it, his 1,000.

/**
 * Shared per-map walkability grid cache. All bots on the same map reuse the exact same raw & door-masked
 * grid objects instead of duplicating `Uint8Array` buffers per bot (~150 MB RAM saved at 1,000 bots).
 */
export function createSharedGridCache(loadCells, getPortals) {
  const cache = new Map()
  const inflight = new Map()
  return {
    async get(map) {
      if (!map) return undefined
      const hit = cache.get(map)
      if (hit) return hit
      if (inflight.has(map)) return inflight.get(map)
      const promise = (async () => {
        const raw = await loadCells(map).catch(() => undefined)
        if (!raw) return undefined
        const portals = getPortals?.(map)
        const walk = withoutDoors(raw, portals)
        const entry = { raw, walk }
        cache.set(map, entry)
        return entry
      })()
      inflight.set(map, promise)
      try {
        return await promise
      } finally {
        inflight.delete(map)
      }
    },
    getSync(map) {
      return cache.get(map)
    },
    clear() {
      cache.clear()
    },
    size() {
      return cache.size
    },
  }
}

/**
 * Returns a tick delay multiplier for a bot based on whether a human player is nearby or an active event
 * is running:
 *   - 1.0x (full crisp responsiveness) on any map with a human player, in a human party, or in an active
 *     event (MVP hunt, Bio Lab 3, Hocus Pocus, Branch party, Battleground, War of Emperium).
 *   - 2.2x on empty wilderness hunting maps when total bot count is large (> 150).
 *   - 3.0x in empty towns with no human players when total bot count is large (> 150).
 */
export function adaptiveTickScale({ hasHuman = false, inHumanParty = false, inActiveEvent = false, isTown = false, totalBots = 0 } = {}) {
  if (hasHuman || inHumanParty || inActiveEvent) return 1
  if (totalBots <= 150) return isTown ? 1.4 : 1
  if (isTown) return totalBots >= 500 ? 3.2 : 2.4
  return totalBots >= 500 ? 2.4 : 1.7
}

/** Tuning parameters for staggered concurrent login waves from 1 to 1,000 bots. */
export function loginWaveTuning(rosterSize) {
  if (rosterSize <= 8) return { concurrency: 3, staggerMs: 300, reportEvery: 10 }
  if (rosterSize <= 300) return { concurrency: 8, staggerMs: 140, reportEvery: 25 }
  return { concurrency: 12, staggerMs: 90, reportEvery: 50 }
}

/** Prunes expired entries from a timestamped Map in place to keep long-running bot memory bounded. */
export function pruneTimedMap(map, now, getExpiry, maxEntries = 200) {
  if (!map || map.size === 0) return
  for (const [key, value] of map) {
    if (getExpiry(value) <= now) map.delete(key)
  }
  if (map.size > maxEntries) {
    const drop = map.size - maxEntries
    let removed = 0
    for (const key of map.keys()) {
      map.delete(key)
      if (++removed >= drop) break
    }
  }
}
