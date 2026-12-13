// Bifrost fork: fills the Population Engine page (population.html) from the admin actions "population.status" and
// "population.save" (population-actions.mjs, POST /api/world behind the admin token) and saves the form. The token
// comes the way the Town talk page takes it (talk-data.js): from #admin= in the address, or from what the admin page
// remembered for this tab.
import { pageToken } from "/talk-data.js"

const token = pageToken()
const form = document.getElementById("settings")
const state = document.getElementById("state")
const notice = document.getElementById("notice")
const status = document.getElementById("status")
const numbers = ["count", "shopCount", "pricePercent", "stockMax"]
const switches = ["shops", "dungeonGear", "chatter"]
let defaults = {}

async function call(body) {
  const response = await fetch("/api/world", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const reply = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(reply.error ?? `The admin server answered ${response.status}.`)
  return reply
}

function show(settings) {
  for (const key of numbers) document.getElementById(key).value = String(settings[key])
  for (const key of switches) document.getElementById(key).checked = Boolean(settings[key])
}

function read() {
  return {
    ...Object.fromEntries(numbers.map(key => [key, Number(document.getElementById(key).value)])),
    ...Object.fromEntries(switches.map(key => [key, document.getElementById(key).checked])),
  }
}

function problem(text) {
  notice.textContent = text
  notice.hidden = !text
}

async function load() {
  try {
    const reply = await call({ action: "population.status" })
    defaults = reply.defaults
    show(reply.settings)
    if (!reply.reachable) state.textContent = "The game server is not running, so whether it has the Population Engine is unknown. The settings below are the saved ones."
    else if (reply.built) state.textContent = "This game server has the Population Engine built in."
    else state.textContent = "This game server was built without the Population Engine. Set BIFROST_POPULATION=on and start the host again to build it in; the settings below apply once it is."
    form.hidden = false
  } catch (error) {
    state.textContent = "Could not read the settings."
    problem(error.message)
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault()
  problem("")
  status.textContent = "Saving and restarting the game server…"
  try {
    const reply = await call({ action: "population.save", settings: read() })
    show(reply.saved)
    status.textContent = "Saved. The game server is restarting; shells fill in again at 100 every 10 seconds."
  } catch (error) {
    status.textContent = ""
    problem(error.message)
  }
})

document.getElementById("defaults").addEventListener("click", () => show(defaults))

load()
