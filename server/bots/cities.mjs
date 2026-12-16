// @ts-check
// Multi-district city landmarks and anti-clumping placement across all 22 Pre-Renewal cities.
// Every coordinate is verified walkable and connected to its city's central plaza in rAthena's map_cache.dat,
// so town bots stroll across avenues, markets, docks, sanctuaries, and gates instead of piling on one fountain.
import { distance, isWalkable } from "./navigation.mjs"
const atelier = await import(new URL("../../addons/atelier/server/upstream.mjs", import.meta.url).href).then(module => module.hooks, error => { if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== new URL("../../addons/atelier/server/upstream.mjs", import.meta.url).href) console.warn(`Atelier: off (${error?.message ?? error})`) }) // Atelier: its own districts join the list below (addons/atelier/server/upstream.mjs); without it, his own.

export const cityDistricts = {
  prontera: [
    { name: "Central Fountain", x: 156, y: 185, radius: 14, kind: "plaza" },
    { name: "North Castle Avenue", x: 156, y: 280, radius: 14, kind: "avenue" },
    { name: "Castle Courtyard", x: 156, y: 332, radius: 12, kind: "landmark" },
    { name: "Prontera Sanctuary", x: 234, y: 312, radius: 14, kind: "landmark" },
    { name: "Chivalry Square", x: 56, y: 335, radius: 14, kind: "landmark" },
    { name: "West Market Street", x: 75, y: 205, radius: 14, kind: "market" },
    { name: "East Market Boulevard", x: 238, y: 205, radius: 14, kind: "market" },
    { name: "Southwest Quarter", x: 86, y: 108, radius: 14, kind: "quarter" },
    { name: "Southeast Fountain Walk", x: 224, y: 108, radius: 14, kind: "quarter" },
    { name: "South Gate Road", x: 156, y: 78, radius: 14, kind: "gate" },
    { name: "West Gate Plaza", x: 46, y: 206, radius: 12, kind: "gate" },
    { name: "East Gate Plaza", x: 268, y: 206, radius: 12, kind: "gate" },
  ],
  izlude: [
    { name: "Central Square", x: 128, y: 114, radius: 14, kind: "plaza" },
    { name: "Arena Promenade", x: 128, y: 192, radius: 12, kind: "landmark" },
    { name: "Byalan Pier", x: 192, y: 178, radius: 12, kind: "docks" },
    { name: "South Harbor", x: 128, y: 66, radius: 12, kind: "docks" },
    { name: "West Bridge", x: 60, y: 120, radius: 10, kind: "gate" },
  ],
  payon: [
    { name: "Central Square", x: 152, y: 230, radius: 14, kind: "plaza" },
    { name: "Palace Terrace", x: 155, y: 312, radius: 12, kind: "landmark" },
    { name: "South Market", x: 155, y: 120, radius: 14, kind: "market" },
    { name: "East Pond Walk", x: 215, y: 140, radius: 12, kind: "scenic" },
    { name: "West Pines", x: 88, y: 145, radius: 12, kind: "quarter" },
  ],
  geffen: [
    { name: "South Gate Plaza", x: 119, y: 59, radius: 14, kind: "plaza" },
    { name: "Tower West", x: 75, y: 118, radius: 12, kind: "avenue" },
    { name: "Tower East", x: 165, y: 118, radius: 12, kind: "avenue" },
    { name: "Tower North", x: 120, y: 172, radius: 12, kind: "landmark" },
    { name: "Magic Academy Quarter", x: 65, y: 175, radius: 10, kind: "landmark" },
    { name: "Blacksmith Plaza", x: 175, y: 64, radius: 10, kind: "market" },
  ],
  morocc: [
    { name: "Central Bazaar", x: 156, y: 93, radius: 14, kind: "plaza" },
    { name: "Northwest Ruins Road", x: 64, y: 245, radius: 14, kind: "gate" },
    { name: "North Caravan Gate", x: 158, y: 265, radius: 12, kind: "gate" },
    { name: "East Oasis Walk", x: 256, y: 186, radius: 14, kind: "scenic" },
    { name: "Southwest Inn Quarter", x: 68, y: 74, radius: 12, kind: "quarter" },
  ],
  alberta: [
    { name: "Central Plaza", x: 117, y: 56, radius: 14, kind: "plaza" },
    { name: "North Harbor Docks", x: 192, y: 151, radius: 12, kind: "docks" },
    { name: "East Pier", x: 235, y: 95, radius: 12, kind: "docks" },
    { name: "Merchant Guild Row", x: 64, y: 118, radius: 12, kind: "market" },
    { name: "Upper Promenade", x: 112, y: 195, radius: 12, kind: "quarter" },
  ],
  aldebaran: [
    { name: "Clock Tower Square", x: 140, y: 131, radius: 14, kind: "plaza" },
    { name: "Kafra HQ Avenue", x: 64, y: 215, radius: 12, kind: "landmark" },
    { name: "East Canal Walk", x: 216, y: 116, radius: 12, kind: "scenic" },
    { name: "North Bridge", x: 140, y: 224, radius: 12, kind: "avenue" },
    { name: "South Canal Gate", x: 140, y: 52, radius: 12, kind: "gate" },
  ],
  yuno: [
    { name: "Central Plaza", x: 157, y: 182, radius: 14, kind: "plaza" },
    { name: "Sage Academy Terrace", x: 300, y: 280, radius: 14, kind: "landmark" },
    { name: "Airship Dock Road", x: 60, y: 210, radius: 12, kind: "docks" },
    { name: "South Skyway", x: 157, y: 82, radius: 14, kind: "avenue" },
    { name: "East Library Walk", x: 265, y: 150, radius: 12, kind: "quarter" },
  ],
  lighthalzen: [
    { name: "Uptown Plaza", x: 158, y: 92, radius: 14, kind: "plaza" },
    { name: "Rekenber HQ Courtyard", x: 105, y: 235, radius: 14, kind: "landmark" },
    { name: "Uptown Park", x: 210, y: 155, radius: 12, kind: "scenic" },
    { name: "West Boulevard", x: 65, y: 160, radius: 12, kind: "avenue" },
    { name: "Central Fountain", x: 158, y: 162, radius: 12, kind: "plaza" },
  ],
  rachel: [
    { name: "Central Fountain", x: 130, y: 110, radius: 14, kind: "plaza" },
    { name: "Temple Approach", x: 152, y: 226, radius: 12, kind: "landmark" },
    { name: "West Market", x: 65, y: 130, radius: 12, kind: "market" },
    { name: "East Promenade", x: 215, y: 135, radius: 12, kind: "avenue" },
  ],
  comodo: [
    { name: "Central Square", x: 209, y: 143, radius: 14, kind: "plaza" },
    { name: "Casino Terrace", x: 139, y: 111, radius: 12, kind: "landmark" },
    { name: "West Beachfront", x: 99, y: 194, radius: 12, kind: "scenic" },
    { name: "East Coast Walk", x: 270, y: 165, radius: 12, kind: "scenic" },
  ],
  xmas: [
    { name: "Christmas Tree Plaza", x: 147, y: 134, radius: 14, kind: "plaza" },
    { name: "Toy Factory Road", x: 143, y: 265, radius: 12, kind: "landmark" },
    { name: "West Snow Lane", x: 89, y: 149, radius: 12, kind: "quarter" },
    { name: "East Snow Lane", x: 205, y: 150, radius: 12, kind: "quarter" },
  ],
  einbroch: [
    { name: "West Plaza", x: 64, y: 200, radius: 14, kind: "plaza" },
    { name: "Einbroch Tower Square", x: 155, y: 175, radius: 14, kind: "landmark" },
    { name: "Train Station Plaza", x: 229, y: 259, radius: 12, kind: "docks" },
    { name: "South Factory Walk", x: 152, y: 92, radius: 12, kind: "avenue" },
  ],
  hugel: [
    { name: "Central Square", x: 96, y: 145, radius: 14, kind: "plaza" },
    { name: "Odin Pier", x: 194, y: 114, radius: 12, kind: "docks" },
    { name: "Airship Terrace", x: 175, y: 155, radius: 12, kind: "landmark" },
    { name: "North Meadow", x: 96, y: 201, radius: 12, kind: "scenic" },
  ],
  veins: [
    { name: "Town Square", x: 216, y: 123, radius: 14, kind: "plaza" },
    { name: "Canyon Terrace", x: 144, y: 201, radius: 12, kind: "scenic" },
    { name: "North Archway", x: 199, y: 244, radius: 12, kind: "landmark" },
    { name: "South Gate", x: 198, y: 67, radius: 12, kind: "gate" },
  ],
  amatsu: [
    { name: "Harbor Square", x: 198, y: 84, radius: 14, kind: "plaza" },
    { name: "Cherry Blossom Bridge", x: 115, y: 145, radius: 12, kind: "scenic" },
    { name: "Palace Approach", x: 88, y: 225, radius: 12, kind: "landmark" },
  ],
  gonryun: [
    { name: "Central Pavilion", x: 160, y: 120, radius: 14, kind: "plaza" },
    { name: "North Shrine Path", x: 160, y: 185, radius: 12, kind: "landmark" },
    { name: "South Cloud Gate", x: 160, y: 65, radius: 12, kind: "gate" },
  ],
  louyang: [
    { name: "Dragon Plaza", x: 217, y: 100, radius: 14, kind: "plaza" },
    { name: "Observatory Terrace", x: 140, y: 155, radius: 12, kind: "landmark" },
    { name: "Market Promenade", x: 220, y: 175, radius: 12, kind: "market" },
  ],
  ayothaya: [
    { name: "Central Plaza", x: 150, y: 163, radius: 14, kind: "plaza" },
    { name: "Canal Pier", x: 203, y: 173, radius: 12, kind: "docks" },
    { name: "Shrine Walk", x: 148, y: 102, radius: 12, kind: "scenic" },
  ],
  niflheim: [
    { name: "Town Square", x: 202, y: 174, radius: 14, kind: "plaza" },
    { name: "West Lantern Road", x: 105, y: 175, radius: 12, kind: "avenue" },
    { name: "Witch's Terrace", x: 247, y: 201, radius: 12, kind: "landmark" },
  ],
  umbala: [
    { name: "Chief's Plaza", x: 97, y: 153, radius: 14, kind: "plaza" },
    { name: "Bungee Terrace", x: 138, y: 195, radius: 12, kind: "landmark" },
    { name: "Tree Archway", x: 127, y: 267, radius: 12, kind: "scenic" },
  ],
  moscovia: [
    { name: "Central Square", x: 223, y: 184, radius: 14, kind: "plaza" },
    { name: "Harbor Pier", x: 165, y: 75, radius: 12, kind: "docks" },
    { name: "Palace Promenade", x: 255, y: 140, radius: 12, kind: "landmark" },
  ],
}
atelier?.withAtelierDistricts(cityDistricts) // Atelier: Prontera's South Avenue joins the list above, in place (addons/atelier/server/towns.mjs).

export const allCityMaps = Object.keys(cityDistricts)

/** Returns the walkable districts for a city map, or an empty list for fields/dungeons. */
export function districtsFor(map) {
  return cityDistricts[map] ?? []
}

/**
 * Picks the next district for a bot strolling inside a city.
 * Actively penalizes crowded districts (computed from `occupiedPositions`) and the district the bot is already
 * standing in, so city bots spread naturally across markets, docks, sanctuaries, avenues, and plazas.
 * @param {string} map
 * @param {import("./types.d.ts").Point | undefined} currentPos
 * @param {{ occupiedPositions?: import("./types.d.ts").Point[], preferKinds?: string[], random?: () => number }} [options]
 * @returns {import("./types.d.ts").CityDistrict | undefined}
 */
export function pickCityDistrict(map, currentPos, { occupiedPositions = [], preferKinds = undefined, random = Math.random } = {}) {
  const list = cityDistricts[map]
  if (!list?.length) return undefined
  if (list.length === 1) return list[0]
  const scored = list.map(district => {
    let crowd = 0
    for (const pos of occupiedPositions) {
      if (pos && distance(pos, district) <= (district.radius ?? 14) + 4) crowd++
    }
    const alreadyHere = currentPos && distance(currentPos, district) <= 14 ? 2.5 : 0
    const kindBonus = preferKinds?.includes(district.kind) ? -1.5 : 0
    return {
      district,
      score: crowd * 1.4 + alreadyHere + kindBonus + random() * 3.5,
    }
  })
  scored.sort((a, b) => a.score - b.score)
  return scored[0].district
}

/**
 * Picks a walkable cell around `anchor` that keeps comfortable personal space away from other standing, sitting,
 * or vending characters (`occupiedPositions`). Falls back gracefully if a plaza is very busy.
 * @param {import("./types.d.ts").MapGrid | undefined} grid
 * @param {import("./types.d.ts").Point | undefined} anchor
 * @param {number} [radius]
 * @param {import("./types.d.ts").Point[]} [occupiedPositions]
 * @param {() => number} [random]
 * @param {number} [samples]
 * @returns {import("./types.d.ts").Point | undefined}
 */
export function pickUncrowdedCell(grid, anchor, radius = 12, occupiedPositions = [], random = Math.random, samples = 24) {
  if (!grid || !anchor) return anchor
  let best
  let bestScore = -Infinity
  for (let i = 0; i < samples; i++) {
    const angle = random() * Math.PI * 2
    const dist = Math.sqrt(random()) * radius
    const x = Math.round(anchor.x + Math.cos(angle) * dist)
    const y = Math.round(anchor.y + Math.sin(angle) * dist)
    if (!isWalkable(grid, x, y)) continue
    let minSep = 20
    let nearCount = 0
    for (const other of occupiedPositions) {
      if (!other || other.x === undefined || other.y === undefined) continue
      const d = Math.hypot(x - other.x, y - other.y)
      if (d < minSep) minSep = d
      if (d < 4) nearCount++
    }
    // Strongly reward at least 3-5 cells of breathing room so bots never stack on top of each other.
    const score = Math.min(minSep, 6) * 3 - nearCount * 4 + random() * 0.6
    if (score > bestScore) {
      bestScore = score
      best = { x, y }
    }
  }
  return best ?? (isWalkable(grid, anchor.x, anchor.y) ? { x: anchor.x, y: anchor.y } : undefined)
}

/**
 * Picks a clean, uncrowded street spot for a Merchant vending stall along market avenues or plazas
 * (spreading stalls along avenues instead of clumping on top of the central fountain).
 * @param {string} map
 * @param {import("./types.d.ts").MapGrid | undefined} grid
 * @param {import("./types.d.ts").Point[]} [occupiedPositions]
 * @param {() => number} [random]
 * @returns {import("./types.d.ts").Point | undefined}
 */
export function pickVendingSpot(map, grid, occupiedPositions = [], random = Math.random) {
  const district = pickCityDistrict(map, undefined, {
    occupiedPositions,
    preferKinds: ["market", "avenue", "plaza", "gate"],
    random,
  })
  if (!district) return undefined
  return pickUncrowdedCell(grid, district, district.radius ?? 12, occupiedPositions, random, 30)
}

/** Picks a different Pre-Renewal city to visit on a sightseeing trip so bots circulate across Rune-Midgarts. */
export function pickNeighborCity(currentMap, random = Math.random) {
  const others = allCityMaps.filter(map => map !== currentMap)
  if (!others.length) return currentMap
  return others[Math.floor(random() * others.length)]
}
