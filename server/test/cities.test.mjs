// End-to-end verification of multi-district city exploration and anti-clumping across all 22 Pre-Renewal cities.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  allCityMaps, cityDistricts, pickCityDistrict, pickNeighborCity, pickUncrowdedCell, pickVendingSpot,
} from "../bots/cities.mjs"
import { distance, isWalkable } from "../bots/navigation.mjs"
import { planRoster, townZones } from "../bots/builds.mjs"
import { openMapCache } from "../mapcache.mjs"

const root = path.resolve(import.meta.dirname, "../..")
const rathena = path.join(root, ".bifrost", "rathena")
const hasRathena = existsSync(path.join(rathena, "db", "map_cache.dat"))

function openGrid(w, h) {
  return { width: w, height: h, cells: new Uint8Array(w * h).fill(1) }
}

function floodFill(grid, start) {
  const { width, height } = grid
  const visited = new Uint8Array(width * height)
  const queue = [start.y * width + start.x]
  visited[queue[0]] = 1
  for (let head = 0; head < queue.length; head++) {
    const idx = queue[head]
    const x = idx % width
    const y = (idx - x) / width
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
      const nidx = ny * width + nx
      if (visited[nidx] || !isWalkable(grid, nx, ny)) continue
      visited[nidx] = 1
      queue.push(nidx)
    }
  }
  return visited
}

test("all 22 towns have multi-district exploration points, and Prontera spans 12 spread-out districts", () => {
  const townMaps = new Set(townZones.map(z => z.map))
  for (const map of townMaps) {
    const spots = cityDistricts[map]
    assert.ok(spots && spots.length >= 3, `${map} has at least 3 distinct districts`)
  }
  assert.ok(cityDistricts.prontera.length >= 12, `Prontera has ${cityDistricts.prontera.length} districts`)
  // Confirm Prontera districts span far beyond the central fountain (156,185).
  const farDistricts = cityDistricts.prontera.filter(d => distance(d, { x: 156, y: 185 }) >= 60)
  assert.ok(farDistricts.length >= 10, "Prontera districts cover castle, sanctuary, avenues, markets, and gates")
})

test("anti-clumping cell dispersion and district selection steer away from crowds", () => {
  const grid = openGrid(60, 60)
  // Place a tight crowd around (30, 30).
  const crowd = []
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -2; dy <= 2; dy++) crowd.push({ x: 30 + dx, y: 30 + dy })
  }
  let state = 1337
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  let farEnough = 0
  for (let i = 0; i < 20; i++) {
    const cell = pickUncrowdedCell(grid, { x: 30, y: 30 }, 14, crowd, rand)
    assert.ok(cell && isWalkable(grid, cell.x, cell.y))
    const minDist = Math.min(...crowd.map(p => distance(cell, p)))
    if (minDist >= 3) farEnough++
  }
  assert.equal(farEnough, 20, `expected all 20/20 dispersed cells outside crowd, got ${farEnough}`)

  // Crowding Central Fountain pushes bots to other Prontera districts!
  const fountainCrowd = Array.from({ length: 18 }, () => ({ x: 156, y: 185 }))
  let pickedNonFountain = 0
  for (let i = 0; i < 25; i++) {
    const d = pickCityDistrict("prontera", { x: 156, y: 185 }, { occupiedPositions: fountainCrowd })
    if (d.name !== "Central Fountain") pickedNonFountain++
  }
  assert.equal(pickedNonFountain, 25, "bots never stay piled on a crowded Central Fountain")

  // Vending placement chooses a walkable uncrowded market/avenue cell.
  const vend = pickVendingSpot("prontera", openGrid(400, 400), fountainCrowd)
  assert.ok(vend && distance(vend, { x: 156, y: 185 }) >= 20, "vending stalls spread away from crowded fountain")

  // Sightseeing visits a different city.
  for (const map of allCityMaps) {
    assert.notEqual(pickNeighborCity(map), map)
  }
})

// Bifrost's own layout (world.mjs): Prontera's hubs, the four round the fountain together the biggest crowd.
test("Prontera bots in 500-bot and 1,000-bot rosters spread across every Prontera hub, most round the fountain", () => {
  const hubs = townZones.filter(zone => zone.hub)
  const ring = ["156,219", "156,189", "139,204", "173,204"]
  for (const count of [500, 1000]) {
    const roster = planRoster(count)
    const prt = roster.filter(b => b.home.map === "prontera")
    const districts = new Map()
    for (const b of prt) {
      const key = `${b.home.x},${b.home.y}`
      districts.set(key, (districts.get(key) ?? 0) + 1)
    }
    assert.equal(districts.size, hubs.length, `at ${count} bots, Prontera homes span all ${hubs.length} hubs`)
    const fountain = ring.reduce((sum, key) => sum + (districts.get(key) ?? 0), 0)
    for (const [key, n] of districts) if (!ring.includes(key)) assert.ok(n <= fountain, `the fountain's ring outnumbers ${key}`)
    // Each side of the fountain gets its share, so the crowd stands all round it.
    for (const key of ring) assert.ok((districts.get(key) ?? 0) >= fountain / 6, `${key} has its share of the fountain crowd`)
    assert.ok(fountain <= Math.ceil(prt.length / 3), `the fountain holds no more than a third of the capital (${fountain}/${prt.length})`)
  }
})

test("every city district across all 22 cities is walkable and connected in rAthena map_cache.dat", { skip: !hasRathena }, async () => {
  const mapCache = await openMapCache([
    path.join(rathena, "db", "pre-re", "map_cache.dat"),
    path.join(rathena, "db", "map_cache.dat"),
  ])
  for (const [map, spots] of Object.entries(cityDistricts)) {
    const grid = await mapCache.cells(map)
    assert.ok(grid, `map_cache.dat has ${map}`)
    const reachable = floodFill(grid, spots[0])
    for (const spot of spots) {
      assert.ok(isWalkable(grid, spot.x, spot.y), `${map} "${spot.name}" (${spot.x},${spot.y}) is walkable`)
      assert.ok(reachable[spot.y * grid.width + spot.x], `${map} "${spot.name}" (${spot.x},${spot.y}) is connected to ${spots[0].name}`)
    }
  }
})
