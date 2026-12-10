// Navigation, server-exact multi-leg movement, room-aware portal detection, AoE clustering, and kiting.
import { clearLine, findPath, nearestWalkable, nextLeg, planRoute } from "../../client/pathfinding.mjs"
import { isMvpMob } from "../../client/mvp.mjs"

// Sprites of the portals that move whoever steps on them to another map (rAthena's WARPNPC, HIDDEN_WARP_NPC).
export const portalSprites = new Set([45, 139])

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * Where a walking unit stands `now`, on the straight line of its walk: rAthena moves it a cell every `speed` ms,
 * a diagonal cell taking 14/10 of that (unit_walktoxy_timer, MOVE_DIAGONAL_COST over MOVE_COST).
 */
export function walkPoint({ from, to, at, speed }, now) {
  const dx = Math.abs(to.x - from.x),
    dy = Math.abs(to.y - from.y)
  const ms = (Math.min(dx, dy) * 1.4 + Math.abs(dx - dy)) * (speed > 0 ? speed : 150)
  const t = ms > 0 ? Math.min(1, Math.max(0, (now - at) / ms)) : 1
  return { x: Math.round(from.x + (to.x - from.x) * t), y: Math.round(from.y + (to.y - from.y) * t) }
}

/**
 * Gives a unit a `position` that follows its walk: set `unit.walk = { from, to, at, speed }` when it starts one,
 * or `unit.position` when it stands somewhere. A monster's move packet names where the walk ends; the bots used
 * to put the monster there at once, so a High Wizard aimed Jupitel Thunder at a cell the monster had not reached,
 * more than nine cells off, and rAthena dropped the spell without a word (unit_skilluse_id2, battle_check_range).
 */
export function trackWalks(unit, clock = Date.now) {
  let rest = unit.position,
    walk
  Object.defineProperty(unit, "position", {
    enumerable: true,
    configurable: true,
    get: () => (walk && rest ? walkPoint(walk, clock()) : rest),
    set: (point) => {
      rest = point
      walk = undefined
    },
  })
  Object.defineProperty(unit, "walk", {
    configurable: true,
    get: () => walk,
    set: (next) => {
      walk = next?.from && next?.to ? next : undefined
      rest = next?.to ?? rest
    },
  })
  return unit
}

export function isWalkable(grid, x, y) {
  return Boolean(grid && x >= 0 && y >= 0 && x < grid.width && y < grid.height && grid.cells[y * grid.width + x])
}

// Which connected area each walkable cell of a grid belongs to (Bifrost fork's own). A diagonal step needs both
// cells beside it free (client/pathfinding.mjs), so four-way neighbours give exactly the areas the path-finder
// can cross. Built once per grid object (no grid is edited after it is made) and kept while the grid lives, it
// says at once whether a cell can be reached at all. A search for one that cannot looked at the whole map before
// giving up, and did so at every step: 50 to 60 ms a step for each Lighthalzen bot walking to its Tool Dealer,
// whose door no street reaches, and most of the bot process's time with 1,500 bots.
const areaCache = new WeakMap()

/** The area number of every cell of `grid` (0 for a cell that cannot be walked on). */
export function areasOf(grid) {
  let areas = areaCache.get(grid)
  if (areas) return areas
  const { width, height, cells } = grid
  areas = new Int32Array(width * height)
  const stack = []
  let area = 0
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || areas[start]) continue
    areas[start] = ++area
    stack.push(start)
    while (stack.length) {
      const cell = stack.pop()
      const x = cell % width
      const visit = next => {
        if (cells[next] && !areas[next]) {
          areas[next] = area
          stack.push(next)
        }
      }
      if (x > 0) visit(cell - 1)
      if (x < width - 1) visit(cell + 1)
      if (cell >= width) visit(cell - width)
      if (cell < cells.length - width) visit(cell + width)
    }
  }
  areaCache.set(grid, areas)
  return areas
}

/**
 * Where a walk from `from` to `to` should aim: `to` itself, or the nearest cell within `reach` of it that is in
 * `from`'s area (beside a wall, a fountain or an NPC standing in the way). Null when no cell that near `to` can
 * be reached from `from`. When `from` is not on a walkable cell of `grid` (a bot standing on a door, which the
 * bots' grid leaves out), the areas cannot tell, and the goal is chosen as before: `to`, or its nearest walkable cell.
 */
export function reachableGoal(grid, from, to, reach = 6) {
  const fx = Math.round(from.x)
  const fy = Math.round(from.y)
  const tx = Math.round(to.x)
  const ty = Math.round(to.y)
  const walk = (x, y) => isWalkable(grid, x, y)
  if (!walk(fx, fy)) return walk(tx, ty) ? to : nearestWalkable(walk, grid.width, grid.height, to, reach) ?? to
  const areas = areasOf(grid)
  const area = areas[fy * grid.width + fx]
  const inArea = (x, y) => x >= 0 && y >= 0 && x < grid.width && y < grid.height && areas[y * grid.width + x] === area
  if (inArea(tx, ty)) return to
  return nearestWalkable(inArea, grid.width, grid.height, { x: tx, y: ty }, reach) ?? null
}

/** Strips `.gat`/`.rsw`/`.gnd` and any 3-digit rAthena instance prefix (`0011@tower` -> `1@tower`). */
export function normalizeMapName(name) {
  if (!name) return ""
  const clean = name.toLowerCase().replace(/[.](gat|rsw|gnd)$/, "")
  return clean.replace(/^\d{3}(\d@)/, "$1")
}

export const isTowerMap = map => /^[1-6]@tower$/i.test(normalizeMapName(map))
export const isInstanceMap = map => /^\d@/i.test(normalizeMapName(map))

/**
 * Protocol facing direction (0..7: N, NW, W, SW, S, SE, E, NE) looking from `from` towards `to`.
 * Matches `client/render/actor.mjs` and rAthena's `CZ_CHANGE_DIRECTION2` (0x0361).
 */
export function facingDirection(from, to) {
  const dx = Math.round(to.x - from.x)
  const dy = Math.round(to.y - from.y)
  if (!dx && !dy) return 4 // default south
  return ((Math.round(Math.atan2(-dx, dy) / (Math.PI / 4)) % 8) + 8) % 8
}

/**
 * A random cell within `radius` of `home` that can be stood on and that `avoid` does not turn down (bots keep
 * away from portals when idling), or undefined after a few tries.
 */
export function wanderTarget(grid, home, radius, random = Math.random, tries = 40, avoid = () => false) {
  for (let attempt = 0; attempt < tries; attempt++) {
    const x = Math.round(home.x + (random() * 2 - 1) * radius)
    const y = Math.round(home.y + (random() * 2 - 1) * radius)
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) continue
    if (grid.cells[y * grid.width + x] && !avoid({ x, y })) return { x, y }
  }
  return undefined
}

/**
 * `grid` with the cells of every warp portal of the map closed, for walking about. A bot crossing a town to its
 * Kafra otherwise steps on a shop's door or a town gate on the way and finds itself elsewhere. `portals` are
 * [x, y, width, height] (locale/warps.mjs buildPortalAreas), or [x, y, ...] from warps.json, taken as a door's
 * three by three. A walk onto a portal on purpose uses the map's own grid.
 */
export function withoutDoors(grid, portals = []) {
  if (!grid || !portals?.length) return grid
  const cells = Uint8Array.from(grid.cells)
  for (const [px, py, width, height] of portals) {
    const across = Number.isInteger(width) ? width : 1
    const down = Number.isInteger(height) ? height : 1
    for (let y = py - down; y <= py + down; y++) {
      for (let x = px - across; x <= px + across; x++) {
        if (x >= 0 && y >= 0 && x < grid.width && y < grid.height) cells[y * grid.width + x] = 0
      }
    }
  }
  // `server` keeps the map as the server sees it: a leg is checked against the path the server will take (legOk).
  return { ...grid, cells, server: grid.server ?? grid }
}

/**
 * Whether the server walks from `from` to `to` without leaving `grid`. The server finds its own path on the whole
 * map, so on a grid with its doors closed (withoutDoors) a leg the bot thinks goes round a warp can be walked
 * straight across it: Turquesa left beach_dun through its exit five times, sent from 277,63 to a stop at 277,69.
 */
export function legOk(grid, from, to) {
  const walk = (x, y) => isWalkable(grid, x, y)
  if (!findPath(walk, grid.width, grid.height, from, to)) return false
  const server = grid.server
  if (!server || server === grid) return true
  const path = findPath((x, y) => isWalkable(server, x, y), server.width, server.height, from, to)
  return !path || path.every(cell => walk(cell.x, cell.y))
}

/** The closest unit that passes `filter` within `range` cells of `from`. */
export function nearest(units, from, filter, range = Infinity) {
  let best
  let bestDistance = range
  for (const unit of units) {
    if (!filter(unit) || !unit.position) continue
    const away = distance(from, unit.position)
    if (away <= bestDistance) {
      best = unit
      bestDistance = away
    }
  }
  return best
}

/** Whether `from` has line of sight to `to` (rAthena's path_search_long for spells/arrows). */
export function hasLineOfSight(grid, from, to) {
  if (!grid || !from || !to) return true
  return clearLine((x, y) => isWalkable(grid, x, y), from, to)
}

/**
 * Next rAthena-valid walk step towards `to` using exact multi-leg A* routing (`client/pathfinding.mjs`).
 * When `maxSteps` is set, caps the leg length so recovery steps stay safely under rAthena's 17-step walk limit.
 */
export function stepToward(grid, from, to, maxSteps = 10) {
  if (!grid || !from || !to) return undefined
  if (from.x === to.x && from.y === to.y) return undefined
  // Nothing near `to` reachable from here: no step, at once, instead of searching the whole map (areasOf).
  const goal = reachableGoal(grid, from, to)
  if (goal === null) return undefined
  const walk = (x, y) => isWalkable(grid, x, y)
  let route
  if (maxSteps < 14) {
    route = planRoute(walk, grid.width, grid.height, from, goal)
    if (route && route.length > 1) {
      for (let index = Math.min(route.length - 1, maxSteps); index >= 1; index--) {
        if (legOk(grid, from, route[index])) return route[index]
      }
    }
  }
  const leg = nextLeg(walk, grid.width, grid.height, from, goal)
  if (!leg || legOk(grid, from, leg)) return leg
  // The route planned above, when there is one: the same search again would only find it again.
  route ??= planRoute(walk, grid.width, grid.height, from, goal)
  for (let index = Math.min(route?.length - 1 || 0, 17); index >= 1; index--) if (legOk(grid, from, route[index])) return route[index]
  return undefined
}

/**
 * Exact server walk time for a confirmed `selfWalk` leg from `from` to `to`, using rAthena's path costs
 * (1.0x speed straight, 1.4x diagonal) so L-shaped detours around dungeon corners do not finish early and desync.
 */
export function walkDurationMs(grid, from, to, speed = 150) {
  if (!from || !to) return 200
  const stepMs = speed > 0 ? speed : 150
  if (grid) {
    const path = findPath((x, y) => isWalkable(grid, x, y), grid.width, grid.height, from, to)
    if (path && path.length > 1) {
      let total = 0
      for (let i = 1; i < path.length; i++) {
        const dx = Math.abs(path[i].x - path[i - 1].x)
        const dy = Math.abs(path[i].y - path[i - 1].y)
        total += dx && dy ? stepMs * 1.4 : stepMs
      }
      return Math.max(200, Math.round(total))
    }
  }
  return Math.max(200, Math.round(distance(from, to) * stepMs * 1.25))
}

/**
 * A whole route from `from` to `to` (or to the walkable cell nearest it), for a walk too long to plan again at
 * every step: Tierra Gorge and Flavius are 400 cells across. Undefined when there is none.
 */
export function planWalk(grid, from, to) {
  if (!grid || !from || !to) return undefined
  const walk = (x, y) => isWalkable(grid, x, y)
  // Unreachable from here: no route, at once (areasOf), not a search of every cell of a 400 by 400 field.
  const goal = reachableGoal(grid, from, to)
  // As many cells as the map has: planRoute's default of 60,000 stopped short of a portal across a 400 by 400
  // field (gef_fild10 to gef_fild03, 382 steps; pay_fild01 to moc_fild03, 741), the walk found no leg, and the
  // leader gave the portal up after seven tries.
  return goal ? planRoute(walk, grid.width, grid.height, from, goal, Math.max(60000, grid.width * grid.height)) : undefined
}

/**
 * The next leg along `route` (from planWalk): the farthest of its next cells the server will walk to in one go.
 * Capped at `walkLimit = 10` (well below rAthena's 17-step `max_walk_path` and 14-step `clearLineBeyond`) so a
 * minor hitlock lag does not push the next request over 17 steps and cause silent server refusals.
 */
export function followRoute(grid, from, route, walkLimit = 10) {
  if (!grid || !from || !route?.length) return undefined
  let at = -1
  let closest = Infinity
  for (let index = 0; index < route.length; index++) {
    const away = Math.max(Math.abs(route[index].x - from.x), Math.abs(route[index].y - from.y))
    if (away < closest || (away === closest && index > at)) {
      closest = away
      at = index
    }
  }
  if (closest > 3 || at >= route.length - 1) return undefined
  const walk = (x, y) => isWalkable(grid, x, y)
  for (let index = Math.min(route.length - 1, at + walkLimit); index > at; index--) {
    if (legOk(grid, from, route[index])) return route[index]
  }
  return undefined
}

/** Whether `to` (or an adjacent cell) is reachable on foot within `limit` expanded cells (e.g., same ET room). */
export function canReach(grid, from, to, limit = 4000) {
  if (!grid || !from || !to) return false
  if (from.x === to.x && from.y === to.y) return true
  // In another area altogether: no search can find a way (areasOf).
  if (reachableGoal(grid, from, to, 3) === null) return false
  const walk = (x, y) => isWalkable(grid, x, y)
  if (findPath(walk, grid.width, grid.height, from, to)) return true
  const goal = walk(to.x, to.y) ? to : nearestWalkable(walk, grid.width, grid.height, to, 3)
  if (!goal) return false
  return Boolean(planRoute(walk, grid.width, grid.height, from, goal, limit))
}

/** Finds the closest visible warp portal reachable in the current room/area (used for ET floor gates). */
export function findReachablePortal(grid, from, units, maxRange = 50) {
  if (!from) return undefined
  const portals = [...units]
    .filter(unit => portalSprites.has(unit.job) && unit.kind !== 0 && unit.kind !== 5 && unit.position && distance(from, unit.position) <= maxRange)
    .sort((a, b) => distance(from, a.position) - distance(b.position, from))
  for (const portal of portals) {
    if (!grid || canReach(grid, from, portal.position)) return portal
  }
  return undefined
}

/**
 * Finds a specific NPC by sprite + name (preventing sprite-ID collisions such as Prontera's `MVP Cards` vs
 * `Warper#prt` both using sprite 811, or `e_tower`'s `Purification Stone#et1` vs `Tower Protection Stone` on 406).
 * When an NPC's name is non-empty it must match `namePattern`; when empty (before a name packet arrives) it must
 * stand within `maxDist` cells of `near`.
 */
export function findNamedNpc(units, { sprites, namePattern, near, maxDist = 4 } = {}) {
  const spriteSet = sprites ? new Set(sprites) : undefined
  let best
  let bestScore = Infinity
  for (const unit of units) {
    if (unit.kind === 0 || unit.kind === 5) continue
    if (spriteSet && !spriteSet.has(unit.job)) continue
    if (near && (!unit.position || distance(unit.position, near) > maxDist)) continue
    const name = unit.name || ""
    if (namePattern && (name ? !namePattern.test(name) : !near)) continue
    const dist = near && unit.position ? distance(unit.position, near) : 0
    // Prefer units whose name already matches, then closest to the expected landmark coordinate.
    const score = (namePattern && !name ? 1000 : 0) + dist
    if (score < bestScore) {
      best = unit
      bestScore = score
    }
  }
  return best
}

// Known Endless Tower room exit gates across 1@tower..4@tower (5x5 room grid), 5@tower (Lucid Crystal), and 6@tower.
const towerGateCols = [12, 96, 184, 270, 355]
const towerGateRows = [393, 309, 222, 138, 51]

/**
 * Returns the Endless Tower exit gate coordinate for the room containing `position`, even when the gate sits
 * beyond rAthena's 14-cell client view radius (`1F` spawn is ~54 cells from `1FGate102tower`).
 */
export function towerGateFor(map, grid, position) {
  if (!position) return undefined
  const clean = normalizeMapName(map)
  if (clean === "5@tower") return { x: 106, y: 109 }
  if (clean === "6@tower") {
    const gate = { x: 32, y: 100 }
    return !grid || canReach(grid, position, gate, 5000) ? gate : undefined
  }
  if (!/^[1-4]@tower$/.test(clean)) return undefined

  const col = position.x < 85 ? 0 : position.x < 171 ? 1 : position.x < 257 ? 2 : position.x < 342 ? 3 : 4
  const row = position.y >= 345 ? 0 : position.y >= 260 ? 1 : position.y >= 175 ? 2 : position.y >= 90 ? 3 : 4
  const gateForCell = (c, r) => {
    if (clean === "4@tower" && c === 4 && r === 4) return undefined // 4@tower ends at 99F
    return { x: clean === "4@tower" && c === 3 && r === 4 ? 271 : towerGateCols[c], y: towerGateRows[r] }
  }

  const primary = gateForCell(col, row)
  if (primary && (!grid || canReach(grid, position, primary, 5000))) return primary
  if (!grid) return primary

  // Fallback: check remaining gates sorted by distance in case a room boundary shifted slightly.
  const candidates = []
  for (let r = 0; r < towerGateRows.length; r++) {
    for (let c = 0; c < towerGateCols.length; c++) {
      if (c === col && r === row) continue
      const g = gateForCell(c, r)
      if (g) candidates.push(g)
    }
  }
  candidates.sort((a, b) => distance(position, a) - distance(position, b))
  for (const gate of candidates) {
    if (canReach(grid, position, gate, 5000)) return gate
  }
  return undefined
}

/**
 * Picks the best ground cell within `maxRange` for an AoE spell (`splashRadius`), maximizing total enemies hit
 * (with MVPs weighted heavily). Returns `{ x, y, count, target }` or undefined if none are in range.
 */
export function findDenseCluster(monsters, from, maxRange = 9, splashRadius = 4) {
  if (!from) return undefined
  const inRange = monsters.filter(mob => mob.position && !mob.dead && distance(from, mob.position) <= maxRange)
  if (!inRange.length) return undefined
  let best
  let bestScore = -1
  for (const center of inRange) {
    let count = 0
    let score = 0
    for (const mob of monsters) {
      if (!mob.position || mob.dead) continue
      if (distance(center.position, mob.position) <= splashRadius) {
        count++
        score += isMvpMob(mob.job, mob.maxHp) ? 3.5 : 1
      }
    }
    // Slight preference for closer clusters when tied so casts land reliably.
    score -= distance(from, center.position) * 0.02
    if (score > bestScore) {
      bestScore = score
      best = { x: center.position.x, y: center.position.y, count, target: center }
    }
  }
  return best
}

/**
 * Finds a safe kiting cell for ranged DPS / casters when monsters close in: maximizes distance from the nearest
 * threat while keeping close enough to `anchor` (party leader or current area) and avoiding portals.
 */
export function kiteCell(grid, from, threats, { anchor = from, avoid = () => false, desired = 7 } = {}) {
  if (!grid || !from || !threats.length) return undefined
  const walk = (x, y) => isWalkable(grid, x, y)
  let best
  let bestScore = -Infinity
  for (let angle = 0; angle < 16; angle++) {
    const theta = (angle * Math.PI * 2) / 16
    for (const step of [4, 6, 8]) {
      const cell = { x: Math.round(from.x + Math.cos(theta) * step), y: Math.round(from.y + Math.sin(theta) * step) }
      if (!walk(cell.x, cell.y) || avoid(cell)) continue
      if (!findPath(walk, grid.width, grid.height, from, cell)) continue
      let closestThreat = Infinity
      for (const mob of threats) {
        if (mob.position) closestThreat = Math.min(closestThreat, distance(cell, mob.position))
      }
      const anchorDist = anchor ? distance(cell, anchor) : 0
      // Prefer staying at `desired` range from threats and within ~10 cells of the party anchor.
      const score = Math.min(closestThreat, desired + 2) * 3 - Math.max(0, anchorDist - 10) * 1.5
      if (score > bestScore) {
        bestScore = score
        best = cell
      }
    }
  }
  return best
}

/** Picks a natural non-overlapping formation cell near `anchor` based on the bot's combat archetype. */
export function formationSpot(grid, anchor, archetype, occupied = [], random = Math.random) {
  if (!grid || !anchor) return undefined
  const [minR, maxR] = archetype === "tank" ? [1, 3]
    : archetype === "melee" ? [2, 4]
    : archetype === "support" ? [2, 4]
    : [4, 6]
  const busy = cell => occupied.some(pos => pos && pos.x === cell.x && pos.y === cell.y)
  for (let tries = 0; tries < 24; tries++) {
    const angle = random() * Math.PI * 2
    const radius = minR + random() * (maxR - minR)
    const cell = { x: Math.round(anchor.x + Math.cos(angle) * radius), y: Math.round(anchor.y + Math.sin(angle) * radius) }
    if (isWalkable(grid, cell.x, cell.y) && !busy(cell)) return cell
  }
  return wanderTarget(grid, anchor, maxR, random, 20, busy)
}
