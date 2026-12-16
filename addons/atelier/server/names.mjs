// @ts-check
// Atelier's own bot names: which names read as a woman's or a man's, so a bot's sex follows its name (a Bard
// is always a man and a Dancer always a woman, so they get names that fit), and more names for rosters past the
// upstream's 1,050. The upstream's name list (bots/world.mjs `botNames`) and roster planning (bots/builds.mjs) stay
// as their owner writes them; they call into this file through one-line hooks.
//
// Bot names came from one list and each bot's sex from a coin toss, so about half the bots had a name meant for the
// other sex (a male Octavia, a female Marek). Bots saved by an older Bifrost are brought in line at the next start,
// while they are offline (`fitIdentities`): their account's and character's sex follow the name, and a Bard or
// Dancer whose name did not fit is renamed. The account, and the memories kept under it, stay.

// Which names read as a woman's or a man's. A name in neither list (Kaelin, Rowan, Wren, Quinn, Sage...) suits either.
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
// Names made of syllables (the upstream's, battleground names, and the later ones below) read by their ending:
// Selira and Valia as a woman's, Kalric and Doros as a man's, Kestuna and Livette as a woman's, Havard and Drenond
// as a man's; Ashwyn, Torel or Melyn as either.
const femaleEndings = ["ia", "ira", "una", "ette", "ane"]
const maleEndings = ["ion", "os", "us", "ar", "or", "ric", "eth", "an", "ard", "ond"]

// Syllables for world bots past the upstream's first 1,050 names (rosters of up to 2,000). Every name made from them
// has at least one syllable the upstream's lists lack, so the first 1,050 names stay where they were, and the
// battleground names (the upstream's syllables' pairs the world never reaches) stay the same and apart from the world's.
const laterPrefixes = [
  "Ael", "Bryn", "Cass", "Dren", "Elar", "Finn", "Gwen", "Hav", "Isk", "Jas", "Kest", "Liv", "Mae", "Nim", "Oss",
  "Pry", "Quel", "Rho", "Sev", "Tam", "Ulf", "Ves", "Wil", "Xer", "Yev", "Zev", "Brae", "Cind", "Dun", "Ell",
]
const laterSuffixes = ["ane", "ard", "ell", "ori", "una", "ys", "ond", "ette"]
// How many names the world's list holds in all.
const totalNames = 2100

// What `withAtelierNames` learnt from the upstream's lists: its written names (whose sex the lists above decide, never
// their ending), its first syllables (for `fittingName`), and the whole list of names.
let writtenNames = new Set()
let basePrefixes = /** @type {string[]} */ ([])
let allNames = /** @type {string[]} */ ([])

/**
 * The world's names from the upstream's first 1,050 (`upstream`): the same, then later names up to 2,100. A later
 * name is a new prefix with any ending, then an old prefix with a new ending; a pair that spells the same as one of
 * the old syllables' pairs is left to the battlegrounds, and two vowels at the join read badly.
 * @param {string[]} upstream the upstream's names, in order
 * @param {{ written: string[], prefixes: string[], extraPrefixes: string[], suffixes: string[], extraSuffixes: string[] }} lists
 */
export function withAtelierNames(upstream, { written, prefixes, extraPrefixes, suffixes, extraSuffixes }) {
  writtenNames = new Set(written.map(name => name.toLowerCase()))
  basePrefixes = prefixes
  const list = [...upstream]
  const seen = new Set(list.map(name => name.toLowerCase()))
  const add = name => {
    const key = name.toLowerCase()
    if (list.length >= totalNames || seen.has(key) || name.length < 4 || name.length > 14) return
    seen.add(key)
    list.push(name)
  }
  const allPrefixes = [...prefixes, ...extraPrefixes]
  const allSuffixes = [...suffixes, ...extraSuffixes]
  const oldPairs = new Set(allPrefixes.flatMap(prefix => allSuffixes.map(suffix => (prefix + suffix).toLowerCase())))
  const later = (prefix, suffix) => {
    if (/[aeiouy]$/i.test(prefix) && /^[aeiouy]/i.test(suffix)) return
    if (prefix.slice(-1).toLowerCase() === suffix[0] && prefix.slice(-2).toLowerCase() === suffix.slice(0, 2)) return
    if (!oldPairs.has((prefix + suffix).toLowerCase())) add(prefix + suffix)
  }
  for (const suffix of [...allSuffixes, ...laterSuffixes]) for (const prefix of laterPrefixes) later(prefix, suffix)
  for (const suffix of laterSuffixes) for (const prefix of allPrefixes) later(prefix, suffix)
  allNames = list
  return list
}

/**
 * "F" or "M" when a bot's name reads as a woman's or a man's, undefined when it suits either. The number a name
 * gets when the list comes round again (Aldric2) is left out.
 * @param {string} name
 */
export function nameSex(name) {
  const base = String(name).replace(/[0-9]+$/, "").toLowerCase()
  if (femaleNames.has(base)) return "F"
  if (maleNames.has(base)) return "M"
  if (writtenNames.has(base)) return undefined
  if (femaleEndings.some(ending => base.endsWith(ending))) return "F"
  if (maleEndings.some(ending => base.endsWith(ending))) return "M"
  return undefined
}

/**
 * The name for the `index`th world bot: its own place in the list (with a number once the list comes round). A
 * name already taken (by a bot renamed to fit its job) or one that does not fit `sex` (a Bard is always a man, a
 * Dancer always a woman) gives way to the next free name that fits.
 * @param {number} index
 * @param {{ sex?: string, taken?: Set<string> }} [options]
 */
export function botNameFor(index, { sex, taken = new Set() } = {}) {
  for (let step = 0; step < allNames.length * 4; step++) {
    const at = index + step
    const name = allNames[at % allNames.length] + (at >= allNames.length ? String(Math.floor(at / allNames.length) + 1) : "")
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
 * @param {string} sex
 * @param {Set<string>} [taken]
 */
export function fittingName(sex, taken = new Set()) {
  const free = name => !taken.has(name.toLowerCase())
  const listed = allNames.find(name => free(name) && nameSex(name) === sex)
  if (listed) return listed
  const inList = new Set(allNames.map(name => name.toLowerCase()))
  for (const ending of sex === "F" ? ["ira", "ia"] : ["ric", "or", "an"]) {
    for (const prefix of basePrefixes) {
      const name = prefix + ending
      if (/[aeiouy]$/.test(prefix) || prefix.endsWith(ending[0])) continue
      if (inList.has(name.toLowerCase()) || !free(name) || nameSex(name) !== sex) continue
      return name
    }
  }
  return undefined
}

/**
 * The world bot at `index`'s name and account, free of every name in `taken` (and added to it): its place in the
 * list, giving way to a name that fits `sex` when its job fixes one.
 * @param {number} index
 * @param {string | undefined} sex
 * @param {Set<string>} taken
 */
export function newBotName(index, sex, taken) {
  const name = botNameFor(index, { sex, taken })
  taken.add(name.toLowerCase())
  return { name, username: `bot${name.toLowerCase()}` }
}

/**
 * A bot's sex: what its job requires (Bard, Dancer), else what its name reads as, else a coin toss. The toss is
 * still drawn for every bot whose job leaves it free, so the looks drawn after it from the same seed stay as before.
 * @param {{ sex?: string } | undefined} job
 * @param {string} name
 * @param {() => number} random
 */
export function sexFor(job, name, random) {
  if (job?.sex) return job.sex
  const toss = random() < 0.5 ? "M" : "F"
  return nameSex(name) ?? toss
}

/**
 * Takes a name out of `names` for a bot of `sex`: the first that reads as that sex, else the first that suits
 * either, else the first. Without a sex it is simply the first.
 * @param {string[]} names
 * @param {string | undefined} sex
 */
export function takeName(names, sex) {
  const tests = sex ? [name => nameSex(name) === sex, name => !nameSex(name), () => true] : [() => true]
  for (const fits of tests) {
    const at = names.findIndex(fits)
    if (at >= 0) return names.splice(at, 1)[0]
  }
  return undefined
}

/**
 * Makes a saved bot's sex fit its name. Its sex follows the name; a Bard or Dancer, whose sex the job fixes, gets a
 * new name that fits instead (`rename`). Either change is marked `identity` with what the character had, so that the
 * host writes it to the account and character while the bot is offline (`fitIdentities`).
 * @param {any} bot
 * @param {{ fixed?: string, taken: Set<string>, rename: (sex: string) => string | undefined }} options
 */
export function fitIdentity(bot, { fixed, taken, rename }) {
  if (bot.identity) return bot
  const reads = nameSex(bot.name)
  if (fixed && reads && reads !== fixed) {
    const name = rename(fixed)
    if (!name) return bot
    taken.add(name.toLowerCase())
    return { ...bot, name, sex: fixed, identity: { name: bot.name, sex: bot.sex } }
  }
  if (!fixed && reads && bot.sex !== reads) return { ...bot, sex: reads, identity: { name: bot.name, sex: bot.sex } }
  return bot
}

/**
 * SQL that gives a saved bot's account and character the sex and name its plan now has (`fitIdentity`). The
 * character is found by the account, so it works whatever name the character still has.
 * @param {{ username: string, name: string, sex: string }} bot
 * @param {(value: string) => string} quote the upstream's SQL quoting (builds.mjs `quote`)
 */
export function identityStatements(bot, quote) {
  const account = `(SELECT account_id FROM login WHERE userid=${quote(bot.username)})`
  return [
    `UPDATE login SET sex=${quote(bot.sex)} WHERE userid=${quote(bot.username)};`,
    `UPDATE \`char\` SET name=${quote(bot.name)}, sex=${quote(bot.sex)} WHERE account_id=${account} AND char_num=0;`,
  ].join("\n")
}

/**
 * Writes the sex and name that saved bots' plans now have (`fitIdentity`) to their accounts and characters, once
 * they are offline: rAthena writes a character back as it lets go of it. A bot whose character is not made yet is
 * made that way; one still online keeps its change for the next start. Character names are unique, so a new name
 * another character holds gets a number (Lyra2), which reads the same. Returns whether any plan changed, so the
 * host saves the roster again. The database helpers are the upstream's (bots.mjs), passed in. Which bot accounts
 * exist, and the wait for the game server to let go of characters, are asked of the database here: the upstream's
 * own list and wait live inside its provisioning (bots/provision.mjs) since v0.11.0, out of a hook's reach.
 * @param {any[]} roster
 * @param {{ root: string, log: (text: string) => void, names: Set<string>,
 *   database: (statement: string, root: string) => string[][], quote: (value: string) => string,
 *   wait?: (ms: number) => Promise<void> }} host
 */
export async function fitIdentities(roster, { root, log, names, database, quote, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const plans = roster.filter(plan => plan.identity)
  if (!plans.length) return false
  const existingLogins = new Set(database("SELECT LOWER(userid) FROM login WHERE userid LIKE 'bot%';", root).map(([user]) => user))
  const made = plans.filter(plan => existingLogins.has(plan.username.toLowerCase()))
  for (const plan of plans) if (!made.includes(plan)) delete plan.identity
  if (!made.length) return true
  const users = made.map(plan => quote(plan.username)).join(", ")
  // The game server saves a character once more as it lets go of it (rAthena's char.cpp, char_set_char_offline), so
  // a change written before that is lost: wait up to a minute, then leave whoever is still online for the next start.
  const stillOnline = () => Number(database(`SELECT COUNT(*) FROM \`char\` c JOIN login l ON l.account_id = c.account_id WHERE l.userid IN (${users}) AND c.online > 0;`, root)[0]?.[0] ?? 0)
  for (let tries = 0; tries < 60 && stillOnline(); tries++) await wait(1000)
  const online = new Set(database(`SELECT LOWER(l.userid) FROM \`char\` c JOIN login l ON l.account_id = c.account_id WHERE l.userid IN (${users}) AND c.online > 0;`, root).map(([user]) => user))
  const owners = new Map(database("SELECT LOWER(c.name), LOWER(l.userid) FROM `char` c JOIN login l ON l.account_id = c.account_id;", root).map(([name, user]) => [name, user]))
  const ready = made.filter(plan => !online.has(plan.username.toLowerCase()))
  for (const plan of ready) {
    const user = plan.username.toLowerCase()
    const holder = name => owners.get(name.toLowerCase())
    if (holder(plan.name) && holder(plan.name) !== user) {
      const base = plan.name.replace(/[0-9]+$/, "")
      for (let suffix = 2; suffix <= 999 && holder(plan.name) && holder(plan.name) !== user; suffix++) plan.name = `${base}${suffix}`
    }
    owners.set(plan.name.toLowerCase(), user)
  }
  const renamed = ready.filter(plan => plan.name !== plan.identity.name).length
  if (ready.length) database(ready.map(plan => identityStatements(plan, quote)).join("\n"), root)
  for (const plan of ready) {
    names.delete(plan.identity.name)
    names.add(plan.name)
    delete plan.identity
  }
  const waiting = made.length - ready.length
  log(`Matched ${ready.length} bot(s) to the sex their name reads as`
    + `${renamed ? `, renaming ${renamed} Bard(s) and Dancer(s) to fit their job` : ""}`
    + `${waiting ? `; ${waiting} still online will change at the next start` : ""}.`)
  return true
}
