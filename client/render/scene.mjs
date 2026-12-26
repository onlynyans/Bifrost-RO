// The game world on screen: loads a map from the host's game files, keeps one actor per entity and draws
// everything every frame: actors, fallen monsters, dropped items and the numbers that float up from a hit.
// Also answers "what is under the pointer?" for walking, fighting, picking up and talking to NPCs.
import { GameState } from "../state.mjs"
import { emotionAction } from "../emotions.mjs"
import { itemLinkText, showItemLinks } from "../item-links.mjs"
import { isMvpMob, monsterHealth } from "../mvp.mjs"
import { areaCells, areaRadius, castTargetSize } from "../skill-area.mjs"
import { ui } from "../strings.mjs"
import { defaultDisplay } from "../display.mjs"
import { spreadEdgeColour } from "../formats/edges.mjs"
import { buildGroundMesh, parseGnd } from "../formats/gnd.mjs"
import { isWalkable, parseGat, sampleAltitude } from "../formats/gat.mjs"
import { parseRsw } from "../formats/rsw.mjs"
import { clearLine, findPath, nextLeg } from "../pathfinding.mjs"
import { Actor, directionOf, spriteDirection } from "./actor.mjs"
import { Camera } from "./camera.mjs"
import { textureFromRgba } from "./gl.mjs"
import { SpriteRenderer, layerQuad, loadSheet, resmoothSheet, spritePixelSize } from "./sprites.mjs"
import { cartSprite, lookOf, lookPalettes, lookSprites } from "./look.mjs"
import { NO_FOG, SKY_COLOR, WorldMesh } from "./terrain.mjs"
import { fogFor, parseFogTable } from "../formats/fog.mjs"
import { WaterSurface } from "./water.mjs"
import { Effects, elementNames } from "./effects.mjs"
import { DamageNumbers, MOST_HITS, hitPace } from "./damage.mjs"
import { Glow } from "./glow.mjs"
import { WeatherSystem } from "./weather.mjs"
import { RO_UNITS_PER_WORLD_UNIT } from "../formats/coords.mjs"
import { optionEffects, skillLook, skillSound, specialEffects, unitEffects } from "../skill-effects.mjs"
import { armorSound, hitSound, swingSound, uiSounds, voiceSound } from "../sounds.mjs"

// The server's head_dir is 0 (straight), 1 (right) or 2 (left); anything else looks straight.
const headPose = value => (value === 1 || value === 2 ? value : 0)

// The GM perfect hide (rAthena OPTION_INVISIBLE): a spectator's own camera wears it (client/watch-session.mjs).
const spectatorHide = 0x0040


// What the game server calls an NPC but the game does not draw as one: a warp portal, which is drawn as
// the portal it is, and the unseen ones that scripts hang their triggers on.
const portalJob = 45
const unseenJobs = new Set([111, 139, 32767])
const performingStatus = 69 // EFST_BDPLAYING
const clairvoyanceStatus = 184 // EFST_CLAIRVOYANCE
// EFST_ON_PUSH_CART: a merchant pushes a cart, its first value the cart type (rAthena's pc_setcart under NEW_CARTS).
const pushCartStatus = 673

// How far above the top of a character an emotion's balloon is centred: about half the balloon's height, so it sits
// on the head as the original client draws it.
const emotionLift = 18 * spritePixelSize
// The pictures the original client keeps over someone's head while an ailment lasts (rAthena's opt1 and opt2 in
// db/pre-re/status.yml), with the sound it plays when one begins. The sprites are the install's own (status-stun,
// status-sleep and status-curse in its effect folder); silence is the emotion "..." (/...). Sleep has no sound of
// its own in the install.
const frozenIce = "\uC5BC\uC74C\uB561"
const ailmentPictures = [
  { on: actor => actor.opt1 === 3, picture: "status-stun", sound: "_stun.wav" },
  { on: actor => actor.opt1 === 4, picture: "status-sleep" },
  // The reaper of a curse is half see-through, as in the original client.
  { on: actor => (actor.opt2 & 0x0002) !== 0, picture: "status-curse", sound: "_curse.wav", alpha: 0.5 },
  { on: actor => (actor.opt2 & 0x0004) !== 0, picture: "emotion:10", sound: "_silence.wav", lift: emotionLift },
  // Freeze: the install's crystal of ice (action 0 of its sprite \uC5BC\uC74C\uB561), as opaque as the file makes it,
  // stands round the whole body at the feet; when it ends, the ice breaks (action 1) with _frozen_explosion.wav. There
  // is no flash when it begins.
  { on: actor => actor.opt1 === 2, picture: frozenIce, feet: true, ends: { action: 1, sound: "_frozen_explosion.wav" } },
]
// rAthena's clif_bl_type: 9 is a mercenary (NPC_MERSOL_TYPE).
const kindOf = { 0: "player", 5: "monster", 6: "npc", 12: "monster", 13: "monster", 14: "monster", 7: "pet", 8: "homunculus", 9: "mercenary" }

// The parts of a player's look that ZC_SPRITE_CHANGE can change, by its part number.
const lookParts = { 0: "job", 1: "hair", 2: "weapon", 3: "headBottom", 4: "headTop", 5: "headMid", 6: "hairColor", 7: "clothesColor", 8: "shield", 12: "robe" }


// A hit lands part of the way through the attacker's swing; that is when the number appears.
const hitDelay = motion => Math.min(Math.max(motion, 0), 600) * 0.5
const floaterMs = 1100
const corpseRestMs = 500
const corpseFadeMs = 700
// Why a unit vanished (rAthena's clr_type) when it did not walk out of sight or die: it signed out or went back to
// its save point (CLR_RESPAWN), or teleported (CLR_TELEPORT). The original client shows EF_TELEPORTATION2 for both
// while the figure fades. Walking out of sight and a step through a portal are both CLR_OUTSIGHT: the figure
// fades with no light.
const leavingReasons = new Set([2, 3])
const outOfSightReason = 0
const teleportEffect = 304
// The light where a player appears by a warp, a teleport or signing in (EF_ENTRY2).
const arrivalEffect = 344
const leavingFadeMs = 500
// Skills whose "no damage" notice carries an amount of HP restored.
const healingSkills = new Set([28, 70, 231, 687])
// How far a sound carries, in cells, and how far to one side it can sit between the two ears.
const earshot = 24
const widestPan = 0.7
// The sounds a map places (birds, a brook, a church bell) stay under the sounds of what happens.
const ambientShare = 0.7
// A player cries out when hurt, but not at every blow of a crowd.
const voiceRestMs = 900
// The ring on the ground under what the pointer is on, and under what the character is fighting: its
// colour by what the thing is, how wide it is for the width of the sprite, and how much brighter the
// sprite under the pointer is drawn.
const ringColors = { monster: [1, 0.34, 0.27], npc: [0.36, 0.8, 1], player: [1, 1, 1], fight: [1, 0.24, 0.2] }
const ringShare = 1.5
const ringRadius = { least: 0.85, most: 2.8 }
const hoverLight = 1.3

// How many model files stay read from one map to the next before the lot is let go.
const modelsKept = 1500
// Work done while the game is drawn stops this often, in milliseconds, to let a frame through.
const workSlice = 7

// Gives a function to call between pieces of long work: it waits for the browser to draw, but only once
// the work has taken a slice of time since it last waited.
function breather() {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < workSlice) return
    await new Promise(resolve => setTimeout(resolve))
    since = performance.now()
  }
}

// The shadow under a character: how dark its middle is, and how wide it is for the width of the sprite.
const shadowStrength = 0.6
const shadowShare = 1.15
const shadowRadius = { least: 0.6, most: 2.2 }

export class Scene {
  constructor(canvas, assets, locale, labelRoot) {
    this.canvas = canvas
    this.assets = assets
    this.locale = locale
    this.labels = labelRoot
    // Damage numbers drawn with the install's own pictures, as the original client draws them (damage.mjs); plain text until
    // they load, and for good when the install lacks them.
    this.damage = new DamageNumbers(assets, labelRoot)
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false })
    if (!gl) throw new Error("WebGL 2 is not available.")
    this.gl = gl
    this.camera = new Camera()
    this.world = new WorldMesh(gl)
    this.water = new WaterSurface(gl)
    this.sprites = new SpriteRenderer(gl)
    this.effects = new Effects(gl, assets)
    this.glow = new Glow(gl)
    this.weather = new WeatherSystem(gl)
    // How the world is drawn; the page sets it from the Options window (setDisplay).
    this.display = { ...defaultDisplay }
    // The world's batches by the texture they are drawn with, so the textures can be changed for others.
    this.worldTextures = []
    this.units = new Map()
    this.unitModels = new Map()
    this.performanceCells = new Map()
    this.optionVisuals = new Map()
    this.ailmentVisuals = new Map()
    this.devotions = new Map()
    this.casts = new Map()
    this.spirits = new Map()
    this.recentFx = new Map()
    this.actors = new Map()
    this.sheets = new Map()
    this.textures = new Map()
    // Model files already read and built, by name (undefined for one that could not be).
    this.models = new Map()
    this.modelsReady = Promise.resolve()
    this.pending = []
    this.map = undefined
    this.selfId = undefined
    this.frame = undefined
    this.tags = new Map()
    this.questMarkers = new Map()
    // Signs over characters (a chat room's title, a vending shop's name): Map(actor id -> { text, kind, closed }), kept
    // while the character is out of sight. `onSign(id)` hears a click on one.
    this.signs = new Map()
    this.onSign = undefined
    this.corpses = []
    this.groundItems = new Map()
    this.floaters = []
    this.later = []
    this.hovered = undefined
    // The actor the character is fighting, by id (the controls say which).
    this.targetId = undefined
    this.selfDead = false
    // Set by the page once it has an audio engine (client/audio.mjs); without one the world is silent.
    this.audio = undefined
    this.ambient = []
    this.itemTag = document.createElement("div")
    this.itemTag.className = "name-tag item"
    this.itemTag.hidden = true
    labelRoot.append(this.itemTag)
    this.stats = { models: 0, groundTriangles: 0, modelTriangles: 0, drawn: 0, waterCubes: 0 }
    this.#bindInput()
  }

  #bindInput() {
    const canvas = this.canvas
    canvas.addEventListener("wheel", event => {
      event.preventDefault()
      this.camera.zoom(event.deltaY)
    }, { passive: false })
    let dragging
    canvas.addEventListener("contextmenu", event => event.preventDefault())
    canvas.addEventListener("pointerdown", event => {
      if (event.button === 2) {
        dragging = { x: event.clientX, y: event.clientY }
        canvas.setPointerCapture(event.pointerId)
      }
    })
    canvas.addEventListener("pointermove", event => {
      if (!dragging) return
      this.camera.turn(event.clientX - dragging.x, event.clientY - dragging.y)
      dragging = { x: event.clientX, y: event.clientY }
    })
    canvas.addEventListener("pointerup", event => {
      if (event.button === 2) dragging = undefined
    })
    canvas.addEventListener("pointercancel", () => { dragging = undefined })
    canvas.addEventListener("lostpointercapture", () => { dragging = undefined })
  }

  // A texture of the map: the host's sharper one when the player wants those and it has one.
  async texture(path) {
    if (!this.textures.has(path)) {
      this.textures.set(path, this.assets.image(path, { hd: this.display.hd }).then(image => {
        if (!image) return undefined
        // Once for each picture: the session keeps it.
        if (!image.edged) {
          spreadEdgeColour(image.rgba, image.width, image.height)
          image.edged = true
        }
        return textureFromRgba(this.gl, image.rgba, image.width, image.height)
      }).catch(() => undefined))
    }
    return this.textures.get(path)
  }

  #clearCast(id, now = performance.now()) {
    const active = this.casts.get(id)
    if (active) {
      for (const handle of active.handles) handle?.stop?.()
      active.bar?.remove()
      this.casts.delete(id)
    }
    this.actors.get(id)?.cancelCast?.(now)
  }

  // Lets go of the map textures held so far. `keep` are ones still drawn with.
  #dropTextures(keep = new Set()) {
    const gl = this.gl
    for (const pending of this.textures.values()) pending.then(texture => { if (texture && !keep.has(texture)) gl.deleteTexture(texture) })
    this.textures.clear()
  }

  // How the world is drawn: the choices of the Options window (client/display.mjs).
  setDisplay(display) {
    const before = this.display
    this.display = { ...display }
    this.sprites.sharp = display.sharp
    this.damage.sharp = display.sharp
    if (this.effects) this.effects.clarity = display.effects ?? "full"
    if (this.weather) this.weather.enabled = display.weather !== false && display.effects !== "minimal"
    if (display.smooth !== before.smooth) this.#resmooth()
    if (display.hd !== before.hd) this.#retexture()
  }

  // Packs every sprite again with the smoothing now chosen, one at a time so that the game keeps moving.
  async #resmooth() {
    const token = (this.resmoothing = Symbol())
    for (const pending of [...this.sheets.values()]) {
      const sheet = await pending
      if (this.resmoothing !== token) return
      if (!sheet) continue
      await resmoothSheet(sheet, this.assets, this.display.smooth).catch(() => {})
      await new Promise(resolve => setTimeout(resolve))
    }
  }

  // Gives the map its textures again, of the kind now chosen: the host's sharper ones or the game's own.
  async #retexture() {
    const world = this.world
    const old = new Map(this.textures)
    this.textures.clear()
    const kept = new Set()
    for (const entry of this.worldTextures) {
      const texture = await this.texture(entry.path)
      if (this.world !== world) return
      if (texture) entry.batch.texture = texture
      else kept.add(entry.batch.texture)
    }
    for (const pending of old.values()) pending.then(texture => { if (texture && !kept.has(texture)) this.gl.deleteTexture(texture) })
  }

  // The map's fog from the install's table, unless the player turned it off with /fog as in the original
  // client. The colour behind the map follows the fog, so the far edge fades into it rather than ending.
  showFog(shown) {
    this.fogShown = shown
    this.#applyFog()
  }

  #applyFog() {
    const lighting = this.world.lighting
    const fog = this.fogShown === false ? undefined : this.mapFog
    lighting.fogRange = fog?.range ?? NO_FOG
    lighting.fogColor = fog?.color ?? SKY_COLOR
  }

  // Loads the map and puts the player's own actor at `position`. It is done as soon as there is ground to
  // stand on; the buildings and trees are placed after that, while the game is already drawn (the promise
  // `modelsReady` is settled when they stand).
  async enter({ map, position, character, accountId, progress = () => {} }) {
    this.stop()
    // What the player's own character looks like now: it keeps that from one map to the next. What the
    // character server said at sign-in is out of date once a job was changed or gear put on.
    const worn = this.map !== undefined && accountId === this.selfId ? this.actors.get(this.selfId)?.look : undefined
    this.world.dispose()
    const world = (this.world = new WorldMesh(this.gl))
    this.worldTextures = []
    this.#dropTextures()
    for (const actor of this.actors.values()) this.#removeTag(actor.id)
    this.actors.clear()
    this.questMarkers.clear()
    this.#clearUnits()
    this.selfDead = false
    this.map = map
    this.weather.setMap(map)
    // The damage numbers' pictures, read once from the install when a map is first entered.
    this.damage.load()
    // rAthena tells the character's cart again on every map (clif_spawn and clif_parse_LoadEndAck).
    this.selfCart = 0
    this.selfId = accountId
    this.selfSpeed = undefined
    Object.assign(this.stats, { models: 0, groundTriangles: 0, modelTriangles: 0, waterCubes: 0 })
    const base = `data/${map}`
    progress("Reading the map…")
    // Where a character can walk is the server's to say; without its word, the map file's.
    // The install's fog table is read once and kept; an install without one draws every map clear.
    this.fogTable ??= Promise.resolve(this.assets.bytes("data/fogparametertable.txt"))
      .then(bytes => (bytes ? parseFogTable(bytes) : new Map())).catch(() => new Map())
    const [rswBytes, gndBytes, gatBytes, serverCells, fogTable] = await Promise.all([
      this.assets.bytes(`${base}.rsw`), this.assets.bytes(`${base}.gnd`), this.assets.bytes(`${base}.gat`),
      Promise.resolve(this.assets.serverCells?.(map)).catch(() => undefined), this.fogTable,
    ])
    if (!rswBytes || !gndBytes || !gatBytes) throw new Error(`${map} is missing from the game files.`)
    // A newer change of map has taken over while this one was read.
    if (this.world !== world) return
    this.gnd = parseGnd(gndBytes)
    this.gat = parseGat(gatBytes)
    this.rsw = parseRsw(rswBytes, this.gnd)
    this.serverCells = serverCells
    this.water.load(this.gnd, this.rsw, this.assets)
    // The map's own sounds. Each repeats on its own, so they start spread out, not all at once.
    this.ambient = this.rsw.sounds.filter(sound => sound.file).map(sound => {
      const cycle = (sound.cycle > 0 ? sound.cycle : 4) * 1000
      return {
        file: sound.file, point: sound.position, range: Math.max(1, sound.range / RO_UNITS_PER_WORLD_UNIT),
        volume: Math.min(1, sound.volume > 0 ? sound.volume : 1), cycle, next: performance.now() + Math.random() * cycle,
      }
    })

    const { light } = this.rsw
    if (light) {
      world.lighting.diffuse = light.diffuse.map(value => Math.min(1, value))
      world.lighting.ambient = light.ambient.map(value => Math.min(1, value))
      if (light.direction) world.lighting.sunDirection = light.direction
    }
    this.mapFog = fogFor(fogTable, map)
    this.#applyFog()

    this.stats.waterCubes = this.water.cubes
    progress("Building the ground…")
    const mesh = buildGroundMesh(this.gnd)
    world.setLightmap(mesh.lightmap)
    const groundTextures = await Promise.all(mesh.textures.map(path => this.texture(`data/texture/${path}`)))
    if (this.world !== world) return
    for (const group of mesh.groups) {
      const batch = world.addBatch(group, groundTextures[group.textureIndex], { lightmapped: true })
      this.worldTextures.push({ path: `data/texture/${mesh.textures[group.textureIndex]}`, batch })
      this.stats.groundTriangles += group.positions.length / 9
    }
    this.#placeSelf({ position, character, accountId, look: worn })
    this.camera.target = this.#worldOf(position)
    this.start()
    this.modelsReady = this.#placeModels(world, this.rsw).catch(error => console.warn(`The buildings of ${map} were not placed: ${error.message}`))
  }

  // Buildings and trees: every placed model baked into world space and merged by texture, so that the
  // map is a handful of draw calls. The game is already being drawn, so this works a few milliseconds at
  // a time and gives way to the picture in between; the models appear together when all of them are ready.
  async #placeModels(world, rsw) {
    const { animatedNodeBatchCount, animatedNodeDelta, animatedNodeIndices, buildModelMesh, instanceMatrix, multiplyMatrices, parseRsm } = await import("../formats/rsm.mjs")
    const current = () => this.world === world
    const pause = breather()

    // 1. The model files. A model stays read for the maps that follow: towns share their trees and lamps.
    if (this.models.size > modelsKept) this.models.clear()
    const queue = [...new Set(rsw.models.map(model => model.filename))]
    const maxAnimatedInstances = 8
    const maxAnimatedBatches = 48
    const instanceCounts = new Map()
    for (const model of rsw.models) instanceCounts.set(model.filename, (instanceCounts.get(model.filename) ?? 0) + 1)

    const worker = async () => {
      while (queue.length && current()) {
        const name = queue.pop()
        if (this.models.has(name)) continue
        let mesh
        try {
          const bytes = await this.assets.bytes(`data/model/${name.replaceAll("\\", "/")}`)
          await pause()
          if (bytes) {
            const parsed = parseRsm(bytes)
            const animNodes = animatedNodeIndices(parsed)
            const full = buildModelMesh(parsed)
            if (animNodes.length) {
              // Keep parsed RSM metadata and split per-node meshes lazily only if this model is chosen to animate.
              full.rsm = parsed
              full.animNodes = animNodes
            }
            mesh = full
          }
        } catch (error) {
          console.warn(`Skipped model ${name}: ${error.message}`)
        }
        this.models.set(name, mesh)
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    if (!current()) return

    // Only animate rare hero props (buildings, clock towers, signs, flags) and cap total animated draw calls.
    // Mass-repeated trees/grass stay merged in static batches so fields like cmd_fild01/pay_fild08 never explode draw calls.
    const animatedModels = new Set()
    let plannedAnimBatches = 0
    for (const [name, count] of instanceCounts) {
      if (count > maxAnimatedInstances) continue
      const mesh = this.models.get(name)
      if (!mesh?.animNodes?.length) continue
      const needed = count * (mesh.animated
        ? mesh.animated.parts.reduce((sum, part) => sum + part.mesh.groups.length, 0)
        : animatedNodeBatchCount(mesh.rsm, mesh.animNodes))
      if (needed > 0 && plannedAnimBatches + needed <= maxAnimatedBatches) {
        if (!mesh.animated) {
          const animSet = new Set(mesh.animNodes)
          mesh.staticOnly = buildModelMesh(mesh.rsm, { includeNode: idx => !animSet.has(idx) })
          mesh.animated = {
            rsm: mesh.rsm,
            parts: mesh.animNodes.map(nodeIndex => ({
              nodeIndex,
              mesh: buildModelMesh(mesh.rsm, { includeNode: idx => idx === nodeIndex }),
            })),
          }
        }
        animatedModels.add(name)
        plannedAnimBatches += needed
      }
    }

    // 2. How much room every texture's models need, so that each batch is one block of memory.
    const sizes = new Map()
    for (const model of rsw.models) {
      const mesh = this.models.get(model.filename)
      if (!mesh) continue
      const source = animatedModels.has(model.filename) ? mesh.staticOnly : mesh
      for (const group of source.groups) {
        const key = source.textures[group.textureIndex] ?? ""
        sizes.set(key, (sizes.get(key) ?? 0) + group.positions.length / 3)
      }
    }
    const batches = new Map([...sizes].map(([key, count]) => [key, {
      positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), uvs: new Float32Array(count * 2), filled: 0,
    }]))

    // 3. Every placed model, moved to where it stands.
    let placed = 0
    for (const model of rsw.models) {
      const mesh = this.models.get(model.filename)
      if (!mesh) continue
      const source = animatedModels.has(model.filename) ? mesh.staticOnly : mesh
      const matrix = instanceMatrix(model, mesh.bounds, mesh.recentre)
      for (const group of source.groups) {
        const batch = batches.get(source.textures[group.textureIndex] ?? "")
        const { positions, normals, uvs } = batch
        const count = group.positions.length / 3
        let at = batch.filled * 3
        for (let i = 0; i < count; i++, at += 3) {
          const x = group.positions[i * 3]
          const y = group.positions[i * 3 + 1]
          const z = group.positions[i * 3 + 2]
          positions[at] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]
          positions[at + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]
          positions[at + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]
          const nx = group.normals[i * 3]
          const ny = group.normals[i * 3 + 1]
          const nz = group.normals[i * 3 + 2]
          normals[at] = matrix[0] * nx + matrix[4] * ny + matrix[8] * nz
          normals[at + 1] = matrix[1] * nx + matrix[5] * ny + matrix[9] * nz
          normals[at + 2] = matrix[2] * nx + matrix[6] * ny + matrix[10] * nz
        }
        uvs.set(group.uvs, batch.filled * 2)
        batch.filled += count
      }
      if (++placed % 24 === 0) {
        await pause()
        if (!current()) return
      }
    }

    // 4. Their textures, and then all of it into the world at once.
    const entries = [...batches]
    const textures = await Promise.all(entries.map(([path]) => (path ? this.texture(`data/texture/${path}`) : undefined)))
    if (!current()) return
    entries.forEach(([path, batch], index) => {
      const added = world.addBatch({ positions: batch.positions, normals: batch.normals, uvs: batch.uvs }, textures[index], { lightmapped: false })
      if (path) this.worldTextures.push({ path: `data/texture/${path}`, batch: added })
      this.stats.modelTriangles += batch.positions.length / 9
    })

    // 5. Animated hero RSM nodes get their own GPU batches driven by cached keyframe delta matrices.
    const animatedPlacements = []
    for (const model of rsw.models) {
      if (!animatedModels.has(model.filename)) continue
      const mesh = this.models.get(model.filename)
      if (!mesh?.animated) continue
      const baseMatrix = instanceMatrix(model, mesh.bounds, mesh.recentre)
      for (const part of mesh.animated.parts) {
        for (const group of part.mesh.groups) {
          const texPath = mesh.textures[group.textureIndex]
          animatedPlacements.push({
            rsm: mesh.animated.rsm,
            nodeIndex: part.nodeIndex,
            baseMatrix,
            group,
            texPath,
          })
        }
      }
    }
    if (animatedPlacements.length) {
      const animTextures = await Promise.all(animatedPlacements.map(item => (item.texPath ? this.texture(`data/texture/${item.texPath}`) : undefined)))
      if (!current()) return
      animatedPlacements.forEach((item, index) => {
        const scratch = new Float32Array(16)
        const modelMatrix = new Float32Array(item.baseMatrix)
        const added = world.addBatch(
          { positions: item.group.positions, normals: item.group.normals, uvs: item.group.uvs },
          animTextures[index],
          {
            lightmapped: false,
            modelMatrix,
            update: (now, out) => {
              animatedNodeDelta(item.rsm, item.nodeIndex, now, scratch)
              multiplyMatrices(item.baseMatrix, scratch, out)
            },
          },
        )
        if (item.texPath) this.worldTextures.push({ path: `data/texture/${item.texPath}`, batch: added })
        this.stats.modelTriangles += item.group.positions.length / 9
      })
    }
    this.stats.models = placed
  }

  // Forgets everyone and everything lying around, except the player's own actor.
  #clearUnits() {
    for (const actor of this.actors.values()) {
      if (actor.id !== this.selfId) this.#removeTag(actor.id)
    }
    const self = this.actors.get(this.selfId)
    self?.stopPerformance()
    this.actors.clear()
    if (self) this.actors.set(self.id, self)
    for (const key of this.spirits.keys()) if (key !== this.selfId) this.spirits.delete(key)
    this.corpses = []
    this.groundItems.clear()
    for (const floater of this.floaters) floater.element.remove()
    this.floaters = []
    this.damage.clear()
    this.later = []
    this.effects.clear()
    for (const unit of this.units.values()) unit.effect.stop()
    this.units.clear()
    this.unitAnchors?.clear()
    this.performanceCells.clear()
    this.optionVisuals.clear()
    this.ailmentVisuals.clear()
    this.devotions.clear()
    this.recentFx.clear()
    this.setHover(undefined)
  }

  // A move within the map that is already loaded (a warp, or coming back to life at the save point).
  warp(position) {
    this.#clearUnits()
    const self = this.actors.get(this.selfId)
    if (!self) return
    const now = performance.now()
    self.revive(now)
    self.teleport(position, now)
    this.selfDead = false
    this.camera.target = this.#worldOf(position)
  }

  heightAt = (x, y) => (this.gat ? sampleAltitude(this.gat, x + 0.5, y + 0.5) : 0)

  // The height of the ground at a world point (x, z), a hair above it so a mark lying there shows.
  #groundAt = (x, z) => (this.gat ? sampleAltitude(this.gat, x, -z) : 0) + 0.05

  #worldOf(cell) {
    return [cell.x + 0.5, this.heightAt(cell.x, cell.y), -(cell.y + 0.5)]
  }

  async #sheetFor(path, palettePath, actPath = path) {
    const key = `${path}|${palettePath ?? ""}|${actPath}`
    if (!this.sheets.has(key)) {
      this.sheets.set(key, loadSheet(this.gl, this.assets, path, palettePath, this.display.smooth, actPath).then(sheet => {
        if (!sheet) console.warn(`Missing sprite files: ${path}`)
        return sheet
      }).catch(error => {
        // A failed download must be allowed another try when this look is requested again.
        this.sheets.delete(key)
        console.warn(`Could not load sprite ${path}: ${error.message}`)
        return undefined
      }))
    }
    return this.sheets.get(key)
  }

  // The first of `paths` the game files have, as a sprite sheet, recoloured with `palette` when given.
  async #firstSheet(paths, palette) {
    for (const path of paths) {
      const sheet = await this.#sheetFor(`data/sprite/${path}`, palette)
      if (sheet) return sheet
    }
    return undefined
  }

  // Every sprite a player is drawn with: body and head, then what they wear.
  async #lookSheets(look) {
    const parts = Object.entries(await lookSprites(this.locale, look))
    const palettes = lookPalettes(this.locale, look)
    const loaded = await Promise.all(parts.map(([part, paths]) => this.#firstSheet(paths, palettes[part])))
    const sheets = {}
    parts.forEach(([part], index) => { if (loaded[index]) sheets[part] = loaded[index] })
    return sheets
  }

  // The look the player's own character has now, for the Equipment window's portrait.
  get selfLook() {
    return this.actors.get(this.selfId)?.look
  }

  // What the player's own character holds, by item id, as its own inventory says. The character server
  // describes a character by what it wore when it was last saved, which for a new one is nothing.
  setSelfGear({ weapon = 0, shield = 0 }) {
    const self = this.actors.get(this.selfId)
    if (!self?.look || (self.look.weapon === weapon && self.look.shield === shield)) return
    self.look.weapon = weapon
    self.look.shield = shield
    this.#dress(self)
  }

  // Shows the cart `type` behind a merchant, or none for 0; a newer change wins over one still loading.
  #pushCart(actor, type) {
    const job = actor.look?.job
    if (actor.cart === type && actor.cartJob === job) return
    actor.cart = type
    actor.cartJob = job
    const token = (actor.carting = Symbol())
    const files = cartSprite(type, job)
    if (!files) { actor.cartSheet = undefined; return }
    this.#sheetFor(`data/sprite/${files.sprite}`, undefined, `data/sprite/${files.act ?? files.sprite}`).then(sheet => {
      if (actor.carting === token) actor.cartSheet = sheet
    })
  }

  // Loads the sprites for an actor's current look; a newer change wins over an older one still loading.
  #dress(actor) {
    const look = { ...actor.look }
    const token = (actor.dressing = Symbol())
    // A baby's or a Super Novice's cart is drawn from other files, so a job change may change the cart.
    if (actor.cart) this.#pushCart(actor, actor.cart)
    this.#lookSheets(look).then(sheets => {
      if (sheets.body && actor.dressing === token) {
        actor.sheets = sheets
        actor.weaponKind = this.locale.weaponKind(look.weapon ?? 0)
      }
    })
  }

  async #placeSelf({ position, character, accountId, look }) {
    const actor = new Actor({
      id: accountId, kind: "player", name: character.name, self: true, cell: position, sex: character.sex, speed: this.selfSpeed,
    })
    actor.characterId = character.id
    actor.look = look ? { ...look } : lookOf(character, character.sex)
    if (this.spectating) actor.option = spectatorHide
    if (this.partyName) actor.partyName = this.partyName
    if (this.selfGuild) Object.assign(actor, this.selfGuild)
    const keptSpirits = this.spirits.get(accountId)
    if (keptSpirits) actor.spirits = { ...keptSpirits }
    this.actors.set(accountId, actor)
    if (this.selfDead) actor.die(-Infinity)
    this.#tag(actor)
    this.#dress(actor)
    if (this.selfCart) this.#pushCart(actor, this.selfCart)
  }

  // ---- entities ----

  async #creatureSheets(event, accessory = 0) {
    if (event.job === portalJob || unseenJobs.has(event.job)) return {}
    const entity = this.locale.entity(event.job)
    if (!entity?.sprite) return {}
    const sprite = `data/sprite/${entity.sprite}`
    // A pet wearing its accessory moves its own pictures with the accessory's act file (petinfo).
    const worn = kindOf[event.kind] === "pet" && accessory ? this.locale.petAccessory(accessory) : undefined
    const dressed = worn && await this.#sheetFor(sprite, undefined, `data/sprite/${worn}`)
    return { body: dressed || await this.#sheetFor(sprite) }
  }

  handle(event, now = performance.now()) {
    if (!this.map) return
    switch (event.type) {
      case "parameter": {
        if (event.values.speed > 0) {
          this.selfSpeed = event.values.speed
          const self = this.actors.get(this.selfId)
          if (self) self.speed = this.selfSpeed
        }
        break
      }
      case "entity": {
        let actor = this.actors.get(event.id)
        const kind = kindOf[event.kind] ?? "npc"
        const fresh = !actor
        if (fresh) {
          // Back before they had faded: they are seen once.
          this.corpses = this.corpses.filter(left => left.id !== event.id || left.dead)
          actor = new Actor({ id: event.id, kind, name: event.name, cell: event.from, speed: event.speed, sex: event.sex })
          const keptSpirits = this.spirits.get(event.id)
          if (keptSpirits) actor.spirits = { ...keptSpirits }
          this.actors.set(event.id, actor)
          if (kind === "player") {
            actor.characterId = event.characterId
            actor.look = lookOf(event, event.sex === 1 ? "Male" : "Female")
            const member = !actor.self ? this.partyMembers?.get(actor.id) : undefined
            if (member) {
              actor.partyName = this.partyName || actor.partyName
              actor.inOwnParty = true
            }
            this.#dress(actor)
          } else {
            // What the server's database says of this kind of monster: its level and full health.
            const kindOfIt = this.locale.entity(event.job)
            actor.job = event.job
            actor.level = kindOfIt?.level
            actor.fullHp = kindOfIt?.hp
            actor.accessory = event.headBottom ?? 0
            this.#creatureSheets(event, actor.accessory).then(sheets => { actor.sheets = sheets })
            actor.unseen = unseenJobs.has(event.job)
            // A portal lasts as long as the server has it in the player's sight.
            if (event.job === portalJob) {
              actor.portal = true
              this.effects.portal(() => (this.actors.get(actor.id) === actor ? actor.anchorPoint(this.heightAt, performance.now()) : undefined), { start: now })
            }
          }
          this.#tag(actor)
        } else if (actor.look && kind === "player") {
          // Seen again: what they wear may have changed while they were out of sight.
          const look = lookOf(event, actor.look.sex)
          if (Object.keys(look).some(key => look[key] !== actor.look[key])) {
            actor.look = look
            this.#dress(actor)
          }
        }
        if (kind === "player" && !actor.self && event.guildId !== undefined && (actor.guildId !== event.guildId || actor.emblem !== event.emblem)) {
          actor.guildId = event.guildId
          actor.emblem = event.emblem
          if (!event.guildId) Object.assign(actor, { guildName: "", guildPosition: "" })
          this.#tag(actor)
        }
        actor.intravision = this.actors.get(this.selfId)?.buffs.has(clairvoyanceStatus) ?? false
        if (fresh && this.performanceCells.has(actor.id)) actor.startPerformance(now)
        actor.name = event.name || actor.name
        actor.speed = event.speed || actor.speed
        actor.opt1 = event.opt1 ?? actor.opt1
        actor.opt2 = event.opt2 ?? actor.opt2
        this.#showAilments(actor, now, false)
        this.#setOptions(actor, event.effect ?? actor.option, now, false)
        if (event.direction !== undefined) actor.direction = spriteDirection(event.direction)
        if (event.headDirection !== undefined) actor.headDir = headPose(event.headDirection)
        const partyMember = !actor.self ? this.partyMembers?.get(actor.id) : undefined
        if (event.maxHp > 0) this.#setHealth(actor, event.hp, event.maxHp)
        else if (partyMember?.maxHp > 0) this.#setHealth(actor, partyMember.hp, partyMember.maxHp)
        else if (fresh && kind === "monster") this.#showHealth(actor)
        if (partyMember?.maxSp > 0) this.#setMana(actor, partyMember.sp, partyMember.maxSp)
        if (event.dead && !actor.dead) {
          actor.die(-Infinity)
          this.#showHealth(actor)
          this.#showMana(actor)
        } else if (!event.dead && actor.dead) {
          actor.revive(now)
          this.#showHealth(actor)
          this.#showMana(actor)
        }
        actor.sitting = Boolean(event.sitting)
        if (event.walking) this.#walkActor(actor, event.from, event.to, now)
        else if (!fresh) actor.stopAt(event.to, now)
        // The server never announces one's own arrival to oneself, and the original client shows no light for it.
        if (event.appeared && fresh && kind === "player" && !actor.self && actor.opacity(now) > 0) this.#playAt(arrivalEffect, actor, now)
        break
      }
      case "vanish": {
        const actor = this.actors.get(event.id)
        const died = event.reason === 1
        if (event.id === this.selfId) {
          this.selfDead = died
          if (died && actor) {
            this.#clearOptionVisuals(event.id)
            actor.die(now)
            this.#voice(actor, "die", now)
          }
          break
        }
        if (!actor) break
        if (died && actor.kind === "player") {
          this.#clearOptionVisuals(event.id)
          actor.die(now) // a fallen player stays where they fell until they return to their save point
          this.#showHealth(actor)
          this.#showMana(actor)
          this.#voice(actor, "die", now)
          break
        }
        this.actors.delete(event.id)
        this.#clearOptionVisuals(event.id)
        this.devotions.delete(event.id)
        this.#removeTag(event.id)
        if (this.hovered?.actor === actor) this.setHover(undefined)
        if (died && actor.sheets?.body) {
          actor.die(now)
          actor.fade = { start: now + actor.dieDuration() + corpseRestMs, duration: corpseFadeMs }
          this.corpses.push(actor)
        } else if ((leavingReasons.has(event.reason) || event.reason === outOfSightReason) && actor.sheets?.body && actor.opacity(now) > 0) {
          if (leavingReasons.has(event.reason)) this.#playAt(teleportEffect, actor, now)
          actor.fade = { start: now, duration: leavingFadeMs }
          this.corpses.push(actor)
        }
        break
      }
      case "look": {
        const actor = this.actors.get(event.id)
        const part = lookParts[event.part]
        if (!actor?.look || !part) break
        actor.look[part] = event.value
        if (part === "weapon") actor.look.shield = event.value2
        this.#dress(actor)
        break
      }
      case "revive": {
        if (event.id === this.selfId) this.selfDead = false
        const actor = this.actors.get(event.id)
        if (actor) {
          actor.revive(now)
          this.#showHealth(actor)
          this.#showMana(actor)
        }
        break
      }
      case "attack": {
        const source = this.actors.get(event.source)
        const target = this.actors.get(event.target)
        const effect = skillLook(event.skill)
        const primary = !event.splash || !effect?.bowRelease
        if (!effect?.notifyOnly && !effect?.impactOnly && primary) {
          if (this.casts.has(event.source)) this.#clearCast(event.source, now)
          source?.attack(target?.position(now), now, event.attackMotion, event.skill)
        }
        const hits = Math.max(1, event.hits || 1)
        const isChamp = source?.look?.job === 4016
        const playBuiltin = (name, at, extra) => this.effects.playBuiltin(name === "asura" ? (isChamp ? "asura_champ" : "asura_monk") : name, at, extra)
        const casterOnce = primary && (!event.skill || this.#onceFx(`c:${event.source}:${event.skill}`, now, 240))
        if (casterOnce) {
          if (effect?.self && !effect.selfOnUse && source && this.#onceFx(`fx:${event.source}:${effect.self}`, now, 240)) {
            this.effects.play(effect.self, this.#follow(source), { start: now })
          }
          if (effect?.selfBuiltin && source && this.#onceFx(`fx:${event.source}:${effect.selfBuiltin}`, now, 240)) {
            playBuiltin(effect.selfBuiltin, this.#follow(source), { start: now, count: hits, to: target ? this.#follow(target) : undefined })
          }
          if (effect?.quake && (source || target)) this.camera.shake(effect.quake, 380, now + (effect.quakeDelay ?? 0))
        }
        if (effect?.releaseBuiltin && source && target && (casterOnce || effect.releaseBuiltin !== "grimtooth_trail")) {
          // The slash and spikes run along the line of attack at release, even if either actor moves.
          const from = source.anchorPoint(this.heightAt, now)
          const to = target.anchorPoint(this.heightAt, now)
          playBuiltin(effect.releaseBuiltin, () => from, { start: now, to: () => to, ground: this.#groundAt })
        }
        if (effect?.targetBuiltin && !effect.targetOnUse && target) playBuiltin(effect.targetBuiltin, this.#follow(target), { start: now, count: hits })
        const weapon = source?.kind === "player" ? this.locale.weaponKind(source.look?.weapon ?? 0) : undefined
        const projectile = effect?.projectile ?? ((!event.skill || event.skill === 499) && weapon === 11 ? "projectile_arrow" : undefined)
        let delay = Math.max(hitDelay(event.attackMotion), effect?.hitDelay ?? 0)
        if (source && target && source !== target) {
          const from = source.anchorPoint(this.heightAt, now)
          const to = target.anchorPoint(this.heightAt, now)
          if (effect?.damageBuiltin) {
            playBuiltin(effect.damageBuiltin, () => from, { start: now, to: () => to, ground: this.#groundAt })
            delay = Math.max(delay, 624)
          }
          if (projectile && primary) {
            const flight = projectile === "projectile_arrow"
              ? Math.max(24, Math.min(192, Math.hypot(to[0] - from[0], to[2] - from[2]) * 24))
              : projectile === "projectile_spear" || projectile === "projectile_shield" ? 140
              : projectile === "projectile_shield_chain" ? 290 : projectile.startsWith("thrown:") ? 200 : 240
            const release = projectile === "projectile_arrow" ? hitDelay(event.attackMotion) : 0
            playBuiltin(projectile, () => from, { start: now + release, to: this.#follow(target), duration: flight })
            delay = Math.max(delay, release + flight)
          }
          if (effect?.falcon && casterOnce) this.#sendFalcon(source, to, now)
        }
        // A skill makes its own sound where it lands; a plain blow sounds like the weapon that is swung.
        const cast = event.skill && !effect?.notifyOnly ? skillSound(event.skill) : undefined
        if (cast && ((!effect?.area && (!effect.hitSound || effect.attackSound) && casterOnce) || (effect?.impactOnly && !effect.groundSound))) {
          this.#sound(cast, effect.soundAtCaster ? source ?? target : target ?? source, now)
        }
        else if (!event.skill && weapon !== undefined) this.#sound(swingSound(weapon), source, now)
        if (!target) break
        if (effect?.attackTarget) this.effects.play(effect.attackTarget, this.#follow(target), { start: now + delay })
        const playHit = (time, first = false) => {
          if (event.damage <= 0 && !effect?.impactOnly) return
          if (effect?.hitTurn) target.direction = (target.direction + effect.hitTurn) % 8
          if (effect?.hitSound) this.#sound(`${effect.hitSound}.wav`, target, time)
          if (first && effect?.firstHitSound) {
            this.#sound(`${effect.firstHitSound}.wav`, target, time)
            const at = target.anchorPoint(this.heightAt, time)
            playBuiltin("ruwach_hit", () => at, { start: time })
          }
          if (effect?.hitBuiltin) {
            const point = effect.hitBuiltin === "grimtooth_spikes" ? target.anchorPoint(this.heightAt, time) : undefined
            playBuiltin(effect.hitBuiltin, point ? () => point : this.#follow(target), { start: time, ground: this.#groundAt })
          }
          if (effect?.hit) {
            const at = effect.impactOnly ? this.#spot(this.units.get(event.source) ?? target.position(time)) : this.#follow(target)
            this.effects.play(effect.hit, at, { start: time })
          }
        }
        this.later.push({
          at: now + delay,
          run: time => {
            // A plain blow, and a physical skill (Bash, Mammonite, Sonic Blow, Double Strafe...), sound like the weapon
            // landing, on top of the skill's own sound, as in the original client: once for each hit, so a Double
            // Attack or a Sonic Blow is heard as many times as its numbers show. Spells do not, and neither does a
            // skill whose own hit sound already is a weapon's.
            const physical = event.skill && this.locale.skill?.(event.skill)?.physical
            const weaponHit = weapon !== undefined && (event.skill
              ? physical && !effect?.notifyOnly && !effect?.hitSound?.startsWith("_hit_")
              : !cast && !effect?.hitSound && !effect?.element && !effect?.notifyOnly)
            if (event.damage > 0) {
              if (weaponHit) this.#sound(hitSound(weapon), target, time)
              if (target.kind === "player") {
                this.#sound(armorSound(target.look?.job ?? 0), target, time, 0.8)
                this.#voice(target, "damage", time)
              }
            }
            if (event.damage > 0) target.hurt(time, event.damageMotion)
            playHit(time, true)
            if (!effect?.hit && !effect?.hitBuiltin && !effect?.attackTarget && !effect?.impactOnly && !effect?.noGenericHit
              && (event.critical || (event.skill && event.damage > 0))) this.effects.play("hit", this.#follow(target), { start: time })
            const tone = event.target === this.selfId ? "taken" : event.critical ? "critical" : event.source === this.selfId ? "dealt" : "other"
            if (event.damage > 0 && hits > 1) {
              // The hits of one blow appear 0.2 seconds apart, each putting up the running total over the target, the last
              // the whole amount (the original client: Double Attack, Sonic Blow, Cold Bolt; damage.mjs).
              const shownHits = Math.min(hits, MOST_HITS)
              const perHit = Math.max(1, Math.floor(event.damage / hits))
              const spacing = this.damage.ready ? hitPace(shownHits) : effect?.hitTurn ? 200 : Math.min(130, Math.max(70, Math.floor(420 / shownHits)))
              for (let i = 0; i < shownHits; i++) {
                const when = time + i * spacing
                const sofar = i + 1 === shownHits ? event.damage : perHit * (i + 1)
                const show = t => {
                  this.#hitNumber(target, perHit, tone, event.critical, t)
                  if (this.damage.ready) this.damage.total(target, sofar, t, this.#feet)
                }
                if (i === 0) show(time)
                else this.later.push({ at: when, run: t => {
                  show(t)
                  if (weaponHit) this.#sound(hitSound(weapon), target, t)
                  if (effect?.hitTurn || (effect?.hitBuiltin && i < 5)) playHit(t)
                } })
              }
              if (!this.damage.ready) this.later.push({ at: time + shownHits * spacing + 40, run: t => this.#float(target, String(event.damage), "total", t) })
            } else if (event.damage > 0) {
              this.#hitNumber(target, event.damage, tone, event.critical, time)
            } else if (this.damage.ready) {
              // LUCKY!! over the one who dodged; a Miss over the one who swung, red when it is the player's own.
              const swinger = this.actors.get(event.source)
              if (event.lucky) this.damage.lucky(target, time, this.#head)
              else if (swinger) this.damage.miss(swinger, event.source === this.selfId, time, this.#feet)
            } else {
              this.#float(target, event.lucky ? "Lucky" : "Miss", "miss", time)
            }
          },
        })
        break
      }
      case "health": {
        const actor = this.actors.get(event.id)
        if (actor) this.#setHealth(actor, event.hp, event.maxHp)
        break
      }
      case "posture":
        this.actors.get(event.id)?.sit(event.sitting, now)
        break
      case "pickUp":
        this.actors.get(event.id)?.pickUp(now)
        break
      case "turn": {
        const actor = this.actors.get(event.id)
        if (actor && !actor.path) {
          actor.direction = spriteDirection(event.direction)
          actor.headDir = headPose(event.headDirection)
        }
        break
      }
      case "recovery": {
        const self = this.actors.get(this.selfId)
        if (self && event.amount > 0) this.#heal(self, event.amount, event.stat === "sp", now)
        break
      }
      case "skillEffect": {
        const target = this.actors.get(event.target)
        const unit = this.units.get(event.target)
        const source = this.actors.get(event.source)
        const wasCasting = this.casts.has(event.source)
        if (wasCasting) this.#clearCast(event.source, now)
        const effect = skillLook(event.skill)
        if (effect?.perform) {
          if (event.ok !== false) this.#startPerformance(source, event.skill, now, target)
          break
        }
        if (effect?.notifyOnly && event.ok === false) break
        if (!effect?.noUseMotion && !effect?.impactOnly) source?.skillMotion(now, { skill: event.skill, towards: target && target !== source ? target.position(now) : undefined })
        if (target && event.amount > 0 && healingSkills.has(event.skill)) this.#heal(target, event.amount, false, now)
        const isChamp = source?.look?.job === 4016
        const playBuiltin = (name, at, extra) => this.effects.playBuiltin(name === "asura" ? (isChamp ? "asura_champ" : "asura_monk") : name, at, { start: now, ...extra })
        if (effect?.target && target && (!effect.self || target !== source)) this.effects.play(effect.target, this.#follow(target), { start: now })
        else if (effect?.target && unit) this.effects.play(effect.target, this.#spot(unit), { start: now })
        if (effect?.impactOnly && !effect.groundSound && target && event.ok !== false) {
          const point = this.units.get(event.source) ?? target.position(now)
          if (effect.hit) this.effects.play(effect.hit, this.#spot(point), { start: now })
          if (effect.hitSound) this.#sound(`${effect.hitSound}.wav`, this.#worldOf(point), now)
        }
        if (effect?.targetBuiltin && target && (!effect.selfBuiltin || target !== source)) playBuiltin(effect.targetBuiltin, this.#follow(target))
        if (effect?.self && source && this.#onceFx(`fx:${event.source}:${effect.self}`, now, 240)) this.effects.play(effect.self, this.#follow(source), { start: now })
        if (effect?.selfBuiltin && source && this.#onceFx(`fx:${event.source}:${effect.selfBuiltin}`, now, 240)) {
          playBuiltin(effect.selfBuiltin, this.#follow(source), { to: target && target !== source ? this.#follow(target) : undefined })
        }
        if (effect?.falcon && source && target !== source && target) this.#sendFalcon(source, target.anchorPoint(this.heightAt, now), now)
        if (effect?.quake && (source || target)) this.camera.shake(effect.quake, 380, now + (effect.quakeDelay ?? 0))
        if (!effect?.soundAtCaster || this.#onceFx(`c:${event.source}:${event.skill}`, now, 240)) {
          this.#sound(skillSound(event.skill), effect?.soundAtCaster ? source ?? target : target ?? (unit ? this.#worldOf(unit) : source), now)
        }
        break
      }
      case "groundSkill": {
        const source = this.actors.get(event.source)
        if (this.casts.has(event.source)) this.#clearCast(event.source, now)
        const effect = skillLook(event.skill)
        if (effect?.perform) {
          this.#startPerformance(source, event.skill, now, this.#worldOf(event))
          break
        }
        if (!effect?.bowRelease) source?.skillMotion(now, { skill: event.skill, towards: event })
        if (source && effect?.falcon) this.#sendFalcon(source, this.#worldOf(event), now)
        if (effect?.ground) {
          const groundFx = Array.isArray(effect.ground) ? effect.ground[Math.floor(Math.random() * effect.ground.length)] : effect.ground
          this.effects.play(groundFx, this.#spot(event), { start: now })
        }
        if (effect?.groundBuiltin && this.#onceFx(`fx:${event.source}:${effect.groundBuiltin}`, now, 240)) {
          this.effects.playBuiltin(effect.groundBuiltin, this.#spot(event), { start: now })
        } else if (effect?.selfBuiltin && source && this.#onceFx(`fx:${event.source}:${effect.selfBuiltin}`, now, 240)) {
          this.effects.playBuiltin(effect.selfBuiltin, this.#follow(source), { start: now })
        }
        if (effect?.floor) this.effects.play(effect.floor, this.#spot(event), { start: now, flat: true })
        if (effect?.quake) this.camera.shake(effect.quake, 380, now)
        if (!effect?.impactOnly || effect.groundSound) this.#sound(skillSound(event.skill), this.#worldOf(event), now)
        break
      }
      case "spirits": {
        const next = { count: event.count, kind: event.kind, element: event.element ?? 0 }
        if (event.count > 0) this.spirits.set(event.id, next)
        else this.spirits.delete(event.id)
        const actor = this.actors.get(event.id)
        if (actor) actor.spirits = next
        break
      }
      case "devotion":
        if (event.targets.length) this.devotions.set(event.id, event.targets)
        else this.devotions.delete(event.id)
        break
      case "specialEffect": {
        const actor = this.actors.get(event.id)
        const unit = actor ? undefined : (this.units.get(event.id) ?? this.unitAnchors?.get(event.id))
        const look = specialEffects[event.effect]
        if ((!actor && !unit) || !look) break
        if (look.option) {
          if (actor && !(actor.option & look.option)) this.#showOptionEffect(actor, look.option, now, true, 12200)
          break
        }
        const chosenEffect = Array.isArray(look.effect) ? look.effect[Math.floor(Math.random() * look.effect.length)] : look.effect
        const fxKey = look.builtin ?? (Array.isArray(look.effect) ? look.effect[0] : look.effect)
        if (fxKey && !this.#onceFx(`fx:${event.id}:${fxKey}`, now, 240)) break
        const anchor = actor ? this.#follow(actor) : this.#spot(unit)
        const soundAt = actor ?? this.#worldOf(unit)
        if (look.builtin) this.effects.playBuiltin(look.builtin, anchor, { start: now })
        else if (chosenEffect) this.effects.play(chosenEffect, anchor, { start: now })
        if (look.quake) this.camera.shake(look.quake, 380, now)
        if (look.sound) this.#sound(`${look.sound}.wav`, soundAt, now)
        break
      }
      case "mvp": {
        const winner = this.actors.get(event.id) ?? this.actors.get(this.selfId)
        if (winner && this.#onceFx(`fx:${winner.id}:mvp`, now, 500)) {
          this.effects.play("mvp", this.#follow(winner), { start: now })
          this.#sound("effect/st_mvp.wav", winner, now, 1.0)
        }
        break
      }
      case "stateChange": {
        const actor = this.actors.get(event.id)
        if (!actor) break
        const prev1 = actor.opt1
        const prev2 = actor.opt2
        actor.opt1 = event.opt1
        actor.opt2 = event.opt2
        this.#setOptions(actor, event.option, now)
        // The original client shows no words for an ailment. Stun, sleep, curse and silence keep their picture over
        // the head while they last; the others still play an animation once when they begin.
        this.#showAilments(actor, now, true)
        const ailmentFx = []
        if (event.opt1 !== prev1) {
          // Stone Curse flashes as it lands (opt1 6, the stone setting), as the original client shows it, and not
          // again when the stone hardens.
          const opt1Effects = { 6: "stonecurse", 7: "firehit1" }
          if (opt1Effects[event.opt1]) ailmentFx.push(opt1Effects[event.opt1])
        }
        const new2 = event.opt2 & ~prev2
        if (new2 & 0x0001) ailmentFx.push("poison")
        if (new2 & 0x0010) ailmentFx.push("mentalbreak")
        if (new2 & 0x0040) ailmentFx.push("cwound")
        if (new2 & 0x0080) ailmentFx.push("poison")
        for (const fxName of ailmentFx) {
          if (this.#onceFx(`fx:${event.id}:${fxName}`, now, 450)) this.effects.play(fxName, this.#follow(actor), { start: now })
        }
        // The install's sounds for poison and blindness when they begin, and for stone as it starts to set (opt1 6,
        // OPT1_STONEWAIT) and when it breaks, as the original client plays them.
        const ailmentSounds = []
        if (event.opt1 === 6 && prev1 !== 6) ailmentSounds.push("_stonecurse.wav")
        if (prev1 === 1 && event.opt1 !== 1) ailmentSounds.push("_stone_explosion.wav")
        if (new2 & 0x0001) ailmentSounds.push("_poison.wav")
        if (new2 & 0x0010) ailmentSounds.push("_blind.wav")
        for (const sound of ailmentSounds) this.#sound(sound, actor, now)
        this.#updateAilmentTag(actor)
        break
      }
      // A script's sound, heard from the NPC that played it, or at the character's own place when the
      // NPC is out of sight (soundeffectall reaches the whole map).
      case "soundEffect": {
        if (event.act !== 0 || !event.file) break
        const from = this.actors.get(event.id) ?? this.actors.get(this.selfId)
        this.#sound(event.file, from, now)
        break
      }
      // Another player's manners (SP_MANNER, 4): below 0 they are muted.
      case "mannerChange": {
        const actor = this.actors.get(event.id)
        if (!actor || event.parameter !== 4) break
        actor.muted = event.value < 0
        this.#tag(actor)
        break
      }
      // Root (Blade Stop): the two face each other and stand locked in their fighting stance until it ends.
      case "bladeStop": {
        const source = this.actors.get(event.source)
        const target = this.actors.get(event.target)
        if (!source || !target) break
        source.lock(event.active, target.position(now), now)
        target.lock(event.active, source.position(now), now)
        break
      }
      // A wedding's celebration over a character (Bifrost's drawing of it: hearts and petals).
      case "wedding": {
        const actor = this.actors.get(event.id)
        if (actor && this.#onceFx(`fx:${event.id}:wedding`, now, 2000)) this.effects.playBuiltin("wedding", this.#follow(actor), { start: now })
        break
      }
      // A monster or NPC that takes another look keeps its place, name and state.
      case "spriteChange": {
        const actor = this.actors.get(event.id)
        if (!actor || actor.kind === "player" || actor.job === event.job) break
        actor.job = event.job
        const kindOfIt = this.locale.entity(event.job)
        actor.level = kindOfIt?.level ?? actor.level
        this.#creatureSheets({ job: event.job }).then(sheets => { if (actor.job === event.job) actor.sheets = sheets })
        break
      }
      // A monster's or NPC's option alone (hidden, cloaked), sent apart from its other states.
      case "optionChange": {
        const actor = this.actors.get(event.id)
        if (actor) this.#setOptions(actor, event.option, now)
        break
      }
      case "cartOff": {
        const self = this.actors.get(this.selfId)
        if (self) this.#pushCart(self, 0)
        this.selfCart = 0
        break
      }
      case "statusEffect": {
        const actor = this.actors.get(event.id)
        // The character's own cart can be told before the character is placed on the map.
        if (event.status === pushCartStatus && event.id === this.selfId) this.selfCart = event.on ? event.value || 1 : 0
        if (!actor) break
        if (event.on) actor.buffs.add(event.status)
        else actor.buffs.delete(event.status)
        if (event.status === 31 && event.on && this.#onceFx(`fx:${event.id}:energycoat`, now, 400)) {
          this.effects.play("energycoat", this.#follow(actor), { start: now })
          this.#sound("effect/ef_glasswall.wav", actor, now)
        }
        if (event.status === pushCartStatus) this.#pushCart(actor, event.on ? event.value || 1 : 0)
        if (event.status === performingStatus) {
          if (event.on) actor.startPerformance(now)
          else actor.stopPerformance()
        }
        if (event.id === this.selfId && event.status === clairvoyanceStatus) {
          for (const each of this.actors.values()) each.intravision = event.on
        }
        break
      }
      case "skillUnit": {
        const look = unitEffects[event.unit]
        const previous = this.units.get(event.id)
        if (previous && look && event.visible && previous.kind === event.unit && previous.x === event.x && previous.y === event.y) break
        if (previous) {
          const old = unitEffects[previous.kind]
          if (event.unit === 0x8c && old?.triggered) {
            this.effects.play(old.triggered, this.#spot(previous), { start: now })
            this.#sound(`${old.sound}.wav`, this.#worldOf(previous), now)
          }
          this.#removeSkillUnit(event.id, previous)
        }
        if (!look || !event.visible) {
          // Track invisible/anchor ground skill units (e.g. Meteor Storm / Storm Gust / LoV anchors) separately
          // from `this.units` so subsequent ZC_NOTIFY_EFFECT2 packets aimed at the unit GID render at its cell.
          this.unitAnchors ??= new Map()
          if (event.visible && event.unit !== 0x8c) this.unitAnchors.set(event.id, { kind: event.unit, x: event.x, y: event.y })
          else this.unitAnchors.delete(event.id)
          break
        }
        const at = this.#spot(event)
        const effect = look.model ? this.#placeSkillModel(look.model, at())
          : look.builtin ? this.effects.playBuiltin(look.builtin, at, { start: now, appearance: look })
          : look.loop ? this.effects.play(look.loop, at, { start: now, loop: true })
          : look.once ? this.effects.play(look.once, at, { start: now })
          : this.effects.castCircle(at, Infinity, look.circle, { start: now, size: look.glow ? 0.95 : 0.7 })
        const performer = look.skill ? event.creator : undefined
        this.units.set(event.id, { effect, performer, kind: event.unit, x: event.x, y: event.y })
        if (performer) {
          this.performanceCells.set(performer, (this.performanceCells.get(performer) ?? 0) + 1)
          this.actors.get(performer)?.startPerformance(now)
        }
        break
      }
      case "skillUnitGone": {
        const unit = this.units.get(event.id)
        if (unit) this.#removeSkillUnit(event.id, unit)
        this.unitAnchors?.delete(event.id)
        break
      }
      // ZC_EMOTION: a face over someone's head (client/emotions.mjs), for one run of its picture.
      case "petState": {
        const pet = this.actors.get(event.id)
        if (event.kind === 4) pet?.petPerform(event.value, now)
        // An accessory put on (its look) or taken off (0): the pet is drawn again with or without it.
        if (event.kind === 3 && pet && pet.job !== undefined && pet.accessory !== event.value) {
          pet.accessory = event.value
          this.#creatureSheets({ job: pet.job, kind: 7 }, event.value).then(sheets => { if (pet.accessory === event.value) pet.sheets = sheets })
        }
        break
      }
      case "emote": {
        const actor = this.actors.get(event.id)
        const action = emotionAction(event.emote)
        if (!actor || action === undefined) break
        this.effects.playBuiltin(`emotion:${action}`, () => actor.headPoint(this.camera, this.heightAt, performance.now(), emotionLift), { start: now })
        break
      }
      case "talkieBox": {
        const unit = this.units.get(event.id)
        if (unit) this.#sound("effect/hunter_talkiebox_b.wav", this.#worldOf(unit), now)
        break
      }
      case "cast": {
        this.#clearCast(event.source, now)
        const caster = this.actors.get(event.source)
        const target = this.actors.get(event.target)
        if (caster && target && target !== caster) caster.direction = spriteFacing(caster.position(now), target.position(now)) ?? caster.direction
        caster?.cast(now, event.duration)
        const handles = []
        const look = skillLook(event.skill)
        if (caster && event.duration > 0) {
          // Classic RO skill-name shout above the caster's head ("Zen !!", "Guillotine Fist !!", etc.).
          const skillName = this.locale.skill(event.skill)?.name
          if (skillName && !/^Skill \d+$/.test(skillName) && event.skill !== 51 && event.skill !== 135) {
            caster.speech = { text: `${skillName} !!`, until: now + Math.max(1200, event.duration + 400), shout: true }
          }
          // Official RO EF_PORTAL5 (Zen body golden flash) and EF_BEGINSPELL (golden flaring cylinder).
          if (look?.castFlash) caster.flashBody(now)
          // As the game does it: the light of the cast's element rises round the caster (or the skill's own
          // aura where it has one), whoever the skill is cast at is marked with the lock-on, and a spot it is
          // cast at gets the turning cast circle, its size fixed by the skill.
          if (look?.castAura) handles.push(this.effects.playBuiltin(look.castAura, this.#follow(caster), { start: now, duration: event.duration }))
          else if (!look?.noAura) handles.push(this.effects.castAura(this.#follow(caster), event.duration, elementNames[event.element] ?? "neutral", { start: now }))
          if (look?.castAccent) handles.push(this.effects.playBuiltin(look.castAccent, this.#follow(caster), { start: now, duration: event.duration }))
          if (look?.castSound) this.#sound(`${look.castSound}.wav`, caster, now)
          this.#sound(uiSounds.cast, caster, now)
          const spot = this.gat && event.target === 0 && (event.x || event.y) ? { x: event.x, y: event.y } : undefined
          if (target && target !== caster) {
            handles.push(this.effects.lockOn(this.#follow(target), event.duration, { start: now, ground: this.#groundAt }))
          } else if (spot) {
            const ground = (x, y) => [x, sampleAltitude(this.gat, x, y) + 0.05, -y]
            const side = event.source === this.selfId ? "ally" : this.sideOf?.(event.source)
            handles.push(this.effects.castTarget(ground, spot, castTargetSize(event.skill), event.duration, { start: now, side }))
          }
          if (look?.cast) handles.push(this.effects.play(look.cast, this.#follow(caster), { start: now }))
        }
        const tag = this.tags.get(event.source)
        let bar
        if (tag && event.duration && !look?.noBar) {
          tag.querySelector(".cast")?.remove()
          bar = document.createElement("span")
          bar.className = "cast"
          bar.style.setProperty("--cast", `${event.duration}ms`)
          bar.append(document.createElement("i"))
          tag.append(bar)
          this.later.push({ at: now + event.duration, run: () => bar.remove() })
        }
        if (handles.length || bar || event.duration) this.casts.set(event.source, { handles, bar, skill: event.skill })
        break
      }
      case "castCancel": {
        const look = skillLook(this.casts.get(event.id)?.skill)
        this.#clearCast(event.id, now)
        const actor = this.actors.get(event.id)
        if (actor && look?.cancelEffect) this.effects.play(look.cancelEffect, this.#follow(actor), { start: now })
        if (actor && look?.cancelSound) this.#sound(`${look.cancelSound}.wav`, actor, now)
        break
      }
      case "levelUp": {
        const actor = this.actors.get(event.id)
        if (!actor) break
        // The install's own animations: joblvup.str, which has its own lettering, and the angel of angel.str for a
        // base level, over which the original client writes nothing.
        this.effects.play(event.job ? "joblvup" : "angel", this.#follow(actor), { start: now })
        this.#sound(event.job ? uiSounds.jobLevelUp : uiSounds.levelUp, actor, now)
        break
      }
      case "itemUsed": {
        const actor = this.actors.get(event.user)
        if (!actor || !event.ok) break
        // Potions and food are drunk and eaten out loud; other items are used quietly.
        this.locale.prepareItems([event.id]).then(() => {
          if (this.locale.item(event.id).category === "healing") this.#sound(uiSounds.potion, actor, performance.now(), 0.8)
        }).catch(() => {})
        break
      }
      case "groundItem": {
        const item = {
          id: event.id, item: event.item, count: event.count, x: event.x, y: event.y, name: "", sheet: undefined,
          // The server places the drop on one of sixteen spots inside its cell.
          cell: { x: event.x + (event.offsetX || 6) / 15 - 0.5, y: event.y + (event.offsetY || 6) / 15 - 0.5 },
        }
        this.groundItems.set(event.id, item)
        this.locale.prepareItems([event.item]).then(async () => {
          const info = this.locale.item(event.item)
          item.name = event.identified ? info.name : "Unidentified item"
          if (info.sprite) item.sheet = await this.#sheetFor(`data/sprite/${info.sprite}`)
        }).catch(() => {})
        break
      }
      case "groundItemGone":
        if (this.hovered?.item?.id === event.id) this.setHover(undefined)
        this.groundItems.delete(event.id)
        break
      case "walk": {
        const actor = this.actors.get(event.id)
        if (actor) this.#walkActor(actor, event.from, event.position, now)
        break
      }
      case "selfWalk": {
        const actor = this.actors.get(this.selfId)
        if (actor) this.#walkActor(actor, event.from, event.position, now)
        break
      }
      case "stop": {
        const actor = this.actors.get(event.id)
        if (actor) actor.stopAt(event.position, now)
        break
      }
      case "jump": {
        const actor = this.actors.get(event.id)
        if (actor) actor.teleport(event.position, now)
        break
      }
      case "fastMove": {
        const actor = this.actors.get(event.id)
        if (actor) actor.dashTo(event.position, now)
        break
      }
      case "questMarker": {
        if (event.effect === 9999) this.questMarkers.delete(event.id)
        else this.questMarkers.set(event.id, event)
        const actor = this.actors.get(event.id)
        if (actor) this.#tag(actor)
        break
      }
      case "name": {
        const actor = this.actors.get(event.id)
        if (actor) {
          actor.name = event.name
          if (event.party !== undefined && (actor.self || actor.kind === "player")) actor.partyName = event.party
          if (event.guild !== undefined && actor.kind === "player" && !actor.self) {
            actor.guildName = event.guild
            actor.guildPosition = event.position ?? actor.guildPosition
          }
          this.#tag(actor)
        }
        break
      }
      // A character nearby joined or left a guild, its emblem changed, or it was given another position.
      case "guildChange":
      case "guildTitle": {
        const actor = this.actors.get(event.id)
        if (!actor || actor.self || actor.kind !== "player") break
        if (event.type === "guildTitle") actor.guildPosition = event.position
        else {
          Object.assign(actor, { guildId: event.guildId, emblem: event.emblem })
          if (!event.guildId) Object.assign(actor, { guildName: "", guildPosition: "" })
        }
        this.#tag(actor)
        break
      }
      case "chat": {
        const actor = event.self ? this.actors.get(this.selfId) : this.actors.get(event.id)
        if (actor) {
          const speech = { text: "", until: now + 6000 }
          showItemLinks(event.text, this.locale, () => { speech.text = itemLinkText(event.text, this.locale).replace(/^.*? : /, "") })
          actor.speech = speech
        }
        break
      }
      default:
    }
  }

  // ---- sound ----

  // Where the player's ears are: on their own character.
  #listener(now) {
    const self = this.actors.get(this.selfId)
    return self ? self.anchorPoint(this.heightAt, now) : this.camera.target
  }

  // How loud (0 to 1) and how far to one side (-1 left, 1 right) something at a world point sounds.
  // Loudness falls with the distance from the player's character; the side is where it is on screen.
  #hear(point, now) {
    const ear = this.#listener(now)
    const distance = Math.hypot(point[0] - ear[0], point[2] - ear[2])
    const onScreen = this.camera.project(point, 2, 2)
    return {
      distance,
      volume: Math.max(0, 1 - (distance / earshot) ** 2),
      pan: onScreen ? Math.max(-1, Math.min(1, onScreen.x - 1)) * widestPan : 0,
    }
  }

  // Plays a file of data/wav/ at an actor or a world point; nothing when neither is known (out of sight).
  #sound(file, where, now, share = 1) {
    if (!file || !where || !this.audio?.unlocked) return
    const point = Array.isArray(where) ? where : where.anchorPoint(this.heightAt, now)
    const { volume, pan } = this.#hear(point, now)
    this.audio.play(file, { volume: volume * share, pan, priority: where?.self ? "high" : "normal" })
  }

  // A player's cry: when they fall, or when they are hurt (then not more often than every so often).
  #voice(actor, kind, now) {
    if (actor.kind !== "player" || !actor.look) return
    if (kind === "damage") {
      if (now - (actor.criedAt ?? -Infinity) < voiceRestMs) return
      actor.criedAt = now
    }
    this.#sound(voiceSound(kind, actor.look.job, actor.look.sex), actor, now, kind === "die" ? 1 : 0.7)
  }

  // The sounds the map itself places. Each plays when the player is within its range, then again after
  // its own pause.
  #ambience(now) {
    if (!this.audio?.unlocked) return
    const ear = this.#listener(now)
    for (const source of this.ambient) {
      if (now < source.next) continue
      const distance = Math.hypot(source.point[0] - ear[0], source.point[2] - ear[2])
      if (distance >= source.range) {
        source.next = now + 500
        continue
      }
      const { pan } = this.#hear(source.point, now)
      this.audio.play(source.file, { volume: source.volume * (1 - (distance / source.range) ** 2) * ambientShare, pan, priority: "low" })
      source.next = now + source.cycle
    }
  }

  // Deduplicates multi-target AoE / overlapping special-effect bursts within `windowMs`.
  #onceFx(key, now, windowMs = 240) {
    const prev = this.recentFx.get(key)
    if (prev !== undefined && now - prev < windowMs) return false
    this.recentFx.set(key, now)
    if (this.recentFx.size > 128) {
      for (const [k, t] of this.recentFx) if (now - t > 2000) this.recentFx.delete(k)
    }
    return true
  }

  #startPerformance(actor, skill, now, at) {
    actor?.startPerformance(now)
    const source = actor ?? at
    if (source && this.#onceFx(`performance:${actor?.id ?? "ground"}:${skill}`, now, 750)) {
      this.#sound(skillSound(skill), source, now)
    }
  }

  #sendFalcon(actor, target, now) {
    const from = actor.anchorPoint(this.heightAt, now)
    const travel = Math.min(440, Math.max(180, Math.hypot(target[0] - from[0], target[2] - from[2]) * 35))
    actor.falconFlight = { from, target, start: now, travel }
  }

  #removeSkillUnit(id, unit) {
    unit.effect?.stop()
    this.units.delete(id)
    if (!unit.performer) return
    const count = this.performanceCells.get(unit.performer) - 1
    if (count > 0) this.performanceCells.set(unit.performer, count)
    else {
      this.performanceCells.delete(unit.performer)
      const actor = this.actors.get(unit.performer)
      if (!actor?.buffs.has(performingStatus)) actor?.stopPerformance()
    }
  }

  #placeSkillModel(file, at) {
    const world = this.world
    const batches = []
    let stopped = false
    if (!this.unitModels.has(file)) {
      this.unitModels.set(file, Promise.all([this.assets.bytes(`data/model/${file}`), import("../formats/rsm.mjs")])
        .then(([bytes, rsm]) => bytes ? { mesh: rsm.buildModelMesh(rsm.parseRsm(bytes)), matrix: rsm.instanceMatrix } : undefined)
        .catch(() => undefined))
    }
    this.unitModels.get(file).then(async model => {
      if (stopped || this.world !== world || !model) return
      const { mesh, matrix } = model
      const textures = await Promise.all(mesh.textures.map(path => this.texture(`data/texture/${path}`)))
      if (stopped || this.world !== world) return
      const m = matrix({ position: at, rotation: [0, 0, 0], scale: [1, 1, 1] }, mesh.bounds, mesh.recentre)
      for (const group of mesh.groups) {
        const positions = group.positions.map((value, index) => value + m[12 + index % 3])
        batches.push(world.addBatch({ ...group, positions }, textures[group.textureIndex], { lightmapped: false }))
      }
    }).catch(error => console.warn(`Skipped skill model ${file}: ${error.message}`))
    return { stop: () => {
      stopped = true
      for (const batch of batches) world.removeBatch(batch)
    } }
  }

  #showOptionEffect(actor, flag, now, audible, duration) {
    const look = optionEffects[flag]
    let handles = this.optionVisuals.get(actor.id)
    if (!handles) this.optionVisuals.set(actor.id, handles = new Map())
    handles.get(flag)?.stop()
    handles.set(flag, this.effects.playBuiltin(look.builtin, this.#follow(actor), {
      start: now, duration, ground: this.#groundAt,
    }))
    if (audible && this.#onceFx(`option:${actor.id}:${flag}`, now, 240)) this.#sound(`${look.sound}.wav`, actor, now)
  }

  #clearOptionVisuals(id) {
    for (const handle of this.optionVisuals.get(id)?.values() ?? []) handle.stop()
    this.optionVisuals.delete(id)
    for (const handle of this.ailmentVisuals.get(id)?.values() ?? []) handle.stop()
    this.ailmentVisuals.delete(id)
  }

  // Puts the picture of each ailment someone has over their head, and takes away the ones that have ended. A new one
  // plays its sound when `audible`: not for someone who walks into sight already stunned.
  #showAilments(actor, now, audible) {
    let shown = this.ailmentVisuals.get(actor.id)
    // They sit on top of the head, as in the original client; the "..." is an emotion and sits where emotions do. The ice of
    // Freeze stands at the feet.
    for (const { on, picture, sound, lift = 0, feet, alpha, ends } of ailmentPictures) {
      if (on(actor) && !shown?.has(picture)) {
        if (!shown) this.ailmentVisuals.set(actor.id, shown = new Map())
        const at = feet ? this.#follow(actor) : () => actor.headPoint(this.camera, this.heightAt, performance.now(), lift)
        shown.set(picture, this.effects.playBuiltin(`status:${picture}`, at, {
          start: now, seen: () => actor.opacity(performance.now()) > 0, appearance: alpha === undefined ? undefined : { alpha },
        }))
        if (audible && sound) this.#sound(sound, actor, now)
      } else if (!on(actor) && shown?.has(picture)) {
        shown.get(picture).stop()
        shown.delete(picture)
        if (ends && actor.opacity(now) > 0) {
          this.effects.playBuiltin(`sprite:${picture}:${ends.action}`, this.#spot(actor.position(now)), { start: now })
          this.#sound(ends.sound, actor, now)
        }
      }
    }
    if (shown && !shown.size) this.ailmentVisuals.delete(actor.id)
  }

  #setOptions(actor, option, now, audible = true) {
    const previous = actor.option
    // A spectator's camera is never drawn, whatever the server says of it before its hide is on.
    if (actor.self && this.spectating) option |= spectatorHide
    actor.option = option
    for (const key of Object.keys(optionEffects)) {
      const flag = Number(key)
      const handles = this.optionVisuals.get(actor.id)
      if (option & flag) {
        if (!(previous & flag) || !handles?.has(flag)) this.#showOptionEffect(actor, flag, now, audible, Infinity)
      } else if (previous & flag) {
        handles?.get(flag)?.stop()
        handles?.delete(flag)
        if (!handles?.size) this.optionVisuals.delete(actor.id)
      }
    }
    if (actor.concealed && this.hovered?.actor === actor) this.setHover(undefined)
  }

  // An effect anchor that follows an actor's feet, and one fixed on a cell.
  #follow(actor) {
    return () => actor.anchorPoint(this.heightAt, performance.now())
  }

  #spot({ x, y }) {
    const point = this.#worldOf({ x, y })
    return () => point
  }

  // A special effect and its sound where someone arrives or leaves. It stays at that spot: one who leaves is gone by
  // the next frame, and one who arrives may walk off at once.
  #playAt(id, actor, now) {
    const { builtin, sound } = specialEffects[id]
    this.effects.playBuiltin(builtin, this.#spot(actor.position(now)), { start: now })
    this.#sound(`${sound}.wav`, actor, now)
  }

  #walkActor(actor, from, to, now) {
    actor.followWalk(from, to, now, (start, end) => (this.gat ? findPath(
      (x, y) => this.isWalkable(x, y), this.#cellsWide, this.#cellsHigh, start, end,
    ) : undefined))
  }

  // ---- picking ----

  // What is under the pointer: an actor, a dropped item or a ground cell. The player's own character only
  // counts with `includeSelf` (for skills that can be cast on oneself).
  trapCell(id) {
    const unit = this.units.get(id)
    return unitEffects[unit?.kind]?.model ? { x: unit.x, y: unit.y } : undefined
  }

  pick(clientX, clientY, { includeSelf = false, trapsOnly = false, touch = false } = {}) {
    if (!this.gat) return undefined
    const rect = this.canvas.getBoundingClientRect()
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1
    const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2
    const now = performance.now()
    // Fingers are wider than a 1px mouse cursor: expand tap hitboxes on touch so small monsters and drops are easy to hit.
    const pad = touch ? 14 : 0
    let best
    if (trapsOnly) {
      for (const id of this.units.keys()) {
        const cell = this.trapCell(id)
        if (!cell) continue
        const point = this.#worldOf(cell)
        point[1] += 0.28
        const screen = this.camera.project(point, rect.width, rect.height)
        if (!screen) continue
        const distance = Math.hypot(clientX - rect.left - screen.x, clientY - rect.top - screen.y)
        if (distance < 20 + pad && (!best || distance < best.distance)) best = { kind: "trap", id, distance }
      }
      return best
    }
    for (const actor of this.actors.values()) {
      // Someone hidden or cloaked cannot be seen, so cannot be clicked either.
      if ((actor.self && !includeSelf) || !actor.sheets?.body || (!actor.self && actor.concealed)) continue
      const feet = this.camera.project(actor.anchorPoint(this.heightAt, now), rect.width, rect.height)
      const head = this.camera.project(actor.headPoint(this.camera, this.heightAt, now), rect.width, rect.height)
      if (!feet || !head) continue
      const height = Math.max(22, feet.y - head.y)
      const isMvp = actor.kind === "monster" && !actor.dead && isMvpMob(actor.job, actor.maxHp || actor.fullHp || 0)
      // Wide, low sprites (a Poring) need a box as wide as they are drawn, not as wide as a person.
      const baseHalf = Math.max(12, height * 0.35, actor.spriteTop > 0 ? (actor.spriteReach / actor.spriteTop) * (feet.y - head.y) : 0)
      const half = (isMvp ? baseHalf * 1.15 : baseHalf) + pad
      const x = clientX - rect.left
      const y = clientY - rect.top
      if (Math.abs(x - feet.x) < half && y < feet.y + 8 + pad && y > feet.y - height * 1.2 - pad) {
        // Living MVPs win over overlapping slaves, and living targets win over dead corpses.
        const priority = isMvp ? 3 : actor.dead ? 1 : 2
        if (!best || priority > best.priority || (priority === best.priority && feet.y > best.depth)) {
          best = { kind: "actor", actor, depth: feet.y, priority }
        }
      }
    }
    if (best) return best
    for (const item of this.groundItems.values()) {
      const point = this.camera.project(this.#itemPoint(item), rect.width, rect.height)
      if (!point) continue
      const distance = Math.hypot(clientX - rect.left - point.x, clientY - rect.top - (point.y - 8))
      if (distance < 18 + pad && (!best || distance < best.distance)) best = { kind: "item", item, distance }
    }
    if (best) return best
    const ray = this.camera.ray(ndcX, ndcY)
    const step = 0.5
    let previous = ray.origin
    for (let distance = 0; distance < 400; distance += step) {
      const point = [ray.origin[0] + ray.direction[0] * distance, ray.origin[1] + ray.direction[1] * distance, ray.origin[2] + ray.direction[2] * distance]
      const ground = sampleAltitude(this.gat, point[0], -point[2])
      if (point[1] <= ground) {
        const x = Math.floor((previous[0] + point[0]) / 2)
        const y = Math.floor(-(previous[2] + point[2]) / 2)
        if (x >= 0 && y >= 0 && x < this.gat.width && y < this.gat.height) return { kind: "cell", x, y }
        return undefined
      }
      previous = point
    }
    return undefined
  }

  // Marks what the pointer rests on, so its name tag stands out (and a dropped item shows its name).
  setHover(target) {
    const previous = this.hovered
    if (previous?.actor === target?.actor && previous?.item === target?.item) return
    if (previous?.actor) this.tags.get(previous.actor.id)?.classList.remove("hover")
    this.hovered = target?.actor || target?.item ? target : undefined
    const tag = this.hovered?.actor && this.tags.get(this.hovered.actor.id)
    if (tag) {
      tag.classList.add("hover")
      // What a click will do, said under the name.
      const actor = this.hovered.actor
      const action = actor.kind === "npc" ? ui.hover.talk : actor.kind === "monster" && !actor.dead ? ui.hover.attack : ""
      if (action) tag.dataset.action = action
      else delete tag.dataset.action
    }
    // A monster under the pointer shows its health, hurt or not.
    if (previous?.actor) this.#showHealth(previous.actor)
    if (this.hovered?.actor) this.#showHealth(this.hovered.actor)
    this.itemTag.hidden = !this.hovered?.item
  }

  isWalkable(x, y) {
    const server = this.serverCells
    if (server) return x >= 0 && y >= 0 && x < server.width && y < server.height && server.cells[y * server.width + x] === 1
    return Boolean(this.gat) && isWalkable(this.gat, x, y)
  }

  // The size of the grid that walks are planned on.
  get #cellsWide() { return this.serverCells?.width ?? this.gat?.width ?? 0 }
  get #cellsHigh() { return this.serverCells?.height ?? this.gat?.height ?? 0 }

  // Where a click on `cell` takes the player's character: the cell itself when the server will walk
  // there, otherwise the cell nearest to it on the way that it will walk to (a click far across the map).
  // Undefined when there is nowhere to go.
  destinationFor(cell) {
    const self = this.actors.get(this.selfId)
    if (!self || !this.gat) return undefined
    const here = self.position(performance.now())
    const from = { x: Math.round(here.x), y: Math.round(here.y) }
    return nextLeg((x, y) => this.isWalkable(x, y), this.#cellsWide, this.#cellsHigh, from, cell)
  }

  // The four corners of a ground cell in the world, following the slope: south-west, south-east,
  // north-west, north-east.
  #cellCorners(cell) {
    const corner = (x, y) => [x, sampleAltitude(this.gat, x, y) + 0.05, -y]
    return [...corner(cell.x, cell.y), ...corner(cell.x + 1, cell.y), ...corner(cell.x, cell.y + 1), ...corner(cell.x + 1, cell.y + 1)]
  }

  // The ground cell under the pointer is outlined, so it is plain where a click will land.
  setCursorCell(cell) {
    if (!cell || !this.gat) {
      this.effects.cursor = undefined
      this.effects.area = undefined
      return
    }
    const walkable = this.isWalkable(cell.x, cell.y)
    let castOk = walkable
    if (this.aim && this.selfCell) {
      const dx = cell.x - Math.round(this.selfCell.x)
      const dy = cell.y - Math.round(this.selfCell.y)
      const dist = Math.max(0, Math.floor(Math.hypot(dx, dy) - 0.0625))
      const inRange = !(this.aim.range > 0) || dist <= this.aim.range
      const los = clearLine((x, y) => this.isWalkable(x, y), { x: Math.round(this.selfCell.x), y: Math.round(this.selfCell.y) }, cell)
      castOk = walkable && inRange && los
    }
    this.effects.cursor = { corners: this.#cellCorners(cell), walkable: castOk }
    this.effects.area = this.aim?.radius > 0
      ? { corners: this.#areaCorners(cell, this.aim.radius), blocked: !castOk }
      : undefined
  }

  // The corners of every cell within `radius` of a cell, for marking them on the ground.
  #areaCorners(cell, radius) {
    return areaCells(cell, radius, this.gat.width, this.gat.height).map(place => this.#cellCorners(place))
  }

  // The skill being aimed at the ground ({ id, level, range }), or none. While there is one, the cells it would
  // reach are marked about the pointer's cell and tinted red when out of range or blocked by line of sight.
  setAim(skill) {
    this.aim = skill ? { radius: areaRadius(this.locale.skill(skill.id).area, skill.level), range: skill.range ?? 0 } : undefined
    if (!this.aim) this.effects.area = undefined
  }

  // The actor the character is fighting (or none): it keeps a ring under it and its health in view.
  setTarget(id) {
    if (id === this.targetId) return
    const before = this.targetId === undefined ? undefined : this.actors.get(this.targetId)
    this.targetId = id
    if (before) this.#showHealth(before)
    const now = id === undefined ? undefined : this.actors.get(id)
    if (now) this.#showHealth(now)
  }

  // The monster whose health the HUD shows: the one being fought, or else the one under the pointer.
  // The server tells a monster's health only once it is hurt, so until then it is taken to be whole, with
  // the full health the server's database gives its kind (`known` says which of the two it is).
  get focus() {
    const fought = this.targetId === undefined ? undefined : this.actors.get(this.targetId)
    const pointed = this.hovered?.actor
    let actor = fought && !fought.dead ? fought : pointed?.kind === "monster" && !pointed.dead ? pointed : undefined
    // Keep any visible living MVP pinned to the top Boss Bar so you can always see its HP and click it to target/cast.
    if (!actor) {
      const self = this.actors.get(this.selfId)
      let bestDist = Infinity
      for (const candidate of this.actors.values()) {
        if (candidate.kind !== "monster" || candidate.dead) continue
        const hpCap = candidate.maxHp > 0 ? candidate.maxHp : candidate.fullHp ?? 0
        if (!isMvpMob(candidate.job, hpCap)) continue
        const d = self ? Math.hypot(candidate.cell.x - self.cell.x, candidate.cell.y - self.cell.y) : 0
        if (d < bestDist) {
          bestDist = d
          actor = candidate
        }
      }
    }
    if (!actor) return undefined
    const known = actor.maxHp > 0
    const maxHp = known ? actor.maxHp : actor.fullHp ?? 0
    return {
      id: actor.id, job: actor.job, name: GameState.displayName(actor.name), level: actor.level, fought: actor === fought,
      hp: known ? Math.max(0, actor.hp) : maxHp, maxHp, known, mvp: isMvpMob(actor.job, maxHp),
    }
  }

  // A ring on the ground under what the character is fighting, and under what the pointer is on when a
  // click would do something to it: red for a monster, blue for someone to talk to.
  #rings(now) {
    const quads = []
    const ring = (actor, color, turn, strength) => {
      const feet = actor.anchorPoint(this.heightAt, now)
      const radius = Math.min(ringRadius.most, Math.max(ringRadius.least, (actor.spriteReach || 0.6) * ringShare))
      const cos = Math.cos(turn)
      const sin = Math.sin(turn)
      const corner = (dx, dz) => {
        const x = feet[0] + dx * cos - dz * sin
        const z = feet[2] + dx * sin + dz * cos
        return [x, sampleAltitude(this.gat, x, -z) + 0.06, z]
      }
      quads.push({
        texture: this.effects.ring, anchor: feet, flat: true, blend: [5, 6], color: [...color, strength],
        corners: [...corner(-radius, -radius), ...corner(radius, -radius), ...corner(-radius, radius), ...corner(radius, radius)],
      })
    }
    const fought = this.targetId === undefined ? undefined : this.actors.get(this.targetId)
    if (fought?.sheets?.body && !fought.dead) ring(fought, ringColors.fight, now / 700, 0.95)
    const pointed = this.hovered?.actor
    if (pointed && pointed !== fought && !pointed.self && pointed.sheets?.body && !(pointed.kind === "monster" && pointed.dead)) {
      ring(pointed, ringColors[pointed.kind] ?? ringColors.player, 0, 0.62 + 0.2 * Math.sin(now / 170))
    }
    return quads
  }

  // A clicked cell flashes for a moment.
  markCell(cell) {
    if (this.gat) this.effects.ping(this.#cellCorners(cell))
  }

  #itemPoint(item) {
    return [item.cell.x + 0.5, this.heightAt(item.cell.x, item.cell.y), -(item.cell.y + 0.5)]
  }

  // The cell the player's character stands on, once it has stopped walking; undefined while it walks.
  // The server is a moment ahead of the character on screen, so when this one stands still, so does that.
  get selfStanding() {
    const actor = this.actors.get(this.selfId)
    if (!actor) return undefined
    const cell = actor.position(performance.now())
    return actor.path ? undefined : { x: cell.x, y: cell.y }
  }

  // Turns the player's character towards `cell` where it stands or sits. Returns the directions to tell the server,
  // which passes them on to everyone else only (clif_changed_dir, AREA_WOS), or undefined when it cannot turn.
  turnSelfTowards(cell, now = performance.now()) {
    const self = this.actors.get(this.selfId)
    return self?.lookTowards(cell, now) ? { direction: spriteDirection(self.direction), headDirection: self.headDir } : undefined
  }

  get selfCell() {
    const actor = this.actors.get(this.selfId)
    return actor ? actor.position(performance.now()) : undefined
  }

  // ---- drawing ----

  #captures = []

  /** A JPEG of the next frame of the game world (the windows and the chat are the page's, not the scene's). */
  capture(quality = 0.92) {
    return new Promise((resolve, reject) => {
      this.#captures.push(() => this.canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("no picture"))), "image/jpeg", quality))
    })
  }

  start() {
    if (this.frame !== undefined) return
    let previous
    const loop = time => {
      this.frame = requestAnimationFrame(loop)
      this.#draw(time, previous === undefined ? 0 : time - previous)
      previous = time
      // A picture is taken right after a frame is drawn: WebGL clears its canvas once the frame is shown.
      for (const take of this.#captures.splice(0)) take()
    }
    this.frame = requestAnimationFrame(loop)
  }

  stop() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    this.frame = undefined
  }

  #resize() {
    const canvas = this.canvas
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const width = Math.round(canvas.clientWidth * dpr)
    const height = Math.round(canvas.clientHeight * dpr)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    this.camera.resize(width, height)
  }

  // A soft shadow on the ground under everyone who stands on it, as wide as they are.
  #shadows(now) {
    const quads = []
    for (const actor of [...this.corpses, ...this.actors.values()]) {
      if (!actor.sheets?.body) continue
      const opacity = actor.opacity(now)
      if (opacity <= 0) continue
      const feet = actor.anchorPoint(this.heightAt, now)
      const radius = Math.min(shadowRadius.most, Math.max(shadowRadius.least, (actor.spriteReach || 0.6) * shadowShare))
      // It follows the ground, a little above it so that the ground does not show through.
      quads.push(...this.effects.shadowQuads(feet, radius, shadowStrength * opacity, (x, z) => sampleAltitude(this.gat, x, -z) + 0.04))
    }
    return quads
  }

  #draw(now, elapsed) {
    const gl = this.gl
    this.#resize()
    const self = this.actors.get(this.selfId)
    if (self) {
      const position = self.position(now)
      const target = this.#worldOf(position)
      const follow = this.camera.target
      const weight = 1 - Math.exp(-elapsed / 84)
      for (let axis = 0; axis < 3; axis++) follow[axis] += (target[axis] - follow[axis]) * weight
    }
    this.camera.update(now)
    if (this.later.length) {
      const due = []
      const pending = []
      for (const entry of this.later) {
        if (entry.at <= now) due.push(entry)
        else pending.push(entry)
      }
      if (due.length) {
        this.later = pending
        for (const entry of due) entry.run(now)
      }
    }
    this.corpses = this.corpses.filter(actor => actor.opacity(now) > 0)
    const [r, g, b] = this.world.lighting.fogColor
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.clearColor(r, g, b, 1)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.CULL_FACE) // RSM faces are often two-sided
    this.world.draw(this.camera, now)
    this.water.draw(this.camera, this.world.lighting, now)
    // On the ground, under whoever stands there: the marked cells, then the shadows. The warp portals
    // are drawn before the characters as well, so that someone walking into one is not hidden by it.
    this.effects.renderer.draw(this.camera, this.effects.marks(now))
    if (this.gat) this.effects.renderer.draw(this.camera, this.#rings(now))
    this.effects.renderer.draw(this.camera, this.effects.portalQuads(this.camera, now))
    const effects = this.effects.quads(this.camera, now)
    // Partition effect quads in a single pass instead of filtering the array three times per frame.
    const underfoot = []
    const signs = []
    const lights = []
    for (const quad of effects) {
      if (quad.underfoot) underfoot.push(quad)
      else if (quad.glow === false) signs.push(quad)
      else lights.push(quad)
    }
    if (underfoot.length) this.effects.renderer.draw(this.camera, underfoot)
    if (this.display.shadows && this.gat) this.effects.renderer.draw(this.camera, this.#shadows(now))

    const quads = []
    const view = this.camera.view
    const depthOf = ([x, y, z]) => x * view[2] + y * view[6] + z * view[10]
    // Whoever the pointer is on is drawn a little brighter.
    const lit = this.hovered?.actor
    const drawn = []
    const pushActor = actor => drawn.push({
      depth: depthOf(actor.anchorPoint(this.heightAt, now)),
      quads: () => {
        const layers = actor.quads(this.camera, this.heightAt, now, actor.characterId && this.costumes?.current(actor.characterId))
        if (actor === lit && !actor.self) for (const quad of layers) for (let channel = 0; channel < 3; channel++) quad.color[channel] *= hoverLight
        return layers
      },
    })
    for (const actor of this.corpses) pushActor(actor)
    for (const actor of this.actors.values()) pushActor(actor)
    for (const item of this.groundItems.values()) {
      const frame = item.sheet?.act.actions[0]?.frames[0]
      if (!frame) continue
      const origin = this.#itemPoint(item)
      drawn.push({
        depth: depthOf(origin),
        quads: () => {
          const itemQuads = []
          for (const layer of frame.layers) {
            if (layer.sprIndex < 0) continue
            const quad = layerQuad(item.sheet, layer, origin, this.camera)
            if (quad) itemQuads.push(quad)
          }
          return itemQuads
        },
      })
    }
    drawn.sort((a, b) => a.depth - b.depth)
    for (const entry of drawn) quads.push(...entry.quads())
    // Spirit spheres orbit behind and in front of actors with standard alpha blending so they stay crisp blue.
    const spheres = this.effects.spiritQuads(this.actors.values(), this.heightAt, this.camera, now)
    if (spheres.back.length) this.effects.renderer.draw(this.camera, spheres.back)
    this.sprites.draw(this.camera, quads, this.world.lighting)
    this.effects.renderer.draw(this.camera, this.effects.falconQuads(this.actors.values(), this.heightAt, this.camera, now))
    this.effects.renderer.draw(this.camera, this.effects.devotionQuads(this.devotions, this.actors, this.heightAt, this.camera, now))
    if (spheres.front.length) this.effects.renderer.draw(this.camera, spheres.front)
    // Skill effects, and with the glow on the light they throw on what is around them.
    if (signs.length) this.effects.renderer.draw(this.camera, signs)
    const glowing = this.display.glow && lights.length > 0
    if (glowing) this.glow.begin(this.canvas.width, this.canvas.height)
    this.effects.renderer.draw(this.camera, lights)
    if (glowing) this.glow.end(0.22)
    const weatherQuads = this.weather.quads(this.camera, now)
    if (weatherQuads.length) this.effects.renderer.draw(this.camera, weatherQuads)
    // Working out the frames to draw also found the sounds that go with them.
    for (const actor of this.corpses) for (const name of actor.takeSounds()) this.#sound(name, actor, now)
    for (const actor of this.actors.values()) for (const name of actor.takeSounds()) this.#sound(name, actor, now)
    this.#ambience(now)
    this.stats.drawn = quads.length
    this.#updateTags(now)
  }

  // ---- name tags (plain DOM so text stays crisp and selectable by assistive tech) ----

  #tag(actor) {
    let tag = this.tags.get(actor.id)
    if (!tag) {
      tag = document.createElement("div")
      tag.className = `name-tag ${actor.self ? "self" : actor.kind}${!actor.self && this.partyMembers?.has(actor.id) ? " party" : ""}`
      this.labels.append(tag)
      this.tags.set(actor.id, tag)
      this.#markTeam(actor, tag)
    }
    tag.dataset.name = actor.name
    let line = tag.querySelector(".name-line")
    if (!line) {
      line = document.createElement("span")
      line.className = "name-line"
      const before = tag.querySelector(".health, .mana, .cast")
      tag.insertBefore(line, before)
    }
    let label = line.querySelector(".label")
    if (!label) {
      label = document.createElement("span")
      label.className = "label"
      line.prepend(label)
    }
    label.textContent = GameState.displayName(actor.name)
    // A muted player's name is shown dimmed, with what it means when pointed at (Bifrost's own mark).
    tag.classList.toggle("muted", !!actor.muted)
    tag.title = actor.muted ? ui.manner.tag : ""
    const quest = this.questMarkers?.get(actor.id)
    let marker = tag.querySelector(".quest-marker")
    if (quest && actor.kind === "npc") {
      if (!marker) {
        marker = document.createElement("span")
        marker.className = "quest-marker"
        tag.prepend(marker)
      }
      const question = [1, 3, 5].includes(quest.effect)
      marker.textContent = question ? "?" : "!"
      marker.dataset.color = String(quest.color)
      marker.title = question ? ui.quests.returnToNpc : ui.quests.questNpc
      marker.setAttribute("aria-label", marker.title)
    } else marker?.remove()
    const partyText = (actor.self || actor.kind === "player") && actor.partyName ? `(${actor.partyName})` : ""
    let partyBadge = line.querySelector(".party-name")
    if (partyText) {
      if (!partyBadge) {
        partyBadge = document.createElement("span")
        partyBadge.className = "party-name"
        line.append(partyBadge)
      }
      if (partyBadge.textContent !== partyText) partyBadge.textContent = partyText
    } else {
      partyBadge?.remove()
    }
    this.#guildLine(tag, line, actor)
    this.#updateAilmentTag(actor)
    this.#signLine(tag, actor)
  }

  // A sign over a character, as the original client draws a chat room's or a shop's board over its owner: clicking it
  // joins the room or opens the shop. `sign` is { text, kind: "room" | "shop", closed } or undefined to take it down.
  setSign(id, sign) {
    if (sign) this.signs.set(id, sign)
    else if (!this.signs.delete(id)) return
    const actor = this.actors.get(id)
    if (actor && this.tags.has(id)) this.#tag(actor)
  }

  #signLine(tag, actor) {
    const sign = this.signs.get(actor.id)
    let board = tag.querySelector(".sign")
    if (!sign) {
      board?.remove()
      return
    }
    if (!board) {
      board = document.createElement("button")
      board.type = "button"
      board.addEventListener("click", event => {
        event.stopPropagation()
        this.onSign?.(actor.id)
      })
      tag.prepend(board)
    }
    board.className = `sign ${sign.kind}${sign.closed ? " closed" : ""}`
    if (board.textContent !== sign.text) board.textContent = sign.text
  }

  // The guild under a player's name, "Guild [Position]", with the guild's emblem before it, as the original
  // client draws it. The emblem is asked for once per guild (client/guild-emblems.mjs).
  #guildLine(tag, line, actor) {
    let row = tag.querySelector(".guild-line")
    if (actor.kind !== "player" || !actor.guildName) {
      row?.remove()
      return
    }
    if (!row) {
      row = document.createElement("span")
      row.className = "guild-line"
      row.append(Object.assign(document.createElement("img"), { className: "emblem", alt: "" }), document.createElement("span"))
      line.after(row)
    }
    const [emblem, words] = row.children
    const text = actor.guildPosition ? `${actor.guildName} [${actor.guildPosition}]` : actor.guildName
    if (words.textContent !== text) words.textContent = text
    const url = this.emblems?.get(actor.guildId, actor.emblem)
    emblem.hidden = !url
    if (url && emblem.getAttribute("src") !== url) emblem.src = url
  }

  // An emblem arrived: the name tags of that guild's members show it.
  showEmblem(guildId) {
    for (const actor of this.actors.values()) if (actor.guildId === guildId) this.#tag(actor)
  }

  // The character's own guild line: { guildName, guildPosition, guildId, emblem }, kept across maps.
  setSelfGuild(guild) {
    this.selfGuild = guild
    const self = this.actors.get(this.selfId)
    if (!self) return
    Object.assign(self, guild ?? { guildName: "", guildPosition: "", guildId: 0, emblem: 0 })
    this.#tag(self)
  }

  // Shows active debuff badges (CURSE, POISON, SILENCE, STUN, etc.) directly above an afflicted actor's name. These
  // badges are Bifrost's own: the original client shows none.
  #updateAilmentTag(actor) {
    const tag = this.tags.get(actor.id)
    if (!tag) return
    const badges = []
    if (actor.opt1 === 1 || actor.opt1 === 6) badges.push("STONE")
    else if (actor.opt1 === 2) badges.push("FROZEN")
    else if (actor.opt1 === 3) badges.push("STUN")
    else if (actor.opt1 === 4) badges.push("SLEEP")
    else if (actor.opt1 === 7) badges.push("BURN")
    if (actor.opt2 & 0x0002) badges.push("CURSE")
    if (actor.opt2 & 0x0080) badges.push("D.POISON")
    else if (actor.opt2 & 0x0001) badges.push("POISON")
    if (actor.opt2 & 0x0004) badges.push("SILENCE")
    if (actor.opt2 & 0x0010) badges.push("BLIND")
    if (actor.opt2 & 0x0040) badges.push("BLEED")
    let row = tag.querySelector(".ailments")
    if (!badges.length) {
      row?.remove()
      return
    }
    if (!row) {
      row = document.createElement("span")
      row.className = "ailments"
      tag.prepend(row)
    }
    const text = badges.join(" · ")
    if (row.textContent !== text) row.textContent = text
  }

  // A thin bar under a name: `kind` is "health" or "mana". It is taken away when `shown` is false.
  #setBar(actor, kind, shown, share) {
    const tag = this.tags.get(actor.id)
    if (!tag) return
    let bar = tag.querySelector(`.${kind}`)
    if (!shown) {
      bar?.remove()
      return
    }
    if (!bar) {
      bar = document.createElement("span")
      bar.className = kind
      bar.append(document.createElement("i"))
      // Always stack health above mana, and both above any active cast bar.
      const before = kind === "health" ? tag.querySelector(".mana, .cast") : tag.querySelector(".cast")
      tag.insertBefore(bar, before)
    }
    bar.firstChild.style.width = `${Math.max(0, Math.min(100, share * 100))}%`
    bar.classList.toggle("low", share < 0.25)
  }

  // Shows a thin health bar under the name: always under the player and party members while alive,
  // once any other unit is known to be hurt, and under a monster that is being fought or pointed at.
  #setHealth(actor, hp, maxHp) {
    actor.hp = hp
    actor.maxHp = maxHp
    this.#showHealth(actor)
  }

  #showHealth(actor) {
    const known = actor.maxHp > 0
    if (actor.kind === "monster") {
      const { boss, shown, share } = monsterHealth(actor, actor.id === this.targetId || actor === this.hovered?.actor)
      const tag = this.tags.get(actor.id)
      tag?.classList.toggle("mvp", boss)
      this.#setBar(actor, "health", shown, share)
      if (boss && shown && tag) tag.querySelector(".health").dataset.badge = ui.mvpBadge
      return
    }
    const shown = actor.self || this.partyMembers?.has(actor.id)
      ? known && !actor.dead && actor.hp > 0
      : known && actor.hp < actor.maxHp
    this.#setBar(actor, "health", shown, known ? actor.hp / actor.maxHp : 1)
  }

  #setMana(actor, sp, maxSp) {
    actor.sp = sp
    actor.maxSp = maxSp
    this.#showMana(actor)
  }

  #showMana(actor) {
    const known = actor.maxSp > 0
    const inParty = !actor.self && this.partyMembers?.has(actor.id)
    const alive = !actor.dead && (actor.maxHp <= 0 || actor.hp > 0)
    const shown = (actor.self || inParty) && known && alive
    this.#setBar(actor, "mana", shown, known ? actor.sp / actor.maxSp : 0)
  }

  // In a battleground, players' name tags show their side: `sideOf(id)` answers "enemy", "ally" or undefined.
  setTeams(sideOf) {
    this.sideOf = sideOf
    for (const actor of this.actors.values()) {
      const tag = this.tags.get(actor.id)
      if (tag) this.#markTeam(actor, tag)
    }
  }

  #markTeam(actor, tag) {
    const side = actor.kind === "player" && !actor.self ? this.sideOf?.(actor.id) : undefined
    for (const name of ["enemy", "ally", "team-a", "team-b"]) tag.classList.toggle(name, side === name)
  }

  // Party members' name tags carry party styling, their inline party name, and live HP/SP bars.
  setParty(party) {
    let members
    if (party instanceof Set) {
      members = new Map([...party].map(id => [id, {}]))
      this.partyName = ""
    } else if (party?.members instanceof Map) {
      members = party.members
      this.partyName = party.name || ""
    } else {
      members = new Map()
      this.partyName = ""
    }
    this.partyMembers = members
    for (const actor of this.actors.values()) {
      const member = !actor.self ? members.get(actor.id) : undefined
      const inParty = Boolean(member)
      this.tags.get(actor.id)?.classList.toggle("party", inParty)
      if (actor.self) {
        actor.partyName = this.partyName
        this.#tag(actor)
      } else if (inParty) {
        actor.partyName = this.partyName || actor.partyName
        actor.inOwnParty = true
        if (member.maxHp > 0) this.#setHealth(actor, member.hp, member.maxHp)
        if (member.maxSp > 0) this.#setMana(actor, member.sp, member.maxSp)
        this.#tag(actor)
        this.#showHealth(actor)
        this.#showMana(actor)
      } else if (actor.inOwnParty) {
        actor.partyName = ""
        actor.inOwnParty = false
        actor.sp = 0
        actor.maxSp = 0
        this.#tag(actor)
        this.#showHealth(actor)
        this.#showMana(actor)
      }
    }
  }

  // The player's own health and SP come from the status packets, not from the entity ones. Both show
  // under the character's name, as in the game.
  setSelfHealth(hp, maxHp, sp, maxSp) {
    const self = this.actors.get(this.selfId)
    if (!self) return
    this.#setHealth(self, hp, maxHp)
    this.#setMana(self, sp, maxSp)
  }

  // Where a damage number stands: the actor's feet, or the top of its sprite, when the blow lands.
  #feet = (actor, now) => actor.anchorPoint(this.heightAt, now)
  #head = (actor, now) => actor.headPoint(this.camera, this.heightAt, now)

  // One hit's number: the install's pictures when they are loaded, plain text otherwise.
  #hitNumber(actor, value, tone, critical, now) {
    if (actor.opacity(now) <= 0) return
    if (!this.damage.ready) return this.#float(actor, String(value), tone, now)
    // A critical is yellow on its star whoever it lands on, the player too: red digits on the red star cannot be read.
    // The number drifts and climbs by the facing of the one hit (damage.mjs, driftOf and liftOf).
    this.damage.hit(actor, value, critical ? "critical" : tone === "taken" ? "taken" : "dealt", critical, now, this.#feet, actor.direction)
  }

  #heal(actor, amount, mana, now) {
    if (actor.opacity(now) <= 0) return
    if (!this.damage.ready) return this.#float(actor, `+${amount}`, mana ? "mana" : "heal", now)
    this.damage.heal(actor, amount, mana, now, this.#feet)
  }

  // A number or word that rises from an actor's head and fades: the plain text used when the install has no damage pictures.
  #float(actor, text, tone, now) {
    if (actor.opacity(now) <= 0) return
    const element = document.createElement("div")
    element.className = `floater ${tone}`
    element.textContent = text
    this.labels.append(element)
    const lift = tone === "total" ? 0.55 : 0.12
    const spread = tone === "total" ? 0 : (Math.random() - 0.5) * 34
    this.floaters.push({ element, start: now, point: actor.headPoint(this.camera, this.heightAt, now, lift), drift: spread })
  }

  #removeTag(id) {
    this.tags.get(id)?.remove()
    this.tags.delete(id)
  }

  #updateTags(now) {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    for (const actor of this.actors.values()) {
      const tag = this.tags.get(actor.id)
      if (!tag) continue
      const clearance = Math.max(0, (actor.costumeTop ?? 0) - (actor.spriteTop ?? 0))
      const point = this.camera.project(actor.headPoint(this.camera, this.heightAt, now, 0.12 + clearance + (actor.monsterLabelOffset ?? 0)), width, height)
      const offscreen = !point || point.x < -140 || point.x > width + 140 || point.y < -90 || point.y > height + 90
      const hidden = offscreen || !actor.name || (!actor.sheets?.body && actor.kind !== "player")
        || actor.opacity(now) <= 0 || (!actor.self && actor.concealed)
      if (tag.hidden !== hidden) tag.hidden = hidden
      if (!hidden) {
        const px = Math.round(point.x * 2) * 0.5
        const py = Math.round(point.y * 2) * 0.5
        if (tag._lx !== px || tag._ly !== py) {
          tag._lx = px
          tag._ly = py
          tag.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -100%)`
        }
      }
      if (actor.speech && actor.speech.until > now) {
        let bubble = tag._bubble
        if (!bubble) {
          bubble = document.createElement("span")
          bubble.className = "bubble"
          tag.prepend(bubble)
          tag._bubble = bubble
        }
        if (bubble.textContent !== actor.speech.text) bubble.textContent = actor.speech.text
        bubble.classList.toggle("shout", Boolean(actor.speech.shout))
      } else if (actor.speech) {
        tag._bubble?.remove()
        tag._bubble = undefined
        actor.speech = undefined
      }
    }
    const item = this.hovered?.item
    if (item) {
      const point = this.camera.project(this.#itemPoint(item), width, height)
      this.itemTag.hidden = !point || !item.name
      if (point) {
        this.itemTag.style.transform = `translate3d(${point.x}px, ${point.y - 18}px, 0) translate(-50%, -100%)`
        const label = item.count > 1 ? `${item.name} ×${item.count}` : item.name
        if (this.itemTag.textContent !== label) this.itemTag.textContent = label
      }
    }
    this.floaters = this.floaters.filter(floater => {
      const age = (now - floater.start) / floaterMs
      const point = age < 1 && this.camera.project(floater.point, width, height)
      if (!point) {
        floater.element.remove()
        return false
      }
      // Rises quickly, then slows; holds, then fades over the last third.
      const rise = 62 * (1 - (1 - age) ** 2)
      const scale = age < 0.12 ? 1.45 - (age / 0.12) * 0.45 : 1
      floater.element.style.transform = `translate(${point.x + floater.drift * age}px, ${point.y - rise}px) translate(-50%, -100%) scale(${scale})`
      floater.element.style.opacity = age < 0.66 ? "1" : String(Math.max(0, 1 - (age - 0.66) / 0.34))
      return true
    })
    // The camera's right and up axes, as headPoint lifts a billboard along them.
    const view = this.camera.view
    this.damage.update(now, point => this.camera.project(point, width, height), [view[1], view[5], view[9]], [view[0], view[4], view[8]])
  }
}


// The sprite direction that looks from one cell towards another.
const spriteFacing = (from, to) => directionOf(Math.round(to.x - from.x), Math.round(to.y - from.y))
