// @ts-check
// Bifrost fork, living world (spec 01, "Cards", slots): how this install names maps, items and monsters, read from
// the host's own English text tables in .bifrost/locale/en (built by server/locale/build.mjs from the player's
// game files), so a card names an item, a monster or a town by id and each install shows its own words
// (CONVENTIONS, "Content is data"). A name a table lacks is undefined, and the card that needs it is skipped. The
// tables are read once, by understand/install.mjs, for Town talk and Being understood alike. It only reads them; it
// must not write anything or reach into bots.
import { loadInstallTables } from "./understand/install.mjs"
export { gameWords, installNames, loadInstallTables, readInstallTables } from "./understand/install.mjs" // Being understood (spec 02) reads skill, job and full item names beside these

/** How many steps past a town a hunting ground may lie and still count as near it. */
export const nearbyReach = 2

/**
 * The monsters of the hunting grounds near each town, from the leveling table's spots: each spot has the route to it
 * from Prontera (`routeFromProntera` in server/locale/leveling.mjs), so a spot is near the last town its route
 * passes, when at most two steps follow, or near Prontera when it passes none.
 * @param {unknown} spots  the leveling table's `spots`
 * @param {Iterable<string>} towns  the maps with a fact sheet
 * @returns {Map<string, number[]>}
 */
export function nearbyMonsters(spots, towns) {
  const known = new Set(towns)
  /** @type {Map<string, Set<number>>} */
  const found = new Map()
  for (const spot of Array.isArray(spots) ? spots : []) {
    if (!spot || known.has(spot.map) || !Array.isArray(spot.route) || !Array.isArray(spot.monsters)) continue
    let last = -1
    spot.route.forEach((/** @type {{ to?: string }} */ step, /** @type {number} */ index) => {
      if (known.has(step?.to ?? "")) last = index
    })
    const town = last === -1 ? "prontera" : spot.route[last].to
    if (!known.has(town) || spot.route.length - 1 - last > nearbyReach) continue
    const ids = found.get(town) ?? new Set()
    for (const entry of spot.monsters) if (Array.isArray(entry) && Number.isInteger(entry[0])) ids.add(entry[0])
    found.set(town, ids)
  }
  return new Map([...found].map(([town, ids]) => [town, [...ids]]))
}

/**
 * The install's names, for lines.mjs `fillLine`, from tables already read (understand/install.mjs): the layer reads
 * the install once and gives the same tables to Town talk and to Being understood.
 * @param {import("./understand/install.mjs").Tables} tables
 * @param {{ towns?: Iterable<string> }} [wanted]  the towns with a fact sheet, for the monsters near each
 * @returns {import("./lines.mjs").Names}
 */
export function namesFrom(tables, { towns = [] } = {}) {
  const nearby = nearbyMonsters(tables.spots, towns)
  return {
    map: id => tables.maps.get(id),
    item: id => tables.items.get(id)?.name,
    monster: id => tables.monsters.get(id),
    nearbyMonsters: town => nearby.get(town),
  }
}

/**
 * The install's names, read from its tables: for a caller that reads them on its own (the Town talk page). The
 * monster's name comes from the leveling table, then the entities table, which names every monster (a boss or a
 * dungeon's own, such as Pharaoh); a player's view id there is no monster.
 * @param {string} root  the checkout, which holds .bifrost
 * @param {{ itemIds?: Iterable<number>, towns?: Iterable<string> }} [wanted]  the towns with a fact sheet; every item is read
 * @returns {Promise<import("./lines.mjs").Names>}
 */
export async function loadNames(root, { towns = [] } = {}) {
  return namesFrom(await loadInstallTables(root), { towns })
}

/**
 * The item ids a set of cards names in its lines, so only their names are read.
 * @param {Iterable<import("./cards.mjs").Card>} cards
 */
export function itemsNamed(cards) {
  const ids = new Set()
  for (const card of cards) for (const beat of card.beats) for (const message of beat.say.flat()) for (const part of message.parts) if ("slot" in part && part.slot === "item") ids.add(part.id)
  return ids
}
