// A player, NPC or monster standing in the world: where it is, which way it faces and which animation
// frame to draw. Position follows a path of cells at the speed the server reports.
import { costumeOrder, costumeLayer } from "./costumes.mjs"
import { crownAnchor, outfitAnchor, outfitPose } from "./costume-base.mjs"
import { layerQuad, spritePixelSize } from "./sprites.mjs"

const defaultStepMs = 150
const invisibleOption = 0x0040
// OPTION_HIDE, OPTION_CLOAK, OPTION_INVISIBLE and OPTION_CHASEWALK.
export const concealingOptions = 0x0002 | 0x0004 | invisibleOption | 0x4000
// Further than this from where the server has the actor, the actor is put there outright.
const correctionRadius = 3
// How long one stretch of a walk takes, in steps: the server counts a diagonal step as 1.4 straight ones.
const stepCost = (dx, dy) => (Math.abs(dx) === 1 && Math.abs(dy) === 1 ? 1.4 : Math.hypot(dx, dy))
const sameCell = (a, b) => a.x === b.x && a.y === b.y

// The server numbers directions N, NW, W, SW, S, SE, E, NE; sprite files number them S, SW, W, NW, N, NE, E, SE.
export const spriteDirection = protocolDirection => (4 - protocolDirection + 8) % 8

// Direction a sprite faces when it moves by (dx, dy) in cell coordinates (y grows to the north).
export function directionOf(dx, dy) {
  if (!dx && !dy) return undefined
  const angle = Math.atan2(dy, dx) // east = 0, north = pi/2
  const octant = Math.round(angle / (Math.PI / 4))
  return (6 - octant + 8) % 8 // east -> 6, north -> 4, west -> 2, south -> 0
}

// ACT files number their actions differently for player sprites and for everything else. A player's
// "ready" stance (weapon drawn, after a fight) and the armed attacks are the only actions in which weapon
// and shield sprites have pictures; an unarmed player punches with "attack".
const playerActions = { idle: 0, walk: 1, sit: 2, pick: 3, ready: 4, attack: 5, hurt: 6, die: 8, attack2: 10, attack3: 11, cast: 12, skill: 12, perform: 12 }
// A pet's sprite carries four more actions after dying: its three performances and its special one, which
// rAthena's ZC_CHANGESTATE_PET names 1 to 4.
const creatureActions = { idle: 0, walk: 1, attack: 2, hurt: 3, die: 4, perform1: 5, perform2: 6, perform3: 7, perform4: 8 }
// A mercenary is drawn from one of the install's human body sprites (the bow, spear and sword mercenaries),
// whose actions are numbered as a player's.
export const actionsFor = kind => (kind === "player" || kind === "mercenary" ? playerActions : kind === "npc" ? { idle: 0 } : creatureActions)

// Official RO client walk cadence: floor(distCells * 170.2 / actDelayMs) % frameCount.
// Keeps stride continuously synced to ground distance without resetting legs on repeated clicks.
const walkDistToMotion = 170.2
const spriteLift = 0.2
// How far behind a merchant their cart stands, in cells.
const cartTrail = 1

// Monk / Champion jobs share a 15-frame ATTACK2 sheet packing Normal (0..4), Triple Attack (5..8),
// Chain Combo / Tiger Fist (9..12), and Combo Finish / Palm Push / Asura (13..14).
const monkJobs = new Set([15, 4016, 4038])
const monkSkillSlices = {
  263: { frame: 5, length: 4 }, // Triple Attack
  271: { frame: 13, length: 2 }, // Guillotine Fist / Asura Strike
  272: { frame: 9, length: 4 }, // Chain Combo
  273: { frame: 13, length: 2 }, // Combo Finish
  370: { frame: 13, length: 2 }, // Palm Push Strike
  371: { frame: 9, length: 4 }, // Tiger Knuckle Fist
  372: { frame: 5, length: 8 }, // Chain Crush Combo
}

// Skills that keep IDLE stance on release (no awkward cast pose for Snap / passive toggles).
export const idleActionSkills = new Set([29, 264, 690])
// Trap skills that play the PICKUP crouch gesture.
export const pickupActionSkills = new Set([115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125])
// Physical attack skills that play an attack swing rather than the spell-cast gesture.
export const attackActionSkills = new Set([
  5, 7, 42, 46, 47, 52, 56, 57, 58, 59, 62, 110, 136, 148, 153, 212, 219, 229, 230, 250, 251, 253,
  263, 266, 267, 271, 272, 273, 316, 368, 370, 371, 372, 379, 382, 394, 397, 398, 399, 406,
  412, 413, 414, 415, 421, 480, 490, 499, 502, 503, 504, 512, 514, 515, 516, 518, 519, 520, 525, 526, 527, 528, 530, 531, 532, 1001, 1009,
])

export function attackSliceFor(job, weaponKind, skill) {
  if (!monkJobs.has(job)) return undefined
  if (weaponKind !== 0 && weaponKind !== 12) return undefined
  return (skill && monkSkillSlices[skill]) || { frame: 0, length: 5 }
}

// The order a player's sprites are drawn in, back to front, for the direction the sprite shows (0 = facing
// the camera, 4 = facing away). Matches RO EntityRender: shield goes behind on directions 2..5, headgear is
// ordered by `priority` (layerPriority, the client's own table): a larger number in front, a negative one behind
// the body and head; by default middle 100, upper 200, lower 300 and the garment 400, so Mid -> Top -> Bottom.
// The garment goes over the body when `robeOnTop` says so (garmentOnTop, the client's own tables), and otherwise
// by facing: behind when facing front (0..2, 6..7), over the back when facing away (3..5). docs/SPRITE_LAYERS.md
// has the evidence for each rule.
const facingAway = shown => shown >= 3 && shown <= 5
const shieldBehind = shown => shown >= 2 && shown <= 5
const slotPriority = { headMid: 100, headTop: 200, headBottom: 300, robe: 400 }
export function layerOrder(shown, robeOnTop = facingAway(shown), priority = slotPriority) {
  const rank = part => priority[part] ?? slotPriority[part]
  // The sort is stable, so pieces with the same number keep the slots' order.
  const byRank = (a, b) => rank(a) - rank(b)
  const worn = ["headMid", "headTop", "headBottom"]
  const behind = worn.filter(part => rank(part) < 0).sort(byRank)
  const front = [...worn.filter(part => rank(part) >= 0), ...(robeOnTop ? ["robe"] : [])].sort(byRank)
  // A garment under the body is drawn first of all, then anything behind the body, then the body and head.
  const bodyBlock = [...(robeOnTop ? [] : ["robe"]), ...behind, "body", "head", ...front]
  return shieldBehind(shown) ? ["shield", ...bodyBlock, "weapon"] : [...bodyBlock, "weapon", "shield"]
}

// The client decides a garment's side frame by frame (its spreditinfo scripts' _New_DrawOnTop, read by
// server/locale/garment-layers.mjs into the text tables): over the body unless the frame is listed for the job
// and the action and facing (actNum = action * 8 + facing), and always over for a job with no list. Undefined
// without those tables, so layerOrder keeps its rule by facing.
export function garmentOnTop(layers, { robe, sex, job, act, frame }) {
  const tables = layers?.under?.[layers.sizes?.[robe] === "small" ? "small" : "big"]
  const byJob = tables?.[sex === "Female" || sex === 0 ? "female" : "male"]
  if (!byJob) return undefined
  const listed = byJob[layers.borrows?.[job] ?? job]?.[act]
  if (listed === undefined) return true
  return Array.isArray(listed) ? !listed.includes(frame) : !(frame >= 0 && frame <= 30 && (listed >> frame) & 1)
}

// How far in front a headgear look is drawn in `facing` (the client's GetLayerPriority): the look's own number for
// that facing, else its default, else the slot's. The garment always takes the slot default: the client's table is
// keyed by headgear look ids, which garment ids would collide with.
export function layerPriority(table, part, view, facing) {
  const item = part !== "robe" && view ? table?.items?.[view] : undefined
  return item?.dir?.[facing] ?? item?.d ?? table?.defaults?.[part] ?? slotPriority[part]
}

// Each worn piece's priority for a look in `facing`, for layerOrder.
export const lookPriority = (table, look, facing) => Object.fromEntries(["headMid", "headTop", "headBottom", "robe"].map(part => [part, layerPriority(table, part, look?.[part], facing)]))

// The garment and priority tables of the host's text tables, which the game sets once they have loaded.
let garmentLayers
let priorityTable
export const useGarmentLayers = layers => { garmentLayers = layers }
export const useLayerPriority = table => { priorityTable = table }

// States that play once, fitted into their duration. Dying also plays once, but holds its last frame.
const passing = new Set(["attack", "hurt", "pick", "skill", "perform1", "perform2", "perform3", "perform4"])
// How long a player keeps the weapon drawn after a swing or a hit.
const readyMs = 3500

// Which armed attack action a weapon sprite has pictures for in direction 0 (some weapons swing with
// attack2, bows and a few others with attack3).
function armedAttack(weapon) {
  const drawn = action => weapon.act.actions[action * 8]?.frames.some(frame => frame.layers.some(layer => layer.sprIndex >= 0))
  return [playerActions.attack2, playerActions.attack3].find(drawn) ?? playerActions.attack
}

export class Actor {
  constructor({ id, kind, name = "", self = false, sheets = {}, cell, direction = 0, speed = defaultStepMs, sex }) {
    this.id = id
    this.kind = kind
    this.name = name
    this.self = self
    this.sheets = sheets
    this.direction = direction
    // Where the head looks while standing or sitting: 0 straight, 1 right, 2 left (the server's head_dir).
    this.headDir = 0
    this.speed = speed || defaultStepMs
    this.sex = sex
    this.cell = { ...cell }
    this.path = undefined
    this.pathStart = 0
    this.walkDist = 0
    this.state = "idle"
    this.stateSince = 0
    this.stateUntil = undefined
    this.attackSlice = undefined
    this.weaponKind = 0
    this.sitting = false
    this.dead = false
    this.fade = undefined
    this.speech = undefined
    this.spirits = { count: 0, kind: "spirit", element: 0 }
    this.opt1 = 0
    this.opt2 = 0
    this.option = 0
    this.buffs = new Set()
    this.bodyFlash = undefined
    this.sounds = []
    this.heard = undefined
  }

  teleport(cell, now) {
    this.cell = { ...cell }
    this.path = undefined
    this.stopPerformance()
    if (!this.dead) this.setState("idle", now)
  }

  setState(state, now) {
    if (this.state !== state) {
      this.state = state
      this.stateSince = now
    }
    this.stateUntil = undefined
  }

  // Root (Blade Stop) holds the pair facing each other in their fighting stance (a player's "ready", a
  // monster's standing pose), darkened while it lasts, and lets them go when it ends.
  lock(active, towards, now) {
    this.locked = active
    if (this.dead) return
    this.path = undefined
    if (active && towards) {
      const here = this.position(now)
      const facing = directionOf(Math.round(towards.x - here.x), Math.round(towards.y - here.y))
      if (facing !== undefined) this.direction = facing
    }
    this.sitting = false
    this.setState(active && this.kind === "player" ? "ready" : "idle", now)
  }

  // Plays `state` once over `duration` milliseconds, then stands again (a player in a fight stands ready).
  #play(state, now, duration) {
    this.state = state
    this.stateSince = now
    this.stateUntil = now + Math.max(120, duration)
  }

  // Official RO EF_PORTAL5 (Zen / Dangerous Soul Collect) golden-yellow translucent body flash:
  // 0..200ms at [1, 1, 0, 0.15], then smoothly fades back to [1, 1, 1, 1] over 200..800ms.
  flashBody(now = performance.now()) {
    this.bodyFlash = { start: now, hold: 200, duration: 800 }
  }

  // Shows the casting stance (ACTION.SKILL frame 0, hands raised channeling — exact RO onEntityCastSkill).
  cast(now, duration) {
    if (this.dead || this.kind !== "player" || !duration) return
    this.path = undefined
    this.sitting = false
    this.#play("cast", now, duration)
  }

  // Ends an interrupted cast immediately instead of holding the casting pose.
  cancelCast(now) {
    if (this.state === "cast") this.setState("idle", now)
  }

  // Sits down or stands up, as the server says. Sitting also ends a fighting stance still held. An actor that is a
  // step behind the server finishes its walk first and is shown sitting where it ends.
  sit(sitting, now) {
    this.sitting = sitting
    if (sitting && !this.path && !this.dead) this.setState("idle", now)
  }

  // Looks towards `cell` without leaving its own, and says whether it could. As in the original client, a cell one
  // eighth of a turn aside turns only the head, and asked for again the body; one farther round turns the body
  // until only that last eighth is left to the head. Straight ahead or behind has no side for the head to take, so
  // the body turns alone.
  lookTowards(cell, now) {
    const here = this.position(now)
    const facing = directionOf(Math.round(cell.x - here.x), Math.round(cell.y - here.y))
    if (this.dead || this.path || facing === undefined) return false
    const turn = (facing - this.direction + 8) % 8 // eighths of a turn clockwise, as sprite files number directions
    const [side, step] = turn < 4 ? [1, 1] : [2, -1]
    const headFirst = turn % 4 !== 0 && !((turn === 1 || turn === 7) && this.headDir === side)
    this.direction = headFirst ? (facing - step + 8) % 8 : facing
    this.headDir = headFirst ? side : 0
    return true
  }

  // Plays the release motion when a skill fires (ACTION.SKILL frames 0..N, then settles into READYFIGHT). Someone
  // sitting has cast nothing: rAthena takes no skill from them (clif_parse_skill_toid, pc_issit), but names whoever
  // receives Kyrie Eleison, Magnificat, Angelus or Gloria as its source too (clif_skill_nodamage(target, *target)
  // in src/map/skills/acolyte). Playing the motion for them stood them up on screen while they still sat.
  skillMotion(now, { skill, towards, duration = 560 } = {}) {
    if (this.dead || this.sitting || this.kind !== "player") return
    if (towards) {
      const here = this.position(now)
      const facing = directionOf(Math.round(towards.x - here.x), Math.round(towards.y - here.y))
      if (facing !== undefined) this.direction = facing
    }
    if (skill && idleActionSkills.has(skill)) return
    if (this.path || this.state === "attack") return
    if (skill && pickupActionSkills.has(skill)) {
      this.#play("pick", now, duration)
      return
    }
    this.#play("skill", now, duration)
  }

  // A pet's performance (1 to 3, or 4 for its special one), played once at its sprite's own pace. A sprite
  // without that action, or a pet on the move, does nothing.
  petPerform(value, now) {
    if (this.dead || this.kind !== "pet" || this.path) return
    const action = this.sheets.body?.act.actions[(creatureActions[`perform${value}`] ?? -1) * 8]
    if (!action?.frames.length) return
    this.#play(`perform${value}`, now, action.frames.length * (action.interval || 150))
  }

  startPerformance(now) {
    if (this.dead || this.kind !== "player" || this.performanceSince !== undefined) return
    this.performanceSince = now
    if (!this.path && !this.sitting) this.setState("idle", now)
  }

  stopPerformance() {
    this.performanceSince = undefined
  }

  // What follows a finished action: players stay ready (lively 6-frame fighting stance) for a while after fighting/casting.
  #settle(now) {
    this.attackSlice = undefined
    this.sonicBlow = undefined
    if (this.kind === "player" && (this.state === "attack" || this.state === "hurt" || this.state === "cast" || this.state === "skill")) {
      this.state = "ready"
      this.stateSince = now
      this.stateUntil = now + readyMs
    } else {
      this.setState("idle", now)
    }
  }

  // Swings at the cell `towards`. Applies Monk/Champion combo frame slices when applicable and plays at crisp
  // RO swing timing rather than stretching every frame linearly across a slow attackMotion.
  attack(towards, now, motion, skill) {
    if (this.dead) return
    const here = this.position(now)
    this.path = undefined
    const facing = towards && directionOf(Math.round(towards.x - here.x), Math.round(towards.y - here.y))
    if (facing !== undefined) this.direction = facing
    this.sitting = false
    this.sonicBlow = undefined
    if (this.kind === "player" && skill && !attackActionSkills.has(skill)) {
      this.attackSlice = undefined
      if (!idleActionSkills.has(skill)) this.#play(pickupActionSkills.has(skill) ? "pick" : "skill", now, Math.min(motion || 520, 580))
      return
    }
    this.attackSlice = this.kind === "player" ? attackSliceFor(this.look?.job, this.weaponKind, skill) : undefined
    if (this.kind === "player" && skill === 136) {
      const action = this.sheets.weapon ? armedAttack(this.sheets.weapon) : playerActions.attack
      const frameCount = this.sheets.body?.act.actions[action * 8 + this.direction]?.frames.length || 5
      const opening = Math.max(120, Math.min(480, motion || 480))
      const followUp = frameCount * 30
      this.sonicBlow = { opening, followUp }
      this.#play("attack", now, opening + 7 * followUp)
      return
    }
    this.#play("attack", now, motion || 480)
  }

  // Flinches, unless the actor is busy walking or swinging.
  hurt(now, motion) {
    if (this.dead || this.path || this.state === "attack" || this.state === "cast") return
    this.#play("hurt", now, Math.min(motion || 300, 480))
  }

  pickUp(now) {
    if (this.dead || this.path) return
    this.#play("pick", now, 400)
  }

  // Falls down and stays down. `now` may lie in the past for an actor that was already dead when seen.
  die(now) {
    this.path = undefined
    this.stopPerformance()
    this.dead = true
    this.sitting = false
    this.state = "die"
    this.stateSince = now
    this.stateUntil = undefined
  }

  revive(now) {
    if (!this.dead) return
    this.dead = false
    this.fade = undefined
    this.setState("idle", now)
  }

  // Starts walking along `path` (an array of cells beginning at the current cell). `firstMs` sets how
  // long the first stretch takes, whatever its length (see followWalk).
  walk(path, now, { firstMs } = {}) {
    if (this.dead) return
    const steps = path?.filter((step, index) => index === 0 || !sameCell(step, path[index - 1]))
    if (!steps?.length) return
    this.cell = { ...steps[0] }
    if (steps.length === 1) {
      this.path = undefined
      this.setState("idle", now)
      return
    }
    this.sitting = false
    this.headDir = 0
    this.path = steps.map(step => ({ ...step }))
    this.pathStart = now
    this.walkStartDist = this.walkDist
    this.walkLengths = [0]
    this.segments = []
    let total = 0
    for (let i = 1; i < steps.length; i++) {
      const dx = steps[i].x - steps[i - 1].x
      const dy = steps[i].y - steps[i - 1].y
      total += i === 1 && firstMs !== undefined ? firstMs : this.speed * stepCost(dx, dy)
      this.segments.push(total)
      this.walkLengths.push(this.walkLengths.at(-1) + Math.hypot(dx, dy))
    }
    this.setState("walk", now)
  }

  // The server says the actor walks from `from` to `to`; `findRoute` gives the cells it walks through
  // (the server's own route, see pathfinding.mjs). The actor on screen is usually a little short of
  // `from`, because it hears of every step a moment late. It joins the route at the route's next cell and
  // is given exactly the time the server takes to get there, so the two come together without the actor
  // jumping or walking back. Only when it is far from where the server has it is it put there outright.
  followWalk(from, to, now, findRoute) {
    const current = this.position(now)
    const route = findRoute(from, to) ?? [from, to]
    const apart = Math.hypot(current.x - from.x, current.y - from.y)
    if (apart > correctionRadius || apart < 0.02) return this.walk(route, now)
    if (route.length < 2) return this.walk([current, to], now)
    const next = route[1]
    this.walk([current, ...route.slice(1)], now, { firstMs: this.speed * stepCost(next.x - from.x, next.y - from.y) })
  }

  stopAt(cell, now) {
    const current = this.position(now)
    const distance = Math.hypot(current.x - cell.x, current.y - cell.y)
    if (distance > 0 && distance <= 2.5 && !this.dead) this.walk([current, cell], now)
    else this.teleport(cell, now)
  }

  // Rapid straight-line dash for Body Relocation (Snap) and similar instant-relocation skills.
  dashTo(cell, now, duration = 110) {
    if (this.dead) return
    const current = this.position(now)
    const dx = cell.x - current.x
    const dy = cell.y - current.y
    const facing = directionOf(dx, dy)
    if (facing !== undefined) this.direction = facing
    if (Math.hypot(dx, dy) < 0.05) return this.teleport(cell, now)
    this.sitting = false
    this.headDir = 0
    this.cell = { ...current }
    this.path = [{ ...current }, { x: cell.x, y: cell.y }]
    this.pathStart = now
    this.segments = [duration]
    this.walkStartDist = this.walkDist
    this.walkLengths = [0, Math.hypot(dx, dy)]
    this.setState("walk", now)
  }

  // Current fractional cell position; finishes the walk when the path is used up.
  position(now) {
    if (this.stateUntil !== undefined && now >= this.stateUntil && this.state !== "die") this.#settle(now)
    if (!this.path) return this.cell
    const elapsed = Math.max(0, now - this.pathStart)
    const last = this.segments.at(-1)
    if (elapsed >= last) {
      this.walkDist = this.walkStartDist + this.walkLengths.at(-1)
      this.cell = { ...this.path.at(-1) }
      this.path = undefined
      this.setState("idle", now)
      return this.cell
    }
    const index = this.segments.findIndex(end => elapsed < end)
    const start = index === 0 ? 0 : this.segments[index - 1]
    const ratio = (elapsed - start) / (this.segments[index] - start)
    const from = this.path[index]
    const to = this.path[index + 1]
    const facing = directionOf(to.x - from.x, to.y - from.y)
    if (facing !== undefined) this.direction = facing
    const nextX = from.x + (to.x - from.x) * ratio
    const nextY = from.y + (to.y - from.y) * ratio
    // Derive stride from path progress, not how often labels, input or rendering sample position.
    this.walkDist = this.walkStartDist + this.walkLengths[index]
      + (this.walkLengths[index + 1] - this.walkLengths[index]) * ratio
    this.cell = { x: nextX, y: nextY }
    return this.cell
  }

  // The action this actor shows right now, by name.
  get action() {
    if (this.dead) return "die"
    if (this.sitting && this.state === "idle") return "sit"
    if (this.performanceSince !== undefined && (this.state === "idle" || this.state === "ready")) return "perform"
    return this.state
  }

  // How long the death animation takes, so the scene knows when a monster's body may fade.
  dieDuration() {
    const act = this.sheets.body?.act.actions[(actionsFor(this.kind).die ?? 0) * 8]
    return act ? act.frames.length * (act.interval || 150) : 600
  }

  // Which frame of an action shows now, and how many times a looping action has started over (`lap`).
  #frameAt(act, now) {
    const count = act.frames.length
    const elapsed = Math.max(0, now - this.stateSince)
    const baseInterval = act.interval || 150
    if (this.dead) {
      return { index: Math.min(count - 1, Math.floor(elapsed / baseInterval)), lap: 0 }
    }
    if (this.state === "cast") {
      // Official RO casting holds frame 0 of ACTION.SKILL (hands-raised channeling pose) until release.
      return { index: 0, lap: 0 }
    }
    if (this.action === "perform") {
      const frame = Math.floor(Math.max(0, now - this.performanceSince) / 250)
      return { index: (1 + frame % 3) % count, lap: Math.floor(frame / 3) }
    }
    if (this.state === "attack" && this.sonicBlow) {
      const { opening, followUp } = this.sonicBlow
      if (elapsed < opening) return { index: Math.min(count - 1, Math.floor(elapsed / Math.min(baseInterval, opening / count))), lap: 0 }
      const elapsedFollowUp = elapsed - opening
      return { index: Math.min(count - 1, Math.floor((elapsedFollowUp % followUp) / 30)), lap: Math.min(7, 1 + Math.floor(elapsedFollowUp / followUp)) }
    }
    if (passing.has(this.state) && this.stateUntil !== undefined) {
      const duration = Math.max(1, this.stateUntil - this.stateSince)
      const start = this.state === "attack" && this.attackSlice && this.attackSlice.frame < count ? this.attackSlice.frame : 0
      const span = this.state === "attack" && this.attackSlice
        ? Math.max(1, Math.min(this.attackSlice.length, count - start))
        : count
      // Play at authentic ACT cadence (sped up for high ASPD when duration < span * baseInterval), holding the
      // follow-through frame rather than dragging a slow swing into sluggish slow-motion.
      const frameStep = Math.max(24, Math.min(baseInterval, duration / span))
      const offset = Math.min(span - 1, Math.floor(elapsed / frameStep))
      return { index: start + offset, lap: 0 }
    }
    // The few frames of standing still and of sitting are head poses, not an animation: straight, right, left
    // (the original client picks the body's frame by head_dir as well, so the shoulders follow the head).
    if ((this.state === "idle" && count <= 3) || this.action === "sit") return { index: this.#headPose(count), lap: 0 }
    if (this.state === "walk") {
      // Continuous distance-driven walk cycle (matches RO client): feet stay locked to ground distance
      // and never reset to frame 0 on repeated clicks or path updates.
      const phase = (this.walkDist * walkDistToMotion) / Math.max(24, baseInterval)
      const frames = Math.floor(phase)
      return { index: frames % count, lap: Math.floor(frames / count) }
    }
    const frames = Math.floor(elapsed / baseInterval)
    return { index: frames % count, lap: Math.floor(frames / count) }
  }

  // The frame of a 3-frame standing or sitting pose that shows the head's direction; a monster has none.
  #headPose(count) {
    return this.kind === "player" && count === 3 ? this.headDir : 0
  }

  // Picks the frame of an attached sprite part (`head`, headgear, `weapon`, `shield`, `robe`).
  // In RO, IDLE and SIT actions on head/headgear ACT files pack 3 head-direction (doridori: straight,
  // right, left) segments back-to-back (e.g. 24 frames = 8 straight + 8 right + 8 left, 3 frames = 1 each).
  // Slicing to `floor(count / 3)` keeps animated headgears flapping in place without turning sideways.
  #partFrame(part, sheet, actionIndex, shown, bodyFrameIndex, bodyCount, now, frozen) {
    const exact = sheet.act.actions[actionIndex]
    const act = exact ?? sheet.act.actions[shown] ?? sheet.act.actions[0]
    if (!act?.frames.length) return undefined
    if (frozen) return act.frames[0]
    const count = act.frames.length
    const isHeadgear = part === "headTop" || part === "headMid" || part === "headBottom"
    const isRobe = part === "robe"
    const hasDoridori = (isHeadgear || part === "head") && (!exact || this.action === "idle" || this.action === "sit")
    const usableCount = hasDoridori && count >= 3 ? Math.floor(count / 3) : count
    if (isHeadgear && !this.dead && usableCount > 1 && (this.action === "idle" || this.action === "sit" || usableCount !== bodyCount || !exact)) {
      const interval = act.interval || 150
      const segment = hasDoridori && count >= 3 && this.kind === "player" ? this.headDir * usableCount : 0
      return act.frames[segment + Math.floor(Math.max(0, now) / interval) % usableCount]
    }
    if (isRobe && !this.dead && count > 3 && (this.action === "idle" || this.action === "sit" || count !== bodyCount || !exact)) {
      const interval = act.interval || 150
      return act.frames[Math.floor(Math.max(0, now) / interval) % count]
    }
    if (hasDoridori && usableCount <= 1) return act.frames[this.action === "idle" || this.action === "sit" ? this.#headPose(count) : 0]
    // An 8-action static attachment falling back to its idle directional pose uses frame 0 (facing straight).
    if (!exact && count <= 3) return act.frames[0]
    if (usableCount === bodyCount) return act.frames[bodyFrameIndex]
    if (this.action === "sit" || (this.state === "idle" && usableCount <= 3)) return act.frames[0]
    if (this.dead || this.state === "cast" || passing.has(this.state)) {
      return act.frames[Math.min(usableCount - 1, Math.floor((bodyFrameIndex * usableCount) / Math.max(1, bodyCount)))]
    }
    return act.frames[bodyFrameIndex % usableCount]
  }

  // Animation frames name the sounds that go with them (a Poring's bounce, a wolf's howl). Collects the
  // ones of every frame shown since the last call, each once, whichever way the sprite is turned.
  #noteSounds(sheet, act, action, now) {
    const { index, lap } = this.#frameAt(act, now)
    const last = this.heard
    this.heard = { action, since: this.stateSince, lap, index }
    // Nothing for the frame an actor is first seen in, nor for one that was already lying dead.
    if (!last || this.stateSince === -Infinity) return
    const sameRun = last.action === action && last.since === this.stateSince && last.lap === lap
    if (sameRun && last.index === index) return
    const first = sameRun && index > last.index ? last.index + 1 : 0
    for (let frame = first; frame <= index; frame++) {
      const name = sheet.act.events[act.frames[frame].eventId]
      if (name && /[.]wav$/i.test(name)) this.sounds.push(name)
    }
  }

  // The sounds of the frames shown since the last call.
  takeSounds() {
    return this.sounds.length ? this.sounds.splice(0) : this.sounds
  }

  // Camera-facing quads for every sprite layer of this actor.
  quads(camera, heightAt, now, costume) {
    // Measure the underlying job once, even if the actor first appears already dressed.
    // Picking and ground rings must keep the same bounds after changing outfits.
    const replaced = costume?.base === "outfit"
    if (replaced && this.measuredSheets !== this.sheets && !this.dead) this.quads(camera, heightAt, now)
    const body = this.sheets.body
    const bodyOpacity = this.opacity(now)
    if (!body || bodyOpacity <= 0) return []
    const position = this.position(now)
    const ground = heightAt(position.x, position.y)
    // Lift sprites +0.2 cells above the tile floor (matches RO SPRITE_LIFT) so feet sit cleanly on their shadow.
    const origin = [position.x + 0.5, ground + spriteLift, -(position.y + 0.5)]
    const turn = Math.round((camera.yaw * 4) / Math.PI)
    const shown = (this.direction + turn + 16) % 8
    const set = actionsFor(this.kind)
    const frozen = this.opt1 === 1 || this.opt1 === 2
    let action = frozen && this.kind === "player" ? 7 : set[this.action] ?? set.idle
    if (!frozen && this.action === "attack" && this.sheets.weapon) {
      if (this.armedFor !== this.sheets.weapon) this.armedAttack = armedAttack(this.armedFor = this.sheets.weapon)
      action = this.armedAttack
    }
    const actionIndex = action * 8 + shown
    const bodyAct = body.act.actions[actionIndex] ?? body.act.actions[shown] ?? body.act.actions[0]
    if (!bodyAct?.frames.length) return []
    const bodyFrameIndex = frozen ? 0 : this.#frameAt(bodyAct, now).index
    const bodyFrame = bodyAct.frames[bodyFrameIndex]
    if (!bodyFrame) return []
    if (body.act.events.length && this.action !== "perform") this.#noteSounds(body, bodyAct, action, now)
    const outfit = replaced && outfitPose(this.action, bodyFrameIndex, bodyAct.frames.length, shown)
    const headFrame = this.sheets.head && this.#partFrame("head", this.sheets.head, actionIndex, shown, bodyFrameIndex, bodyAct.frames.length, now, frozen)
    const bodyAnchor = outfit ? outfitAnchor(outfit, headFrame) : bodyFrame.anchors?.[0]
    const quads = []
    // Keep name tags above hats without widening the selectable area or the ground ring.
    this.costumeTop = 0
    let figure = 0 // the body's and head's quads, which the name tag and hit box are measured from
    const cart = this.#cartQuads(position, heightAt, camera, shown)
    // The cart trails behind the merchant: hidden by the body when they face the camera, in front of it
    // when they walk away.
    if (!facingAway(shown)) quads.push(...cart)
    const robeOnTop = this.sheets.robe && this.look
      ? garmentOnTop(garmentLayers, { robe: this.look.robe, sex: this.look.sex ?? this.sex, job: this.look.job, act: actionIndex, frame: bodyFrameIndex })
      : undefined
    for (const part of costumeOrder(layerOrder(shown, robeOnTop ?? facingAway(shown), lookPriority(priorityTable, this.look, shown)), costume, shown)) {
      if (typeof part !== "string") {
        if (outfit && outfit.column === 15 && part.slot === "crown") continue
        const anchor = part.slot === "crown" ? crownAnchor(bodyAnchor, headFrame) : bodyAnchor
        const layer = costumeLayer(part, anchor, shown, frozen ? 0 : now, bodyFrameIndex, bodyAct.frames.length, outfit)
        const quad = layerQuad(part.sheet, layer, origin, camera)
        if (quad) {
          quads.push(quad)
          this.costumeTop = Math.max(this.costumeTop, quad.top)
        }
        continue
      }
      const sheet = this.sheets[part]
      if (!sheet) continue
      const frame = part === "body" ? bodyFrame : part === "head" ? headFrame : this.#partFrame(part, sheet, actionIndex, shown, bodyFrameIndex, bodyAct.frames.length, now, frozen)
      if (!frame) continue
      // Everything worn hangs off the body's attachment point, the head and headgear in particular.
      const anchor = frame.anchors?.[0]
      const offset = part !== "body" && bodyAnchor && anchor ? [bodyAnchor.x - anchor.x, bodyAnchor.y - anchor.y] : [0, 0]
      for (const layer of frame.layers) {
        if (layer.sprIndex < 0) continue
        const quad = layerQuad(sheet, layer, origin, camera, offset)
        if (!quad) continue
        quads.push(quad)
        if (part === "body" || part === "head") {
          figure++
          if (replaced) this.costumeTop = Math.max(this.costumeTop, quad.top)
        }
      }
    }
    if (facingAway(shown)) quads.push(...cart)
    // The name tag should stay level while the animation bobs up and down.
    if (figure && !replaced && this.measuredSheets !== this.sheets && !this.dead) {
      const measured = quads.filter(quad => quad.sheet === body || quad.sheet === this.sheets.head)
      this.spriteTop = Math.max(0, ...measured.map(quad => quad.top))
      this.spriteReach = Math.max(0, ...measured.map(quad => quad.reach))
      // Samurai Specter's ACT includes faint wisps high above its helmet. Keep them in the
      // selection bounds but anchor monster bars to the solid figure when one is present.
      if (this.kind === "monster") {
        const top = Math.max(0, ...measured.filter(quad => quad.color[3] >= 0.5).map(quad => quad.top))
        this.monsterLabelOffset = top ? top - this.spriteTop : 0
      }
      this.measuredSheets = this.sheets
    }
    let opacity = bodyOpacity
    let tint = this.concealed && this.intravision ? [0, 0, 0] : this.#statusTint(now)
    if (this.bodyFlash) {
      const age = now - this.bodyFlash.start
      if (age >= this.bodyFlash.duration) {
        this.bodyFlash = undefined
      } else if (age >= 0) {
        const p = age < this.bodyFlash.hold ? 0 : (age - this.bodyFlash.hold) / (this.bodyFlash.duration - this.bodyFlash.hold)
        const flashTint = [1, 1, p]
        const flashAlpha = 0.15 + 0.85 * p
        tint = tint ? [tint[0] * flashTint[0], tint[1] * flashTint[1], tint[2] * flashTint[2]] : flashTint
        opacity *= flashAlpha
      }
    }
    if (opacity < 1 || tint) {
      for (const quad of quads) {
        if (tint) {
          quad.color[0] *= tint[0]
          quad.color[1] *= tint[1]
          quad.color[2] *= tint[2]
        }
        if (opacity < 1) quad.color[3] *= opacity
      }
    }
    return quads
  }

  // The pushed cart's quads. The cart stands one cell behind the merchant, opposite the way they face, and
  // faces the same way. Its act has one action per direction, whose frames turn the wheels: they turn with
  // the ground walked, as the body's steps do, and rest on the first frame when the merchant stands.
  #cartQuads(position, heightAt, camera, shown) {
    const sheet = this.cart ? this.cartSheet : undefined
    if (!sheet || this.dead) return []
    // The sprite direction (0 south, counted clockwise from above) as an angle on the map, north being +y.
    const angle = ((6 - this.direction) * Math.PI) / 4
    const x = position.x - Math.cos(angle) * cartTrail
    const y = position.y - Math.sin(angle) * cartTrail
    const origin = [x + 0.5, heightAt(x, y) + spriteLift, -(y + 0.5)]
    const act = sheet.act.actions[shown] ?? sheet.act.actions[0]
    if (!act?.frames.length) return []
    const rolling = this.state === "walk"
      ? Math.floor((this.walkDist * walkDistToMotion) / Math.max(24, act.interval || 150)) % act.frames.length
      : 0
    const quads = []
    for (const layer of act.frames[rolling].layers) {
      if (layer.sprIndex < 0) continue
      const quad = layerQuad(sheet, layer, origin, camera, [0, 0])
      if (quad) quads.push(quad)
    }
    return quads
  }

  // Visual colour tint for active status conditions (Frozen, Stone Curse, Poison, Curse, Blind, Bleeding, Fury, Berserk, Steel Body).
  #statusTint(now) {
    // Frozen, Stone Curse and Curse as footage of the official Thai Ragnarok Classic server shows them, matched by eye
    // (youtube.com/watch?v=lcWTrPN9_Lc): deep blue at 4:08, nearly black at 6:38, bright red at 3:26.
    if (this.opt1 === 2) return [0.25, 0.42, 1.05] // Frozen
    if (this.opt1 === 1 || this.opt1 === 6) return [0.3, 0.29, 0.28] // Stone Curse / Petrifying
    if (this.opt1 === 7) return [1.28, 0.72, 0.52] // Burning
    if (this.locked) return [0.45, 0.45, 0.5] // Root (Blade Stop)
    if (this.opt2 & 0x0002) return [1.1, 0.25, 0.2] // Curse (OPT2_CURSE = 0x0002)
    if (this.opt2 & 0x0081) return [0.76, 0.54, 1.04] // Poison / Deadly Poison (0x0001 | 0x0080)
    if (this.opt2 & 0x0040) return [1.14, 0.62, 0.62] // Bleeding (0x0040)
    if (this.buffs.has(107)) {
      const pulse = 0.08 * Math.sin(now * 0.008)
      return [1.32 + pulse, 0.65, 0.62] // Berserk / Frenzy
    }
    if (this.buffs.has(86)) {
      const pulse = 0.08 * Math.sin(now * 0.007)
      return [1.26 + pulse, 0.82, 0.68] // Critical Explosion / Fury
    }
    if (this.buffs.has(87)) return [1.1, 1.12, 1.24] // Steel Body
    if (this.buffs.has(31)) return [0.5, 0.52, 0.62] // Energy Coat (EFST_ENERGYCOAT): classic darker sprite tint
    if (this.opt2 & 0x0010) return [0.72, 0.74, 0.82] // Blind (0x0010)
    return undefined
  }

  // Hiding, Cloaking and Chase Walk (rAthena's OPTION_HIDE, OPTION_CLOAK, OPTION_CHASEWALK) and the other
  // invisible states. As in the game, nobody else sees a concealed character or monster: it is not drawn,
  // has no name and cannot be clicked (the server would refuse any attack on it anyway) until Ruwach, Sight
  // or a hit brings it out. Only the player sees themselves, faintly.
  get concealed() {
    return (this.option & concealingOptions) !== 0
  }

  opacity(now) {
    const cloaked = this.option & invisibleOption ? 0 : this.concealed ? (this.intravision ? 1 : this.self ? 0.42 : 0) : 1
    if (!this.fade) return cloaked
    return cloaked * Math.min(1, Math.max(0, 1 - (now - this.fade.start) / this.fade.duration))
  }

  anchorPoint(heightAt, now) {
    const position = this.position(now)
    return [position.x + 0.5, heightAt(position.x, position.y), -(position.y + 0.5)]
  }

  // Project the top of the actual billboard for labels and hit targets.
  headPoint(camera, heightAt, now, gap = 0) {
    const lift = (this.spriteTop || 60 * spritePixelSize) + gap
    return this.anchorPoint(heightAt, now).map((value, axis) => value + camera.view[axis * 4 + 1] * lift)
  }
}
