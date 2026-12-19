// @ts-check
// Atelier (spec 01, "Overheard in town"): starts the Town talk layer in the bot process and
// connects its modules. The upstream's `runBots` (server/bots.mjs) loads it through one marked line, right after
// its world worker is created, so only where that worker exists and the roster isn't a script's own.
//
// What it runs: the wrapper round every bot's `say` (observe.mjs installs it, swap.mjs decides), the director,
// which adds lines and two-bot exchanges near players every 2 seconds (director.mjs, play.mjs, perform.mjs), play
// time, the settings and the content, reread when they change, heard memory and the talk log. Town talk is off by
// default; with it off the wrapper only applies the always-on out-of-place fix. Everything the upstream's code or a timer
// reaches is caught here: an error falls back to his behaviour, and after 20 errors in 10 minutes the layer
// switches itself off, back to his behaviour plus the fix, and says why once. Only the process holding the lock
// writes files; without it, only the fix runs. It must not reach into bots (the observer does) or hold logic of its
// own beyond wiring, timing and failing safely.
import { readdir, stat } from "node:fs/promises"
import path from "node:path"
import { performance } from "node:perf_hooks"
import { chatMessage } from "../../../../client/protocol.mjs"
import { roles } from "../../../../server/bots/builds.mjs"
import { lines } from "../../../../server/bots/social.mjs"
import { checkContent, contentDir as liveContent, describe, heldFiles, nameProblems, readContentFiles } from "./cards.mjs"
import { createClock } from "./clock.mjs"
import { createDirector, tickEvery } from "./director.mjs"
import { createFix, hisLines, untaggedLines } from "./fix.mjs"
import { loadInstallTables, namesFrom } from "./install.mjs"
import { createTalkLog, dayOf } from "./log.mjs"
import { createMeter } from "./meter.mjs"
import { createObserver } from "./observe.mjs"
import { createHeard } from "./pace.mjs"
import { createPerformer, holdLimit } from "./perform.mjs"
import { createStage } from "./play.mjs"
import { areaSizeFrom, createSettings, hearingOf } from "./settings.mjs"
import { createStore } from "./store.mjs"
import { parseSchedule, siegeAt } from "./siege.mjs"
import { createSwap, hearingMargin, speechKinds } from "./swap.mjs"
import { createVoiceBook, isVoiceBook } from "./voices.mjs"
import { createUnderstanding } from "./understand/index.mjs"
import { createNoticing } from "./notice/index.mjs"

/** The layer switches itself off after this many errors within this long (spec 01, "Failing safely"). */
export const faultLimit = 20
export const faultWindow = 10 * 60000
/** How often each job runs, ms (spec 01: "Start-up, settings and content", "The talk log", "Heard memory"). */
/**
 * live.json carries every map's feed only while someone is reading it: whoever reads (the Town talk page, phase 1c)
 * writes the file `watching` in the layer's folder, and the full feed is written while that file is younger than
 * this, ms. Otherwise live.json carries the maps with a player on them. With 2,000 bots about 150 maps fill their
 * 200 lines within the hour, which makes the full file some 8 MB, rewritten every 3 seconds, for nobody.
 */
export const watchedFor = 60000
export const paces = Object.freeze({ bots: 2000, director: tickEvery, noticed: 2000, live: 3000, settings: 5000, record: 5000, content: 10000, understood: 10000, clock: 30000, heard: 60000, prune: 10 * 60000 })

/**
 * Starts the layer. Never throws: whatever goes wrong at start leaves the bots as the upstream's.
 * @param {object} world
 * @param {any[]} world.bots  his list of signed-in bots
 * @param {Set<string>} world.humanMaps  the maps with a player on them
 * @param {Set<string>} world.names  the roster's character names
 * @param {string} world.root  the checkout, which holds .bifrost
 * @param {(message: string) => void} [world.log]  the host's log
 * @param {string} [world.contentDir]  for tests
 * @param {boolean} [world.timers]  false in tests, which run the jobs themselves
 * @param {() => number} [world.wall]  the wall clock, ms; tests pass their own
 * @param {{ pid?: number, alive?: (pid: number) => boolean }} [world.lockAs]  for tests: a second process in one
 * @param {(work: () => void, ms: number) => (() => void)} [world.schedule]  for tests: runs an exchange's next step later
 * @param {() => number} [world.random]  for tests
 * @param {Map<string, readonly any[]>} [world.travelGraph]  his live travel graph, which his `updateTopology` rebuilds in place (spec 02)
 * @param {() => { llm: boolean, warper?: { enabled?: boolean, mode?: string } }} [world.admin]  his AI and Warper settings now: he reassigns
 *   them every few seconds, so the start hook hands over a getter (spec 02)
 * @param {string} [world.understandDir]  for tests: Being understood's content unit
 * @param {string} [world.noticeDir]  for tests: Being noticed's content
 */
export async function start({ bots, humanMaps, names, root, log = () => {}, contentDir = liveContent, timers = true, wall = Date.now, lockAs, schedule, random = Math.random, travelGraph, admin = () => ({ llm: false }), understandDir, noticeDir }) {
  const meter = createMeter()
  const store = createStore(root, lockAs)
  // Each bot's voice, kept for good once given; loaded from voices.json at start, before any bot is looked at.
  let voiceBook = createVoiceBook()
  const observer = createObserver({ bots, humanMaps, names, castOf: bot => voiceBook.castOf(bot), castVisitors: () => settings.get().castVisitors })
  const settings = createSettings()
  const memory = createHeard()
  /** Whether heard memory changed since it was saved. */
  let heardChanged = false
  const heard = { ...memory, record: (/** @type {string} */ listener, /** @type {string} */ card, /** @type {number} */ now) => {
    heardChanged = true
    memory.record(listener, card, now)
  } }
  const talk = createTalkLog()
  /** Messages already given to the host's log: each is said once. */
  const told = new Set()
  const tell = (/** @type {string} */ message) => {
    if (told.has(message)) return
    told.add(message)
    try {
      log(`Town talk: ${message}`)
    } catch {}
  }

  // Failing safely: every error is counted, and enough of them within ten minutes switch the layer off.
  /** @type {number[]} */
  let recent = []
  const errors = { total: 0, last: /** @type {{ at: number, where: string, message: string } | undefined} */ (undefined) }
  /** @type {{ at: number, reason: string, townTalk: boolean } | undefined} */
  let switchedOff
  const fault = (/** @type {string} */ where, /** @type {unknown} */ error) => {
    const now = performance.now()
    const message = error instanceof Error ? error.message : String(error)
    errors.total++
    errors.last = { at: wall(), where, message }
    recent.push(now)
    recent = recent.filter(at => now - at <= faultWindow)
    if (switchedOff || recent.length < faultLimit) return
    switchedOff = { at: wall(), reason: `${faultLimit} errors in ${faultWindow / 60000} minutes, the last in ${where}: ${message}`, townTalk: settings.get().townTalk }
    refresh()
    tell(`switched itself off after ${switchedOff.reason}. Bots speak as before, with the out-of-place fix. Change the Town talk switch in its settings to try again.`)
  }

  // The content: what loaded last without an error. Until a load is clean, what did load still serves the fix.
  let content = checkContent([])
  let contentGood = false
  let contentAt = 0
  let contentSeen = ""
  /** @type {import("./cards.mjs").Problem[]} */
  let contentProblems = []
  /** @type {import("./lines.mjs").Names} */
  let install = {}
  /** Cards whose slots this install's names can't fill as written (nameProblems): shown with the content's warnings. */
  /** @type {import("./cards.mjs").Problem[]} */
  let nameWarnings = []
  let fix = createFix({ lines, roles, content })
  let areaSize = areaSizeFrom(undefined)
  const kindOf = speechKinds(lines)
  const fits = (/** @type {string} */ name, /** @type {string} */ text) => {
    // His own packet builder holds the limit (200 bytes of "name : text", client/protocol.mjs) and throws past it.
    try {
      chatMessage(name, text)
      return true
    } catch {
      return false
    }
  }

  /** The struck cards as a set, rebuilt when the settings' list changes. */
  let struck = new Set(settings.get().struck)
  let struckFrom = settings.get().struck
  /**
   * The War of Emperium now, from the weekly schedule in the settings, on the game server's clock. It moves by the
   * hour, so the settings job looks every 5 seconds and the state is rebuilt only when it changed.
   * @returns {{ facts: import("./facts.mjs").WorldFacts, fill: import("./siege.mjs").Siege["fill"] }}
   */
  function siegeNow() {
    // stateNow is reached from fault() itself, so this must never throw: on any fault the siege facts are unknown
    // and its slots empty, which skips the cards that need them.
    try {
      const chosen = settings.get()
      const read = parseSchedule(chosen.siegeSchedule)
      return siegeAt("windows" in read ? read.windows : [], chosen.siegeTimeZone, wall())
    } catch {
      return { facts: { "siege.on": undefined, "siege.today": undefined, "siege.yesterday": undefined, "siege.endedToday": undefined }, fill: {} }
    }
  }
  /** What the wrapper works from right now. @returns {import("./swap.mjs").State} */
  function stateNow() {
    const chosen = settings.get()
    if (chosen.struck !== struckFrom) [struck, struckFrom] = [new Set(chosen.struck), chosen.struck]
    const writing = store.held() && !switchedOff
    const siege = siegeNow()
    return {
      content, fix, on: writing && chosen.townTalk && contentGood, logging: writing, hearing: hearingOf(areaSize),
      window: chosen.noRepeatMinutes * 60000, fixedGap: chosen.fixedGapSeconds ? chosen.fixedGapSeconds * 1000 : undefined,
      shortest: chosen.shortestGapSeconds * 1000,
      playUnreviewed: chosen.playUnreviewed, struck, exchangeShare: chosen.exchangeShare, askedShare: chosen.askedShare, names: install,
      world: siege.facts, siege: siege.fill,
    }
  }
  let current = stateNow()
  /** Whether what live.json says changed since it was written: the page shows a switch within one write, not 15 seconds on. */
  let stateChanged = false
  /**
   * Rebuilds it; called whenever the settings, the content or the layer's own state change. When Town talk goes
   * off (the host's switch, the layer switching itself off, or the lock lost), what is playing ends at once and
   * its bots are released.
   */
  const refresh = () => {
    const was = current.on
    current = stateNow()
    stateChanged = true
    if (was && !current.on) stage.endAll("switchedOff")
  }

  let clock = createClock(undefined, wall())
  const playNow = () => clock.step(wall())
  // The director and what plays its exchanges. An exchange's steps run on timers, each caught and timed here: a
  // throw in a timer would end the bot process.
  const timeout = (/** @type {() => void} */ work, /** @type {number} */ ms) => {
    const timer = /** @type {any} */ (setTimeout(work, ms))
    // Like the layer's own timer, a step waiting to play never keeps the bot process alive.
    timer.unref?.()
    return () => clearTimeout(timer)
  }
  const later = (/** @type {() => void} */ work, /** @type {number} */ ms) => (schedule ?? timeout)(() => {
    try {
      meter.time("play", work)
    } catch (error) {
      fault("an exchange's timer", error)
    }
  }, ms)
  const performer = createPerformer({ actor: observer.actor, names, fault })
  /** @type {ReturnType<typeof createDirector>} */
  let director
  const stage = createStage({
    observer, performer, state: () => current, heard, log: talk, playNow, wallNow: wall, schedule: later, hearingMargin, holdLimit,
    // A bot that ended an exchange waits its 40 seconds like one that said a line.
    ended: playing => void (playing.kind === "exchange" && Object.values(playing.cast).forEach(actor => director.spoke(actor.username, playNow()))),
  })
  // Being understood (spec 02): its own performer, so its faults are counted apart and never switch Town talk off.
  /** @type {ReturnType<typeof createUnderstanding>} */
  let understanding
  /** Being noticed, made below: Being understood asks it which bots are reacting, and is made first. */
  let noticing = /** @type {ReturnType<typeof createNoticing>} */ (/** @type {unknown} */ (undefined))
  const understandFault = (/** @type {string} */ where, /** @type {unknown} */ error) => understanding.fault(where, error)
  understanding = createUnderstanding({
    observer, performer: createPerformer({ actor: observer.actor, names, fault: understandFault }), stage, talk, heard,
    settings: () => settings.get().understood, window: () => settings.get().noRepeatMinutes * 60000, held: () => store.held(),
    admin: () => {
      try {
        return admin()
      } catch {
        return { llm: true }
      }
    },
    travelGraph, places: () => (contentGood ? content.places : undefined), names, wall, playNow, random,
    schedule: (work, ms) => (schedule ?? timeout)(() => {
      try {
        meter.time("understood", work)
      } catch (error) {
        understandFault("an answer's timer", error)
      }
    }, ms),
    tell, contentDir: understandDir, reacting: username => noticing?.reacting(username) ?? false,
  })
  // The switch is read before a chat event becomes data, so with Being understood off his chat handlers pay one call.
  observer.listen(heardAs => meter.time("understood", () => understanding.hear(heardAs)), understandFault, understanding.listening, {
    // Gear links: a player's item links reach his own replies as words, while Being understood or his AI is on.
    when: () => understanding.listening() || admin().llm === true,
    of: text => understanding.wordsOf(text),
  })
  // Being noticed (spec 02, phase 2f): its own performer and fault counter too, and its own pass every 2 seconds.
  const noticeFault = (/** @type {string} */ where, /** @type {unknown} */ error) => noticing?.fault(where, error)
  noticing = createNoticing({
    observer, performer: createPerformer({ actor: observer.actor, names, fault: noticeFault }), stage, talk, heard,
    settings: () => settings.get().noticed, playUnreviewed: () => settings.get().understood.playUnreviewed,
    window: () => settings.get().noRepeatMinutes * 60000, held: () => store.held(),
    towns: () => new Set(content.places.towns.keys()), hearing: () => current.hearing, answering: username => understanding.answering(username),
    wall, playNow, random, tell, contentDir: noticeDir,
    schedule: (work, ms) => (schedule ?? timeout)(() => {
      try {
        meter.time("noticed", work)
      } catch (error) {
        noticeFault("a reaction's timer", error)
      }
    }, ms),
  })
  /** The listeners' estimated time already counted in the meter, ms: each pass adds what came since. */
  let earsCounted = 0
  director = createDirector({ observer, stage, state: () => current, heard, log: talk, fits, playNow, wallNow: wall, hearingMargin, random, answering: username => understanding.answering(username) || noticing.reacting(username) })
  const swap = createSwap({ state: () => current, kindOf, heard, log: talk, fits, playNow, wallNow: wall, random, gapOf: director.gapOf, speaking: stage.speaking, spoke: director.spoke, follow: stage.start })
  /** @type {import("./observe.mjs").Decide} */
  // Atelier's greetings: his own greeting ("Hi, Name!") from a bot that just answered that player's greeting is held, so
  // one bot never greets one player twice within a minute (the lead's review, 2026-12-19); any other line goes on.
  const decide = (text, look) => meter.time("wrapper", () => (kindOf(text).kind === "greeting" && !understanding.hisGreeting(look(0).username, text) ? undefined : swap.decide(text, look)))

  /**
   * Loads the content when its files changed; content with an error is refused and the last good content stays.
   * The held file is left out (cards.mjs `heldFiles`): none of it plays, and a change to it reloads nothing. The
   * check holds the thread, so it is metered: an async job is counted only up to its first await.
   */
  async function loadContentIfChanged() {
    const files = (await readdir(contentDir)).filter(name => name.endsWith(".yaml") && !heldFiles.includes(name)).sort()
    const marks = await Promise.all(files.map(async name => {
      const info = await stat(path.join(contentDir, name))
      return `${name}:${info.mtimeMs}:${info.size}`
    }))
    if (marks.join("|") === contentSeen) return
    const read = await readContentFiles(contentDir, { skip: heldFiles })
    const loaded = meter.time("content", () => checkContent(read))
    contentSeen = marks.join("|")
    meter.time("content", () => {
      contentProblems = loaded.errors
      // Until one load is clean, each load's passing files are taken, so the fix has his tagged lines as soon as they load.
      const first = !contentGood
      if (loaded.errors.length) {
        const why = loaded.errors.slice(0, 3).map(describe).join("; ")
        tell(first ? `some content failed its checks, so Town talk stays off until it is fixed: ${why}` : `changed content failed its checks and was refused; the content loaded before stays: ${why}`)
        if (!first) return
      }
      content = loaded
      contentGood = loaded.errors.length === 0
      contentAt = wall()
      fix = createFix({ lines, roles, content })
    })
    // The install's tables are read once, for Town talk's names and Being understood's alike.
    const tables = await loadInstallTables(root)
    install = namesFrom(tables, { towns: content.places.towns.keys() })
    understanding.install(tables)
    noticing.install(tables)
    nameWarnings = meter.time("content", () => nameProblems(content, install))
    for (const problem of nameWarnings.slice(0, 20)) tell(`content: ${describe(problem)}`)
    refresh()
  }

  /** Reads the settings file and the admin page's, and applies what changed. */
  async function readSettings() {
    // Both files are read before either is taken: a read that fails must leave nothing half applied.
    const [own, rates] = [await store.readText(store.path("settings.json")), await store.readText(store.adminRates)]
    const changed = settings.read(own)
    const size = areaSizeFrom(rates)
    // The hour turning can start or end a siege, or move the next one's day.
    const siege = siegeNow()
    const siegeMoved = JSON.stringify([siege.facts, siege.fill]) !== JSON.stringify([current.world, current.siege])
    if (!changed && size === areaSize && !siegeMoved) return
    areaSize = size
    for (const problem of settings.problems()) tell(`settings: ${problem}`)
    // The host changing the switch after the layer switched itself off is the sign to try again.
    if (switchedOff && settings.get().townTalk !== switchedOff.townTalk) {
      for (const message of told) if (message.startsWith("switched itself off")) told.delete(message)
      switchedOff = undefined
      recent = []
    }
    understanding.settingsChanged()
    noticing.settingsChanged()
    refresh()
  }

  /**
   * What the Town talk page (phase 1c) reads: the layer's state, its own running time and the live feed.
   * @param {boolean} watched  whether every map's feed goes in, or only the maps with a player
   */
  function live(watched) {
    const his = hisLines(lines, roles)
    const players = observer.players()
    const feed = talk.feed()
    const reviewed = [...content.cards.values()].filter(card => card.reviewed && !card.retired).length
    return meter.timedJson("live", {
      version: 1, at: wall(), play: Math.round(clock.now()),
      mode: switchedOff ? "switchedOff" : !store.held() ? "noLock" : current.on ? "on" : "off",
      switchedOff: switchedOff ? { at: switchedOff.at, reason: switchedOff.reason } : null,
      settings: settings.get(), settingsProblems: settings.problems(), areaSize, hearing: current.hearing,
      // The War of Emperium's facts and slots in force, on the game server's clock.
      siege: { ...current.world, ...current.siege },
      content: {
        good: contentGood, loadedAt: contentAt, cards: content.cards.size, reviewed, refused: [...new Set(contentProblems.map(problem => problem.file))],
        errors: contentProblems.slice(0, 50).map(describe), warnings: [...nameWarnings, ...content.warnings].slice(0, 50).map(describe), untagged: untaggedLines(his, content.upstreamByText),
      },
      bots: { signedIn: bots.length, wrapped: observer.count() },
      players: Object.fromEntries([...players].map(([map, here]) => [map, here.size])),
      // The director's own counts (exchangesCast, solo and the rest) beside the stage's (exchanges, solos, said, holds).
      heard: heard.size(), errors: { ...errors, recent: recent.length }, tally: swap.tally(), director: { ...director.tally(), playing: stage.count(), ...stage.tally() },
      log: talk.tally(), cpu: meter.report(), understood: understanding.status(), noticed: noticing.status(),
      feed: watched ? "every map" : "maps with a player", lines: Object.fromEntries(Object.entries(feed).map(([map, list]) => [map, list.length])),
      maps: watched ? feed : Object.fromEntries(Object.entries(feed).filter(([map]) => players.has(map))),
    })
  }

  /** Whether voices.json may be written: not after it couldn't be read at all, since that would lose what it holds. */
  let voicesWritable = true
  /**
   * Saves heard memory and the voices, one save after another: the record job and the heard job both save, and two
   * saves running at once could land an older snapshot last (the fix round's review). Each takes its snapshot when its
   * turn comes, and a failed save never stops the next.
   */
  let saving = Promise.resolve()
  const saveHeard = () => {
    const next = saving.catch(() => {}).then(saveNow)
    saving = next
    return next
  }
  /** One save. A mark is put back when its write fails, so the next save tries again. */
  const saveNow = async () => {
    heardChanged = false
    try {
      await store.writeJson("heard.json", meter.timedJson("heard", /** @type {any} */ (heard.toJSON())))
    } catch (error) {
      heardChanged = true
      throw error
    }
    if (!voicesWritable || !voiceBook.takeChanged()) return
    try {
      if (!(await store.writeJson("voices.json", voiceBook.toJSON()))) voiceBook.markChanged()
    } catch (error) {
      voiceBook.markChanged()
      throw error
    }
  }
  /**
   * Reads voices.json at start. A file that isn't a voice book is kept aside as voices.unreadable-<time>.json (a later
   * damaged file never overwrites an earlier copy) and the host is told, before the bots are given voices from the
   * table again and the file is written anew (the 1e merge review, D6). It never throws: a file that can't be read,
   * or a copy that can't be written, leaves voices.json unwritten in this run, says so once, and the layer goes on.
   */
  async function readVoices() {
    try {
      return await readVoicesFile()
    } catch (error) {
      voicesWritable = false
      tell(`voices.json could not be kept aside (${error instanceof Error ? error.message : error}), so bots are given voices from the table for now and the file is left as it is`)
      return undefined
    }
  }
  async function readVoicesFile() {
    /** @type {string | undefined} */
    let text
    try {
      text = await store.readText(store.path("voices.json"))
    } catch (error) {
      voicesWritable = false
      tell(`voices.json could not be read (${error instanceof Error ? error.message : error}), so bots are given voices from the table for now and the file is left as it is`)
      return undefined
    }
    if (text === undefined) return undefined
    /** @type {unknown} */
    let saved
    try {
      saved = JSON.parse(text)
    } catch {}
    if (isVoiceBook(saved)) return saved
    const aside = `voices.unreadable-${new Date(wall()).toISOString().replace(/[:.]/g, "-")}.json`
    await store.writeText(aside, text)
    tell(`voices.json is not a voice book, so it is kept as ${aside} and bots are given voices from the table again`)
    return undefined
  }
  let liveAt = 0
  /** @type {Record<keyof typeof paces, () => unknown>} */
  const jobs = {
    bots() {
      playNow()
      observer.wrapNew(decide, fault)
      observer.noteQuests(wall())
    },
    director() {
      // Without the lock, or switched off, the director adds nothing.
      director.tick()
    },
    async live() {
      const now = performance.now()
      // Both are asked, so neither flag is left standing: a changed setting counts like a changed feed.
      const changed = [talk.takeChanged(), stateChanged].some(Boolean)
      if (!store.held() || (!changed && now - liveAt < 15000)) return
      stateChanged = false
      liveAt = now
      const watched = (await store.age("watching")) < watchedFor
      await store.writeJson("live.json", meter.time("live", () => live(watched)))
    },
    settings: readSettings,
    async record() {
      if (!current.logging) return
      // Heard memory goes with the record, so a kill loses 5 seconds of it, not a minute: a card heard just
      // before a restart must not play to the same listener right after it.
      if (heardChanged) await saveHeard()
      await talk.flush(store)
    },
    content: loadContentIfChanged,
    noticed() {
      noticing.look()
      // The listeners run inside his event handler, so their time is estimated from samples and added here.
      const spent = observer.earCost().estimatedMs
      if (spent > earsCounted) meter.add("noticed.listeners", spent - earsCounted)
      earsCounted = spent
    },
    async understood() {
      await understanding.load()
      understanding.prune()
      await noticing.load()
      noticing.prune()
    },
    async clock() {
      if (!store.held()) return
      if (!(await store.renew())) {
        tell("another bot process took over its files; here only the out-of-place fix runs from now on")
        return refresh()
      }
      await store.writeJson("clock.json", clock.toJSON())
    },
    async heard() {
      if (!store.held()) return
      heard.prune(playNow(), Math.max(current.window, content.longestRepeat))
      await saveHeard()
    },
    async prune() {
      if (!store.held()) return
      await store.sweep()
      const chosen = settings.get()
      await talk.prune(store, { days: chosen.logDays, megabytes: chosen.logMegabytes, today: dayOf(wall()) })
    },
  }
  /** Runs one job, timed, with every error caught: a throw in a timer would end the bot process. @param {keyof typeof paces} name */
  async function run(name) {
    try {
      await meter.time(name, jobs[name])
    } catch (error) {
      fault(`the ${name} job`, error)
    }
  }

  // Start-up, in order: the lock, what was saved, the settings, the content, then the bots.
  try {
    if (!(await store.takeLock())) tell("another bot process holds its files; here only the out-of-place fix runs")
  } catch (error) {
    tell(`could not take its lock, so it writes nothing and only the out-of-place fix runs: ${error instanceof Error ? error.message : error}`)
  }
  if (store.held()) {
    clock = createClock(await store.readJson("clock.json"), wall())
    heard.load(await store.readJson("heard.json"))
    voiceBook = createVoiceBook(await readVoices())
    if (voiceBook.skipped()) tell(`voices.json: ${voiceBook.skipped()} saved voices the table no longer knows were left out, and those bots are given voices from the table again`)
  }
  refresh()
  await run("settings")
  await run("content")
  await run("prune")
  await run("understood")
  await run("bots")
  const recording = await import("./record.mjs").then(record => record.startRecording({ bots, root, log, playNow, held: store.held, heard, timers })).catch(error => void tell(`the record of events did not start: ${error?.message ?? error}`)) // spec 07, phase A1: the record of events, started with Town talk and switched on its own
  if (store.held()) tell(`ready: ${current.on ? "on" : "off"}, ${content.cards.size} cards, hearing ${current.hearing} cells${contentGood ? "" : ", content refused"}`)

  // One timer runs every job when it is due; a job still running is not started again.
  const every = /** @type {(keyof typeof paces)[]} */ (Object.keys(paces))
  const began = performance.now()
  /** When each job is next due; start-up has just run the ones it needs. @type {Map<string, number>} */
  const due = new Map(every.map(name => [name, began + paces[name]]))
  const running = new Set()
  const timer = timers ? setInterval(() => {
    const now = performance.now()
    for (const name of every) {
      if (running.has(name) || now < (due.get(name) ?? 0)) continue
      due.set(name, now + paces[name])
      running.add(name)
      run(name).finally(() => running.delete(name))
    }
  }, 1000) : undefined
  // The layer's timer never keeps the bot process alive by itself.
  if (timer) /** @type {any} */ (timer).unref?.()

  return {
    /** Runs one job now, as its timer would; for tests. */
    run,
    /** The layer's state as live.json holds it; for tests. */
    live: () => JSON.parse(JSON.stringify(live(true))),
    /** Counts an error as the layer's own entry points do; for tests. */
    fault,
    /** Stops the layer and gives every bot its own `say` back, saving what it keeps. The host has no stop hook: it ends the bot process, which loses at most the last 5 seconds of the record and of heard memory. */
    async stop() {
      clearInterval(timer)
      understanding.stop()
      noticing.stop()
      stage.endAll()
      await recording?.stop()
      observer.unwrap()
      for (const name of /** @type {const} */ (["record", "clock", "heard"])) await run(name)
      await store.release().catch(() => {})
    },
  }
}
