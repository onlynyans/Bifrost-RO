// @ts-check
// World-wide Pre-Renewal Rune-Midgarts distribution (80 verified maps: 22 towns, 16 fields, 43 dungeons)
// and 1,050 unique classic RPG/RO player names so up to 1,000 bots populate every city and dungeon naturally.

// Original 24 names stay first so existing saved rosters and tests keep exact indices 0..23.
const originalNames = [
  "Aldric", "Brynn", "Cassia", "Darian", "Elowen", "Fenwick", "Galen", "Hestia", "Isolde", "Jareth", "Kaelin", "Lyra",
  "Marek", "Nerys", "Orin", "Perrin", "Quilla", "Rowan", "Sabine", "Tobin", "Una", "Vesper", "Wren", "Yara",
]

const classicNames = [
  "Aeliana", "Aiden", "Alaric", "Alya", "Amara", "Anders", "Anya", "Arden", "Aria", "Arlo", "Asher", "Astrid",
  "Aurelia", "Auron", "Balthazar", "Bastian", "Beatrix", "Bram", "Briar", "Caelum", "Calista", "Camille", "Caspian",
  "Cecil", "Cedric", "Celeste", "Cinder", "Clara", "Corbin", "Corvus", "Cyra", "Damon", "Dante", "Daria", "Dax",
  "Delia", "Desmond", "Devin", "Dorian", "Draven", "Edgar", "Eira", "Elena", "Elian", "Elise", "Elric", "Ember",
  "Emery", "Emil", "Enzo", "Eris", "Esme", "Evander", "Evelyn", "Ezra", "Faye", "Felix", "Fiora", "Flint", "Flora",
  "Flynn", "Frey", "Freya", "Gage", "Garrick", "Gideon", "Giselle", "Grant", "Gwen", "Hadrian", "Hana", "Harlan",
  "Hazel", "Hector", "Helena", "Hugo", "Ida", "Ignis", "Ilya", "Imogen", "Ines", "Iris", "Ivar", "Ivo", "Jade",
  "Jaina", "Jasper", "Jaxon", "Jolene", "Jonas", "Jorah", "Jules", "Juno", "Kael", "Kaia", "Kain", "Kara", "Kaspar",
  "Kaya", "Keira", "Kenji", "Kieran", "Kira", "Klara", "Knox", "Koda", "Kora", "Lana", "Lance", "Lara", "Lark",
  "Laurel", "Leander", "Leif", "Lena", "Leon", "Leona", "Liam", "Lila", "Lina", "Linnea", "Liora", "Livia", "Loki",
  "Loren", "Lucian", "Lucia", "Lukas", "Luna", "Lycan", "Lydia", "Maeve", "Magnus", "Maia", "Malik", "Mara", "Marco",
  "Maren", "Margo", "Marius", "Marlowe", "Mateo", "Mavis", "Maximus", "Maya", "Meera", "Melina", "Mercer", "Mila",
  "Miles", "Milo", "Mina", "Mira", "Mireya", "Moira", "Mona", "Morgan", "Nadia", "Naomi", "Nash", "Nero", "Nessa",
  "Neve", "Niko", "Niles", "Nina", "Noel", "Noemi", "Nolan", "Nora", "Nova", "Nyx", "Oberon", "Octavia", "Odin",
  "Olga", "Olive", "Omar", "Opal", "Ophelia", "Oren", "Orion", "Orla", "Osric", "Otis", "Otto", "Owen", "Paloma",
  "Paige", "Pax", "Pearl", "Petra", "Phaedra", "Phoebe", "Pierce", "Piper", "Pria", "Quinn", "Rafael", "Raina",
  "Rami", "Ramon", "Rania", "Rasmus", "Raven", "Raya", "Reed", "Reign", "Remi", "Ren", "Rhea", "Rhys", "Riku",
  "Rina", "River", "Robin", "Rocco", "Rohan", "Roman", "Ronan", "Rosa", "Rory", "Roux", "Ruben", "Ruby", "Rune",
  "Sable", "Saffron", "Sage", "Saira", "Salem", "Samira", "Sander", "Sasha", "Sayer", "Scarlett", "Selene", "Sera",
  "Seraph", "Seth", "Shay", "Sienna", "Sigrid", "Silas", "Silva", "Simeon", "Sloan", "Sofia", "Sol", "Sora", "Soren",
  "Sorrel", "Stellan", "Suki", "Sven", "Sybil", "Sylvie", "Talia", "Talon", "Tamara", "Tamsin", "Tarek", "Tarin",
  "Taro", "Taryn", "Tatum", "Terra", "Tessa", "Thalia", "Thane", "Thea", "Theo", "Theron", "Tifa", "Titus", "Toby",
  "Torin", "Tristan", "Tycho", "Ulric", "Uma", "Uriah", "Ursa", "Vada", "Vail", "Valen", "Valeria", "Valkyrie",
  "Vance", "Vane", "Vanya", "Vara", "Vaughn", "Veda", "Vega", "Vera", "Verena", "Vex", "Viola", "Vivi", "Vivian",
  "Voss", "Wade", "Warren", "Waverly", "Wells", "Wesley", "Willa", "Willow", "Winnie", "Winter", "Wulf", "Wyatt",
  "Xander", "Xanthe", "Xena", "Xavier", "Yael", "Yasin", "Yelena", "Yuki", "Yuna", "Yuri", "Zahara", "Zaid", "Zain",
  "Zander", "Zane", "Zara", "Zarek", "Zaria", "Zeke", "Zelda", "Zena", "Zephyr", "Zia", "Zinnia", "Zoe", "Zora", "Zuri",
]

// Which names read as a woman's or a man's, so that a bot's sex can follow its name (builds.mjs planRoster). A
// name in neither list (Kaelin, Rowan, Wren, Quinn, Sage...) suits either.
const femaleNames = new Set(`
  Brynn Cassia Elowen Hestia Isolde Lyra Nerys Quilla Sabine Vesper Yara
  Aeliana Alya Amara Anya Aria Astrid Aurelia Beatrix Calista Camille Celeste Clara Cyra Daria Delia Eira Elena Elise
  Ember Eris Esme Evelyn Faye Fiora Flora Freya Giselle Gwen Hana Hazel Helena Imogen Ines Iris Jade Jaina Jolene
  Juno Kaia Kara Kaya Keira Kira Klara Kora Lana Lara Laurel Lena Leona Lila Lina Linnea Liora Livia Lucia Luna Lydia
  Maeve Maia Mara Maren Margo Mavis Maya Meera Melina Mila Mina Mira Mireya Moira Mona Nadia Naomi Nessa Neve Nina Noemi
  Nora Nova Octavia Olga Olive Opal Ophelia Orla Paloma Paige Pearl Petra Phaedra Phoebe Piper Pria Raina Rania
  Raya Rhea Rina Rosa Ruby Saffron Saira Samira Scarlett Selene Sera Sienna Sigrid Silva Sofia Suki Sybil Sylvie Talia
  Tamara Tamsin Taryn Terra Tessa Thalia Thea Tifa Ursa Vada Valeria Valkyrie Vara Veda Vega Vera Verena Viola Vivi
  Vivian Waverly Willa Willow Winnie Xanthe Xena Yelena Yuna Zahara Zara Zaria Zelda Zena Zinnia Zora Zuri
`.trim().split(/\s+/).map(name => name.toLowerCase()))
const maleNames = new Set(`
  Aldric Darian Fenwick Galen Jareth Marek Orin Perrin Tobin
  Aiden Alaric Anders Arlo Asher Auron Balthazar Bastian Bram Caelum Caspian Cecil Cedric Corbin Corvus Damon Dante
  Desmond Devin Dorian Draven Edgar Elian Elric Emil Enzo Evander Ezra Felix Flint Flynn Frey Gage Garrick Gideon Grant
  Hadrian Harlan Hector Hugo Ignis Ilya Ivar Jasper Jaxon Jonas Jorah Kael Kain Kaspar Kenji Kieran Knox Lance
  Leander Leif Leon Liam Loki Lucian Lukas Lycan Magnus Malik Marco Marius Mateo Maximus Mercer Miles Milo Nash Nero
  Niko Niles Noel Nolan Oberon Odin Omar Oren Orion Osric Otis Otto Owen Pierce Rafael Rami Ramon Rasmus Reed Rhys Riku
  Rocco Rohan Roman Ronan Ruben Sander Sayer Seth Silas Simeon Soren Stellan Sven Talon Tarek Taro Thane Theo Theron
  Titus Toby Torin Tristan Tycho Ulric Uriah Valen Vance Vane Vaughn Voss Wade Warren Wells Wesley Wulf Wyatt Xander
  Xavier Yasin Yuri Zaid Zain Zander Zane Zarek Zeke Zephyr
`.trim().split(/\s+/).map(name => name.toLowerCase()))
/** Every name the two lists above place, lower case, for the tests that check each is one the roster hands out. */
export const sexedNames = Object.freeze([...femaleNames, ...maleNames])
// Names made of syllables (below, and battlegroundNames) read by their ending: Selira and Valia as a woman's,
// Kalric and Doros as a man's; Ashwyn, Torel or Melyn as either.
// The endings of the later syllables (laterSuffixes, past the first 1,050 names) read the same way: Kestuna and
// Livette as a woman's, Havard and Drenond as a man's (Bifrost's own).
const femaleEndings = ["ia", "ira", "una", "ette", "ane"]
const maleEndings = ["ion", "os", "us", "ar", "or", "ric", "eth", "an", "ard", "ond"]

/**
 * "F" or "M" when a bot's name reads as a woman's or a man's, undefined when it suits either. The number a name
 * gets when the list comes round again (Aldric2) is left out.
 */
export function nameSex(name) {
  const base = String(name).replace(/[0-9]+$/, "").toLowerCase()
  if (femaleNames.has(base)) return "F"
  if (maleNames.has(base)) return "M"
  if (classicNameSet.has(base)) return undefined
  if (femaleEndings.some(ending => base.endsWith(ending))) return "F"
  if (maleEndings.some(ending => base.endsWith(ending))) return "M"
  return undefined
}

const prefixes = [
  "Aer", "Ash", "Bel", "Cal", "Cor", "Cyr", "Dal", "Dar", "Del", "Dor", "Eld", "Ery", "Fae", "Fal", "Fen", "Gar",
  "Hal", "Hel", "Ith", "Jor", "Kae", "Kal", "Kel", "Kor", "Lor", "Lyr", "Mal", "Mar", "Mel", "Mor", "Nar", "Nor",
  "Orr", "Pel", "Ral", "Ren", "Ryn", "Sal", "Sel", "Ser", "Sol", "Syl", "Tal", "Tar", "Tel", "Thal", "Tor", "Val",
  "Var", "Vel", "Vor", "Wyn", "Xan", "Yor", "Zal", "Zan", "Zel", "Zor",
]
const suffixes = [
  "ion", "en", "yn", "os", "is", "an", "ar", "el", "ia", "or", "us", "eth", "ira", "ric", "ven", "wyn",
]
// Extra syllables used only after all original prefix+suffix pairs so indices 0..1050 never shift for saved rosters.
const extraPrefixes = ["Bran", "Cael", "Drav", "Fyr", "Gael", "Lorn", "Nyr", "Orv", "Syr", "Tael", "Vael", "Zyr"]
const extraSuffixes = ["al", "in", "ul", "as"]
// Bifrost's own: syllables for world bots past the first 1,050 (rosters of up to 2,000). Every name made from them
// has at least one syllable the lists above lack, so the first 1,050 names stay where they were, and the
// battleground names (the old syllables' pairs the world never reaches) stay the same and apart from the world's.
const laterPrefixes = [
  "Ael", "Bryn", "Cass", "Dren", "Elar", "Finn", "Gwen", "Hav", "Isk", "Jas", "Kest", "Liv", "Mae", "Nim", "Oss",
  "Pry", "Quel", "Rho", "Sev", "Tam", "Ulf", "Ves", "Wil", "Xer", "Yev", "Zev", "Brae", "Cind", "Dun", "Ell",
]
const laterSuffixes = ["ane", "ard", "ell", "ori", "una", "ys", "ond", "ette"]
// How many names the first two sets of syllables give the world; later ones come from the new syllables.
const classicNameCount = 1050

function buildBotNames(target = classicNameCount) {
  const seen = new Set()
  const list = []
  const add = raw => {
    if (list.length >= target) return
    const key = raw.toLowerCase()
    if (seen.has(key) || raw.length < 4 || raw.length > 14) return
    seen.add(key)
    list.push(raw)
  }
  for (const name of originalNames) add(name)
  for (const name of classicNames) add(name)
  const classic = Math.min(target, classicNameCount)
  for (let s = 0; s < suffixes.length && list.length < classic; s++) {
    for (let p = 0; p < prefixes.length && list.length < classic; p++) {
      add(prefixes[p] + suffixes[s])
    }
  }
  const allPrefixes = [...prefixes, ...extraPrefixes]
  const allSuffixes = [...suffixes, ...extraSuffixes]
  for (let s = 0; s < allSuffixes.length && list.length < classic; s++) {
    for (let p = 0; p < allPrefixes.length && list.length < classic; p++) {
      add(allPrefixes[p] + allSuffixes[s])
    }
  }
  // Past 1,050: a new prefix with any ending, then an old prefix with a new ending. A pair that spells the same
  // as one of the old syllables' pairs is left to the battlegrounds, and two vowels at the join read badly.
  const oldPairs = new Set(allPrefixes.flatMap(prefix => allSuffixes.map(suffix => (prefix + suffix).toLowerCase())))
  const later = (prefix, suffix) => {
    if (/[aeiouy]$/i.test(prefix) && /^[aeiouy]/i.test(suffix)) return
    if (prefix.slice(-1).toLowerCase() === suffix[0] && prefix.slice(-2).toLowerCase() === suffix.slice(0, 2)) return
    if (!oldPairs.has((prefix + suffix).toLowerCase())) add(prefix + suffix)
  }
  for (const suffix of [...allSuffixes, ...laterSuffixes]) for (const prefix of laterPrefixes) later(prefix, suffix)
  for (const suffix of laterSuffixes) for (const prefix of allPrefixes) later(prefix, suffix)
  return list
}

export const botNames = buildBotNames(2100)
// The written names, whose sex the lists above decide; only the syllable names are read by their ending.
const classicNameSet = new Set([...originalNames, ...classicNames].map(name => name.toLowerCase()))

/**
 * The name for the `index`th world bot: its own place in botNames (with a number once the list comes round), as
 * before. A name already taken (by a bot renamed to fit its job, see planRoster) or one that does not fit `sex` (a
 * Bard is always a man, a Dancer always a woman) gives way to the next free name that fits.
 * @param {number} index
 * @param {{ sex?: string, taken?: Set<string> }} [options]
 */
export function botNameFor(index, { sex, taken = new Set() } = {}) {
  for (let step = 0; step < botNames.length * 4; step++) {
    const at = index + step
    const name = botNames[at % botNames.length] + (at >= botNames.length ? String(Math.floor(at / botNames.length) + 1) : "")
    if (taken.has(name.toLowerCase())) continue
    const reads = nameSex(name)
    if (sex && reads && reads !== sex) continue
    return name
  }
  throw new Error(`No free bot name fits a ${sex === "F" ? "woman" : "man"} from position ${index}.`)
}

/**
 * A new name for a saved bot renamed to fit its job (a Bard is a man, a Dancer a woman): a free name from the list
 * that reads as `sex`, else one made of syllables with that sex's ending (Delira, Corric), never one the list will
 * give a later bot. Prefixes that end in a vowel or y, or in the ending's first letter, are left out, so no name
 * reads like Eryira or Cyrric.
 */
export function fittingName(sex, taken = new Set()) {
  const free = name => !taken.has(name.toLowerCase())
  const listed = botNames.find(name => free(name) && nameSex(name) === sex)
  if (listed) return listed
  const inList = new Set(botNames.map(name => name.toLowerCase()))
  for (const ending of sex === "F" ? ["ira", "ia"] : ["ric", "or", "an"]) {
    for (const prefix of prefixes) {
      const name = prefix + ending
      if (/[aeiouy]$/.test(prefix) || prefix.endsWith(ending[0])) continue
      if (inList.has(name.toLowerCase()) || !free(name) || nameSex(name) !== sex) continue
      return name
    }
  }
  return undefined
}

/**
 * Names for battleground bots: the same syllables as the world's names, in pairs the world's list never reaches,
 * shuffled once with a fixed seed so that a roster does not read like a list (Kalwyn, Doreth, Selira...).
 * A world of 1,000 bots and a full battleground roster never share a name.
 */
export function battlegroundNames(count) {
  const taken = new Set(botNames.map(name => name.toLowerCase()))
  const names = []
  const pushPair = (prefix, suffix) => {
    const name = prefix + suffix
    // Two vowels or a repeated syllable at the join read badly (Faear, Narar).
    const clash = /[aeiouy]$/.test(prefix) && /^[aeiouy]/.test(suffix)
    if (!clash && prefix.slice(-2) !== suffix.slice(0, 2) && !taken.has(name.toLowerCase())) {
      taken.add(name.toLowerCase())
      names.push(name)
    }
  }
  for (const suffix of suffixes) for (const prefix of prefixes) pushPair(prefix, suffix)
  for (const suffix of extraSuffixes) for (const prefix of prefixes) pushPair(prefix, suffix)
  for (const suffix of [...suffixes, ...extraSuffixes]) for (const prefix of extraPrefixes) pushPair(prefix, suffix)
  // xorshift32, as builds.mjs `seeded`, so the order is the same on every host.
  let state = 0x9e3779b9
  const random = () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
  for (let index = names.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1))
    ;[names[index], names[other]] = [names[other], names[index]]
  }
  return names.slice(0, count)
}

// Verified walkable town districts across Rune-Midgarts (every coordinate verified in map_cache.dat).
export const townZones = [
  // Prontera, the capital (Bifrost's own layout): about a quarter of all town bots. `weight` is a hub's share counted
  // in towns (an ordinary town is 1); the hubs together hold about 7.3 towns' worth. The fountain itself fills
  // 146-166 x 194-214 on the map cache, so its crowd has four small hubs round it, one on each side (about 40 bots at
  // 1,500, then fewer as some moved down the avenue), instead of one south of it that piled them below the fountain. A hub with `jobs` is mostly theirs:
  // Priests at the Sanctuary, the knightly orders on the castle avenue. Every spot is walkable on the server's map
  // cache and joined to the fountain.
  { map: "prontera", x: 156, y: 219, radius: 7, kind: "town", hub: true, weight: 0.24 },
  { map: "prontera", x: 156, y: 189, radius: 7, kind: "town", hub: true, weight: 0.24 },
  { map: "prontera", x: 139, y: 204, radius: 7, kind: "town", hub: true, weight: 0.24 },
  { map: "prontera", x: 173, y: 204, radius: 7, kind: "town", hub: true, weight: 0.24 },
  // A few more up and down the avenue south of the fountain, round 156,146 (Bifrost's own).
  { map: "prontera", x: 156, y: 154, radius: 5, kind: "town", hub: true, weight: 0.17 },
  { map: "prontera", x: 156, y: 138, radius: 5, kind: "town", hub: true, weight: 0.17 },
  // The south-west streets: a little of the avenue below the fountain, and the corners round it (Bifrost's own).
  { map: "prontera", x: 119, y: 117, radius: 8, kind: "town", hub: true, weight: 0.35 },
  { map: "prontera", x: 116, y: 96, radius: 8, kind: "town", hub: true, weight: 0.4 },
  { map: "prontera", x: 111, y: 60, radius: 7, kind: "town", hub: true, weight: 0.3 },
  { map: "prontera", x: 57, y: 58, radius: 8, kind: "town", hub: true, weight: 0.2 },
  // The market street at the south gate's west side, by the Gift Merchant.
  { map: "prontera", x: 117, y: 71, radius: 10, kind: "town", hub: true, weight: 0.7 },
  // A handful of Priests (four or five) stand in a loose triangle before the church, not in one knot by its door.
  { map: "prontera", x: 226, y: 311, radius: 6, kind: "town", hub: true, weight: 0.05, jobs: ["Priest", "High Priest"] },
  { map: "prontera", x: 205, y: 309, radius: 6, kind: "town", hub: true, weight: 0.04, jobs: ["Priest", "High Priest"] },
  { map: "prontera", x: 217, y: 295, radius: 6, kind: "town", hub: true, weight: 0.03, jobs: ["Priest", "High Priest"] },
  { map: "prontera", x: 86, y: 108, radius: 14, kind: "town", hub: true, weight: 0.5 },
  // The south gate's crowd stands up and down the avenue from 157,106 to 157,52, not in one knot at the gate.
  { map: "prontera", x: 156, y: 78, radius: 7, kind: "town", hub: true, weight: 0.35 },
  { map: "prontera", x: 157, y: 106, radius: 6, kind: "town", hub: true, weight: 0.2 },
  { map: "prontera", x: 157, y: 94, radius: 6, kind: "town", hub: true, weight: 0.2 },
  { map: "prontera", x: 157, y: 64, radius: 6, kind: "town", hub: true, weight: 0.2 },
  { map: "prontera", x: 157, y: 52, radius: 6, kind: "town", hub: true, weight: 0.2 },
  // The avenue from the fountain up toward the castle, 156,234 to 155,258.
  { map: "prontera", x: 156, y: 234, radius: 6, kind: "town", hub: true, weight: 0.28 },
  { map: "prontera", x: 155, y: 246, radius: 6, kind: "town", hub: true, weight: 0.28 },
  { map: "prontera", x: 155, y: 258, radius: 6, kind: "town", hub: true, weight: 0.28 },
  { map: "prontera", x: 156, y: 280, radius: 14, kind: "town", hub: true, weight: 0.68, jobs: ["Knight", "Lord Knight", "Crusader", "Paladin"] },
  { map: "prontera", x: 75, y: 205, radius: 14, kind: "town", hub: true, weight: 0.5 },
  { map: "prontera", x: 238, y: 205, radius: 14, kind: "town", hub: true, weight: 0.5 },
  // Small groups scattered over the open parts of the map no other spot reaches, most in the bottom right
  // (Bifrost's own). Each is the most open cell joined to the fountain within a few cells of the spot chosen.
  { map: "prontera", x: 230, y: 58, radius: 6, kind: "town", hub: true, weight: 0.18 },
  { map: "prontera", x: 252, y: 61, radius: 6, kind: "town", hub: true, weight: 0.18 },
  { map: "prontera", x: 230, y: 84, radius: 6, kind: "town", hub: true, weight: 0.18 },
  { map: "prontera", x: 245, y: 80, radius: 6, kind: "town", hub: true, weight: 0.18 },
  { map: "prontera", x: 225, y: 106, radius: 6, kind: "town", hub: true, weight: 0.18 },
  { map: "prontera", x: 204, y: 108, radius: 6, kind: "town", hub: true, weight: 0.18 },
  { map: "prontera", x: 238, y: 129, radius: 6, kind: "town", hub: true, weight: 0.18 },
  { map: "prontera", x: 60, y: 324, radius: 6, kind: "town", hub: true, weight: 0.1 },
  { map: "prontera", x: 95, y: 299, radius: 6, kind: "town", hub: true, weight: 0.1 },
  { map: "prontera", x: 276, y: 323, radius: 6, kind: "town", hub: true, weight: 0.1 },
  { map: "prontera", x: 254, y: 253, radius: 6, kind: "town", hub: true, weight: 0.1 },
  { map: "prontera", x: 53, y: 255, radius: 6, kind: "town", hub: true, weight: 0.1 },
  { map: "prontera", x: 108, y: 156, radius: 6, kind: "town", hub: true, weight: 0.1 },
  { map: "prontera", x: 204, y: 180, radius: 6, kind: "town", hub: true, weight: 0.1 },
  // Major Pre-Renewal cities.
  // Izlude's central square, closer in than its old 16 cells (Bifrost's own).
  { map: "izlude", x: 128, y: 114, radius: 12, kind: "town", weight: 1.1 },
  { map: "payon", x: 152, y: 230, radius: 18, kind: "town" },
  // The open square just south of Payon's crowd (Bifrost's own).
  { map: "payon", x: 152, y: 208, radius: 12, kind: "town", weight: 0.7 },
  { map: "geffen", x: 119, y: 59, radius: 16, kind: "town" },
  { map: "morocc", x: 156, y: 93, radius: 18, kind: "town" },
  { map: "alberta", x: 117, y: 56, radius: 16, kind: "town" },
  // The canals north of the square: a few at the bridge, the rest along the east and west canal sides. One spot of
  // 16 cells at the bridge reached the Kafra's square, and its sitters crowded round the Kafra.
  { map: "aldebaran", x: 140, y: 134, radius: 5, kind: "town", weight: 0.25 },
  { map: "aldebaran", x: 118, y: 140, radius: 5, kind: "town", weight: 0.2 },
  { map: "aldebaran", x: 162, y: 140, radius: 5, kind: "town", weight: 0.2 },
  // Aldebaran (Bifrost's own): a few in the central square below the clock tower, where the Kafra, the Warper and
  // the Healer already draw a crowd, and the rest along its streets.
  { map: "aldebaran", x: 140, y: 118, radius: 8, kind: "town", weight: 0.08 },
  // The south-east café: chairs at 158,99, 165,98 and 177,112, a bench at 171,104.
  { map: "aldebaran", x: 161, y: 100, radius: 4, kind: "town", weight: 0.15 },
  { map: "aldebaran", x: 172, y: 113, radius: 4, kind: "town", weight: 0.15 },
  // The south-west street, 107,123 to 123,100, and its benches and café seats round 109,103 and 116,97.
  { map: "aldebaran", x: 107, y: 123, radius: 5, kind: "town", weight: 0.18 },
  { map: "aldebaran", x: 113, y: 114, radius: 5, kind: "town", weight: 0.18 },
  { map: "aldebaran", x: 120, y: 105, radius: 5, kind: "town", weight: 0.08 },
  { map: "aldebaran", x: 112, y: 100, radius: 4, kind: "town", weight: 0.2 },
  // The east street from 160,190 down to 172,118 (its north end, 158,199, is wall on the map cache).
  { map: "aldebaran", x: 160, y: 190, radius: 4, kind: "town", weight: 0.14 },
  { map: "aldebaran", x: 165, y: 175, radius: 5, kind: "town", weight: 0.14 },
  { map: "aldebaran", x: 169, y: 164, radius: 5, kind: "town", weight: 0.14 },
  { map: "aldebaran", x: 174, y: 147, radius: 5, kind: "town", weight: 0.14 },
  { map: "aldebaran", x: 173, y: 136, radius: 4, kind: "town", weight: 0.14 },
  { map: "aldebaran", x: 172, y: 118, radius: 5, kind: "town", weight: 0.14 },
  // The west street inside the walls.
  { map: "aldebaran", x: 104, y: 118, radius: 4, kind: "town", weight: 0.12 },
  { map: "aldebaran", x: 97, y: 140, radius: 4, kind: "town", weight: 0.12 },
  { map: "aldebaran", x: 94, y: 166, radius: 4, kind: "town", weight: 0.12 },
  // The north side, beyond the canals.
  { map: "aldebaran", x: 118, y: 172, radius: 5, kind: "town", weight: 0.14 },
  { map: "aldebaran", x: 140, y: 170, radius: 5, kind: "town", weight: 0.14 },
  { map: "aldebaran", x: 162, y: 172, radius: 5, kind: "town", weight: 0.14 },
  { map: "yuno", x: 157, y: 182, radius: 18, kind: "town" },
  { map: "lighthalzen", x: 158, y: 92, radius: 18, kind: "town" },
  // Lighthalzen's streets (Bifrost's own): the long boulevard across the town, the plaza's two sides and uptown,
  // all joined to the plaza on the map cache.
  { map: "lighthalzen", x: 60, y: 156, radius: 6, kind: "town", weight: 0.15 },
  { map: "lighthalzen", x: 100, y: 156, radius: 6, kind: "town", weight: 0.15 },
  { map: "lighthalzen", x: 150, y: 156, radius: 6, kind: "town", weight: 0.15 },
  { map: "lighthalzen", x: 200, y: 156, radius: 6, kind: "town", weight: 0.15 },
  { map: "lighthalzen", x: 100, y: 80, radius: 6, kind: "town", weight: 0.15 },
  { map: "lighthalzen", x: 210, y: 80, radius: 6, kind: "town", weight: 0.15 },
  { map: "lighthalzen", x: 190, y: 200, radius: 6, kind: "town", weight: 0.12 },
  { map: "lighthalzen", x: 210, y: 230, radius: 6, kind: "town", weight: 0.12 },
  { map: "rachel", x: 130, y: 110, radius: 16, kind: "town" },
  { map: "comodo", x: 209, y: 143, radius: 16, kind: "town" },
  { map: "xmas", x: 147, y: 134, radius: 16, kind: "town" },
  { map: "einbroch", x: 64, y: 200, radius: 16, kind: "town" },
  { map: "hugel", x: 96, y: 145, radius: 16, kind: "town" },
  { map: "veins", x: 216, y: 123, radius: 16, kind: "town" },
  { map: "amatsu", x: 198, y: 84, radius: 14, kind: "town" },
  { map: "gonryun", x: 160, y: 120, radius: 14, kind: "town" },
  { map: "louyang", x: 217, y: 100, radius: 16, kind: "town" },
  { map: "ayothaya", x: 150, y: 163, radius: 14, kind: "town" },
  { map: "niflheim", x: 202, y: 174, radius: 16, kind: "town" },
  { map: "umbala", x: 97, y: 153, radius: 14, kind: "town" },
  { map: "moscovia", x: 223, y: 184, radius: 14, kind: "town" },
]

// Verified walkable Pre-Renewal fields (16) and classic dungeons (43) = 59 hunting zones. `level` is the level of
// its monsters: four in five of those that live there are this level or lower (npc/pre-re/mobs and db/pre-re/
// mob_db.yml, as the leveling guide reads them, server/locale/leveling.mjs).
export const huntZones = [
  // Fields
  { map: "prt_fild08", x: 200, y: 200, radius: 30, kind: "field", level: 3 },
  { map: "prt_fild01", x: 155, y: 141, radius: 28, kind: "field", level: 3 },
  { map: "prt_fild05", x: 250, y: 200, radius: 28, kind: "field", level: 3 },
  { map: "prt_fild06", x: 150, y: 180, radius: 28, kind: "field", level: 3 },
  { map: "pay_fild01", x: 200, y: 200, radius: 28, kind: "field", level: 16 },
  { map: "pay_fild08", x: 150, y: 150, radius: 28, kind: "field", level: 16 },
  { map: "gef_fild07", x: 200, y: 200, radius: 28, kind: "field", level: 4 },
  { map: "gef_fild10", x: 141, y: 191, radius: 28, kind: "field", level: 31 },
  { map: "moc_fild07", x: 200, y: 200, radius: 28, kind: "field", level: 3 },
  { map: "mjolnir_02", x: 180, y: 180, radius: 28, kind: "field", level: 44 },
  { map: "cmd_fild02", x: 181, y: 177, radius: 28, kind: "field", level: 61 },
  { map: "yuno_fild04", x: 180, y: 180, radius: 28, kind: "field", level: 3 },
  { map: "ein_fild04", x: 183, y: 177, radius: 28, kind: "field", level: 56 },
  { map: "lhz_fild01", x: 200, y: 200, radius: 28, kind: "field", level: 36 },
  { map: "ra_fild08", x: 180, y: 180, radius: 28, kind: "field", level: 23 },
  { map: "ve_fild03", x: 180, y: 180, radius: 28, kind: "field", level: 40 },
  // Classic Dungeons
  { map: "prt_sewb1", x: 130, y: 240, radius: 24, kind: "dungeon", level: 6 },
  { map: "prt_sewb2", x: 100, y: 100, radius: 24, kind: "dungeon", level: 11 },
  { map: "prt_maze01", x: 100, y: 100, radius: 24, kind: "dungeon", level: 25 },
  { map: "iz_dun00", x: 168, y: 168, radius: 24, kind: "dungeon", level: 21 },
  { map: "iz_dun01", x: 253, y: 252, radius: 24, kind: "dungeon", level: 19 },
  { map: "iz_dun02", x: 236, y: 204, radius: 24, kind: "dungeon", level: 31 },
  { map: "iz_dun03", x: 104, y: 88, radius: 24, kind: "dungeon", level: 36 },
  { map: "pay_dun00", x: 54, y: 144, radius: 22, kind: "dungeon", level: 15 },
  { map: "pay_dun01", x: 88, y: 112, radius: 24, kind: "dungeon", level: 31 },
  { map: "pay_dun02", x: 94, y: 94, radius: 24, kind: "dungeon", level: 32 },
  { map: "pay_dun03", x: 150, y: 150, radius: 24, kind: "dungeon", level: 33 },
  { map: "orcsdun01", x: 85, y: 115, radius: 24, kind: "dungeon", level: 24 },
  { map: "orcsdun02", x: 100, y: 100, radius: 24, kind: "dungeon", level: 31 },
  { map: "gef_dun00", x: 104, y: 99, radius: 22, kind: "dungeon", level: 42 },
  { map: "gef_dun01", x: 115, y: 236, radius: 24, kind: "dungeon", level: 40 },
  { map: "gef_dun02", x: 106, y: 132, radius: 24, kind: "dungeon", level: 49 },
  { map: "moc_pryd01", x: 190, y: 90, radius: 22, kind: "dungeon", level: 14 },
  { map: "moc_pryd02", x: 100, y: 100, radius: 22, kind: "dungeon", level: 37 },
  { map: "in_sphinx1", x: 200, y: 100, radius: 24, kind: "dungeon", level: 35 },
  { map: "in_sphinx2", x: 150, y: 150, radius: 24, kind: "dungeon", level: 35 },
  { map: "anthell01", x: 100, y: 100, radius: 24, kind: "dungeon", level: 19 },
  { map: "c_tower1", x: 200, y: 160, radius: 24, kind: "dungeon", level: 59 },
  { map: "c_tower2", x: 138, y: 138, radius: 24, kind: "dungeon", level: 60 },
  { map: "c_tower3", x: 100, y: 100, radius: 24, kind: "dungeon", level: 58 },
  { map: "alde_dun01", x: 150, y: 150, radius: 24, kind: "dungeon", level: 59 },
  { map: "gl_church", x: 156, y: 100, radius: 24, kind: "dungeon", level: 58 },
  { map: "gl_chyard", x: 147, y: 149, radius: 24, kind: "dungeon", level: 53 },
  { map: "gl_cas01", x: 199, y: 100, radius: 24, kind: "dungeon", level: 71 },
  { map: "gl_knt01", x: 144, y: 144, radius: 24, kind: "dungeon", level: 59 },
  { map: "gl_prison", x: 97, y: 97, radius: 22, kind: "dungeon", level: 71 },
  { map: "gl_sew02", x: 150, y: 150, radius: 24, kind: "dungeon", level: 56 },
  { map: "xmas_dun01", x: 202, y: 97, radius: 24, kind: "dungeon", level: 28 },
  { map: "xmas_dun02", x: 130, y: 130, radius: 24, kind: "dungeon", level: 38 },
  { map: "mag_dun01", x: 125, y: 97, radius: 24, kind: "dungeon", level: 77 },
  { map: "mag_dun02", x: 103, y: 97, radius: 24, kind: "dungeon", level: 78 },
  { map: "tur_dun01", x: 154, y: 150, radius: 24, kind: "dungeon", level: 61 },
  { map: "tur_dun02", x: 148, y: 150, radius: 24, kind: "dungeon", level: 70 },
  { map: "lhz_dun01", x: 150, y: 150, radius: 24, kind: "dungeon", level: 59 },
  { map: "lhz_dun02", x: 150, y: 150, radius: 24, kind: "dungeon", level: 62 },
  { map: "abbey01", x: 114, y: 184, radius: 24, kind: "dungeon", level: 81 },
  { map: "odin_tem01", x: 150, y: 150, radius: 24, kind: "dungeon", level: 56 },
  { map: "thor_v01", x: 147, y: 151, radius: 24, kind: "dungeon", level: 76 },
  { map: "ra_san01", x: 140, y: 135, radius: 24, kind: "dungeon", level: 62 },
]

// One zone per town (a town's first), as before some towns had a second (Payon's south square): `worldZoneFor`
// cycles through towns.
const nonPronteraTowns = townZones.filter((z, index) => !z.hub && townZones.findIndex(other => other.map === z.map) === index)
const pronteraHubs = townZones.filter(z => z.hub)

/**
 * The version of the way homes are dealt out. A saved bot whose `layout` is older gets a new home the next time
 * the roster is planned (its account, character and job stay). Layout 1 handed out towns in a cycle of 42 bots
 * while jobs came round every 21, so every town got one job only (all Bards in Payon, all Assassin Crosses in
 * Geffen); layout 2 deals homes by job (`placeHome`). Layout 4 (Bifrost's own) also deals roles again, seven in ten
 * bots living in a town (builds.mjs `roleFor`), with Prontera's weighted hubs. Layout 5 moves part of the
 * fountain's crowd to the south avenue (roles stay as layout 4 dealt them). Layout 6 rings the fountain with four
 * small hubs and adds the south gate's market street, a fuller Izlude square and Payon's south square. Layout 7
 * fills Aldebaran's central square. Layout 8 spreads the south-west avenue's crowd over four streets and the
 * Sanctuary's Priests over a triangle before the church. Layout 9 moves part of the fountain ring onto the avenue
 * south of it, round 156,146. Layout 10 lines the avenues north and south of the fountain, thins the south gate,
 * the bottom left and the Sanctuary's Priests. Layout 11 fills the avenues further and keeps about a dozen
 * Priests before the church. Layout 12 spreads part of Aldebaran's crowd along two of its streets; layout 13 thins
 * its central square into its streets on every side and seats some by the south-west benches. Layout 14 moves
 * part of Izlude's share to Lighthalzen's streets. Layout 15 thins Prontera's south avenue, castle clusters and
 * church, and scatters small groups over the empty parts of the map, most in the bottom right. Layout 16 clears
 * Aldebaran's Kafra square, splits its canals east and west, and seats some at its south-east café.
 */
export const homeLayout = 16

const zoneKey = zone => `${zone.map}:${zone.x}:${zone.y}`

/** How many bots, and of which jobs, live in each zone so far: what `placeHome` balances. */
export function homeLoad() {
  const zones = new Map()
  return {
    add(zone, job) {
      const entry = zones.get(zoneKey(zone)) ?? { total: 0, jobs: new Map() }
      entry.total++
      entry.jobs.set(job, (entry.jobs.get(job) ?? 0) + 1)
      zones.set(zoneKey(zone), entry)
    },
    of(zone) {
      return zones.get(zoneKey(zone)) ?? { total: 0, jobs: new Map() }
    },
  }
}

// How far above its own level a bot hunts: its gear is a player's best, so a little over its level is fair game.
const levelReach = 5

/** Whether a bot of `level` can hold its own on `map`: a hunting zone whose monsters are not far above it. */
export function fitsLevel(map, level = 99) {
  const zone = huntZones.find(entry => entry.map === map)
  return !zone || zone.level <= level + levelReach
}

/**
 * A home for the bot at `index` with `role`, `job` and Base Level `level`, given who already lives where (`load`,
 * from `homeLoad`). The first 12 bots keep Prontera and its south field busy, so a small world is lively at once.
 * Every other bot goes to the town (or, for hunters, the field or dungeon its level can hold) with the fewest bots
 * so far, counting a bot of its own job there as two more: so each place fills evenly and with a mix of jobs, as a
 * real server's towns look. The four Prontera districts count three quarters of a town each, so the capital stays
 * the busiest town. Returns the zone and records the bot in `load`.
 */
export function placeHome(index, role, job, load, level = 99) {
  let zone
  if (index < 12) {
    zone = role === "hunter" ? huntZones[0] : pronteraHubs[index % pronteraHubs.length]
  } else {
    let bestScore = Infinity
    const zones = role === "hunter" ? huntZones.filter(candidate => fitsLevel(candidate.map, level)) : townZones
    for (const [order, candidate] of zones.entries()) {
      const entry = load.of(candidate)
      // Ties, and places a bot apart, go by a jitter fixed for each bot and place. In list order instead, the
      // bots of one round of jobs filled the first towns and the next round's the rest, so towns came out in two
      // sets of jobs that never met (Payon and Geffen one, Amatsu the other).
      const jitter = (Math.imul(index + 1, 2654435761) ^ Math.imul(order + 1, 40503)) >>> 0
      // A hub fills in proportion to its `weight` (Prontera's seven hubs hold about a quarter of the town bots). A hub
      // kept for some jobs welcomes them without the usual one-of-each-job spread, and others only once it is full.
      const own = candidate.jobs?.includes(job)
      const spread = own ? -3 : 2 * (entry.jobs.get(job) ?? 0) + (candidate.jobs ? 6 : 0)
      const score = entry.total / (candidate.weight ?? 1) + spread + (jitter / 4294967296) * 0.9
      if (score < bestScore) {
        zone = candidate
        bestScore = score
      }
    }
  }
  load.add(zone, job)
  return zone
}

/**
 * The layout-1 home of the bot at `index`, kept for tools that place a single bot without a roster.
 * - First 12 bots stay in the Prontera hub (`prontera` / `prt_fild08`) so small sessions feel lively immediately.
 * - Beyond 12, Prontera stays capped around ~24-30 bots while the remaining hundreds spread across all 22 towns,
 *   16 fields, and 42 classic dungeons!
 */
export function worldZoneFor(index, role) {
  if (index < 12) {
    return role === "hunter" ? huntZones[0] : pronteraHubs[0]
  }
  if (role === "hunter") {
    return huntZones[Math.floor((index - 11) / 2) % huntZones.length]
  }
  // Keep a steady presence in Prontera (~1 in 17 town indices — coprime with 21 other towns so zero towns are skipped).
  if ((index < 24 && index % 2 === 0) || index % 17 === 0) {
    return pronteraHubs[index % pronteraHubs.length]
  }
  return nonPronteraTowns[Math.floor((index - 12) / 2) % nonPronteraTowns.length]
}

export const allWorldMaps = new Set([...townZones.map(z => z.map), ...huntZones.map(z => z.map)])

// A bot away from its assigned home still hunts in the wilderness; town roles apply only in towns.
export function routineRole(role, map) {
  return !townZones.some(zone => zone.map === map) && role !== "buffer" ? "hunter" : role
}
