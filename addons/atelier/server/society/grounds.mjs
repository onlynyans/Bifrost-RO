// @ts-check
// Atelier (spec 07, "Hunting grounds"): which maps are hunting grounds. A map is one when it is
// a spot in the install's leveling data (`spots` in .bifrost/locale/en/leveling.json, built by `buildLeveling` in
// server/locale/leveling.mjs: a map a player can reach that has monsters to level on) or an MVP's spawn map in the
// owner's catalogue (`loadMvpCatalog`, server/bots/mvps.mjs), and never a town, a castle, a battleground map, an
// instance or the Endless Tower. Phase B's fact sheets add facts to grounds later; they never decide what a ground
// is. This module answers that question from plain data that record.mjs reads once at start; it must not read
// files or reach into bots.
import { isInstanceMap, isTowerMap } from "../../../../server/bots/navigation.mjs"
import { isCastleMap } from "../../../../server/bots/siege.mjs"
import { townZones } from "../../../../server/bots/world.mjs"

/** Battleground maps and the other arenas, as the leveling data itself leaves them out (server/locale/leveling.mjs). */
const arena = /^(bat_|pvp_|guild_|job_|que_|prt_are)/i

/**
 * Whether a map can never be a ground, whatever lives there.
 * @param {string} map
 * @param {Set<string>} towns
 */
export function neverGround(map, towns) {
  return towns.has(map) || isCastleMap(map) || isInstanceMap(map) || isTowerMap(map) || arena.test(map)
}

/**
 * The ground test.
 * @param {object} data
 * @param {unknown} [data.spots]  the leveling data's `spots`
 * @param {Iterable<string>} [data.mvpMaps]  the maps an MVP spawns on
 * @param {Iterable<string>} [data.towns]  the town maps, the owner's `townZones` by default
 * @returns {{ isGround: (map: unknown) => boolean, maps: Set<string>, kindOf: (map: string) => string | undefined }}
 */
export function createGrounds({ spots = [], mvpMaps = [], towns = townZones.map(zone => zone.map) }) {
  const townSet = new Set(towns)
  /** @type {Map<string, string | undefined>} */
  const kinds = new Map()
  for (const spot of Array.isArray(spots) ? spots : []) {
    const map = typeof spot?.map === "string" ? spot.map : undefined
    if (map && !neverGround(map, townSet)) kinds.set(map, typeof spot.kind === "string" ? spot.kind : undefined)
  }
  for (const map of mvpMaps) if (typeof map === "string" && !kinds.has(map) && !neverGround(map, townSet)) kinds.set(map, undefined)
  const maps = new Set(kinds.keys())
  return {
    isGround: map => typeof map === "string" && maps.has(map),
    maps,
    kindOf: map => kinds.get(map),
  }
}

/**
 * The maps an MVP spawns on, from the owner's catalogue (`loadMvpCatalog`'s Map of entries with `spawns`).
 * @param {Map<number, { spawns?: { map: string }[] }> | undefined} catalog
 */
export function mvpMapsOf(catalog) {
  /** @type {string[]} */
  const found = []
  for (const entry of catalog?.values() ?? []) for (const spawn of entry.spawns ?? []) if (typeof spawn?.map === "string") found.push(spawn.map)
  return found
}
