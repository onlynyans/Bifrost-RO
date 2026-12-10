// @ts-check
// Bifrost fork, living world (spec 01, "The harness"): plays hours of Town talk in play time over a generated crowd
// (talk-crowd.mjs), through the fork's own modules: the facts, choosing a card, the pace and heard memory, and the
// out-of-place fix in fields. Listeners stand at the spec's named spots, leave and come back, and heard memory goes
// through a restart halfway. It reports what they heard: lines out of place and cards repeated within the window,
// which must both be 0, then for tuning the fitting cards at each spot, lines an hour, cards never chosen or chosen
// far more than the rest, exchanges cut off, and how long choosing a card takes. It proves fit, repetition and
// coverage, not feel or pace: each phase also gets a live run in the test world. The director (phase 1d) is
// simulated only as the spec describes it. It runs without a server and without .bifrost.
//
//   node scripts/fork/talk-harness.mjs [--bots 2000] [--hours 8] [--seed 1] [--area-size 14] [--fixed-gap 60] [--json]
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { roles, seeded } from "../../server/bots/builds.mjs"
import { lines } from "../../server/bots/social.mjs"
import { contentDir as liveContent, errandPools, loadContent, partnerReach } from "../../server/fork/society/cards.mjs"
import { chooseCard, countFitting } from "../../server/fork/society/choose.mjs"
import { districtAt, placeFacts, speakerFacts } from "../../server/fork/society/facts.mjs"
import { createFix } from "../../server/fork/society/fix.mjs"
import { fillLine, literalText } from "../../server/fork/society/lines.mjs"
import { createHeard, gapFor, isDue, paceDefaults } from "../../server/fork/society/pace.mjs"
import { crowdOf, madeUpNames, outOfPlace, outsideBifrost, pointIn, rawSheets, spots, wallStart } from "./talk-crowd.mjs"

/** The director's tick (spec 01, "The director"). */
const tick = 2000
/** His chat pacer: a line per map every 11 s, and per bot every 70 s (server/bots.mjs `pacerFor`). */
const mapGap = 11000
const ownGap = 70000
/** A bot speaks a fork line at most once every 40 s outside an exchange (spec 01, "The pace"). */
const forkGap = 40000
/** The director picks its speaker at random among the nearest few free bots. */
const nearestFew = 5
/** A town bot starts an errand about every 20 minutes and says a line for it two times in five (server/bots.mjs). */
const errandEvery = 20 * 60000
const errandSays = 0.4

/**
 * @typedef {import("./talk-crowd.mjs").Member} Member
 * @typedef {import("../../server/fork/society/cards.mjs").Card} Card
 * @typedef {{ name: string, map: string, x: number, y: number, key: string, present: boolean, nextChange: number, fitting: number,
 *   gap: number, lastHeard: Map<string, number>, heard: number, presentMs: number, nothingFit: number, noSpeaker: number }} Listener
 * @typedef {object} HarnessOptions
 * @property {number} [bots]  the crowd, planned by his planRoster
 * @property {number} [hours]  play time simulated
 * @property {number} [seed]
 * @property {number} [areaSize]  the game server's area_size: public chat reaches area_size - 5 cells (rAthena clif_send, AREA_CHAT_WOC)
 * @property {number} [window]  the no-repeat window choosing keeps to, ms
 * @property {number} [checkWindow]  the window repeats are counted in, ms: the window, unless a test sets it apart to see the count work
 * @property {number} [fixedGap]  a fixed gap between lines a listener hears, ms, in place of matching the writing
 * @property {number} [exchangeShare]  the share of moments that are exchanges
 * @property {number} [targetPerHour]  the pace the pool depth is judged against: a line a minute
 * @property {string} [contentDir]
 */

/** @param {HarnessOptions} [options] */
export async function runHarness({ bots = 600, hours = 2, seed = 1, areaSize = 14, window = paceDefaults.window, checkWindow = window, fixedGap, exchangeShare = 0.25, targetPerHour = 60, contentDir = liveContent } = {}) {
  const content = await loadContent(outsideBifrost(contentDir))
  if (content.errors.length) throw new Error(`content refused: ${content.errors.map(problem => problem.message).join("; ")}`)
  const sheets = rawSheets(contentDir)
  const hearing = areaSize - 5
  const random = seeded(seed * 7919 + 1)
  const crowd = crowdOf(bots, seed)
  /** @type {Map<string, Member[]>} */
  const byMap = new Map()
  for (const member of crowd) byMap.set(member.map, [...(byMap.get(member.map) ?? []), member])
  const fix = createFix({ lines, roles, content })
  let heard = createHeard()
  const keepFor = Math.max(window, content.longestRepeat)
  const end = hours * 3600000
  /** @type {Listener[]} */
  const listeners = spots.map((spot, index) => {
    const fitting = countFitting(content, placeFacts(content.places, spot.map, spot, hearing), { playUnreviewed: true })
    return { ...spot, key: `${2000000 + index}/Listener${index + 1}`, present: true, nextChange: (20 + random() * 40) * 60000, fitting,
      gap: gapFor(fitting, { window, fixedGap }), lastHeard: new Map(), heard: 0, presentMs: 0, nothingFit: 0, noSpeaker: 0 }
  })
  const stats = {
    lines: 0, outOfPlace: /** @type {string[]} */ ([]), repeats: /** @type {string[]} */ ([]), overheard: /** @type {string[]} */ ([]),
    chosen: /** @type {Map<string, number>} */ (new Map()), timings: /** @type {number[]} */ ([]),
    exchanges: { started: 0, completed: 0, cutOff: 0 },
    his: { said: 0, swapped: 0, droppedNotDue: 0, droppedInExchange: 0, nothingFit: 0, fixKept: 0, fixDropped: 0 },
    errands: { said: 0, swapped: 0, nothingFit: 0, fixKept: 0, fixDropped: 0 },
    director: { solo: 0, exchanges: 0, nothingFit: 0, notDue: 0 },
  }

  const cells = (/** @type {{ x: number, y: number }} */ one, /** @type {{ x: number, y: number }} */ other) => Math.max(Math.abs(one.x - other.x), Math.abs(one.y - other.y))
  const idle = (/** @type {Member} */ member, /** @type {number} */ now) => member.busyUntil <= now && member.walkUntil <= now
  const free = (/** @type {Member} */ member, /** @type {number} */ now) => idle(member, now) && !member.inExchange
  const near = (/** @type {Member} */ member, /** @type {number} */ now) => listeners.filter(listener => listener.present && listener.map === member.map && cells(listener, member.at) <= hearing)
  const due = (/** @type {Listener} */ listener, /** @type {number} */ now) => isDue(heard.lastLine(listener.key), now, listener.gap)
  /** Speaker facts, kept for 30 s or until the bot sits or stands. @param {Member} member @param {number} now */
  const speaker = (member, now) => {
    const cache = member.cache ?? (member.cache = {})
    if (cache.factsAt === undefined || now - cache.factsAt > 30000 || cache.sitting !== member.sitting) {
      const view = { username: member.username, job: member.job, role: member.role, level: member.level, sitting: member.sitting,
        map: member.map, home: member.home, life: member.life, questDoneAt: member.questDoneAt }
      Object.assign(cache, { factsAt: now, sitting: member.sitting, facts: speakerFacts(view, wallStart + now) })
    }
    if (cache.placeAt !== `${member.at.x},${member.at.y}`) Object.assign(cache, { placeAt: `${member.at.x},${member.at.y}`, place: placeFacts(content.places, member.map, member.at) })
    return { facts: cache.facts, place: cache.place, at: member.at }
  }
  const fillFor = (/** @type {Member} */ a, /** @type {Member | undefined} */ b) => ({
    town: a.map, district: districtAt(content.places, a.map, a.at)?.name, cast: { a: a.name, b: b?.name ?? "" }, names: madeUpNames,
  })
  /** Chooses a card, timed. @param {string} moment @param {Member} a @param {Member | undefined} b @param {Listener[]} present @param {number} now */
  const choose = (moment, a, b, present, now) => {
    const first = speaker(a, now)
    /** @type {Record<string, import("../../server/fork/society/choose.mjs").Speaker>} */
    const cast = { a: first }
    if (b) cast.b = speaker(b, now)
    const started = process.hrtime.bigint()
    const choice = chooseCard(content, moment, { place: first.place, cast, listeners: present.map(listener => listener.key), heard, now, window,
      playUnreviewed: true, fill: fillFor(a, b), random })
    stats.timings.push(Number(process.hrtime.bigint() - started) / 1000)
    if (choice) stats.chosen.set(choice.card.id, (stats.chosen.get(choice.card.id) ?? 0) + 1)
    return choice
  }
  /** Says one beat's line where `a` stands, and checks it from the raw sheets. @param {Card} card @param {Card["beats"][number]} beat @param {Member} a @param {ReturnType<typeof fillFor>} fill */
  const speak = (card, beat, a, fill) => {
    const filled = beat.say.map(variant => ({ variant, text: fillLine(variant, fill, random) })).filter(option => option.text !== undefined)
    if (!filled.length) return
    const { variant } = filled[Math.floor(random() * filled.length)]
    const why = outOfPlace(sheets, card, literalText(variant), a.map, a.at)
    if (why) stats.outOfPlace.push(`${card.id} on ${a.map} at ${a.at.x},${a.at.y}: ${why}`)
    stats.lines++
  }
  /** A listener hears a card; a second hearing within the window is a repeat. @param {Listener} listener @param {Card} card @param {number} now @param {boolean} chosenFor */
  const hear = (listener, card, now, chosenFor) => {
    const last = listener.lastHeard.get(card.id)
    if (last !== undefined && now - last < Math.max(checkWindow, card.repeat)) {
      ;(chosenFor ? stats.repeats : stats.overheard).push(`${listener.name}: ${card.id} again after ${Math.round((now - last) / 60000)} min`)
    }
    listener.lastHeard.set(card.id, now)
    heard.record(listener.key, card.id, now)
    listener.heard++
  }
  /** A solo line. @param {Card} card @param {Member} a @param {Listener[]} present @param {number} now */
  const solo = (card, a, present, now) => {
    speak(card, card.beats[0], a, fillFor(a, undefined))
    for (const listener of present) hear(listener, card, now, true)
  }
  /** One of his lines outside a town: only the fix applies. @param {Member} member @param {string} pool @param {{ fixKept: number, fixDropped: number }} tally */
  const fieldLine = (member, pool, tally) => {
    const list = /** @type {string[]} */ (lines[pool])
    const text = list[Math.floor(random() * list.length)]
    if (!fix.check(text, member.map, member.at).keep) return void tally.fixDropped++
    tally.fixKept++
    const card = content.upstreamByText.get(text)
    const why = card && outOfPlace(sheets, card, text, member.map, member.at)
    if (why) stats.outOfPlace.push(`his "${text}" on ${member.map}: ${why}`)
  }
  /** His idle line, from his pacer: swapped for a fitting card in a town. @param {Member} member @param {number} now */
  const hisLine = (member, now) => {
    stats.his.said++
    if (!content.places.towns.has(member.map)) return fieldLine(member, member.role, stats.his)
    if (member.inExchange) return void stats.his.droppedInExchange++
    const present = near(member, now)
    if (present.some(listener => !due(listener, now))) return void stats.his.droppedNotDue++
    const choice = choose("idle", member, undefined, present, now)
    if (!choice) return void stats.his.nothingFit++
    stats.his.swapped++
    solo(choice.card, member, present, now)
  }
  /** An errand's line: swapped for a card of its moment in a town. @param {Member} member @param {number} now */
  const errandLine = (member, now) => {
    stats.errands.said++
    const roll = random()
    const pool = member.role === "hunter" ? "backToTown" : roll < 0.45 ? "errandShop" : roll < 0.8 ? "errandStorage" : "errandSave"
    if (!content.places.towns.has(member.map)) return fieldLine(member, pool, stats.errands)
    const present = near(member, now)
    const choice = choose(errandPools[/** @type {keyof typeof errandPools} */ (pool)], member, undefined, present, now)
    if (!choice) return void stats.errands.nothingFit++
    stats.errands.swapped++
    solo(choice.card, member, present, now)
  }
  /** Errands, strolls and sitting down: what interrupts exchanges. @param {Member} member @param {number} now */
  const routine = (member, now) => {
    if (!idle(member, now)) return
    if (random() < tick / errandEvery) {
      member.busyUntil = now + (60 + random() * 180) * 1000
      if (random() < errandSays) errandLine(member, now)
    } else if (member.role === "wanderer" && now >= member.nextStroll) {
      const to = pointIn(member.anchor, random)
      member.walkUntil = now + Math.max(1, cells(member.at, to)) * 150
      member.at = to
      member.nextStroll = member.walkUntil + (8 + random() * 17) * 1000
    } else if (member.role === "sitter" && now >= member.nextSit) {
      member.sitting = !member.sitting
      member.nextSit = now + (member.sitting ? 120 + random() * 240 : 20 + random() * 40) * 1000
    }
  }
  /** @type {{ card: Card, a: Member, b: Member, next: number, at: number, chosenFor: Set<string>, heardBy: Set<string>, fill: ReturnType<typeof fillFor> }[]} */
  let exchanges = []
  /** Plays the beats that are due; an exchange whose bots get busy or part ends quietly (spec 01, "Exchanges"). @param {number} now */
  const advance = now => {
    for (const exchange of exchanges) {
      const { card, a, b } = exchange
      while (exchange.next < card.beats.length && exchange.at <= now) {
        if (!idle(a, now) || !idle(b, now) || cells(a.at, b.at) > partnerReach || !(near(a, now).length || near(b, now).length)) {
          stats.exchanges.cutOff++
          exchange.next = Infinity
          break
        }
        const beat = card.beats[exchange.next]
        const who = beat.who === "a" ? a : b
        if (beat.say.length) speak(card, beat, a, exchange.fill)
        for (const listener of near(who, now)) {
          if (exchange.heardBy.has(listener.key)) continue
          exchange.heardBy.add(listener.key)
          hear(listener, card, now, exchange.chosenFor.has(listener.key))
        }
        exchange.next++
        if (exchange.next === card.beats.length) stats.exchanges.completed++
        else exchange.at = now + (card.beats[exchange.next].wait ?? 2 + random() * 2) * 1000
      }
      if (exchange.next < card.beats.length) continue
      for (const member of [a, b]) Object.assign(member, { inExchange: false, lastFork: now })
    }
    exchanges = exchanges.filter(exchange => exchange.next < exchange.card.beats.length)
  }
  /** The director for one listener: a moment when they are due (spec 01, "The director"). @param {Listener} listener @param {number} now */
  const direct = (listener, now) => {
    if (!due(listener, now)) return
    const local = byMap.get(listener.map) ?? []
    const speakers = local.filter(member => free(member, now) && now - member.lastFork >= forkGap && cells(member.at, listener) <= hearing - 1)
    if (!speakers.length) return void listener.noSpeaker++
    speakers.sort((one, other) => cells(one.at, listener) - cells(other.at, listener))
    const a = speakers[Math.floor(random() * Math.min(nearestFew, speakers.length))]
    const b = random() < exchangeShare
      ? local.filter(member => member !== a && free(member, now) && cells(member.at, a.at) <= partnerReach && cells(member.at, listener) <= hearing)
        .sort((one, other) => cells(one.at, a.at) - cells(other.at, a.at))[0]
      : undefined
    const present = [...new Set([...near(a, now), ...(b ? near(b, now) : [])])]
    if (present.some(other => !due(other, now))) return void stats.director.notDue++
    const pair = b && choose("exchange", a, b, present, now)
    if (pair && b) {
      stats.director.exchanges++
      stats.exchanges.started++
      a.inExchange = b.inExchange = true
      exchanges.push({ card: pair.card, a, b, next: 0, at: now, chosenFor: new Set(present.map(other => other.key)), heardBy: new Set(), fill: fillFor(a, b) })
      return advance(now)
    }
    const alone = near(a, now)
    const choice = choose("idle", a, undefined, alone, now)
    if (!choice) {
      listener.nothingFit++
      return void stats.director.nothingFit++
    }
    stats.director.solo++
    a.lastFork = now
    solo(choice.card, a, alone, now)
  }

  /** @type {Map<string, number>} */
  const mapNext = new Map()
  let restarted = false
  for (let now = tick; now <= end; now += tick) {
    for (const listener of listeners) {
      if (now >= listener.nextChange) {
        listener.present = !listener.present
        listener.nextChange = now + (listener.present ? 20 + random() * 40 : 5 + random() * 10) * 60000
      }
      if (listener.present) listener.presentMs += tick
    }
    if (!restarted && now >= end / 2) {
      const saved = JSON.stringify(heard.toJSON())
      heard = createHeard()
      heard.load(JSON.parse(saved))
      restarted = true
    }
    for (const member of crowd) routine(member, now)
    for (const [map, members] of byMap) {
      if ((mapNext.get(map) ?? 0) > now || random() < 0.5) continue
      const member = members[Math.floor(random() * members.length)]
      if (!idle(member, now) || now - member.lastHis < ownGap) continue
      member.lastHis = now
      mapNext.set(map, now + mapGap)
      hisLine(member, now)
    }
    advance(now)
    for (const listener of listeners) if (listener.present) direct(listener, now)
    if (now % 60000 === 0) heard.prune(now, keepFor)
  }
  return reportOf({ bots, hours, seed, areaSize, hearing, window, checkWindow, fixedGap, exchangeShare, targetPerHour }, content, listeners, stats)
}

/**
 * The report, as plain data.
 * @param {object} options
 * @param {import("../../server/fork/society/cards.mjs").Content} content
 * @param {Listener[]} listeners
 * @param {any} stats
 */
function reportOf(options, content, listeners, stats) {
  const timings = [...stats.timings].sort((one, other) => one - other)
  const at = (/** @type {number} */ share) => timings[Math.min(timings.length - 1, Math.floor(share * timings.length))] ?? 0
  const playable = [...content.cards.values()].filter(card => !card.retired)
  const average = playable.reduce((sum, card) => sum + (stats.chosen.get(card.id) ?? 0), 0) / (playable.length || 1)
  const target = /** @type {{ targetPerHour: number }} */ (options).targetPerHour
  return {
    options,
    lines: stats.lines,
    outOfPlace: stats.outOfPlace,
    repeats: stats.repeats,
    overheard: stats.overheard,
    spots: listeners.map(listener => ({
      name: listener.name, fitting: listener.fitting, needed: Math.ceil(1.5 * target), gapSeconds: Math.round(listener.gap / 1000),
      pacePerHour: Math.round(3600000 / listener.gap), heard: listener.heard, perHour: Math.round(listener.heard / (listener.presentMs / 3600000 || 1)),
      nothingFit: listener.nothingFit, noSpeaker: listener.noSpeaker,
    })),
    cards: {
      playable: playable.length,
      neverChosen: playable.filter(card => !stats.chosen.has(card.id)).map(card => card.id),
      overChosen: playable.filter(card => (stats.chosen.get(card.id) ?? 0) > 3 * average).map(card => card.id),
    },
    choosing: { calls: timings.length, meanMicros: timings.reduce((sum, value) => sum + value, 0) / (timings.length || 1), medianMicros: at(0.5), p99Micros: at(0.99) },
    exchanges: { ...stats.exchanges, cutOffShare: stats.exchanges.cutOff / (stats.exchanges.started || 1) },
    his: stats.his,
    errands: stats.errands,
    director: stats.director,
  }
}

/** The report as text. @param {Awaited<ReturnType<typeof runHarness>>} report */
export function formatReport(report) {
  const { options: o } = /** @type {{ options: any }} */ (report)
  const listed = (/** @type {string[]} */ list) => (list.length ? list.slice(0, 8).map(item => `    ${item}`).join("\n") + (list.length > 8 ? `\n    ...and ${list.length - 8} more` : "") : "")
  return [
    `Talk harness: ${o.bots} bots, ${o.hours} h of play time, seed ${o.seed}, area_size ${o.areaSize} (hearing ${o.hearing} cells), ${o.fixedGap ? `a fixed gap of ${o.fixedGap / 1000} s` : "pace matching the writing"}`,
    `Lines said in towns and checked: ${report.lines}`,
    `Lines out of place: ${report.outOfPlace.length} (must be 0)`, listed(report.outOfPlace),
    `Cards repeated to a listener within ${o.checkWindow / 60000} min: ${report.repeats.length} (must be 0)`, listed(report.repeats),
    `Beats overheard again by a listener arriving mid-exchange: ${report.overheard.length}`, listed(report.overheard),
    "Spots (fitting cards against the 1.5 x a line a minute needs; the pace; what was heard):",
    ...report.spots.map(spot => `  ${spot.name.padEnd(20)} fitting ${String(spot.fitting).padStart(3)} of ${spot.needed} needed, gap ${spot.gapSeconds} s (${spot.pacePerHour}/h), heard ${spot.heard} (${spot.perHour}/h present), nothing fit ${spot.nothingFit}, no free speaker ${spot.noSpeaker}`),
    `Cards: ${report.cards.playable} playable, ${report.cards.neverChosen.length} never chosen, ${report.cards.overChosen.length} chosen over 3 x the average`,
    listed(report.cards.neverChosen.map(id => `never: ${id}`)), listed(report.cards.overChosen.map(id => `often: ${id}`)),
    `Choosing a card: ${report.choosing.calls} calls, mean ${report.choosing.meanMicros.toFixed(1)} us, median ${report.choosing.medianMicros.toFixed(1)} us, p99 ${report.choosing.p99Micros.toFixed(1)} us (budget 50 us)`,
    `Exchanges: ${report.exchanges.started} started, ${report.exchanges.completed} finished, ${report.exchanges.cutOff} cut off (${(report.exchanges.cutOffShare * 100).toFixed(1)}%, at most 15% wanted)`,
    `His idle lines: ${JSON.stringify(report.his)}`,
    `His errand lines: ${JSON.stringify(report.errands)}`,
    `Director: ${JSON.stringify(report.director)}`,
  ].filter(line => line !== "").join("\n")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    bots: { type: "string", default: "2000" }, hours: { type: "string", default: "8" }, seed: { type: "string", default: "1" },
    "area-size": { type: "string", default: "14" }, "fixed-gap": { type: "string" }, json: { type: "boolean", default: false },
  } })
  const report = await runHarness({
    bots: Number(values.bots), hours: Number(values.hours), seed: Number(values.seed), areaSize: Number(values["area-size"]),
    fixedGap: values["fixed-gap"] ? Number(values["fixed-gap"]) * 1000 : undefined,
  })
  console.log(values.json ? JSON.stringify(report, null, 2) : formatReport(report))
  if (report.outOfPlace.length || report.repeats.length) process.exitCode = 1
}
