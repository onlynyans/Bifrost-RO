// @ts-check
// Bifrost fork, living world (spec 01, "Cards", slots): how this install names maps, items and monsters, read from
// the host's own English text tables in .bifrost/locale/en (built by server/locale/build.mjs from the player's
// game files), so a card names an item, a monster or a town by id and each install shows its own words
// (CONVENTIONS, "Content is data"). A name a table lacks is undefined, and the card that needs it is skipped. It
// only reads those tables; it must not write anything or reach into bots.
import { readFile } from "node:fs/promises"
import path from "node:path"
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
 * The install's names, for lines.mjs `fillLine`.
 * @param {string} root  the checkout, which holds .bifrost
 * @param {{ itemIds?: Iterable<number>, towns?: Iterable<string> }} [wanted]  the items the cards name, and the towns
 * @returns {Promise<import("./lines.mjs").Names>}
 */
export async function loadNames(root, { itemIds = [], towns = [] } = {}) {
  const folder = path.join(root, ".bifrost", "locale", "en")
  const read = async (/** @type {string} */ name) => {
    try {
      return JSON.parse(await readFile(path.join(folder, name), "utf8"))
    } catch {
      return undefined
    }
  }
  const maps = (await read("maps.json")) ?? {}
  const leveling = (await read("leveling.json")) ?? {}
  const monsters = leveling.monsters ?? {}
  // The leveling table names only monsters of its hunting spots; the entities table names every monster, so a card
  // may name a boss or a dungeon's own monster (Pharaoh, the Incarnation of Morocc). Leveling's name comes first.
  const entities = (await read("entities.json")) ?? {}
  /** @type {Map<number, string>} */
  const monsterNames = new Map()
  for (const [id, entity] of Object.entries(entities)) {
    if (entity?.kind === "monster" && typeof entity.name === "string" && entity.name) monsterNames.set(Number(id), entity.name)
  }
  // Items are kept in chunks by id; the index says how large a chunk is. Only the chunks the cards need are read.
  const chunkSize = (await read("items/index.json"))?.chunkSize
  /** @type {Map<number, string>} */
  const items = new Map()
  const ids = [...new Set(itemIds)]
  if (Number.isInteger(chunkSize) && chunkSize > 0) {
    for (const chunk of new Set(ids.map(id => Math.floor(id / chunkSize)))) {
      const table = await read(`items/${chunk}.json`)
      for (const id of ids) if (typeof table?.[id]?.name === "string" && table[id].name) items.set(id, table[id].name)
    }
  }
  const nearby = nearbyMonsters(leveling.spots, towns)
  const text = (/** @type {unknown} */ value) => (typeof value === "string" && value ? value : undefined)
  return {
    map: id => text(maps[id]),
    item: id => items.get(id),
    monster: id => text(monsters[id]?.name) ?? monsterNames.get(id),
    nearbyMonsters: town => nearby.get(town),
  }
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
