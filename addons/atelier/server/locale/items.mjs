// @ts-check
// Atelier's own English item text, for the iRO client's own item table (System/iteminfo.lub), which keeps a
// Korean word or full-width punctuation in a few otherwise English lines and leaves kRO's 2020 Booster Promotion
// items wholly in Korean. The upstream's table (locale/item-translations.mjs, made for ROenglishRE) and its reader
// (locale/items.mjs) stay as their owner writes them; they call into this file through one-line hooks, by way of
// addons/atelier/server/upstream.mjs. This file has a folder of its own because the upstream's locale build fingerprints it
// (`localeDir`): a change here builds the English tables again, and so does removing the fork.
//
// The same id and line number hold other text in different installs' tables (ROenglishRE's releases, the iRO
// client), so a translation only fills a line the installed table left untranslated (`keptTranslation`), unless the
// entry is marked as replacing a line that reads as English but is broken (`replacesEnglish`).
import path from "node:path"
import { fileURLToPath } from "node:url"

const greatHeroBoots = (stat, attack) => `When equipped with Great Hero's Boots, ${stat} + 10, ${attack} + 7%.`
const boosterDeleted = "(This item will be deleted at the last regular maintenance of July 2020.)"
// kRO's 2020 Booster Packs: two opening lines, a separator, the contents one per line, a separator, the deletion
// notice and, from level 30 on, the required level (one line further down when `gap` empty lines precede it).
const boosterPack = (level, contents, gap = 0) => {
  const lines = { 0: "A box specially prepared for beginners.", 1: "It contains the following items:" }
  contents.forEach((text, index) => { lines[3 + index] = text })
  const notice = 3 + contents.length + 1
  lines[notice] = boosterDeleted
  if (level) lines[notice + 1 + gap] = `Required Level : ${level}`
  return lines
}

/** Item id -> 0-based line number -> its English text (null removes a line folded into the one before it). */
const forkTranslations = Object.entries({
  // The iRO client's own table (System/iteminfo.lub) keeps a Korean word or full-width punctuation in a few
  // otherwise English lines, and leaves kRO's 2020 Booster Promotion items wholly in Korean.
  13202: { 4: "Weight : 0.2      Property : Neutral" },
  21006: { 9: "Job : Swordman Classes" },
  25462: { 0: "A free costume coupon. Please visit [Gratan Gracias] in Prontera with this." },
  12731: { 1: "STR +30, and adds a 30% chance to deal 2.5 times damage with normal melee physical attacks." },
  620004: { 10: "When equipped with Great Hero's Boots, STR + 10, ATK + 7%." },
  700018: { 9: greatHeroBoots("DEX", "ATK") },
  700019: { 9: greatHeroBoots("DEX", "ATK") },
  550015: { 10: greatHeroBoots("INT", "MATK") },
  560009: { 9: greatHeroBoots("VIT", "ATK") },
  460066: { 18: "If Geneticist Class, P.ATK +6, Melee/Ranged physical damage +20%." },
  450386: { 0: "ATK +150.", 13: "ATK +100,", 20: "ATK +100," },
  450388: { 28: "Every 2 refine level, ATK & MATK +8,", 35: "Every 2 refine level, P.ATK/S.MATK +1," },
  450389: { 42: "Every 2 refine level, ATK, MATK +8." },
  450391: { 27: "Every 2 refine level, ATK/MATK +5,", 34: "Every 2 refine level, P.ATK, S.MATK +1," },
  480070: { 2: "MDEF + 10," },
  450175: { 3: "ATK + 30, MATK + 30." },
  12541: { 1: "Weight : 1" },
  1263037: { 0: "An Adulter Fides weapon: a sword." },
  1000253: {
    0: "An exchange ticket that can be traded for a Booster Weapon.",
    1: "Bring it to [Centro] in Prontera to exchange it for one of the items below.",
    3: "Ignition Wave Booster Two-Handed Sword",
    4: "Hundred Breath Booster Spear",
    5: "Vanishing Cannon Booster Spear",
    6: "Pressure Genesis Booster Sword",
    7: "Power Tornado Booster Axe",
    8: "Arms Knuckle Booster Mace",
    9: "Acid Cannon Booster Club",
    10: "Hell's Tornado Booster Sword",
    11: "Rolling Cross Booster Katar",
    12: "Counter Assault Booster Dagger",
    13: "Triangle Bomb Booster Bow",
    14: "Magic Fatal Booster Dagger",
    15: "Crimson Strain Booster Staff",
    16: "Chain Jack Booster Staff",
    17: "Spell Bolt Booster Book",
    18: "Elemental Spell Booster Rod",
    19: "Adoramus Booster Wand",
    20: "Duplex Booster Mace",
    21: "Rampage Blaster Booster Knuckle",
    22: "Sky Net Booster Knuckle",
    23: "Arrow Booster Bow",
    24: "Sharp Bolt Booster Bow",
    25: "Rain Storm Booster Bow",
    26: "Metallic Vibration Booster Violin",
    27: "Metallic Vibration Booster Whip",
    29: boosterDeleted,
  },
  100029: boosterPack(null, [
    "1 Booster Call",
    "200 [Not For Sale] Novice Potions",
    "1 [Not For Sale] Infinite Fly Wing Box (7 Days)",
    "30 [Not For Sale] Novice Butterfly Wings",
    "2 [Not For Sale] Blue Potion Boxes (10)",
    "30 Novice Magnifiers",
    "2 [Not For Sale] Concentration Potions",
    "5 Quivers",
    "1 Costume Novice Rabbit Hood",
    "1 Costume Novice Red School Bag",
    "1 Starter Armor Box",
    "1 Metal Weapon Exchange Ticket",
    "1 Booster Pack (15)",
  ]),
  100031: boosterPack(30, [
    "8 [Not For Sale] Orange Potion Boxes (20)",
    "4 [Not For Sale] Blue Potion Boxes (10)",
    "5 Growth Potions (Low)",
    "5 Job Potions",
    "5 Quivers",
    "1 +7 Metal Weapon Refine Ticket",
    "8 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (45)",
  ]),
  // This pack's table has an empty line between the deletion notice and the level.
  100032: boosterPack(45, [
    "8 [Not For Sale] Orange Potion Boxes (20)",
    "5 [Not For Sale] Blue Potion Boxes (10)",
    "2 [Not For Sale] Awakening Potions",
    "5 Quivers",
    "10 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (60)",
  ], 1),
  100033: boosterPack(60, [
    "8 [Not For Sale] Yellow Potion Boxes (20)",
    "6 [Not For Sale] Blue Potion Boxes (10)",
    "5 [Not For Sale] Almighty",
    "5 [Not For Sale] Power Boosters",
    "5 [Not For Sale] Infinity Drinks",
    "1 Time Transcender Shadow Box",
    "15 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (75)",
  ]),
  100034: boosterPack(75, [
    "8 [Not For Sale] Yellow Potion Boxes (20)",
    "7 [Not For Sale] Blue Potion Boxes (10)",
    "20 [Not For Sale] Red Boosters",
    "1 [Not For Sale] Three Waters Full Set Box (20 sets)",
    "5 Growth Potions (Medium)",
    "5 Job Potions",
    "20 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (90)",
  ]),
  100035: boosterPack(90, [
    "8 [Not For Sale] White Potion Boxes (20)",
    "1 [Not For Sale] Infinite Fly Wing Box (7 Days)",
    "8 [Not For Sale] Blue Potion Boxes (10)",
    "5 [Not For Sale] Almighty",
    "5 [Not For Sale] Power Boosters",
    "5 [Not For Sale] Infinity Drinks",
    "22 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (100)",
  ]),
  100036: boosterPack(100, [
    "1 [Not For Sale] Three Waters Full Set Box (20 sets)",
    "1 [Not For Sale] Shining Defense Scroll Box (20)",
    "9 [Not For Sale] Blue Potion Boxes (10)",
    "1 [Not For Sale] Infinite Fly Wing Box (7 Days)",
    "1 [Not For Sale] Riding Reins 30-Day Box",
    "20 [Not For Sale] Red Boosters",
    "1 (Event) Episode 16 Clear Ticket",
    "1 Biting Rideword",
    "1 Booster Weapon Exchange Ticket",
    "1 Booster Armor Exchange Ticket",
    "25 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (115)",
  ]),
  100037: boosterPack(115, [
    "10 [Not For Sale] Blue Potion Boxes (10)",
    "5 [Not For Sale] Almighty",
    "5 [Not For Sale] Power Boosters",
    "5 [Not For Sale] Infinity Drinks",
    "3 Booster Armor Upgrade Packages",
    "1 Booster Weapon Upgrade Package (Stage 1)",
    "5 Growth Potions (High)",
    "10 Job Potions",
    "2 [Not For Sale] Advanced Battle Manuals",
    "30 Booster Coins",
    "1 Booster Pack (130)",
  ]),
  100038: boosterPack(130, [
    "2 [Not For Sale] Three Waters Full Set Boxes (20 sets)",
    "2 [Not For Sale] Shining Defense Scroll Boxes (20)",
    "40 [Not For Sale] Small Mana Potions",
    "40 [Not For Sale] Red Boosters",
    "3 [Event] Inventory Expansion Coupons",
    "32 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (145)",
  ]),
  100039: boosterPack(145, [
    "1 Booster Weapon Upgrade Package (Stage 2)",
    "10 [Not For Sale] Almighty",
    "10 [Not For Sale] Power Boosters",
    "10 [Not For Sale] Infinity Drinks",
    "2 [Not For Sale] Advanced Battle Manuals",
    "36 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (160)",
  ]),
  100040: boosterPack(160, [
    "3 [Not For Sale] Three Waters Full Set Boxes (20 sets)",
    "3 [Not For Sale] Shining Defense Scroll Boxes (20)",
    "60 [Not For Sale] Small Mana Potions",
    "60 [Not For Sale] Red Boosters",
    "3 [Event] Inventory Expansion Coupons",
    "5 Growth Potions (Highest)",
    "2 [Not For Sale] Advanced Battle Manuals",
    "40 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (175)",
  ]),
  100041: boosterPack(175, [
    "1 Booster Weapon Upgrade Package (Stage 3)",
    "10 [Not For Sale] Almighty",
    "10 [Not For Sale] Power Boosters",
    "10 [Not For Sale] Infinity Drinks",
    "2 [Not For Sale] Advanced Battle Manuals",
    "44 Booster Coins",
    "10 World Tour Tickets",
    "1 Booster Pack (190)",
  ]),
  100051: {
    0: "\"Thank you for pre-registering for the 2020 Ragnarok Booster Promotion\"",
    1: "is engraved on the bottom of this silver box.",
    2: "It contains the following items:",
    4: "50 [Not For Sale] Level 10 Blessing Scrolls",
    5: "50 [Not For Sale] Level 10 Increase AGI Scrolls",
    6: "30 [Not For Sale] Small Life Potions",
    7: "30 [Not For Sale] Medium Life Potions",
    8: "30 [Not For Sale] Mysterious Life Potions",
    9: "20 [Not For Sale] Almighty",
    10: "20 [Not For Sale] Power Boosters",
    11: "20 [Not For Sale] Infinity Drinks",
    12: "20 [Not For Sale] Small Mana Potions",
    13: "20 World Tour Tickets",
    14: "20 Booster Coins",
    16: boosterDeleted,
  },
})

/** Item id -> the 0-based lines whose translation replaces text that reads as English but is broken. */
export const replacesEnglish = new Map([
  // The link markup around the Ninja entry is broken in the client table and leaves "[Ninja<INFO]>alberta.gat,168,138,0,100,0,0".
  [25098, new Set([10])],
])

/**
 * The upstream's translations (item id -> line -> text) with the fork's added. An id both have keeps the upstream's
 * lines and gains the fork's. Every entry is made before the first is put in, so a fault part-way leaves the upstream's
 * table as it was (upstream.mjs then turns the fork's item text off).
 * @param {Map<number, Map<number, string | null>>} upstream
 */
export function withAtelierItemTranslations(upstream) {
  const merged = forkTranslations.map(([id, lines]) => {
    const key = Number(id)
    const entry = new Map(upstream.get(key) ?? [])
    for (const [line, text] of Object.entries(lines)) if (!entry.has(Number(line))) entry.set(Number(line), text)
    return /** @type {const} */ ([key, entry])
  })
  for (const [key, entry] of merged) upstream.set(key, entry)
  return upstream
}

/** The folder of the fork's item text, which the upstream's locale build adds to what it fingerprints. */
export const localeDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * The translation to use for line `index` (0-based) of item `id`, or undefined to keep the installed line: one only
 * fills a line the installed table left untranslated (`line`, the installed line cleaned, is null), unless the entry
 * replaces that line on purpose (`replacesEnglish`). Used by locale/items.mjs `readItemInfo`.
 * @param {Map<number, Map<number, string | null>>} translations
 * @param {number} id
 * @param {number} index
 * @param {string | null} line
 */
export function keptTranslation(translations, id, index, line) {
  const translation = translations.get(id)?.get(index)
  if (translation === undefined) return undefined
  return line === null || replacesEnglish.get(id)?.has(index) ? translation : undefined
}
