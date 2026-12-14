// @ts-check
// Bifrost fork, living world (spec 01, "The harness"): plays hours of Town talk in play time over a generated crowd
// (talk-crowd.mjs), through the fork's own modules as the bot process runs them: the wrapper's decision (swap.mjs),
// the director (director.mjs) and the exchanges it casts (play.mjs), with the facts, choosing, the pace, heard
// memory and the out-of-place fix behind them. Only the two modules that touch bots are stood in for, by plain
// stand-ins over the crowd; the hold is played as the marked line in the upstream's town routine plays it: a held
// bot doesn't stroll or change seats, and its errands still start.
//
// Listeners stand at the spec's named spots, leave and come back, speak now and then, and heard memory goes through
// a restart halfway. It reports what they heard: lines out of place and cards repeated within the window, which
// must both be 0, then for tuning the cards at each spot, lines an hour, cards never chosen or chosen far more than
// the rest, the share of exchanges cut off and why, how long choosing a card takes, and for the cards that can be
// asked about (asked.mjs): how often they were, by spot, how many were cut off, and how long finding the asker takes. It proves fit, repetition
// and coverage, not feel or pace: each phase also gets a live run in the test world. It runs without a server and
// without .bifrost.
//
//   node scripts/fork/talk-harness.mjs [--bots 2000] [--hours 8] [--seed 1] [--area-size 14] [--fixed-gap 60] [--window 60]
//     [--exchanges 0.25] [--asked 0.5] [--no-hold] [--no-outsiders] [--no-cast-visitors] [--json]
// --no-outsiders leaves a town only its own bots in their routine, as the harness had them before the counting run of
// 2026-12-14; --no-cast-visitors is the host's castVisitors setting off.
// --window is the no-repeat window in minutes; a short one and a large --exchanges play many exchanges from few cards,
// which is how the share cut off is measured before phase 1e's lines exist.
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { chatMessage } from "../../client/protocol.mjs"
import { roles, seeded } from "../../server/bots/builds.mjs"
import { findAsker } from "../../server/fork/society/asked.mjs"
import { lines } from "../../server/bots/social.mjs"
import { contentDir as liveContent, loadContent } from "../../server/fork/society/cards.mjs"
import { chooseCard, countFitting, countSayable } from "../../server/fork/society/choose.mjs"
import { createDirector, tickEvery } from "../../server/fork/society/director.mjs"
import { placeFacts, speakerFacts } from "../../server/fork/society/facts.mjs"
import { createFix } from "../../server/fork/society/fix.mjs"
import { createLife } from "../../server/world/life.mjs"
import { isNewer, literalText, voicesOf } from "../../server/fork/society/lines.mjs"
import { createHeard, paceDefaults } from "../../server/fork/society/pace.mjs"
import { createStage } from "../../server/fork/society/play.mjs"
import { holdLimit } from "../../server/fork/society/script.mjs"
import { settingsDefaults } from "../../server/fork/society/settings.mjs"
import { parseSchedule, rathenaSchedule, siegeAt } from "../../server/fork/society/siege.mjs"
import { createSwap, hearingMargin, speechKinds } from "../../server/fork/society/swap.mjs"
import { crowdOf, madeUpNames, outOfPlace, outsideBifrost, pointIn, rawSheets, spots, wallStart } from "./talk-crowd.mjs"


/** Spec 01 after phase 1a: at least this many cards fit each named spot once phase 1e's lines exist. */
export const poolLeast = 90
/**
 * The floors (phase 1e, after the lead's review): every bot in hearing of a named spot can say at least this many
 * cards there, by its voice. The first seventeen voices may say the ordinary lines and need 40; the ten newer voices
 * say only their own and the neutral ones, and speak less often, which suits them: 12 still lets one such bot near a
 * listener say something new every quarter hour within the hour's no-repeat window.
 */
/**
 * What stands in a town beside the bots in its routine, as the test world's census counted it on 2026-12-14 (500
 * bots, five towns with a listener, 46 minutes after 20 to settle; `cast-anyone-counting-run.md` in the lead's
 * notes). Shares are of all the bots on a town map at a time: in its routine 47.5%, in a party 27.5%, on an errand
 * 9.8%, travelling through 6.9%, a local mid-stroll 5.3%, resting away from home 2.0%, a visitor on a tour 1.1%.
 * Without these the harness cast a partner or an asker far more often than the game does (42 to 45% of asked tries
 * against 29% and 11.5%), since every bot near a listener was ready.
 *
 * - `party`: the share of a town's own bots that are in a bot party at a time, gathering in town: busy, in place.
 *   27.5 of the 82.6 that are a town's own (routine, stroll, party; errands are modelled apart). A spell lasts 3 to 7
 *   minutes: the census can't time one (a stroll breaks its count), so this is a guess that keeps the share right.
 * - `passers`: bots of another map passing through, for each of a town's own: travelling (6.9) and resting (2.0)
 *   over the 90 that are its own or on an errand. Each walks through for 5 to 16 minutes, then sits out a rest of 90
 *   to 270 seconds (the upstream's life goal, server/world/life.mjs), which keeps about 2 in 9 of them resting.
 */
export const townMix = Object.freeze({ party: 0.33, partySeconds: [180, 420], passers: 0.099, travelSeconds: [300, 940], restSeconds: [90, 270] })

export const sayableLeast = 40
export const sayableLeastNewer = 12
/** His chat pacer: a line per map every 11 s, and per bot every 70 s (server/bots.mjs `pacerFor`). */
const mapGap = 11000
const ownGap = 70000
/** A town bot starts an errand about every 20 minutes and says a line for it two times in five (server/bots.mjs). */
const errandEvery = 20 * 60000
const errandSays = 0.4
/** A listener says something in public about this often; within 7 cells of a cast bot that ends its exchange. */
const listenerSpeaksEvery = 4 * 60000
const replyReach = 7
/** A listener who came back this recently and hears a card again arrived in the middle of it. */
const justArrived = 30000

/**
 * @typedef {import("./talk-crowd.mjs").Member} Member
 * @typedef {import("../../server/fork/society/cards.mjs").Card} Card
 * @typedef {{ name: string, map: string, x: number, y: number, spot: { x: number, y: number }, key: string, present: boolean, since: number, nextChange: number,
 *   nextStep: number, fitting: number, least?: number, leastNewer?: number, speakers?: number, lastHeard: Map<string, number>, heard: number, presentMs: number }} Listener
 * @typedef {object} HarnessOptions
 * @property {number} [bots]  the crowd, planned by his planRoster
 * @property {number} [hours]  play time simulated
 * @property {number} [seed]
 * @property {number} [areaSize]  the game server's area_size: public chat reaches area_size - 5 cells (rAthena clif_send, AREA_CHAT_WOC)
 * @property {number} [window]  the no-repeat window choosing keeps to, ms
 * @property {number} [checkWindow]  the window repeats are counted in, ms: the window, unless a test sets it apart to see the count work
 * @property {number} [fixedGap]  a fixed gap between lines a listener hears, ms, in place of matching the writing
 * @property {number} [exchangeShare]  the share of moments that are exchanges
 * @property {number} [askedShare]  how often a line is asked about when a bot that can ask stands near
 * @property {boolean} [walkIn]  at every asked moment a player who heard that card five minutes ago walks into hearing
 *   between the lead-in and the answer. The crowd's own listeners can't: they come and go on the tick, and the answer
 *   plays before the next one. With it, the stage must end the moment before its answer, or the harness counts a repeat
 * @property {boolean} [blindStage]  the stage can't ask what a listener heard, which is its repeat check taken out:
 *   only for showing that the harness sees the repeat that check prevents
 * @property {boolean} [outsiders]  whether a town holds the bots the game's do beside those in its routine (`townMix`)
 * @property {boolean} [castVisitors]  the host's setting: a visitor and a bot resting away from home may be cast
 * @property {boolean} [hold]  whether a cast bot is held in place; false shows what the hold is worth
 * @property {string[]} [struck]  card ids that are never chosen
 * @property {number} [targetPerHour]  the pace the pool depth is judged against: a line a minute
 * @property {string} [contentDir]
 */

/**
 * The median of the quietest of ten runs of consecutive timed choices. Other work on the machine (`node --test` runs
 * every test file at once, and CI has few cores) only ever adds time, and it comes and goes, so the quietest run's
 * median is the code's own typical cost.
 * @param {number[]} timings  in the order they were taken, microseconds
 */
export function quietMedian(timings) {
  const size = Math.max(1, Math.floor(timings.length / 10))
  let quietest = Infinity
  for (let from = 0; from + size <= timings.length; from += size) {
    const run = timings.slice(from, from + size).sort((one, other) => one - other)
    quietest = Math.min(quietest, run[Math.floor(run.length / 2)])
  }
  return Number.isFinite(quietest) ? quietest : 0
}

/** @param {HarnessOptions} [options] */
export async function runHarness({ bots = 600, hours = 2, seed = 1, areaSize = 14, window = paceDefaults.window, checkWindow = window, fixedGap, exchangeShare = 0.25, askedShare = settingsDefaults.askedShare, outsiders = true, castVisitors = settingsDefaults.castVisitors, walkIn = false, blindStage = false, hold = true, struck = [], targetPerHour = 60, contentDir = liveContent } = {}) {
  const content = await loadContent(outsideBifrost(contentDir))
  if (content.errors.length) throw new Error(`content refused: ${content.errors.map(problem => problem.message).join("; ")}`)
  const sheets = rawSheets(contentDir)
  const hearing = areaSize - 5
  const random = seeded(seed * 7919 + 1)
  /** A second sequence, for the timing probe, so probing never changes what is played. */
  const probeRandom = seeded(seed * 104729 + 3)
  /** A third, for timing the search for the asker, so the choosing probe times the same bots whether or not it runs. */
  const askRandom = seeded(seed * 1299709 + 5)
  const crowd = crowdOf(bots, seed)
  /** @type {Map<string, Member[]>} */
  const byMap = new Map()
  /** @type {Map<string, Member>} */
  const byUsername = new Map()
  for (const member of crowd) {
    byMap.set(member.map, [...(byMap.get(member.map) ?? []), member])
    byUsername.set(member.username, member)
  }
  // The measured crowd (`townMix`): a third of a town's own bots are in a party at a time, and bots of other maps
  // pass through, walking and now and then resting. Drawn from a sequence of their own, so the rest of the run's
  // draws are the same with and without them.
  const modelRandom = seeded(seed * 15485863 + 7)
  const between = (/** @type {readonly number[]} */ [least, most]) => (least + modelRandom() * (most - least)) * 1000
  if (outsiders) {
    for (const [map, members] of [...byMap]) {
      if (!content.places.towns.has(map)) continue
      const own = members.filter(member => member.home === map && member.role !== "hunter")
      for (const member of own) {
        const cycle = between(townMix.partySeconds) / townMix.party
        if (modelRandom() < townMix.party) Object.assign(member, { partyUntil: modelRandom() * between(townMix.partySeconds), nextParty: cycle })
        else member.nextParty = modelRandom() * cycle
      }
      if (!own.length) continue
      const wanted = own.length * townMix.passers
      for (let index = 0; index < Math.floor(wanted) + (modelRandom() < wanted % 1 ? 1 : 0); index++) {
        const like = crowd[Math.floor(modelRandom() * crowd.length)]
        const name = `Passer ${map.slice(0, 8)} ${index}`
        const place = own[Math.floor(modelRandom() * own.length)].anchor
        const travelUntil = modelRandom() * between(townMix.travelSeconds)
        /** @type {Member} */
        const passer = { username: `passer_${map}_${index}`, name, job: like.job, role: "hunter", level: like.level, home: "prt_fild08", map, anchor: place, at: pointIn(place, modelRandom), sitting: false,
          busyUntil: 0, walkUntil: 0, nextStroll: 0, nextSit: 0, lastHis: -Infinity, heldUntil: 0, life: createLife(name), passer: { restUntil: 0, travelUntil } }
        crowd.push(passer)
        members.push(passer)
        byUsername.set(passer.username, passer)
      }
    }
  }
  // One player stands on the busiest map without a fact sheet, out of every bot's hearing and never a listener, so
  // his lines there still go through the always-on fix: with Town talk on, a map with no player hears nothing.
  const fieldWithPlayer = [...byMap].filter(([map]) => !content.places.towns.has(map)).sort((one, other) => other[1].length - one[1].length || one[0].localeCompare(other[0]))[0]?.[0]
  const keepFor = Math.max(window, content.longestRepeat)
  const end = hours * 3600000
  /** Play time, ms: the main loop and the timers move it. */
  let now = 0
  /** @type {Listener[]} */
  const listeners = spots.map((spot, index) => ({
    ...spot, spot: { x: spot.x, y: spot.y }, key: `${2000000 + index}/Listener${index + 1}`, present: true, since: 0, nextChange: (20 + random() * 40) * 60000, nextStep: 0,
    fitting: countFitting(content, placeFacts(content.places, spot.map, spot, hearing), { playUnreviewed: true, struck: new Set(struck) }),
    lastHeard: new Map(), heard: 0, presentMs: 0,
  }))
  /** The player who walks in on asked moments (`walkIn`): away, and never one of the spots. @type {Listener | undefined} */
  const walker = walkIn ? { name: "Walk-in", map: "", x: 0, y: 0, spot: { x: 0, y: 0 }, key: "2999999/WalkIn", present: false, since: 0, nextChange: Infinity, nextStep: Infinity, fitting: 0, lastHeard: new Map(), heard: 0, presentMs: 0 } : undefined
  if (walker) listeners.push(walker)
  const byKey = new Map(listeners.map(listener => [listener.key, listener]))
  const stats = {
    lines: 0, outOfPlace: /** @type {string[]} */ ([]), repeats: /** @type {string[]} */ ([]), overheard: /** @type {string[]} */ ([]),
    chosen: /** @type {Map<string, number>} */ (new Map()), timings: /** @type {number[]} */ ([]),
    /** Finding the asker, timed apart from what is played: as the director asks, and with every bot near looked at. */
    /** The exchanges, written or asked, that had a visitor or a resting bot in them, and those it opened. */
    outsiders: { visitor: 0, resting: 0, first: 0 },
    asking: /** @type {number[]} */ ([]), askingWorst: /** @type {number[]} */ ([]), askedBySpot: /** @type {Map<string, number>} */ (new Map()), hisSaid: 0, errandsSaid: 0, faced: 0, emoted: 0, listenerSpoke: 0,
    longest: { messages: 0, characters: 0 }, struckPlayed: /** @type {string[]} */ ([]),
    /** By the speaker's voice: written card lines heard by a listener (not his own lines), and how many were its own. */
    voices: /** @type {Map<string, { lines: number, own: number }>} */ (new Map()),
  }

  const cells = (/** @type {{ x: number, y: number }} */ one, /** @type {{ x: number, y: number }} */ other) => Math.max(Math.abs(one.x - other.x), Math.abs(one.y - other.y))
  const inParty = (/** @type {Member} */ member) => (member.partyUntil ?? 0) > now
  const resting = (/** @type {Member} */ member) => Boolean(member.passer && now < member.passer.restUntil)
  const visiting = (/** @type {Member} */ member) => !member.passer && member.map !== member.home && content.places.towns.has(member.map)
  const idle = (/** @type {Member} */ member) => member.busyUntil <= now && member.walkUntil <= now && !inParty(member)
  /** What a member is doing in its town, in the observer's words (observe.mjs `kindOf`). @param {Member} member */
  const kindOf = member => (member.passer ? (resting(member) ? "resting" : "travelling") : inParty(member) ? "party" : member.busyUntil > now ? "errand"
    : member.walkUntil > now ? "walking" : visiting(member) ? "visitor" : "routine")
  // A bot visiting another town is on a trip (his `worldExplore`), which is never cast; it still speaks its own lines.
  // free and settled as the observer has them: a traveller is never cast, a resting bot and a visitor only with the host's setting.
  const free = (/** @type {Member} */ member) => idle(member) && (member.passer ? resting(member) : member.map === member.home || (castVisitors && visiting(member)))
  const settled = (/** @type {Member} */ member) => (member.passer ? castVisitors && resting(member) : member.role !== "hunter" && (member.map === member.home || (castVisitors && visiting(member))))
  const near = (/** @type {Member} */ member, /** @type {number} */ reach) => listeners.filter(listener => listener.present && listener.map === member.map && cells(listener, member.at) <= reach)
  const playerOf = (/** @type {Listener} */ listener) => ({ key: listener.key, id: 0, name: listener.name, at: { x: listener.x, y: listener.y } })
  const viewOf = (/** @type {Member} */ member) => ({ username: member.username, job: member.job, role: member.role, level: member.level, sitting: member.sitting,
    map: member.map, home: member.home, life: member.life, questDoneAt: member.questDoneAt })

  // Heard memory, with the harness's own count of repeats laid over it. A card heard again within a minute is the
  // same playing: an exchange's later beats, or a thought's further messages. A second hearing within the window is
  // a repeat, unless the listener wasn't there when an exchange was cast (they came back, or stepped into hearing):
  // an exchange that has started finishes, so that one is only overheard. Each is sorted when its line is noted.
  let memory = createHeard()
  /** Second hearings waiting for the line they came with. @type {{ listener: Listener, id: string, after: number }[]} */
  let again = []
  /** Who was within hearing when each exchange was cast, by the username of either speaker. @type {Map<string, Set<string>>} */
  const audiences = new Map()
  const heard = {
    heardAt: (/** @type {string} */ listener, /** @type {string} */ card) => memory.heardAt(listener, card),
    lastLine: (/** @type {string} */ listener) => memory.lastLine(listener),
    record(/** @type {string} */ key, /** @type {string} */ id, /** @type {number} */ at) {
      memory.record(key, id, at)
      const listener = byKey.get(key)
      if (!listener) return
      const last = listener.lastHeard.get(id)
      listener.lastHeard.set(id, at)
      if (last !== undefined && at - last < 60000) return
      listener.heard++
      if (last !== undefined && at - last < Math.max(checkWindow, content.cards.get(id)?.repeat ?? 0)) again.push({ listener, id, after: at - last })
    },
  }
  // The talk log: every line that was said is checked from the raw sheets, each variant of its beat at once.
  const log = {
    note(/** @type {import("../../server/fork/society/log.mjs").Line} */ line) {
      for (const { listener, id, after } of again) {
        // The answer of a card that was asked about is never excused: the stage checks who is in hearing before it
        // says the reply, so whoever heard the card within the window and hears it again here is a repeat.
        const answer = line.lead !== undefined && (line.beat ?? 0) >= 1
        const audience = line.moment === "exchange" ? audiences.get(line.username) : undefined
        const late = !answer && (now - listener.since < justArrived || (audience !== undefined && !audience.has(listener.key)))
        ;(late ? stats.overheard : stats.repeats).push(`${listener.name}: ${id} again after ${Math.round(after / 60000)} min`)
      }
      again = []
      if (line.dropped || line.text === undefined) return
      const card = line.card ? content.cards.get(line.card) : undefined
      if (!card || line.x === undefined || line.y === undefined) return
      // An exchange is cast for the place its first speaker stands in, so its partner's lines are checked there too.
      // A card that was asked about: its lead-in (beat 0) is checked where the asker said it, against the lead-in's
      // own needs, and the reply (beat 1) where the card's speaker stands, against the card's.
      const lead = line.lead ? card.asked?.find(one => one.id === line.lead) : undefined
      const first = card.moment === "exchange" ? byUsername.get(firstOf.get(line.username) ?? "") : undefined
      const at = first?.at ?? { x: line.x, y: line.y }
      if (line.kind !== "card") {
        const why = outOfPlace(sheets, card, line.text, line.map, at, siegeAt(siegeWindows, "UTC", line.at).facts)
        if (why) stats.outOfPlace.push(`his "${line.text}" on ${line.map}: ${why}`)
        return
      }
      stats.lines++
      if (line.heard > 0 && !((line.part ?? 0) > 0) && !card.pool) {
        const byVoice = stats.voices.get(line.voice ?? "unknown") ?? { lines: 0, own: 0 }
        byVoice.lines++
        if (line.own) byVoice.own++
        stats.voices.set(line.voice ?? "unknown", byVoice)
      }
      if ((line.part ?? 0) === 0) stats.chosen.set(card.id, (stats.chosen.get(card.id) ?? 0) + (line.beat === 0 ? 1 : 0))
      if (struck.includes(card.id)) stats.struckPlayed.push(card.id)
      stats.longest.characters = Math.max(stats.longest.characters, line.text.length)
      stats.longest.messages = Math.max(stats.longest.messages, (line.part ?? 0) + 1)
      const leading = lead !== undefined && line.beat === 0
      const checked = leading ? { ...card, place: lead.place } : card
      for (const message of (leading ? lead.beat : lead ? lead.reply : card.beats[line.beat ?? 0])?.say.flat() ?? []) {
        const why = outOfPlace(sheets, checked, literalText(message), line.map, at, siegeAt(siegeWindows, "UTC", line.at).facts)
        if (why) stats.outOfPlace.push(`${card.id} on ${line.map} at ${at.x},${at.y}: ${why}`)
      }
    },
  }

  // Stand-ins for the two modules that touch bots, over the crowd.
  const observer = {
    scenes() {
      /** @type {Map<string, import("../../server/fork/society/observe.mjs").Scene>} */
      const found = new Map()
      for (const listener of listeners) {
        if (!listener.present) continue
        let scene = found.get(listener.map)
        if (!scene) {
          scene = { players: new Map(), speakers: (byMap.get(listener.map) ?? []).map(member => ({ username: member.username, name: member.name, at: member.at,
            free: free(member), sitting: member.sitting, walking: member.walkUntil > now, settled: settled(member), kind: kindOf(member) })) }
          found.set(listener.map, scene)
        }
        scene.players.set(listener.key, playerOf(listener))
      }
      return found
    },
    view: (/** @type {string} */ username) => viewOf(/** @type {Member} */ (byUsername.get(username))),
    stand(/** @type {string} */ username, /** @type {number} */ _wall, reach = 0) {
      const member = byUsername.get(username)
      return member && { map: member.map, at: member.at, busy: member.busyUntil > now, free: free(member), listeners: near(member, reach).map(playerOf) }
    },
  }
  /** The first speaker of the exchange each partner is in, by username. @type {Map<string, string>} */
  const firstOf = new Map()
  /** What ends an exchange when its listener hears of it, by username. @type {Map<string, Set<(reason: string) => void>>} */
  const watched = new Map()
  const performer = /** @type {any} */ ({
    say: () => true,
    face: () => void stats.faced++,
    emote: () => void stats.emoted++,
    hold: (/** @type {string} */ username, /** @type {number} */ ms) => void (hold && (/** @type {Member} */ (byUsername.get(username)).heldUntil = now + Math.min(holdLimit, ms))),
    release: (/** @type {string} */ username) => void (/** @type {Member} */ (byUsername.get(username)).heldUntil = 0),
    watch(/** @type {string} */ username, /** @type {(reason: string) => void} */ ended) {
      const set = watched.get(username) ?? new Set()
      watched.set(username, set.add(ended))
      return () => void set.delete(ended)
    },
  })
  /** The steps waiting to play, each at its own play time. @type {{ at: number, work: () => void }[]} */
  let timers = []
  const schedule = (/** @type {() => void} */ work, /** @type {number} */ ms) => {
    const timer = { at: now + ms, work }
    timers.push(timer)
    return () => void (timers = timers.filter(other => other !== timer))
  }
  /** Runs the steps due by `until`, each at its own time. @param {number} until */
  const runTimers = until => {
    for (;;) {
      const next = timers.filter(timer => timer.at <= until).sort((one, other) => one.at - other.at)[0]
      if (!next) break
      timers = timers.filter(timer => timer !== next)
      now = Math.max(now, next.at)
      next.work()
    }
    now = until
    // The War of Emperium moves with the simulated clock, on rAthena's schedule.
    const siege = siegeAt(siegeWindows, "UTC", wallStart + now)
    ;[state.world, state.siege] = [siege.facts, siege.fill]
  }

  const fix = createFix({ lines, roles, content })
  const siegeWindows = /** @type {{ windows: import("../../server/fork/society/siege.mjs").Window[] }} */ (parseSchedule(rathenaSchedule)).windows
  const siegeStart = siegeAt(siegeWindows, "UTC", wallStart)
  /** @type {import("../../server/fork/society/swap.mjs").State} */
  const state = { content, fix, on: true, logging: true, hearing, window, fixedGap, shortest: paceDefaults.shortest, playUnreviewed: true, struck: new Set(struck), exchangeShare, askedShare, names: madeUpNames, world: siegeStart.facts, siege: siegeStart.fill }
  // The fewest cards one bot standing within hearing of each spot can say there, on its own: the content plan's floor
  // (phase 1e), since at rAthena's default hearing a listener has two or three bots in reach.
  for (const listener of listeners) {
    const counts = (byMap.get(listener.map) ?? []).filter(member => !member.passer && cells(member.at, listener) <= hearing).map(member => {
      const facts = speakerFacts(viewOf(member), wallStart)
      const one = { place: placeFacts(content.places, member.map, member.at, 0, state.world), facts, paired: false }
      return { newer: isNewer(voicesOf(facts)), count: countSayable(content, [one], { playUnreviewed: true, struck: new Set(struck) }).sayable }
    })
    const least = (/** @type {boolean} */ newer) => Math.min(Infinity, ...counts.filter(one => one.newer === newer).map(one => one.count))
    listener.least = Number.isFinite(least(false)) ? least(false) : undefined
    listener.leastNewer = Number.isFinite(least(true)) ? least(true) : undefined
    listener.speakers = counts.length
  }
  const fits = (/** @type {string} */ name, /** @type {string} */ text) => {
    try {
      chatMessage(name, text)
      return true
    } catch {
      return false
    }
  }
  const clocks = { playNow: () => now, wallNow: () => wallStart + now }
  /** @type {ReturnType<typeof createDirector>} */
  let director
  const stage = createStage({ observer, performer, state: () => state, heard: blindStage ? { ...heard, heardAt: () => undefined } : heard, log, ...clocks, schedule, hearingMargin, holdLimit,
    ended: playing => void (playing.kind === "exchange" && Object.values(playing.cast).forEach(actor => director.spoke(actor.username, now))) })
  const cast = { speaking: stage.speaking, start(/** @type {import("../../server/fork/society/play.mjs").Playing} */ playing) {
    if (playing.kind === "exchange") {
      const { a, b } = playing.cast
      firstOf.delete(a.username)
      firstOf.set(b.username, a.username)
      const audience = new Set([a, b].flatMap(actor => near(/** @type {Member} */ (byUsername.get(actor.username)), hearing + hearingMargin).map(listener => listener.key)))
      for (const actor of [a, b]) audiences.set(actor.username, audience)
      const started = stage.start(playing)
      if (started) {
        const kinds = [a, b].map(actor => kindOf(/** @type {Member} */ (byUsername.get(actor.username))))
        if (kinds.includes("visitor")) stats.outsiders.visitor++
        if (kinds.includes("resting")) stats.outsiders.resting++
        if (kinds[0] === "visitor" || kinds[0] === "resting") stats.outsiders.first++
      }
      if (started && playing.lead) for (const key of audience) stats.askedBySpot.set(key, (stats.askedBySpot.get(key) ?? 0) + 1)
      const speaker = byUsername.get(a.username)
      if (started && playing.lead && walker && speaker && !walker.present) {
        // The lead-in has been said. A player who heard this card alone five minutes ago steps up beside its speaker.
        const before = now - 5 * 60000
        memory.record(walker.key, playing.card.id, before)
        walker.lastHeard.set(playing.card.id, before)
        Object.assign(walker, { map: speaker.map, x: speaker.at.x, y: speaker.at.y, present: true, since: now - justArrived })
        schedule(() => void (walker.present = false), 4000)
      }
      return started
    }
    return stage.start(playing)
  } }
  director = createDirector({ observer, stage: cast, state: () => state, heard: /** @type {any} */ (heard), log, fits, ...clocks, hearingMargin, random })
  const swap = createSwap({ state: () => state, kindOf: speechKinds(lines), heard: /** @type {any} */ (heard), log, fits, ...clocks, random,
    gapOf: director.gapOf, speaking: stage.speaking, spoke: director.spoke, follow: stage.start })

  /** One of his lines, through the wrapper's decision. @param {Member} member @param {string} pool */
  const hisLine = (member, pool) => {
    const list = /** @type {string[]} */ (lines[pool])
    swap.decide(list[Math.floor(random() * list.length)], reach => ({ username: member.username, name: member.name, map: member.map, at: member.at,
      busy: member.busyUntil > now, view: viewOf(member), listeners: near(member, reach).map(playerOf), peopled: member.map === fieldWithPlayer || listeners.some(listener => listener.present && listener.map === member.map) }))
  }
  /** Errands, strolls and changes of seat: what interrupts exchanges. A held bot keeps its place, but not from an errand. @param {Member} member */
  const routine = member => {
    if (member.passer) {
      // Passing through: walks from place to place, then sits out a rest, then walks on.
      const { passer } = member
      if (now < passer.restUntil) return
      if (now >= passer.travelUntil) {
        member.sitting = true
        passer.restUntil = now + between(townMix.restSeconds)
        passer.travelUntil = passer.restUntil + between(townMix.travelSeconds)
        return
      }
      member.sitting = false
      if (member.walkUntil > now) return
      const others = byMap.get(member.map) ?? []
      const to = pointIn(others[Math.floor(modelRandom() * others.length)].anchor, modelRandom)
      member.walkUntil = now + Math.max(1, cells(member.at, to)) * 150
      member.at = to
      return
    }
    if (inParty(member)) return
    if (!idle(member)) return
    if (outsiders && member.nextParty !== undefined && now >= member.nextParty && member.heldUntil <= now && member.map === member.home && member.role !== "hunter") {
      // A bot party gathers: this one stands with it for a few minutes, busy.
      member.partyUntil = now + between(townMix.partySeconds)
      member.nextParty = member.partyUntil + between(townMix.partySeconds) * (1 - townMix.party) / townMix.party * (0.5 + modelRandom())
      return
    }
    if (random() < tickEvery / errandEvery) {
      member.busyUntil = now + (60 + random() * 180) * 1000
      if (random() >= errandSays) return
      stats.errandsSaid++
      const roll = random()
      hisLine(member, member.role === "hunter" ? "backToTown" : roll < 0.45 ? "errandShop" : roll < 0.8 ? "errandStorage" : "errandSave")
    } else if (member.heldUntil > now) return
    else if ((member.role === "wanderer" || member.role === "buffer") && now >= member.nextStroll) {
      // A wanderer strolls on after standing 8 to 25 seconds; a town Priest steps aside on one turn in seven.
      const walks = member.role === "wanderer" || random() < 0.15
      const to = walks ? pointIn(member.anchor, random) : member.at
      member.walkUntil = walks ? now + Math.max(1, cells(member.at, to)) * 150 : 0
      member.at = to
      member.nextStroll = Math.max(now, member.walkUntil) + (member.role === "wanderer" ? 8 + random() * 17 : 9 + random() * 11) * 1000
    } else if (member.role === "sitter" && now >= member.nextSit) {
      // A sitter stands up after a few minutes, and one time in three walks to another seat before sitting down.
      member.sitting = !member.sitting
      if (member.sitting && random() < 0.35) {
        const to = pointIn(member.anchor, random)
        member.walkUntil = now + Math.max(1, cells(member.at, to)) * 150
        member.at = to
      }
      member.nextSit = Math.max(now, member.walkUntil) + (member.sitting ? 120 + random() * 240 : 3 + random() * 5) * 1000
    }
  }
  /** Times choosing a card for a bot near a listener, apart from what is played. @param {Listener} listener */
  const probe = listener => {
    const local = (byMap.get(listener.map) ?? []).filter(member => !member.passer && cells(member.at, listener) <= hearing)
    const member = local[Math.floor(probeRandom() * local.length)]
    if (!member) return
    const facts = speakerFacts(viewOf(member), wallStart + now)
    const moment = { place: placeFacts(content.places, member.map, member.at, 0, state.world), cast: { a: { facts, at: member.at } },
      listeners: [listener.key], heard, now, window, playUnreviewed: true, fill: { town: member.map, cast: { a: member.name }, names: madeUpNames, siege: state.siege, features: content.places.towns.get(member.map)?.featureIds, voices: { a: voicesOf(facts) } }, random: probeRandom }
    const started = process.hrtime.bigint()
    chooseCard(content, "idle", moment)
    stats.timings.push(Number(process.hrtime.bigint() - started) / 1000)
  }
  /**
   * Times finding the asker (asked.mjs) for a bot near a listener, as the speaker of a few cards that can be asked
   * about: once as the director asks (it stops at the first bot that fits), and once with every bot near refused at
   * the last step, which is the most the search can cost: 8 bots looked at closely.
   *
   * It runs on ticks of its own, never beside the choosing probe, and on a few cards a time, never all of them. When
   * it ran right after each timed choice, over every such card, the next choice was timed on a processor that had
   * just done hundreds of other searches: with 65 cards carrying lead-ins that read as choosing being a fifth slower
   * (28 us against 22), though choosing had not changed and never reads a lead-in (the lead's report, 2026-12-13).
   * @param {Listener} listener
   */
  const probeAsking = listener => {
    if (!askable.length) return
    const local = (byMap.get(listener.map) ?? []).filter(member => !member.passer && cells(member.at, listener) <= hearing)
    const member = local[Math.floor(askRandom() * local.length)]
    if (!member) return
    const facts = speakerFacts(viewOf(member), wallStart + now)
    const moment = { fill: { town: member.map, cast: { a: member.name }, names: madeUpNames, siege: state.siege, features: content.places.towns.get(member.map)?.featureIds, voices: { a: voicesOf(facts) } } }
    const around = byMap.get(listener.map) ?? []
    const search = (/** @type {boolean} */ worst) => ({
      speaker: member, fill: moment.fill, speakers: around, playUnreviewed: true, random: askRandom,
      unready: (/** @type {Member} */ other) => (free(other) && other.role !== "hunter" && cells(other.at, listener) <= hearing ? undefined : "notReady"),
      factsOf: (/** @type {Member} */ other) => speakerFacts(viewOf(other), wallStart + now),
      placeOf: (/** @type {Member} */ other) => placeFacts(content.places, other.map, other.at, 0, state.world),
      fillFor: (/** @type {Member} */ other, /** @type {import("../../server/fork/society/facts.mjs").Facts} */ asker) => ({ ...moment.fill, cast: { a: member.name, b: other.name }, voices: { a: moment.fill.voices.a, b: voicesOf(asker) } }),
      accept: () => !worst,
    })
    for (let turn = 0; turn < Math.min(askedProbed, askable.length); turn++) {
      const card = askable[Math.floor(askRandom() * askable.length)]
      for (const worst of [false, true]) {
        const from = process.hrtime.bigint()
        findAsker(card, search(worst))
        ;(worst ? stats.askingWorst : stats.asking).push(Number(process.hrtime.bigint() - from) / 1000)
      }
    }
  }
  /** The cards that can be asked about, and how many of them one probe of the search takes. */
  const askable = [...content.cards.values()].filter(card => card.asked?.length && !card.retired)
  const askedProbed = 3

  /** @type {Map<string, number>} */
  const mapNext = new Map()
  let restarted = false
  for (let target = tickEvery; target <= end; target += tickEvery) {
    runTimers(target)
    for (const listener of listeners) {
      if (now >= listener.nextChange) {
        listener.present = !listener.present
        listener.since = now
        listener.nextChange = now + (listener.present ? 20 + random() * 40 : 5 + random() * 10) * 60000
      }
      if (!listener.present) continue
      listener.presentMs += tickEvery
      // A player at a spot shifts about it every few minutes; one who never moved would stop counting as a listener.
      if (now >= listener.nextStep) {
        Object.assign(listener, { x: listener.spot.x + Math.round(random() * 4 - 2), y: listener.spot.y + Math.round(random() * 4 - 2), nextStep: now + (1 + random() * 5) * 60000 })
      }
      if (random() < tickEvery / listenerSpeaksEvery) {
        stats.listenerSpoke++
        for (const member of byMap.get(listener.map) ?? []) {
          if (cells(member.at, listener) <= replyReach) for (const ended of [...(watched.get(member.username) ?? [])]) ended("playerSpoke")
        }
      }
      if (target % 20000 === 0) probe(listener)
      else if (target % 20000 === 10000) probeAsking(listener)
    }
    if (!restarted && now >= end / 2) {
      const saved = JSON.stringify(memory.toJSON())
      memory = createHeard()
      memory.load(JSON.parse(saved))
      restarted = true
    }
    for (const member of crowd) routine(member)
    for (const [map, members] of byMap) {
      if ((mapNext.get(map) ?? 0) > now || random() < 0.5) continue
      const member = members[Math.floor(random() * members.length)]
      if (member.passer || !idle(member) || now - member.lastHis < ownGap) continue
      member.lastHis = now
      mapNext.set(map, now + mapGap)
      stats.hisSaid++
      hisLine(member, member.role)
    }
    director.tick()
    if (now % 60000 === 0) memory.prune(now, keepFor)
  }
  // What is still playing when the time runs out plays to its end (an exchange lasts 12 seconds at most), so every
  // exchange started is counted as finished or cut off.
  runTimers(end + 15000)
  const played = stage.tally()
  return reportOf({ bots, hours, seed, areaSize, hearing, window, checkWindow, fixedGap, exchangeShare, askedShare, outsiders, castVisitors, hold, struck, targetPerHour }, content, stats, {
    spots: listeners.filter(listener => listener !== walker).map(listener => ({ listener, gap: director.gapOf(listener.key) })), swap: swap.tally(), director: director.tally(), played, fieldWithPlayer,
  })
}

/**
 * The report, as plain data.
 * @param {Record<string, any>} options
 * @param {import("../../server/fork/society/cards.mjs").Content} content
 * @param {any} stats
 * @param {{ spots: { listener: Listener, gap: number | undefined }[], swap: Record<string, any>, director: Record<string, any>, played: ReturnType<ReturnType<typeof createStage>["tally"]>, fieldWithPlayer: string | undefined }} ran
 */
function reportOf(options, content, stats, ran) {
  const timings = [...stats.timings].sort((one, other) => one - other)
  const at = (/** @type {number} */ share) => timings[Math.min(timings.length - 1, Math.floor(share * timings.length))] ?? 0
  const playable = [...content.cards.values()].filter(card => !card.retired && !options.struck.includes(card.id))
  const average = playable.reduce((sum, card) => sum + (stats.chosen.get(card.id) ?? 0), 0) / (playable.length || 1)
  const { exchanges, solos, holds, asked } = ran.played
  const timed = (/** @type {number[]} */ list) => {
    const sorted = [...list].sort((one, other) => one - other)
    return { calls: sorted.length, quietMedianMicros: quietMedian(list), medianMicros: sorted[Math.floor(sorted.length / 2)] ?? 0, p99Micros: sorted[Math.min(sorted.length - 1, Math.floor(0.99 * sorted.length))] ?? 0 }
  }
  const { pace: _pace, census, ...directed } = ran.director
  return {
    options,
    lines: stats.lines,
    outOfPlace: stats.outOfPlace,
    repeats: stats.repeats,
    overheard: stats.overheard,
    struckPlayed: stats.struckPlayed,
    voices: Object.fromEntries([...stats.voices].sort(([one], [other]) => one.localeCompare(other)).map(([voice, tally]) => [voice, { ...tally, ownShare: tally.own / (tally.lines || 1) }])),
    spots: ran.spots.map(({ listener, gap }) => ({
      name: listener.name, fitting: listener.fitting, needed: poolLeast, least: listener.least, floor: sayableLeast, leastNewer: listener.leastNewer, floorNewer: sayableLeastNewer, speakers: listener.speakers ?? 0, gapSeconds: gap && Number.isFinite(gap) ? Math.round(gap / 1000) : null,
      pacePerHour: gap && Number.isFinite(gap) ? Math.round(3600000 / gap) : 0, heard: listener.heard, perHour: Math.round(listener.heard / (listener.presentMs / 3600000 || 1)),
    })),
    cards: {
      playable: playable.length,
      neverChosen: playable.filter(card => !stats.chosen.has(card.id)).map(card => card.id),
      overChosen: playable.filter(card => (stats.chosen.get(card.id) ?? 0) > 3 * average).map(card => card.id),
    },
    choosing: { calls: timings.length, meanMicros: timings.reduce((sum, value) => sum + value, 0) / (timings.length || 1), medianMicros: at(0.5), p99Micros: at(0.99), quietMedianMicros: quietMedian(stats.timings) },
    exchanges: { ...exchanges, cutOffShare: exchanges.cutOff / (exchanges.started || 1), tried: ran.director.exchangeWhy.tried, why: ran.director.exchangeWhy, outsiders: stats.outsiders },
    // The cards that were asked about: exchanges too, counted in `exchanges` and here by themselves.
    asked: {
      ...asked, cutOffShare: asked.cutOff / (asked.started || 1), tried: ran.director.askedTried, cast: ran.director.askedCast,
      bySpot: ran.spots.map(({ listener }) => ({ name: listener.name, heard: stats.askedBySpot.get(listener.key) ?? 0, perHour: (stats.askedBySpot.get(listener.key) ?? 0) / (listener.presentMs / 3600000 || 1) })),
      why: ran.director.askedWhy, finding: timed(stats.asking), findingWorst: timed(stats.askingWorst),
    },
    solos,
    holds,
    longest: stats.longest,
    fieldWithPlayer: ran.fieldWithPlayer, his: { said: stats.hisSaid, errandsSaid: stats.errandsSaid, ...ran.swap, fixKept: ran.swap.kept, fixDropped: ran.swap.outOfPlace, placeBound: undefined },
    director: directed,
    census,
    staging: { faced: stats.faced, emoted: stats.emoted, listenerSpoke: stats.listenerSpoke },
  }
}

/** The report as text. @param {Awaited<ReturnType<typeof runHarness>>} report */
export function formatReport(report) {
  const { options: o } = /** @type {{ options: any }} */ (report)
  const listed = (/** @type {string[]} */ list) => (list.length ? list.slice(0, 8).map(item => `    ${item}`).join("\n") + (list.length > 8 ? `\n    ...and ${list.length - 8} more` : "") : "")
  const { exchanges } = report
  return [
    `Talk harness: ${o.bots} bots, ${o.hours} h of play time, seed ${o.seed}, area_size ${o.areaSize} (hearing ${o.hearing} cells), ${o.fixedGap ? `a fixed gap of ${o.fixedGap / 1000} s` : "pace matching the writing"}, ${o.hold ? "with" : "without"} the hold`,
    `Lines said in towns and checked: ${report.lines}`,
    `Lines out of place: ${report.outOfPlace.length} (must be 0)`, listed(report.outOfPlace),
    `Cards repeated to a listener within ${o.checkWindow / 60000} min: ${report.repeats.length} (must be 0)`, listed(report.repeats),
    `Cards heard again by a listener arriving mid-exchange: ${report.overheard.length}`, listed(report.overheard),
    `Struck cards played: ${report.struckPlayed.length} (must be 0)`,
    `Spots (cards that fit the place against the 90 needed; the fewest one bot in hearing can say, against the floors of ${sayableLeast} for the first seventeen voices and ${sayableLeastNewer} for the newer ten; the director's gap; what was heard):`,
    ...report.spots.map(spot => `  ${spot.name.padEnd(20)} fitting ${String(spot.fitting).padStart(3)} of ${spot.needed} needed, ${spot.speakers} bots in hearing say ${spot.least ?? "-"}+ (floor ${spot.floor}) and newer voices ${spot.leastNewer ?? "-"}+ (floor ${spot.floorNewer}), gap ${spot.gapSeconds ?? "none"} s (${spot.pacePerHour}/h), heard ${spot.heard} (${spot.perHour}/h present)`),
    `Lines heard in the speaker's own voice, by voice: ${Object.entries(report.voices).map(([voice, tally]) => `${voice} ${tally.own}/${tally.lines}`).join(", ")}`,
    `Cards: ${report.cards.playable} playable, ${report.cards.neverChosen.length} never chosen, ${report.cards.overChosen.length} chosen over 3 x the average`,
    listed(report.cards.neverChosen.map(id => `never: ${id}`)), listed(report.cards.overChosen.map(id => `often: ${id}`)),
    `Choosing a card: ${report.choosing.calls} timed, mean ${report.choosing.meanMicros.toFixed(1)} us, median ${report.choosing.medianMicros.toFixed(1)} us, p99 ${report.choosing.p99Micros.toFixed(1)} us; the quietest tenth's median ${report.choosing.quietMedianMicros.toFixed(1)} us, ${report.choosing.quietMedianMicros < 50 ? "within" : "OVER"} the 50 us budget (spec 01; judge it on the host's PC)`,
    `Exchanges: ${exchanges.started} started, ${exchanges.finished} finished, ${exchanges.cutOff} cut off (${(exchanges.cutOffShare * 100).toFixed(1)}%, at most 15% wanted)${exchanges.cutOff ? `: ${JSON.stringify(exchanges.reasons)}` : ""}`,
    `Moments that were to be a written exchange: ${exchanges.tried}; why one wasn't cast: ${JSON.stringify(exchanges.why.out)}; the bots near that weren't ready, by cause: ${JSON.stringify(exchanges.why.unready)}`,
    `Exchanges, written or asked, with a visitor in them: ${exchanges.outsiders.visitor}; with a bot resting away from home: ${exchanges.outsiders.resting}; opened by one of those: ${exchanges.outsiders.first} (the host's castVisitors is ${o.castVisitors ? "on" : "off"}; the crowd ${o.outsiders ? "has" : "lacks"} parties and passers)`,
    `Lines asked about: ${report.asked.tried} tried, ${report.asked.started} started, ${report.asked.finished} finished, ${report.asked.cutOff} cut off (${(report.asked.cutOffShare * 100).toFixed(1)}%); heard an hour present, by spot: ${report.asked.bySpot.map(spot => `${spot.name} ${spot.perHour.toFixed(1)}`).join(", ")}`,
    `Why a try fell back to the line said alone: ${JSON.stringify(report.asked.why.out)}; bots within 7 cells that weren't ready, by cause: ${JSON.stringify(report.asked.why.unready)}; ready bots that fit no lead-in, by what stopped them: ${JSON.stringify(report.asked.why.misfit)}; askers ruled out by their own listeners: ${JSON.stringify(report.asked.why.listeners)}; tries a small change might turn, at most: ${JSON.stringify(report.asked.why.could)}`,
    `Finding the asker: ${report.asked.finding.calls} timed, the quietest tenth's median ${report.asked.finding.quietMedianMicros.toFixed(1)} us, p99 ${report.asked.finding.p99Micros.toFixed(1)} us; with every bot near looked at, ${report.asked.findingWorst.quietMedianMicros.toFixed(1)} us and p99 ${report.asked.findingWorst.p99Micros.toFixed(1)} us (the budget is 200 us; judge it on the host's PC)`,
    `Holds: ${report.holds.set} set, ${report.holds.liftedEarly} lifted early, the longest ${(report.holds.longestMs / 1000).toFixed(1)} s (never over ${holdLimit / 1000} s)`,
    `Solo lines the director added, and thoughts of several messages played on after their first: ${JSON.stringify(report.solos)}; the longest thought ${report.longest.messages} messages, the longest message ${report.longest.characters} characters`,
    `His lines, through the wrapper: ${JSON.stringify(report.his)}`,
    `Director: ${JSON.stringify(report.director)}`,
    `Staging: ${JSON.stringify(report.staging)}`,
  ].filter(line => line !== "").join("\n")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    bots: { type: "string", default: "2000" }, hours: { type: "string", default: "8" }, seed: { type: "string", default: "1" },
    "area-size": { type: "string", default: "14" }, "fixed-gap": { type: "string" }, window: { type: "string" }, exchanges: { type: "string" }, asked: { type: "string" }, "no-outsiders": { type: "boolean", default: false }, "no-cast-visitors": { type: "boolean", default: false },
    "no-hold": { type: "boolean", default: false }, json: { type: "boolean", default: false },
  } })
  const report = await runHarness({
    bots: Number(values.bots), hours: Number(values.hours), seed: Number(values.seed), areaSize: Number(values["area-size"]),
    fixedGap: values["fixed-gap"] ? Number(values["fixed-gap"]) * 1000 : undefined, hold: !values["no-hold"],
    window: values.window ? Number(values.window) * 60000 : undefined, exchangeShare: values.exchanges ? Number(values.exchanges) : undefined, askedShare: values.asked ? Number(values.asked) : undefined, outsiders: !values["no-outsiders"], castVisitors: !values["no-cast-visitors"],
  })
  console.log(values.json ? JSON.stringify(report, null, 2) : formatReport(report))
  if (report.outOfPlace.length || report.repeats.length || report.struckPlayed.length) process.exitCode = 1
}
