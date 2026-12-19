// Atelier (spec 01, "The Town talk page"): the drawing side of the DRAFT Town talk page. It is
// thin and meant to be thrown away when Bifrost's interface is reworked: it takes plain data from talk-data.js,
// which asks the admin actions and stays, and puts it into the blocks of talk.html. It asks every 3 seconds while
// the page is in front.
//
// Every value is put on the page as text, with textContent and text nodes, and never as HTML: a bot's line can
// carry a player's words, and this page holds the admin token. A test (addons/atelier/test/talk-page.test.mjs) fails
// if a script of the page uses a way to turn text into HTML.
import { createTalkData, layerState, pageToken, settingNames, settingsApplied } from "/talk-data.js"

const data = createTalkData({ token: pageToken() })
const $ = id => document.getElementById(id)

/** Builds an element: `text` becomes its text, and children that are strings become text nodes. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === "class") node.className = value
    else if (key === "text") node.textContent = String(value)
    else if (key === "onclick") node.addEventListener("click", value)
    else node.setAttribute(key, value === true ? "" : String(value))
  }
  node.append(...children.flat(Infinity).filter(child => child !== undefined && child !== null && child !== false && child !== ""))
  return node
}
const list = (id, items, empty) => $(id).replaceChildren(...(items.length ? items : empty ? [empty] : []).map(text => el("li", { text })))
const clock = at => new Date(at).toLocaleTimeString()
const count = (number, one) => `${number} ${one}${number === 1 ? "" : "s"}`
const percent = share => `${(share * 100).toFixed(2)}%`
const mapWords = (map, name) => (!name ? map : name.toLowerCase() === map ? name : `${name} (${map})`)

const stateWords = {
  neverRan: ["Has not run yet", "Town talk has not run on this host yet. It starts with the bots. Settings saved here apply when they start."],
  stopped: ["Bots are not running", "The bot process is not running. Settings saved here apply when the bots start."],
  switchedOff: ["Switched itself off", "Bots speak as they did before Town talk. To start it again, change the Town talk switch and save; then set the switch as you want it."],
  noLock: ["Not running here", "Another bot process holds Town talk's files, so this one only drops lines that don't fit their place."],
  on: ["On", "Bots near a player in a town say lines that fit the place and the speaker."],
  refused: ["Off: the lines failed their checks", "The Town talk switch is on, but nothing plays until the lines pass their checks. See block 5."],
  off: ["Off", "Bots speak as they did before Town talk; a line that names something its place lacks is still dropped."],
}
const momentWords = { idle: "idle chat", "errand.shop": "going to the shop", "errand.storage": "going to storage", "errand.save": "going to save", "errand.back": "back in town", exchange: "a conversation between two bots" }
const droppedWords = {
  place: "the line names something this place lacks", notDue: "a player nearby had heard a line too recently", nothingFit: "no card fit this bot in this place",
  busy: "the bot was busy", tooLong: "the line was too long for one chat message",
}
const kindWords = { idle: "Original idle line", errand: "Original errand line", greeting: "Greeting", reply: "Reply to a player", other: "Other line" }
const tallyWords = {
  other: "Greetings, replies, party and quest lines, said unchanged", kept: "Original idle and errand lines, said unchanged",
  outOfPlace: "Original lines dropped because they named something the place lacks", swapped: "Original lines replaced by a card",
  notDue: "Not said: a player nearby had heard a line too recently", nothingFit: "Not said: no card fit the bot and the place",
  busy: "Not said: the bot was busy", tooLong: "Not said: the line was too long for one chat message",
  noPlayer: "Not said: Town talk is on and no player was on the map",
}
const settingWords = {
  townTalk: "The Town talk switch", fixedGapSeconds: "The fixed gap", shortestGapSeconds: "The shortest gap when matching the writing", noRepeatMinutes: "The time before a line repeats", exchangeShare: "The share of conversations", askedShare: "The share of lines that are asked about", castVisitors: "Visitors speaking and joining conversations",
  playUnreviewed: "Playing unchecked lines", logDays: "The days the record is kept", logMegabytes: "The record's size",
  siegeSchedule: "The War of Emperium's weekly hours", siegeTimeZone: "The game server's time zone",
}

let live       // the last answer of each kind
let content
let record
let filledFrom = ""   // the saved settings the form was filled from, and the form as it stood then, as JSON
let filledForm = ""
let mapPicked = false
let feedDrawn = ""
let cardsDrawn = ""

// ---- block 1: state ----

function drawState() {
  const kind = layerState(live)
  const { process, state } = live
  $("state-word").textContent = stateWords[kind][0]
  const facts = [kind === "switchedOff" ? `It switched itself off at ${clock(state.switchedOff?.at)}: ${state.switchedOff?.reason}. ${stateWords[kind][1]}` : stateWords[kind][1]]
  if (state) {
    if (!process.running) facts.push(`What follows is what the bot process last wrote, on ${new Date(process.lastWrote).toLocaleString()}.`)
    const players = Object.entries(state.players ?? {}).filter(([, here]) => here > 0)
    facts.push(`${count(state.bots?.signedIn ?? 0, "bot")} signed in; Town talk follows ${state.bots?.wrapped ?? 0} of them.`)
    facts.push(players.length ? `Players near bots: ${players.map(([map, here]) => `${here} on ${map}`).join(", ")}.` : "No player is on a map with bots.")
    facts.push(`A bot's chat is heard ${count(state.hearing, "cell")} each way (the game server's area_size is ${state.areaSize}).`)
    facts.push(`Town talk remembers what ${count(state.heard?.listeners ?? 0, "player")} heard: ${count(state.heard?.entries ?? 0, "line")}.`)
    if (state.content) facts.push(state.content.good ? `The bots loaded ${count(state.content.cards, "card")} at ${clock(state.content.loadedAt)}; ${state.content.reviewed} are checked.` : `The bots refused the lines: ${state.content.errors?.[0] ?? "they failed their checks"}.`)
    facts.push(`The live feed is written for ${state.feed === "every map" ? "every map, while this page is open" : "maps with a player on them"}.`)
    if (state.log) facts.push(`Since the bots started: ${count(state.log.lines, "line")} noted, ${state.log.recorded} recorded as heard by a player, ${state.log.capped} left out because a day's record was full.`)
    const errors = state.errors ?? {}
    facts.push(errors.total ? `Errors: ${errors.total} since the bots started, ${errors.recent} in the last 10 minutes; the last at ${clock(errors.last?.at ?? 0)} in ${errors.last?.where}: ${errors.last?.message}. Town talk switches itself off at 20 in 10 minutes.` : "Errors: none since the bots started.")
    for (const problem of state.settingsProblems ?? []) facts.push(`The bots found a problem in the settings file: ${problem}.`)
  }
  list("state-facts", facts)
  const cpu = state?.cpu
  $("cpu").textContent = cpu ? `${percent(cpu.lastMinuteShare)} of one core over the last minute, ${percent(cpu.share)} since the bots started (${Math.round(cpu.totalMs)} ms of work in ${Math.round(cpu.upMs / 1000)} s). The budget is 2% of one core with 2,000 bots.` : "Nothing is measured yet."
  $("cpu-parts").replaceChildren(...Object.entries(cpu?.parts ?? {}).sort(([, one], [, other]) => other.ms - one.ms).map(([name, part]) => el("tr", {}, el("td", { text: name }), el("td", { text: part.ms.toFixed(1) }), el("td", { text: part.calls }))))
  $("tally").replaceChildren(...Object.keys(tallyWords).filter(key => Number.isFinite(state?.tally?.[key])).map(key => el("tr", {}, el("td", { text: tallyWords[key] }), el("td", { text: state.tally[key] }))))
}

// ---- block 2: switch and settings ----

// An empty box is sent as null, which the server refuses with the range, rather than as 0.
const numberIn = id => ($(id).value.trim() === "" ? null : Number($(id).value))
function readForm() {
  const share = numberIn("set-exchanges")
  const asked = numberIn("set-asked")
  // The shortest gap belongs to matching the writing: with a fixed gap chosen it isn't sent, so the saved value stays
  // and an emptied box can't block saving the fixed gap.
  const shortest = $("set-pace-fixed").checked ? {} : { shortestGapSeconds: numberIn("set-shortest") }
  return {
    townTalk: $("set-on").checked, fixedGapSeconds: $("set-pace-fixed").checked ? numberIn("set-gap") : 0, ...shortest, noRepeatMinutes: numberIn("set-repeat"),
    exchangeShare: share === null ? null : Math.round(share * 10) / 1000, askedShare: asked === null ? null : Math.round(asked * 10) / 1000, castVisitors: $("set-visitors").checked, playUnreviewed: $("set-unchecked").checked, logDays: numberIn("set-days"), logMegabytes: numberIn("set-megabytes"),
    siegeSchedule: $("set-siege").value.trim(), siegeTimeZone: $("set-siege-zone").value.trim(),
  }
}
function fillForm(settings) {
  const fixed = settings.fixedGapSeconds > 0
  $("set-on").checked = settings.townTalk === true
  $("set-pace-fixed").checked = fixed
  $("set-pace-match").checked = !fixed
  $("set-gap").value = fixed ? settings.fixedGapSeconds : ""
  $("set-shortest").value = settings.shortestGapSeconds
  $("set-repeat").value = settings.noRepeatMinutes
  $("set-exchanges").value = Math.round(settings.exchangeShare * 1000) / 10
  $("set-asked").value = Math.round(settings.askedShare * 1000) / 10
  $("set-visitors").checked = settings.castVisitors === true
  $("set-unchecked").checked = settings.playUnreviewed === true
  $("set-days").value = settings.logDays
  $("set-megabytes").value = settings.logMegabytes
  $("set-siege").value = settings.siegeSchedule
  $("set-siege-zone").value = settings.siegeTimeZone
  $("settings-problems").hidden = true
}
const formChanged = () => filledForm !== "" && JSON.stringify(readForm()) !== filledForm

function drawSettings() {
  const { saved, process } = live
  const now = JSON.stringify(saved.settings)
  // The form follows the file until the host changes a box; then it is left alone until they save or undo.
  if (filledFrom === "" || (now !== filledFrom && !formChanged())) {
    fillForm(saved.settings)
    filledFrom = now
    filledForm = JSON.stringify(readForm())
  }
  $("settings-status").textContent = formChanged() ? "Changed here, not saved yet."
    : !saved.readable ? "The settings file can't be read: it is not complete JSON. Bots keep the settings they read before."
    : !saved.exists ? "Nothing is saved yet: these are the defaults."
    : !process.running ? "Saved. The bots are not running; these settings apply when they start."
    : settingsApplied(live) ? "Saved. The bots use these settings." : "Saved. The bots pick it up within about 5 seconds."
  if (saved.problems.length && !formChanged()) {
    list("settings-problems", saved.problems.map(text => `In the settings file: ${text}`))
    $("settings-problems").hidden = false
  }
}

async function saveSettings(event) {
  event.preventDefault()
  try {
    // The page may have drawn nothing yet (its first read failed); the save still happened.
    const saved = await data.save(readForm())
    if (live) live.saved = saved
    filledFrom = ""
    drawSettings()
  } catch (error) {
    // The server names a setting by its key; here it gets the host's words. "Match the writing" is its own choice on this page.
    list("settings-problems", error.message.split("; ").map(part => {
      const key = settingNames.find(name => part.startsWith(`${name} `))
      const reason = key ? `${settingWords[key]}${part.slice(key.length).replace(", or 0 to match the writing", "")}` : part
      return `Not saved. ${key === "exchangeShare" ? "The share of conversations is a number from 0 to 100" : key === "askedShare" ? "The share of lines that are asked about is a number from 0 to 100" : reason}.`
    }))
    $("settings-problems").hidden = false
  }
}

// ---- one line a bot said (blocks 3 and 4), and the strike button (blocks 3, 4 and 5) ----

function strikeButton(card) {
  const struck = live?.saved.struck.includes(card)
  return el("p", {}, struck && el("strong", { text: "Struck. " }), el("button", { type: "button", text: struck ? "Take the strike back" : "Strike this card", onclick: async () => {
    try {
      const saved = await data.strike(card, !struck)
      if (live) live.saved = saved
      feedDrawn = cardsDrawn = ""
      drawFeed()
      if (record?.records) drawRecord()
      await readContent()
    } catch (error) {
      notice(error.message)
    }
  } }))
}

function lineEntry(line) {
  const dropped = line.dropped ?? (line.nothingFit ? "nothingFit" : undefined)
  const where = [line.district, Number.isInteger(line.x) ? `${line.x}, ${line.y}` : undefined].filter(Boolean).join(" at ")
  const heard = !(line.heard > 0) ? "no player within hearing" : dropped ? `${count(line.heard, "player")} within hearing` : `heard by ${count(line.heard, "player")}`
  const words = typeof line.text === "string" && line.text ? line.text : dropped ? "(nothing was said)" : "(the text is not kept: a line of this kind can carry a player's name or words)"
  const why = [line.kind === "card" ? `Card ${line.card ?? ""}` : `${kindWords[line.kind] ?? line.kind}${line.pool ? `, from the pool ${line.pool}` : ""}`]
  if (line.kind !== "card" && line.card) why.push(`tagged as ${line.card}`)
  if (line.moment && line.kind !== "idle") why.push(`said for: ${momentWords[line.moment] ?? line.moment}`)
  if (line.lead) why.push(line.beat === 0 ? `another bot speaking to this card's speaker (lead-in ${line.lead})` : `the reply written for lead-in ${line.lead}; the card's own line is not said`)
  if (line.why?.tier) why.push(`tier: ${line.why.tier}`)
  if (line.why?.matched?.length) why.push(`it fit because: ${line.why.matched.join("; ")}`)
  if (Number.isInteger(line.why?.candidates)) why.push(line.why.candidates === 0 ? "no card could have played" : `${count(line.why.candidates, "card")} could have played`)
  return el("div", { class: "line" },
    el("p", { class: "small", text: `${clock(line.at)} | ${line.name || line.username || "A bot"} | ${where || "place unknown"} | ${heard}` }),
    el("p", { text: words }), dropped && el("p", { class: "problem", text: `Not said: ${droppedWords[dropped] ?? dropped}.` }),
    el("p", { class: "small", text: `Why: ${why.join(" | ")}` }), line.kind === "card" && line.card && strikeButton(line.card),
  )
}

// ---- block 3: the live feed ----

function drawMaps() {
  const select = $("feed-map")
  const wanted = live.maps.filter(entry => entry.town || entry.lines > 0 || entry.players > 0)
  const label = entry => `${mapWords(entry.map, entry.name)}: ${count(entry.lines, "line")}${entry.players > 0 ? `, ${count(entry.players, "player")}` : ""}${entry.town ? "" : " (not a town)"}`
  const ids = wanted.map(entry => entry.map).join(" ")
  if (select.dataset.ids === ids) {
    for (const option of select.options) option.textContent = label(wanted.find(entry => entry.map === option.value))
    return
  }
  const chosen = select.value
  select.replaceChildren(...wanted.map(entry => el("option", { value: entry.map, text: label(entry) })))
  select.dataset.ids = ids
  // Until the host picks a map, the page shows the town with players, or the first town with lines.
  const first = wanted.find(entry => entry.town && entry.players > 0) ?? wanted.find(entry => entry.town && entry.lines > 0) ?? wanted[0]
  select.value = mapPicked && wanted.some(entry => entry.map === chosen) ? chosen : first?.map ?? ""
}

function drawFeed() {
  const { process, feed } = live
  const map = $("feed-map").value
  if (!process.everRan || !map) {
    $("feed-status").textContent = !process.everRan ? "Town talk has not run on this host yet, so there is no live feed." : "No bot has spoken yet."
    return $("feed-list").replaceChildren()
  }
  if (!feed || feed.map !== map) return
  const lines = feed.lines.filter(line => (!$("feed-heard").checked || line.heard > 0) && (!$("feed-said").checked || !line.dropped)).reverse()
  const stopped = process.running ? "" : "The bot process is not running; these are the last lines it wrote. "
  $("feed-status").textContent = stopped + (lines.length ? `${count(lines.length, "line")}, newest first.`
    : feed.lines.length ? "No line here matches the boxes ticked above."
    : feed.written || !process.running ? "No bot has spoken on this map since the bots started." : "This map's lines arrive within a few seconds of opening this page.")
  const drawn = JSON.stringify([map, $("feed-heard").checked, $("feed-said").checked, feed.lines.length, feed.lines.at(-1)?.at, feed.lines.at(-1)?.username, live.saved.struck])
  if (drawn === feedDrawn) return
  feedDrawn = drawn
  $("feed-list").replaceChildren(...lines.map(lineEntry))
}

// ---- block 4: what players heard ----

async function readRecord(chosen = true) {
  try {
    const [day, map] = [$("record-day").value, $("record-map").value]
    record = await data.record(chosen ? day : "", map)
    const days = [...new Set(record.files.map(file => file.day))]
    if (!days.length) {
      for (const id of ["record-day", "record-map", "record-list"]) $(id).replaceChildren()
      $("record-status").textContent = "Nothing is recorded yet. A line is recorded when a player is within hearing of the bot that says it."
      return
    }
    const dayNow = days.includes(day) ? day : days[0]
    const maps = record.files.filter(file => file.day === dayNow)
    const mapNow = maps.some(file => file.map === map) ? map : maps[0].map
    $("record-day").replaceChildren(...days.map(value => el("option", { value, text: value })))
    $("record-map").replaceChildren(...maps.map(file => el("option", { value: file.map, text: mapWords(file.map, record.names[file.map]) })))
    $("record-day").value = dayNow
    $("record-map").value = mapNow
    // The first look only lists the days; what is chosen may also have changed with the lists.
    if (!record.records || record.day !== dayNow || record.map !== mapNow) record = await data.record(dayNow, mapNow)
    drawRecord()
  } catch (error) {
    $("record-status").textContent = error.message
  }
}

function drawRecord() {
  const newest = [...record.records].reverse()
  const said = newest.filter(line => !line.nothingFit).length
  $("record-status").textContent = newest.length ? `${count(said, "line")} heard by a player on this day, and ${count(newest.length - said, "time")} when no card fit near a player. Newest first${newest.length > 300 ? "; the newest 300 are shown" : ""}. Times are this computer's.` : "Nothing was recorded for this town on this day."
  $("record-list").replaceChildren(...newest.slice(0, 300).map(lineEntry))
}

// ---- block 5: the lines ----

async function readContent() {
  try {
    content = await data.content()
    drawContent()
  } catch (error) {
    $("content-summary").textContent = error.message
  }
}

function cardEntry(card) {
  const tags = [card.struck && "struck", card.retired && "never chosen by Town talk", !card.his && !card.reviewed && !card.retired && "not checked yet", card.his && "original bot line"].filter(Boolean)
  const several = card.beats.length > 1 || card.moment === "exchange"
  const says = card.beats.flatMap(beat => {
    const acts = [beat.emote && `emote: ${beat.emote}`, Number.isFinite(beat.wait) && `after ${beat.wait} s`].filter(Boolean).join(", ")
    const who = several ? `${String(beat.who).toUpperCase()}: ` : ""
    // A variant is one message, or up to three sent in a row.
    // Each variant names the voices that say it: [neutral] for a flat line any voice may say, none for an ordinary one.
    const variants = beat.say.map((messages, index) => `${beat.voices?.[index]?.length ? `[${beat.voices[index].join(", ")}] ` : ""}${messages.join(" / ")}`)
    return variants.length ? variants.map((text, index) => `${index ? "or: " : who}${text}${!index && acts ? ` (${acts})` : ""}`) : [`${who}(${acts || "no words"})`]
  })
  const notes = [`said for: ${momentWords[card.moment] ?? card.moment}`, `tier: ${card.tier}`, card.needs.length ? `needs: ${card.needs.join("; ")}` : "needs nothing of the place or the speaker", card.retired && `never chosen because: ${card.retired}`, `file: ${card.file}`].filter(Boolean)
  return el("div", { class: "line" }, el("p", {}, el("strong", { text: card.id }), tags.length ? ` (${tags.join(", ")})` : ""), says.map(text => el("p", { text })), el("p", { class: "small", text: notes.join(" | ") }), strikeButton(card.id))
}

function drawContent() {
  if (!content) return
  const { counts } = content
  $("content-summary").textContent = `${count(counts.cards, "card")}: ${count(counts.written, "line")} written for Town talk (${counts.unchecked} not checked yet, ${counts.held} held back and never chosen) and ${count(counts.his, "original bot line")} (${counts.retired} of them never chosen by Town talk). ${counts.struck} struck. Read from the content files.`
  list("content-errors", content.errors, "No file is refused.")
  list("content-untagged", content.untagged.map(line => `${line.pool}: ${line.text}`), "Every original bot line is tagged.")
  const [filter, words] = [$("content-filter").value, $("content-find").value.trim().toLowerCase()]
  const found = content.cards.filter(card => {
    if ((filter === "written" && card.his) || (filter === "unchecked" && (card.his || card.reviewed)) || (filter === "his" && !card.his) || (filter === "struck" && !card.struck)) return false
    return !words || card.id.includes(words) || card.beats.some(beat => beat.say.some(messages => messages.some(text => text.toLowerCase().includes(words))))
  })
  $("content-status").textContent = `${count(found.length, "card")}${found.length > 200 ? "; the first 200 are shown" : ""}.${content.struckMissing.length ? ` Struck, but no loaded card has the id: ${content.struckMissing.join(", ")}.` : ""}`
  const drawn = JSON.stringify([filter, words, found.slice(0, 200)])
  if (drawn === cardsDrawn) return
  cardsDrawn = drawn
  $("content-cards").replaceChildren(...found.slice(0, 200).map(cardEntry))
}

// ---- asking, every 3 seconds while the page is in front ----

function notice(message) {
  $("notice").textContent = message
  $("notice").hidden = !message
}

let asking = false
/** Block 6, Being understood (spec 02): its state from the bots, and its switch and settings. */
let understoodEdited = false
function drawUnderstood() {
  const state = live?.state?.understood
  const saved = live?.saved?.settings?.understood
  const words = { on: "On", off: "Off", switchedOff: "Switched itself off" }
  $("understood-word").textContent = !live?.process?.running ? "Bots are not running" : state ? words[state.mode] ?? state.mode : "Not running here"
  const facts = []
  if (state) {
    facts.push(`${count(state.content.cards, "answer card")}, ${state.content.reviewed} checked by the host`)
    facts.push(`${count(state.tally.taken, "message")} answered, ${state.tally.said} lines said, ${state.tally.lost} lost, ${state.tally.fallbacks} fallbacks, ${state.tally.hints} hints`)
    const left = Object.entries(state.tally.declined).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([why, number]) => `${why} ${number}`)
    if (left.length) facts.push(`Left to the bots' own replies: ${left.join(", ")}`)
    if (state.errors.total) facts.push(`${count(state.errors.total, "error")}, the last: ${state.errors.last?.where}: ${state.errors.last?.message}`)
    if (state.switchedOff) facts.push(`Switched itself off at ${clock(state.switchedOff.at)}: ${state.switchedOff.reason}`)
    for (const problem of [...state.content.errors, ...state.content.coverage, ...state.content.names].slice(0, 10)) facts.push(problem)
  }
  list("understood-facts", facts)
  if (saved && !understoodEdited) {
    $("understood-on").checked = saved.on
    $("understood-unchecked").checked = saved.playUnreviewed
    $("understood-crowd").checked = saved.crowd
    $("understood-hint").checked = saved.hint
    $("understood-links").checked = saved.links !== false
    $("understood-greetings").checked = saved.greetings !== false
  }
}

async function saveUnderstood(event) {
  event.preventDefault()
  $("understood-status").textContent = "Saving"
  try {
    await data.saveUnderstood({ on: $("understood-on").checked, playUnreviewed: $("understood-unchecked").checked, crowd: $("understood-crowd").checked, hint: $("understood-hint").checked, links: $("understood-links").checked, greetings: $("understood-greetings").checked })
    understoodEdited = false
    $("understood-status").textContent = `Saved at ${clock(Date.now())}. The bots read it within about 5 seconds.`
  } catch (error) {
    $("understood-status").textContent = error.message
  }
}

/** Block 7, Being noticed (spec 02, phase 2f): its state from the bots, and its switch. */
let noticedEdited = false
function drawNoticed() {
  const state = live?.state?.noticed
  const saved = live?.saved?.settings?.noticed
  const words = { on: "On", off: "Off", switchedOff: "Switched itself off" }
  $("noticed-word").textContent = !live?.process?.running ? "Bots are not running" : state ? words[state.mode] ?? state.mode : "Not running here"
  const facts = []
  if (state) {
    facts.push(`${count(state.listeners, "bot")} listening near players in town`)
    if (state.sittings) facts.push(`${count(state.sittings.now, "bot")} sitting with a player now, ${state.sittings.began} since the bots started`)
    facts.push(`${count(state.content.cards, "reaction card")}, ${state.content.reviewed} checked by the host`)
    facts.push(`${count(state.tally.lines, "line")} and ${count(state.tally.emotes, "emote")} given, ${state.tally.lost} lost`)
    const held = Object.entries(state.tally.held).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([why, number]) => `${why} ${number}`)
    if (held.length) facts.push(`Held back: ${held.join(", ")}`)
    if (state.errors.total) facts.push(`${count(state.errors.total, "error")}, the last: ${state.errors.last?.where}: ${state.errors.last?.message}`)
    if (state.switchedOff) facts.push(`Switched itself off at ${clock(state.switchedOff.at)}: ${state.switchedOff.reason}`)
    for (const problem of [...state.content.errors, ...state.content.coverage].slice(0, 10)) facts.push(problem)
  }
  list("noticed-facts", facts)
  if (saved && !noticedEdited) {
    $("noticed-on").checked = saved.on
    $("noticed-sitting").checked = saved.sitting !== false
  }
}

async function saveNoticed(event) {
  event.preventDefault()
  $("noticed-status").textContent = "Saving"
  try {
    await data.saveNoticed({ on: $("noticed-on").checked, sitting: $("noticed-sitting").checked })
    noticedEdited = false
    $("noticed-status").textContent = `Saved at ${clock(Date.now())}. The bots read it within about 5 seconds.`
  } catch (error) {
    $("noticed-status").textContent = error.message
  }
}

async function ask() {
  // A page left open in a hidden tab stops asking, so the bots stop writing every map's feed for nobody.
  if (asking || document.hidden) return
  asking = true
  try {
    const paused = $("feed-pause").checked
    const answer = await data.live(paused ? "" : $("feed-map").value)
    if (!answer.feed && live?.feed) answer.feed = live.feed
    live = answer
    notice("")
    drawState()
    drawSettings()
    drawUnderstood()
    drawNoticed()
    drawMaps()
    if (!paused) drawFeed()
    // What block 5 says of the running bots comes from this answer; its list of cards is drawn again only when it changed.
    drawContent()
  } catch (error) {
    notice(error.status === 401 ? "The admin token is missing or was refused. Open this page from the Admin panel link the host printed: put talk.html before the # in it." : `${error.message}${live ? " What is shown is from the last answer." : ""}`)
  } finally {
    asking = false
  }
}

$("settings").addEventListener("submit", saveSettings)
$("understood-form").addEventListener("submit", saveUnderstood)
$("understood-form").addEventListener("input", () => { understoodEdited = true })
$("noticed-form").addEventListener("submit", saveNoticed)
$("noticed-form").addEventListener("input", () => { noticedEdited = true })
$("settings").addEventListener("input", () => live && drawSettings())
$("settings-undo").addEventListener("click", () => {
  filledFrom = ""
  if (live) drawSettings()
})
$("set-gap").addEventListener("input", () => { $("set-pace-fixed").checked = true })
$("set-shortest").addEventListener("input", () => { $("set-pace-match").checked = true })
$("feed-map").addEventListener("change", () => {
  mapPicked = true
  feedDrawn = ""
  $("feed-list").replaceChildren()
  ask()
})
for (const id of ["feed-heard", "feed-said"]) $(id).addEventListener("change", () => live && drawFeed())
$("feed-pause").addEventListener("change", ask)
$("record-day").addEventListener("change", () => readRecord())
$("record-map").addEventListener("change", () => readRecord())
$("record-read").addEventListener("click", () => readRecord())
$("content-filter").addEventListener("change", drawContent)
$("content-find").addEventListener("input", drawContent)
document.addEventListener("visibilitychange", ask)

setInterval(ask, 3000)
// The lines are read again from time to time: a content file may have changed. The record has its own button.
setInterval(() => !document.hidden && readContent(), 20000)
ask().then(() => Promise.all([readContent(), readRecord(false)]))
