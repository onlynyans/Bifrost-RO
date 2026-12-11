// @ts-check
// Bifrost fork, more bot classes (phase A): the four builds, the switch and the overlay on the owner's roster, the
// Whitesmith's cart, the four fights (through the owner's `decideAction`, so through the real hook), and the seams in
// his files. Spec: living-world "More bot classes, phase A", revision 2.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  buildInventory, buildSkills, buildVersion, cards, consumables, equipLevels, gearForLevel, jobOf, jobs, planRoster, statCost, wear,
} from "../../bots/builds.mjs"
import { decideAction } from "../../bots/combat.mjs"
import { classBuilds, classIds, parentOf } from "../classes/builds.mjs"
import { behindCell, delays, facingOf, fightFor, standsBehind, zenyReserve } from "../classes/fight.mjs"
import { afterLoadout, anvils, applyOverlay, cartStatements, chooseBots, planOverlay, playAs, readSwitch, writeSwitch } from "../classes/index.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
const builds = classBuilds({ jobOf, cards, wear })
const build = (/** @type {string} */ name) => builds.find(job => job.name === name)
const tempRoot = () => mkdtempSync(path.join(os.tmpdir(), "fork-classes-"))

// ---- The builds ----

test("the four builds are rAthena's classes, from their parents, and carry their own fight", () => {
  assert.deepEqual(builds.map(job => job.name), ["Whitesmith", "Stalker", "Clown", "Gypsy"])
  for (const job of builds) {
    assert.equal(job.id, classIds[/** @type {keyof typeof classIds} */ (job.name)])
    assert.equal(job.jobLevel, 70)
    assert.equal(typeof job.fight, "function")
    const parent = /** @type {any} */ (jobOf(parentOf[/** @type {keyof typeof parentOf} */ (job.name)]))
    for (const [id, level] of parent.skills) assert.ok(job.skills.some((/** @type {number[]} */ [own, at]) => own === id && at === level), `${job.name} keeps ${id}`)
    assert.equal(job.sex, parent.sex, `${job.name} keeps its parent's sex rule`)
  }
  assert.equal(build("Clown").sex, "M")
  assert.equal(build("Gypsy").sex, "F")
  assert.ok(!build("Whitesmith").skills.some((/** @type {number[]} */ [id]) => id === 459), "no Full Adrenaline Rush: a Soul Link skill")
  assert.ok(build("Whitesmith").cart)
  // Spent like the owner's transcendent builds: between his cheapest and dearest.
  const owners = jobs.filter(job => job.id >= 4001).map(job => statCost(job.stats))
  for (const job of builds) assert.ok(statCost(job.stats) <= Math.max(...owners), job.name)
})

// Prerequisites of the skills the builds add, from db/pre-re/skill_tree.yml at the pinned rAthena commit, per class.
const tree = {
  Whitesmith: { 39: [[36, 5]], 387: [[39, 5], [153, 1], [154, 1], [105, 1]], 485: [[42, 10], [110, 5], [387, 1]], 486: [[113, 5]] },
  Stalker: { 215: [[217, 5]], 216: [[218, 5]], 217: [[216, 5]], 218: [[211, 2]], 476: [[215, 5], [216, 5], [217, 5], [218, 5]], 390: [[215, 1]], 214: [[212, 2], [213, 2]], 213: [[51, 1]], 51: [[50, 5]] },
  Clown: { 394: [[47, 5], [316, 1]], 320: [[317, 3]], 489: [[45, 10], [317, 3]], 47: [[46, 5]] },
  Gypsy: { 394: [[47, 5], [324, 1]], 489: [[45, 10], [325, 3]], 47: [[46, 5]] },
}

test("every skill a build adds comes with the prerequisites rAthena's tree asks for", () => {
  for (const job of builds) {
    const learned = new Map(buildSkills(job))
    for (const [skill, needs] of Object.entries(tree[/** @type {keyof typeof tree} */ (job.name)])) {
      assert.ok(learned.has(Number(skill)), `${job.name} learns ${skill}`)
      for (const [need, level] of needs) assert.ok((learned.get(need) ?? 0) >= level, `${job.name}: ${skill} needs ${need} at ${level}`)
    }
  }
})

// Equip levels of the pieces the four wear that the owner's table leaves out (item_db_equip.yml EquipLevelMin).
const ownLevels = { 1311: 50, 13038: 70, 1926: 60, 1979: 60, 2374: 55, 2375: 55, 5208: 40 }

test("the four wear their gear from Level 70 on, with stand-ins where the owner's table has them, and enough cards", () => {
  for (const job of builds) {
    for (let level = 70; level <= 99; level++) {
      const rows = buildInventory({ job: job.name, level, headTop: 0, headMid: 0, headLow: 0 }, job)
      for (const [id, , equip] of rows) {
        if (equip) assert.ok((equipLevels[id] ?? ownLevels[/** @type {keyof typeof ownLevels} */ (id)] ?? 0) <= level, `${job.name} at ${level} wears ${id}`)
      }
      const geared = gearForLevel(job, level)
      for (const slot of ["weapon", "shield", "armor", "garment", "shoes"]) assert.ok(geared[slot], `${job.name} at ${level} has a ${slot}`)
    }
    const cardCount = buildInventory({ job: job.name, headTop: 0, headMid: 0, headLow: 0 }, job)
      .reduce((sum, [, , , , ...slots]) => sum + slots.filter(Boolean).length, 0)
    assert.ok(cardCount >= 7, `${job.name} has ${cardCount} cards`)
  }
})

// ---- The switch, the record and the overlay ----

/** A roster of `levels.length` bots of `job`, as the owner's planner writes them. */
const plansOf = (/** @type {string} */ job, /** @type {number[]} */ levels, extra = {}) =>
  levels.map((level, index) => ({ name: `${job}${index}`, username: `bot${job.toLowerCase().replace(/ /g, "")}${index}`, job, level, role: "hunter", ready: true, version: buildVersion, ...extra }))

/**
 * A stand-in for the owner's `database`: answers the class query from `classes` (account name to class id), and
 * records every statement it was sent.
 * @param {Map<string, number>} classes
 */
function fakeDatabase(classes) {
  /** @type {string[]} */
  const sent = []
  const database = (/** @type {string} */ statement) => {
    sent.push(statement)
    if (!statement.startsWith("SELECT LOWER(l.userid), c.class")) return []
    const users = [...statement.matchAll(/'([a-z0-9_]+)'/g)].map(match => match[1])
    return users.filter(user => classes.has(user)).map(user => [user, String(classes.get(user))])
  }
  return { database, sent }
}
const parentIds = { Blacksmith: 10, Rogue: 17, Bard: 19, Dancer: 20 }
/** The classes of a roster's characters as the owner set them up: each its plan's own class. @param {any[]} roster */
const setUpAsPlanned = roster => new Map(roster.filter(plan => plan.job in parentIds).map(plan => [plan.username.toLowerCase(), parentIds[/** @type {keyof typeof parentIds} */ (plan.job)]]))
/** A saved roster: the owner's planner, every bot ready and high enough to be chosen. @param {number} count */
const savedRoster = count => planRoster(count).map(plan => ({ ...plan, ready: true, level: 99, version: buildVersion }))

test("the switch is off by default, and off changes nothing: no job, no ready, no toJSON, no build", async () => {
  const dir = tempRoot()
  try {
    assert.equal(readSwitch(dir), false)
    const roster = savedRoster(60)
    const before = roster.map(plan => [plan.job, plan.ready])
    await playAs({ roster, root: dir, database: fakeDatabase(setUpAsPlanned(roster)).database, log: () => {} })
    assert.deepEqual(roster.map(plan => [plan.job, plan.ready]), before)
    assert.ok(roster.every(plan => !Object.getOwnPropertyDescriptor(plan, "toJSON")))
    assert.equal(jobs.length, 22, "the owner's 22 jobs")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the top half of each parent class at Level 70 and up plays the new class, and a bot once chosen stays", () => {
  const roster = [...plansOf("Blacksmith", [99, 90, 80, 72, 65, 55]), ...plansOf("Bard", [69, 60, 52])]
  const chosen = chooseBots(roster, { version: 1, bots: {} })
  assert.deepEqual([...chosen], [["botblacksmith0", "Whitesmith"], ["botblacksmith1", "Whitesmith"], ["botblacksmith2", "Whitesmith"]], "no Bard is at 70")
  const kept = chooseBots(roster, { version: 1, bots: { botblacksmith4: { playsAs: "Whitesmith" } } })
  assert.deepEqual([...kept.keys()].sort(), ["botblacksmith0", "botblacksmith1", "botblacksmith4"])
  // The battleground crew: the second Dancer and Bard of the range part, the damage part's Blacksmith; no Stalker.
  const crew = [
    ...plansOf("Dancer", [99, 99], { group: "range", role: "battleground" }), ...plansOf("Bard", [99, 99], { group: "range", role: "battleground" }),
    ...plansOf("Blacksmith", [99], { group: "damage", role: "battleground" }), ...plansOf("Rogue", [99], { group: "damage", role: "battleground" }),
  ]
  assert.deepEqual([...chooseBots(crew, { version: 1, bots: {} }, { battleground: true })].sort(),
    [["botbard1", "Clown"], ["botblacksmith0", "Whitesmith"], ["botdancer1", "Gypsy"]])
})

test("laid over, a bot plays its new class in memory, the roster file keeps the owner's class, and it is set up only while its character is not that class", () => {
  const roster = plansOf("Rogue", [99, 85, 60])
  const overlay = planOverlay(roster, { version: 1, bots: {} }, { on: true, classOf: new Map([["botrogue0", 17], ["botrogue1", 17]]) })
  assert.deepEqual(overlay.lays.map(lay => [lay.plan.username, lay.child, lay.setUp]), [["botrogue0", "Stalker", true]])
  assert.equal(roster[0].job, "Rogue", "planning changes nothing")
  applyOverlay(overlay)
  assert.equal(roster[0].job, "Stalker")
  assert.equal(roster[0].ready, false, "set up again, as a Stalker")
  assert.equal(roster[1].job, "Rogue")
  assert.deepEqual(overlay.record.bots.botrogue0, { playsAs: "Stalker" })
  assert.deepEqual(JSON.parse(JSON.stringify(roster)).map((/** @type {any} */ plan) => plan.job), ["Rogue", "Rogue", "Rogue"])
  assert.equal(Object.keys(roster[0]).includes("toJSON"), false, "not enumerable, so it never reaches a file")
  // Its character is a Stalker now: the next start leaves it ready, whatever version the owner gave it since. (After
  // he raises buildVersion his own setup runs once, as a Stalker, and the class stays 4018: no second setup.)
  const again = plansOf("Rogue", [99, 85, 60], { version: buildVersion - 1 })
  applyOverlay(planOverlay(again, overlay.record, { on: true, classOf: new Map([["botrogue0", 4018], ["botrogue1", 17]]) }))
  assert.deepEqual([again[0].job, again[0].ready], ["Stalker", true])
  // The owner set it up as a Rogue meanwhile (the fork was away): the fork sets it up as a Stalker again.
  const back = plansOf("Rogue", [99, 85, 60])
  applyOverlay(planOverlay(back, overlay.record, { on: true, classOf: new Map([["botrogue0", 17]]) }))
  assert.deepEqual([back[0].job, back[0].ready], ["Stalker", false])
})

test("switched off, a bot whose character is a new class is set up as its parent again and stays on the record", () => {
  const roster = plansOf("Dancer", [99, 85])
  const overlay = planOverlay(roster, { version: 1, bots: { botdancer0: { playsAs: "Gypsy" } } }, { on: false, classOf: new Map([["botdancer0", 4021], ["botdancer1", 20]]) })
  applyOverlay(overlay)
  assert.deepEqual(roster.map(plan => [plan.job, plan.ready]), [["Dancer", false], ["Dancer", true]])
  assert.deepEqual(overlay.record.bots.botdancer0, { playsAs: "Gypsy" }, "switching on again picks the same bot")
  assert.deepEqual(overlay.lays, [])
})

test("a lost or broken record is rebuilt from the characters' classes, on and off", () => {
  const classOf = new Map([["botbard0", 4020], ["botbard1", 19]])
  const on = planOverlay(plansOf("Bard", [72, 90]), undefined, { on: true, classOf })
  assert.deepEqual(on.lays.map(lay => [lay.plan.username, lay.setUp]), [["botbard0", false]], "a Clown already stays a Clown; the Bard at 90 is not taken, the class has its half")
  assert.deepEqual(on.record.bots, { botbard0: { playsAs: "Clown" } })
  const off = planOverlay(plansOf("Bard", [72, 90]), undefined, { on: false, classOf })
  assert.deepEqual(off.reverts.map(plan => plan.username), ["botbard0"], "switched off without a record: still set up as a Bard again")
})

test("a record entry that is not the fork's, or whose bot the roster has as another class, is left out with a line, on and off alike", () => {
  const roster = [...plansOf("Bard", [99]), ...plansOf("Rogue", [99])]
  /** @type {any} */
  const record = { version: 1, bots: { botbard0: null, botrogue0: { playsAs: "Whitesmith" }, botgone: { playsAs: "Clown" } } }
  for (const on of [true, false]) {
    const overlay = planOverlay(roster, record, { on, classOf: new Map([["botbard0", 4011]]) })
    assert.equal(overlay.notes.length, 3, overlay.notes.join("\n"))
    assert.deepEqual(overlay.reverts, [], "a Bard whose character is a Whitesmith is the owner's to set up, not the fork's")
    assert.ok(!overlay.lays.some(lay => lay.plan.username === "botrogue0"))
    assert.deepEqual(overlay.record.bots.botgone, { playsAs: "Clown" }, "a bot not in this roster keeps its entry")
  }
})

test("across starts: on, then off, then on again, each bot set up once per change, through playAs and its record", async () => {
  const dir = tempRoot()
  const owners = jobs.length
  try {
    const roster = savedRoster(60)
    const classes = setUpAsPlanned(roster)
    /** Starts the bot process once: plans from the saved file, lays over, and "provisions" what is not ready. */
    const start = async (/** @type {any[]} */ saved) => {
      const plans = saved.map(plan => ({ ...plan }))
      await playAs({ roster: plans, root: dir, database: fakeDatabase(classes).database, log: () => {} })
      const setUp = plans.filter(plan => !plan.ready).map(plan => plan.username)
      for (const plan of plans) if (!plan.ready) { classes.set(plan.username, /** @type {any} */ (jobOf(plan.job)).id); plan.ready = true }
      jobs.splice(owners)
      return { saved: JSON.parse(JSON.stringify(plans)), setUp, playing: plans.filter(plan => plan.job in classIds).length }
    }
    writeSwitch(dir, true)
    const first = await start(roster)
    assert.ok(first.setUp.length > 0 && first.setUp.length === first.playing)
    assert.ok(first.saved.every((/** @type {any} */ plan) => plan.job in parentIds || !(plan.job in classIds)), "his file holds his classes")
    const second = await start(first.saved)
    assert.deepEqual(second.setUp, [], "already set up: nothing again")
    assert.equal(second.playing, first.playing)
    writeSwitch(dir, false)
    const third = await start(second.saved)
    assert.deepEqual(third.setUp.sort(), first.setUp.sort(), "switched off: the same bots, set up as their own class")
    assert.equal(third.playing, 0)
    assert.ok([...classes.values()].every(cls => cls < 4000), "no character left a new class")
    writeSwitch(dir, true)
    const fourth = await start(third.saved)
    assert.deepEqual(fourth.setUp.sort(), first.setUp.sort(), "on again: the same bots")
  } finally {
    jobs.splice(owners)
    rmSync(dir, { recursive: true, force: true })
  }
})

test("nothing changes when the characters' classes cannot be read or the record cannot be saved", async () => {
  const dir = tempRoot()
  try {
    writeSwitch(dir, true)
    /** @type {string[]} */
    const said = []
    const roster = savedRoster(60)
    const before = roster.map(plan => [plan.job, plan.ready])
    await playAs({ roster, root: dir, database: () => { throw new Error("database down") }, log: text => said.push(text) })
    assert.deepEqual(roster.map(plan => [plan.job, plan.ready]), before)
    assert.equal(jobs.length, 22)
    // The record's place is taken by a folder, so it cannot be written.
    mkdirSync(path.join(dir, ".bifrost", "world", "classes", "bots.json"), { recursive: true })
    await playAs({ roster, root: dir, database: fakeDatabase(setUpAsPlanned(roster)).database, log: text => said.push(text) })
    assert.deepEqual(roster.map(plan => [plan.job, plan.ready]), before)
    assert.equal(jobs.length, 22)
    assert.match(said.join("\n"), /could not be read \(database down\)[\s\S]*could not be saved/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the record is written only when it changes: a start with the switch off and nobody to record leaves no file", async () => {
  const dir = tempRoot()
  const owners = jobs.length
  const file = path.join(dir, ".bifrost", "world", "classes", "bots.json")
  try {
    const roster = savedRoster(60)
    const again = roster.map(plan => ({ ...plan }))
    await playAs({ roster, root: dir, database: fakeDatabase(setUpAsPlanned(roster)).database, log: () => {} })
    assert.equal(existsSync(file), false, "off, nobody to record")
    writeSwitch(dir, true)
    await playAs({ roster, root: dir, database: fakeDatabase(setUpAsPlanned(roster)).database, log: () => {} })
    const written = readFileSync(file, "utf8")
    assert.ok(Object.keys(JSON.parse(written).bots).length > 0)
    // Mark the file with a trailing space (still valid JSON): a start that changes nothing must leave it as it is.
    const marked = `${written} `
    writeFileSync(file, marked)
    await playAs({ roster: again, root: dir, database: fakeDatabase(setUpAsPlanned(again)).database, log: () => {} })
    assert.equal(readFileSync(file, "utf8"), marked, "on again, same choice")
  } finally {
    jobs.splice(owners)
    rmSync(dir, { recursive: true, force: true })
  }
})

test("switched on, the four join the owner's jobs once, after his planner, and a name he has already is his", async () => {
  const dir = tempRoot()
  const owners = jobs.length
  try {
    writeSwitch(dir, true)
    const roster = savedRoster(60)
    await playAs({ roster, root: dir, database: fakeDatabase(setUpAsPlanned(roster)).database, log: () => {} })
    assert.equal(jobs.length, owners + 4)
    assert.equal(jobOf("Gypsy")?.id, 4021)
    for (const plan of roster) assert.ok(jobOf(plan.job), plan.job)
    await playAs({ roster: savedRoster(10), root: dir, database: fakeDatabase(new Map()).database, log: () => {} })
    assert.equal(jobs.length, owners + 4, "not twice")
  } finally {
    jobs.splice(owners)
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a Whitesmith's cart is loaded with Anvils, never twice; a bot back to its parent has them taken out", () => {
  const lookup = (/** @type {string} */ name) => build(name) ?? jobOf(name)
  const record = { version: 1, bots: { botback: { playsAs: "Whitesmith" } } }
  const sql = cartStatements([
    { bot: { username: "botsmith", job: "Whitesmith" }, charId: 7 },
    { bot: { username: "botback", job: "Blacksmith" }, charId: 8 },
    { bot: { username: "botother", job: "Blacksmith" }, charId: 9 },
  ], /** @type {any} */ (record), lookup)
  assert.deepEqual(sql, [
    `DELETE FROM cart_inventory WHERE char_id=7 AND nameid=${anvils.id};`,
    `INSERT INTO cart_inventory (char_id, nameid, amount, identify) VALUES (7, ${anvils.id}, ${anvils.amount}, 1);`,
    `DELETE FROM cart_inventory WHERE char_id=8 AND nameid=${anvils.id};`,
  ])
  assert.deepEqual(cartStatements([{ bot: { username: "botsmith", job: "Whitesmith" }, charId: 7 }], { version: 1, bots: {} }, lookup, true), [], "no cart in battlegrounds")
})

// ---- The fights, through the owner's decideAction and the hook in it ----

const open = { width: 40, height: 40, cells: new Uint8Array(1600).fill(1) }
/**
 * A combat context as bots.mjs builds it, for a bot of `name` at 20,20 with `mobs` around it.
 * @param {string} name
 * @param {{ mobs?: any[], statuses?: [number, number][], party?: number[], inventory?: number[], self?: object, [key: string]: any }} [options]
 */
function context(name, { mobs = [], statuses = [], party, inventory = [], self = {}, ...rest } = {}) {
  const job = build(name)
  const members = party && new Map([[100, { accountId: 100, name: "Bot", job: job.id, online: true, x: 20, y: 20, hp: 9000, maxHp: 9000 }],
    ...party.map((jobId, index) => /** @type {[number, any]} */ ([200 + index, { accountId: 200 + index, name: `Ally${index}`, job: jobId, online: true, x: 19, y: 21 + index, hp: 9000, maxHp: 9000 }]))])
  return {
    now: 1_000_000, map: "prt_fild08", grid: open, job, anchor: { x: 20, y: 20 }, stance: "balanced",
    self: { accountId: 100, name: "Bot", jobId: job.id, position: { x: 20, y: 20 }, hp: 9000, maxHp: 9000, sp: 600, maxSp: 600, dead: false, opt1: 0, opt2: 0, ...self },
    party: members ? { name: "Party", members } : undefined,
    units: new Map(mobs.map(mob => [mob.id, { kind: 5, dead: false, job: 1040, ...mob }])),
    inventory: new Map([[1, { index: 1, id: consumables.whitePot, count: 30 }], ...inventory.map((id, index) => /** @type {[number, any]} */ ([10 + index, { index: 10 + index, id, count: 500 }]))]),
    learnedSkills: new Map(buildSkills(job)),
    statuses: new Map([[100, new Map(statuses)]]),
    cooldowns: new Map(), aggroTargets: new Map(), zeny: 5_000_000,
    ...rest,
  }
}
const on = (/** @type {number[]} */ ...ids) => ids.map(id => /** @type {[number, number]} */ ([id, Infinity]))
const golem = (/** @type {object} */ more = {}) => ({ id: 5000, position: { x: 21, y: 20 }, maxHp: 1000, ...more })

test("the Whitesmith: Adrenaline Rush first, Cart Boost before Cart Termination on a tough target, and no zeny below the reserve", () => {
  assert.equal(decideAction(context("Whitesmith", { mobs: [golem()] })).skill, 111, "Adrenaline Rush")
  const buffed = on(23, 30)
  assert.equal(decideAction(context("Whitesmith", { mobs: [golem()], statuses: buffed })).type, "attack", "trash alone: plain hits")
  const tough = golem({ maxHp: 5000 })
  assert.equal(decideAction(context("Whitesmith", { mobs: [tough], statuses: buffed })).skill, 112, "Weapon Perfection on a tough target")
  const ready = [...buffed, ...on(24, 25, 673)]
  assert.equal(decideAction(context("Whitesmith", { mobs: [tough], statuses: ready })).skill, 387, "Cart Boost first")
  assert.equal(decideAction(context("Whitesmith", { mobs: [tough], statuses: [...ready, ...on(118)] })).skill, 485, "then Cart Termination")
  const poor = decideAction(context("Whitesmith", { mobs: [tough], statuses: [...ready, ...on(118)], zeny: zenyReserve + 900 }))
  assert.equal(poor.type, "attack", "below the reserve: no Cart Termination, no Mammonite")
  assert.equal(decideAction(context("Whitesmith", { mobs: [tough], statuses: [...buffed, ...on(24, 25)] })).skill, 42, "no cart: Mammonite")
  const boss = golem({ maxHp: 30000 })
  assert.equal(decideAction(context("Whitesmith", { mobs: [boss], statuses: ready })).skill, 486, "Maximum Over Thrust on a big target")
  const underMax = decideAction(context("Whitesmith", { mobs: [boss], statuses: [...buffed, ...on(24, 188, 673, 118)] }))
  assert.notEqual(underMax.skill, 113, "no Over Thrust under Maximum Over Thrust")
  const beside = decideAction(context("Whitesmith", { mobs: [boss, { id: 6000, kind: 5, position: { x: 24, y: 20 }, objective: true, player: true }], statuses: ready }))
  assert.notEqual(beside.skill, 486, "no Maximum Over Thrust beside an objective")
  assert.equal(decideAction(context("Whitesmith", { mobs: [golem()], statuses: buffed, party: [4008] })).skill, 112, "in a party: Weapon Perfection")
})

test("the Stalker Back Stabs only from behind, steps across after a hit, and holds after each try", () => {
  const steady = on(120)
  // Facing north (0): behind it is the cell south of it.
  const facingNorth = golem({ direction: 0 })
  assert.deepEqual(behindCell(facingNorth.position, 0), { x: 21, y: 19 })
  const step = decideAction(context("Stalker", { mobs: [facingNorth], statuses: steady }))
  assert.deepEqual([step.type, step.x, step.y], ["move", 21, 19])
  const stab = decideAction(context("Stalker", { mobs: [facingNorth], statuses: steady, self: { position: { x: 21, y: 19 } } }))
  assert.equal(stab.skill, 212)
  assert.equal(stab.tracksStatus, -212, "a hold on the target, since a refusal is never answered")
  // After a hit it faces the Stalker (south, 4): the next comes from the north.
  const turned = golem({ direction: 4, turnedAt: 2, walk: { from: { x: 21, y: 17 }, to: { x: 21, y: 20 }, at: 1 } })
  assert.equal(facingOf(turned), 4, "a turn after the walk wins")
  assert.equal(standsBehind({ x: 21, y: 21 }, turned.position, 4), true)
  assert.equal(standsBehind({ x: 21, y: 19 }, turned.position, 4), false)
  const held = context("Stalker", { mobs: [facingNorth], statuses: steady, self: { position: { x: 21, y: 19 } } })
  held.statuses.set(5000, new Map([[-212, Infinity]]))
  assert.equal(decideAction(held).type, "attack", "held: a plain hit")
  assert.equal(decideAction(context("Stalker", { mobs: [golem()] })).skill, 390, "Counter Instinct in a fight")
})

test("the Stalker hides only when safe and then sends nothing but Sightless Mind, Back Stab or Hiding", () => {
  const steady = on(120)
  const pair = [golem(), golem({ id: 5001, position: { x: 19, y: 20 } })]
  const hide = decideAction(context("Stalker", { mobs: pair, statuses: steady }))
  assert.deepEqual([hide.skill, hide.level, hide.tracksStatus], [51, 1, -51])
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: steady, self: { hp: 5600 } })).type, "attack", "not below 65% HP")
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: steady, mayAnchor: false })).type, "attack", "not while its squad moves on")
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: [...steady, ...on(4)] })).skill, 214, "hidden: Sightless Mind")
  const far = golem({ position: { x: 25, y: 20 } })
  assert.equal(decideAction(context("Stalker", { mobs: [far], statuses: [...steady, ...on(4)] })).skill, 51, "hidden, nothing beside it: out")
  assert.deepEqual(decideAction(context("Stalker", { mobs: [far], statuses: [...steady, ...on(4, -51)] })), { type: "wait" }, "and not again within the hold: it waits, so the owner's tick neither loots nor walks off")
  const player = golem({ player: true, maxHp: undefined })
  const strip = decideAction(context("Stalker", { mobs: [player], statuses: steady }))
  assert.deepEqual([strip.skill, strip.tracksStatus], [476, 50], "Full Divestment on a player, marked so a refusal takes it back")
  assert.notEqual(decideAction(context("Stalker", { mobs: [golem({ maxHp: 9000 })], statuses: steady })).skill, 476, "never on a monster")
})

test("the Clown and the Gypsy play only for a party, the right song, and never swing while playing", () => {
  const far = golem({ position: { x: 26, y: 20 }, maxHp: 5000 })
  assert.equal(decideAction(context("Clown", { mobs: [far], inventory: [1750] })).skill, 394, "alone: Arrow Vulcan")
  assert.equal(decideAction(context("Clown", { mobs: [far] })).skill === 394, false, "no Arrow, no Arrow Vulcan")
  assert.equal(decideAction(context("Clown", { mobs: [far], inventory: [1750], party: [4008] })).skill, 320, "melee party: Assassin Cross of Sunset")
  assert.equal(decideAction(context("Clown", { mobs: [far], inventory: [1750], party: [4009] })).skill, 321, "a healer: Poem of Bragi")
  assert.equal(decideAction(context("Gypsy", { mobs: [far], inventory: [1750], party: [4010] })).skill, 330, "a caster: Gypsy's Kiss")
  assert.equal(decideAction(context("Gypsy", { mobs: [far], inventory: [1750], party: [4008] })).skill, 329, "otherwise Lady Luck")
  const playing = on(69)
  assert.equal(decideAction(context("Clown", { mobs: [far], inventory: [1750], party: [4008], statuses: playing, lastSongAt: 999_000 })).skill, 316, "playing: Musical Strike")
  assert.equal(decideAction(context("Gypsy", { mobs: [golem()], party: [4008], statuses: playing, lastSongAt: 999_000 })), undefined, "playing, no arrows: no plain hit")
  const done = decideAction(context("Clown", { mobs: [], party: [4008], statuses: playing, lastSongAt: 900_000 }))
  assert.deepEqual([done.skill, done.tag], [304, "cancelSong"], "nothing left: Adaptation")
  const player = golem({ position: { x: 26, y: 20 }, player: true, maxHp: undefined })
  assert.equal(decideAction(context("Gypsy", { mobs: [player], inventory: [1750] })).skill, 489, "Tarot Card on a player")
  assert.notEqual(decideAction(context("Gypsy", { mobs: [far], inventory: [1750] })).skill, 489, "never on a monster")
})

test("a fight that throws gives way to the owner's decision, and the four's delays reach his table", () => {
  const marker = { type: "owner" }
  /** @type {any} */
  const helpers = { afterCastDelays: new Map(), pickTarget: () => { throw new Error("test") }, decideMelee: () => marker, decideUtility: () => marker }
  const warn = console.warn
  console.warn = () => {}
  try {
    assert.equal(fightFor("Stalker")(/** @type {any} */ (context("Stalker", { mobs: [golem()] })), [], [golem()], helpers), marker)
  } finally {
    console.warn = warn
  }
  assert.equal(helpers.afterCastDelays.get(394), 3000)
  assert.equal(helpers.afterCastDelays.has(212), false, "nothing for Back Stab, which his Rogues use")
})

// ---- Seams in the owner's files ----

const linesOf = (/** @type {string} */ file) => readFileSync(path.join(root, file), "utf8").split(/\r?\n/)
const hooks = (/** @type {string} */ file, /** @type {RegExp} */ pattern) => linesOf(file).filter(line => line.includes("// Bifrost fork:") && pattern.test(line))

test("the seven hooks are each there once, one marked statement, and the imports fail into a log line", () => {
  const one = (/** @type {string} */ file, /** @type {RegExp} */ pattern) => {
    const found = hooks(file, pattern)
    assert.equal(found.length, 1, `${file}: ${pattern}`)
    return found[0]
  }
  for (const name of ["playAs", "afterLoadout"]) {
    assert.match(one("server/bots.mjs", new RegExp(`classes\\.${name}\\(`)), /await import\(new URL\("\.\/fork\/classes\/index\.mjs", import\.meta\.url\)\.href\)\.then\(classes => classes\.\w+\(.*\)\)\.catch\(error => \{ if \(error\?\.code !== "ERR_MODULE_NOT_FOUND" \|\| error\.url !== new URL\("\.\/fork\/classes\/index\.mjs", import\.meta\.url\)\.href\) log\(`Bifrost fork: more classes are off/)
  }
  one("server/bots.mjs", /if \(this\.job\.cart\) for \(const wait of \[3000, 20000\]\) setTimeout\(\(\) => !stopping && !this\.session\.idle && this\.session\.whisper\("npc:BifrostBotWorld", "cart"\), wait\)/)
  one("server/bots.mjs", /^\s*zeny: this\.zeny, \/\//)
  one("server/bots.mjs", /^\s*direction: event\.direction \?\? this\.units\.get\(event\.id\)\?\.direction, \/\//)
  one("server/bots.mjs", /^\s*if \(event\.type === "turn" && this\.units\.has\(event\.id\)\) Object\.assign\(.*; else if \(event\.type === "stop" && event\.position && this\.units\.get\(event\.id\)\?\.walk/)
  one("server/bots/combat.mjs", /^\s*if \(ctx\.job\.whileHidden\) \{ const turn = ctx\.job\.whileHidden\(ctx, \{ hasStatus, decideSurvival \}\); if \(turn\) return turn \}/)
  const fight = one("server/bots/combat.mjs", /if \(ctx\.job\.fight\) return ctx\.job\.fight\(ctx, allies, mobs, \{/)
  for (const helper of ["canCast", "hasStatus", "findItem", "pickTarget", "moveIntoRange", "decideMelee", "decideUtility", "decideSurvival", "afterCastDelays"]) {
    assert.match(fight, new RegExp(`\\b${helper}\\b`))
  }
  // The fight hook comes after the Bio Lab and companion lines and before the archetype switch.
  const combat = linesOf("server/bots/combat.mjs")
  const at = combat.findIndex(line => line.includes("ctx.job.fight"))
  assert.ok(combat.findIndex(line => line.includes("decideBiolabAction(ctx, allies, mobs)")) < at)
  assert.ok(combat.findIndex(line => line.includes('ctx.companionDuty === "attacker"')) < at)
  assert.ok(combat.findIndex(line => line.includes("switch (ctx.job.archetype)")) === at + 1)
})

test("the owner's roster file is written in one place, from the plan objects themselves, so toJSON holds", () => {
  const source = readFileSync(path.join(root, "server", "bots.mjs"), "utf8")
  assert.equal((source.match(/writeFile\(/g) ?? []).length, 1, "one writer in bots.mjs")
  const save = /const all = \[\.\.\.roster, \.\.\.saved\.filter\(old => !roster\.some\(bot => bot\.username === old\.username\)\)\]\r?\n\s*await mkdir\(path\.dirname\(file\), \{ recursive: true \}\)\r?\n\s*await writeFile\(file, `\$\{JSON\.stringify\(all, null, 2\)\}\\n`\)/
  assert.ok(save.test(source), "save writes JSON.stringify of the roster's own plan objects")
  // The overlay comes after planning and before the first save.
  const planned = source.indexOf("planRoster(count, saved))")
  assert.ok(planned < source.indexOf("classes.playAs(") && source.indexOf("classes.playAs(") < source.indexOf("const save = "))
})

test("nothing in the fork's class modules runs the owner's builds or combat at import", () => {
  const dir = path.join(root, "server", "fork", "classes")
  const imports = (/** @type {string} */ file) => [...readFileSync(path.join(dir, file), "utf8").matchAll(/^import .* from "([^"]+)"/gm)].map(match => match[1])
  assert.deepEqual(imports("index.mjs").filter(from => !from.startsWith("node:")), ["./builds.mjs"])
  assert.deepEqual(imports("builds.mjs"), ["./fight.mjs"])
  assert.deepEqual(imports("fight.mjs"), ["../../../client/mvp.mjs", "../../bots/navigation.mjs"])
  for (const file of ["server/bots/navigation.mjs", "client/mvp.mjs"]) assert.doesNotMatch(readFileSync(path.join(root, file), "utf8"), /builds\.mjs|combat\.mjs/)
})

// What the owner's code does with the classes' hooks in his files when the fork is hidden. It runs as `node -e` under
// scripts/fork/without-fork.mjs (the removal test's loader), so nothing of the fork's can be the entry point.
const hiddenProbe = (/** @type {string} */ base) => `
const load = file => import(new URL(file, ${JSON.stringify(base)}).href)
const builds = await load("server/bots/builds.mjs")
const combat = await load("server/bots/combat.mjs")
await load("server/bots.mjs")
// Hooks 1 and 2 import this from server/bots.mjs; hidden, it fails as a missing file does, so only their catch runs.
const classes = await load("server/fork/classes/index.mjs").then(() => "loaded", error => error?.code ?? "failed")
// Hook 7: a character still of class 4011 whose roster says Blacksmith plays with his Blacksmith decision.
const job = builds.jobOf("Blacksmith")
const ctx = {
  now: 1000000, map: "prt_fild08", grid: { width: 40, height: 40, cells: new Uint8Array(1600).fill(1) }, job, anchor: { x: 20, y: 20 }, stance: "balanced",
  self: { accountId: 100, name: "Bot", jobId: 4011, position: { x: 20, y: 20 }, hp: 9000, maxHp: 9000, sp: 600, maxSp: 600, dead: false, opt1: 0, opt2: 0 },
  units: new Map([[5000, { id: 5000, kind: 5, job: 1040, position: { x: 21, y: 20 }, maxHp: 5000, dead: false }]]),
  inventory: new Map(), learnedSkills: new Map(builds.buildSkills(job)), statuses: new Map(), cooldowns: new Map(), aggroTargets: new Map(),
}
const action = combat.decideAction(ctx)
process.stdout.write(JSON.stringify({ jobs: builds.jobs.length, classes, action: { type: action?.type, skill: action?.skill }, fight: "fight" in job }))
`

test("with the fork hidden, his modules load with the hooks in them, the classes' import fails into hooks 1 and 2's catch, and a class-4011 character plays as his Blacksmith", () => {
  const hook = pathToFileURL(path.join(root, "scripts", "fork", "without-fork.mjs")).href
  const base = pathToFileURL(root + path.sep).href
  for (const mode of ["gone", "broken"]) {
    const run = spawnSync(process.execPath, ["--import", hook, "--input-type=module", "-e", hiddenProbe(base)], {
      cwd: root, encoding: "utf8", windowsHide: true, env: { ...process.env, BIFROST_WITHOUT_FORK: mode, NODE_TEST_CONTEXT: undefined },
    })
    assert.equal(run.status, 0, `${mode}: ${run.stderr}`)
    const seen = JSON.parse(run.stdout)
    assert.equal(seen.jobs, 22, `${mode}: his 22 jobs`)
    assert.equal(seen.fight, false)
    assert.deepEqual(seen.action, { type: "useSkill", skill: 111 }, `${mode}: his Blacksmith branch opens with Adrenaline Rush`)
    if (mode === "gone") assert.equal(seen.classes, "ERR_MODULE_NOT_FOUND", "the classes cannot load, so hooks 1 and 2 only log")
  }
})

test("hooks 1 and 2 as written in server/bots.mjs: silent when the classes' entry is gone, one line when a file inside it is missing or the fork's entry is broken", () => {
  const source = linesOf("server/bots.mjs")
  const statement = (/** @type {string} */ name) => /** @type {string} */ (source.find(line => line.includes(`classes.${name}(`))).split(" // Bifrost fork:")[0].trim()
    .replaceAll("import.meta.url", JSON.stringify(pathToFileURL(path.join(root, "server", "bots.mjs")).href))
  const dir = tempRoot()
  const script = `const log = text => console.log(text)
const roster = [], root = ${JSON.stringify(dir)}, battleground = undefined, customRoster = undefined, loadouts = [], database = () => []
${statement("playAs")}
${statement("afterLoadout")}
console.log("his path goes on")`
  const hook = pathToFileURL(path.join(root, "scripts", "fork", "without-fork.mjs")).href
  const run = (/** @type {string | undefined} */ mode) => spawnSync(process.execPath, [...(mode ? ["--import", hook] : []), "--input-type=module", "-e", script], {
    cwd: root, encoding: "utf8", windowsHide: true, env: { ...process.env, BIFROST_WITHOUT_FORK: mode ?? "", NODE_TEST_CONTEXT: undefined },
  })
  try {
    const said = Object.fromEntries(["gone", "inner", "broken", undefined].map(mode => {
      const result = run(mode)
      assert.equal(result.status, 0, `${mode}: ${result.stderr}`)
      return [mode ?? "present", result.stdout.trim().split(/\r?\n/)]
    }))
    assert.deepEqual(said.gone, ["his path goes on"], "a removed fork says nothing")
    assert.deepEqual(said.present, ["his path goes on"], "the switch is off by default")
    assert.equal(said.inner.length, 3)
    for (const line of said.inner.slice(0, 2)) assert.match(line, /^Bifrost fork: more classes are off \(Cannot find module '[^']*\/server\/fork\/classes\/builds\.mjs'/)
    assert.deepEqual(said.broken, ["More classes are off this start: the fork's entry (server/fork/upstream.mjs) did not load.", "his path goes on"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---- What the review asked to see behave, not only read (2026-12-10) ----

test("a hidden Stalker that needs a potion comes out of hiding first, before the owner's survival step", () => {
  const hidden = context("Stalker", { mobs: [golem()], statuses: [...on(120), ...on(4)], self: { hp: 5300 } })
  assert.deepEqual(decideAction(hidden), { type: "useSkill", skill: 51, level: 1, targetId: 100 }, "out of hiding, not a refused potion")
  // Out of hiding, the owner's survival step drinks.
  assert.equal(decideAction(context("Stalker", { mobs: [golem()], statuses: on(120), self: { hp: 5300 } })).type, "useItem")
  // Healthy and hidden: the hidden turn gives nothing and the fight goes on (Sightless Mind on what is beside it).
  assert.equal(decideAction(context("Stalker", { mobs: [golem()], statuses: [...on(120), ...on(4)] })).skill, 214)
  // His own classes never reach it.
  const lineIndex = linesOf("server/bots/combat.mjs").findIndex(line => line.includes("ctx.job.whileHidden"))
  assert.ok(lineIndex >= 0 && linesOf("server/bots/combat.mjs")[lineIndex + 1].includes("const survival = decideSurvival(ctx)"), "right before his survival step")
  assert.ok(jobs.every(job => !job.whileHidden && !job.fight), "no build of his carries either")
})

test("the Stalker hides only where his survival step would stay quiet a moment later: HP, SP, ailments", () => {
  const pair = [golem(), golem({ id: 5001, position: { x: 19, y: 20 } })]
  const steady = on(120)
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: steady, self: { hp: 8200 } })).skill, 51, "91%: hides")
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: steady, self: { hp: 7600 } })).type, "attack", "84%: a quarter lower would be in his potion range")
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: steady, inventory: [consumables.greenPot], self: { opt2: 0x01 } })).type, "useItem", "poisoned with a Green Potion on it: his step cures it first, and it does not hide")
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: steady, self: { opt2: 0x01 } })).skill, 51, "poisoned with nothing to cure it: his step would not act, so it may hide")
  const thirsty = context("Stalker", { mobs: pair, statuses: steady, inventory: [consumables.bluePot], self: { sp: 150 } })
  assert.equal(decideAction(thirsty).type, "attack", "SP that Hiding and Sightless Mind would take below his blue-potion line")
  assert.equal(decideAction(context("Stalker", { mobs: [...pair, { id: 7000, kind: 5, position: { x: 25, y: 20 }, objective: true }], statuses: steady })).type, "attack", "beside an objective")
  assert.equal(decideAction(context("Stalker", { mobs: pair, statuses: [...steady, ...on(-51)] })).type, "attack", "within the hold after a hide")
})

test("hidden, the Stalker never sends what rAthena drops: no Counter Instinct, no Full Divestment; a Back Stab from behind lands from hiding", () => {
  const player = golem({ player: true, maxHp: undefined, position: { x: 23, y: 20 } })
  const hiddenNoBuff = decideAction(context("Stalker", { mobs: [player], statuses: on(4) }))
  assert.ok(![390, 476].includes(hiddenNoBuff.skill), JSON.stringify(hiddenNoBuff))
  const facingNorth = golem({ direction: 0 })
  const stab = decideAction(context("Stalker", { mobs: [facingNorth], statuses: [...on(120), ...on(4)], self: { position: { x: 21, y: 19 } } }))
  assert.equal(stab.skill, 214, "something beside it: Sightless Mind first")
  const alone = golem({ direction: 0, position: { x: 21, y: 20 } })
  const fromHiding = context("Stalker", { mobs: [alone], statuses: [...on(120), ...on(4)], self: { position: { x: 21, y: 19 } } })
  fromHiding.learnedSkills.delete(214)
  assert.equal(decideAction(fromHiding).skill, 212, "from behind while hidden: Back Stab")
})

test("Back Stab needs a facing and a cell behind it: unknown facing, a wall or a long way round mean plain hits", () => {
  const steady = on(120)
  assert.equal(decideAction(context("Stalker", { mobs: [golem()], statuses: steady })).type, "attack", "facing unknown")
  const walled = context("Stalker", { mobs: [golem({ direction: 0 })], statuses: steady })
  walled.grid = { width: 40, height: 40, cells: new Uint8Array(1600).fill(1) }
  walled.grid.cells[19 * 40 + 21] = 0
  assert.equal(decideAction(walled).type, "attack", "the cell behind it cannot be stood on")
  const far = context("Stalker", { mobs: [golem({ direction: 0, position: { x: 30, y: 30 } })], statuses: steady })
  assert.notDeepEqual(decideAction(far), { type: "move", x: 30, y: 29 }, "more than 6 cells to the cell behind: walk in, not round")
  // After a stop, the stop's facing wins over the walk it ended; directions are masked to eight.
  assert.equal(facingOf({ id: 1, position: { x: 5, y: 5 }, direction: 6, turnedAt: 2, walk: { from: { x: 5, y: 1 }, to: { x: 5, y: 9 }, at: 1 } }), 6)
  assert.equal(facingOf({ id: 1, position: { x: 5, y: 5 }, direction: 9 }), 1)
})

test("Maximum Over Thrust keeps to the zeny reserve too", () => {
  const boss = golem({ maxHp: 30000 })
  const statuses = [...on(23, 30, 24, 25, 673)]
  assert.equal(decideAction(context("Whitesmith", { mobs: [boss], statuses, zeny: zenyReserve + 5000 })).skill, 486)
  assert.notEqual(decideAction(context("Whitesmith", { mobs: [boss], statuses, zeny: zenyReserve + 4999 })).skill, 486)
})

test("none of the owner's 22 builds learns a skill whose after-cast delay the fork adds, so his bots wait as before", () => {
  const added = delays.map(([id]) => id)
  for (const job of jobs.slice(0, 22)) {
    const learned = new Set(buildSkills(job).map(([id]) => id))
    assert.deepEqual(added.filter(id => learned.has(id)), [], job.name)
  }
})

test("a fight that keeps failing says so once, not every turn", () => {
  /** @type {any} */
  const helpers = { afterCastDelays: new Map(), pickTarget: () => { throw new Error("test") }, decideMelee: () => ({ type: "owner" }), decideUtility: () => ({ type: "owner" }) }
  const warn = console.warn
  /** @type {unknown[]} */
  const said = []
  console.warn = (...args) => said.push(args)
  try {
    const fight = fightFor("Whitesmith")
    for (let turn = 0; turn < 5; turn++) fight(/** @type {any} */ (context("Whitesmith", { mobs: [golem()] })), [], [golem()], helpers)
  } finally {
    console.warn = warn
  }
  assert.equal(said.length, 1)
})

test("afterLoadout reads the record, leaves battleground carts empty, and turns a database fault into one line", async () => {
  const dir = tempRoot()
  const owners = jobs.length
  try {
    mkdirSync(path.join(dir, ".bifrost", "world", "classes"), { recursive: true })
    writeFileSync(path.join(dir, ".bifrost", "world", "classes", "bots.json"), JSON.stringify({ version: 1, bots: { botback: { playsAs: "Whitesmith" } } }))
    jobs.push(.../** @type {any[]} */ (builds))
    /** @type {string[]} */
    const sent = []
    const loadouts = [{ bot: { username: "botsmith", job: "Whitesmith" }, charId: 7 }, { bot: { username: "botback", job: "Blacksmith" }, charId: 8 }]
    await afterLoadout({ loadouts, root: dir, database: statement => sent.push(statement), log: () => {} })
    assert.equal(sent.length, 1)
    assert.match(sent[0], /DELETE FROM cart_inventory WHERE char_id=7[\s\S]*INSERT INTO cart_inventory[\s\S]*DELETE FROM cart_inventory WHERE char_id=8/)
    sent.length = 0
    await afterLoadout({ loadouts: loadouts.slice(0, 1), root: dir, database: statement => sent.push(statement), battleground: true, log: () => {} })
    assert.deepEqual(sent, [], "a battleground crew's record has no such bot, and its Whitesmiths get no cart")
    /** @type {string[]} */
    const said = []
    await afterLoadout({ loadouts, root: dir, database: () => { throw new Error("database down") }, log: text => said.push(text) })
    assert.deepEqual(said, ["The Whitesmiths' carts were not loaded: database down"])
  } finally {
    jobs.splice(owners)
    rmSync(dir, { recursive: true, force: true })
  }
})
