import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { aimOf, approachCell, cellDistance, createControls } from "../controls.mjs"
import { decodeMapPacket } from "../map-events.mjs"
import { PacketStream, act, craftArrows, homunAttack, homunFollow, homunMenu, homunMove, lengths, pickUpItem, requestAction, restart, useSkillAt, useSkillOn } from "../protocol.mjs"
import { Actor, actionsFor } from "../render/actor.mjs"
import { Scene } from "../render/scene.mjs"
import { GameState } from "../state.mjs"

// A real fight recorded from rAthena (PACKETVER 20220406): a Novice kills two Porings, the second one
// drops a Jellopy, the Novice picks it up and is then refused when it tries to sit down.
const capture = new Uint8Array(readFileSync(new URL("./fixtures/combat.bin", import.meta.url)))
const events = [...new PacketStream(lengths.map).push(capture)].map(frame => decodeMapPacket(frame.id, frame.bytes))
const of = type => events.filter(event => event?.type === type)
const player = of("attack")[0].source
const [firstPoring, secondPoring] = [...new Set(of("vanish").map(event => event.id))]

test("every packet of a recorded fight is understood", () => {
  assert.equal(events.length, 40)
  assert.ok(events.every(Boolean))
})

test("blows carry who hit whom, for how much and how long each animation lasts", () => {
  const dealt = of("attack").filter(event => event.source === player)
  const taken = of("attack").filter(event => event.target === player)
  assert.deepEqual(dealt[0], {
    type: "attack", source: player, target: firstPoring, attackMotion: 590, damageMotion: 480, damage: 12, hits: 1,
    critical: false, lucky: false,
  })
  assert.ok(dealt.some(event => event.damage === 0), "the recording includes a miss")
  assert.ok(taken.length > 0 && taken.every(event => event.source === firstPoring || event.source === secondPoring))
  assert.deepEqual(of("health").filter(event => event.id === firstPoring).map(event => event.hp), [43, 31, 19, 7, 0])
  assert.ok(of("health").every(event => event.maxHp === 55))
})

test("the server says when the target is out of reach, and where both stand", () => {
  assert.deepEqual(of("attackOutOfRange")[0], {
    type: "attackOutOfRange", target: firstPoring, targetPosition: { x: 156, y: 183 }, position: { x: 155, y: 185 }, range: 1,
  })
})

test("a kill is a disappearance with the reason 'died', followed by experience and a level", () => {
  assert.deepEqual(of("vanish"), [{ type: "vanish", id: firstPoring, reason: 1 }, { type: "vanish", id: secondPoring, reason: 1 }])
  assert.deepEqual(of("levelUp")[0], { type: "levelUp", id: player, job: true })
  assert.deepEqual(of("experience").slice(0, 2).map(event => [event.amount, event.kind]), [[150, 1], [40, 2]])
})

test("a drop is placed on its cell, and picking it up reports the item, the gesture and the empty ground", () => {
  const [drop] = of("groundItem")
  assert.deepEqual(drop, { type: "groundItem", id: drop.id, item: 909, identified: true, x: 154, y: 183, offsetX: 12, offsetY: 6, count: 1 })
  assert.equal(of("itemAdded")[0].item.id, 909)
  assert.deepEqual(of("pickUp"), [{ type: "pickUp", id: player, item: drop.id }])
  assert.deepEqual(of("groundItemGone"), [{ type: "groundItemGone", id: drop.id }])
})

test("a Novice without Basic Skill 3 is told why it cannot sit", () => {
  assert.deepEqual(of("skillFailed"), [{ type: "skillFailed", skill: 1, detail: 2, cause: 0 }])
})

const packet = (id, size, fill) => {
  const bytes = new Uint8Array(size)
  const data = new DataView(bytes.buffer)
  data.setUint16(0, id, true)
  fill(data, bytes)
  return decodeMapPacket(id, bytes)
}

test("poison creation reports separate success and failure effects", () => {
  for (const [result, effect] of [[5, 305], [6, 306]]) {
    assert.deepEqual(packet(0x019b, 10, data => {
      data.setUint32(2, 42, true)
      data.setUint32(6, result, true)
    }), { type: "specialEffect", id: 42, effect })
  }
})

// Use the real Scene and Effects, with the browser surfaces replaced by no-op drawing targets.
function skillScene(t) {
  const noOp = () => {}
  const gradient = { addColorStop: noOp }
  const context = new Proxy({
    createRadialGradient: () => gradient, createLinearGradient: () => gradient,
    getImageData: () => ({ data: new Uint8Array(4) }),
  }, { get: (target, key) => target[key] ?? noOp })
  globalThis.OffscreenCanvas = class {
    getContext() { return context }
  }
  globalThis.document = {
    createElement: () => ({ append: noOp, prepend: noOp, remove: noOp, querySelector: () => undefined }),
  }
  t.after(() => {
    delete globalThis.OffscreenCanvas
    delete globalThis.document
  })
  const gl = new Proxy({
    getShaderParameter: () => true,
    getProgramParameter: (_, flag) => flag === 1,
    LINK_STATUS: 1,
    ACTIVE_UNIFORMS: 2,
    createTexture: () => ({}),
  }, { get: (target, key) => target[key] ?? noOp })
  const assets = { image: async () => ({ width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 255]) }), bytes: async () => undefined }
  const scene = new Scene({ getContext: () => gl, addEventListener: noOp }, assets, { weaponKind: () => 0 }, document.createElement("div"))
  scene.map = "skills"
  scene.selfId = 1
  scene.camera.update(0)
  for (const id of [1, 2]) scene.actors.set(id, new Actor({ id, kind: "player", self: id === 1, cell: { x: id, y: 1 } }))
  const sounds = []
  scene.audio = { unlocked: true, play: filename => sounds.push(filename) }
  return { scene, sounds }
}

test("performance and reveal effects follow server unit and option lifetimes", t => {
  const { scene, sounds } = skillScene(t)
  const performer = scene.actors.get(1)
  for (const id of [11, 12]) scene.handle({ type: "skillUnit", id, creator: 1, unit: 0xaf, x: id - 10, y: 1, visible: true }, 100)
  assert.equal(performer.action, "perform")
  assert.equal(sounds.length, 0, "the cells do not play music")
  scene.handle({ type: "skillEffect", skill: 330, source: 1, target: 1, ok: true }, 101)
  scene.handle({ type: "groundSkill", skill: 330, source: 1, x: 1, y: 1 }, 102)
  assert.equal(sounds.length, 1, "one cast plays one track even with both packet forms")
  scene.handle({ type: "skillUnitGone", id: 11 }, 900)
  assert.equal(performer.action, "perform")
  scene.handle({ type: "skillUnitGone", id: 12 }, 1000)
  assert.equal(performer.action, "idle")
  assert.equal(scene.effects.quads(scene.camera, 1001).length, 0)

  scene.handle({ type: "stateChange", id: 1, opt1: 0, opt2: 0, option: 0x2001 }, 2000)
  scene.handle({ type: "specialEffect", id: 1, effect: 22 }, 2001)
  scene.handle({ type: "stateChange", id: 1, opt1: 0, opt2: 1, option: 0x2001 }, 3000)
  assert.deepEqual(sounds.slice(1), ["effect/ef_sight.wav", "effect/ef_ruwach.wav"])
  assert.ok(scene.effects.quads(scene.camera, 3001).length > 0)
  scene.handle({ type: "stateChange", id: 1, opt1: 0, opt2: 0, option: 0 }, 3100)
  assert.equal(scene.effects.quads(scene.camera, 3101).length, 0)
})

test("an ailment shows the original client's picture over the head while it lasts, with its sound and no words", t => {
  const { scene, sounds } = skillScene(t)
  const pictures = () => scene.effects.playing.filter(effect => !effect.done).map(effect => effect.name)
  const ail = (opt1, opt2, at) => scene.handle({ type: "stateChange", id: 2, opt1, opt2, option: 0 }, at)
  ail(3, 0, 1000)
  assert.deepEqual([pictures(), sounds, scene.floaters.length], [["status:status-stun"], ["_stun.wav"], 0])
  ail(0, 0x0006, 2000)
  assert.deepEqual(pictures(), ["status:status-curse", "status:emotion:10"], "curse and silence together; the stars have gone")
  assert.deepEqual(sounds.slice(1), ["_curse.wav", "_silence.wav"])
  ail(4, 0x0006, 3000)
  assert.deepEqual([pictures().length, sounds.length], [3, 3], "sleep has no sound, and nothing already shown starts again")
  scene.handle({ type: "vanish", id: 2, reason: 1 }, 4000)
  assert.deepEqual(pictures(), [], "they end with the one who has them")
  assert.equal(scene.floaters.length, 0)
})

test("someone frozen stands in the install's ice, which breaks with its sound when the freeze ends", t => {
  const { scene, sounds } = skillScene(t)
  scene.actors.get(2).sheets = { body: { act: { actions: [], events: [] } } }
  const playing = () => scene.effects.playing.filter(effect => !effect.done).map(effect => effect.name)
  scene.handle({ type: "stateChange", id: 2, opt1: 2, opt2: 0, option: 0 }, 1000)
  assert.deepEqual([playing(), sounds], [["status:\uC5BC\uC74C\uB561"], []])
  scene.handle({ type: "stateChange", id: 2, opt1: 0, opt2: 0, option: 0 }, 2000)
  assert.deepEqual([playing(), sounds], [["sprite:\uC5BC\uC74C\uB561:1"], ["_frozen_explosion.wav"]])
})

test("the picture of an ailment hides with the one who has it", t => {
  const { scene } = skillScene(t)
  scene.handle({ type: "stateChange", id: 2, opt1: 3, opt2: 0, option: 0 }, 1000)
  const [stars] = scene.effects.playing
  assert.equal(stars.seen(), true)
  scene.actors.get(2).option = 0x0002
  assert.equal(stars.seen(), false)
})

test("someone sitting stays seated under a Priest's buffs, and sits down at the end of a walk", t => {
  const { scene } = skillScene(t)
  const self = scene.actors.get(1)
  scene.handle({ type: "posture", id: 1, sitting: true }, 100)
  // rAthena names whoever receives these as their source too: Angelus, Kyrie Eleison, Magnificat, Gloria.
  for (const skill of [33, 73, 74, 75]) {
    scene.handle({ type: "skillEffect", skill, source: 1, target: 1, ok: true }, 200)
    assert.equal(self.action, "sit", `skill ${skill}`)
  }
  scene.handle({ type: "posture", id: 1, sitting: false }, 300)
  assert.equal(self.action, "idle")
  scene.handle({ type: "skillEffect", skill: 73, source: 1, target: 1, ok: true }, 400)
  assert.equal(self.action, "skill", "standing, the motion plays as before")

  // The server stops a walk to sit (pc_setsit), a moment before the walk drawn here is over.
  const other = scene.actors.get(2)
  other.walk([{ x: 2, y: 1 }, { x: 3, y: 1 }], 1000)
  scene.handle({ type: "posture", id: 2, sitting: true }, 1050)
  other.position(1050)
  assert.equal(other.action, "walk")
  other.position(1000 + other.speed)
  assert.equal(other.action, "sit")

  // A fighting stance still held ends when its owner sits down.
  other.sitting = false
  other.attack({ x: 4, y: 1 }, 2000, 400)
  other.position(2450)
  assert.equal(other.action, "ready")
  scene.handle({ type: "posture", id: 2, sitting: true }, 2500)
  assert.equal(other.action, "sit")
})

test("Sanctuary uses one cast effect and keeps its field until the unit goes away", async t => {
  const { scene, sounds } = skillScene(t)
  scene.handle({ type: "groundSkill", skill: 70, source: 1, x: 1, y: 1 }, 100)
  scene.handle({ type: "skillUnit", id: 11, creator: 1, unit: 0x83, x: 1, y: 1, visible: true }, 101)
  assert.deepEqual(sounds, ["effect/priest_sanctuary.wav"])
  scene.effects.quads(scene.camera, 102)
  await new Promise(resolve => setImmediate(resolve)) // loaded field texture
  assert.equal(scene.effects.quads(scene.camera, 8000).length, 4)
  scene.handle({ type: "skillUnitGone", id: 11 }, 8001)
  assert.equal(scene.effects.quads(scene.camera, 8002).length, 0)
})

test("Arrow Shower is hit-driven and secondary victims do not release another bow shot", t => {
  const { scene } = skillScene(t)
  scene.handle({ type: "groundSkill", skill: 47, source: 1, x: 2, y: 1 }, 100)
  assert.equal(scene.effects.quads(scene.camera, 101).length, 0)
  const attack = { type: "attack", skill: 47, source: 1, target: 2, damage: 40, attackMotion: 320, hits: 1 }
  scene.handle({ ...attack, splash: true }, 102)
  assert.equal(scene.actors.get(1).action, "idle")
  assert.equal(scene.effects.quads(scene.camera, 500).length, 0)
  assert.equal(scene.effects.quads(scene.camera, 580).length, 9)
  scene.handle(attack, 800)
  assert.equal(scene.actors.get(1).action, "attack")
  assert.equal(scene.effects.quads(scene.camera, 970).length, 1)
})

test("a physical skill lands with the weapon's hit sound as well as its own, and a spell does not", t => {
  const { scene, sounds } = skillScene(t)
  // Mammonite (42) is Type: Weapon in rAthena's skill_db; Cold Bolt (14) is Type: Magic. The player holds a sword.
  scene.locale = { weaponKind: () => 2, skill: id => ({ id, physical: id === 42 || id === 136 }) }
  const land = (skill, at, hits = 1) => {
    scene.handle({ type: "attack", skill, source: 1, target: 2, damage: 40 * hits, attackMotion: 300, hits }, at)
    while (scene.later.length) for (const job of scene.later.splice(0)) job.run(job.at)
  }
  const clangs = () => sounds.filter(file => file === "_hit_sword.wav").length
  land(42, 100)
  assert.ok(sounds.includes("effect/merch_maemor.wav"), "Mammonite keeps its own sound")
  assert.ok(sounds.includes("_hit_sword.wav"), "and lands like the sword")
  sounds.length = 0
  land(14, 2000)
  assert.ok(!sounds.includes("_hit_sword.wav"), "Cold Bolt does not clang like the sword")
  // Each hit of a multi-hit blow is heard: Sonic Blow (136) lands 8, a Double Attack 2.
  sounds.length = 0
  land(136, 4000, 8)
  assert.equal(clangs(), 8, "Sonic Blow clangs once per hit")
  sounds.length = 0
  land(undefined, 6000, 2)
  assert.equal(clangs(), 2, "a Double Attack clangs twice")
})

test("a legacy trap look update stops its model and triggers Skid Trap once", t => {
  const { scene, sounds } = skillScene(t)
  scene.handle({ type: "skillUnit", id: 41, creator: 1, unit: 0x90, x: 2, y: 1, visible: true }, 100)
  assert.equal(scene.units.size, 1)
  assert.deepEqual(sounds, [])
  const update = packet(0x011f, 16, (data, bytes) => {
    data.setUint32(2, 41, true)
    data.setUint32(6, 1, true)
    data.setUint16(10, 2, true)
    data.setUint16(12, 1, true)
    bytes[14] = 0x8c
    bytes[15] = 1
  })
  scene.handle(update, 200)
  scene.handle(update, 201)
  assert.equal(scene.units.size, 0)
  assert.deepEqual(sounds, ["effect/hunter_skidtrap.wav"])
})

test("Remove Trap and Spring Trap send the selected trap ID, even when the skill flag says ground", t => {
  const oldDoc = globalThis.document, oldAdd = globalThis.addEventListener
  globalThis.document = { documentElement: { dataset: {} } }
  globalThis.addEventListener = () => {}
  t.after(() => { globalThis.document = oldDoc; globalThis.addEventListener = oldAdd })
  const handlers = new Map(), casts = []
  const canvas = { dataset: {}, addEventListener: (type, fn) => handlers.set(type, fn) }
  const scene = {
    selfCell: { x: 1, y: 1 }, map: "skills",
    pick: (_x, _y, options) => options.trapsOnly ? { kind: "trap", id: 30000 } : { kind: "cell", x: 2, y: 1 },
    trapCell: () => ({ x: 2, y: 1 }),
    setAim() {}, setHover() {}, setCursorCell() {}, setTarget() {},
  }
  const controls = createControls({
    canvas, scene, state: { self: { dead: false }, attackRange: 1 },
    session: { useSkill: (...args) => casts.push(args) },
  })
  for (const id of [124, 131]) {
    controls.aim({ id, kind: 32, level: 1, range: 4, name: "Trap skill" })
    handlers.get("click")({ clientX: 20, clientY: 10 })
  }
  assert.deepEqual(casts, [[124, 1, 30000], [131, 1, 30000]])
})

test("Arrow Crafting uses four byte material IDs, and Devotion replaces its active links", t => {
  assert.deepEqual(packet(0x01ad, 12, data => {
    data.setUint16(2, 12, true)
    data.setUint32(4, 909, true)
    data.setUint32(8, 95000, true)
  }), { type: "arrowMaterials", items: [909, 95000] })
  assert.equal(new DataView(craftArrows(95000).buffer).getUint32(2, true), 95000)
  const { scene } = skillScene(t)
  const devotion = target => packet(0x01cf, 28, data => {
    data.setUint32(2, 1, true)
    data.setUint32(6, target, true)
    data.setUint16(26, 7, true)
  })
  const draw = now => scene.effects.devotionQuads(scene.devotions, scene.actors, scene.heightAt, scene.camera, now)
  scene.handle(devotion(2), 100)
  assert.equal(draw(100).length, 1)
  scene.handle(devotion(0), 200)
  assert.equal(draw(200).length, 0)
})

test("the action packet also reports critical hits, lucky dodges, sitting and standing", () => {
  const blow = kind => packet(0x08c8, 34, (data, bytes) => {
    data.setUint32(2, 7, true)
    data.setUint32(6, 9, true)
    data.setInt32(22, 30, true)
    data.setUint16(27, 2, true)
    bytes[29] = kind
    data.setInt32(30, 12, true)
  })
  assert.deepEqual([blow(10).critical, blow(10).damage, blow(10).hits], [true, 42, 2])
  assert.equal(blow(11).lucky, true)
  assert.deepEqual(blow(2), { type: "posture", id: 7, sitting: true })
  assert.deepEqual(blow(3), { type: "posture", id: 7, sitting: false })
})

test("casting, skill damage, healing and recovery are decoded", () => {
  assert.deepEqual(packet(0x0b1a, 29, data => {
    data.setUint32(2, 7, true)
    data.setUint32(6, 9, true)
    data.setUint16(14, 19, true)
    data.setUint32(16, 4, true)
    data.setUint32(20, 1400, true)
  }), { type: "cast", source: 7, target: 9, x: 0, y: 0, skill: 19, element: 4, duration: 1400 })
  const bolt = packet(0x01de, 33, data => {
    data.setUint16(2, 19, true)
    data.setUint32(4, 7, true)
    data.setUint32(8, 9, true)
    data.setInt32(16, 500, true)
    data.setInt32(24, 321, true)
    data.setUint16(30, 3, true)
  })
  assert.deepEqual([bolt.type, bolt.skill, bolt.source, bolt.target, bolt.damage, bolt.hits], ["attack", 19, 7, 9, 321, 3])
  assert.deepEqual(packet(0x09cb, 17, (data, bytes) => {
    data.setUint16(2, 28, true)
    data.setInt32(4, 88, true)
    data.setUint32(8, 9, true)
    data.setUint32(12, 7, true)
    bytes[16] = 1
  }), { type: "skillEffect", skill: 28, amount: 88, target: 9, source: 7, ok: true })
  assert.deepEqual(packet(0x0a27, 8, data => { data.setUint16(2, 7, true); data.setInt32(4, 15, true) }), { type: "recovery", stat: "sp", amount: 15 })
  assert.deepEqual(packet(0x0148, 8, data => data.setUint32(2, 7, true)), { type: "revive", id: 7 })
})

test("every packet the decoder handles has a length, so none of them can end the session", () => {
  const source = readFileSync(new URL("../map-events.mjs", import.meta.url), "utf8")
  const ids = [...source.matchAll(/case (0x[0-9a-f]{4}):/g)].map(match => Number(match[1]))
  assert.ok(ids.length > 60)
  assert.deepEqual(ids.filter(id => !lengths.map.has(id)).map(id => id.toString(16)), [])
  // Packets the server builds from structs, which the old table did not list.
  for (const id of [0x009c, 0x0142, 0x01d4, 0x0984, 0x09de, 0x0b1a, 0x080e]) assert.ok(lengths.map.has(id), id.toString(16))
})

test("requests to attack, sit, pick up, come back to life and use skills use the 20220406 layouts", () => {
  assert.deepEqual([...requestAction(0x01020304, act.attack)], [0x37, 0x04, 4, 3, 2, 1, 7])
  assert.deepEqual([...requestAction(0, act.sit)], [0x37, 0x04, 0, 0, 0, 0, 2])
  assert.deepEqual([...pickUpItem(0x01020304)], [0x62, 0x03, 4, 3, 2, 1])
  assert.deepEqual([...restart(0)], [0xb2, 0x00, 0])
  assert.deepEqual([...useSkillOn(19, 10, 0x01020304)], [0x38, 0x04, 10, 0, 19, 0, 4, 3, 2, 1])
  assert.deepEqual([...useSkillAt(18, 5, 150, 200)], [0xf4, 0x0a, 5, 0, 18, 0, 150, 0, 200, 0, 0])
})

test("the game state follows death, the way back, sitting and recovery", () => {
  const state = new GameState()
  state.reset(player)
  let changes = 0
  state.on("self", () => changes++)
  Object.assign(state.self, { hp: 10, maxHp: 40, sp: 3, maxSp: 11 })
  state.apply({ type: "posture", id: player, sitting: true })
  assert.equal(state.self.sitting, true)
  state.apply({ type: "selfWalk" })
  assert.equal(state.self.sitting, false)
  state.apply({ type: "vanish", id: player, reason: 1 })
  assert.equal(state.self.dead, true)
  state.apply({ type: "changeMap", map: "prontera.gat" })
  assert.equal(state.self.dead, false)
  state.apply({ type: "recovery", stat: "hp", amount: 45 })
  state.apply({ type: "recovery", stat: "sp", amount: 5 })
  assert.deepEqual([state.self.hp, state.self.sp], [40, 8])
  state.apply({ type: "attackRange", range: 5 })
  assert.equal(state.attackRange, 5)
  state.apply({ type: "look", id: player, part: 0, value: 2 })
  assert.equal(state.self.job, 2)
  assert.ok(changes >= 6)
})

test("someone else vanishing or dying does not touch the player's own state", () => {
  const state = new GameState()
  state.reset(player)
  state.apply({ type: "entity", id: firstPoring, kind: 5, name: "Poring" })
  state.apply({ type: "health", id: firstPoring, hp: 7, maxHp: 55 })
  assert.equal(state.entities.get(firstPoring).hp, 7)
  state.apply({ type: "vanish", id: firstPoring, reason: 1 })
  assert.equal(state.entities.has(firstPoring), false)
  assert.equal(state.self.dead, false)
})

const cell = (x, y) => ({ x, y })

test("an attack faces the target, plays once, and a player keeps the weapon drawn for a while", () => {
  const actor = new Actor({ id: 1, kind: "player", cell: cell(5, 5) })
  actor.attack(cell(6, 5), 1000, 590)
  assert.equal(actor.action, "attack")
  assert.equal(actor.direction, 6) // east
  actor.position(1500)
  assert.equal(actor.action, "attack")
  actor.position(1600)
  assert.equal(actor.action, "ready")
  actor.position(5200)
  assert.equal(actor.action, "idle")
  const monster = new Actor({ id: 2, kind: "monster", cell: cell(5, 5) })
  monster.attack(cell(6, 5), 0, 500)
  monster.position(600)
  assert.equal(monster.action, "idle")
})

test("a spell with a cast time shows the casting pose, then the ready stance", () => {
  const actor = new Actor({ id: 1, kind: "player", cell: cell(5, 5) })
  actor.cast(0, 1500)
  actor.hurt(500, 300)
  assert.equal(actor.action, "cast")
  actor.position(1600)
  assert.equal(actor.action, "ready")
  assert.equal(actionsFor("player").cast, 12)
})

test("a flinch never interrupts a walk or a swing", () => {
  const actor = new Actor({ id: 1, kind: "monster", cell: cell(5, 5), speed: 100 })
  actor.walk([cell(5, 5), cell(8, 5)], 0)
  actor.hurt(50, 300)
  assert.equal(actor.action, "walk")
  actor.position(400)
  actor.attack(cell(9, 5), 400, 500)
  actor.hurt(450, 300)
  assert.equal(actor.action, "attack")
  actor.position(1000)
  actor.hurt(1000, 300)
  assert.equal(actor.action, "hurt")
  actor.position(1400)
  assert.equal(actor.action, "idle")
})

test("the dead stay down, do not walk and get up when revived", () => {
  const actor = new Actor({ id: 1, kind: "player", cell: cell(5, 5), speed: 100 })
  actor.sitting = true
  assert.equal(actor.action, "sit")
  actor.die(100)
  actor.walk([cell(5, 5), cell(9, 5)], 200)
  actor.attack(cell(6, 5), 300, 500)
  assert.deepEqual(actor.position(5000), cell(5, 5))
  assert.equal(actor.action, "die")
  actor.revive(6000)
  assert.equal(actor.action, "idle")
  actor.fade = { start: 0, duration: 700 }
  assert.equal(actor.opacity(350), 0.5)
  assert.equal(actor.opacity(900), 0)
})

test("player sprites and creature sprites number their actions differently", () => {
  assert.deepEqual([actionsFor("player").attack, actionsFor("player").hurt, actionsFor("player").die, actionsFor("player").sit], [5, 6, 8, 2])
  assert.deepEqual([actionsFor("monster").attack, actionsFor("monster").hurt, actionsFor("monster").die], [2, 3, 4])
  assert.equal(actionsFor("npc").attack, undefined)
})

// rAthena rounds the straight-line distance down after taking a sixteenth of a cell off, so a diagonal
// neighbour is one cell away, and so is a cell two steps off in a straight line; the cell next door is at 0.
test("range counts cells the way the server does for players", () => {
  assert.equal(cellDistance(cell(5, 5), cell(5, 5)), 0)
  assert.equal(cellDistance(cell(5, 5), cell(6, 5)), 0)
  assert.equal(cellDistance(cell(5, 5), cell(6, 6)), 1)
  assert.equal(cellDistance(cell(5, 5), cell(7, 5)), 1)
  assert.equal(cellDistance(cell(5, 5), cell(8, 5)), 2)
  assert.equal(cellDistance(cell(155, 185), cell(156, 183)), 2)
})

test("the walk towards a target stops within range, on a cell that can be stood on", () => {
  // The recorded fight: the Poring at (156, 183) is two cells from (155, 185); one step closes the gap.
  const melee = approachCell(cell(155, 185), cell(156, 183), 1)
  assert.deepEqual(melee, cell(156, 184))
  assert.ok(cellDistance(melee, cell(156, 183)) <= 1)
  const ranged = approachCell(cell(0, 0), cell(20, 0), 9)
  assert.deepEqual(ranged, cell(12, 0))
  // The straight-line cell is a wall: come closer along the same line instead.
  assert.deepEqual(approachCell(cell(0, 0), cell(20, 0), 9, x => x !== 12), cell(13, 0))
  assert.deepEqual(approachCell(cell(5, 5), cell(5, 5), 1), cell(5, 5))
  assert.deepEqual(approachCell(cell(0, 0), cell(3, 0), 1, () => false), cell(3, 0))
})

test("the skill list says how a skill is aimed", () => {
  assert.deepEqual([0, 1, 2, 4, 16, 32].map(aimOf), [undefined, "actor", "ground", "self", "actor", "ground"])
})

test("skill pursuit intercepts a moving MVP and keeps retrying until server confirms cast or hard failure", async () => {
  const prevDoc = globalThis.document
  const prevAdd = globalThis.addEventListener
  globalThis.document = { documentElement: { dataset: {} } }
  globalThis.addEventListener = () => {}
  try {
    const moves = []
    const casts = []
    let selfPos = { x: 10, y: 10 }
    let bossPos = { x: 16, y: 10 }
    let bossPath = [{ x: 16, y: 10 }, { x: 18, y: 10 }]
    const boss = {
      id: 999, kind: "monster", dead: false,
      get path() { return bossPath },
      position: () => bossPos,
    }
    const scene = {
      map: "tur_dun04",
      actors: new Map([[999, boss]]),
      groundItems: new Map(),
      get selfCell() { return selfPos },
      get selfStanding() { return selfPos },
      isWalkable: () => true,
      destinationFor: c => c,
      pick: () => undefined,
      setHover: () => {},
      setCursorCell: () => {},
      setAim: () => {},
      setTarget: () => {},
      markCell: () => {},
    }
    const canvas = { dataset: {}, addEventListener: () => {} }
    const session = {
      move: (x, y) => moves.push({ x, y }),
      useSkill: (id, lv, target) => casts.push({ id, lv, target }),
      attack: () => {},
    }
    const state = { accountId: 42, self: { dead: false, sitting: false }, attackRange: 1, items: new Map() }
    const controls = createControls({ canvas, scene, session, state })

    // Aim Asura Strike (271, range 2) and click the MVP Boss Bar -> selectActor(999).
    controls.aim({ id: 271, level: 5, kind: 1, range: 2, name: "Asura Strike" })
    assert.equal(controls.aiming, true)
    controls.selectActor(999)
    assert.equal(controls.aiming, false)
    assert.equal(controls.pursuing, true)
    // Walks to intercept the boss's destination (18, 10) -> cell (17, 10), not its old cell (16, 10)!
    assert.deepEqual(moves.at(-1), { x: 17, y: 10 })

    // Boss moves south to (18, 15); after brief walk throttle, handle("walk") redirects immediately.
    bossPos = { x: 18, y: 12 }
    bossPath = [{ x: 18, y: 12 }, { x: 18, y: 15 }]
    await new Promise(r => setTimeout(r, 220))
    controls.handle({ type: "walk", id: 999 })
    assert.equal(moves.at(-1).y > 12, true, "redirects toward boss's new destination")

    // Character catches up within range 2 -> fires Asura Strike, and keeps pursuing until server confirms!
    selfPos = { x: 18, y: 13 }
    bossPos = { x: 18, y: 15 }
    bossPath = undefined
    controls.handle({ type: "stop", id: 999 })
    assert.equal(casts.length, 1)
    assert.deepEqual(casts[0], { id: 271, lv: 5, target: 999 })
    assert.equal(controls.pursuing, true, "does not forget Asura Strike before server confirms cast")

    // Server confirms cast started -> pursuit ends cleanly!
    controls.handle({ type: "cast", source: 42, skill: 271 })
    assert.equal(controls.pursuing, false)

    // Hard skill failure (cause 1 = insufficient SP) stops pursuit immediately.
    controls.aim({ id: 271, level: 5, kind: 1, range: 2, name: "Asura Strike" })
    controls.selectActor(999)
    assert.equal(controls.pursuing, true)
    controls.handle({ type: "skillFailed", skill: 271, cause: 1 })
    assert.equal(controls.pursuing, false)
  } finally {
    globalThis.document = prevDoc
    globalThis.addEventListener = prevAdd
  }
})

test("a base level up plays the install's angel.str and a job level up its joblvup.str, each with its sound and no words of ours", t => {
  const { scene, sounds } = skillScene(t)
  const played = job => {
    scene.effects.playing = []
    sounds.length = 0
    scene.handle({ type: "levelUp", id: 1, job }, 1000)
    assert.equal(scene.floaters.length, 0)
    return [...scene.effects.playing.map(effect => `${effect.kind} ${effect.name}`), ...sounds]
  }
  assert.deepEqual(played(false), ["str angel", "levelup.wav"])
  assert.deepEqual(played(true), ["str joblvup", "effect/st_job_level_up.wav"])
})

test("someone who teleports or signs out fades in the teleport light, one who walks off without it, and one who hides not at all", t => {
  const { scene, sounds } = skillScene(t)
  const leave = (reason, option = 0) => {
    const actor = new Actor({ id: 2, kind: "player", cell: { x: 2, y: 1 }, sheets: { body: { act: { actions: [], events: [] } } } })
    actor.option = option
    scene.actors.set(2, actor)
    scene.corpses = []
    sounds.length = 0
    scene.handle({ type: "vanish", id: 2, reason }, 1000)
    assert.equal(scene.actors.has(2), false)
    return [scene.corpses.length, sounds.length]
  }
  assert.deepEqual([2, 3].map(reason => leave(reason)), [[1, 1], [1, 1]])
  assert.equal(scene.corpses[0].opacity(1250), 0.5)
  assert.deepEqual(leave(0), [1, 0], "out of sight")
  assert.equal(scene.corpses[0].opacity(1250), 0.5)
  for (const reason of [0, 3]) assert.deepEqual(leave(reason, 0x0002), [0, 0], "hidden: nobody saw them there")
  assert.deepEqual(leave(4), [0, 0], "rAthena takes a unit away and puts it back to redraw it (unit_refresh)")
})

test("only the spawn packet says that someone has just arrived", () => {
  const appeared = id => decodeMapPacket(id, new Uint8Array(120)).appeared
  assert.deepEqual([0x09fe, 0x09fd, 0x09ff].map(appeared), [true, false, false])
})

// Enough of a page and of the locale for a player to come into the scene. Their clothes never finish loading.
function entranceScene(t) {
  const made = skillScene(t)
  const noOp = () => {}
  const element = { classList: { toggle: noOp, add: noOp, remove: noOp }, style: {}, dataset: {} }
  globalThis.document.createElement = () => new Proxy({ ...element }, { get: (target, key) => target[key] ?? noOp })
  Object.assign(made.scene.locale, { job: noOp, entity: noOp, prepareItems: () => new Promise(noOp) })
  return made
}

test("a player who arrives lands in the arrival light, and nobody else does", t => {
  const { scene, sounds } = entranceScene(t)
  const arrive = (more = {}) => {
    scene.effects.playing = []
    sounds.length = 0
    scene.actors.delete(3)
    scene.handle({ type: "entity", id: 3, kind: 0, name: "Guest", from: { x: 4, y: 4 }, to: { x: 4, y: 4 }, job: 0, sex: 1, speed: 150, effect: 0, appeared: true, ...more }, 1000)
    return [...scene.effects.playing.map(effect => effect.name), ...sounds]
  }
  assert.deepEqual(arrive(), ["arrival", "effect/ef_portal.wav"])
  assert.deepEqual(arrive({ appeared: false }), [], "walked into sight, or stood there already")
  assert.deepEqual(arrive({ effect: 0x0002 }), [], "hidden")
  assert.deepEqual(arrive({ kind: 5, job: 1002 }), [], "a monster")
})

test("someone who comes back before they have faded is seen once", t => {
  const { scene } = entranceScene(t)
  scene.actors.get(2).sheets = { body: { act: { actions: [], events: [] } } }
  scene.handle({ type: "vanish", id: 2, reason: 0 }, 1000)
  assert.equal(scene.corpses.length, 1)
  scene.handle({ type: "entity", id: 2, kind: 0, name: "Guest", from: { x: 2, y: 1 }, to: { x: 2, y: 1 }, job: 0, sex: 1, speed: 150, effect: 0 }, 1100)
  assert.deepEqual([scene.corpses.length, scene.actors.has(2)], [0, true])
})

test("a click turns a seated character on the spot, and one with Shift held a standing one", t => {
  t.after(() => {
    delete globalThis.document
    delete globalThis.addEventListener
  })
  globalThis.document = { documentElement: { dataset: {} } }
  globalThis.addEventListener = () => {}
  const listeners = {}
  const sent = []
  const cell = { kind: "cell", x: 5, y: 9 }
  const friend = { kind: "actor", actor: { id: 7, kind: "player", cell: { x: 3, y: 4 } } }
  const monster = { kind: "actor", actor: { id: 8, kind: "monster", cell: { x: 2, y: 1 }, position: () => ({ x: 2, y: 1 }) } }
  let target = cell
  const scene = {
    map: undefined, actors: new Map([[8, monster.actor]]), selfCell: { x: 1, y: 1 }, groundItems: new Map(),
    pick: () => target, markCell: () => {}, destinationFor: goal => goal,
    turnSelfTowards: ({ x, y }) => ({ direction: x, headDirection: y }),
  }
  const session = { move: (x, y) => sent.push(["move", x, y]), turn: (...way) => sent.push(["turn", ...way]), attack: id => sent.push(["attack", id]) }
  const state = { accountId: 42, self: { dead: false, sitting: false }, attackRange: 1, items: new Map() }
  createControls({ canvas: { dataset: {}, addEventListener: (type, run) => { listeners[type] = run } }, scene, session, state })
  const click = (on, shiftKey = false) => {
    target = on
    listeners.click({ clientX: 0, clientY: 0, shiftKey })
    return sent.pop()
  }
  assert.deepEqual(click(cell), ["move", 5, 9])
  assert.deepEqual(click(cell, true), ["turn", 5, 9])
  assert.deepEqual(click(monster, true), ["attack", 8], "Shift does not hold back an attack")
  state.self.sitting = true
  assert.deepEqual(click(cell), ["turn", 5, 9])
  assert.deepEqual(click(friend), ["turn", 3, 4])
})

test("0x0147 itemSkill decodes Butterfly Wing / scrolls and controls auto-casts self item skills", () => {
  const raw = new Uint8Array(39)
  const data = new DataView(raw.buffer)
  data.setUint16(0, 0x0147, true)
  data.setUint16(2, 26, true) // AL_TELEPORT
  data.setUint32(4, 4, true)  // INF_SELF_SKILL
  data.setUint16(8, 3, true)  // level 3 (Butterfly Wing)
  data.setUint16(10, 8, true)
  data.setInt16(12, 0, true)
  raw.set(new TextEncoder().encode("AL_TELEPORT"), 14)

  const event = decodeMapPacket(0x0147, raw)
  assert.deepEqual(event, {
    type: "itemSkill",
    skill: { id: 26, kind: 4, level: 3, sp: 8, range: 0, name: "AL_TELEPORT", upgradable: false },
  })

  const prevDoc = globalThis.document
  const prevAdd = globalThis.addEventListener
  globalThis.document = { documentElement: { dataset: {} } }
  globalThis.addEventListener = () => {}
  try {
    const casts = []
    const controls = createControls({
      canvas: { dataset: {}, addEventListener: () => {} },
      scene: { actors: new Map(), groundItems: new Map(), setAim: () => {}, setHover: () => {}, setCursorCell: () => {}, setTarget: () => {}, markCell: () => {}, pick: () => undefined },
      session: { useSkill: (id, lv, target) => casts.push({ id, lv, target }) },
      state: { accountId: 42, self: { dead: false, sitting: false }, attackRange: 1, items: new Map() },
    })
    controls.handle(event)
    assert.deepEqual(casts, [{ id: 26, lv: 3, target: 42 }])

    // Targeted item skill (e.g. Yggdrasil Leaf -> ALL_RESURRECTION, kind 16) enters aiming mode instead of self-casting.
    controls.handle({ type: "itemSkill", skill: { id: 54, kind: 16, level: 1, sp: 0, range: 9, name: "ALL_RESURRECTION" } })
    assert.equal(controls.aiming, true)
    assert.equal(casts.length, 1)
  } finally {
    globalThis.document = prevDoc
    globalThis.addEventListener = prevAdd
  }
})

test("Scene shows party HP/SP bars and non-intrusive inline party names for own and other parties", t => {
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase()
      this.className = ""
      this.children = []
      this.dataset = {}
      this.style = { setProperty() {} }
      this.textContent = ""
      this.parentNode = null
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean))
          if (force === undefined) (set.has(cls) ? set.delete(cls) : set.add(cls))
          else if (force) set.add(cls)
          else set.delete(cls)
          this.className = [...set].join(" ")
        },
        contains: cls => this.className.split(/\s+/).includes(cls),
      }
    }
    get firstChild() { return this.children[0] ?? null }
    append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n) } }
    prepend(...nodes) { for (const n of nodes.reverse()) { n.parentNode = this; this.children.unshift(n) } }
    insertBefore(node, ref) {
      node.parentNode = this
      const idx = ref ? this.children.indexOf(ref) : -1
      if (idx >= 0) this.children.splice(idx, 0, node)
      else this.children.push(node)
    }
    remove() {
      if (!this.parentNode) return
      this.parentNode.children = this.parentNode.children.filter(c => c !== this)
      this.parentNode = null
    }
    matches(sel) {
      return sel.split(",").some(s => {
        s = s.trim()
        return s.startsWith(".") && this.classList.contains(s.slice(1))
      })
    }
    querySelector(sel) {
      for (const c of this.children) {
        if (c.matches(sel)) return c
        const deep = c.querySelector(sel)
        if (deep) return deep
      }
      return null
    }
  }
  const { scene } = skillScene(t)
  globalThis.document = { createElement: tag => new FakeEl(tag) }
  scene.labels = new FakeEl("div")
  scene.actors.get(1).name = "Turquita"
  scene.actors.get(2).name = "Hestia"
  scene.actors.set(3, new Actor({ id: 3, kind: "player", name: "Aldric", cell: { x: 3, y: 1 } }))
  scene.actors.set(4, new Actor({ id: 4, kind: "player", name: "Marek", cell: { x: 4, y: 1 } }))

  scene.setParty({
    name: "XD",
    members: new Map([
      [1, { accountId: 1, name: "Turquita", online: true }],
      [2, { accountId: 2, name: "Hestia", online: true, hp: 22646, maxHp: 22646, sp: 554, maxSp: 739 }],
    ]),
  })
  scene.setSelfHealth(9000, 9000, 2000, 2400)
  scene.handle({ type: "name", id: 3, name: "Aldric", party: "OtherSquad", guild: "" })
  scene.handle({ type: "name", id: 4, name: "Marek", party: "", guild: "" })

  const selfTag = scene.tags.get(1)
  assert.equal(selfTag.querySelector(".label").textContent, "Turquita")
  assert.equal(selfTag.querySelector(".party-name").textContent, "(XD)")
  assert.ok(selfTag.querySelector(".health") && selfTag.querySelector(".mana"))

  const mateTag = scene.tags.get(2)
  assert.ok(mateTag.classList.contains("party"))
  assert.equal(mateTag.querySelector(".label").textContent, "Hestia")
  assert.equal(mateTag.querySelector(".party-name").textContent, "(XD)")
  assert.equal(mateTag.querySelector(".health").firstChild.style.width, "100%")
  assert.equal(Math.round(parseFloat(mateTag.querySelector(".mana").firstChild.style.width)), 75)

  // Health stays above mana, and both stay above any active cast bar.
  const cast = new FakeEl("span")
  cast.className = "cast"
  mateTag.append(cast)
  scene.setParty({
    name: "XD",
    members: new Map([
      [1, { accountId: 1, name: "Turquita", online: true }],
      [2, { accountId: 2, name: "Hestia", online: true, hp: 4000, maxHp: 22646, sp: 300, maxSp: 739 }],
    ]),
  })
  assert.deepEqual(mateTag.children.map(c => c.className.split(" ")[0]), ["name-line", "health", "mana", "cast"])
  assert.ok(mateTag.querySelector(".health").classList.contains("low"))

  // Other-party player shows inline party name with no HP/SP bars; solo player shows neither.
  const otherTag = scene.tags.get(3)
  assert.ok(!otherTag.classList.contains("party"))
  assert.equal(otherTag.querySelector(".party-name").textContent, "(OtherSquad)")
  assert.equal(otherTag.querySelector(".health"), null)
  assert.equal(otherTag.querySelector(".mana"), null)
  const soloTag = scene.tags.get(4)
  assert.equal(soloTag.querySelector(".party-name"), null)
  assert.equal(soloTag.querySelector(".health"), null)

  // Leaving party removes the party badge and bars from self and former teammates.
  scene.setParty(undefined)
  assert.equal(selfTag.querySelector(".party-name"), null)
  assert.equal(mateTag.querySelector(".party-name"), null)
  assert.equal(mateTag.querySelector(".mana"), null)
  assert.ok(!mateTag.classList.contains("party"))
})

test("multi-cell ground fields stay cell-bounded and non-glowing so they never wash out into blobs", async t => {
  const { scene } = skillScene(t)
  const units = [
    0x80, 0x81, 0x83, 0x84, 0x87, 0x8d, 0x8e,
    0x9a, 0x9b, 0x9c, 0x9d, 0xb1, 0xb4, 0xb6, 0xb7, 0xb8, 0xc3, 0xc6, 0xc7, 0xfd,
  ]
  for (const kind of units) {
    scene.handle({ type: "skillUnit", id: 1000 + kind, creator: 1, unit: kind, x: 5, y: 5, visible: true }, 100)
    scene.effects.quads(scene.camera, 120)
    await new Promise(resolve => setImmediate(resolve))
    const quads = scene.effects.quads(scene.camera, 400)
    assert.ok(quads.length > 0, `unit 0x${kind.toString(16)} should emit quads`)
    for (const q of quads) {
      assert.equal(q.glow, false, `unit 0x${kind.toString(16)} must not feed into screen glow`)
    }
    // Check that multi-cell ground fields (Volcano, Deluge, Violent Gale, Land Protector, Gravitation) keep floor quads within 1x1 cell.
    if ([0x9a, 0x9b, 0x9c, 0x9d, 0xb8, 0xc7].includes(kind)) {
      const floor = quads.filter(q => q.underfoot)
      assert.ok(floor.length > 0, `unit 0x${kind.toString(16)} should emit underfoot floor tiles`)
      for (const q of floor) {
        const xs = [q.corners[0], q.corners[3], q.corners[6], q.corners[9]]
        const zs = [q.corners[2], q.corners[5], q.corners[8], q.corners[11]]
        assert.ok(Math.max(...xs) - Math.min(...xs) <= 1.05, `unit 0x${kind.toString(16)} tile width stays within 1 cell`)
        assert.ok(Math.max(...zs) - Math.min(...zs) <= 1.05, `unit 0x${kind.toString(16)} tile depth stays within 1 cell`)
      }
    }
    scene.handle({ type: "skillUnitGone", id: 1000 + kind }, 500)
    assert.equal(scene.effects.quads(scene.camera, 501).length, 0, `unit 0x${kind.toString(16)} clears on skillUnitGone`)
  }
})

test("corrected skill mappings match Pre-Renewal skill IDs for Alchemist, Sage, Professor, Paladin, and High Wizard", async t => {
  const { skillEffects } = await import("../skill-effects.mjs")
  assert.equal(skillEffects[229].element, "fire", "229 is AM_DEMONSTRATION (fire bomb)")
  assert.equal(skillEffects[230].hit, "poison", "230 is AM_ACIDTERROR (acid hit)")
  assert.ok(skillEffects[276].self, "276 is SA_MAGICROD")
  assert.equal(skillEffects[277].target, "mentalbreak", "277 is SA_SPELLBREAKER")
  assert.equal(skillEffects[404].area, true, "404 is PF_FOGWALL")
  assert.equal(skillEffects[405].sound, "effect/hun_anklesnare", "405 is PF_SPIDERWEB")
  assert.equal(skillEffects[400].hitBuiltin, "napalm_hit", "400 is HW_NAPALMVULCAN with psychic burst")
  assert.equal(skillEffects[480].projectile, "projectile_shield_chain", "480 is PA_SHIELDCHAIN")
  assert.equal(skillEffects[484].element, "ghost", "484 is HW_GRAVITATION (ghost/gravity, not earth rocks)")
  assert.equal(skillEffects[484].ground, undefined, "484 does not spawn earthhit rocks on cast")
  const { scene } = skillScene(t)
  scene.handle({ type: "attack", skill: 480, source: 1, target: 2, damage: 500, attackMotion: 300, hits: 5 }, 100)
  scene.effects.quads(scene.camera, 105)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(scene.effects.quads(scene.camera, 180).length >= 2, "Shield Chain fires staggered shields")
})

test("Taekwon, Soul Linker, Gunslinger and Ninja effects sit on the skill ids rAthena gives them", async t => {
  const { skillEffects } = await import("../skill-effects.mjs")
  // rAthena's skill_db numbers each kick after its stance (TK_READYSTORM 412, TK_STORMKICK 413, ...).
  for (const kick of [413, 415, 417, 419]) assert.equal(skillEffects[kick].hit, "hit", `${kick} is a kick`)
  for (const stance of [412, 414, 416, 418]) assert.equal(skillEffects[stance], undefined, `${stance} is a stance`)
  assert.ok(skillEffects[420].sound, "420 is TK_DODGE")
  assert.equal(skillEffects[446].targetBuiltin, "heal", "446 is AM_BERSERKPITCHER")
  assert.equal(skillEffects[459].self, "adrenaline", "459 is BS_ADRENALINE2")
  assert.equal(skillEffects[494].target, "gloria", "494 is SL_HIGH")
  assert.equal(skillEffects[466], undefined, "466 is SL_KAINA, a passive")
  assert.equal(skillEffects[468].hit, "stun", "468 is SL_STUN")
  assert.equal(skillEffects[470].target, "slowp", "470 is SL_SWOO")
  assert.equal(skillEffects[501].sound, "effect/ef_coin1", "501 is GS_FLING")
  assert.equal(skillEffects[504], undefined, "504 is GS_MADNESSCANCEL")
  assert.equal(skillEffects[522], undefined, "522 is NJ_TOBIDOUGU, a passive")
  assert.match(skillEffects[524].projectile, /^thrown:/, "524 is NJ_KUNAI")
  assert.match(skillEffects[527].selfBuiltin, /^sprite:/, "527 is NJ_TATAMIGAESHI")
  assert.match(skillEffects[544].hitBuiltin, /^sprite:/, "544 is NJ_ISSEN")
  assert.equal(skillEffects[390].self, "sword", "390 is ST_REJECTSWORD")
  assert.equal(skillEffects[392], undefined, "392 is CR_ALCHEMY")

  const { scene, sounds } = skillScene(t)
  const playing = name => scene.effects.playing.some(effect => effect.name === name && !effect.done)
  scene.handle({ type: "attack", skill: 524, source: 1, target: 2, damage: 50, attackMotion: 300, hits: 1 }, 100)
  scene.effects.quads(scene.camera, 101)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(playing(skillEffects[524].projectile), "a Kunai is thrown")
  assert.ok(scene.effects.quads(scene.camera, 200).length > 0, "the Kunai is drawn in flight")
  scene.effects.quads(scene.camera, 400)
  assert.ok(!playing(skillEffects[524].projectile), "the Kunai is gone once it lands")

  // Pang Voice's notes only show when it works, as in the original client.
  sounds.length = 0
  scene.handle({ type: "skillEffect", skill: 1010, source: 1, target: 2, ok: false }, 500)
  assert.ok(!playing("sprite:fvoice"), "a failed Pang Voice shows nothing")
  assert.deepEqual(sounds, [], "and makes no sound")
  scene.handle({ type: "skillEffect", skill: 1010, source: 1, target: 2, ok: true }, 600)
  assert.ok(playing("sprite:fvoice"), "a Pang Voice that works shows its notes")
  assert.deepEqual(sounds, ["amon_ra_die01.wav"])
})

test("Homunculus packets encode commands and decode stats, GID, params, and skill lists", async () => {
  // Encoders: 0x0232 move (9B), 0x0233 attack (11B), 0x0234 follow (6B), 0x022d menu (5B).
  const mv = homunMove(0x01020304, 150, 200)
  assert.equal(mv.length, 9)
  assert.deepEqual([...mv.slice(0, 6)], [0x32, 0x02, 4, 3, 2, 1])
  assert.deepEqual([...homunAttack(0x01020304, 0x05060708, true)], [0x33, 0x02, 4, 3, 2, 1, 8, 7, 6, 5, 1])
  assert.deepEqual([...homunFollow(0x01020304)], [0x34, 0x02, 4, 3, 2, 1])
  assert.deepEqual([...homunMenu(1)], [0x2d, 0x02, 0, 0, 1])

  // Decoders: 0x0ba4 homunInfo (85B), 0x0ba5 homunParam (12B), 0x0230 homunState (12B), 0x0235 homunSkills.
  const info = packet(0x0ba4, 85, (data, bytes) => {
    bytes.set(new TextEncoder().encode("Flan"), 2)
    bytes[26] = 0x04 // alive flag
    data.setUint16(27, 99, true)
    data.setUint16(29, 90, true)
    data.setUint16(31, 911, true)
    data.setUint32(49, 11500, true)
    data.setUint32(53, 11500, true)
    data.setUint32(57, 950, true)
    data.setUint32(61, 950, true)
  })
  assert.deepEqual(info, {
    type: "homunInfo", name: "Flan", renamed: false, vaporized: false, alive: true, level: 99, hunger: 90, intimacy: 911,
    atk: 0, matk: 0, hit: 0, crit: 0, def: 0, mdef: 0, flee: 0, aspd: 0,
    hp: 11500, maxHp: 11500, sp: 950, maxSp: 950, exp: 0, nextExp: 0, skillPoints: 0, attackRange: 0,
  })
  assert.deepEqual(packet(0x0ba5, 12, data => {
    data.setUint16(2, 5, true)
    data.setBigUint64(4, 8400n, true)
  }), { type: "homunParam", stat: 5, value: 8400 })
  assert.deepEqual(packet(0x0230, 12, (data, bytes) => {
    bytes[2] = 0
    bytes[3] = 2
    data.setUint32(4, 110055, true)
    data.setUint32(8, 90, true)
  }), { type: "homunState", kind: 0, state: 2, gid: 110055, value: 90 })

  const skillList = packet(0x0235, 4 + 37, (data, bytes) => {
    data.setUint16(2, 4 + 37, true)
    data.setUint16(4, 8013, true)
    data.setUint16(6, 1, true)
    data.setUint16(10, 5, true)
    data.setUint16(12, 30, true)
    data.setUint16(14, 9, true)
    bytes.set(new TextEncoder().encode("HVAN_CAPRICE"), 16)
  })
  assert.deepEqual(skillList, {
    type: "homunSkills",
    skills: [{ id: 8013, kind: 1, level: 5, sp: 30, range: 9, name: "HVAN_CAPRICE", upgradable: false }],
  })

  // Creator & Homunculus visual mappings are wired up cleanly.
  const { skillEffects } = await import("../skill-effects.mjs")
  for (const id of [231, 243, 247, 478, 479, 8001, 8006, 8009, 8013, 8014]) {
    assert.ok(skillEffects[id], `skillEffects[${id}] should be defined`)
  }
})

test("distant NPC clicks finish walking before talking and conversation packets end pursuit", t => {
  const oldDoc = globalThis.document, oldAdd = globalThis.addEventListener
  globalThis.document = { documentElement: { dataset: {} } }
  globalThis.addEventListener = () => {}
  t.after(() => { globalThis.document = oldDoc; globalThis.addEventListener = oldAdd })
  const timers = []
  t.mock.method(globalThis, "setInterval", fn => { timers.push(fn); return { unref() {} } })
  const handlers = new Map(), moves = [], talks = []
  let here = { x: 1, y: 1 }, standing = true
  const npc = { id: 77, kind: "npc", position: () => ({ x: 20, y: 1 }) }
  const canvas = { dataset: {}, addEventListener: (type, fn) => handlers.set(type, fn) }
  const scene = {
    map: "prontera", actors: new Map([[77, npc]]),
    get selfCell() { return here }, get selfStanding() { return standing ? here : undefined },
    isWalkable: () => true, destinationFor: cell => cell, pick: () => ({ kind: "actor", actor: npc }),
    setAim() {}, setHover() {}, setCursorCell() {}, setTarget() {}, markCell() {},
  }
  const state = { self: { dead: false }, attackRange: 1 }
  const controls = createControls({ canvas, scene, state, session: { move: (x, y) => moves.push({ x, y }), talkToNpc: id => talks.push(id) } })
  handlers.get("click")({ clientX: 1, clientY: 1 })
  assert.deepEqual(moves, [{ x: 18, y: 1 }])
  assert.deepEqual(talks, [])
  here = { x: 18, y: 1 }; standing = false
  timers[0]()
  assert.deepEqual(talks, [], "walking within range does not start the dialogue early")
  standing = true
  timers[0]()
  assert.deepEqual(talks, [77])
  assert.equal(controls.pursuing, false)
  state.npc = { id: 77 }
  handlers.get("click")({ clientX: 1, clientY: 1 })
  assert.deepEqual(talks, [77], "repeated world clicks cannot restart the conversation")
  controls.handle({ type: "npcMenu", id: 77, options: ["Yes", "No"] })
  assert.equal(controls.journeying, false)
})
