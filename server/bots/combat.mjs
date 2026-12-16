// Pure tactical decision engine for Pre-Renewal bot combat, support, survival, and Endless Tower teamwork.
//
// `decideAction(ctx)` takes a plain snapshot of a bot's live state and returns one concrete action object
// (`useItem`, `autoRevive`, `respawn`, `useSkill`, `useSkillAt`, `attack`, `move`, `sit`, `pickUp`, `equip`,
// or `undefined`), making every class AI cleanly unit-testable without a live server.
import { isMvpMob } from "../../client/mvp.mjs"
import { approachCell } from "../../client/controls.mjs"
import { decideBiolabAction } from "./biolab.mjs"
import { givenKey } from "./buffs.mjs"
import { consumables, efst, emotes, skills } from "./builds.mjs"
import { arrowFor, bestSpell, hasArrows, ratesFor } from "./elements.mjs"
import { bossDangers } from "./mvps.mjs"
import { rallyPoint } from "./recovery.mjs"
import { healingPotions } from "./errands.mjs"
import { canReach, directionSteps, distance, findDenseCluster, hasLineOfSight, isBehind, isInstanceMap, isWalkable, kiteCell, nearest, stepToward } from "./navigation.mjs"

// opt1 values in rAthena (entity / stateChange): 1=Stone, 2=Freeze, 3=Stun, 4=Sleep, 6=Petrifying.
const hardControlOpt1 = new Set([1, 2, 3, 4, 6])
// opt2 bitflags: 0x01=Poison, 0x02=Curse, 0x04=Silence, 0x10=Blind, 0x40=Bleeding, 0x80=DPoison.
const curableOpt2Mask = 0x01 | 0x02 | 0x04 | 0x10

const pct = (cur, max) => (max > 0 ? cur / max : 1)

/** Finds an inventory item by item ID (with count > 0). */
export function findItem(inventory, itemId) {
  for (const item of inventory.values()) {
    if (item.id === itemId && item.count > 0) return item
  }
  return undefined
}

/**
 * How long after a bot sends one of these skills the server takes it again, which no packet tells the bot: the
 * skill's cast and after-cast delay in rAthena's db/pre-re/skill_db.yml. The bot holds the skill that long (its
 * `cooldowns`), so that it does something else meanwhile. Soul Breaker at level 10 is a 0.7-second cast and 2.8
 * seconds of delay; an Assassin Cross that sent it again at every turn its target stood off a cell or more got one
 * in six off and stood at range for minutes, where it should close in for Sonic Blow. Back Stab is held for another
 * reason: rAthena refuses it from anywhere but behind without a word (decideMelee).
 */
export const reuseDelays = new Map([[skills.soulBreaker, 3500], [skills.backStab, 1500]])

/**
 * The after-cast delay of the bots' skills that have one of a second or more, at the level the bots cast them
 * (AfterCastActDelay in rAthena's db/pre-re/skill_db.yml). It starts when the skill lands and holds every skill,
 * not only the one cast: rAthena refuses each request meanwhile (clif_parse_UseSkillToId/ToPos check canact_tick)
 * and sends the refusal only to a player who turned on @showdelay, so a bot never hears of it. Bjorn and Ragnhild
 * asked for a spell every half second for the whole seven seconds after each Meteor Storm. Pre-Renewal does not
 * shorten the delay by DEX; Poem of Bragi and the Kiel-D-01 card do, so a bot under them waits a little long.
 */
export const afterCastDelays = new Map([
  [skills.magnumBreak, 2000], [skills.grandCross, 1500], [skills.pressure, 4000], [skills.spiralPierce, 2000],
  [skills.shieldChain, 1000], [skills.heal, 1000], [skills.agility, 1000], [skills.angelus, 3500], [skills.cure, 1000],
  [skills.resurrection, 3000], [skills.impositio, 3000], [skills.suffragium, 2000], [skills.statusRecovery, 2000],
  [skills.kyrie, 2000], [skills.magnificat, 2000], [skills.gloria, 2000], [skills.lexDivina, 3000],
  [skills.lexAeterna, 3000], [skills.assumptio, 1500], [skills.coldBolt, 2800], [skills.frostDiver, 1500],
  [skills.fireBolt, 2800], [skills.lightningBolt, 2800], [skills.meteorStorm, 7000], [skills.lordOfVermilion, 5000],
  [skills.stormGust, 5000], [skills.earthSpike, 1800], [skills.heavensDrive, 1000], [skills.quagmire, 1000],
  [skills.hpConversion, 1800], [skills.soulChange, 5000], [skills.napalmVulcan, 1000], [skills.gravitationField, 9000],
  [skills.frostJoke, 4000], [skills.scream, 4000], [skills.sharpShooting, 1500], [skills.windWalk, 2000],
  [skills.sonicBlow, 2000], [skills.edp, 2000], [skills.soulBreaker, 2800], [skills.slimPitcher, 1000],
  [skills.acidDemo, 1000], [skills.asuraStrike, 1000], [skills.arrowVulcan, 3000], [skills.fullStrip, 1000],
].filter(([id]) => id !== undefined))

/**
 * The long casts a hit cuts off: the skills bots use whose CastTime, at the level they learn them, is a second or
 * more, and whose CastCancel is not false, in rAthena's db/pre-re/skill_db.yml. Shorter ones (Spell Breaker, Soul
 * Breaker, Meteor Assault, Magic Power) are left out: they are over before most hits land, in recorded matches
 * seven times in ten. Any damage that is not passive cuts a long cast (status_damage calls unit_skillcastcancel),
 * and the Phen card does not help on a battleground map (unit_skillcastcancel). The value is that base cast time,
 * before DEX and gear shorten it. Grand Cross, Pressure, Bowling Bash, Call Spirits, Investigate, Finger Offensive
 * and Steel Body are left out too: skill_db says no hit cuts them.
 */
export const breakableCasts = new Map([
  [skills.safetyWall, 1000], [skills.coldBolt, 7000], [skills.fireBolt, 7000], [skills.lightningBolt, 7000],
  [skills.agility, 1000], [skills.resurrection, 2000], [skills.sanctuary, 5000], [skills.kyrie, 2000],
  [skills.magnificat, 4000], [skills.meteorStorm, 15000], [skills.jupitelThunder, 7000], [skills.lordOfVermilion, 10500],
  [skills.stormGust, 15000], [skills.earthSpike, 3500], [skills.heavensDrive, 5000], [skills.energyCoat, 5000],
  [skills.demonstration, 1000], [skills.acidTerror, 1000], [skills.cpWeapon, 2000], [skills.cpShield, 2000],
  [skills.cpArmor, 2000], [skills.cpHelm, 2000], [skills.resurrectHomun, 2000], [skills.devotion, 3000],
  [skills.absorbSpirits, 2000], [skills.asuraStrike, 2000], [skills.landProtector, 5000], [skills.dispell, 2000],
  [skills.arrowVulcan, 3800], [skills.meltdown, 1000],
  [skills.musicalStrike, 1500], [skills.throwArrow, 1500], [skills.soulChange, 3000], [skills.sharpShooting, 2000],
  [skills.windWalk, 5600], [skills.napalmVulcan, 1000], [skills.zen, 2000], [skills.memorize, 5000],
  [skills.slimPitcher, 1000], [skills.fullProtection, 2000], [skills.shieldChain, 1000], [skills.doubleCasting, 2000],
  [skills.gravitationField, 5000], [skills.acidDemo, 1000],
])

/**
 * Whether a hit would likely cut `skillId` off if the bot cast it now: a cast in breakableCasts that lasts longer
 * than `ctx.castWindowMs` (battle.mjs castWindowMs, which only a battleground bot's view has). How long it lasts is
 * what the bot's own cast bar showed last time (`ctx.castTimes`, after DEX and gear), or else skill_db's.
 */
export function castWouldBreak(ctx, skillId) {
  const base = breakableCasts.get(skillId)
  return base !== undefined && (ctx.castTimes?.get(skillId) ?? base) > (ctx.castWindowMs ?? Infinity)
}

/**
 * Why rAthena refused a skill for want of an item (useskill_fail_cause in clif.hpp): too few of an item (3), no
 * Red Gemstone (7), Blue Gemstone (8) or Holy Water (13), or another item (71). skill_check_condition_castend
 * looks only when the cast ends, so every try costs the whole cast.
 */
export const missingItemCauses = new Set([3, 7, 8, 13, 71])

/** Whether a bot currently knows `skillId` at level >= 1, is not on cooldown for it, and no hit is about to cut it off. */
export function canCast(ctx, skillId, minSp = 0) {
  const { self, learnedSkills, cooldowns, now } = ctx
  if (learnedSkills?.size && !learnedSkills.has(skillId)) return false
  if (castWouldBreak(ctx, skillId)) return false
  if (now < (ctx.actDelayUntil ?? 0)) return false
  if (self.maxSp > 0 && self.sp < minSp) return false
  const readyAt = cooldowns?.get(skillId) ?? 0
  return now >= readyAt
}

/** Whether unit `id` currently has EFST status `statusId` active (not expired). */
export function hasStatus(statuses, id, statusId, now) {
  const map = statuses?.get(id)
  if (!map) return false
  const until = map.get(statusId)
  if (until === undefined) return false
  return until === Infinity || until > now + 4000
}

/** Whether an ally suffers a hard crowd-control ailment curable by Status Recovery. */
export function hasHardAilment(unit, statuses, now) {
  if (hardControlOpt1.has(unit.opt1)) return true
  return hasStatus(statuses, unit.id, efst.sleep, now)
}

/** Whether a character has a soft ailment curable by Green Potion / Panacea / Cure. */
export function hasSoftAilment(unit, statuses, now) {
  if ((unit.opt2 ?? 0) & curableOpt2Mask) return true
  return hasStatus(statuses, unit.id, efst.silence, now)
    || hasStatus(statuses, unit.id, efst.poison, now)
    || hasStatus(statuses, unit.id, efst.curse, now)
}

/**
 * Returns visible, living monsters (kind === 5) reachable in the current room within `range`. A bot on a hunting
 * quest (bots/quests.mjs) leaves alone what the quest forbids (`ctx.spare`, monster ids: Myu's Wild Roses) and,
 * while it hunts for one (`ctx.quarry`), every other monster that is not attacking it.
 */
export function visibleMonsters(ctx, range = 16) {
  const { self, units, grid, map, spare, quarry, aggroTargets } = ctx
  const inInstance = isInstanceMap(map)
  const mobs = []
  for (const unit of units.values()) {
    if (unit.kind !== 5 || unit.dead || !unit.position) continue
    if (spare?.has(unit.job)) continue
    if (quarry?.size && !quarry.has(unit.job) && aggroTargets?.get(unit.id) !== self.accountId) continue
    if (distance(self.position, unit.position) > range) continue
    if (inInstance && grid && !canReach(grid, self.position, unit.position, 4000)) continue
    mobs.push(unit)
  }
  return mobs
}

/** Collects party members visible on the same map (including self), enriched with HP, position, and dead state. */
export function partyAllies(ctx) {
  const { self, party, units } = ctx
  const list = [{
    id: self.accountId,
    name: self.name,
    isSelf: true,
    position: self.position,
    hp: self.hp,
    maxHp: self.maxHp,
    sp: self.sp,
    maxSp: self.maxSp,
    dead: self.dead,
    opt1: self.opt1 ?? 0,
    opt2: self.opt2 ?? 0,
    job: self.jobId,
    archetype: ctx.job.archetype,
    leader: Boolean(party?.members.get(self.accountId)?.leader),
  }]
  if (!party) return list
  for (const member of party.members.values()) {
    if (member.accountId === self.accountId || !member.online) continue
    if (member.map && ctx.map && member.map !== ctx.map) continue
    const unit = units.get(member.accountId)
    const position = unit?.position ?? (member.x || member.y ? { x: member.x, y: member.y } : undefined)
    if (!position) continue
    const hp = member.hp ?? unit?.hp ?? 0
    const maxHp = member.maxHp ?? unit?.maxHp ?? 0
    const dead = Boolean(unit?.dead || member.dead || (maxHp > 0 && hp === 0))
    list.push({
      id: member.accountId,
      name: member.name || unit?.name || "",
      isSelf: false,
      position,
      hp,
      maxHp,
      dead,
      opt1: unit?.opt1 ?? 0,
      opt2: unit?.opt2 ?? 0,
      job: member.job || unit?.job || 0,
      leader: Boolean(member.leader),
      visible: Boolean(unit),
    })
  }
  return list
}

const isSupportJob = jobId => jobId === 8 || jobId === 4009
const isTankJob = jobId => jobId === 7 || jobId === 4008 || jobId === 14 || jobId === 4015
const isCasterJob = jobId => jobId === 9 || jobId === 4010 || jobId === 16 || jobId === 4017
const hasLos = (ctx, pos) => !ctx.grid || !ctx.self?.position || !pos || hasLineOfSight(ctx.grid, ctx.self.position, pos)

/** Moves closer to `targetPos` so it comes within `range` cells (and clear LOS if requested), or returns undefined if ready. */
function moveIntoRange(ctx, targetPos, range, { requireLos = false } = {}) {
  const { self, grid } = ctx
  if (!self.position || !targetPos) return undefined
  const inRange = distance(self.position, targetPos) <= range
  const clearLos = !requireLos || !grid || hasLineOfSight(grid, self.position, targetPos)
  if (inRange && clearLos) return undefined
  const walk = (x, y) => isWalkable(grid, x, y)
  let goal = targetPos
  if (!inRange) {
    const candidate = approachCell(self.position, targetPos, range, walk)
    if (!requireLos || !grid || hasLineOfSight(grid, candidate, targetPos)) goal = candidate
  }
  const cell = grid ? stepToward(grid, self.position, goal) : goal
  return cell ? { type: "move", x: cell.x, y: cell.y } : undefined
}

/**
 * Whether a player's companion bot sits down to rest (Bifrost's companion settings: it starts below `restBelow` and
 * stands at `restUntil`, in percent of HP or SP, whichever is lower). It rests only on its owner's map, as a player in
 * the party would: away from the owner (at its save point after a death, or left behind by a warp) it goes back
 * first and rests on arrival. Resting wherever it was kept a High Priest sitting at Alberta's Kafra for minutes after
 * a respawn while its party fought on Comodo's field.
 */
export function companionRests({ settings, besideOwner, threat, dead, resting, hp, maxHp, sp, maxSp }) {
  if (!settings || !besideOwner || threat || dead) return false
  const low = Math.min(maxHp ? hp / maxHp : 1, maxSp ? sp / maxSp : 1)
  return low < (resting ? settings.restUntil ?? 90 : settings.restBelow ?? 30) / 100
}

// A companion back from a defeat can have almost no HP and enough SP to heal the whole party.
// Use the usual targeting, range, skill preferences and gem checks before committing to a rest.
export function companionRecovery(ctx, { settings, besideOwner, owner, resting, castingUntil }) {
  if (!ctx.self.position || !companionRests({ ...ctx.self, settings, besideOwner, resting })) return undefined
  // A respawn and the party can be on opposite sides of the same field. Let the normal catch-up
  // branch in the party turn take over once the leader is beyond its eighteen-cell leash.
  if (owner && settings.movement !== "stay") {
    const position = ctx.units.get(owner.accountId)?.position ?? (owner.x || owner.y ? owner : undefined)
    if (position && distance(ctx.self.position, position) > 18) return undefined
  }
  if (visibleMonsters(ctx, 12).length || ctx.forceHeal || ctx.forceRes || ctx.forceSp || ctx.buffOrder) return undefined
  if (ctx.now < castingUntil || ctx.now < ctx.actDelayUntil || [1, 2, 3, 4].includes(ctx.self.opt1)) return { type: "wait" }
  if (ctx.learnedSkills?.size && (ctx.job.archetype === "support" || ctx.companionDuty === "support" || ctx.learnedSkills.has(skills.heal))) {
    const aid = decideSupport(ctx, partyAllies(ctx), [], true)
    if (aid) return aid
  }
  return { type: "rest" }
}

// After a defeat, heal at the save point before running back into the field. Only wait
// for nearby aid briefly. Normal following takes over even if the healer is out of SP.
export function regroupAfterDefeat(ctx, until) {
  const { now, self, party } = ctx
  if (!party || !self.position || self.dead || !(now < until) || ctx.forceRes || ctx.forceHeal || ctx.buffOrder || ctx.forceSp) return
  if (visibleMonsters(ctx, 13).length) return
  if (now < ctx.actDelayUntil || [1, 2, 3, 4].includes(self.opt1)) return { type: "wait" }
  const nearby = partyAllies(ctx).filter(a => distance(a.position, self.position) <= 9)
  if (ctx.learnedSkills?.has(skills.heal)) {
    const aid = decideSupport(ctx, nearby, [], true)
    if (aid) return aid
  }
  const survival = decideSurvival(ctx)
  if (survival) return survival
  if (pct(self.hp, self.maxHp) < 0.65 && nearby.some(a => !a.dead && !a.isSelf && isSupportJob(a.job))) return { type: "wait" }
}

/** Step 1: Death & self-preservation (potions, ailment cure, Token of Siegfried). */
export function decideSurvival(ctx) {
  const { self, job, inventory, map, now, deadSince, party, units } = ctx
  if (self.dead) {
    const elapsed = now - (deadSince ?? now)
    const inInstance = isInstanceMap(map)
    const hasLivingPriest = party && [...party.members.values()].some(m =>
      m.accountId !== self.accountId && m.online && (!m.map || !map || m.map === map) && isSupportJob(m.job)
      && !(units.get(m.accountId)?.dead || m.dead || (m.maxHp > 0 && m.hp === 0)))
    // Allow a cast already in progress to land, even during catch-up travel.
    if (ctx.aid?.pending(party, "revive", self.accountId, now)) return { type: "waitDead" }
    // Let a Priest stand first after a wipe. A live Priest may be stranded across a gate or
    // out of gems, so fall back to a token after a minute instead of waiting forever.
    if (inInstance) {
      const delay = hasLivingPriest ? 60000 : isSupportJob(self.jobId) ? 10000 : 16000
      if (elapsed > delay && !ctx.aid?.pending(party, "token", undefined, now) && findItem(inventory, consumables.token)) {
        return { type: "autoRevive", emote: emotes.sweat }
      }
      return { type: "waitDead" }
    }
    if (hasLivingPriest && !ctx.traveling && elapsed < 14000) return { type: "waitDead" }
    if (elapsed > (ctx.traveling ? 1500 : 4000)) return { type: "respawn" }
    return { type: "waitDead" }
  }

  // Potions obey a short human/server cooldown (500ms).
  if (now - (ctx.lastItemAt ?? 0) < 550) return undefined
  const hpRatio = pct(self.hp, self.maxHp)
  const spRatio = pct(self.sp, self.maxSp)
  const potThreshold = job.archetype === "tank" ? 0.72 : 0.60
  const spThreshold = job.archetype === "support" || job.archetype === "caster" || job.archetype === "utility" ? 0.35 : 0.22

  // Emergency Yggdrasil Berry when HP is critical.
  if (self.maxHp > 0 && hpRatio < 0.28) {
    const berry = findItem(inventory, consumables.yggBerry) ?? findItem(inventory, consumables.yggSeed)
    if (berry) return { type: "useItem", index: berry.index, itemId: berry.id, urgent: true }
  }
  // Regular heal potion: the build's own first, then what a Tool Dealer sold the bot (errands.mjs healingPotions).
  if (self.maxHp > 0 && hpRatio < potThreshold) {
    const pot = healingPotions.map(id => findItem(inventory, id)).find(Boolean)
    if (pot) return { type: "useItem", index: pot.index, itemId: pot.id }
  }
  // Cure silence/blind/poison/curse on self so casting and attacks aren't blocked.
  if (hasSoftAilment({ opt2: self.opt2 ?? 0, id: self.accountId }, ctx.statuses, now)) {
    const cure = findItem(inventory, consumables.greenPot) ?? findItem(inventory, consumables.panacea)
    if (cure) return { type: "useItem", index: cure.index, itemId: cure.id }
  }
  // SP recovery potion.
  if (self.maxSp > 0 && spRatio < spThreshold) {
    const blue = findItem(inventory, consumables.bluePot)
    if (blue) return { type: "useItem", index: blue.index, itemId: blue.id }
    if (spRatio < 0.12) {
      const berry = findItem(inventory, consumables.yggBerry) ?? findItem(inventory, consumables.yggSeed)
      if (berry) return { type: "useItem", index: berry.index, itemId: berry.id }
    }
  }
  return undefined
}

/**
 * Monster ids whose element is Undead, filled by the host from its leveling table (db/pre-re/mob_db.yml, read by
 * server/locale/leveling.mjs), for Priests who Heal them as an attack. Empty when the table is missing.
 */
export const undeadMobs = new Set() // Atelier: Heal on the Undead (a kept patch).

/**
 * The casts a buff order (buffs.mjs `buffOrder`) still wants, the asker's first. Within a whole party only those hits
 * go for, the caster and the asker get Assumptio or Kyrie Eleison, as in the upkeep below.
 */
export function buffsLeft(ctx, allies) {
  const { buffOrder: order, self, statuses, now } = ctx
  if (!order) return []
  const unit = ctx.units.get(order.askerId)
  const asker = allies.find(ally => ally.id === order.askerId)
    ?? (order.askerId === self.accountId ? { id: self.accountId, position: self.position, isSelf: true } : unit?.position && unit)
  const near = ally => !ally.dead && distance(self.position, ally.position) <= 9 && (ally.isSelf || hasLos(ctx, ally.position))
  const others = order.everyone ? allies.filter(ally => ally.id !== order.askerId && near(ally)) : []
  const targets = [...(asker && !asker.dead ? [asker] : []), ...others]
  const shields = [skills.assumptio, skills.kyrie]
  const left = []
  for (const target of targets) {
    for (const buff of order.buffs) {
      if (buff.reach === "party" || buff.reach === "song") continue
      if (buff.notSelf && target.id === self.accountId) continue
      if (shields.includes(buff.skill) && target !== asker && !(target.leader || target.isSelf || isTankJob(target.job))) continue
      left.push({ buff, target })
    }
  }
  // Cast on the bot itself; a song also needs its listener close by (`near`).
  for (const buff of order.buffs) {
    if (buff.reach === "song" && !asker) continue
    if (buff.reach === "party" || buff.reach === "song") left.push({ buff, target: { id: self.accountId, position: self.position, isSelf: true }, near: buff.reach === "song" ? asker : undefined })
  }
  return left.filter(({ buff, target }) => !order.given.has(givenKey(buff.skill, target.id))
    && (order.refresh || buff.status === undefined || !hasStatus(statuses, target.id, buff.status, now)))
}

/** The next cast of a buff order, or a step towards whoever asked, or undefined while there is none to make. */
export function orderedBuff(ctx, allies) {
  if (!ctx.self.position) return undefined
  for (const { buff, target, near } of buffsLeft(ctx, allies)) {
    if (!canCast(ctx, buff.skill, buff.sp) || (buff.item && !findItem(ctx.inventory, buff.item))) continue
    if (buff.reach === "song") {
      // Bots trail their party by more than the three cells a song reaches, so the performer walks up first.
      const step = near.isSelf ? undefined : moveIntoRange(ctx, near.position, 2)
      if (step) return step
      // One song at a time: Adaptation to Circumstances ends the one that plays, five seconds in at the earliest.
      if (!(ctx.now < (ctx.performingUntil ?? 0))) return { type: "useSkill", skill: buff.skill, level: buff.level, targetId: target.id, tag: "song", tracksStatus: efst.performing, statusMs: 180000, ordered: true }
      if (ctx.now - (ctx.lastSongAt ?? 0) >= 5500 && canCast(ctx, skills.adaptation, 1)) return { type: "useSkill", skill: skills.adaptation, level: 1, targetId: target.id, tag: "cancelSong" }
      continue
    }
    return (target.isSelf ? undefined : moveIntoRange(ctx, target.position, buff.range ?? 8, { requireLos: true }))
      ?? { type: "useSkill", skill: buff.skill, level: buff.level, targetId: target.id, tracksStatus: buff.status, statusMs: buff.ms, ordered: true, ...(buff.skill === skills.magnificat ? { tag: "magnificat" } : {}), ...(buff.skill === skills.gloria ? { tag: "gloria" } : {}) }
  }
  return undefined
}

/** Support (Priest / High Priest) tactical AI: Res > Emergency Heal > Status Recovery > Safety Wall > Buffs > Lex Aeterna. */
function decideSupport(ctx, allies, mobs, recoveryOnly = false) {
  const { self, inventory, statuses, now, forceHeal, forceRes } = ctx
  const blueGem = findItem(inventory, consumables.blueGem)
  const gemCount = blueGem?.count ?? 0
  const hasGem = gemCount > 0
  // Reserve the last 15 Blue Gemstones strictly for Resurrection so Safety Wall / Sanctuary never drain them dry.
  const spareGems = gemCount > 15
  const yggLeaf = findItem(inventory, consumables.yggLeaf)
  const mvp = mobs.find(m => isMvpMob(m.job, m.maxHp))
  const inCombat = mobs.length > 0
  const inInstance = isInstanceMap(ctx.map)

  // 1. Resurrection on dead party members (Blue Gemstone, or Yggdrasil Leaf backup when out of gems).
  //    Walks down stairs / around obstacles into clear line of sight and rotates past any blocked corpse.
  const canSkillRes = hasGem && canCast(ctx, skills.resurrection, 60)
  const canLeafRes = (!hasGem || (self.maxSp > 0 && self.sp < 60)) && Boolean(yggLeaf)
    && now >= (ctx.actDelayUntil ?? 0) && now - (ctx.lastItemAt ?? 0) >= 600
  const available = a => !ctx.aid?.pending(ctx.party, a.dead ? "revive" : "heal", a.id, now)
  // A healer at the brink of death cannot finish a rescue across the room.
  if (inCombat && pct(self.hp, self.maxHp) < 0.30 && canCast(ctx, skills.heal, 40)) {
    return { type: "useSkill", skill: skills.heal, level: 10, targetId: self.accountId }
  }
  if (canSkillRes || canLeafRes) {
    const failedRes = ctx.failedResTargets
    const fallen = allies
      .filter(a =>
        !a.isSelf && a.dead && available(a) && (a.leader || distance(self.position, a.position) <= 45)
        && (!inInstance || !ctx.grid || canReach(ctx.grid, self.position, a.position, 4500)))
      .sort((a, b) => {
        const aFail = (failedRes?.get(a.id) ?? 0) > now ? 1 : 0
        const bFail = (failedRes?.get(b.id) ?? 0) > now ? 1 : 0
        return aFail - bFail || Number(isSupportJob(b.job)) - Number(isSupportJob(a.job))
          || Number(Boolean(b.leader)) - Number(Boolean(a.leader)) || Number(isTankJob(b.job)) - Number(isTankJob(a.job))
          || distance(self.position, a.position) - distance(self.position, b.position)
      })[0]
    if (fallen) {
      const recentlyFailed = (failedRes?.get(fallen.id) ?? 0) > now
      const resRange = (!fallen.visible || recentlyFailed) ? 2 : 8
      const step = moveIntoRange(ctx, fallen.position, resRange, { requireLos: true })
      if (step) return step
      if (canSkillRes) {
        return { type: "useSkill", skill: skills.resurrection, level: 4, targetId: fallen.id, callout: "resurrecting", targetName: fallen.name }
      }
      return { type: "useItemOn", index: yggLeaf.index, itemId: yggLeaf.id, targetId: fallen.id, callout: "resurrecting", targetName: fallen.name }
    }
  }
  if (forceRes && !hasGem && !yggLeaf) return undefined

  // 2. Emergency Heal on anyone below 68% HP (lowest HP% first).
  const urgentHeal = allies
    .filter(a => !a.dead && a.maxHp > 0 && pct(a.hp, a.maxHp) < 0.68 && distance(self.position, a.position) <= 14 && available(a))
    .sort((a, b) => pct(a.hp, a.maxHp) - pct(b.hp, b.maxHp))[0]
  if (urgentHeal && canCast(ctx, skills.heal, 40)) {
    return moveIntoRange(ctx, urgentHeal.position, 8, { requireLos: true })
      ?? { type: "useSkill", skill: skills.heal, level: 10, targetId: urgentHeal.id }
  }

  // 3. Status Recovery on Frozen / Stunned / Stone Cursed / Asleep allies.
  const ccAlly = allies.find(a => !a.isSelf && !a.dead && hasHardAilment(a, statuses, now) && distance(self.position, a.position) <= 12)
  if (ccAlly && canCast(ctx, skills.statusRecovery, 5)) {
    return moveIntoRange(ctx, ccAlly.position, 8, { requireLos: true })
      ?? { type: "useSkill", skill: skills.statusRecovery, level: 1, targetId: ccAlly.id }
  }

  // 4. Safety Wall under self or tank during an MVP fight when melee danger is right on top.
  if (mvp && spareGems && canCast(ctx, skills.safetyWall, 40) && now - (ctx.lastSafetyWallAt ?? 0) > 10000) {
    const tankOrSelf = allies.find(a => !a.dead && isTankJob(a.job) && distance(a.position, mvp.position) <= 3 && distance(self.position, a.position) <= 9)
      ?? (distance(self.position, mvp.position) <= 3 ? allies[0] : undefined)
    if (tankOrSelf) {
      return { type: "useSkillAt", skill: skills.safetyWall, level: 10, x: tankOrSelf.position.x, y: tankOrSelf.position.y, tag: "safetyWall" }
    }
  }

  // 5. Top-off Heal (< 86% HP) or Sanctuary when multiple allies are injured.
  const injured = allies.filter(a => !a.dead && a.maxHp > 0 && pct(a.hp, a.maxHp) < (forceHeal ? 0.96 : (ctx.healAt ?? 0.86)) && distance(self.position, a.position) <= 12 && available(a))
  if (injured.length >= 2 && spareGems && canCast(ctx, skills.sanctuary, 45) && now - (ctx.lastSanctuaryAt ?? 0) > 12000) {
    const spot = injured[0].position
    return { type: "useSkillAt", skill: skills.sanctuary, level: 7, x: spot.x, y: spot.y, tag: "sanctuary" }
  }
  if (injured.length && canCast(ctx, skills.heal, 40)) {
    injured.sort((a, b) => pct(a.hp, a.maxHp) - pct(b.hp, b.maxHp))
    return moveIntoRange(ctx, injured[0].position, 8, { requireLos: true })
      ?? { type: "useSkill", skill: skills.heal, level: 10, targetId: injured[0].id }
  }

  // Resting companions save their remaining SP for recovery instead of spending it on buff upkeep.
  if (recoveryOnly) return undefined

  // 6. What a player asked for, then party buff upkeep (track statuses so buffs are refreshed cleanly rather than spammed; require LOS so walls don't stall buffs).
  const ordered = orderedBuff(ctx, allies)
  if (ordered) return ordered
  const inRangeAllies = allies.filter(a => !a.dead && distance(self.position, a.position) <= 9 && (a.isSelf || hasLos(ctx, a.position)))
  // Magnificat (party-wide SP regen).
  if (!hasStatus(statuses, self.accountId, efst.magnificat, now) && canCast(ctx, skills.magnificat, 40) && now - (ctx.lastMagniAt ?? 0) > 45000) {
    return { type: "useSkill", skill: skills.magnificat, level: 5, targetId: self.accountId, tag: "magnificat" }
  }

  // Blessing & Increase AGI on self and party members.
  for (const ally of inRangeAllies) {
    if (!hasStatus(statuses, ally.id, efst.blessing, now) && canCast(ctx, skills.blessing, 64)) {
      return { type: "useSkill", skill: skills.blessing, level: 10, targetId: ally.id, tracksStatus: efst.blessing, statusMs: 220000 }
    }
    if (!hasStatus(statuses, ally.id, efst.incAgi, now) && canCast(ctx, skills.agility, 45)) {
      return { type: "useSkill", skill: skills.agility, level: 10, targetId: ally.id, tracksStatus: efst.incAgi, statusMs: 220000 }
    }
  }

  // Assumptio (High Priest) or Kyrie Eleison (Priest) on tank, leader, and self. A battleground forbids
  // Assumptio (battle.mjs leaves it out of the learned skills there), so a High Priest falls back to Kyrie.
  const hasAssumptio = ctx.learnedSkills?.size ? ctx.learnedSkills.has(skills.assumptio) : ctx.job.name === "High Priest"
  const defSkill = hasAssumptio ? skills.assumptio : skills.kyrie
  const defStatus = hasAssumptio ? efst.assumptio : efst.kyrie
  const defLevel = hasAssumptio ? 5 : 10
  const defPriority = inRangeAllies.filter(a => a.leader || isTankJob(a.job) || a.isSelf || mvp)
  for (const ally of defPriority) {
    // A Kyrie Eleison somebody asked for stays: Assumptio would end it (EndOnStart in db/pre-re/status.yml).
    if (!hasStatus(statuses, ally.id, efst.assumptio, now) && !hasStatus(statuses, ally.id, efst.kyrie, now) && canCast(ctx, defSkill, 60)) {
      return { type: "useSkill", skill: defSkill, level: defLevel, targetId: ally.id, tracksStatus: defStatus, statusMs: 90000 }
    }
  }

  // 7. Lex Aeterna on an MVP (or strong monster) with clear line of sight so the squad's next hit deals 2x damage!
  if (inCombat && canCast(ctx, skills.lexAeterna, 10) && now - (ctx.lastLexAt ?? 0) > 4500) {
    const lexTarget = (mvp && distance(self.position, mvp.position) <= 9 && hasLos(ctx, mvp.position) ? mvp : undefined)
      ?? mobs.find(m => distance(self.position, m.position) <= 9 && hasLos(ctx, m.position) && (m.maxHp >= 15000 || mobs.length === 1))
    if (lexTarget && !ctx.aid?.pending(ctx.party, "lex", lexTarget.id, now) && !hasStatus(statuses, lexTarget.id, efst.lexAeterna, now)) {
      return { type: "useSkill", skill: skills.lexAeterna, level: 1, targetId: lexTarget.id, tag: "lex" }
    }
  }

  // 8. Secondary party buffs: Impositio Manus (+25 ATK) on melee/tank/leader and Gloria (+30 LUK) in combat.
  if (inCombat) {
    for (const ally of inRangeAllies.filter(a => a.leader || isTankJob(a.job))) {
      if (!hasStatus(statuses, ally.id, efst.impositio, now) && canCast(ctx, skills.impositio, 25)) {
        return { type: "useSkill", skill: skills.impositio, level: 5, targetId: ally.id, tracksStatus: efst.impositio, statusMs: 55000 }
      }
    }
    if (!hasStatus(statuses, self.accountId, efst.gloria, now) && canCast(ctx, skills.gloria, 20) && now - (ctx.lastGloriaAt ?? 0) > 32000) {
      return { type: "useSkill", skill: skills.gloria, level: 5, targetId: self.accountId, tracksStatus: efst.gloria, statusMs: 28000, tag: "gloria" }
    }
  }

  // Atelier: 8b. Nobody needs a hand: Heal hurts the Undead (Bifrost's own addition; in rAthena AL_HEAL on an Undead-element
  //     target deals half the heal as Holy damage, skill.cpp). Only with SP to spare, so the party's healing comes first.
  if (self.maxSp > 0 && pct(self.sp, self.maxSp) >= 0.5 && canCast(ctx, skills.heal, 40)) {
    const undead = mobs.find(m => undeadMobs.has(m.job) && !m.dead && distance(self.position, m.position) <= 9 && hasLos(ctx, m.position))
    if (undead) return { type: "useSkill", skill: skills.heal, level: 10, targetId: undead.id }
  }

  // 8. Kite away if monsters crowd the Priest directly.
  const closeThreats = mobs.filter(m => distance(self.position, m.position) <= 2.5 && hasLos(ctx, m.position))
  if (closeThreats.length && ctx.grid) {
    const safe = kiteCell(ctx.grid, self.position, closeThreats, { anchor: ctx.anchor, desired: 6 })
    if (safe) return { type: "move", x: safe.x, y: safe.y }
  }
  return undefined
}

/** Picks the best combat target: enemies attacking squishy allies first (for tanks), otherwise LOS MVP or closest mob. */
function pickTarget(ctx, mobs, allies) {
  if (!mobs.length) return undefined
  const { self, job, aggroTargets } = ctx
  const losMobs = mobs.filter(m => hasLos(ctx, m.position))
  const pool = losMobs.length ? losMobs : mobs
  // Tanks prioritize peeling monsters that are hitting non-tank party members.
  if ((job.archetype === "tank" || ctx.companionDuty === "tank") && aggroTargets?.size) {
    const peeling = pool.find(m => {
      const victimId = aggroTargets.get(m.id)
      if (!victimId || victimId === self.accountId) return false
      const victim = allies.find(a => a.id === victimId)
      return victim && !isTankJob(victim.job)
    })
    if (peeling) return peeling
  }
  // In a battleground, the enemy player the bot has chosen to go after (battle.mjs, chooseFocus).
  if (ctx.focus !== undefined) {
    const focus = mobs.find(m => m.id === ctx.focus)
    if (focus) return focus
  }
  // Focus MVP if in reach with clear line of sight (or as fallback if no clear-LOS threat is nearby).
  const mvp = pool.find(m => isMvpMob(m.job, m.maxHp) && distance(self.position, m.position) <= 13)
  if (mvp) return mvp
  return nearest(pool, self.position, () => true, 16)
}

/** Tank (Knight / Lord Knight / Crusader / Paladin) tactical AI. */
function decideTank(ctx, allies, mobs) {
  const { self, statuses, now, aggroTargets } = ctx
  const target = pickTarget(ctx, mobs, allies)
  const mvp = mobs.find(m => isMvpMob(m.job, m.maxHp))

  // Peel non-MVP monsters immediately when they are attacking a squishy ally.
  if (target && aggroTargets?.size && !isMvpMob(target.job, target.maxHp)) {
    const victimId = aggroTargets.get(target.id)
    const victim = victimId && victimId !== self.accountId ? allies.find(a => a.id === victimId) : undefined
    const d = distance(self.position, target.position)
    if (victim && !isTankJob(victim.job) && d <= 9 && !hasStatus(statuses, target.id, efst.provoke, now) && canCast(ctx, skills.provoke, 13)) {
      return { type: "useSkill", skill: skills.provoke, level: 10, targetId: target.id, tracksStatus: efst.provoke, statusMs: 25000 }
    }
  }

  // Maintain defensive & combat self-buffs when fighting or preparing.
  if (mobs.length) {
    if (!hasStatus(statuses, self.accountId, efst.endure, now) && canCast(ctx, skills.endure, 10)) {
      return { type: "useSkill", skill: skills.endure, level: 10, targetId: self.accountId, tracksStatus: efst.endure, statusMs: 35000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.autoGuard, now) && canCast(ctx, skills.autoGuard, 30)) {
      return { type: "useSkill", skill: skills.autoGuard, level: 10, targetId: self.accountId, tracksStatus: efst.autoGuard, statusMs: 240000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.twoHandQuicken, now) && canCast(ctx, skills.twoHandQuicken, 50)) {
      return { type: "useSkill", skill: skills.twoHandQuicken, level: 10, targetId: self.accountId, tracksStatus: efst.twoHandQuicken, statusMs: 240000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.parrying, now) && canCast(ctx, skills.parrying, 50)) {
      return { type: "useSkill", skill: skills.parrying, level: 10, targetId: self.accountId, tracksStatus: efst.parrying, statusMs: 55000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.auraBlade, now) && canCast(ctx, skills.auraBlade, 50)) {
      return { type: "useSkill", skill: skills.auraBlade, level: 5, targetId: self.accountId, tracksStatus: efst.auraBlade, statusMs: 110000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.lkConcentration, now) && canCast(ctx, skills.lkConcentration, 30)) {
      return { type: "useSkill", skill: skills.lkConcentration, level: 5, targetId: self.accountId, tracksStatus: efst.lkConcentration, statusMs: 42000 }
    }
    // Paladin / Crusader Devotion on Priest or Human Leader during tough fights.
    if ((mvp || mobs.length >= 3) && canCast(ctx, skills.devotion, 25)) {
      const ward = allies.find(a => !a.isSelf && !a.dead && (isSupportJob(a.job) || a.leader) && distance(self.position, a.position) <= 8 && !hasStatus(statuses, a.id, efst.devotion, now))
      if (ward) return { type: "useSkill", skill: skills.devotion, level: 5, targetId: ward.id, tracksStatus: efst.devotion, statusMs: 75000 }
    }
  }
  if (!target) return undefined

  const dist = distance(self.position, target.position)
  const targetLos = hasLos(ctx, target.position)
  const isBoss = isMvpMob(target.job, target.maxHp)
  const tough = isBoss || (target.maxHp ?? 0) >= 6000
  // Provoke non-MVP mobs that are chasing allies (or at range to pull aggro).
  if (!isBoss && targetLos && dist > 2 && dist <= 9 && !hasStatus(statuses, target.id, efst.provoke, now) && canCast(ctx, skills.provoke, 13)) {
    return { type: "useSkill", skill: skills.provoke, level: 10, targetId: target.id, tracksStatus: efst.provoke, statusMs: 25000 }
  }
  // Paladin High-Class skills: Pressure (DEF-ignoring), Shield Chain (5-hit burst), Grand Cross, Holy Cross.
  if (targetLos && dist <= 9 && tough && canCast(ctx, skills.pressure, 40) && now - (ctx.lastPressureAt ?? 0) > 6500) {
    return { type: "useSkill", skill: skills.pressure, level: 5, targetId: target.id, tag: "pressure" }
  }
  if (targetLos && dist <= 4 && canCast(ctx, skills.shieldChain, 40) && (tough || pct(self.sp, self.maxSp) > 0.35)) {
    return { type: "useSkill", skill: skills.shieldChain, level: 5, targetId: target.id }
  }
  const adjacentMobs = mobs.filter(m => distance(self.position, m.position) <= 3 && hasLos(ctx, m.position))
  if (adjacentMobs.length >= 2 && pct(self.hp, self.maxHp) > 0.7 && canCast(ctx, skills.grandCross, 100) && now - (ctx.lastGrandCrossAt ?? 0) > 8000) {
    return { type: "useSkill", skill: skills.grandCross, level: 10, targetId: self.accountId, tag: "grandCross" }
  }
  if (targetLos && dist > 2 && dist <= 9 && canCast(ctx, skills.shieldBoomerang, 12)) {
    return { type: "useSkill", skill: skills.shieldBoomerang, level: 5, targetId: target.id }
  }
  // Lord Knight / Knight: Bowling Bash on packs or tough targets, Head Crush (bleeding), Magnum Break / Bash.
  if (dist <= 2.5 && canCast(ctx, skills.bowlingBash, 22) && (adjacentMobs.length >= 2 || tough || pct(self.sp, self.maxSp) > 0.35)) {
    return { type: "useSkill", skill: skills.bowlingBash, level: 10, targetId: target.id }
  }
  if (dist <= 4 && tough && canCast(ctx, skills.headCrush, 23) && now - (ctx.lastHeadCrushAt ?? 0) > 9000) {
    return { type: "useSkill", skill: skills.headCrush, level: 5, targetId: target.id, tag: "headCrush" }
  }
  if (dist <= 2 && canCast(ctx, skills.holyCross, 20) && pct(self.sp, self.maxSp) > 0.3) {
    return { type: "useSkill", skill: skills.holyCross, level: 10, targetId: target.id }
  }
  if (dist <= 2 && pct(self.sp, self.maxSp) > 0.45 && canCast(ctx, skills.bash, 15)) {
    return { type: "useSkill", skill: skills.bash, level: 10, targetId: target.id }
  }
  return moveIntoRange(ctx, target.position, 2) ?? { type: "attack", targetId: target.id }
}

/** Caster (Wizard / High Wizard) tactical AI: Energy Coat, Safety Wall, Quagmire, Amplify Magic Power, High-Class AoE & Burst. */
function decideCaster(ctx, allies, mobs) {
  const { self, inventory, statuses, now, grid } = ctx
  // Keep Energy Coat up.
  if (!hasStatus(statuses, self.accountId, efst.energyCoat, now) && canCast(ctx, skills.energyCoat, 30)) {
    return { type: "useSkill", skill: skills.energyCoat, level: 1, targetId: self.accountId, tracksStatus: efst.energyCoat, statusMs: 270000 }
  }
  if (!mobs.length) return undefined

  // Self-defense when monsters close in within 3 cells.
  const closeThreats = mobs.filter(m => distance(self.position, m.position) <= 3 && hasLos(ctx, m.position))
  if (closeThreats.length) {
    if (findItem(inventory, consumables.blueGem) && canCast(ctx, skills.safetyWall, 40) && now - (ctx.lastSafetyWallAt ?? 0) > 10000) {
      return { type: "useSkillAt", skill: skills.safetyWall, level: 10, x: self.position.x, y: self.position.y, tag: "safetyWall" }
    }
    const safe = kiteCell(grid, self.position, closeThreats, { anchor: ctx.anchor, desired: 7 })
    if (safe) return { type: "move", x: safe.x, y: safe.y }
  }

  // Amplify Magic Power (High Wizard) before big spells!
  if (!hasStatus(statuses, self.accountId, efst.magicPower, now) && canCast(ctx, skills.magicPower, 50)) {
    return { type: "useSkill", skill: skills.magicPower, level: 10, targetId: self.accountId, tracksStatus: efst.magicPower, statusMs: 20000 }
  }

  // Only cast spells at targets with clear line of sight so dungeon walls never trap a Wizard spamming dead casts.
  const losMobs = mobs.filter(m => hasLos(ctx, m.position))
  const cluster = findDenseCluster(losMobs, self.position, 9, 4)
  if (cluster) {
    const isBoss = isMvpMob(cluster.target.job, cluster.target.maxHp)
    const tough = isBoss || (cluster.target.maxHp ?? 0) >= 8000
    // Quagmire on dangerous packs or MVPs to cut enemy AGI/DEX.
    if ((cluster.count >= 3 || isBoss) && canCast(ctx, skills.quagmire, 25) && now - (ctx.lastQuagAt ?? 0) > 18000) {
      return { type: "useSkillAt", skill: skills.quagmire, level: 5, x: cluster.x, y: cluster.y, tag: "quagmire" }
    }
    if (cluster.count >= 2 || tough) {
      // Rotate Storm Gust / Meteor Storm / Lord of Vermilion (+ Gravitation Field on High Wizard with Blue Gem).
      const rotation = [skills.stormGust, skills.meteorStorm, skills.lordOfVermilion]
      // Gravitation Field holds the caster in place for up to 9 s (Pre-Renewal SC_GRAVITATION), so a bot whose
      // squad is about to move on (ctx.mayAnchor false) leaves it out.
      if (ctx.mayAnchor !== false && findItem(inventory, consumables.blueGem) && canCast(ctx, skills.gravitationField, 100)) {
        rotation.push(skills.gravitationField)
      }
      const pickIndex = (ctx.aoeCycle ?? 0) % rotation.length
      const pack = losMobs.filter(m => distance(m.position, cluster) <= 4)
      const order = rotation.slice(pickIndex).concat(rotation.slice(0, pickIndex))
      const chosen = bestSpell(ctx, pack, order.filter(id => canCast(ctx, id, spellCost.get(id))))
      if (chosen) {
        return { type: "useSkillAt", skill: chosen, level: chosen === skills.gravitationField ? 5 : 10, x: cluster.x, y: cluster.y, tag: "aoe" }
      }
    }
    const burst = []
    if ((ctx.aoeCycle ?? 0) % 2 === 0) burst.push(skills.napalmVulcan)
    burst.push(skills.jupitelThunder, skills.heavensDrive)
    const spell = singleSpell(ctx, cluster.target, burst)
    if (spell) return spell
  }

  const target = pickTarget(ctx, mobs, allies)
  if (!target) return undefined
  return moveIntoRange(ctx, target.position, 8, { requireLos: true })
}

// SP costs at the levels the builds learn (rAthena db/pre-re/skill_db.yml).
const spellCost = new Map([
  [skills.stormGust, 78], [skills.meteorStorm, 64], [skills.lordOfVermilion, 96], [skills.gravitationField, 100],
  [skills.napalmVulcan, 70], [skills.jupitelThunder, 47], [skills.heavensDrive, 44], [skills.earthSpike, 20],
])

function singleSpell(ctx, target, preferred) {
  const bolts = [skills.coldBolt, skills.fireBolt, skills.lightningBolt]
  const start = (ctx.aoeCycle ?? 0) % bolts.length
  const candidates = [...preferred, ...bolts.slice(start), ...bolts.slice(0, start)]
  const skill = bestSpell(ctx, [target], candidates.filter(id => canCast(ctx, id, spellCost.get(id) ?? 30)))
  if (!skill) return undefined
  if (skill === skills.heavensDrive) return { type: "useSkillAt", skill, level: 5, x: target.position.x, y: target.position.y, tag: "aoe" }
  const level = skill === skills.napalmVulcan || skill === skills.earthSpike ? 5 : 10
  return { type: "useSkill", skill, level, targetId: target.id, tag: "aoe" }
}

/** Ranged DPS (Hunter / Sniper) tactical AI: Buffs, Kiting, Silver Arrow on MVPs, Sharp Shooting / Double Strafe. */
function decideRanged(ctx, allies, mobs) {
  const { self, inventory, statuses, now, grid } = ctx
  if (mobs.length) {
    if (!hasStatus(statuses, self.accountId, efst.concentration, now) && canCast(ctx, skills.concentration, 70)) {
      return { type: "useSkill", skill: skills.concentration, level: 10, targetId: self.accountId, tracksStatus: efst.concentration, statusMs: 220000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.trueSight, now) && canCast(ctx, skills.trueSight, 60)) {
      return { type: "useSkill", skill: skills.trueSight, level: 10, targetId: self.accountId, tracksStatus: efst.trueSight, statusMs: 28000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.windWalk, now) && canCast(ctx, skills.windWalk, 90)) {
      return { type: "useSkill", skill: skills.windWalk, level: 10, targetId: self.accountId, tracksStatus: efst.windWalk, statusMs: 360000 }
    }
  }
  if (!mobs.length) return undefined

  // Kite away if melee threats get within 3 cells.
  const closeThreats = mobs.filter(m => distance(self.position, m.position) <= 3 && hasLos(ctx, m.position))
  if (closeThreats.length && grid) {
    const safe = kiteCell(grid, self.position, closeThreats, { anchor: ctx.anchor, desired: 8 })
    if (safe) return { type: "move", x: safe.x, y: safe.y }
  }

  const target = pickTarget(ctx, mobs, allies)
  if (!target) return undefined

  // Give the server time to confirm an ammo switch before trying another one.
  if (now >= (ctx.nextAmmoAt ?? 0)) {
    const rates = ratesFor(ctx, target)
    // On a host without monster data keep the old preference for Silver Arrows on MVPs.
    const preferred = !rates && isMvpMob(target.job, target.maxHp) ? consumables.silverArrow : consumables.arrow
    const equip = arrowFor(inventory, rates ?? {}, preferred)
    if (equip) return equip
  }

  const dist = distance(self.position, target.position)
  if (dist > 9 || !hasLos(ctx, target.position)) return moveIntoRange(ctx, target.position, 8, { requireLos: true })

  // Sharp Shooting (Sniper Focused Arrow Strike) on MVPs, packs, or tough monsters!
  const losMobs = mobs.filter(m => hasLos(ctx, m.position))
  const cluster = findDenseCluster(losMobs, self.position, 9, 3)
  if (canCast(ctx, skills.sharpShooting, 30) && (isMvpMob(target.job, target.maxHp) || (cluster?.count ?? 0) >= 2 || ((target.maxHp ?? 0) >= 6000 && pct(self.sp, self.maxSp) > 0.35))) {
    return { type: "useSkill", skill: skills.sharpShooting, level: 5, targetId: target.id }
  }
  // Arrow Shower on 3+ tightly packed mobs.
  if (cluster && cluster.count >= 3 && canCast(ctx, skills.arrowShower, 15)) {
    return { type: "useSkillAt", skill: skills.arrowShower, level: 10, x: cluster.x, y: cluster.y }
  }
  // Double Strafe while SP is healthy, otherwise steady bow attacks.
  if (pct(self.sp, self.maxSp) > 0.30 && canCast(ctx, skills.doubleStrafe, 12)) {
    return { type: "useSkill", skill: skills.doubleStrafe, level: 10, targetId: target.id }
  }
  return { type: "attack", targetId: target.id }
}

/** Utility (Sage / Professor / Bard / Dancer) tactical AI: Spell Breaker, Dispell, Fog Wall, SP Battery, Land Protector, Bragi/Service. */
function decideUtility(ctx, allies, mobs) {
  const { self, inventory, statuses, now, grid, forceSp } = ctx
  const { song } = ctx.job

  // Bard / Dancer: keep Poem of Bragi or Service For You playing near the party, cancel with Adaptation to
  // Circumstances when catching up or out of combat, and never send blocked basic attacks while performing.
  if (song) {
    const isBard = song === skills.poemOfBragi
    const performing = Boolean(ctx.performingUntil && now < ctx.performingUntil)
    const farFromParty = Boolean(ctx.party && ctx.anchor && distance(self.position, ctx.anchor) > 12)
    if (performing && (farFromParty || (!mobs.length && now >= (ctx.encoreUntil ?? 0))) && now - (ctx.lastSongAt ?? 0) >= 5500 && canCast(ctx, skills.adaptation, 1)) {
      return { type: "useSkill", skill: skills.adaptation, level: 1, targetId: self.accountId, tag: "cancelSong" }
    }
    if (!performing && ctx.party && !farFromParty && mobs.length && now - (ctx.lastSongAt ?? 0) > 25000) {
      if (canCast(ctx, song, 85)) return { type: "useSkill", skill: song, level: 10, targetId: self.accountId, tag: "song" }
    }
    if (!performing && mobs.length >= 3 && now - (ctx.lastJokeAt ?? 0) > 16000) {
      const cc = isBard ? skills.frostJoke : skills.scream
      if (canCast(ctx, cc, 20)) return { type: "useSkill", skill: cc, level: 5, targetId: self.accountId, tag: "joke" }
    }
    const target = pickTarget(ctx, mobs, allies)
    if (!target) return undefined
    const dist = distance(self.position, target.position)
    if (dist > 8 || !hasLos(ctx, target.position)) return moveIntoRange(ctx, target.position, 7, { requireLos: true })
    if (now >= (ctx.nextAmmoAt ?? 0)) {
      const equip = arrowFor(inventory, ratesFor(ctx, target) ?? {})
      if (equip) return equip
    }
    const loaded = hasArrows(inventory)
    // rAthena's SC_DANCING allows the basic performer strikes but blocks Arrow Vulcan.
    if (!performing && ctx.learnedSkills?.has(skills.arrowVulcan) && loaded && canCast(ctx, skills.arrowVulcan, 30)) {
      return { type: "useSkill", skill: skills.arrowVulcan, level: 10, targetId: target.id }
    }
    const strike = isBard ? skills.musicalStrike : skills.throwArrow
    if (pct(self.sp, self.maxSp) > 0.30 && loaded && canCast(ctx, strike, 10)) {
      return { type: "useSkill", skill: strike, level: 5, targetId: target.id }
    }
    // Pre-Renewal rAthena blocks normal melee/bow swings during SC_DANCING; cancel the song instead of stalling.
    if (performing) {
      if (now - (ctx.lastSongAt ?? 0) >= 5500 && canCast(ctx, skills.adaptation, 1)) {
        return { type: "useSkill", skill: skills.adaptation, level: 1, targetId: self.accountId, tag: "cancelSong" }
      }
      return undefined
    }
    return { type: "attack", targetId: target.id }
  }

  // Sage / Professor:
  // 1. Spell Breaker on ANY enemy currently casting with clear line of sight (critical for stopping MVP Earthquake / Hell's Judgement!).
  // Prioritize dangerous boss spells, then the cast nearest completion. Two Professors can
  // interrupt different enemies in the same turn without both spending SP on the first.
  const castingMob = mobs.filter(m => m.castingUntil > now && distance(self.position, m.position) <= 9 && hasLos(ctx, m.position)
    && !ctx.aid?.pending(ctx.party, "interrupt", m.id, now))
    .sort((a, b) => Number(Boolean(bossDangers[b.castingSkill])) - Number(Boolean(bossDangers[a.castingSkill]))
      || a.castingUntil - b.castingUntil)[0]
  if (castingMob && canCast(ctx, skills.spellBreaker, 10)) {
    return { type: "useSkill", skill: skills.spellBreaker, level: 5, targetId: castingMob.id }
  }

  // 2. SP Battery (Professor): Indulge when own SP < 60% & HP > 55%; Soul Change to Priests/Wizards/Leader!
  if (canCast(ctx, skills.hpConversion, 1) && pct(self.sp, self.maxSp) < 0.60 && pct(self.hp, self.maxHp) > 0.55) {
    return { type: "useSkill", skill: skills.hpConversion, level: 5, targetId: self.accountId }
  }
  if ((forceSp || now - (ctx.lastExhaleAt ?? 0) > 12000) && pct(self.sp, self.maxSp) > 0.55 && canCast(ctx, skills.soulChange, 5)) {
    const thirsty = allies.find(a => !a.isSelf && !a.dead && (isSupportJob(a.job) || isCasterJob(a.job) || a.leader) && distance(self.position, a.position) <= 9)
    if (thirsty) return { type: "useSkill", skill: skills.soulChange, level: 1, targetId: thirsty.id, tag: "exhale" }
  }

  // 3. Land Protector & Dispell & Fog Wall on MVP fights (requires Blue + Yellow Gemstones for LP, Yellow Gem for Dispell).
  const mvp = mobs.find(m => isMvpMob(m.job, m.maxHp))
  const hasBlueGem = Boolean(findItem(inventory, consumables.blueGem))
  const hasYellowGem = Boolean(findItem(inventory, consumables.yellowGem))
  if (mvp && hasBlueGem && hasYellowGem && canCast(ctx, skills.landProtector, 60) && now - (ctx.lastLpAt ?? 0) > 40000) {
    return { type: "useSkillAt", skill: skills.landProtector, level: 5, x: self.position.x, y: self.position.y, tag: "lp" }
  }
  if (mvp && hasYellowGem && distance(self.position, mvp.position) <= 9 && hasLos(ctx, mvp.position) && canCast(ctx, skills.dispell, 15) && now - (ctx.lastDispellAt ?? 0) > 25000) {
    return { type: "useSkill", skill: skills.dispell, level: 5, targetId: mvp.id, tag: "dispell" }
  }
  if ((mvp || mobs.length >= 3) && canCast(ctx, skills.fogWall, 25) && now - (ctx.lastFogAt ?? 0) > 22000) {
    return { type: "useSkillAt", skill: skills.fogWall, level: 1, x: self.position.x, y: self.position.y, tag: "fogWall" }
  }

  // 4. Kite if crowded, keep Energy Coat / Double Casting / Memorize active, then Heaven's Drive / Earth Spike / Double-Cast Bolts.
  const closeThreats = mobs.filter(m => distance(self.position, m.position) <= 2.5 && hasLos(ctx, m.position))
  if (closeThreats.length && grid) {
    const safe = kiteCell(grid, self.position, closeThreats, { anchor: ctx.anchor, desired: 6 })
    if (safe) return { type: "move", x: safe.x, y: safe.y }
  }
  if (!hasStatus(statuses, self.accountId, efst.energyCoat, now) && canCast(ctx, skills.energyCoat, 30)) {
    return { type: "useSkill", skill: skills.energyCoat, level: 1, targetId: self.accountId, tracksStatus: efst.energyCoat, statusMs: 270000 }
  }
  if (mobs.length && !hasStatus(statuses, self.accountId, efst.doubleCasting, now) && canCast(ctx, skills.doubleCasting, 60)) {
    return { type: "useSkill", skill: skills.doubleCasting, level: 5, targetId: self.accountId, tracksStatus: efst.doubleCasting, statusMs: 85000 }
  }
  if (mobs.length && canCast(ctx, skills.memorize, 1) && now - (ctx.lastMemorizeAt ?? 0) > 35000) {
    return { type: "useSkill", skill: skills.memorize, level: 1, targetId: self.accountId, tag: "memorize" }
  }
  const target = pickTarget(ctx, mobs, allies)
  if (!target) return undefined
  const dist = distance(self.position, target.position)
  if (dist > 9 || !hasLos(ctx, target.position)) return moveIntoRange(ctx, target.position, 8, { requireLos: true })
  const pack = findDenseCluster(mobs.filter(m => hasLos(ctx, m.position)), self.position, 9, 3)
  if (pack && pack.count >= 2 && canCast(ctx, skills.heavensDrive, 44) && (ratesFor(ctx, pack.target)?.Earth ?? 100) >= 100) {
    return { type: "useSkillAt", skill: skills.heavensDrive, level: 5, x: pack.x, y: pack.y, tag: "aoe" }
  }
  const preferred = (ctx.aoeCycle ?? 0) % 2 === 0 ? [skills.earthSpike] : []
  return singleSpell(ctx, target, preferred) ?? { type: "attack", targetId: target.id }
}

/** Alchemist / Creator tactical AI: Homunculus upkeep, Potion/Slim Pitcher, Chemical Protection, Acid Demo, Acid Terror, Bomb. */
function decideAlchemist(ctx, allies, mobs) {
  const { self, inventory, statuses, now, homun, forceHeal, forceBuff } = ctx
  const mvp = mobs.find(m => isMvpMob(m.job, m.maxHp))

  // 1. Homunculus upkeep: resurrect a dead Homunculus, recall a vaporized one, or hatch one from an Embryo if none exists.
  if (homun && !homun.alive && canCast(ctx, skills.resurrectHomun, 50)) {
    return { type: "useSkill", skill: skills.resurrectHomun, level: 5, targetId: self.accountId, tag: "resHomun" }
  }
  if (homun && homun.vaporized && canCast(ctx, skills.callHomun, 10)) {
    return { type: "useSkill", skill: skills.callHomun, level: 1, targetId: self.accountId, tag: "callHomun" }
  }
  if (!homun && ctx.homunReady && findItem(inventory, consumables.embryo) && canCast(ctx, skills.callHomun, 10)) {
    return { type: "useSkill", skill: skills.callHomun, level: 1, targetId: self.accountId, tag: "callHomun" }
  }

  // 2. Party Healing via Slim Potion Pitcher (Creator, Lv.10 Condensed White, 7x7 AoE, range 3) or Potion Pitcher (Lv.4 White Potion, range 9).
  if (now - (ctx.lastPitcherAt ?? 0) >= 1500) {
    const threshold = forceHeal ? 0.85 : 0.62
    const injured = allies
      .filter(a => !a.dead && a.maxHp > 0 && pct(a.hp, a.maxHp) < threshold && distance(self.position, a.position) <= 12)
      .sort((a, b) => pct(a.hp, a.maxHp) - pct(b.hp, b.maxHp))[0]
    if (injured) {
      const slimPots = findItem(inventory, consumables.whitePot)
      if (slimPots && slimPots.count > 10 && canCast(ctx, skills.slimPitcher, 30)) {
        return moveIntoRange(ctx, injured.position, 3, { requireLos: true })
          ?? { type: "useSkillAt", skill: skills.slimPitcher, level: 10, x: injured.position.x, y: injured.position.y, tag: "pitcher" }
      }
      if (!injured.isSelf && findItem(inventory, consumables.regWhitePot) && canCast(ctx, skills.potionPitcher, 1)) {
        return moveIntoRange(ctx, injured.position, 8, { requireLos: true })
          ?? { type: "useSkill", skill: skills.potionPitcher, level: 4, targetId: injured.id, tag: "pitcher" }
      }
    }
  }

  // 3. Chemical Protection (Full Protection on Creator; CP Weapon & Armor on Alchemist) during MVP fights or when asked to buff.
  if ((mvp || forceBuff) && findItem(inventory, consumables.coatingBottle)) {
    const coatCandidates = allies
      .filter(a => !a.dead && (a.leader || isTankJob(a.job) || a.isSelf) && distance(self.position, a.position) <= 9)
      .sort((a, b) => (b.leader ? 1 : 0) - (a.leader ? 1 : 0) || (isTankJob(b.job) ? 1 : 0) - (isTankJob(a.job) ? 1 : 0))
    if (canCast(ctx, skills.fullProtection, 40)) {
      const need = coatCandidates.find(a => !hasStatus(statuses, a.id, efst.cpWeapon, now))
      if (need) {
        return moveIntoRange(ctx, need.position, 1.5)
          ?? { type: "useSkill", skill: skills.fullProtection, level: 5, targetId: need.id, tracksStatus: efst.cpWeapon, statusMs: 540000, tag: "coat" }
      }
    } else {
      if (canCast(ctx, skills.cpWeapon, 30)) {
        const need = coatCandidates.find(a => !hasStatus(statuses, a.id, efst.cpWeapon, now))
        if (need) {
          return moveIntoRange(ctx, need.position, 1.5)
            ?? { type: "useSkill", skill: skills.cpWeapon, level: 5, targetId: need.id, tracksStatus: efst.cpWeapon, statusMs: 540000, tag: "coat" }
        }
      }
      if (canCast(ctx, skills.cpArmor, 25)) {
        const need = coatCandidates.find(a => !hasStatus(statuses, a.id, efst.cpArmor, now))
        if (need) {
          return moveIntoRange(ctx, need.position, 1.5)
            ?? { type: "useSkill", skill: skills.cpArmor, level: 5, targetId: need.id, tracksStatus: efst.cpArmor, statusMs: 540000, tag: "coat" }
        }
      }
    }
  }

  if (!mobs.length) return undefined
  const target = pickTarget(ctx, mobs, allies)
  if (!target) return undefined

  const isBoss = isMvpMob(target.job, target.maxHp)
  const tough = isBoss || (target.maxHp ?? 0) >= 6000
  const dist = distance(self.position, target.position)
  const hasFire = Boolean(findItem(inventory, consumables.fireBottle))
  const hasAcid = Boolean(findItem(inventory, consumables.acidBottle))

  // 4. Creator signature burst: Acid Demonstration (Lv.10, range 9, Fire + Acid Bottle) on MVPs, tough mobs, or healthy SP!
  if (hasFire && hasAcid && canCast(ctx, skills.acidDemo, 30) && (tough || pct(self.sp, self.maxSp) > 0.30)) {
    return moveIntoRange(ctx, target.position, 8, { requireLos: true })
      ?? { type: "useSkill", skill: skills.acidDemo, level: 10, targetId: target.id }
  }

  // 5. Demonstration (Bomb) on clustered packs or tough/MVP targets.
  const cluster = findDenseCluster(mobs, self.position, 9, 3)
  if (hasFire && canCast(ctx, skills.demonstration, 10) && now - (ctx.lastDemoAt ?? 0) > 6500 && ((cluster?.count ?? 0) >= 2 || tough)) {
    const spot = cluster && cluster.count >= 2 ? { x: cluster.x, y: cluster.y } : target.position
    return moveIntoRange(ctx, spot, 8, { requireLos: true })
      ?? { type: "useSkillAt", skill: skills.demonstration, level: 5, x: spot.x, y: spot.y, tag: "demo" }
  }

  // 6. Acid Terror (Lv.5, range 9, DEF/Flee-ignoring ranged throw) on MVPs, tough targets, or normal targets while SP is healthy.
  if (hasAcid && canCast(ctx, skills.acidTerror, 15) && (tough || pct(self.sp, self.maxSp) > 0.25)) {
    return moveIntoRange(ctx, target.position, 8, { requireLos: true })
      ?? { type: "useSkill", skill: skills.acidTerror, level: 5, targetId: target.id }
  }

  // 7. Melee fallback (Mammonite or weapon swings when out of bottles or conserving SP).
  if (dist <= 1.5 && pct(self.sp, self.maxSp) > 0.30 && canCast(ctx, skills.mammonite, 5)) {
    return { type: "useSkill", skill: skills.mammonite, level: 10, targetId: target.id }
  }
  return moveIntoRange(ctx, target.position, 1.5) ?? { type: "attack", targetId: target.id }
}

/** Melee / Burst DPS (Monk/Champion, Assassin/SinX, Blacksmith, Rogue, Alchemist/Creator) tactical AI. */
function decideMelee(ctx, allies, mobs) {
  const { self, inventory, statuses, now, job } = ctx
  if (job.name === "Alchemist" || job.name === "Creator") {
    return decideAlchemist(ctx, allies, mobs)
  }
  const target = pickTarget(ctx, mobs, allies)
  const isMonk = job.name === "Monk" || job.name === "Champion"

  // Monk / Champion: backup emergency heal on a critical ally if no Priest healed them yet.
  if (isMonk && canCast(ctx, skills.heal, 40)) {
    const critical = allies.find(a => !a.dead && a.maxHp > 0 && pct(a.hp, a.maxHp) < 0.45 && distance(self.position, a.position) <= 9)
    if (critical) return { type: "useSkill", skill: skills.heal, level: 10, targetId: critical.id }
  }

  // Blacksmith party melee buffs (Adrenaline Rush, Weapon Perfection, Overthrust).
  const smith = job.name === "Blacksmith" || job.name === "Whitesmith"
  if (smith && mobs.length) {
    if (!hasStatus(statuses, self.accountId, efst.adrenaline, now) && canCast(ctx, skills.adrenalineRush, 32)) {
      return { type: "useSkill", skill: skills.adrenalineRush, level: 5, targetId: self.accountId, tracksStatus: efst.adrenaline, statusMs: 140000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.weaponPerfect, now) && canCast(ctx, skills.weaponPerfection, 10)) {
      return { type: "useSkill", skill: skills.weaponPerfection, level: 5, targetId: self.accountId, tracksStatus: efst.weaponPerfect, statusMs: 48000 }
    }
    if (!hasStatus(statuses, self.accountId, efst.overthrust, now) && canCast(ctx, skills.overthrust, 18)) {
      return { type: "useSkill", skill: skills.overthrust, level: 5, targetId: self.accountId, tracksStatus: efst.overthrust, statusMs: 95000 }
    }
  }

  if (!target) return undefined
  const isBoss = isMvpMob(target.job, target.maxHp)
  const tough = isBoss || (target.maxHp ?? 0) >= 6000
  const dist = distance(self.position, target.position)

  // Monk / Champion: Zen -> Fury -> Asura Strike on MVPs, Body Relocation (Snap) to close gaps, Palm Push Strike / Investigate in melee!
  if (isMonk) {
    const spheres = self.spirits ?? 0
    if (spheres < 5) {
      // Zen's two-second cast breaks on any hit (CastCancel is skill_db's default) and Call Spirits' does not:
      // with an enemy in reach the spheres come from Call Spirits, or a Champion recast Zen for minutes.
      const threatened = mobs.some(m => distance(self.position, m.position) <= 9)
      if (!threatened && canCast(ctx, skills.zen, 20)) return { type: "useSkill", skill: skills.zen, level: 1, targetId: self.accountId }
      if (canCast(ctx, skills.callSpirits, 8)) return { type: "useSkill", skill: skills.callSpirits, level: 5, targetId: self.accountId }
    }
    if ((isBoss || tough || mobs.length >= 2) && !hasStatus(statuses, self.accountId, efst.explosionSpirits, now) && spheres >= 5 && canCast(ctx, skills.explosionSpirits, 15)) {
      return { type: "useSkill", skill: skills.explosionSpirits, level: 5, targetId: self.accountId, tracksStatus: efst.explosionSpirits, statusMs: 170000 }
    }
    if (isBoss && hasStatus(statuses, self.accountId, efst.explosionSpirits, now) && spheres >= 5 && pct(self.sp, self.maxSp) >= 0.45 && canCast(ctx, skills.asuraStrike, 1)) {
      return moveIntoRange(ctx, target.position, 2)
        ?? { type: "useSkill", skill: skills.asuraStrike, level: 5, targetId: target.id }
    }
    if (dist > 5 && dist <= 14 && spheres >= 3 && canCast(ctx, skills.bodyRelocation, 14) && (isBoss || mobs.length >= 2)) {
      // Onto a free cell next to the target, not the cell it stands on.
      const spot = ctx.grid ? approachCell(self.position, target.position, 1, (x, y) => isWalkable(ctx.grid, x, y)) : target.position
      return { type: "useSkillAt", skill: skills.bodyRelocation, level: 1, x: spot.x, y: spot.y }
    }
    if (dist <= 2 && hasStatus(statuses, self.accountId, efst.explosionSpirits, now) && canCast(ctx, skills.palmStrike, 10)) {
      return { type: "useSkill", skill: skills.palmStrike, level: 5, targetId: target.id }
    }
    if (dist <= 2 && spheres >= 1 && canCast(ctx, skills.investigate, 20)) {
      return { type: "useSkill", skill: skills.investigate, level: 5, targetId: target.id }
    }
    if (dist > 2 && dist <= 9 && spheres >= 3 && canCast(ctx, skills.fingerOffensive, 10)) {
      return { type: "useSkill", skill: skills.fingerOffensive, level: 5, targetId: target.id }
    }
  }

  // Assassin Cross: EDP on MVPs/bosses, Meteor Assault in packs, Soul Breaker at range, Sonic Blow at exact range 1!
  if (job.name === "Assassin Cross" || job.name === "Assassin") {
    if ((isBoss || (target.maxHp ?? 0) >= 25000) && findItem(inventory, consumables.poisonBottle) && !hasStatus(statuses, self.accountId, efst.edp, now) && canCast(ctx, skills.edp, 100)) {
      return { type: "useSkill", skill: skills.edp, level: 5, targetId: self.accountId, tracksStatus: efst.edp, statusMs: 55000 }
    }
    const nearby = mobs.filter(m => distance(self.position, m.position) <= 3)
    if (nearby.length >= 2 && canCast(ctx, skills.meteorAssault, 28)) {
      return { type: "useSkill", skill: skills.meteorAssault, level: 10, targetId: self.accountId }
    }
    if (dist > 1.5 && dist <= 9 && canCast(ctx, skills.soulBreaker, 30)) {
      return { type: "useSkill", skill: skills.soulBreaker, level: 10, targetId: target.id }
    }
    if (dist <= 1.5 && pct(self.sp, self.maxSp) > 0.30 && canCast(ctx, skills.sonicBlow, 34)) {
      return { type: "useSkill", skill: skills.sonicBlow, level: 10, targetId: target.id }
    }
  }

  // Blacksmith: Hammer Fall AoE stun on packs + Mammonite burst on tough targets.
  if (smith) {
    if (job.name === "Whitesmith" && (tough || mobs.length > 1) && !hasStatus(statuses, self.accountId, efst.meltdown, now) && canCast(ctx, skills.meltdown, 90)) {
      return { type: "useSkill", skill: skills.meltdown, level: 10, targetId: self.accountId, tracksStatus: efst.meltdown, statusMs: 60000 }
    }
    const nearby = mobs.filter(m => distance(self.position, m.position) <= 3)
    if (nearby.length >= 2 && dist <= 2 && canCast(ctx, skills.hammerFall, 10) && now - (ctx.lastHammerAt ?? 0) > 6000) {
      return { type: "useSkillAt", skill: skills.hammerFall, level: 5, x: target.position.x, y: target.position.y, tag: "hammer" }
    }
    if (dist <= 1.5 && tough && pct(self.sp, self.maxSp) > 0.35 && canCast(ctx, skills.mammonite, 5)) {
      return { type: "useSkill", skill: skills.mammonite, level: 10, targetId: target.id }
    }
  }

  // Reject Sword ends after three deflections (rAthena ST_REJECTSWORD). The status removal permits a recast.
  if (job.name === "Stalker" && dist <= 3 && !hasStatus(statuses, self.accountId, efst.rejectSword, now) && canCast(ctx, skills.rejectSword, 30)) {
    return { type: "useSkill", skill: skills.rejectSword, level: 5, targetId: self.accountId, tracksStatus: efst.rejectSword, statusMs: Infinity }
  }
  // Back Stab lands only from behind (navigation.mjs isBehind). rAthena refuses it from anywhere else and sends no
  // reply, which is why it is held a moment after each try (reuseDelays). So the bot steps to the cell behind the target
  // first. A target turns to face whoever lands one (skills/thief/backstab.cpp), so the next comes from the other
  // side. With the target's facing unknown, or no way behind it, the bot hits it as before.
  if ((job.name === "Rogue" || job.name === "Stalker") && target.facing !== undefined && dist <= 3 && pct(self.sp, self.maxSp) > 0.35 && canCast(ctx, skills.backStab, 16)) {
    const [dx, dy] = directionSteps[target.facing]
    const behind = { x: Math.round(target.position.x) - dx, y: Math.round(target.position.y) - dy }
    if (dist <= 1.5 && isBehind(self.position, target)) {
      return { type: "useSkill", skill: skills.backStab, level: 10, targetId: target.id }
    }
    if (isWalkable(ctx.grid, behind.x, behind.y) && canReach(ctx.grid, self.position, behind, 200)) return { type: "move", x: behind.x, y: behind.y }
  }

  return moveIntoRange(ctx, target.position, 1.5) ?? { type: "attack", targetId: target.id }
}

/**
 * Independent tactical AI for an Alchemist/Creator's active Homunculus (runs alongside the master's turn).
 * Uses species-authentic skills: Vanilmirth Caprice/Chaotic Blessings, Filir Fleeting Move/Moonlight,
 * Amistr Defense/Bloodlust, Lif Healing Touch/Urgent Escape, plus continuous attacks and master follow.
 */
export function decideHomunculus(ctx) {
  const { self, homun, inventory, cooldowns, now, stance } = ctx
  if (self.dead || !homun || !homun.gid || !homun.alive || homun.vaporized) return undefined
  const homPos = homun.position ?? ctx.units?.get(homun.gid)?.position ?? self.position
  if (!homPos || !self.position) return undefined

  const skillLevel = id => homun.skills?.get(id) ?? 0
  const canHomCast = (id, minSp) => {
    if (skillLevel(id) <= 0) return false
    if (homun.maxSp > 0 && homun.sp < minSp) return false
    if (now < (cooldowns?.get(id) ?? 0)) return false
    return now - (homun.lastSkillAt ?? 0) >= 1600
  }

  const mobs = stance === "passive" ? [] : visibleMonsters(ctx, stance === "aggressive" ? 16 : 13)

  // Lif Healing Touch works both in and out of combat (requires Red Slim Potion in master's inventory).
  if (self.maxHp > 0 && pct(self.hp, self.maxHp) < 0.72 && findItem(inventory, consumables.redSlimPot) && canHomCast(skills.hlifHeal, 25)) {
    return { type: "homunSkill", skill: skills.hlifHeal, level: skillLevel(skills.hlifHeal), targetId: homun.gid }
  }

  // Out of combat or passive hold: heal with Chaotic Blessings if injured, otherwise stay near the master.
  if (!mobs.length) {
    const hurtMaster = self.maxHp > 0 && pct(self.hp, self.maxHp) < 0.70
    const hurtHom = homun.maxHp > 0 && pct(homun.hp, homun.maxHp) < 0.65
    if ((hurtMaster || hurtHom) && canHomCast(skills.hvanChaotic, 40)) {
      return { type: "homunSkill", skill: skills.hvanChaotic, level: skillLevel(skills.hvanChaotic), targetId: homun.gid }
    }
    if (distance(homPos, self.position) > 6 && now - (homun.lastFollowAt ?? 0) >= 2500) {
      return { type: "homunFollow", gid: homun.gid }
    }
    return undefined
  }

  // Pull the Homunculus back if it strayed too far from its master.
  if (distance(homPos, self.position) > 13 && now - (homun.lastFollowAt ?? 0) >= 2500) {
    return { type: "homunFollow", gid: homun.gid }
  }

  const hasMvp = mobs.some(m => isMvpMob(m.job, m.maxHp))
  const target = mobs.find(m => isMvpMob(m.job, m.maxHp) && distance(self.position, m.position) <= 13)
    ?? nearest(mobs, homPos, () => true, 14)
  if (!target) return undefined

  const dist = distance(homPos, target.position)
  const isBoss = isMvpMob(target.job, target.maxHp)

  // Species buffs & offensive skills.
  if ((!homun.lastBuffAt || now - homun.lastBuffAt >= 36000) && canHomCast(skills.hlifAvoid, 40)) {
    return { type: "homunSkill", skill: skills.hlifAvoid, level: skillLevel(skills.hlifAvoid), targetId: homun.gid, isBuff: true }
  }
  if (isBoss && (!homun.lastBloodlustAt || now - homun.lastBloodlustAt >= 900000) && canHomCast(skills.hamiBloodlust, 120)) {
    return { type: "homunSkill", skill: skills.hamiBloodlust, level: skillLevel(skills.hamiBloodlust), targetId: homun.gid, isBloodlust: true }
  }
  if ((!homun.lastBuffAt || now - homun.lastBuffAt >= 32000) && canHomCast(skills.hamiDefence, 40)) {
    return { type: "homunSkill", skill: skills.hamiDefence, level: skillLevel(skills.hamiDefence), targetId: homun.gid, isBuff: true }
  }
  if ((!homun.lastBuffAt || now - homun.lastBuffAt >= 125000) && canHomCast(skills.hfliFleet, 70)) {
    return { type: "homunSkill", skill: skills.hfliFleet, level: skillLevel(skills.hfliFleet), targetId: homun.gid, isBuff: true }
  }
  if (dist <= 12 && canHomCast(skills.hfliMoon, 20)) {
    return { type: "homunSkill", skill: skills.hfliMoon, level: skillLevel(skills.hfliMoon), targetId: target.id }
  }
  if (dist <= 9 && canHomCast(skills.hvanCaprice, 30)) {
    return { type: "homunSkill", skill: skills.hvanCaprice, level: skillLevel(skills.hvanCaprice), targetId: target.id }
  }
  // Chaotic Blessings has a chance to heal enemies in Pre-Renewal — avoid casting it next to MVPs!
  if (!hasMvp && ((self.maxHp > 0 && pct(self.hp, self.maxHp) < 0.55) || (homun.maxHp > 0 && pct(homun.hp, homun.maxHp) < 0.50)) && canHomCast(skills.hvanChaotic, 40)) {
    return { type: "homunSkill", skill: skills.hvanChaotic, level: skillLevel(skills.hvanChaotic), targetId: homun.gid }
  }

  // Continuous melee attack on the current target.
  if (now - (homun.lastAttackAt ?? 0) >= 1800 || homun.target !== target.id) {
    return { type: "homunAttack", gid: homun.gid, targetId: target.id }
  }
  return undefined
}

/**
 * Top-level tactical brain for one combat/support tick.
 * Returns an action object, or `undefined` when nothing urgent is needed (caller handles formation/follow/loot/idle).
 */
export function decideAction(ctx) {
  const survival = decideSurvival(ctx)
  if (survival) return survival
  // Stone, frozen, stunned or asleep: rAthena takes no skill, attack or step until it wears off (NoCast, NoAttack
  // and NoMove in db/pre-re/status.yml) and says nothing of the refusal. Bjorn asked for eight spells in two
  // seconds after Phreeoni's Wide Petrify. Stone that is still setting in (opt1 6) leaves the bot free to act.
  if ([1, 2, 3, 4].includes(ctx.self?.opt1)) return undefined
  if (ctx.stance === "passive") {
    // Even in passive/defensive hold, supports still heal/res/buff, and Alchemists still keep their Homunculus up & throw potions!
    if (ctx.job.archetype === "support") return decideSupport(ctx, partyAllies(ctx), [])
    const ordered = orderedBuff(ctx, partyAllies(ctx))
    if (ordered) return ordered
    if (ctx.job.name === "Alchemist" || ctx.job.name === "Creator") return decideAlchemist(ctx, partyAllies(ctx), [])
    return undefined
  }
  const allies = partyAllies(ctx)
  const mobs = visibleMonsters(ctx, ctx.stance === "aggressive" ? 18 : 13)
  // Pro Bio Lab 3 (lhz_dun03) tactical overrides: strict SW/Pneuma separation, element/immunity discipline,
  // Professor Spell Breaker / Dispell / Spider Web / Soul Exhale, and clean tactical retreat.
  const biolabAction = decideBiolabAction(ctx, allies, mobs)
  if (biolabAction) return biolabAction.type === "wait" ? undefined : biolabAction
  if(ctx.companionDuty === "support") {
    const aid=decideSupport(ctx,allies,mobs)
    if(aid)return aid
  }
  const rally = rallyPoint(ctx, allies, mobs)
  if (rally) {
    const step = moveIntoRange(ctx, rally, 4)
    if (step) return step
  }
  if(ctx.companionDuty === "attacker" && ctx.job.archetype === "support") {
    const target=pickTarget(ctx,mobs,allies)
    return target ? moveIntoRange(ctx,target.position,1) ?? {type:"attack",targetId:target.id} : undefined
  }
  // A Priest casts what it is asked for once nobody needs healing (decideSupport); other jobs, before they fight on.
  if (ctx.job.archetype !== "support") {
    const ordered = orderedBuff(ctx, allies)
    if (ordered) return ordered
  }
  switch (ctx.job.archetype) {
    case "support": {
      // A solo questing priest must eventually fight its quarry. The party support routine only
      // heals, buffs and kites, so using it alone made priest hunters wander forever without a kill.
      if (ctx.party) return decideSupport(ctx, allies, mobs)
      const aid = decideSupport(ctx, allies, [])
      if (aid) return aid
      const target = pickTarget(ctx, mobs, allies)
      return target ? moveIntoRange(ctx, target.position, 1) ?? { type: "attack", targetId: target.id } : undefined
    }
    case "tank": return decideTank(ctx, allies, mobs)
    case "caster": return decideCaster(ctx, allies, mobs)
    case "ranged": return decideRanged(ctx, allies, mobs)
    case "utility": return decideUtility(ctx, allies, mobs)
    default: return decideMelee(ctx, allies, mobs)
  }
}
