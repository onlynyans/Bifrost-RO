// The fork's own town layout (addons/atelier/server/towns.mjs) against the upstream's town list it reshapes: it still finds
// every town it changes, keeps every other town, and every spot it adds is walkable and joined to its town's centre
// on the server's map cache (when a host's rAthena data is there).
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { townChanges, atelierHomeLayout, withAtelierTowns } from "../server/towns.mjs"
import { areasOf } from "../../../server/bots/navigation.mjs"
import { homeLayout, townZones } from "../../../server/bots/world.mjs"
import { openMapCache } from "../../../server/mapcache.mjs"

const rathena = path.join(path.resolve(import.meta.dirname, "../../.."), ".bifrost", "rathena")
const hasRathena = existsSync(path.join(rathena, "db", "map_cache.dat"))

test("every town the fork changes is still in the upstream's list, and no other town is lost", () => {
  const maps = new Set(townZones.map(zone => zone.map))
  for (const town of Object.keys(townChanges)) assert.ok(maps.has(town), `${town} is in the town list (renamed or dropped upstream?)`)
  // Run again on a list with one more town, as an upstream change might add: it comes through untouched.
  const upstream = [{ map: "prontera", x: 1, y: 1, radius: 1, kind: "town", hub: true }, { map: "newtown", x: 5, y: 5, radius: 9, kind: "town" }]
  const zones = withAtelierTowns(upstream)
  assert.deepEqual(zones.filter(zone => zone.map === "newtown"), [upstream[1]])
  assert.ok(!zones.some(zone => zone.map === "prontera" && zone.x === 1), "the upstream's Prontera districts give way to the fork's")
  // One main spot per town; the rest are marked extra.
  for (const map of maps) assert.equal(townZones.filter(zone => zone.map === map && !zone.hub && !zone.extra).length, map === "prontera" ? 0 : 1, map)
})

test("the layout number joins the upstream's and the fork's", () => {
  assert.equal(homeLayout, atelierHomeLayout(3))
  assert.notEqual(atelierHomeLayout(3), atelierHomeLayout(4), "an upstream bump deals homes again")
})

test("every fork town spot is walkable and joined to its town's centre", { skip: !hasRathena }, async () => {
  const cache = await openMapCache([path.join(rathena, "db", "pre-re", "map_cache.dat"), path.join(rathena, "db", "map_cache.dat")])
  for (const map of new Set(townZones.map(zone => zone.map))) {
    const grid = await cache.cells(map)
    assert.ok(grid, `map_cache.dat has ${map}`)
    const areas = areasOf(grid)
    const zones = townZones.filter(zone => zone.map === map)
    const main = zones.find(zone => !zone.extra) ?? zones[0]
    const centre = areas[main.y * grid.width + main.x]
    for (const zone of zones) {
      assert.ok(areas[zone.y * grid.width + zone.x], `${map} ${zone.x},${zone.y} is walkable`)
      assert.equal(areas[zone.y * grid.width + zone.x], centre, `${map} ${zone.x},${zone.y} is joined to ${main.x},${main.y}`)
    }
  }
})
