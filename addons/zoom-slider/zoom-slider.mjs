// Zoom slider add-on: a small slider in the bottom right corner that zooms the game, for a mouse whose wheel only
// moves in steps. Drag it to zoom; click it to go to 1x, where one pixel of a sprite is one pixel of the screen.
// Bifrost's own addition; the original client has no such control.
//
// The game's page loads this file with one script tag and knows nothing else about it. It reaches the game only
// through window.bifrost, and draws in a shadow root, so its styles and the game's never meet.
import { spritePixelSize } from "/render/sprites.mjs"
import { installCrisp } from "./crisp.mjs"
import { distanceAtOne, distanceOf, label, placeOf, wholePixelSide } from "./scale.mjs"

const words = { name: "Zoom", hint: "Drag to zoom. Click for 1x." }
const trackWidth = 112
const handle = 8
const travel = trackWidth - handle
// A press that moves less than this, in CSS pixels, is a click.
const clickSlack = 3
// How near the 1x notch a drag is caught by it, in CSS pixels.
const notchPull = 3

const styles = `
  :host {
    --ink: rgb(255 255 255 / 0.92); --line: rgb(255 255 255 / 0.75); --edge: rgb(0 0 0 / 0.7);
    position: absolute; right: 12px; bottom: 8px; opacity: 0.8; transition: opacity 120ms ease-out;
  }
  :host(:hover), :host(:focus-within), :host([data-dragging]) { opacity: 1; }
  /* Fingers pinch to zoom, and a phone's skill bar has this corner. */
  @media (pointer: coarse) { :host { display: none; } }
  [role=slider] {
    display: flex; align-items: center; gap: 8px; height: 24px; padding: 0 4px; cursor: pointer;
    touch-action: none; user-select: none; outline: none;
  }
  .size {
    min-width: 26px; text-align: right; color: var(--ink); font: 11px/1 var(--font, sans-serif);
    font-variant-numeric: tabular-nums; text-shadow: 0 0 2px #000, 0 0 3px #000, 0 1px 2px #000;
  }
  .track { position: relative; width: ${trackWidth}px; height: ${handle}px; }
  .track::before {
    content: ""; position: absolute; inset: 3px 0; background: var(--line); box-shadow: 0 0 0 1px var(--edge);
  }
  .notch, .handle { position: absolute; left: 0; top: 0; height: ${handle}px; }
  .notch { width: 2px; margin-left: ${handle / 2 - 1}px; background: var(--ink); box-shadow: 0 0 0 1px var(--edge); }
  /* The handle is one square pixel: hollow at any other size, filled at 1x. */
  .handle { width: ${handle}px; box-sizing: border-box; border: 2px solid var(--ink); background: rgb(0 0 0 / 0.75); box-shadow: 0 0 0 1px var(--edge); }
  [data-exact] .handle { background: var(--ink); }
  :focus-visible .handle { outline: 2px solid var(--ink); outline-offset: 3px; }
`

function install({ scene }, hud) {
  const { camera, canvas } = scene
  // The distances the game keeps the wheel to, asked of the camera itself.
  const start = camera.distance
  camera.scale(1e-9)
  const near = camera.distance
  camera.scale(1e9)
  const wheelFar = camera.distance
  camera.distance = start

  let exact = false
  const one = () => distanceAtOne(canvas.height, camera.fov, spritePixelSize)
  // On a very tall screen (4K) 1x lies beyond the wheel's farthest; the range then reaches just that far.
  const range = () => ({ near, far: Math.max(wheelFar, one()) })
  camera.scale = factor => {
    const { near, far } = range()
    camera.distance = Math.min(far, Math.max(near, camera.distance * factor))
  }
  installCrisp(scene, spritePixelSize, () => exact && camera.distance === one())

  const host = document.createElement("div")
  host.id = "zoom-slider"
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = `<style>${styles}</style>
    <div role="slider" tabindex="0" aria-label="${words.name}" aria-valuemin="0" aria-valuemax="100" title="${words.hint}">
      <span class="size"></span><span class="track"><span class="notch"></span><span class="handle"></span></span>
    </div>`
  const slider = root.querySelector("[role=slider]")
  const track = root.querySelector(".track")
  const notchMark = root.querySelector(".notch")
  const handleMark = root.querySelector(".handle")
  const size = root.querySelector(".size")
  hud.append(host)

  // Above 200% the game draws at most two canvas pixels per CSS pixel and the browser enlarges them, so there is no
  // whole-pixel size to ask for.
  const fitCanvas = () => {
    const ratio = window.devicePixelRatio || 1
    const page = document.documentElement.getBoundingClientRect()
    const fitted = exact && ratio <= 2
    const width = fitted ? `${wholePixelSide(page.width, ratio)}px` : ""
    const height = fitted ? `${wholePixelSide(page.height, ratio)}px` : ""
    if (canvas.style.width !== width) canvas.style.width = width
    if (canvas.style.height !== height) canvas.style.height = height
  }
  const toOne = () => {
    exact = true
    fitCanvas()
    camera.distance = one()
  }
  const zoomTo = distance => {
    exact = false
    camera.distance = distance
  }

  // A press is followed on the window until it ends, wherever the pointer goes, and the world under it hears nothing
  // of it. Pointer capture would be shorter, but Chrome can report the end of one press's capture after the next
  // press has begun and drop that one's too: a click and then a drag from the same spot did nothing.
  let press
  const move = event => {
    event.stopPropagation()
    // The button came up where the page could not hear it.
    if (!(event.buttons & 1)) return release()
    if (!press.moved && Math.abs(event.clientX - press.x) < clickSlack) return
    press.moved = true
    host.toggleAttribute("data-dragging", true)
    const at = event.clientX - press.left - press.offset
    if (Math.abs(at - placeOf(one(), range()) * travel) <= notchPull) toOne()
    else zoomTo(distanceOf(at / travel, range()))
  }
  const up = event => {
    if (event.button !== 0) return
    event.stopPropagation()
    if (!press.moved) toOne()
    release()
  }
  const release = () => {
    press = undefined
    host.removeAttribute("data-dragging")
    removeEventListener("pointermove", move, true)
    removeEventListener("pointerup", up, true)
    removeEventListener("pointercancel", release, true)
  }
  slider.addEventListener("pointerdown", event => {
    if (event.button !== 0 || press) return
    // The keys stay with the game: a press does not take the focus.
    event.preventDefault()
    const left = track.getBoundingClientRect().left
    const at = placeOf(camera.distance, range()) * travel
    const grabbed = event.clientX - left - at
    // Held by the handle, it keeps the spot it was taken by; pressed elsewhere, its middle comes to the pointer.
    press = { x: event.clientX, left, offset: grabbed >= 0 && grabbed <= handle ? grabbed : handle / 2, moved: false }
    addEventListener("pointermove", move, true)
    addEventListener("pointerup", up, true)
    addEventListener("pointercancel", release, true)
  })
  slider.addEventListener("keydown", event => {
    const step = { ArrowRight: 0.02, ArrowUp: 0.02, ArrowLeft: -0.02, ArrowDown: -0.02 }[event.key]
    if (step) zoomTo(distanceOf(placeOf(camera.distance, range()) + step, range()))
    else if (event.key === "Enter" || event.key === " ") toOne()
    else return
    event.preventDefault()
    event.stopPropagation()
  })

  // The wheel, a pinch and the camera reset move the camera too, so the slider reads it rather than being told.
  let shown = ""
  let shownDistance = camera.distance
  let checkBar = 0
  const follow = now => {
    requestAnimationFrame(follow)
    if (hud.hidden) return
    fitCanvas()
    if (exact) {
      // The game measures the canvas when it draws, after a resize: 1x moves with it. Any other change of
      // distance is the player zooming away from 1x.
      if (camera.distance === shownDistance && camera.distance !== one()) camera.distance = one()
      else if (camera.distance !== one()) exact = false
    }
    shownDistance = camera.distance
    const place = placeOf(camera.distance, range())
    const state = `${place.toFixed(4)} ${placeOf(one(), range()).toFixed(4)} ${exact}`
    if (state !== shown) {
      shown = state
      handleMark.style.transform = `translateX(${place * travel}px)`
      notchMark.style.transform = `translateX(${placeOf(one(), range()) * travel}px)`
      size.textContent = label(one() / camera.distance, exact)
      slider.toggleAttribute("data-exact", exact)
      slider.setAttribute("aria-valuenow", String(Math.round(place * 100)))
      slider.setAttribute("aria-valuetext", size.textContent)
    }
    // In a narrow window the skill bar has this corner, or the player drags it here: sit above it then.
    if (now - checkBar > 500) {
      checkBar = now
      const bar = hud.querySelector(".skillbar")?.getBoundingClientRect()
      const box = host.getBoundingClientRect()
      const floor = hud.getBoundingClientRect().bottom
      const inTheWay = bar?.width && bar.right > box.left && bar.left < box.right && bar.bottom > floor - 8 - box.height
      host.style.bottom = inTheWay ? `${floor - bar.top + 4}px` : ""
    }
  }
  requestAnimationFrame(follow)
}

// The game makes window.bifrost and its HUD once it has read the install; until then there is nothing to zoom.
const waiting = setInterval(() => {
  const hud = document.getElementById("hud")
  if (!window.bifrost || !hud) return
  clearInterval(waiting)
  install(window.bifrost, hud)
}, 250)
