// @ts-check
// Bifrost fork's own town layout: where the world's town bots live and how strongly each spot draws them. The
// upstream's town list (`townZones` in bots/world.mjs) and its district list (`cityDistricts` in bots/cities.mjs)
// stay as their owner writes them; each is passed through a function here (`withForkTowns`, `withForkDistricts`)
// that returns the fork's version. Keeping the layout in this file means an upstream change to either list merges
// without touching the fork's, and the fork's changes never touch the owner's lines.
//
// Every spot was checked when it was chosen: walkable on the server's map cache and joined to its town's centre.
// `weight` is a spot's share counted in towns (an ordinary town is 1); a spot with `jobs` is mostly theirs.

/**
 * The fork's version of the way homes are dealt. Raise it whenever the layout below changes, so saved bots are
 * given homes again on the next start (each keeps its account, character, job and role).
 */
const forkLayout = 17

/**
 * The layout number saved bots carry: the upstream's own number and the fork's in one, so that a change on either
 * side deals homes again.
 * @param {number} upstream
 */
export const forkHomeLayout = upstream => upstream * 100 + forkLayout

const priests = ["Priest", "High Priest"]
const knights = ["Knight", "Lord Knight", "Crusader", "Paladin"]

/**
 * Prontera, the capital: about a quarter of all town bots, over hand-placed spots in place of the upstream's six
 * districts. The fountain itself fills 146-166 x 194-214 on the map cache, so its crowd has four small spots round
 * it, one on each side, instead of one south of it that piled them below the fountain.
 * @type {{ x: number, y: number, radius: number, weight: number, jobs?: string[] }[]}
 */
const prontera = [
  // Round the fountain.
  { x: 156, y: 219, radius: 7, weight: 0.24 },
  { x: 156, y: 189, radius: 7, weight: 0.24 },
  { x: 139, y: 204, radius: 7, weight: 0.24 },
  { x: 173, y: 204, radius: 7, weight: 0.24 },
  // Up and down the avenue south of the fountain, round 156,146.
  { x: 156, y: 154, radius: 5, weight: 0.17 },
  { x: 156, y: 138, radius: 5, weight: 0.17 },
  // The south-west streets: a little of the avenue below the fountain, and the corners round it.
  { x: 119, y: 117, radius: 8, weight: 0.35 },
  { x: 116, y: 96, radius: 8, weight: 0.4 },
  { x: 111, y: 60, radius: 7, weight: 0.3 },
  { x: 57, y: 58, radius: 8, weight: 0.2 },
  // The market street at the south gate's west side, by the Gift Merchant.
  { x: 117, y: 71, radius: 10, weight: 0.7 },
  // A handful of Priests (four or five) in a loose triangle before the church, not in one knot by its door.
  { x: 226, y: 311, radius: 6, weight: 0.05, jobs: priests },
  { x: 205, y: 309, radius: 6, weight: 0.04, jobs: priests },
  { x: 217, y: 295, radius: 6, weight: 0.03, jobs: priests },
  // The south-west quarter.
  { x: 86, y: 108, radius: 14, weight: 0.5 },
  // The south gate's crowd, up and down the avenue from 157,106 to 157,52, not in one knot at the gate.
  { x: 156, y: 78, radius: 7, weight: 0.35 },
  { x: 157, y: 106, radius: 6, weight: 0.2 },
  { x: 157, y: 94, radius: 6, weight: 0.2 },
  { x: 157, y: 64, radius: 6, weight: 0.2 },
  { x: 157, y: 52, radius: 6, weight: 0.2 },
  // The avenue from the fountain up toward the castle, 156,234 to 155,258.
  { x: 156, y: 234, radius: 6, weight: 0.28 },
  { x: 155, y: 246, radius: 6, weight: 0.28 },
  { x: 155, y: 258, radius: 6, weight: 0.28 },
  // The castle square, mostly the knightly orders; the two market streets.
  { x: 156, y: 280, radius: 14, weight: 0.68, jobs: knights },
  { x: 75, y: 205, radius: 14, weight: 0.5 },
  { x: 238, y: 205, radius: 14, weight: 0.5 },
  // Small groups over the open parts of the map no other spot reaches, most in the bottom right. Each is the most
  // open cell joined to the fountain within a few cells of the spot chosen.
  { x: 230, y: 58, radius: 6, weight: 0.18 },
  { x: 252, y: 61, radius: 6, weight: 0.18 },
  { x: 230, y: 84, radius: 6, weight: 0.18 },
  { x: 245, y: 80, radius: 6, weight: 0.18 },
  { x: 225, y: 106, radius: 6, weight: 0.18 },
  { x: 204, y: 108, radius: 6, weight: 0.18 },
  { x: 238, y: 129, radius: 6, weight: 0.18 },
  { x: 60, y: 324, radius: 6, weight: 0.1 },
  { x: 95, y: 299, radius: 6, weight: 0.1 },
  { x: 276, y: 323, radius: 6, weight: 0.1 },
  { x: 254, y: 253, radius: 6, weight: 0.1 },
  { x: 53, y: 255, radius: 6, weight: 0.1 },
  { x: 108, y: 156, radius: 6, weight: 0.1 },
  { x: 204, y: 180, radius: 6, weight: 0.1 },
]

/**
 * The other towns the fork changes. `set` changes the upstream's own spot for the town; `add` puts more spots after
 * it; `replace` puts the fork's spots in its place (the first takes its role as the town's main spot).
 * @type {Record<string, { set?: object, add?: object[], replace?: object[] }>}
 */
export const townChanges = {
  // Izlude's central square holds a little more than an ordinary town, closer in than the upstream's 16 cells.
  izlude: { set: { radius: 12, weight: 1.1 } },
  // The open square just south of Payon's crowd.
  payon: { add: [{ x: 152, y: 208, radius: 12, weight: 0.7 }] },
  aldebaran: {
    replace: [
      // The canals north of the square: a few at the bridge, the rest along the east and west canal sides. The
      // upstream's one spot of 16 cells at the bridge reached the Kafra's square, and its sitters crowded the Kafra.
      { x: 140, y: 134, radius: 5, weight: 0.25 },
      { x: 118, y: 140, radius: 5, weight: 0.2 },
      { x: 162, y: 140, radius: 5, weight: 0.2 },
      // A few in the central square below the clock tower, where the Kafra, the Warper and the Healer already draw
      // a crowd.
      { x: 140, y: 118, radius: 8, weight: 0.08 },
      // The south-east café: chairs at 158,99, 165,98 and 177,112, a bench at 171,104.
      { x: 161, y: 100, radius: 4, weight: 0.15 },
      { x: 172, y: 113, radius: 4, weight: 0.15 },
      // The south-west street, 107,123 to 123,100, and its benches and café seats round 109,103 and 116,97.
      { x: 107, y: 123, radius: 5, weight: 0.18 },
      { x: 113, y: 114, radius: 5, weight: 0.18 },
      { x: 120, y: 105, radius: 5, weight: 0.08 },
      { x: 112, y: 100, radius: 4, weight: 0.2 },
      // The east street from 160,190 down to 172,118 (its north end, 158,199, is wall on the map cache).
      { x: 160, y: 190, radius: 4, weight: 0.14 },
      { x: 165, y: 175, radius: 5, weight: 0.14 },
      { x: 169, y: 164, radius: 5, weight: 0.14 },
      { x: 174, y: 147, radius: 5, weight: 0.14 },
      { x: 173, y: 136, radius: 4, weight: 0.14 },
      { x: 172, y: 118, radius: 5, weight: 0.14 },
      // The west street inside the walls.
      { x: 104, y: 118, radius: 4, weight: 0.12 },
      { x: 97, y: 140, radius: 4, weight: 0.12 },
      { x: 94, y: 166, radius: 4, weight: 0.12 },
      // The north side, beyond the canals.
      { x: 118, y: 172, radius: 5, weight: 0.14 },
      { x: 140, y: 170, radius: 5, weight: 0.14 },
      { x: 162, y: 172, radius: 5, weight: 0.14 },
    ],
  },
  // Lighthalzen's streets: the long boulevard across the town, the plaza's two sides and uptown.
  lighthalzen: {
    add: [
      { x: 60, y: 156, radius: 6, weight: 0.15 },
      { x: 100, y: 156, radius: 6, weight: 0.15 },
      { x: 150, y: 156, radius: 6, weight: 0.15 },
      { x: 200, y: 156, radius: 6, weight: 0.15 },
      { x: 100, y: 80, radius: 6, weight: 0.15 },
      { x: 210, y: 80, radius: 6, weight: 0.15 },
      { x: 190, y: 200, radius: 6, weight: 0.12 },
      { x: 210, y: 230, radius: 6, weight: 0.12 },
    ],
  },
}

/**
 * The role of the world bot at `index`. Priests and High Priests buff in town. The first 12 keep the upstream's
 * classic town-heavy balance. After them, seven in ten bots live in a town, where players meet them, and three hunt
 * in the fields and dungeons; of the town bots two in five mostly sit. The roll is a hash of the index, not its
 * place in the round of jobs, so every job has hunters and town bots alike. Bots past the first 1,000 lean the other
 * way, two in three hunting, so a world of 2,000 has about 1,100 in town and 900 out in the world.
 * @param {number} index
 * @param {{ buffer?: boolean } | undefined} job
 */
export function roleFor(index, job) {
  if (job?.buffer) return "buffer"
  if (index < 12) return index % 4 === 3 ? "hunter" : index % 3 === 0 ? "sitter" : "wanderer"
  const roll = (Math.imul(index + 1, 2654435761) >>> 0) % 1000
  // Buffers already make about one in eleven bots, so hunters take a third of the rest for three in ten overall.
  if (roll < (index < 1000 ? 330 : 660)) return "hunter"
  return roll % 5 < 2 ? "sitter" : "wanderer"
}

/**
 * The fork's town list from the upstream's: Prontera's spots first, in place of its districts (`hub`), then every
 * other town in the upstream's order, changed as `townChanges` says. A spot after a town's first is marked `extra`,
 * so code that wants one spot per town (world.mjs `worldZoneFor`) can leave it out.
 * @template {{ map: string, hub?: boolean }} Zone
 * @param {Zone[]} upstream
 */
export function withForkTowns(upstream) {
  const spot = (map, fields, extra) => ({ map, kind: "town", ...fields, ...(extra ? { extra: true } : {}) })
  const zones = prontera.map(fields => ({ ...spot("prontera", fields, false), hub: true }))
  for (const zone of upstream) {
    if (zone.hub) continue
    const change = townChanges[zone.map]
    if (change?.replace) {
      change.replace.forEach((fields, index) => zones.push(spot(zone.map, fields, index > 0)))
      continue
    }
    zones.push(change?.set ? { ...zone, ...change.set } : { ...zone })
    for (const fields of change?.add ?? []) zones.push(spot(zone.map, fields, true))
  }
  return zones
}

/**
 * How well a home spot suits a bot of `job` given how many already live there (`load`: `total`, and `jobs` by job):
 * lower is better. A spot fills in proportion to its `weight`; a spot kept for some jobs welcomes them without the
 * usual one-of-each-job spread, and others only once it is full. `jitter` (a fixed 32-bit number for each bot and
 * spot) settles ties. Used by world.mjs `placeHome` in place of the upstream's own score.
 * @param {{ weight?: number, jobs?: string[] }} zone
 * @param {{ total: number, jobs: Map<string, number> }} load
 * @param {string} job
 * @param {number} jitter
 */
export function homeScore(zone, load, job, jitter) {
  const own = zone.jobs?.includes(job)
  const spread = own ? -3 : 2 * (load.jobs.get(job) ?? 0) + (zone.jobs ? 6 : 0)
  return load.total / (zone.weight ?? 1) + spread + (jitter / 4294967296) * 0.9
}

/**
 * The fork's city districts from the upstream's: Prontera gains the open avenue south-west of the fountain, home
 * to part of its crowd, right after the south-west quarter.
 * @template {Record<string, any[]>} Districts
 * @param {Districts} districts
 * @returns {Districts}
 */
export function withForkDistricts(districts) {
  const list = districts.prontera
  if (list) {
    const at = list.findIndex(district => district.name === "Southwest Quarter")
    list.splice(at < 0 ? list.length : at + 1, 0, { name: "South Avenue", x: 119, y: 117, radius: 12, kind: "avenue" })
  }
  return districts
}
