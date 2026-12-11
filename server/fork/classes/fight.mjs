// @ts-check
// Bifrost fork, more bot classes (phase A): how a Whitesmith, a Stalker, a Clown and a Gypsy fight. Each build in
// builds.mjs carries one of these as `fight`, and the owner's `decideAction` (bots/combat.mjs) calls it through one
// marked line, passing his own helpers, so his class AI is untouched. A fight is pure: a combat context in, one
// action out. It keeps no state of its own: what it needs to remember rides on the owner's mechanisms (status icons
// in `ctx.statuses`, `tracksStatus` marks set when an action is sent and taken back when it is refused, the song tags
// and their times). A fight that throws falls back to the owner's decision for an unnamed melee or utility class.
//
// The rules come from rAthena at the commit rathena/Dockerfile pins (db/pre-re/skill_db.yml, status.yml, skill.cpp
// and src/map/skills/), and from what the test world showed on 2026-12-10 (spec "More bot classes, phase A",
// section 2): a refused Back Stab is never answered, a monster turns to face the Stalker that Back Stabbed it, the
// performer carries status 69 while a song plays, and a Whitesmith's cart is status 673.
import { isMvpMob } from "../../../client/mvp.mjs"
import { distance, facingDirection, hasLineOfSight, isWalkable, kiteCell } from "../../bots/navigation.mjs"

/**
 * The owner's helpers, passed by the hook in combat.mjs `decideAction`.
 * @typedef {{
 *   canCast: (ctx: any, skill: number, minSp?: number) => boolean,
 *   hasStatus: (statuses: any, id: number, status: number, now: number) => boolean,
 *   findItem: (inventory: any, itemId: number) => any,
 *   pickTarget: (ctx: any, mobs: any[], allies: any[]) => any,
 *   moveIntoRange: (ctx: any, target: { x: number, y: number }, range: number, options?: { requireLos?: boolean }) => any,
 *   decideMelee: (ctx: any, allies: any[], mobs: any[]) => any,
 *   decideUtility: (ctx: any, allies: any[], mobs: any[]) => any,
 *   decideSurvival: (ctx: any) => any,
 *   afterCastDelays: Map<number, number>,
 * }} Helpers
 */

/**
 * What a fight reads from the owner's combat context (bots.mjs `#combatContext`; his types.d.ts lacks some fields).
 * @typedef {{ x: number, y: number }} Cell
 * @typedef {{ id: number, kind?: number, job?: number, position: Cell, hp?: number, maxHp?: number, dead?: boolean,
 *   player?: boolean, objective?: boolean, direction?: number, turnedAt?: number, walk?: { from: Cell, to: Cell, at: number } }} Unit
 * @typedef {{ self: { accountId: number, position: Cell, hp: number, maxHp: number, sp: number, maxSp: number, opt2?: number },
 *   now: number, statuses: Map<number, Map<number, number>>, inventory: any, units: Map<number, Unit>, grid?: any,
 *   party?: any, anchor?: Cell, mayAnchor?: boolean, zeny?: number, lastSongAt?: number, lastJokeAt?: number,
 *   lastHammerAt?: number, castWindowMs?: number, castTimes?: Map<number, number> }} Context
 */

// Skill ids (db/pre-re/skill_db.yml).
const skill = Object.freeze({
  mammonite: 42, hammerFall: 110, adrenaline: 111, weaponPerfection: 112, overthrust: 113, crazyUproar: 155,
  cartBoost: 387, cartTermination: 485, maxOverthrust: 486,
  hiding: 51, backStab: 212, raid: 214, stripWeapon: 215, stripShield: 216, stripArmor: 217, stripHelm: 218,
  rejectSword: 390, fullStrip: 476,
  adaptation: 304, musicalStrike: 316, frostJoke: 318, poemOfBragi: 321, assassinCross: 320,
  throwArrow: 324, scream: 326, fortuneKiss: 329, serviceForYou: 330, arrowVulcan: 394, tarot: 489,
})

// Status icons (rAthena src/map/status.hpp, enum efst_type).
const icon = Object.freeze({
  hiding: 4, adrenaline: 23, weaponPerfection: 24, overthrust: 25, crazyUproar: 30, noEquipWeapon: 50,
  performing: 69, cartBoost: 118, rejectSword: 120, maxOverthrust: 188, cart: 673,
})

// Marks of the fork's own, never sent by the server, set through `tracksStatus` when an action is sent. The owner's
// `hasStatus` counts a status as on while more than 4 s of it remain, so a hold of h seconds is marked for h + 4.
// - On a target: a Back Stab was just sent at it. A refused Back Stab is never answered (measured), so without this
//   the Stalker would send it every turn instead of moving or hitting.
// - On the Stalker itself: it just sent Hiding, so hiding, finding nothing beside it, coming out and hiding again
//   cannot loop faster than once in 5 s.
const hold = Object.freeze({ backStab: -212, hiding: -51 })
const holdMs = Object.freeze({ backStab: 1500 + 4000, hiding: 5000 + 4000 })

const arrow = 1750 // Arrow, worn in the ammunition slot (builds.mjs consumables.arrow)
// Party members whose casts Poem of Bragi or Gypsy's Kiss help: Priest, High Priest, Wizard, High Wizard, Sage,
// Professor (rAthena job ids; party members carry only a job id in the context).
const castersAndHealers = new Set([8, 4009, 9, 4010, 16, 4017])

/** After-cast delays of a second or more at the levels cast (skill_db.yml AfterCastActDelay), for the owner's table. */
export const delays = Object.freeze([
  [skill.arrowVulcan, 3000], [skill.tarot, 3000], [skill.stripWeapon, 1000], [skill.stripShield, 1000],
  [skill.stripArmor, 1000], [skill.stripHelm, 1000], [skill.fullStrip, 1000],
])

/** The Whitesmith keeps this much zeny for potions and wings and spends none of it on skills (the lead, 2026-12-10). */
export const zenyReserve = 500000

const pct = (/** @type {number} */ value, /** @type {number} */ most) => (most > 0 ? value / most : 1)
const hasLos = (/** @type {Context} */ ctx, /** @type {Cell} */ to) => !ctx.grid || hasLineOfSight(ctx.grid, ctx.self.position, to)
/** Whether the bot is hidden now, from the server's own icon (status 4), without `hasStatus`' four-second margin. */
const hiddenNow = (/** @type {Context} */ ctx) => (ctx.statuses?.get(ctx.self.accountId)?.get(icon.hiding) ?? 0) > ctx.now
/** How much more HP than now the Stalker counts as lost before it hides, for hits already on their way. */
const hideMargin = 0.25
const nextTo = (/** @type {Cell} */ a, /** @type {Cell} */ b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1
const selfBuff = (/** @type {Context} */ ctx, /** @type {number} */ id, /** @type {number} */ level, /** @type {number} */ status, /** @type {number} */ ms) =>
  ({ type: "useSkill", skill: id, level, targetId: ctx.self.accountId, tracksStatus: status, statusMs: ms })

/** A target worth the expensive skills: a player (the view gives players no HP), an MVP, or 3,000 HP or more. */
export const isTough = (/** @type {Unit} */ unit) => Boolean(unit.player || isMvpMob(unit.job, unit.maxHp) || (unit.maxHp ?? 0) >= 3000)
/** A target worth Maximum Over Thrust: a player, an MVP, or 25,000 HP or more. */
export const isBig = (/** @type {Unit} */ unit) => Boolean(unit.player || isMvpMob(unit.job, unit.maxHp) || (unit.maxHp ?? 0) >= 25000)
/** A battleground objective within 9 cells (battle.mjs marks them `objective`): no Maximum Over Thrust, no hiding. */
const nearObjective = (/** @type {Context} */ ctx) => [...ctx.units.values()].some(unit => unit.objective && !unit.dead && unit.position && distance(ctx.self.position, unit.position) <= 9)
/** Whether another party member is on hand: within `reach` cells and alive. */
const company = (/** @type {Context} */ ctx, /** @type {any[]} */ allies, reach = 14) =>
  Boolean(ctx.party) && allies.some(ally => !ally.isSelf && !ally.dead && ally.position && distance(ctx.self.position, ally.position) <= reach)

// Protocol directions: 0 north (+y), counting anticlockwise (navigation.mjs facingDirection).
const steps = [[0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1]]

/**
 * Which way `unit` faces: the way it is walking, or the way the server last said it turned or stopped (the turn,
 * stop and standing packets, kept by two marked lines in bots.mjs). This server never turns a monster to its victim
 * (attack_direction_change: 0), so a monster that stands still faces where it last walked or turned. A walk is known
 * only from where it began to where it goes, so its direction is the whole walk's, which on a bent path can differ
 * from its last step's; a wrong guess costs one refused Back Stab and a 1.5 s hold. In a castle the view's copies of
 * enemy players carry no walk (siege.mjs spreads them), so only their last turn or standing packet counts there.
 * Directions are masked to the eight the protocol has (the client decodes four bits).
 * @param {Unit} unit
 * @returns {number | undefined}
 */
export function facingOf(unit) {
  const walked = unit.walk && (unit.walk.from.x !== unit.walk.to.x || unit.walk.from.y !== unit.walk.to.y)
  if (walked && unit.walk && (unit.turnedAt ?? 0) < unit.walk.at) return facingDirection(unit.walk.from, unit.walk.to) & 7
  return Number.isInteger(unit.direction) ? /** @type {number} */ (unit.direction) & 7 : undefined
}

/** The cell behind `unit` as it faces `facing`: from there the Stalker looks the way the unit looks. */
export const behindCell = (/** @type {Cell} */ at, /** @type {number} */ facing) => ({ x: at.x - steps[facing][0], y: at.y - steps[facing][1] })

/** Whether Back Stab lands from `from`: rAthena wants the caster's direction to the target within 45 degrees of the target's facing (skill.cpp RG_BACKSTAP, map.cpp map_check_dir). */
export function standsBehind(/** @type {Cell} */ from, /** @type {Cell} */ at, /** @type {number} */ facing) {
  if (!nextTo(from, at) || (from.x === at.x && from.y === at.y)) return false
  const look = facingDirection(from, at)
  return look === facing || (look + 1) % 8 === facing || (look + 7) % 8 === facing
}

/**
 * The Whitesmith (spec section 3): Adrenaline Rush and Crazy Uproar in any fight; Weapon Perfection and Over Thrust in
 * a party or on a tough target (Over Thrust does nothing under Maximum Over Thrust: status.yml Overthrust, Fail:
 * Maxoverthrust); Maximum Over Thrust on big targets; Hammer Fall on three; Cart Boost then Cart Termination on tough
 * targets with a cart; Mammonite without one; plain hits otherwise. No skill that costs zeny below the reserve.
 * @param {Context} ctx @param {any[]} allies @param {Unit[]} mobs @param {Helpers} h
 */
function whitesmith(ctx, allies, mobs, h) {
  const { self, now, statuses } = ctx
  const on = (/** @type {number} */ status) => h.hasStatus(statuses, self.accountId, status, now)
  const affords = (/** @type {number} */ zeny) => (ctx.zeny ?? 0) >= zenyReserve + zeny
  if (mobs.length) {
    if (!on(icon.adrenaline) && h.canCast(ctx, skill.adrenaline, 32)) return selfBuff(ctx, skill.adrenaline, 5, icon.adrenaline, 150000)
    if (!on(icon.crazyUproar) && h.canCast(ctx, skill.crazyUproar, 8)) return selfBuff(ctx, skill.crazyUproar, 1, icon.crazyUproar, 300000)
  }
  const target = h.pickTarget(ctx, mobs, allies)
  if (!target) return undefined
  const tough = isTough(target)
  if (company(ctx, allies) || tough) {
    if (!on(icon.weaponPerfection) && h.canCast(ctx, skill.weaponPerfection, 10)) return selfBuff(ctx, skill.weaponPerfection, 5, icon.weaponPerfection, 50000)
    if (!on(icon.maxOverthrust) && !on(icon.overthrust) && h.canCast(ctx, skill.overthrust, 10)) return selfBuff(ctx, skill.overthrust, 5, icon.overthrust, 100000)
  }
  if (isBig(target) && !on(icon.maxOverthrust) && affords(5000) && !nearObjective(ctx) && h.canCast(ctx, skill.maxOverthrust, 15)) {
    return selfBuff(ctx, skill.maxOverthrust, 5, icon.maxOverthrust, 180000)
  }
  const dist = distance(self.position, target.position)
  const around = mobs.filter(mob => !mob.dead && distance(target.position, mob.position) <= 2).length
  if (around >= 3 && dist <= 2 && now - (ctx.lastHammerAt ?? 0) > 6000 && h.canCast(ctx, skill.hammerFall, 10)) {
    return { type: "useSkillAt", skill: skill.hammerFall, level: 5, x: target.position.x, y: target.position.y, tag: "hammer" }
  }
  const spare = pct(self.sp, self.maxSp) > 0.3
  if (tough && spare && on(icon.cart) && affords(1500)) {
    if (!on(icon.cartBoost)) {
      if (h.canCast(ctx, skill.cartBoost, 20)) return selfBuff(ctx, skill.cartBoost, 1, icon.cartBoost, 60000)
    } else if (h.canCast(ctx, skill.cartTermination, 15)) {
      return h.moveIntoRange(ctx, target.position, 2) ?? { type: "useSkill", skill: skill.cartTermination, level: 10, targetId: target.id }
    }
  }
  if (tough && spare && dist <= 1.5 && affords(1000) && h.canCast(ctx, skill.mammonite, 5)) {
    return { type: "useSkill", skill: skill.mammonite, level: 10, targetId: target.id }
  }
  return h.moveIntoRange(ctx, target.position, 1.5) ?? { type: "attack", targetId: target.id }
}

/**
 * The Stalker (spec section 3): while hidden only Sightless Mind, Back Stab or coming out; Counter Instinct in a fight;
 * Full Divestment on players; Back Stab from behind, stepping across after each hit; hide then Sightless Mind on two
 * monsters beside it; plain hits otherwise. It never hides when the owner's survival step would act on the state it
 * would be in a moment later (a quarter of its HP lower, the SP of Hiding and Sightless Mind spent), asking his own
 * `decideSurvival` rather than copying its numbers: a hidden character can use no item (status.yml Hiding,
 * NoConsumeItem). Should it still need a potion while hidden, `whileHidden` brings it out first.
 * @param {Context} ctx @param {any[]} allies @param {Unit[]} mobs @param {Helpers} h
 */
function stalker(ctx, allies, mobs, h) {
  const { self, now, statuses } = ctx
  const on = (/** @type {number} */ status) => h.hasStatus(statuses, self.accountId, status, now)
  const beside = mobs.filter(mob => !mob.dead && !mob.objective && nextTo(self.position, mob.position))
  const target = h.pickTarget(ctx, mobs, allies)
  const facing = target ? facingOf(target) : undefined
  const stabbable = target && facing !== undefined && !target.objective && !h.hasStatus(statuses, target.id, hold.backStab, now)
  const stab = () => ({ type: "useSkill", skill: skill.backStab, level: 10, targetId: target.id, tracksStatus: hold.backStab, statusMs: holdMs.backStab })
  // Hidden: rAthena drops any other request with no answer, so the bot waits rather than let the owner's tick loot,
  // sit or walk off.
  if (hiddenNow(ctx)) {
    if (beside.length && h.canCast(ctx, skill.raid, 20)) return { type: "useSkill", skill: skill.raid, level: 5, targetId: self.accountId }
    if (stabbable && standsBehind(self.position, target.position, /** @type {number} */ (facing)) && h.canCast(ctx, skill.backStab, 16)) return stab()
    if (!on(hold.hiding) && h.canCast(ctx, skill.hiding, 0)) return { type: "useSkill", skill: skill.hiding, level: 1, targetId: self.accountId }
    return { type: "wait" }
  }
  if (mobs.length && !on(icon.rejectSword) && h.canCast(ctx, skill.rejectSword, 30)) return selfBuff(ctx, skill.rejectSword, 5, icon.rejectSword, 300000)
  if (!target) return undefined
  if (target.player && !h.hasStatus(statuses, target.id, icon.noEquipWeapon, now) && h.canCast(ctx, skill.fullStrip, 30)) {
    return h.moveIntoRange(ctx, target.position, 1) ?? { type: "useSkill", skill: skill.fullStrip, level: 5, targetId: target.id, tracksStatus: icon.noEquipWeapon, statusMs: 135000 }
  }
  if (stabbable && h.canCast(ctx, skill.backStab, 16)) {
    if (standsBehind(self.position, target.position, /** @type {number} */ (facing))) return stab()
    const cell = behindCell(target.position, /** @type {number} */ (facing))
    if ((!ctx.grid || isWalkable(ctx.grid, cell.x, cell.y)) && distance(self.position, cell) <= 6) return { type: "move", x: cell.x, y: cell.y }
  }
  const later = { ...ctx, lastItemAt: -Infinity, self: { ...self, hp: self.hp - self.maxHp * hideMargin, sp: self.sp - 10 - 20 } }
  const clear = !h.decideSurvival(later)
  if (beside.length >= 2 && clear && ctx.mayAnchor !== false && !nearObjective(ctx) && !on(hold.hiding) && h.canCast(ctx, skill.hiding, 10) && h.canCast(ctx, skill.raid, 0)) {
    return { type: "useSkill", skill: skill.hiding, level: 1, targetId: self.accountId, tracksStatus: hold.hiding, statusMs: holdMs.hiding }
  }
  return h.moveIntoRange(ctx, target.position, 1.5) ?? { type: "attack", targetId: target.id }
}

/**
 * The Clown and the Gypsy (spec section 3): a performer who plays only for a party, reads whether it is playing from
 * status 69 (the owner's song tag marks every song as 180 s; Assassin Cross of Sunset and Lady Luck last 120 s),
 * cancels a song when the party is 12 cells away or no monster is left, strikes with arrows while playing, and
 * shoots Arrow Vulcan between songs. Tarot Card of Fate only on players: on a monster one card in seven sends it away.
 * @param {"Clown" | "Gypsy"} name
 */
function performer(name) {
  const clown = name === "Clown"
  const strike = clown ? skill.musicalStrike : skill.throwArrow
  const crowdSkill = clown ? skill.frostJoke : skill.scream
  /** @param {Context} ctx @param {any[]} allies @param {Unit[]} mobs @param {Helpers} h */
  return (ctx, allies, mobs, h) => {
    const { self, now, statuses } = ctx
    const playing = h.hasStatus(statuses, self.accountId, icon.performing, now)
    const away = Boolean(ctx.party && ctx.anchor && distance(self.position, ctx.anchor) > 12)
    const arrows = Boolean(h.findItem(ctx.inventory, arrow))
    if (playing && (away || !mobs.length) && now - (ctx.lastSongAt ?? 0) >= 5500 && h.canCast(ctx, skill.adaptation, 1)) {
      return { type: "useSkill", skill: skill.adaptation, level: 1, targetId: self.accountId, tag: "cancelSong" }
    }
    const target = h.pickTarget(ctx, mobs, allies)
    if (playing) {
      if (!target) return undefined
      if (distance(self.position, target.position) > 9 || !hasLos(ctx, target.position)) return h.moveIntoRange(ctx, target.position, 8, { requireLos: true })
      return arrows && h.canCast(ctx, strike, 9) ? { type: "useSkill", skill: strike, level: 5, targetId: target.id } : undefined
    }
    if (mobs.length && !away && company(ctx, allies, 5) && now - (ctx.lastSongAt ?? 0) > 25000) {
      const casters = allies.some(ally => !ally.isSelf && !ally.dead && castersAndHealers.has(ally.job))
      const song = clown ? (casters ? skill.poemOfBragi : skill.assassinCross) : (casters ? skill.serviceForYou : skill.fortuneKiss)
      if (h.canCast(ctx, song, 85)) return { type: "useSkill", skill: song, level: 10, targetId: self.accountId, tag: "song" }
    }
    const close = mobs.filter(mob => !mob.dead && distance(self.position, mob.position) <= 3 && hasLos(ctx, mob.position))
    if (close.length >= 3 && now - (ctx.lastJokeAt ?? 0) > 16000 && h.canCast(ctx, crowdSkill, 20)) {
      return { type: "useSkill", skill: crowdSkill, level: 5, targetId: self.accountId, tag: "joke" }
    }
    if (!target) return undefined
    if (close.length && ctx.grid) {
      const safe = kiteCell(ctx.grid, self.position, close, { anchor: ctx.anchor, desired: 7 })
      if (safe) return { type: "move", x: safe.x, y: safe.y }
    }
    if (distance(self.position, target.position) > 9 || !hasLos(ctx, target.position)) return h.moveIntoRange(ctx, target.position, 8, { requireLos: true })
    if (target.player && !target.objective && h.canCast(ctx, skill.tarot, 40)) return { type: "useSkill", skill: skill.tarot, level: 5, targetId: target.id }
    // Arrow Vulcan's cast is 3.8 s before DEX: in a battleground only when it fits the window a hit leaves (battle.mjs).
    const fits = ctx.castWindowMs === undefined || (ctx.castTimes?.get(skill.arrowVulcan) ?? 3800) <= ctx.castWindowMs
    if (arrows && fits && (isTough(target) || pct(self.sp, self.maxSp) > 0.4) && h.canCast(ctx, skill.arrowVulcan, 30)) {
      return { type: "useSkill", skill: skill.arrowVulcan, level: 10, targetId: target.id }
    }
    if (arrows && h.canCast(ctx, strike, 9)) return { type: "useSkill", skill: strike, level: 5, targetId: target.id }
    return h.moveIntoRange(ctx, target.position, 1.5) ?? { type: "attack", targetId: target.id }
  }
}

/**
 * The Stalker's turn before the owner's survival step (a marked line at the top of his `decideAction`): while it is
 * hidden and his survival step wants a potion, which rAthena refuses to a hidden character, it comes out of hiding
 * first, and the potion follows on the next turn. Otherwise, and for every other bot, it gives nothing.
 * @param {Context} ctx @param {{ hasStatus: Helpers["hasStatus"], decideSurvival: Helpers["decideSurvival"] }} h
 */
export function whileHidden(ctx, h) {
  try {
    if (!ctx.self?.position || /** @type {any} */ (ctx.self).dead || !hiddenNow(ctx)) return undefined
    return h.decideSurvival(ctx)?.type === "useItem" ? { type: "useSkill", skill: skill.hiding, level: 1, targetId: ctx.self.accountId } : undefined
  } catch {
    return undefined
  }
}

/** The classes whose fight has already said it failed: one line each per process, not one a turn. */
const warned = new Set()

/**
 * The fight of class `name`, failing open: the owner's tables learn the four classes' after-cast delays (only these
 * four classes cast those skills), and a fight that throws gives way to the owner's decision for its archetype.
 * @param {string} name
 */
export function fightFor(name) {
  const decide = name === "Whitesmith" ? whitesmith : name === "Stalker" ? stalker : performer(/** @type {"Clown" | "Gypsy"} */ (name))
  const fallback = name === "Whitesmith" || name === "Stalker" ? "decideMelee" : "decideUtility"
  /** @param {Context} ctx @param {any[]} allies @param {Unit[]} mobs @param {Helpers} h */
  return (ctx, allies, mobs, h) => {
    try {
      for (const [id, ms] of delays) if (!h.afterCastDelays.has(id)) h.afterCastDelays.set(id, ms)
      if (!ctx.self?.position) return undefined
      return decide(ctx, allies, mobs, h)
    } catch (error) {
      if (!warned.has(name)) console.warn(`Bifrost fork: a ${name}'s fight failed, so it fights as the owner's code decides (${error instanceof Error ? error.message : error})`)
      warned.add(name)
      return h[fallback](ctx, allies, mobs)
    }
  }
}
