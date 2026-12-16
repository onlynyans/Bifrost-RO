// @ts-check
// Atelier's own town layout: where the world's town bots live and how strongly each spot draws them. The
// upstream's town list (`townZones` in bots/world.mjs) and its district list (`cityDistricts` in bots/cities.mjs)
// stay as their owner writes them; each is passed through a function here (`withAtelierTowns`, `withAtelierDistricts`)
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
export const atelierHomeLayout = upstream => upstream * 100 + forkLayout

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
      // Beside the clock tower: a few at its door (140,134), the rest on its west and east sides. These are not by
      // the canals, which ring the inner town (x 58-87 and 188-221, y 58-94 and 194-223; seen in the test world
      // 2026-12-11, recordings/batch3-1e/). The upstream's one spot of 16 cells here reached the Kafra's square,
      // and its sitters crowded the Kafra.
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
  // Buffers (Priests and High Priests, two of his 26 jobs) already make about one in thirteen bots, so hunters take a
  // third of the rest for about three in ten overall.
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
export function withAtelierTowns(upstream) {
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
 * The upstream's district names that claim something the town doesn't have, or has elsewhere, with the fork's
 * plain names in their place (spec 01, "Changes after phase 0, phase 1a and the research"). Each was found by the
 * fork's research (docs/living-world/world/towns.md, "Upstream district names" under each town): a fountain no
 * source records, a market, pond, bridge, shrine or harbour nobody places there, a guild or inn that stands on the
 * other side of town. His wanderers say district names aloud (`cityExplore` in server/bots/social.mjs), so a false
 * one is a false line. The district stays where it is; only its words change. A kind changes only where the kind
 * itself claims the false thing (a "market" with no market), and then to one his vending spots treat the same way
 * (`pickVendingSpot` in server/bots/cities.mjs prefers market, avenue, plaza and gate alike), so no bot moves.
 * Names marked unsure there are replaced too where they name a feature: dropping a claim is harmless, saying a
 * wrong one is the bug. A look in game can give a name back. Not offered upstream (the host's decision, 2026-12-10).
 * @type {Record<string, Record<string, { name: string, kind?: string }>>}
 */
export const districtRenames = {
  prontera: {
    "West Market Street": { name: "West Street", kind: "avenue" },
    "East Market Boulevard": { name: "East Street", kind: "avenue" },
    "Southeast Fountain Walk": { name: "Southeast Quarter" },
  },
  izlude: { "South Harbor": { name: "South Quarter", kind: "quarter" } },
  payon: { "East Pond Walk": { name: "East Walk" }, "West Pines": { name: "West Quarter" } },
  geffen: { "South Gate Plaza": { name: "South Plaza" } },
  morocc: {
    "Central Bazaar": { name: "Central Square" },
    "East Oasis Walk": { name: "East Walk" },
    "Southwest Inn Quarter": { name: "Southwest Quarter" },
  },
  alberta: { "Merchant Guild Row": { name: "West Street", kind: "avenue" } },
  aldebaran: { "East Canal Walk": { name: "East Walk" }, "North Bridge": { name: "North Road" } },
  yuno: { "East Library Walk": { name: "East Quarter" } },
  lighthalzen: {
    "Uptown Plaza": { name: "South Plaza" },
    "Uptown Park": { name: "East Quarter", kind: "quarter" },
    "Central Fountain": { name: "Central Square" },
  },
  rachel: { "Central Fountain": { name: "Central Square" }, "West Market": { name: "West Street", kind: "avenue" } },
  xmas: { "Christmas Tree Plaza": { name: "Town Square" } },
  veins: { "North Archway": { name: "North Quarter", kind: "quarter" }, "South Gate": { name: "South Street", kind: "avenue" } },
  amatsu: { "Cherry Blossom Bridge": { name: "West Walk" } },
  gonryun: {
    "Central Pavilion": { name: "Central Square" },
    "North Shrine Path": { name: "North Path" },
    "South Cloud Gate": { name: "South Square", kind: "plaza" },
  },
  louyang: { "Observatory Terrace": { name: "West Quarter", kind: "quarter" }, "Market Promenade": { name: "North Promenade", kind: "avenue" } },
  ayothaya: { "Canal Pier": { name: "East Quarter", kind: "quarter" }, "Shrine Walk": { name: "South Walk" } },
  umbala: { "Chief's Plaza": { name: "Village Square" }, "Tree Archway": { name: "North Path" } },
  niflheim: { "West Lantern Road": { name: "West Road" } },
}

/**
 * The fork's city districts from the upstream's: Prontera gains the open avenue south-west of the fountain, home
 * to part of its crowd, right after the south-west quarter, and the false names above give way to plain ones.
 * @template {Record<string, any[]>} Districts
 * @param {Districts} districts
 * @returns {Districts}
 */
export function withAtelierDistricts(districts) {
  const list = districts.prontera
  if (list) {
    const at = list.findIndex(district => district.name === "Southwest Quarter")
    list.splice(at < 0 ? list.length : at + 1, 0, { name: "South Avenue", x: 119, y: 117, radius: 12, kind: "avenue" })
  }
  for (const [town, renames] of Object.entries(districtRenames)) {
    for (const district of districts[town] ?? []) {
      const rename = renames[district.name]
      if (!rename) continue
      district.name = rename.name
      if (rename.kind) district.kind = rename.kind
    }
  }
  return districts
}

/**
 * Names for the parts of a town the fork's layout fills that lie in none of the upstream's districts: 30 of the 40
 * crowd spots in Prontera did (phase 1b's finding), so a card asking for a district, or saying `{district}`, fitted
 * few bots there. These name places for Town talk's facts only (addons/atelier/server/society/facts.mjs); they are not joined
 * to his district list, so his wanderers walk and his vendors sit where they did. Most widen one of his districts
 * under its own name (the fountain's crowd stands up to 17 cells from his "Central Fountain", whose circle is 14),
 * and the rest name a corner of town plainly, claiming nothing in it. Each circle was drawn round the crowd spots
 * above that it names.
 * @type {Record<string, { name: string, x: number, y: number, radius: number, kind: string }[]>}
 */
export const forkAreas = {
  prontera: [
    // The fountain's four crowds, on every side of the basin (146-166 x 194-214).
    { name: "Central Fountain", x: 156, y: 204, radius: 22, kind: "plaza" },
    // The main avenue between the fountain and the south gate road: 156,154 and 156,138, then 157,106 and 157,94.
    { name: "Main Avenue", x: 156, y: 146, radius: 12, kind: "avenue" },
    { name: "Main Avenue", x: 157, y: 100, radius: 10, kind: "avenue" },
    // The last of the avenue before the south gate (156,22): 157,64 and 157,52.
    { name: "South Gate Road", x: 157, y: 56, radius: 12, kind: "gate" },
    // The streets west of the south gate road: 116,96, 117,71 and 111,60; and the south-west corner, 57,58.
    { name: "Southwest Quarter", x: 115, y: 80, radius: 22, kind: "quarter" },
    { name: "Southwest Quarter", x: 57, y: 58, radius: 10, kind: "quarter" },
    // The Priests' spots before the church, 205,309 and 217,295 (its door is at 237,317).
    { name: "Prontera Sanctuary", x: 213, y: 302, radius: 14, kind: "landmark" },
    // The avenue from the fountain toward the castle: 156,234, 155,246 and 155,258.
    { name: "North Castle Avenue", x: 155, y: 246, radius: 14, kind: "avenue" },
    // The south-east: 230,58, 252,61, 230,84 and 245,80; then 204,108 and 238,129.
    { name: "Southeast Quarter", x: 239, y: 70, radius: 20, kind: "quarter" },
    { name: "Southeast Quarter", x: 221, y: 118, radius: 22, kind: "quarter" },
    // Small groups in the open corners: 95,299 and 53,255; 276,323 and 254,253; 108,156; 204,180.
    { name: "Northwest Quarter", x: 95, y: 299, radius: 10, kind: "quarter" },
    { name: "Northwest Quarter", x: 53, y: 255, radius: 10, kind: "quarter" },
    { name: "Northeast Quarter", x: 276, y: 323, radius: 10, kind: "quarter" },
    { name: "Northeast Quarter", x: 254, y: 253, radius: 10, kind: "quarter" },
    { name: "West Quarter", x: 108, y: 156, radius: 10, kind: "quarter" },
    { name: "East Quarter", x: 204, y: 180, radius: 10, kind: "quarter" },
    // Every cell of a crowd spot lies in the district its centre is in: where the circles above leave a spot's edge
    // outside every district, the spot itself is added under that name (the lead's review of phase 1e found 5.4% of
    // the spots' cells in none). The fork-society-facts test checks every cell.
{ name: "Central Fountain", x: 139, y: 204, radius: 7, kind: "plaza" },
    { name: "Central Fountain", x: 173, y: 204, radius: 7, kind: "plaza" },
    { name: "Main Avenue", x: 156, y: 154, radius: 5, kind: "avenue" },
    { name: "Main Avenue", x: 156, y: 138, radius: 5, kind: "avenue" },
    { name: "Southwest Quarter", x: 116, y: 96, radius: 8, kind: "quarter" },
    { name: "Southwest Quarter", x: 111, y: 60, radius: 7, kind: "quarter" },
    { name: "Prontera Sanctuary", x: 205, y: 309, radius: 6, kind: "landmark" },
    { name: "Main Avenue", x: 157, y: 106, radius: 6, kind: "avenue" },
    { name: "Main Avenue", x: 157, y: 94, radius: 6, kind: "avenue" },
    { name: "North Castle Avenue", x: 156, y: 234, radius: 6, kind: "avenue" },
    { name: "North Castle Avenue", x: 155, y: 258, radius: 6, kind: "avenue" },
    { name: "Southeast Quarter", x: 230, y: 58, radius: 6, kind: "quarter" },
    { name: "Southeast Quarter", x: 252, y: 61, radius: 6, kind: "quarter" },
    { name: "Southeast Quarter", x: 230, y: 84, radius: 6, kind: "quarter" },
    { name: "Southeast Quarter", x: 204, y: 108, radius: 6, kind: "quarter" },
    { name: "Southeast Quarter", x: 238, y: 129, radius: 6, kind: "quarter" },
    { name: "Chivalry Square", x: 60, y: 324, radius: 6, kind: "landmark" },
  ],
  // Batch 2 (phase 1e): each crowd spot of the fork's layout, as a circle under the name of the district its centre
  // is in, so every cell of the crowd lies in that district (his districts reach 14 cells; the crowds 16 to 18).
  // Payon's second crowd, south of the square before the palace, lies in none of his, so it joins the square.
  payon: [
    { name: "Central Square", x: 152, y: 230, radius: 18, kind: "plaza" },
    { name: "Central Square", x: 152, y: 208, radius: 12, kind: "plaza" },
  ],
  geffen: [{ name: "South Plaza", x: 119, y: 59, radius: 16, kind: "plaza" }],
  morocc: [{ name: "Central Square", x: 156, y: 93, radius: 18, kind: "plaza" }],
  alberta: [{ name: "Central Plaza", x: 117, y: 56, radius: 16, kind: "plaza" }],
  // Batch 4: the same, where a crowd reaches past his district round it.
  comodo: [{ name: "Central Square", x: 209, y: 143, radius: 16, kind: "plaza" }],
  xmas: [{ name: "Town Square", x: 147, y: 134, radius: 16, kind: "plaza" }],
  louyang: [{ name: "Dragon Plaza", x: 217, y: 100, radius: 16, kind: "plaza" }],
  niflheim: [{ name: "Town Square", x: 202, y: 174, radius: 16, kind: "plaza" }],
  // Batch 3: the same; and in Al De Baran and Lighthalzen, whose many small crowds lie in none of his districts,
  // plain names by where they lie in the town (the quarters by compass), so no name claims a feature.
  aldebaran: [
    { name: "Clock Tower Square", x: 118, y: 140, radius: 5, kind: "plaza" },
    { name: "Clock Tower Square", x: 162, y: 140, radius: 5, kind: "plaza" },
    { name: "Clock Tower Square", x: 140, y: 118, radius: 8, kind: "plaza" },
    { name: "Southeast Quarter", x: 161, y: 100, radius: 4, kind: "quarter" },
    { name: "Southeast Quarter", x: 172, y: 113, radius: 4, kind: "quarter" },
    // Between the two crowds by the outdoor tables: the harness listens at 166,105.
    { name: "Southeast Quarter", x: 166, y: 106, radius: 6, kind: "quarter" },
    { name: "Southwest Quarter", x: 107, y: 123, radius: 5, kind: "quarter" },
    { name: "Southwest Quarter", x: 113, y: 114, radius: 5, kind: "quarter" },
    { name: "Southwest Quarter", x: 120, y: 105, radius: 5, kind: "quarter" },
    { name: "Southwest Quarter", x: 112, y: 100, radius: 4, kind: "quarter" },
    { name: "Northeast Quarter", x: 160, y: 190, radius: 4, kind: "quarter" },
    { name: "Northeast Quarter", x: 165, y: 175, radius: 5, kind: "quarter" },
    { name: "East Quarter", x: 169, y: 164, radius: 5, kind: "quarter" },
    { name: "East Quarter", x: 174, y: 147, radius: 5, kind: "quarter" },
    { name: "East Quarter", x: 173, y: 136, radius: 4, kind: "quarter" },
    { name: "East Quarter", x: 172, y: 118, radius: 5, kind: "quarter" },
    { name: "Southwest Quarter", x: 104, y: 118, radius: 4, kind: "quarter" },
    { name: "West Quarter", x: 97, y: 140, radius: 4, kind: "quarter" },
    { name: "West Quarter", x: 94, y: 166, radius: 4, kind: "quarter" },
    { name: "North Quarter", x: 118, y: 172, radius: 5, kind: "quarter" },
    { name: "North Quarter", x: 140, y: 170, radius: 5, kind: "quarter" },
    { name: "North Quarter", x: 162, y: 172, radius: 5, kind: "quarter" },
  ],
  yuno: [
    { name: "Central Plaza", x: 157, y: 182, radius: 18, kind: "plaza" },
  ],
  lighthalzen: [
    { name: "South Plaza", x: 158, y: 92, radius: 18, kind: "plaza" },
    { name: "West Boulevard", x: 60, y: 156, radius: 6, kind: "avenue" },
    { name: "West Quarter", x: 100, y: 156, radius: 6, kind: "quarter" },
    { name: "Central Square", x: 150, y: 156, radius: 6, kind: "plaza" },
    { name: "East Quarter", x: 200, y: 156, radius: 6, kind: "quarter" },
    { name: "Southwest Quarter", x: 100, y: 80, radius: 6, kind: "quarter" },
    { name: "Southeast Quarter", x: 210, y: 80, radius: 6, kind: "quarter" },
    { name: "Northeast Quarter", x: 190, y: 200, radius: 6, kind: "quarter" },
    { name: "Northeast Quarter", x: 210, y: 230, radius: 6, kind: "quarter" },
  ],
  rachel: [
    { name: "Central Square", x: 130, y: 110, radius: 16, kind: "plaza" },
  ],
  einbroch: [
    { name: "West Plaza", x: 64, y: 200, radius: 16, kind: "plaza" },
  ],
  hugel: [
    { name: "Central Square", x: 96, y: 145, radius: 16, kind: "plaza" },
  ],
  veins: [
    { name: "Town Square", x: 216, y: 123, radius: 16, kind: "plaza" },
  ],
}
