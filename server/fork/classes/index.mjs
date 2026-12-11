// @ts-check
// Bifrost fork, more bot classes (phase A): the switch for Whitesmith, Stalker, Clown and Gypsy, and how they are laid
// over the owner's roster. The fork is an add-on (living-world CONVENTIONS §1): his roster file only ever holds his
// own classes, so a bot that plays as a Whitesmith is a Blacksmith there, and the fork's own file,
// .bifrost/world/classes/bots.json (bg-bots.json for the battleground crew), says which bots play as which new class.
// At each start of a bot process, after the owner's planner has made the roster, `playAs` reads the switch, the
// record and the characters' classes in the game database (what each bot was last set up as), saves the record, and
// only then changes the chosen bots' job in memory and appends the four builds to his `jobs`, so his provisioning sets
// them up and his `jobOf` finds them. `afterLoadout` loads a Whitesmith's cart once his provisioning has run.
//
// Switched off, nothing is appended and no job changes; bots that were set up as a new class are set up as their
// parent again. With the fork's folders gone, the two hooks fail into a log line and his code plays every bot as the
// class his roster names. A missing piece (a class he has added himself, a bot no longer in the roster, a broken
// file) is skipped with one log line. It reads and writes only .bifrost/world/classes/.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import { classBuilds, parentOf } from "./builds.mjs"

/** @typedef {{ playsAs: string }} Entry */
/** @typedef {{ version: 1, bots: Record<string, Entry> }} ClassRecord */

/** The Anvils a Whitesmith's cart carries: 140 at 50 weight each, 7,000 of the cart's 8,000 (item_db_etc.yml 986). */
export const anvils = Object.freeze({ id: 986, amount: 140 })

export const classesDir = (/** @type {string} */ root) => path.join(root, ".bifrost", "world", "classes")
const settingsFile = (/** @type {string} */ root) => path.join(classesDir(root), "settings.json")
const recordFile = (/** @type {string} */ root, /** @type {boolean} */ battleground) => path.join(classesDir(root), battleground ? "bg-bots.json" : "bots.json")

/** Whether the switch is on: `{ "on": true }` in settings.json; off when the file is missing or unreadable. */
export function readSwitch(/** @type {string} */ root) {
  try {
    return JSON.parse(readFileSync(settingsFile(root), "utf8"))?.on === true
  } catch {
    return false
  }
}

/** Writes the switch (scripts/fork/classes.mjs). */
export function writeSwitch(/** @type {string} */ root, /** @type {boolean} */ on) {
  writeJson(settingsFile(root), { on })
}

function writeJson(/** @type {string} */ file, /** @type {unknown} */ value) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(temporary, file)
}

/**
 * The fork's record of who plays as what: an empty one when there is none, undefined when the file cannot be read,
 * so a half-written file never changes a bot.
 * @returns {ClassRecord | undefined}
 */
export function readRecord(/** @type {string} */ root, /** @type {boolean} */ battleground) {
  const file = recordFile(root, battleground)
  if (!existsSync(file)) return { version: 1, bots: {} }
  try {
    const record = JSON.parse(readFileSync(file, "utf8"))
    return record?.version === 1 && record.bots && typeof record.bots === "object" ? record : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether two records say the same, whatever order their bots are in. An unreadable record (undefined) is never the
 * same, so it is written again.
 * @param {ClassRecord | undefined} a
 * @param {ClassRecord} b
 */
function sameRecord(a, b) {
  if (!a || a.version !== b.version) return false
  const names = Object.keys(b.bots)
  return Object.keys(a.bots).length === names.length && names.every(name => a.bots[name]?.playsAs === b.bots[name].playsAs)
}

/**
 * Who plays as a new class, from the roster and the record (pure). In the world: within each parent class, the bots at
 * Level 70 or above, in the top half of the class by level (then by account), keeping every bot chosen before while it
 * still plays the parent class (the lead's rule, 2026-12-10). In the battleground crew: the second Dancer and the
 * second Bard of the range part, and the Blacksmith of the damage part (the Stalker stays out of battlegrounds).
 * @param {any[]} roster
 * @param {ClassRecord} record
 * @param {{ battleground?: boolean }} options
 * @returns {Map<string, string>} account name (lower case) to the class it plays as
 */
export function chooseBots(roster, record, { battleground = false } = {}) {
  /** @type {Map<string, string>} */
  const chosen = new Map()
  const user = (/** @type {any} */ plan) => String(plan.username).toLowerCase()
  if (battleground) {
    // A crew bot already playing a new class keeps it, whatever slot it holds now.
    for (const plan of roster) {
      const child = record.bots[user(plan)]?.playsAs
      if (child && plan.job === parentOf[/** @type {keyof typeof parentOf} */ (child)]) chosen.set(user(plan), child)
    }
    const nth = (/** @type {string} */ job, /** @type {string} */ group, /** @type {number} */ n) => roster.filter(plan => plan.job === job && plan.group === group)[n]
    for (const [plan, child] of /** @type {[any, string][]} */ ([[nth("Dancer", "range", 1), "Gypsy"], [nth("Bard", "range", 1), "Clown"], [nth("Blacksmith", "damage", 0), "Whitesmith"]])) {
      if (plan) chosen.set(user(plan), child)
    }
    return chosen
  }
  for (const [child, parent] of Object.entries(parentOf)) {
    const ofClass = roster.filter(plan => plan.job === parent && plan.role !== "battleground")
    for (const plan of ofClass) if (record.bots[user(plan)]?.playsAs === child) chosen.set(user(plan), child)
    const wanted = Math.floor(ofClass.length / 2)
    const eligible = ofClass
      .filter(plan => !chosen.has(user(plan)) && Number.isInteger(plan.level) && plan.level >= 70)
      .sort((a, b) => b.level - a.level || user(a).localeCompare(user(b)))
    let count = ofClass.filter(plan => chosen.has(user(plan))).length
    for (const plan of eligible) {
      if (count >= wanted) break
      chosen.set(user(plan), child)
      count++
    }
  }
  return chosen
}

/** The rAthena job ids of the four new classes and of their parents (src/common/mmo.hpp, enum e_job). */
const childIds = Object.freeze({ Whitesmith: 4011, Stalker: 4018, Clown: 4020, Gypsy: 4021 })
/** @type {Map<number, string>} */
const childById = new Map(Object.entries(childIds).map(([name, id]) => [id, name]))

/**
 * The character class of each bot of the four parent classes in the roster, from the game database: the only record
 * of what a bot was last set up as that cannot be lost or go stale (the owner's provisioning writes it, whichever
 * class it was given). One query per start. Bots with no character yet are absent.
 * @param {any[]} roster
 * @param {(statement: string, root: string) => string[][]} database
 * @param {string} root
 * @returns {Map<string, number>} account name (lower case) to `char.class`
 */
export function classesOf(roster, database, root) {
  const parents = new Set(Object.values(parentOf))
  const users = roster.filter(plan => parents.has(plan.job)).map(plan => String(plan.username).toLowerCase()).filter(user => /^[a-z0-9_]+$/.test(user))
  if (!users.length) return new Map()
  const rows = database(`SELECT LOWER(l.userid), c.class FROM \`char\` c JOIN login l ON l.account_id = c.account_id WHERE c.char_num = 0 AND LOWER(l.userid) IN (${users.map(user => `'${user}'`).join(", ")});`, root)
  return new Map(rows.map(([user, cls]) => [user, Number(cls)]))
}

/**
 * What the overlay will do this start (pure; nothing is changed). The record to save first; the plans to lay over
 * (with whether they must be set up as their new class); and the plans to set up as their parent again.
 * - A bot whose character is already one of the four, under its parent's plan, counts as chosen for that class, so a
 *   lost or unreadable record is rebuilt from the characters themselves.
 * - On: each chosen plan plays its new class; one whose character is not yet that class is set up again.
 * - Off: each plan whose character is one of the four is set up as its parent again; nothing is laid over.
 * - A record entry that is not an object, or names a class whose parent is not the bot's plan, is left out with a line.
 * @param {any[]} roster
 * @param {ClassRecord | undefined} record undefined when the file could not be read
 * @param {{ on: boolean, classOf: Map<string, number>, battleground?: boolean }} options
 */
export function planOverlay(roster, record, { on, classOf, battleground = false }) {
  const byUser = new Map(roster.map(plan => [String(plan.username).toLowerCase(), plan]))
  /** @type {string[]} */
  const notes = []
  /** @type {Record<string, Entry>} */
  const kept = {}
  for (const [name, entry] of Object.entries(record?.bots ?? {})) {
    const child = entry && typeof entry === "object" && typeof entry.playsAs === "string" ? entry.playsAs : undefined
    const plan = byUser.get(name)
    if (!child || !Object.hasOwn(parentOf, child)) notes.push(`${name}'s entry in the fork's class record is not one the fork knows: left out.`)
    else if (!plan) kept[name] = { playsAs: child }
    else if (plan.job !== parentOf[/** @type {keyof typeof parentOf} */ (child)]) notes.push(`${name} is in the fork's class record as a ${child}, but the roster has it as a ${plan.job}: left out.`)
    else kept[name] = { playsAs: child }
  }
  for (const [name, cls] of classOf) {
    const child = childById.get(cls)
    const plan = byUser.get(name)
    if (!child || !plan) continue
    if (plan.job === parentOf[/** @type {keyof typeof parentOf} */ (child)]) kept[name] = { playsAs: child }
    else notes.push(`${name}'s character is a ${child}, but the roster has it as a ${plan.job}: left to the owner's setup.`)
  }
  /** @type {ClassRecord} */
  const next = { version: 1, bots: kept }
  /** @type {{ plan: any, child: string, setUp: boolean }[]} */
  const lays = []
  /** @type {any[]} */
  const reverts = []
  if (on) {
    for (const [name, child] of chooseBots(roster, next, { battleground })) {
      const plan = /** @type {any} */ (byUser.get(name))
      next.bots[name] = { playsAs: child }
      lays.push({ plan, child, setUp: classOf.get(name) !== /** @type {Record<string, number>} */ (childIds)[child] })
    }
  } else {
    for (const [name, cls] of classOf) {
      const child = childById.get(cls)
      const plan = byUser.get(name)
      if (child && plan && plan.job === parentOf[/** @type {keyof typeof parentOf} */ (child)]) reverts.push(plan)
    }
  }
  return { record: next, lays, reverts, notes }
}

/**
 * Applies `planOverlay`'s answer to the plans, in memory only: a laid-over plan's `job` becomes its new class, with a
 * `toJSON` that writes the parent back, so the owner's roster file keeps his class; a plan to set up gets `ready:
 * false`, the owner's own value, so his provisioning sets it up as the job the plan has now.
 * @param {ReturnType<typeof planOverlay>} overlay
 */
export function applyOverlay({ lays, reverts }) {
  for (const { plan, child, setUp } of lays) {
    const parent = plan.job
    plan.job = child
    if (setUp) plan.ready = false
    Object.defineProperty(plan, "toJSON", {
      configurable: true,
      enumerable: false,
      value() { return { ...this, job: parent } },
    })
  }
  for (const plan of reverts) plan.ready = false
}

/**
 * Whether the fork's entry loads in this process. The rest of the fork reaches the owner's files only through it, and
 * it is either all there or all off in a process (server/fork/upstream.mjs); the classes follow it, so a fork whose
 * entry fails while loading never plays half its parts.
 */
export async function entryLoads() {
  return import("../upstream.mjs").then(() => true, () => false)
}

/**
 * Hook 1 (bots.mjs `runBots`, after the roster is planned, before the first save): reads the switch, the fork's record
 * and the characters' classes, saves the record, and only then lays the classes over the plans and, while the switch
 * is on, appends the four builds to the owner's `jobs` (a build whose name or id he already has is skipped: his
 * wins). If the classes cannot be read or the record cannot be saved, nothing changes and one line says why.
 * @param {{ roster: any[], root: string, database: (statement: string, root: string) => string[][], battleground?: unknown, log?: (text: string) => void }} host
 */
export async function playAs({ roster, root, database, battleground, log = console.log }) {
  if (!(await entryLoads())) {
    log("More classes are off this start: the fork's entry (server/fork/upstream.mjs) did not load.")
    return
  }
  const owner = await import("../../bots/builds.mjs")
  const on = readSwitch(root)
  const inBattle = Boolean(battleground)
  const record = readRecord(root, inBattle)
  /** @type {Map<string, number>} */
  let classOf
  try {
    classOf = classesOf(roster, database, root)
  } catch (error) {
    log(`Bifrost fork: more classes change nothing this start, as the characters' classes could not be read (${error instanceof Error ? error.message : error})`)
    return
  }
  if (!record) log("The fork's class record could not be read: it is rebuilt from the characters' classes.")
  const overlay = planOverlay(roster, record, { on, classOf, battleground: inBattle })
  for (const note of overlay.notes) log(note)
  try {
    // Written only when it changes, so a start with the switch off and nobody to record leaves no file behind.
    if (!sameRecord(record, overlay.record)) writeJson(recordFile(root, inBattle), overlay.record)
  } catch (error) {
    log(`Bifrost fork: more classes change nothing this start, as the fork's class record could not be saved (${error instanceof Error ? error.message : error})`)
    return
  }
  if (on) {
    for (const build of classBuilds(owner)) {
      if (owner.jobs.some(job => job.name === build.name || job.id === build.id)) {
        log(`The owner's roster already has a ${build.name}: the fork's build is left out.`)
        continue
      }
      owner.jobs.push(build)
    }
  }
  applyOverlay(overlay)
  if (overlay.lays.length) log(`More classes: ${overlay.lays.length} bot(s) play as Whitesmith, Stalker, Clown or Gypsy.`)
  if (overlay.reverts.length) log(`More classes are off: ${overlay.reverts.length} bot(s) are set up as their own class again.`)
}

/**
 * The SQL that loads a Whitesmith's cart (deleting its Anvils first, so a bot set up twice never doubles them), or,
 * for a bot of the record set up as its parent again, takes the Anvils out. Others get nothing.
 * @param {{ bot: any, charId: number }[]} loadouts
 * @param {ClassRecord} record
 * @param {(name: string) => any} jobOf
 * @param {boolean} [battleground] a battleground bot gets no cart (the owner's cart NPC serves world bots only)
 */
export function cartStatements(loadouts, record, jobOf, battleground = false) {
  const statements = []
  for (const { bot, charId } of loadouts) {
    if (!Number.isInteger(charId)) continue
    const known = record.bots[String(bot.username).toLowerCase()]
    const carts = Boolean(jobOf(bot.job)?.cart) && !battleground
    if (!carts && !known) continue
    statements.push(`DELETE FROM cart_inventory WHERE char_id=${charId} AND nameid=${anvils.id};`)
    if (carts) statements.push(`INSERT INTO cart_inventory (char_id, nameid, amount, identify) VALUES (${charId}, ${anvils.id}, ${anvils.amount}, 1);`)
  }
  return statements
}

/**
 * Hook 2 (bots.mjs, after the owner's loadout SQL, while the bots are still signed out): the carts, in a database
 * call of their own, so a fault here cannot stop his batch.
 * @param {{ loadouts: { bot: any, charId: number }[], root: string, database: (statement: string, root: string) => unknown, battleground?: unknown, log?: (text: string) => void }} host
 */
export async function afterLoadout({ loadouts, root, database, battleground, log = console.log }) {
  if (!(await entryLoads())) return
  const record = readRecord(root, Boolean(battleground))
  if (!record) return
  const { jobOf } = await import("../../bots/builds.mjs")
  const statements = cartStatements(loadouts, record, jobOf, Boolean(battleground))
  if (!statements.length) return
  try {
    database(statements.join("\n"), root)
  } catch (error) {
    log(`The Whitesmiths' carts were not loaded: ${error instanceof Error ? error.message : error}`)
  }
}
