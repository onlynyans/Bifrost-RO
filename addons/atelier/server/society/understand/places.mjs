// @ts-check
// Atelier (spec 02, "Where is ...?" and "Truth"): the fact readers for places, as pure functions
// over plain views. Where a Kafra, a Tool Dealer, a helper NPC a bot has seen, a job change place, a dungeon or a
// town is from the player (or "from here"), in words: a direction, a distance, the district or the part of town by
// compass from the map's middle; a building's street door; and for another map, the first step of the way when it
// is one the fork can vouch for (a walk out through an exit, a Kafra teleport from his table, a boat), else only the
// town it is reached from, else "I don't know". Kafras and Tool Dealers come from his tables, routes from his
// `planWorldRoute` over the live travel graph, with a cache checked against the graph's own arrays. It must not
// reach into bots, read files or read a clock.
import { kafras, toolDealers } from "../../../../../server/bots/errands.mjs"
import { distance } from "../../../../../server/bots/navigation.mjs"
import { isTransitBlocked, officialTransitNpcs, planWorldRoute } from "../../../../../server/bots/travel.mjs"

/** Under this many cells a place is "just over there"; up to `shortWalk`, "a short walk"; beyond, "a fair walk". */
export const nearby = 15
export const shortWalk = 50
/** The route cache holds at most this many answers (spec 02, "In memory only"). */
export const routeCacheMost = 2000
const compassWords = ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"]
const countWords = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]
/** His official boats: the ships, the Izlude sailor and Fisk. The Endless Tower stone and its keeper are not a way a bot would send a player, so they are left out. */
const boats = new Set(officialTransitNpcs.filter(npc => /^(ship|sailor|fisk)/i.test(npc.id)).map(npc => npc.id))

/** @typedef {{ x: number, y: number }} Cell */

/**
 * Which way `to` lies from `from`, in eight compass words; y grows north, as rAthena counts cells.
 * @param {Cell} from
 * @param {Cell} to
 */
export function compass(from, to) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  return compassWords[(Math.round(angle / (Math.PI / 4)) + 8) % 8]
}

/**
 * How far, in words, never as "steps": straight-line cells by his Euclidean `distance` (server/bots/navigation.mjs).
 * @param {number} cells
 */
export function distanceWords(cells) {
  return cells < nearby ? "just over there" : cells <= shortWalk ? "a short walk" : "a fair walk"
}

/**
 * The part of town a cell is in, by compass from the map's middle, in thirds: "the north-west of town", "the
 * middle of town". The fallback where no checked district name covers the cell (spec 02).
 * @param {Cell} cell
 * @param {{ width: number, height: number }} size  the bot's map grid
 */
export function partOfTown(cell, size) {
  const across = cell.x < size.width / 3 ? "west" : cell.x >= (size.width * 2) / 3 ? "east" : ""
  const up = cell.y < size.height / 3 ? "south" : cell.y >= (size.height * 2) / 3 ? "north" : ""
  if (!across && !up) return "the middle of town"
  return `the ${up && across ? `${up}-${across}` : up || across} of town`
}

/**
 * How a district is said after a place, with its preposition and article (the lead's decision for 2b): "on West
 * Street", "in Central Square", "in the Southwest Quarter", "at the North Caravan Gate", "by the Central Fountain".
 * The name's last word decides first, since names of one kind end differently ("South Gate Road" is a gate); else
 * the kind his districts and the fork's areas give.
 * @param {{ name: string, kind?: string }} district
 */
export function wherePhrase(district) {
  const last = district.name.split(" ").at(-1)?.toLowerCase() ?? ""
  if (["road", "street", "avenue", "walk", "path", "lane", "bridge", "boulevard", "beachfront", "row"].includes(last)) return `on ${district.name}`
  if (["square", "plaza", "courtyard", "market"].includes(last)) return `in ${district.name}`
  if (["quarter", "meadow", "ruins", "gardens", "garden", "park", "district", "village"].includes(last)) return `in the ${district.name}`
  if (["gate", "pier", "dock", "docks", "station", "harbor", "harbour"].includes(last)) return `at the ${district.name}`
  if (["fountain", "sanctuary", "tower", "church", "castle", "well", "tree", "statue", "shrine", "temple"].includes(last)) return `by the ${district.name}`
  switch (district.kind) {
    case "avenue":
    case "scenic": return `on ${district.name}`
    case "quarter": return `in the ${district.name}`
    case "gate":
    case "docks":
    case "landmark": return `at the ${district.name}`
    default: return `in ${district.name}`
  }
}

/** Where in town a cell is, as a whole phrase: its district, or the part of town by compass. @param {{ name: string, kind?: string } | undefined} district @param {Cell} cell @param {{ width: number, height: number } | undefined} size */
export function whereInTown(district, cell, size) {
  if (district) return wherePhrase(district)
  return size ? `in ${partOfTown(cell, size)}` : undefined
}

/** "one more", "four more". @param {number} count */
export const moreWords = count => `${countWords[count] ?? count} more`

/**
 * One route answer: the first step's phrase and where it takes the player, or undefined when the first step is not
 * one the fork vouches for.
 * `first` is a verb phrase a line goes on from with "to" and `to`: "head out the west exit", "ask the Kafra to send
 * you"; `arrives` is whether that one step reaches the place asked for.
 * @typedef {{ kind: "walk" | "kafra" | "boat" | "warper", first: string, to: string, arrives: boolean }} RouteFacts
 */

/**
 * Route phrases over a travel graph, with the cache (spec 02, "Truth": cached by start, goal, whether a Warper was
 * seen and the Warper's mode; an entry holds the array `graph.get(start)` gave, and is dropped when that array is
 * no longer the same one, since his `updateTopology` puts new arrays there when it rebuilds).
 * @param {Map<string, readonly any[]>} graph  his live `travelGraph`
 * @param {{ map: (id: string) => string | undefined }} names
 */
export function createRoutes(graph, names) {
  /** @type {Map<string, { array: readonly any[] | undefined, facts: RouteFacts }>} */
  const cache = new Map()
  /**
   * @param {string} from
   * @param {string} to
   * @param {{ warper?: { position: Cell, mode: "all" | "towns_only" }, size?: { width: number, height: number }, origin?: Cell }} [options]
   *   `warper`: one seen on `from`, the only Warper a route may use
   * @returns {RouteFacts | undefined}
   */
  function first(from, to, options = {}) {
    // The key holds everything the phrase is built from: the maps, the Warper seen and its mode, and where an exit's
    // side is measured from (the map's middle when its size is known, else the asker's cell).
    const warper = options.warper ? `${options.warper.mode}@${options.warper.position.x},${options.warper.position.y}` : ""
    const measure = options.size ? `${options.size.width}x${options.size.height}` : options.origin ? `${options.origin.x},${options.origin.y}` : ""
    const key = `${from}|${to}|${warper}|${measure}`
    const array = graph.get(from)
    const kept = cache.get(key)
    if (kept && kept.array === array && kept.array !== undefined) return kept.facts
    // His planner takes `visibleWarper` without a default, so its inferred options type leaves it out.
    const planning = /** @type {any} */ (options.warper ? { visibleWarper: { id: undefined, position: options.warper.position, mode: options.warper.mode } } : {})
    const plan = planWorldRoute(graph, from, to, planning)
    const facts = plan ? stepFacts(plan.steps[0], to, options, names) : undefined
    // A missing answer is never kept: the graph, the Warper or the map names may have it next time.
    if (!facts) return undefined
    cache.delete(key)
    cache.set(key, { array, facts })
    if (cache.size > routeCacheMost) cache.delete(cache.keys().next().value ?? "")
    return facts
  }
  return { first, size: () => cache.size }
}

/**
 * The phrase for a route's first step, if the fork vouches for it: a walk out through an exit that is not on his
 * blocked transit list (or is the goal itself), a Kafra teleport, one of his boats, or a Warper seen on the map.
 * @param {any} step
 * @param {string} goal
 * @param {{ size?: { width: number, height: number }, origin?: Cell }} options
 * @param {{ map: (id: string) => string | undefined }} names
 * @returns {RouteFacts | undefined}
 */
function stepFacts(step, goal, options, names) {
  if (!step) return undefined
  const to = names.map(step.to)
  if (!to) return undefined
  if (step.kind === "portal") {
    if (step.to !== goal && isTransitBlocked(step.to)) return undefined
    const spot = step.spot
    if (!spot) return undefined
    const middle = options.size ? { x: options.size.width / 2, y: options.size.height / 2 } : options.origin
    if (!middle) return undefined
    // "head out the west exit to Prontera Field": measured from the map's middle, or from where the asker stands when
    // the map's size is unknown; "the exit to the west to ..." read badly (the checker's review of 2b).
    return { kind: "walk", first: `head out the ${compass(middle, spot)} exit`, to, arrives: step.to === goal }
  }
  if (step.kind === "npc" && typeof step.id === "string" && step.id.startsWith("kafra:")) return { kind: "kafra", first: "ask the Kafra to send you", to, arrives: step.to === goal }
  if (step.kind === "npc" && boats.has(step.id)) return { kind: "boat", first: "take the boat", to, arrives: step.to === goal }
  if (step.kind === "warper") return { kind: "warper", first: "ask the Warper to send you", to, arrives: step.to === goal }
  return undefined
}

/**
 * @typedef {object} PlaceView  where the question is asked, and what the bot knows of the town
 * @property {string} map  the bot's map
 * @property {Cell} [origin]  the player's cell if the bot sees them, else the bot's own; none for a route asked from another town
 * @property {boolean} fromPlayer  whether `origin` is the player's
 * @property {{ width: number, height: number }} [size]  the bot's map grid, for the part of town
 * @property {(map: string, cell: Cell) => { name: string, kind?: string } | undefined} [districtAt]  the district at a cell (Town talk's `districtAt`, facts.mjs)
 * @property {(helper: string, map: string) => readonly Cell[]} [seen]  helper NPCs a wrapped bot saw on the map
 * @property {{ warper?: { position: Cell, mode: "all" | "towns_only" } }} [routing]
 * @typedef {object} PlaceFacts
 * @property {"here" | "door" | "route" | "town" | "already" | "unknown"} kind
 * @property {string} [name]
 * @property {string} [direction]
 * @property {string} [distance]
 * @property {string} [where]
 * @property {string} [town]
 * @property {string} [others]
 * @property {string} [needs]
 * @property {string} [routeFirst]
 * @property {string} [routeTo]
 * @property {string} [routeKind]
 * @property {boolean} [routeArrives]
 */

/**
 * Where a place is, as an answer may say it.
 * @param {string} id  a place id from the matcher: kafra, tooldealer, warper, healer, jobmaster, job:x, dungeon:x, town:x
 * @param {PlaceView} view
 * @param {{ places: import("./content.mjs").Places, names: { map: (id: string) => string | undefined, job: (id: number) => string | undefined },
 *   routes?: ReturnType<typeof createRoutes> }} context
 * @returns {PlaceFacts}
 */
export function placeFacts(id, view, context) {
  const { places, names } = context
  const townName = names.map(view.map)
  /**
   * Facts for a cell on the map asked about; with no cell to measure from (a route asked "from" another town), only
   * the town it is in.
   * @param {Cell} cell @param {"here" | "door"} kind @param {string} name
   * @returns {PlaceFacts}
   */
  const onMap = (cell, kind, name) => (!view.origin ? { kind: "town", name, town: townName } : {
    kind, name, town: townName,
    direction: distance(view.origin, cell) < 1 ? undefined : compass(view.origin, cell),
    distance: distanceWords(distance(view.origin, cell)),
    where: whereInTown(view.districtAt?.(view.map, cell), cell, view.size),
  })
  /** Facts for a place on another map. @param {string} map @param {string} name @param {string} town */
  const away = (map, name, town) => {
    const route = context.routes?.first(view.map, map, { ...view.routing, size: view.size, origin: view.origin })
    const reachedFrom = names.map(town)
    if (route) return { kind: /** @type {const} */ ("route"), name, town: reachedFrom, routeFirst: route.first, routeTo: route.to, routeKind: route.kind, routeArrives: route.arrives }
    return reachedFrom ? { kind: /** @type {const} */ ("town"), name, town: reachedFrom } : { kind: /** @type {const} */ ("unknown"), name }
  }
  const service = [...places.services, ...places.helpers].find(row => row.id === id)
  if (id === "kafra") {
    const spots = kafras[/** @type {keyof typeof kafras} */ (view.map)]?.spots ?? []
    if (!spots.length) return { kind: "unknown", name: service?.name }
    const origin = view.origin ?? spots[0]
    const nearest = [...spots].sort((a, b) => distance(origin, a) - distance(origin, b))[0]
    return { ...onMap(nearest, "here", service?.name ?? "Kafra"), others: spots.length > 1 ? moreWords(spots.length - 1) : undefined }
  }
  if (id === "tooldealer") {
    const dealer = toolDealers[/** @type {keyof typeof toolDealers} */ (view.map)]
    if (!dealer) return { kind: "unknown", name: service?.name }
    const name = service?.name ?? "Tool Dealer"
    if (dealer.map === view.map) return onMap(dealer, "here", name)
    if ("door" in dealer && dealer.door) return onMap(dealer.door, "door", name)
    // Morocc's stands on the ruins north of town in Pre-Renewal, with no door (his table's comment).
    return away(dealer.map, name, view.map)
  }
  if (service && places.helpers.some(row => row.id === id)) {
    const cells = view.seen?.(id, view.map) ?? []
    if (!cells.length) return { kind: "unknown", name: service.name }
    const origin = view.origin ?? cells[0]
    const nearest = [...cells].sort((a, b) => distance(origin, a) - distance(origin, b))[0]
    return onMap(nearest, "here", service.name)
  }
  if (id.startsWith("job:")) {
    const row = places.jobs.find(job => job.id === id.slice(4))
    if (!row) return { kind: "unknown" }
    const needs = needsWords(row.needs, names)
    if (row.town !== view.map) return { ...away(row.town, row.name, row.town), needs }
    if (row.map) return { ...away(row.map, row.name, row.town), needs }
    const at = row.door ?? row.cell
    if (!at) return { kind: "unknown", name: row.name, needs }
    return { ...onMap({ x: at[0], y: at[1] }, row.door ? "door" : "here", row.name), needs }
  }
  if (id.startsWith("dungeon:")) {
    const row = places.dungeons.find(dungeon => dungeon.id === id.slice(8))
    if (!row || !row.maps.length) return { kind: "unknown" }
    if (row.maps.includes(view.map)) return { kind: "already", name: row.name }
    return away(row.maps[0], row.name, row.town)
  }
  if (id.startsWith("town:")) {
    const map = id.slice(5)
    const name = names.map(map)
    if (!name) return { kind: "unknown" }
    if (map === view.map) return { kind: "already", name, town: name }
    return away(map, name, map)
  }
  return { kind: "unknown" }
}

/**
 * What a job change needs, in words: "job level 40 as a Mage", "base level 99 and job level 50".
 * @param {{ jobLevel?: number, job?: number, baseLevel?: number }} needs
 * @param {{ job: (id: number) => string | undefined }} names
 */
export function needsWords(needs, names) {
  const job = needs.job === undefined ? undefined : names.job(needs.job)
  if (needs.job !== undefined && !job) return undefined
  const parts = []
  if (needs.baseLevel) parts.push(`base level ${needs.baseLevel}`)
  if (needs.jobLevel) parts.push(`job level ${needs.jobLevel}${job ? ` as ${/^[AEIOU]/.test(job) ? "an" : "a"} ${job}` : ""}`)
  return parts.length ? parts.join(" and ") : undefined
}
