// Bifrost's item previewer (addons/item-previewer, served at /addons/item-previewer/): one character drawn from the
// host's game files, with every job, hairstyle and colour, and every headgear, garment, weapon and shield the
// host's item tables and install can draw. It draws the way the game's portrait renderer does (render.mjs), so
// what it shows is what the world shows. The whole look lives in the address after "#", so a link opens the same
// picture. This page is Bifrost's own; the original game has no such tool. It uses the game client's modules
// (two folders up, the site root on a host) but nothing in the game uses it. The standalone page
// (standalone/index.html) starts this same module after reading the visitor's own data.grf.
import { Assets, imageToCanvas } from "../../assets.mjs"
import { Locale } from "../../i18n.mjs"
import { el } from "../../ui/dom.mjs"
import { loadCatalogue } from "./catalogue.mjs"
import { encodeApng } from "./formats/apng.mjs"
import { encodeGif } from "./formats/gif.mjs"
import { encodeWebp } from "./formats/webp.mjs"
import { encodeZip } from "./formats/zip.mjs"
import { jobLines, jobTab, jobTabOrder, otherLine, treeGrid } from "./jobs.mjs"
import { paletteCounter } from "./palettes.mjs"
import { openWardrobe } from "./wardrobe.mjs"
import { drawLook, lookFiles } from "./render.mjs"
import { lookPalettes } from "../../render/look.mjs"
import { text } from "./strings.mjs"
const root = document.getElementById("preview")
// The game page keeps the invite under this key for the tab (client/main.mjs), so a previewer opened from it needs no link.
const inviteKey = "bifrost.invite"

// Hairstyles, hair colours and clothes colours are what the install has, not a fixed number: the hairstyles from the
// host's tables (catalogue.mjs) and the colours counted from the palette files (palettes.mjs). Without a hairstyle
// table, the previewer offers rAthena's Pre-Renewal 42 (conf/battle/client.conf).
const fallbackHairStyles = 42
// The player actions worth looking at, in the order the original client numbers them (see render/actor.mjs).
const still = new Set([0, 2])
// How much larger than the small size the hairstyle and colour pictures are, by the "Pictures" choice. A larger
// tile lets the character fit at the next whole multiple of its pixels.
const pictureSizes = { 1: 1, 2: 1.5, 3: 2 }
const actionList = [0, 1, 2, 3, 4, 5, 10, 11, 6, 12, 8]
const slots = ["headTop", "headMid", "headBottom", "robe", "weapon", "shield"]
// How the locale tables name each slot's equip locations; a costume counts with the slot it covers.
const slotLocations = {
  headTop: ["Upper Headgear", "Costume Upper Headgear"],
  headMid: ["Middle Headgear", "Costume Middle Headgear"],
  headBottom: ["Lower Headgear", "Costume Lower Headgear"],
  robe: ["Garment", "Costume Garment"],
  shield: ["Shield"],
}

// Which choices a headgear or garment list shows: items, items and the looks no item uses, or only those looks.
function showFilter() {
  return el("select", { class: "preview-filter", "aria-label": text.show },
    ...["items", "both", "looks"].map(value => el("option", { value, textContent: text.shows[value] })))
}
function pick(filter, slot, choices, loose) {
  if (filter === "looks") return loose[slot] ?? []
  return filter === "both" && loose[slot] ? [...choices[slot], ...loose[slot]] : choices[slot]
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index)

function readState() {
  const hash = new URLSearchParams(location.hash.slice(1))
  const number = (key, fallback) => (Number.isFinite(Number(hash.get(key))) && hash.get(key) !== null ? Number(hash.get(key)) : fallback)
  return {
    sex: hash.get("sex") === "f" ? "Female" : "Male",
    job: number("job", 0), hair: number("hair", 1), hairColor: number("hc", 0), clothesColor: number("cc", 0),
    headTop: number("top", 0), headMid: number("mid", 0), headBottom: number("low", 0), robe: number("robe", 0),
    weapon: number("weapon", 0), shield: number("shield", 0),
    direction: number("dir", 0), action: number("act", 0), zoom: number("zoom", 3), pictures: number("pics", 1),
    jobView: number("jv", 0) === 1 ? "line" : "stage", showMounts: number("mt", 1) === 1, bothSexes: number("bs", 0) === 1, hideUnshown: number("hu", 0) === 1, showIcons: number("ic", 0) === 1, onlyFavourites: number("fv", 0) === 1, headShow: ["item", "bare", "worn"][number("hm", 2)] ?? "worn", lookShow: number("lm", 0) ? "worn" : "bare",
  }
}

function writeState(state, invite) {
  const hash = new URLSearchParams({ invite, sex: state.sex === "Female" ? "f" : "m", job: state.job, hair: state.hair, hc: state.hairColor, cc: state.clothesColor })
  for (const [key, part] of [["top", "headTop"], ["mid", "headMid"], ["low", "headBottom"], ["robe", "robe"], ["weapon", "weapon"], ["shield", "shield"]]) {
    if (state[part]) hash.set(key, state[part])
  }
  hash.set("dir", state.direction)
  hash.set("act", state.action)
  hash.set("zoom", state.zoom)
  hash.set("pics", state.pictures)
  hash.set("jv", state.jobView === "line" ? 1 : 0)
  hash.set("mt", state.showMounts ? 1 : 0)
  hash.set("bs", state.bothSexes ? 1 : 0)
  hash.set("hu", state.hideUnshown ? 1 : 0)
  hash.set("ic", state.showIcons ? 1 : 0)
  hash.set("fv", state.onlyFavourites ? 1 : 0)
  hash.set("hm", ["item", "bare", "worn"].indexOf(state.headShow))
  hash.set("lm", state.lookShow === "worn" ? 1 : 0)
  history.replaceState(null, "", `#${hash}`)
}

function readInvite() {
  const linked = new URLSearchParams(location.hash.slice(1)).get("invite")
  try {
    if (linked) sessionStorage.setItem(inviteKey, linked)
    return linked ?? sessionStorage.getItem(inviteKey)
  } catch {
    return linked
  }
}

// Which slot an armor piece shows in: the highest headgear it covers, as rAthena sends its look.
function slotOf(item) {
  if (item.category === "weapon") return item.view ? "weapon" : undefined
  for (const slot of ["headTop", "headMid", "headBottom", "robe", "shield"]) {
    if (item.locations?.some(location => slotLocations[slot].includes(location))) return slot
  }
  return undefined
}

// The sprite a choice is drawn with, as the game files name it: a headgear's or garment's look file, or a weapon's
// or shield's resource name. The hover shows it and the search finds it.
const spriteName = name => (typeof name === "string" && name ? name.replace(/^_/, "") : undefined)

// Every choice each slot offers: items whose look the install can draw, then (when asked) looks no item uses.
function buildChoices(items, looks) {
  const choices = Object.fromEntries(slots.map(slot => [slot, []]))
  const usedViews = { headTop: new Set(), headMid: new Set(), headBottom: new Set(), robe: new Set() }
  for (const item of items) {
    const slot = slotOf(item)
    if (!slot || !item.view) continue
    const head = slot.startsWith("head")
    if (head && !looks.accessories[item.view]) continue
    if (slot === "robe" && !looks.robes[item.view]) continue
    // Headgear and garments are drawn by their look; weapons and shields by the item, which names its kind.
    const sprite = spriteName(head ? looks.accessories[item.view] : slot === "robe" ? looks.robes[item.view] : item.resource)
    choices[slot].push({ value: head || slot === "robe" ? item.view : item.id, id: item.id, name: item.name, icon: item.icon, sprite })
    if (usedViews[slot]) usedViews[slot].add(item.view)
  }
  const loose = Object.fromEntries(slots.map(slot => [slot, []]))
  for (const slot of ["headTop", "headMid", "headBottom"]) {
    for (const view of Object.keys(looks.accessories)) {
      if (![...Object.values(usedViews).slice(0, 3)].some(set => set.has(Number(view)))) loose[slot].push({ value: Number(view), name: text.lookOnly.replace("{id}", view), sprite: spriteName(looks.accessories[view]) })
    }
  }
  for (const view of Object.keys(looks.robes)) {
    if (!usedViews.robe.has(Number(view))) loose.robe.push({ value: Number(view), name: text.lookOnly.replace("{id}", view), sprite: spriteName(looks.robes[view]) })
  }
  for (const slot of slots) choices[slot].sort((a, b) => a.name.localeCompare(b.name))
  return { choices, loose }
}

function select(label, options, value, onChange) {
  const input = el("select", { "aria-label": label }, ...options.map(([key, name]) => el("option", { value: String(key), textContent: name })))
  input.value = String(value)
  input.addEventListener("change", () => onChange(Number(input.value)))
  return el("label", { class: "preview-field" }, el("span", { textContent: label }), input)
}

async function start() {
  const invite = readInvite()
  if (!/^[a-f0-9]{32}$/.test(invite ?? "")) {
    root.querySelector(".preview-status").textContent = text.inviteMissing
    return
  }
  const assets = new Assets(invite)
  const locale = await Locale.load(invite)
  const { items, looks, jobs: jobTable, hairStyles } = await loadCatalogue(invite, locale)
  // The hairstyles of the chosen job's race and sex; the dye colours are counted (palettes.mjs) and kept here.
  const hairList = () => {
    const gender = state.sex === "Female" ? "female" : "male"
    const list = hairStyles?.[locale.job(state.job)?.race ?? "human"]?.[gender]
    return list?.length ? list : range(1, fallbackHairStyles)
  }
  const countPalettes = paletteCounter(assets)
  const dyes = { hairColor: 0, clothesColor: 0 }
  // Counts the hair colours of the chosen hairstyle and the clothes colours of the chosen job and sex, and redraws
  // those lists when a count changes.
  const countDyes = () => {
    const look = { job: state.job, sex: state.sex, hair: state.hair }
    const counts = {
      hairColor: countPalettes(`hair|${state.sex}|${state.hair}`, number => lookPalettes(locale, { ...look, hairColor: number }).head),
      clothesColor: countPalettes(`body|${state.sex}|${state.job}`, number => lookPalettes(locale, { ...look, clothesColor: number }).body),
    }
    for (const [key, count] of Object.entries(counts)) {
      count.then(number => {
        if (dyes[key] === number) return
        dyes[key] = number
        renderSwatches()
      })
    }
  }
  // The addon's own table of which job comes from which (tools/job-lines.mjs), beside this module.
  const jobParents = await fetch(new URL("job-lines.json", import.meta.url)).then(response => (response.ok ? response.json() : {})).catch(() => ({}))
  const { choices, loose } = buildChoices(items, looks)
  const names = new Map(items.map(item => [item.id, item.name]))
  const viewNames = Object.fromEntries(slots.map(slot => [slot, new Map(choices[slot].map(choice => [choice.value, choice.name]))]))
  const jobs = jobTable.filter(job => job.bodySprite?.male || job.bodySprite?.female).sort((a, b) => a.id - b.id)

  const state = readState()
  let frame = 0
  let playing = true
  let timing = { frames: 1, interval: 150 }
  let drawing = 0

  const canvas = el("canvas", { class: "preview-canvas", width: 360, height: 360, "aria-label": text.title })
  const status = el("p", { class: "preview-status", role: "status" })
  const stageFrame = el("div", { class: "preview-frame" }, canvas)
  // The canvas keeps one pixel per screen pixel at whatever size the page gives it, so the browser never
  // stretches the picture.
  new ResizeObserver(() => {
    const ratio = devicePixelRatio || 1
    // The frame around the canvas sets its room; the canvas takes the largest whole number of screen pixels
    // that fits, and its page size is set from that, so no fraction of a pixel is stretched.
    const width = Math.floor(stageFrame.clientWidth * ratio)
    const height = Math.floor(stageFrame.clientHeight * ratio)
    if (width && height && (width !== canvas.width || height !== canvas.height)) {
      canvas.width = width
      canvas.height = height
      canvas.style.width = `${width / ratio}px`
      canvas.style.height = `${height / ratio}px`
      draw()
    }
  }).observe(stageFrame)
  const slotRows = el("div", { class: "preview-slots" })

  // Dragging the picture moves the character (in page pixels); Centre puts it back. Some newer headgear and
  // garments reach far past the body, and this, with the full view, lets them be seen whole.
  const pan = [0, 0]
  let dragFrom
  canvas.addEventListener("pointerdown", event => {
    dragFrom = [event.clientX - pan[0], event.clientY - pan[1]]
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener("pointermove", event => {
    if (!dragFrom) return
    pan[0] = event.clientX - dragFrom[0]
    pan[1] = event.clientY - dragFrom[1]
    draw()
  })
  const endDrag = () => { dragFrom = undefined }
  canvas.addEventListener("pointerup", endDrag)
  canvas.addEventListener("pointercancel", endDrag)
  const centre = () => { pan[0] = pan[1] = 0; draw() }

  // Export. The animated formats (APNG, GIF, WebP) play every frame of the chosen action and facing, looping on
  // a transparent background. A sprite sheet lays the frames out in a grid (a row per facing), for the whole
  // character or only the parts picked. The game's own pictures are the images inside each part's SPR file,
  // and the game files are the SPR, ACT and palette files themselves. Drawn exports are at 1x, 2x or 3x the
  // game's pixels and cropped to what is drawn.
  const exportScale = el("select", { "aria-label": text.exportSize }, ...[1, 2, 3].map(size => el("option", { value: size, textContent: `${size}×` })))
  const exportFormat = el("select", { "aria-label": text.exportFormat },
    ...Object.entries(text.exportFormats).map(([value, name]) => el("option", { value, textContent: name })))
  const partNames = ["body", "head", "headTop", "headMid", "headBottom", "robe", "weapon", "shield"]
  const exportParts = el("select", { multiple: true, size: 5, "aria-label": text.exportParts, title: text.exportPartsHint },
    el("option", { value: "all", selected: true, textContent: text.wholeCharacter }),
    ...partNames.map(part => el("option", { value: part, textContent: text.parts[part] })))
  const exportFacing = el("select", { "aria-label": text.exportFacing }, el("option", { value: "one", textContent: text.facingThis }), el("option", { value: "all", textContent: text.facingAll }))
  const exportSeparate = el("input", { type: "checkbox" })
  const exportOptions = el("div", { class: "preview-export-options", hidden: true },
    el("label", { class: "preview-field" }, el("span", { textContent: text.exportParts }), exportParts),
    el("div", { class: "preview-export-column" },
      el("label", { class: "preview-field", dataset: { for: "sheet" } }, el("span", { textContent: text.exportFacing }), exportFacing),
      el("label", { class: "preview-check" }, exportSeparate, el("span", { textContent: text.exportSeparate }))))
  const showExportOptions = () => {
    const kind = exportFormat.value
    exportOptions.hidden = !["sheet", "pictures", "files"].includes(kind)
    exportFacing.parentElement.hidden = kind !== "sheet"
    exportScale.hidden = kind === "files" || kind === "pictures"
  }
  exportFormat.addEventListener("change", showExportOptions)
  const exportButton = el("button", { type: "button", class: "btn", textContent: text.exportGif })

  const fileStem = () => `bifrost-${locale.jobName(state.job).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`
  const pngBytes = canvas => new Promise(resolve => canvas.toBlob(blob => resolve(blob.arrayBuffer().then(buffer => new Uint8Array(buffer))), "image/png"))
  const save = (bytes, name, type) => {
    const link = el("a", { href: URL.createObjectURL(new Blob([bytes], { type })), download: name })
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  }
  // The parts picked in the list: every part the look has for "Whole character", else those chosen.
  const chosenParts = available => {
    const picked = [...exportParts.selectedOptions].map(option => option.value)
    return !picked.length || picked.includes("all") ? available : picked.filter(part => available.includes(part))
  }

  // Draws every frame of the action for each facing in `directions`, with only `only` (all parts when
  // undefined), and crops all of them to one box around everything drawn. Returns rows of { width, height,
  // rgba, delay }, a row per facing.
  async function renderRows({ size, directions, only, threshold }) {
    const sheet = document.createElement("canvas")
    sheet.width = sheet.height = 640 * size
    const context = sheet.getContext("2d", { willReadFrequently: true })
    const look = { ...state }
    const rows = []
    let interval = 150
    for (const direction of directions) {
      const first = await drawLook(sheet, { assets, locale, look, direction, action: state.action, frame: 0, scale: size, only })
      if (!first) { rows.push([]); continue }
      interval = first.interval
      const count = still.has(state.action) ? 1 : first.frames
      const shots = []
      for (let index = 0; index < count; index++) {
        if (index) await drawLook(sheet, { assets, locale, look, direction, action: state.action, frame: index, scale: size, only })
        shots.push(context.getImageData(0, 0, sheet.width, sheet.height))
      }
      rows.push(shots)
    }
    let left = sheet.width, top = sheet.height, right = -1, bottom = -1
    for (const shot of rows.flat()) {
      for (let y = 0; y < shot.height; y++) {
        for (let x = 0; x < shot.width; x++) {
          if (shot.data[(y * shot.width + x) * 4 + 3] < threshold) continue
          if (x < left) left = x
          if (x > right) right = x
          if (y < top) top = y
          if (y > bottom) bottom = y
        }
      }
    }
    if (right < 0) return []
    const width = right - left + 1
    const height = bottom - top + 1
    return rows.map(shots => shots.map(shot => {
      const rgba = new Uint8ClampedArray(width * height * 4)
      for (let y = 0; y < height; y++) rgba.set(shot.data.subarray(((top + y) * shot.width + left) * 4, ((top + y) * shot.width + left + width) * 4), y * width * 4)
      return { width, height, rgba, delay: interval }
    }))
  }

  // A grid of frames, a row per facing, as PNG bytes.
  function sheetCanvas(rows) {
    const cell = rows.flat()[0]
    const canvas = document.createElement("canvas")
    canvas.width = cell.width * Math.max(...rows.map(row => row.length))
    canvas.height = cell.height * rows.length
    const context = canvas.getContext("2d")
    rows.forEach((row, y) => row.forEach((frame, x) => context.putImageData(new ImageData(frame.rgba, frame.width, frame.height), x * frame.width, y * frame.height)))
    return canvas
  }

  // Every image inside an SPR file, side by side in a grid of equal cells, at the game's own size.
  function pictureCanvas(spr) {
    const images = spr.frames.filter(image => image.width && image.height)
    const cellWidth = Math.max(1, ...images.map(image => image.width))
    const cellHeight = Math.max(1, ...images.map(image => image.height))
    const columns = Math.max(1, Math.ceil(Math.sqrt(images.length)))
    const canvas = document.createElement("canvas")
    canvas.width = cellWidth * columns
    canvas.height = cellHeight * Math.max(1, Math.ceil(images.length / columns))
    const context = canvas.getContext("2d")
    images.forEach((image, index) => {
      const data = new ImageData(new Uint8ClampedArray(image.rgba.buffer, image.rgba.byteOffset, image.width * image.height * 4), image.width, image.height)
      context.putImageData(data, (index % columns) * cellWidth, Math.floor(index / columns) * cellHeight)
    })
    return canvas
  }

  async function runExport() {
    const kind = exportFormat.value
    const size = Number(exportScale.value)
    const stem = fileStem()
    if (kind === "png" || kind === "gif" || kind === "webp") {
      const [frames] = await renderRows({ size, directions: [state.direction], threshold: kind === "gif" ? 128 : 1 })
      if (!frames?.length) return
      if (kind === "gif") return save(encodeGif(frames), `${stem}-${size}x.gif`, "image/gif")
      if (kind === "webp") return save(await encodeWebp(frames), `${stem}-${size}x.webp`, "image/webp")
      return save(await encodeApng(frames), `${stem}-${size}x.png`, "image/apng")
    }
    const files = await lookFiles({ assets, locale, look: { ...state } })
    const parts = chosenParts(partNames.filter(part => files[part]))
    if (!parts.length) return
    const separate = exportSeparate.checked && parts.length > 1
    if (kind === "sheet") {
      const directions = exportFacing.value === "all" ? range(0, 7) : [state.direction]
      const groups = separate ? parts.map(part => [part]) : [parts]
      const outputs = []
      for (const group of groups) {
        const rows = await renderRows({ size, directions, only: group, threshold: 1 })
        if (!rows.flat().length) continue
        outputs.push({ name: `${stem}-${separate ? group[0] : "sheet"}-${size}x.png`, bytes: await pngBytes(sheetCanvas(rows.filter(row => row.length))) })
      }
      if (outputs.length === 1) return save(outputs[0].bytes, outputs[0].name, "image/png")
      if (outputs.length) return save(encodeZip(outputs), `${stem}-sheets-${size}x.zip`, "application/zip")
      return
    }
    if (kind === "pictures") {
      const outputs = await Promise.all(parts.map(async part => ({ name: `${stem}-${part}-pictures.png`, bytes: await pngBytes(pictureCanvas(files[part].sheet.spr)) })))
      if (outputs.length === 1) return save(outputs[0].bytes, outputs[0].name, "image/png")
      if (!separate) {
        // One picture: each part's grid below the last.
        const canvases = parts.map(part => pictureCanvas(files[part].sheet.spr))
        const joined = document.createElement("canvas")
        joined.width = Math.max(...canvases.map(canvas => canvas.width))
        joined.height = canvases.reduce((sum, canvas) => sum + canvas.height, 0)
        let y = 0
        for (const canvas of canvases) { joined.getContext("2d").drawImage(canvas, 0, y); y += canvas.height }
        return save(await pngBytes(joined), `${stem}-pictures.png`, "image/png")
      }
      return save(encodeZip(outputs), `${stem}-pictures.zip`, "application/zip")
    }
    // The game's own files, under their own paths inside the archive.
    const outputs = []
    for (const part of parts) {
      const { path, palette } = files[part]
      for (const file of [`data/sprite/${path}.spr`, `data/sprite/${path}.act`, palette]) {
        const bytes = file && (await assets.bytes(file).catch(() => undefined))
        if (bytes) outputs.push({ name: separate ? `${part}/${file.split("/").pop()}` : file, bytes })
      }
    }
    if (outputs.length) save(encodeZip(outputs), `${stem}-game-files.zip`, "application/zip")
  }

  exportButton.addEventListener("click", async () => {
    exportButton.disabled = true
    exportButton.textContent = text.exporting
    try {
      await runExport()
    } catch (error) {
      console.error(error)
      status.textContent = error.message
    } finally {
      exportButton.disabled = false
      exportButton.textContent = text.exportGif
    }
  })
  const fullButton = el("button", { type: "button", class: "btn", textContent: text.fullView })
  fullButton.addEventListener("click", () => {
    const full = document.body.classList.toggle("preview-full")
    fullButton.textContent = full ? text.exitFullView : text.fullView
  })
  addEventListener("keydown", event => {
    if (event.key === "Escape" && document.body.classList.contains("preview-full")) fullButton.click()
  })

  async function draw() {
    const ticket = ++drawing
    const look = { ...state, sex: state.sex }
    // The zoom is a whole number of screen pixels per sprite pixel: on a 150% display 2× draws each sprite
    // pixel as 3 screen pixels, never 1.5 or 3.5, which would make some pixels wider than others.
    const scale = Math.max(1, Math.round(state.zoom * (devicePixelRatio || 1)))
    const ratio = devicePixelRatio || 1
    const origin = [Math.round(pan[0] * ratio), Math.round(pan[1] * ratio)]
    const result = await drawLook(canvas, { assets, locale, look, direction: state.direction, action: state.action, frame, scale, origin })
    if (ticket !== drawing) return
    if (!result) {
      canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height)
      status.textContent = text.noBody
    } else {
      status.textContent = ""
      // Standing and sitting have three frames that are not an animation: they are where the head looks
      // (ahead, left, right), which the original client picks by head direction. Hold the first, looking ahead.
      timing = still.has(state.action) ? { ...result, frames: 1 } : result
    }
  }

  // Hairstyles and colours are shown as small pictures of this character, each drawn with that choice: the
  // heads framed close for hairstyles and hair colours, the whole body for clothes colours. A grid is drawn
  // again only when what its pictures depend on changes; otherwise only the chosen one moves.
  // Jobs are pictures too, a whole body each, sorted into tabs by kind (jobTab).
  // Or, with "Show jobs by: Class", by line (jobLines): one class at a time as a tree, and an "Other" tab for jobs in no class.
  let jobTabShown = jobTab(locale.job(state.job) ?? { id: 0, name: "" })
  const jobTabs = jobTabOrder.filter(tab => jobs.some(job => jobTab(job) === tab))
  const { lines, lineOf, isMount } = jobLines(jobs, jobParents)
  // Without the job-lines table there are no lines to show; the choice is then left out.
  const hasLines = Object.keys(jobParents).length > 0
  if (!hasLines) state.jobView = "stage"
  let lineShown = lineOf(state.job)
  const jobsById = new Map(jobs.map(job => [job.id, job]))
  const tabBar = el("div", { class: "preview-tabs", role: "tablist" })
  const jobViewSelect = select(text.jobView, [[0, text.jobViews.stage], [1, text.jobViews.line]], state.jobView === "line" ? 1 : 0, value => {
    state.jobView = value ? "line" : "stage"
    lineShown = lineOf(state.job)
    jobTabShown = jobTab(locale.job(state.job) ?? { id: 0, name: "" })
    writeState(state, invite)
    renderTabs()
    renderSwatches()
  })
  jobViewSelect.hidden = !hasLines
  // Mounted jobs (Peco Peco, dragons, gryphons, wargs, Madogear ...) shown or left out, in either view.
  // Each job shows one sex (the chosen one) or both side by side.
  const jobOption = (key, label) => {
    const box = el("input", { type: "checkbox", checked: state[key] })
    box.addEventListener("change", () => { state[key] = box.checked; writeState(state, invite); renderSwatches() })
    return el("label", { class: "preview-check" }, box, el("span", { textContent: label }))
  }
  const jobHead = el("div", { class: "preview-job-head" },
    el("div", { class: "preview-job-options" }, jobViewSelect, jobOption("showMounts", text.showMounts), jobOption("bothSexes", text.bothSexes)), tabBar)

  const swatchGroups = [
    { key: "sex", label: text.sex, values: ["Male", "Female"], caption: value => (value === "Female" ? text.female : text.male),
      crop: "full", size: [60, 90], room: [44, 84], depends: ["job", "hair", "hairColor", "clothesColor", "pictures", "lookShow", "wornKey"] },
    { key: "job", label: text.job, caption: id => locale.jobName(id),
      values: () => (state.jobView === "line" ? { trees: lines.get(lineShown) ?? [] }
        : jobs.filter(job => jobTab(job) === jobTabShown && (state.showMounts || !isMount(job))).map(job => job.id)),
      crop: "full", size: [60, 90], room: [44, 84], plain: true, depends: ["sex", "hair", "hairColor", "pictures", "jobTabShown", "showMounts", "bothSexes", "lookShow", "wornKey"], head: jobHead, bothSexes: true },
    { key: "hair", label: text.hair, values: hairList, crop: "bust", size: [64, 64], room: [44, 50], depends: ["sex", "job", "hairColor", "pictures", "lookShow", "wornKey"] },
    { key: "hairColor", label: text.hairColor, values: () => range(0, dyes.hairColor), crop: "bust", size: [64, 64], room: [44, 50], depends: ["sex", "job", "hair", "hairColors", "pictures", "lookShow", "wornKey"] },
    { key: "clothesColor", label: text.clothesColor, values: () => range(0, dyes.clothesColor), crop: "full", size: [60, 90], room: [44, 84], depends: ["sex", "job", "hair", "hairColor", "clothesColors", "pictures", "lookShow", "wornKey"] },
  ].map(group => ({ ...group, values: typeof group.values === "function" ? group.values : (list => () => list)(group.values), grid: el("div", { class: `preview-swatches ${group.crop}`, role: "radiogroup", "aria-label": group.label }), drawn: "" }))
  // Every picture section folds open and shut from its heading, like a <details> element does.
  const fold = (label, ...children) => el("details", { class: "preview-swatch-group", open: true }, el("summary", {}, el("h2", { textContent: label })), ...children)
  const lookShowSelect = select(text.picturesShow, [[0, text.showModes.bare], [1, text.showModes.worn]], state.lookShow === "worn" ? 1 : 0,
    value => { state.lookShow = value ? "worn" : "bare"; changed() })
  const swatchSection = el("div", { class: "preview-swatch-groups" }, lookShowSelect, ...swatchGroups.map(group => fold(group.label, group.head ?? null, group.grid)))

  // Equipment as pictures: the character wearing each piece, in a tab per slot (headgear, garment, weapon,
  // shield), with a search. Tiles are drawn only as they scroll into view, and a few hundred at a time, since a
  // slot can offer a couple of thousand pieces.
  const headSlots = slots
  const headPage = 120
  let headTab = "headTop"
  let headShown = headPage
  const headTabs = el("div", { class: "preview-tabs", role: "tablist" })
  const headSearch = el("input", { type: "search", class: "preview-search", placeholder: text.search, "aria-label": text.search })
  const headLooseToggle = showFilter()
  const headCount = el("p", { class: "preview-count" })
  const headGrid = el("div", { class: "preview-swatches headgear", role: "radiogroup", "aria-label": text.equipment })
  const headMore = el("button", { type: "button", class: "btn preview-more", textContent: text.showMore })
  const lazy = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      lazy.unobserve(entry.target)
      entry.target.paint?.()
    }
  }, { rootMargin: "200px" })
  const headShowSelect = select(text.picturesShow, [["item", text.showModes.item], ["bare", text.showModes.onCharacter], ["worn", text.showModes.worn]].map(([key, name], index) => [index, name]),
    ["item", "bare", "worn"].indexOf(state.headShow), value => { state.headShow = ["item", "bare", "worn"][value]; changed() })
  const iconToggle = el("input", { type: "checkbox", checked: state.showIcons })
  iconToggle.addEventListener("change", () => { state.showIcons = iconToggle.checked; writeState(state, invite); renderHeadgear(true) })
  // Favourite pieces (wardrobe.mjs): a star on each tile, and a choice to list only those.
  const wardrobe = openWardrobe()
  const favouriteToggle = el("input", { type: "checkbox", checked: state.onlyFavourites })
  favouriteToggle.addEventListener("change", () => { state.onlyFavourites = favouriteToggle.checked; headShown = headPage; writeState(state, invite); renderHeadgear(true) })
  const hideToggle = el("input", { type: "checkbox", checked: state.hideUnshown })
  hideToggle.addEventListener("change", () => { state.hideUnshown = hideToggle.checked; writeState(state, invite); renderHeadgear(true) })
  const headSection = fold(text.equipment,
    headShowSelect,
    headTabs,
    el("div", { class: "preview-picker-head" }, headSearch, headLooseToggle, el("label", { class: "preview-check" }, hideToggle, el("span", { textContent: text.hideUnshown })),
      el("label", { class: "preview-check" }, iconToggle, el("span", { textContent: text.showIcons })),
      el("label", { class: "preview-check" }, favouriteToggle, el("span", { textContent: text.onlyFavourites }))),
    headCount, headGrid, headMore)
  headSearch.addEventListener("input", () => { headShown = headPage; renderHeadgear(true) })
  headLooseToggle.addEventListener("change", () => { headShown = headPage; renderHeadgear(true) })
  headMore.addEventListener("click", () => { headShown += headPage; renderHeadgear(true) })
  let headDrawn = ""
  // A favourite is an item (by its id), or a look no item uses (by its look id), so items sharing a look stay apart.
  const pieceOf = choice => (choice.id ? `item ${choice.id}` : `look ${choice.value}`)
  // A tile's star: filled for a favourite. Clicking it changes only the favourite, not what is worn.
  const star = (slot, value) => {
    const chosen = wardrobe.isFavourite(slot, value)
    const mark = el("span", { class: `preview-star${chosen ? " chosen" : ""}`, role: "button", tabIndex: 0, textContent: chosen ? "\u2605" : "\u2606",
      title: chosen ? text.unfavourite : text.favourite, "aria-label": chosen ? text.unfavourite : text.favourite, "aria-pressed": String(chosen) })
    const flip = event => {
      event.stopPropagation()
      event.preventDefault()
      const now = wardrobe.toggleFavourite(slot, value)
      mark.classList.toggle("chosen", now)
      mark.textContent = now ? "\u2605" : "\u2606"
      mark.title = now ? text.unfavourite : text.favourite
      mark.setAttribute("aria-label", mark.title)
      mark.setAttribute("aria-pressed", String(now))
      if (state.onlyFavourites && !now) renderHeadgear(true)
    }
    mark.addEventListener("click", flip)
    mark.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") flip(event) })
    return mark
  }

  // Saved outfits (wardrobe.mjs): the look as it is now, under a name, with a small picture of it; clicking one puts
  // it back on, and its cross forgets it.
  const outfitName = el("input", { type: "text", class: "preview-search", placeholder: text.outfitName, "aria-label": text.outfitName, maxLength: 40 })
  const outfitGrid = el("div", { class: "preview-swatches full preview-outfits" })
  const saveOutfit = () => {
    wardrobe.saveOutfit(outfitName.value || text.outfitDefault.replace("{n}", wardrobe.outfits().length + 1), state)
    outfitName.value = ""
    renderOutfits()
  }
  outfitName.addEventListener("keydown", event => { if (event.key === "Enter") saveOutfit() })
  const outfitSection = fold(text.savedOutfits,
    el("div", { class: "preview-picker-head" }, outfitName, el("button", { type: "button", class: "btn", textContent: text.saveOutfit, onclick: saveOutfit })),
    el("p", { class: "preview-note", textContent: text.outfitsKept }),
    outfitGrid)
  function renderOutfits() {
    const outfits = wardrobe.outfits()
    if (!outfits.length) {
      outfitGrid.replaceChildren(el("p", { class: "preview-status", textContent: text.noOutfits }))
      return
    }
    const ratio = devicePixelRatio || 1
    outfitGrid.replaceChildren(...outfits.map((outfit, index) => {
      const thumb = el("canvas", { width: Math.round(60 * ratio), height: Math.round(90 * ratio), "aria-hidden": "true", style: { width: "60px", height: "90px" } })
      drawLook(thumb, { assets, locale, look: outfit.look, crop: "full", whole: Math.max(1, Math.floor(ratio)) }).catch(() => {})
      const remove = el("span", { class: "preview-outfit-remove", role: "button", tabIndex: 0, textContent: "\u00d7", title: text.deleteOutfit, "aria-label": `${text.deleteOutfit} ${outfit.name}` })
      const forget = event => { event.stopPropagation(); event.preventDefault(); wardrobe.deleteOutfit(index); renderOutfits() }
      remove.addEventListener("click", forget)
      remove.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") forget(event) })
      return el("button", { type: "button", class: "preview-swatch preview-outfit", title: outfit.name, style: { width: "72px" },
        onclick: () => { Object.assign(state, outfit.look); changed() } }, thumb, el("span", { class: "preview-swatch-name", textContent: outfit.name }), remove)
    }))
  }
  renderOutfits()

  function renderHeadgear(force = false) {
    headTabs.replaceChildren(...headSlots.map(slot => el("button", {
      type: "button", role: "tab", class: `btn preview-tab${slot === headTab ? " chosen" : ""}`, "aria-selected": String(slot === headTab),
      textContent: text.slots[slot], onclick: () => { headTab = slot; headShown = headPage; renderHeadgear(true) },
    })))
    // The pictures show the whole look, so they are drawn again when anything but this slot's own choice changes.
    const key = [headTab, headShown, headSearch.value, headLooseToggle.value, state.onlyFavourites, state.hideUnshown, state.showIcons, state.headShow, state.robe, state.sex, state.job, state.hair, state.hairColor, state.pictures,
      ...headSlots.filter(slot => slot !== headTab).map(slot => state[slot])].join("|")
    if (force || key !== headDrawn) {
      headDrawn = key
      const query = headSearch.value.trim().toLowerCase()
      const pool = pick(headLooseToggle.value, headTab, choices, loose)
      // A name or sprite name matches anywhere; an id ("1101" or "#1101") matches the item id or the look id.
      const id = query.replace(/^#/, "")
      const favourite = choice => !state.onlyFavourites || wardrobe.isFavourite(headTab, pieceOf(choice))
      const matches = (query ? pool.filter(choice => choice.name.toLowerCase().includes(query) || choice.sprite?.toLowerCase().includes(query)
        || String(choice.id) === id || String(choice.value) === id) : pool).filter(favourite)
      headCount.textContent = text.count.replace("{shown}", Math.min(matches.length, headShown)).replace("{total}", matches.length)
      headMore.hidden = matches.length <= headShown
      const ratio = devicePixelRatio || 1
      const side = Math.round(64 * pictureSizes[state.pictures])
      const multiple = Math.max(1, Math.floor(Math.min(side * ratio / 44, side * ratio / 50)))
      // Headgear is framed on the head; a garment, weapon or shield needs the whole body, at the same multiple.
      const body = !headTab.startsWith("head")
      const [tileWidth, tileHeight] = body ? [Math.max(Math.round(side * 0.9), Math.ceil((44 * multiple * 1.08) / ratio)), Math.ceil((84 * multiple * 1.08) / ratio)] : [side, side]
      headLooseToggle.hidden = headTab === "weapon" || headTab === "shield" 
      lazy.disconnect()
      headGrid.replaceChildren(...matches.slice(0, headShown).map(choice => {
        const thumb = el("canvas", { width: Math.round(tileWidth * ratio), height: Math.round(tileHeight * ratio), "aria-hidden": "true", style: { width: `${tileWidth}px`, height: `${tileHeight}px` } })
        // The item's inventory icon, beside the picture, at the same whole multiple as the sprites.
        const iconSide = 24 * multiple / ratio
        const iconCanvas = state.showIcons ? el("canvas", { class: "preview-item-icon", width: 24 * multiple, height: 24 * multiple, "aria-hidden": "true", style: { width: `${iconSide}px`, height: `${iconSide}px` } }) : null
        const button = el("button", { type: "button", class: "preview-swatch", role: "radio", style: { width: `${Math.max(side, tileWidth) + 12 + (iconCanvas ? iconSide + 4 : 0)}px` }, title: [choice.name, choice.id && `${text.itemId}: ${choice.id}`, choice.sprite && `${text.sprite}: ${choice.sprite}`].filter(Boolean).join("\n"), dataset: { value: choice.value },
          onclick: () => { state[headTab] = choice.value; changed() } }, iconCanvas ? el("span", { class: "preview-swatch-row" }, iconCanvas, thumb) : thumb, el("span", { class: "preview-swatch-name", textContent: choice.name }),
          // The item id, to find the piece in the game's own tables and in rAthena's; a look no item uses has none.
          choice.id ? el("span", { class: "preview-swatch-id", textContent: `#${choice.id}` }) : null, star(headTab, pieceOf(choice)))
        button.paint = () => {
          if (iconCanvas && choice.icon) {
            assets.image(`data/texture/${choice.icon}`).then(image => {
              if (!image) return
              const context = iconCanvas.getContext("2d")
              context.imageSmoothingEnabled = false
              context.drawImage(imageToCanvas(image), 0, 0, 24 * multiple, 24 * multiple)
            }).catch(() => {})
          }
          // The piece alone, on the bare character, or with everything else that is worn.
          const worn = state.headShow === "worn" ? Object.fromEntries(slots.map(slot => [slot, state[slot]])) : {}
          const look = { job: state.job, sex: state.sex, hair: state.hair, hairColor: state.hairColor, clothesColor: state.clothesColor, ...worn, [headTab]: choice.value }
          // Weapons and shields have pictures only in the "ready" stance (see render/actor.mjs), so those tiles use it.
          const action = headTab === "weapon" || headTab === "shield" ? 4 : 0
          drawLook(thumb, { assets, locale, look, crop: body ? "full" : "bust", action, whole: multiple, only: state.headShow === "item" ? [headTab] : undefined })
            // A piece with no picture for this job and sex (many weapons, some garments) is hidden when asked.
            .then(result => { if (state.hideUnshown && !result?.parts?.includes(headTab)) button.hidden = true }).catch(() => {})
        }
        lazy.observe(button)
        return button
      }))
    }
    for (const button of headGrid.children) {
      const chosen = Number(button.dataset.value) === state[headTab]
      button.classList.toggle("chosen", chosen)
      button.setAttribute("aria-checked", String(chosen))
    }
  }

  function renderTabs() {
    if (state.jobView === "line") {
      tabBar.replaceChildren(...[...lines.keys()].map(root => el("button", {
        type: "button", role: "tab", class: `btn preview-tab${root === lineShown ? " chosen" : ""}`, "aria-selected": String(root === lineShown),
        textContent: root === otherLine ? text.otherJobs : locale.jobName(root), onclick: () => { lineShown = root; renderTabs(); renderSwatches() },
      })))
      return
    }
    tabBar.replaceChildren(...jobTabs.map(tab => el("button", {
      type: "button", role: "tab", class: `btn preview-tab${tab === jobTabShown ? " chosen" : ""}`, "aria-selected": String(tab === jobTabShown),
      textContent: text.jobTabs[tab], onclick: () => { jobTabShown = tab; renderTabs(); renderSwatches() },
    })))
  }
  renderTabs()
  countDyes()

  function renderSwatches() {
    for (const group of swatchGroups) {
      const wornKey = state.lookShow === "worn" ? [state.headTop, state.headMid, state.headBottom, state.robe].join(",") : ""
      const shownJobs = state.jobView === "line" ? `line:${lineShown}` : `stage:${jobTabShown}`
      const counted = { hairColors: dyes.hairColor, clothesColors: dyes.clothesColor }
      const key = group.depends.map(name => (name === "jobTabShown" ? shownJobs : name === "wornKey" ? wornKey : name in counted ? counted[name] : state[name])).join("|")
      if (key !== group.drawn) {
        group.drawn = key
        const swatch = value => {
          // The canvas has one pixel per screen pixel (a 150% display gets 1.5 times as many), and the
          // character is drawn at a whole multiple of its own pixels, so every sprite pixel is the same size.
          // Every grid uses the multiple the head-and-shoulders tiles allow, so clothes match hairstyles; the
          // whole-body tiles are then made tall enough to hold a body at that multiple.
          const ratio = devicePixelRatio || 1
          const headTile = Math.round(64 * pictureSizes[state.pictures] * ratio)
          const multiple = Math.max(1, Math.floor(Math.min(headTile / 44, headTile / 50)))
          const [width, height] = group.crop === "bust"
            ? group.size.map(side => Math.round(side * pictureSizes[state.pictures]))
            : group.room.map((side, index) => Math.max(Math.round(group.size[index] * 0.9), Math.ceil((side * multiple * 1.08) / ratio)))
          // With "Show both sexes", a job's picture is the male and the female side by side; otherwise the chosen sex.
          // (The look below has the sex each tile shows: the chosen one, or the tile's own in the Sex section.)
          const sexes = group.bothSexes && state.bothSexes ? ["Male", "Female"] : [undefined]
          const thumbs = sexes.map(() => el("canvas", { width: Math.round(width * ratio), height: Math.round(height * ratio), "aria-hidden": "true",
            style: { width: `${width}px`, height: `${height}px` } }))
          // Job pictures wear each job's own colours: a dye number means a different palette on every job.
          // "With what's worn" adds the chosen headgear and garment to every picture.
          const worn = state.lookShow === "worn" ? { headTop: state.headTop, headMid: state.headMid, headBottom: state.headBottom, robe: state.robe } : {}
          const look = { job: state.job, sex: state.sex, hair: state.hair, hairColor: state.hairColor, clothesColor: group.plain ? 0 : state.clothesColor, ...worn, [group.key]: value }
          // One whole multiple for the grid, from the tile's screen pixels and the room a head and shoulders
          // (or a whole body) usually takes, so long and short hairstyles come out the same size.
          // A job the game draws for one sex only (Bard, Dancer) has no picture for the other; hide that tile.
          // With both sexes, a sex the job lacks leaves its half empty; the tile goes only when neither is drawn.
          Promise.all(sexes.map((sex, index) => drawLook(thumbs[index], { assets, locale, look: sex ? { ...look, sex } : look, crop: group.crop, whole: multiple }).catch(() => false)))
            .then(drawn => { if (!drawn.some(Boolean) && group.plain) button.hidden = true })
          const button = el("button", { type: "button", class: "preview-swatch", role: "radio", title: group.caption ? group.caption(value) : `${group.label} ${value}`, dataset: { value },
            style: group.caption ? { width: `${width * sexes.length + 12}px` } : null,
            onclick: () => { state[group.key] = value; changed() } }, sexes.length > 1 ? el("span", { class: "preview-swatch-row" }, ...thumbs) : thumbs[0], el("span", { class: group.caption ? "preview-swatch-name" : null, textContent: group.caption ? group.caption(value) : String(value) }))
          return button
        }
        const values = group.values()
        // Job lines come as trees (the main one, then the babies'), each drawn with its branches (jobs.mjs).
        group.grid.replaceChildren(...(values.trees
          ? values.trees.map(tree => (tree.list
            ? el("div", { class: "preview-job-list" }, ...tree.list.filter(id => state.showMounts || !isMount(jobsById.get(id))).map(swatch))
            : treeGrid(tree, swatch, { showMounts: state.showMounts })))
          : values.map(swatch)))
      }
      for (const button of group.grid.querySelectorAll(".preview-swatch")) {
        const chosen = button.dataset.value === String(state[group.key])
        button.classList.toggle("chosen", chosen)
        button.setAttribute("aria-checked", String(chosen))
      }
    }
  }

  function changed() {
    frame = 0
    countDyes()
    writeState(state, invite)
    renderHeadgear()
    renderSlots()
    renderSwatches()
    draw()
  }

  // Frames advance by the act file's own delay; drawing is skipped while the previous one is still loading.
  let last = performance.now()
  function tick(now) {
    if (playing && timing.frames > 1 && now - last >= timing.interval) {
      last = now
      frame = (frame + 1) % timing.frames
      draw()
    }
    requestAnimationFrame(tick)
  }

  function choiceName(slot, value) {
    if (!value) return text.none
    if (slot === "weapon" || slot === "shield") return names.get(value) ?? `#${value}`
    return viewNames[slot].get(value) ?? text.lookOnly.replace("{id}", value)
  }

  function renderSlots() {
    slotRows.replaceChildren(...slots.map(slot => el("div", { class: `preview-slot${headTab === slot ? " open" : ""}` },
      el("button", { type: "button", class: "btn preview-slot-name", onclick: () => {
        headTab = slot
        headShown = headPage
        headSection.open = true
        renderHeadgear(true)
        headSection.scrollIntoView({ behavior: "smooth", block: "start" })
      } },
        el("span", { class: "preview-slot-label", textContent: text.slots[slot] }),
        el("span", { class: "preview-slot-value", textContent: choiceName(slot, state[slot]) })),
      state[slot] ? el("button", { type: "button", class: "btn preview-clear", textContent: "×", "aria-label": `${text.slots[slot]}: ${text.none}`, onclick: () => { state[slot] = 0; changed() } }) : null)))
  }

  const playButton = el("button", { type: "button", class: "btn", textContent: text.pause })
  playButton.addEventListener("click", () => { playing = !playing; playButton.textContent = playing ? text.pause : text.play })
  const turn = step => { state.direction = (state.direction + step + 8) % 8; changed() }
  const copyButton = el("button", { type: "button", class: "btn", textContent: text.copyLink })
  copyButton.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(location.href).catch(() => {})
    copyButton.textContent = text.copied
    setTimeout(() => { copyButton.textContent = text.copyLink }, 1500)
  })

  const stage = el("section", { class: "preview-stage" }, stageFrame, status,
    el("div", { class: "preview-controls" },
      fullButton,
      el("span", { class: "preview-export" }, exportButton, exportFormat, exportScale),
      exportOptions,
      el("button", { type: "button", class: "btn", textContent: text.centre, onclick: centre }),
      el("button", { type: "button", class: "btn", textContent: "⟲", "aria-label": text.turnLeft, title: text.turnLeft, onclick: () => turn(1) }),
      el("button", { type: "button", class: "btn", textContent: "⟳", "aria-label": text.turnRight, title: text.turnRight, onclick: () => turn(-1) }),
      playButton,
      select(text.action, actionList.map(id => [id, text.actions[id]]), state.action, value => { state.action = value; changed() }),
      select(text.zoom, [[1, "1×"], [2, "2×"], [3, "3×"]], state.zoom, value => { state.zoom = value; changed() }),
      select(text.pictures, [[1, text.pictureSize.small], [2, text.pictureSize.medium], [3, text.pictureSize.large]], state.pictures, value => { state.pictures = value; changed() })))


  const reset = el("button", { type: "button", class: "btn", textContent: text.reset, onclick: () => { for (const slot of slots) state[slot] = 0; changed() } })
  root.replaceChildren(
    el("header", { class: "preview-head" }, el("h1", { textContent: text.title }), el("div", { class: "preview-actions" }, reset, copyButton)),
    el("div", { class: "preview-body" }, stage, el("div", { class: "preview-side" }, el("div", { class: "preview-swatch-groups" }, outfitSection), swatchSection, slotRows, el("div", { class: "preview-swatch-groups" }, headSection))))
  root.setAttribute("aria-busy", "false")
  document.title = `Bifrost · ${text.title}`
  changed()
  requestAnimationFrame(tick)
}

// A link pasted into this tab changes only the address after "#"; the page's own changes use replaceState,
// which does not fire this.
addEventListener("hashchange", () => location.reload())

start().catch(error => {
  console.error(error)
  const status = root.querySelector(".preview-status") ?? root.appendChild(el("p", { class: "preview-status" }))
  status.textContent = error.message
})
