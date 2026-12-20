// The vanilla damage specimen: a fight over a place in the game, with damage drawn as the original game draws it. It reads the
// install's own pictures and the game's own renderer for the ground; new-arc.mjs moves the numbers. Bifrost's own design tool.
import { Assets } from "/client/assets.mjs"
import { parseAct } from "/client/formats/act.mjs"
import { parseSpr } from "/client/formats/spr.mjs"
import { Locale } from "/client/i18n.mjs"
import { Scene } from "/client/render/scene.mjs"
import { createCast, manifest } from "./cast.mjs"
import { CASES } from "./fight.mjs"
import { FRAME, LASTS } from "./new-arc.mjs"
import { loadNumbers, luckyLength } from "./numbers.mjs"
import { NEWEST, ROUNDS } from "./rounds.mjs"
import { createShow } from "./show.mjs"

const token = "0".repeat(32)
const assets = new Assets(token), locale = await Locale.load(token)
const pictures = await loadNumbers(assets, parseSpr, parseAct)
if (pictures) LASTS.lucky = luckyLength(pictures) / FRAME

const GROUNDS = { paving: { says: "Prontera", map: "prontera", x: 156, y: 180 }, dungeon: { says: "Geffen dungeon", map: "gef_dun01", x: 115, y: 236 } }
const CHOICES = {
  case: Object.entries(CASES).map(([key, { says }]) => [key, says]),
  ground: Object.entries(GROUNDS).map(([key, { says }]) => [key, says]),
  scale: [["1", "1x"], ["2", "2x"]],
  // Every version of the motion, from Bifrost today and the research Arc to now (rounds.mjs), in the same digits so only the
  // movement differs. "[" and "]" step through them.
  motion: ROUNDS.map(({ key, says }) => [key, says]),
  speed: [["1", "Full"], ["0.25", "Slow"], ["0", "Pause"]],
}
const $ = id => document.getElementById(id)
const asked = new URLSearchParams(location.search)
if (asked.get("motion") === "new") asked.set("motion", NEWEST)
const first = { motion: NEWEST }
const choice = Object.fromEntries(Object.entries(CHOICES).map(([name, values]) => [name, values.some(([value]) => value === asked.get(name)) ? asked.get(name) : first[name] ?? values[0][0]]))

const stage = $("stage"), layer = $("numbers")
const cast = createCast(stage)
const stills = {}
let fight, blows, at = Number(asked.get("at")) || 0, last = performance.now()

// One pixel of art is one pixel of the screen at 1x, as the game draws it.
const art = () => Number(choice.scale) / devicePixelRatio
const show = createShow(layer, pictures, art)
const roundOf = () => ROUNDS.find(({ key }) => key === choice.motion)

function begin() {
  fight = CASES[choice.case]
  const round = roundOf()
  show.use(round)
  blows = round.blows(fight)
  cast.clear()
  $("changed").textContent = round.changed
}

function draw() {
  cast.draw(fight, at, art())
  if (pictures) show.draw(blows, at, cast.bodyOf)
}

function tick(now) {
  at += Math.min(50, now - last) * Number(choice.speed)
  last = now
  if (at > fight.length + 600) at = 0
  draw()
  requestAnimationFrame(tick)
}

function wear() {
  stage.style.background = stills[choice.ground]?.(Number(choice.scale)) ?? ""
  document.documentElement.dataset.choices = Object.entries(choice).map(([name, value]) => `${name}=${value}`).join(" ")
}

function choose(name, value) {
  choice[name] = value
  const address = new URL(location.href)
  address.searchParams.set(name, value)
  history.replaceState(null, "", address)
  for (const button of document.querySelectorAll(`[data-choice="${name}"] button`)) button.setAttribute("aria-pressed", String(button.value === value))
  // Another round keeps the moment, so rounds can be compared at the same instant; another fight starts it again.
  if (name === "case") { begin(); at = 0 }
  if (name === "motion") { begin(); draw() }
  wear()
}

for (const [name, values] of Object.entries(CHOICES)) {
  const group = $(name)
  group.dataset.choice = name
  for (const [value, says] of values) {
    const button = Object.assign(document.createElement("button"), { type: "button", value, textContent: says })
    button.setAttribute("aria-pressed", String(value === choice[name]))
    button.onclick = () => choose(name, value)
    group.append(button)
  }
}
$("step").onclick = () => { if (choice.speed !== "0") choose("speed", "0"); at += FRAME; draw() }
addEventListener("keydown", event => {
  const turn = { "[": -1, "]": 1 }[event.key]
  if (turn) { const index = ROUNDS.findIndex(({ key }) => key === choice.motion); choose("motion", ROUNDS[(index + turn + ROUNDS.length) % ROUNDS.length].key) }
  if (event.key === ".") $("step").click()
  if (event.key === ",") { if (choice.speed !== "0") choose("speed", "0"); at = Math.max(0, at - FRAME); draw() }
})

const missing = [!pictures && "the install's damage pictures", !manifest && "the sprites (run extract-sprites.mjs)"].filter(Boolean)
$("missing").textContent = missing.length ? `Missing: ${missing.join(" and ")}.` : ""

begin()
wear()
requestAnimationFrame(now => { last = now; tick(now) })
document.documentElement.dataset.ready = "yes"

// The ground: one picture of each place, taken with the game's own renderer at one pixel of the screen to one of the game.
for (const name of Object.keys(GROUNDS).sort((a, b) => (b === choice.ground) - (a === choice.ground))) {
  const { map, x, y } = GROUNDS[name]
  const size = { width: Math.max(1600, screen.width), height: Math.max(900, screen.height) }
  const canvas = Object.assign(document.createElement("canvas"), { className: "photographer" })
  Object.assign(canvas.style, { width: `${size.width}px`, height: `${size.height}px` })
  const labels = document.createElement("div")
  labels.hidden = true
  document.body.append(canvas, labels)
  try {
    const scene = new Scene(canvas, assets, locale, labels)
    await scene.enter({ map, position: { x, y }, character: { id: 1, name: "Ground", job: 0, hair: 1, sex: 1 }, accountId: 1 })
    scene.actors.clear()
    await scene.modelsReady
    const url = URL.createObjectURL(await scene.capture(0.92))
    scene.stop()
    stills[name] = times => `url("${url}") center / ${size.width * times / devicePixelRatio}px ${size.height * times / devicePixelRatio}px`
  } catch (error) { console.warn(`The game's renderer could not draw ${map}:`, error) }
  canvas.remove()
  labels.remove()
  wear()
  document.documentElement.dataset.grounds = Object.keys(stills).join(" ")
}
