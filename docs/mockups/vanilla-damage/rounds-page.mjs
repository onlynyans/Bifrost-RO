// The rounds page: every round of the motion (rounds.mjs) playing every fight (fight.mjs) at once, on one clock, over the game's own
// ground. Bifrost's own design tool.
import { Assets } from "/client/assets.mjs"
import { parseAct } from "/client/formats/act.mjs"
import { parseSpr } from "/client/formats/spr.mjs"
import { Locale } from "/client/i18n.mjs"
import { Scene } from "/client/render/scene.mjs"
import { createCast, manifest } from "./cast.mjs"
import { CASES } from "./fight.mjs"
import { FRAME, LASTS } from "./new-arc.mjs"
import { loadNumbers, luckyLength } from "./numbers.mjs"
import { ROUNDS } from "./rounds.mjs"
import { createShow } from "./show.mjs"

const token = "0".repeat(32)
const assets = new Assets(token), locale = await Locale.load(token)
const pictures = await loadNumbers(assets, parseSpr, parseAct)
if (pictures) LASTS.lucky = luckyLength(pictures) / FRAME

const $ = id => document.getElementById(id)
const asked = new URLSearchParams(location.search)
const SPEEDS = [["1", "Full"], ["0.25", "Slow"], ["0", "Pause"]]
let speed = SPEEDS.some(([value]) => value === asked.get("speed")) ? asked.get("speed") : "1"
let at = Number(asked.get("at")) || 0, last = performance.now()
const art = () => 1 / devicePixelRatio
const grid = $("grid")
grid.style.setProperty("--fights", Object.keys(CASES).length)

const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text ? { textContent: text } : {}) })
grid.append(make("div", "corner"), ...Object.values(CASES).map(({ says }) => make("div", "fight-name", says)))
const cells = []
for (const round of ROUNDS) {
  const name = make("div", "round-name")
  name.append(make("strong", "", round.says), make("span", "", round.changed))
  grid.append(name)
  for (const fight of Object.values(CASES)) {
    const cell = make("div", "cell"), layer = make("div", "")
    layer.id = ""
    layer.style.cssText = "position:absolute;inset:0;pointer-events:none"
    cell.append(layer)
    grid.append(cell)
    const cast = createCast(cell, { down: 0.6 }), show = createShow(layer, pictures, art)
    show.use(round)
    cells.push({ cell, fight, cast, show, blows: round.blows(fight) })
  }
}

function draw() {
  for (const { fight, cast, show, blows } of cells) {
    const time = at % (fight.length + 600)
    cast.draw(fight, time, art())
    if (pictures) show.draw(blows, time, cast.bodyOf)
  }
}
function tick(now) {
  at += Math.min(50, now - last) * Number(speed)
  last = now
  draw()
  requestAnimationFrame(tick)
}
function choose(value) {
  speed = value
  for (const button of $("speed").querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.value === value))
}
for (const [value, says] of SPEEDS) {
  const button = Object.assign(make("button", "", says), { type: "button", value })
  button.setAttribute("aria-pressed", String(value === speed))
  button.onclick = () => choose(value)
  $("speed").append(button)
}
$("step").onclick = () => { choose("0"); at += FRAME; draw() }
addEventListener("keydown", event => {
  if (event.key === ".") $("step").click()
  if (event.key === ",") { choose("0"); at = Math.max(0, at - FRAME); draw() }
})
const missing = [!pictures && "the install's damage pictures", !manifest && "the sprites (run extract-sprites.mjs)"].filter(Boolean)
$("missing").textContent = missing.length ? `Missing: ${missing.join(" and ")}.` : ""
requestAnimationFrame(now => { last = now; tick(now) })
document.documentElement.dataset.ready = "yes"

// The ground: Prontera, photographed once by the game's own renderer, behind every stage.
const size = { width: Math.max(1600, screen.width), height: Math.max(900, screen.height) }
const canvas = Object.assign(document.createElement("canvas"), { className: "photographer" })
Object.assign(canvas.style, { width: `${size.width}px`, height: `${size.height}px` })
const labels = document.createElement("div")
labels.hidden = true
document.body.append(canvas, labels)
try {
  const scene = new Scene(canvas, assets, locale, labels)
  await scene.enter({ map: "prontera", position: { x: 156, y: 180 }, character: { id: 1, name: "Ground", job: 0, hair: 1, sex: 1 }, accountId: 1 })
  scene.actors.clear()
  await scene.modelsReady
  const url = URL.createObjectURL(await scene.capture(0.92))
  scene.stop()
  for (const { cell } of cells) cell.style.background = `url("${url}") center / ${size.width / devicePixelRatio}px ${size.height / devicePixelRatio}px`
} catch (error) { console.warn("The game's renderer could not draw Prontera:", error) }
canvas.remove()
labels.remove()
document.documentElement.dataset.grounds = "paving"
