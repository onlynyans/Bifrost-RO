// @ts-check
// Atelier (spec 02, phase 2b): Being understood in the bot process. The observer puts
// `understand` on every bot it wraps, and the three marked lines in his chat handlers call it; it comes here as
// plain data (observe.mjs `Heard`). This module decides whether the slice takes the message: it claims a public or
// party message once for every bot that heard it, reads it with the matcher, chooses the bot that answers, checks
// everything that could stop the answer (the per-player budget, the flood rule, the public map cap, a fight, the
// bot being signed in), builds the line then, and says it after a typing delay through a performer of its own.
// When it takes a message every bot that heard it skips his reply, and the line is always said; when it doesn't, his
// code runs as before. A recognised buff request is never handed back to his code while the slice is on, since his
// reply would promise a cast: until phase 2c it gets `answer.buff.notNow`, or nothing at all when the bot said so to
// the same player in the last 30 seconds or the player's budget is spent (the lead's decision on 2b, spec 02 rule 3).
// Off by default; switched off, the observer asks `listening` first and his code runs at once.
//
// It keeps a fault counter of its own (20 in 10 minutes switch Being understood off, never Town talk): its chat path,
// its timers and its own jobs (loading, pruning, the install's tables, the settings, the status) all count there.
// It loads its own content unit (content.mjs) and reads the install's tables the layer read once. It must not reach
// into bots: the observer and the performer do.
import { districtAt } from "../facts.mjs"
import { lineLimit } from "../lines.mjs"
import { chooseAnswer, composeAnswer } from "./answer.mjs"
import { createClaims } from "./claims.mjs"
import { lexiconFrom, loadUnderstandContent, unitStamp, understandDir } from "./content.mjs"
import { gameWords, installNames } from "./install.mjs"
import { createMatcher, youIs } from "./match.mjs"
import { linkGear, linksAsWords, roomFor } from "./links.mjs"
import { createRoutes } from "./places.mjs"
import { installNamesOutsideSlots, voiceNames } from "./schema.mjs"

/** The slice switches itself off after this many errors within this long (spec 02, "Faults"). */
export const faultLimit = 20
export const faultWindow = 10 * 60000
/** Public chat reaches his handler from this far, and a crowd answer's asker must still stand within it (cells). */
export const hearingReach = 7
/** "You" means the one bot within this many cells of the speaker, with no other player there (spec 02). */
export const youReach = 3
/** The typing delay before an answer, ms: from the first, growing with the line's length up to the last. */
export const typingLeast = 1000
export const typingMost = 2500
/** Between the messages of one answer, ms, as Town talk spaces a thought's messages. */
export const messageGap = 1400
/** A bot answering is not free for the director until this long after its last line, ms (spec 02). */
export const answeringFor = 5000
/**
 * An answer's listener in Town talk's heard memory, by character name: a whisper carries no account id, so the
 * answers keep keys of their own beside Town talk's (pace.mjs `listenerKey`). @param {string} name
 */
export const listenerOf = name => `answer:${name}`
/** The jobs that hear "ar" as Adrenaline Rush when whispered (rAthena's job ids: Blacksmith, Whitesmith, Baby Blacksmith). */
const smithJobs = new Set([10, 4011, 4033])

/**
 * @typedef {import("../observe.mjs").Heard} Heard
 * @typedef {import("./match.mjs").Understood} Understood
 * @typedef {object} Deps
 * @property {any} observer  the layer's observer (observe.mjs)
 * @property {ReturnType<typeof import("../perform.mjs").createPerformer>} performer  the slice's own, whose faults are counted here
 * @property {{ speaking(username: string): boolean, endFor(username: string, reason: string): boolean }} stage
 * @property {{ note(line: import("../log.mjs").Line): void }} talk
 * @property {{ heardAt(listener: string, card: string): number | undefined, record(listener: string, card: string, now: number): void }} heard
 * @property {() => import("./settings.mjs").Understood} settings
 * @property {() => number} window  the no-repeat window, ms (Town talk's setting)
 * @property {() => boolean} held  whether this process holds the society's files
 * @property {() => { llm: boolean, warper?: { enabled?: boolean, mode?: string } }} admin  his AI and Warper settings now (the start hook's getter)
 * @property {Map<string, readonly any[]>} [travelGraph]  his live travel graph
 * @property {() => import("../facts.mjs").Places | undefined} places  Town talk's places, for the districts
 * @property {Set<string>} names  every roster bot's character name
 * @property {() => number} wall
 * @property {() => number} playNow
 * @property {() => number} [random]
 * @property {(work: () => void, ms: number) => (() => void)} schedule  runs work later, caught by the caller
 * @property {(message: string) => void} tell  one line to the host's log
 * @property {string} [contentDir]
 * @typedef {import("./answer.mjs").Composed["links"]} Links  the gear an answer names, for its links (links.mjs)
 * @typedef {{ answer: NonNullable<ReturnType<typeof chooseAnswer>>, self: any, moment: string, links?: Links, username: string, heardAs: Heard }} Handed
 *   a crowd answer handed to the next bot, with the asker where they stand now
 */

/** @param {Deps} deps */
export function createUnderstanding(deps) {
  const { observer, performer, stage, talk, heard, settings, held, admin, names, wall, playNow, schedule, tell } = deps
  const random = deps.random ?? Math.random
  const dir = deps.contentDir ?? understandDir
  const claims = createClaims()

  // The content unit and the matcher built from it and the install's tables.
  /** @type {import("./content.mjs").Unit | undefined} */
  let unit
  let stamp = ""
  /** @type {import("./install.mjs").Tables | undefined} */
  let tables
  /** @type {ReturnType<typeof createMatcher> | undefined} */
  let matcher
  /** @type {ReturnType<typeof installNames> | undefined} */
  let installed
  /** @type {ReturnType<typeof createRoutes> | undefined} */
  let routes
  /** @type {Map<string, import("./schema.mjs").AnswerCard[]>} */
  let playable = new Map()
  /** @type {{ file: string, where: string, message: string }[]} */
  let nameProblems = []

  // Faults: the slice's own count, which can switch Being understood off and never Town talk.
  /** @type {number[]} */
  let recent = []
  const errors = { total: 0, last: /** @type {{ at: number, where: string, message: string } | undefined} */ (undefined) }
  /** @type {{ at: number, reason: string, on: boolean } | undefined} */
  let switchedOff
  /** @param {string} where @param {unknown} error */
  const fault = (where, error) => {
    const now = wall()
    const message = error instanceof Error ? error.message : String(error)
    errors.total++
    errors.last = { at: now, where, message }
    recent = [...recent.filter(at => now - at <= faultWindow), now]
    if (switchedOff || recent.length < faultLimit) return
    switchedOff = { at: now, reason: `${faultLimit} errors in ${faultWindow / 60000} minutes, the last in ${where}: ${message}`, on: settings().on }
    tell(`Being understood switched itself off after ${switchedOff.reason}. Bots answer as before. Change its switch in the settings to try again.`)
  }

  /** Bots answering, until when (wall clock): the director leaves them alone meanwhile. @type {Map<string, number>} */
  const answering = new Map()
  /** Timers of lines still to be said, so a stop can end them. @type {Set<() => void>} */
  const timers = new Set()
  const tally = {
    understood: 0, taken: 0, said: 0, lost: 0, fallbacks: 0, hints: 0, busy: 0, toldYou: 0,
    /** Why messages were left to his code. @type {Record<string, number>} */
    declined: {},
    /** Buff requests held back from his code with no line of ours, and why (the lead's decision on 2b). @type {Record<string, number>} */
    hushed: {},
    /** What was understood, by intent. @type {Record<string, number>} */
    intents: {},
  }
  /** @param {string} why */
  const decline = why => {
    tally.declined[why] = (tally.declined[why] ?? 0) + 1
    return false
  }
  /** A buff request held back from his code with no line of ours. @param {string} why */
  const hush = why => {
    tally.hushed[why] = (tally.hushed[why] ?? 0) + 1
    return true
  }
  /** What the flood rule compares: the question, never the reply it got. @param {Understood} reading */
  const questionOf = reading => `${reading.intent}|${reading.ask}|${reading.place}|${reading.from}|${reading.buffs.join(",")}`
  /** Whether a bot is answering someone now. @param {string} username */
  const answeringNow = username => (answering.get(username) ?? 0) > wall()

  /** Builds the matcher, when the unit's tables and the install's tables are both there. */
  function rebuild() {
    if (!unit?.tables) return
    installed = tables ? installNames(tables) : undefined
    const words = tables ? gameWords(tables, unit.tables.properNouns) : new Set()
    matcher = createMatcher(lexiconFrom(unit.tables, installed?.map), { roster: names, gameWords: words })
    routes = deps.travelGraph && installed ? createRoutes(deps.travelGraph, installed) : undefined
    // A card that names an install name outside a slot is refused here, on the host, where the tables are (spec 02).
    nameProblems = tables ? installNamesOutsideSlots([...unit.cards.values()], [...tables.items.values()].map(item => item.name).concat([...tables.skills.values()], [...tables.jobs.values()], [...tables.monsters.values()], [...tables.maps.values()])) : []
    const refused = new Set(nameProblems.map(problem => problem.where.replace(/^card /, "")))
    playable = new Map([...unit.byMoment].map(([moment, cards]) => [moment, cards.filter(card => !refused.has(card.id))]))
    for (const problem of nameProblems.slice(0, 10)) tell(`Being understood: ${problem.file}: ${problem.where}: ${problem.message}`)
  }

  /**
   * Everything an answer is built from, for one bot (answer.mjs `Scene`).
   * @param {any} self  the observer's answer view
   * @param {Heard} heardAs
   * @returns {import("./answer.mjs").Scene | undefined}
   */
  function sceneOf(self, heardAs) {
    if (!unit?.tables || !installed) return undefined
    const helpers = unit.tables.places.helpers
    const warperSeen = observer.npcsSeen(self.map, helpers.find(row => row.id === "warper")?.shows ?? [])
    const mode = admin().warper?.mode === "towns_only" ? "towns_only" : "all"
    return {
      asker: { name: heardAs.from.name, accountId: heardAs.from.accountId, cell: heardAs.channel === "public" ? heardAs.from.at : undefined },
      self, size: self.size, roster: names, names: installed, tables: unit.tables, routes,
      towns: new Set(Object.keys(unit.tables.places.towns)),
      districtAt: (map, cell) => {
        const places = deps.places()
        return places ? districtAt(places, map, cell) : undefined
      },
      seen: (helper, map) => observer.npcsSeen(map, helpers.find(row => row.id === helper)?.shows ?? []),
      routing: warperSeen.length ? { warper: { position: warperSeen[0], mode } } : undefined,
    }
  }

  /**
   * The answer for one bot to one message, built now, or undefined when none fits.
   * @param {string} username
   * @param {Heard} heardAs
   * @param {Understood | undefined} reading  undefined for the short lines (`moment` says which)
   * @param {string} [moment]
   * @param {any} [view]  the bot's answer view, when the caller has it already
   */
  function build(username, heardAs, reading, moment, view) {
    const self = view ?? observer.answerView(username)
    if (!self || !unit) return undefined
    const s = settings()
    const scene = sceneOf(self, heardAs)
    if (!scene) return undefined
    const composed = moment ? { moment, facts: {}, slots: { asker: heardAs.from.name } } : reading && composeAnswer(reading, scene)
    if (!composed) return undefined
    const links = moment ? undefined : /** @type {import("./answer.mjs").Composed} */ (composed).links
    const asked = { voices: self.voices, listener: listenerOf(heardAs.from.name), heard, now: playNow(), window: deps.window(), playUnreviewed: s.playUnreviewed, random }
    const answer = chooseAnswer(playable, { ...composed, ...asked })
    if (!answer) return undefined
    // A question that opens with a compliment ("so cute!! what are you wearing?") is thanked first, in the bot's
    // voice: as a message of its own when the answer has room, else at the start of its first message.
    const thanks = reading?.compliment ? chooseAnswer(playable, { moment: "answer.thanks", facts: {}, slots: composed.slots, ...asked })?.messages[0] : undefined
    if (thanks && answer.messages.length < 3) return { answer: { ...answer, messages: [thanks, ...answer.messages] }, self, moment: composed.moment, links }
    if (thanks && thanks.length + 1 + answer.messages[0].length <= lineLimit) {
      return { answer: { ...answer, messages: [`${thanks} ${answer.messages[0]}`, ...answer.messages.slice(1)] }, self, moment: composed.moment, links }
    }
    return { answer, self, moment: composed.moment, links }
  }

  /**
   * Says an answer after the typing delay: the line was built at claim time. Before it is said the bot is checked
   * again (signed in, on the same map; for a crowd answer, the asker still in hearing, else the next bot answers).
   * A line that fails to send is followed once by the bot's short fallback line, built now as well.
   * @param {{ answer: NonNullable<ReturnType<typeof chooseAnswer>>, self: any, moment: string, links?: Links }} built
   * @param {Heard} heardAs
   * @param {string} username
   * @param {{ intent: string, crowd: boolean, next?: () => Handed | undefined }} how
   */
  function say(built, heardAs, username, how) {
    const fallback = build(username, heardAs, undefined, "answer.fallback", built.self)?.answer.messages[0]
    const map = built.self.map
    const messages = built.answer.messages
    const length = messages.join(" ").length
    const delay = Math.min(typingMost, typingLeast + length * 10)
    answering.set(username, wall() + delay + messages.length * messageGap + answeringFor)
    let fellBack = false
    /** @param {number} index @param {string} who @param {typeof built} line */
    const step = (index, who, line) => {
      let cancel = () => {}
      cancel = schedule(() => {
        timers.delete(cancel)
        const here = observer.stand(who, wall())
        if (!here || here.map !== map) {
          tally.lost++
          return
        }
        // A crowd answer whose asker walked out of hearing passes to the next bot near them, built from where the
        // asker stands now (spec 02; the review of 2b), with that bot's own script ended first.
        if (index === 0 && how.crowd && heardAs.channel === "public" && heardAs.from.id !== undefined && !observer.within(who, heardAs.from.id, hearingReach)) {
          const next = how.next?.()
          if (!next) {
            tally.lost++
            return
          }
          heardAs = next.heardAs
          if (stage.speaking(next.username)) stage.endFor(next.username, "answering")
          answering.set(next.username, wall() + messageGap + answeringFor)
          step(0, next.username, next)
          return
        }
        const text = line.answer.messages[index]
        // The gear it names becomes links where the message has room; the record below keeps the words.
        const said = line.links && settings().links ? linkGear(text, { ...line.links, room: roomFor(heardAs.channel, line.self.name) }) : text
        const before = errors.total
        let sent = false
        if (heardAs.channel === "whisper") sent = performer.whisper(who, heardAs.from.name, said)
        else if (heardAs.channel === "party") sent = performer.partySay(who, said)
        else {
          if (index === 0 && heardAs.from.at) performer.face(who, heardAs.from.at)
          sent = performer.say(who, said)
        }
        if (!sent && errors.total > before && !fellBack && fallback) {
          // His send threw: the short fallback line instead, once (spec 02, "A pending line is always sent").
          fellBack = true
          tally.fallbacks++
          if (index === 0) claims.unanswered(heardAs.from.name, username)
          if (heardAs.channel === "whisper") sent = performer.whisper(who, heardAs.from.name, fallback)
          else if (heardAs.channel === "party") sent = performer.partySay(who, fallback)
          else sent = performer.say(who, fallback)
          if (!sent) tally.lost++
          return
        }
        if (!sent) {
          tally.lost++
          return
        }
        tally.said++
        if (index === 0) heard.record(listenerOf(heardAs.from.name), line.answer.card.id, playNow())
        talk.note({
          at: wall(), play: playNow(), map, x: here.at?.x, y: here.at?.y, username: who, name: line.self.name, kind: "answer",
          moment: line.moment, card: line.answer.card.id, part: line.answer.messages.length > 1 ? index : undefined, intent: how.intent, channel: heardAs.channel,
          // The bot's own line, with the asker's name taken out: no player's name or words are kept (spec 02, rule 8).
          text: heardAs.from.name ? text.split(heardAs.from.name).join("a player") : text, heard: 1,
        })
        answering.set(who, wall() + (line.answer.messages.length - index - 1) * messageGap + answeringFor)
        if (index + 1 < line.answer.messages.length) step(index + 1, who, line)
      }, index === 0 ? delay : messageGap)
      timers.add(cancel)
    }
    step(0, username, built)
  }

  /**
   * Takes a message for one bot: every check that could stop the answer first, then the line, then the claim's
   * bookkeeping. False leaves the message to his code.
   * @param {Heard} heardAs
   * @param {Understood | undefined} reading
   * @param {string} username  the bot that answers
   * @param {{ moment?: string, question?: string, crowd: boolean, next?: () => Handed | undefined }} how
   *   `question`: what the flood rule compares when `moment` names a short line given in place of an answer
   */
  function take(heardAs, reading, username, how) {
    const s = settings()
    const now = wall()
    const player = heardAs.from.name
    // The busy line is not an answer: it is keyed apart from the question, so neither it nor the answer after the
    // fight is ever met with "I answered that" (the review of 2b). Asked again during the fight, it is said again.
    const busy = how.moment === "answer.busy"
    const asked = reading ? questionOf(reading) : how.question ?? how.moment ?? ""
    const question = busy ? `busy|${asked}` : asked
    const flood = claims.flood(player, username, question, now)
    if (flood === "wait") return decline("flood")
    if (flood === "quiet") return decline("repeated")
    const built = flood === "toldYou" && !busy ? build(username, heardAs, undefined, "answer.toldYou") : build(username, heardAs, reading, how.moment)
    if (!built) return decline("noLine")
    if (claims.room(player, now, s) < 1) return decline("budget")
    if (heardAs.channel === "public" && !claims.mapFree(heardAs.map, now)) return decline("mapCap")
    // Claimed: the answer counts once against the player's budget, by character name, however many messages it has.
    claims.spend(player, now)
    claims.answered(player, username, question, now, flood === "toldYou")
    if (heardAs.channel === "public") claims.mapUsed(heardAs.map, now)
    if (flood === "toldYou" && !busy) tally.toldYou++
    // A bot in the middle of a thought or an exchange ends it first (spec 02, "Every path that takes a message").
    if (stage.speaking(username)) stage.endFor(username, "answering")
    tally.taken++
    const intent = reading?.intent ?? how.moment ?? ""
    tally.intents[intent] = (tally.intents[intent] ?? 0) + 1
    say(built, heardAs, username, { intent, crowd: how.crowd, next: how.next })
    return true
  }

  /**
   * A recognised buff request while the slice is on, on any channel: never handed to his code, whose reply would
   * promise a cast (the lead's decision on 2b, spec 02 rule 3). The bot says `answer.buff.notNow`; it says nothing,
   * and his reply is still held back, when it said so to this player in the last 30 seconds or the player's budget
   * is spent. The flood rule and the public map cap don't apply, nor a fight, since "not now" is true in one.
   * @param {Heard} heardAs
   * @param {Understood} reading
   * @param {string | undefined} username  the bot that answers
   */
  function buffRequest(heardAs, reading, username) {
    const now = wall()
    const player = heardAs.from.name
    tally.intents.buff = (tally.intents.buff ?? 0) + 1
    if (!username) return hush("noAnswerer")
    if (!claims.notNowFree(player, username, now)) return hush("toldNotNow")
    if (claims.room(player, now, settings()) < 1) return hush("budget")
    const built = build(username, heardAs, reading)
    if (!built) return hush("noLine")
    claims.spend(player, now)
    claims.notNowUsed(player, username, now)
    claims.answered(player, username, questionOf(reading), now)
    if (heardAs.channel === "public") claims.mapUsed(heardAs.map, now)
    if (stage.speaking(username)) stage.endFor(username, "answering")
    tally.taken++
    say(built, heardAs, username, { intent: "buff", crowd: false })
    return true
  }

  /**
   * A whisper: the bot whispered answers, and takes no shared claim (spec 02, "In memory only").
   * @param {Heard} heardAs
   */
  function whispered(heardAs) {
    const reading = /** @type {ReturnType<typeof createMatcher>} */ (matcher).understand(heardAs.text, {
      channel: "whisper", self: heardAs.name, hearing: [heardAs.name], smith: smithJobs.has(observer.jobIdOf(heardAs.username)),
    })
    if (!reading.understood) {
      // The whisper hint, when his code would say nothing: his AI off, no memory greeting and no social reply.
      const s = settings()
      if (!s.hint || admin().llm || !heardAs.silent || reading.reason === "addressed to another bot") return decline(reading.reason)
      if (!claims.hintFree(heardAs.from.name, heardAs.username, wall())) return decline("hintRecently")
      const taken = take(heardAs, undefined, heardAs.username, { moment: "answer.hint", crowd: false })
      if (taken) {
        claims.hintUsed(heardAs.from.name, heardAs.username, wall())
        tally.hints++
      }
      return taken
    }
    tally.understood++
    if (reading.intent === "buff") return buffRequest(heardAs, reading, heardAs.username)
    // Whispered in a fight: a short busy line at once, in its voice (spec 02).
    if (heardAs.fighting) {
      const taken = take(heardAs, undefined, heardAs.username, { moment: "answer.busy", question: questionOf(reading), crowd: false })
      if (taken) tally.busy++
      return taken
    }
    return take(heardAs, reading, heardAs.username, { crowd: false })
  }

  /**
   * A public or party message, decided once by the first bot that hears it.
   * @param {Heard} heardAs
   */
  function decide(heardAs) {
    const s = settings()
    if (heardAs.channel === "public") {
      const at = heardAs.from.at
      if (!at) return decline("noSpeakerCell")
      // Who hears it is found only when the line names a bot or is understood: most public lines are neither (the
      // review of 2b), and the matcher asks for the hearing list only when a bot's name is in the line.
      /** @type {{ bots: any[], players: any[] } | undefined} */
      let found
      const hearers = () => (found ??= observer.around(heardAs.map, at, hearingReach))
      const reading = /** @type {ReturnType<typeof createMatcher>} */ (matcher).understand(heardAs.text, { channel: "public", hearing: () => hearers().bots.map((/** @type {any} */ one) => one.name) })
      if (!reading.understood) return decline(reading.reason)
      const near = hearers()
      const buff = reading.intent === "buff"
      const away = (/** @type {any} */ one) => Math.hypot(one.at.x - at.x, one.at.y - at.y)
      // The crowd: one bot answers, the nearest that is free and not in the middle of a script.
      const crowdOf = () => near.bots.filter((/** @type {any} */ one) => !stage.speaking(one.username)).sort((a, b) => Number(b.free) - Number(a.free) || away(a) - away(b))
      /** @type {any[]} */
      let candidates
      if (reading.addressedTo) candidates = near.bots.filter((/** @type {any} */ one) => one.name === reading.addressedTo)
      else if (reading.you) {
        const close = observer.around(heardAs.map, at, youReach)
        const others = close.players.filter((/** @type {any} */ player) => player.name !== heardAs.from.name).length
        const who = youIs(reading, { channel: "public", near: { bots: close.bots.map((/** @type {any} */ one) => one.name), players: others } })
        candidates = close.bots.filter((/** @type {any} */ one) => one.name === who)
        // A buff request with no one bot meant goes to the crowd, so it is never left to his code.
        if (buff && !candidates.length) candidates = crowdOf()
      } else {
        // The crowd switch doesn't apply to a buff request (the lead's decision on 2b).
        if (!s.crowd && !buff) return decline("crowdOff")
        candidates = crowdOf()
      }
      tally.understood++
      // A buff request is answered "not now" even by a bot in a fight, which is true there.
      if (buff) return buffRequest(heardAs, reading, candidates[0]?.username)
      // In a fight, a public question is left to his code (spec 02).
      candidates = candidates.filter(one => !one.fighting)
      if (!candidates.length) {
        tally.understood--
        return decline("noAnswerer")
      }
      const crowd = !reading.addressedTo && !reading.you
      const rest = candidates.slice(1)
      /** The next bot for a crowd answer whose first bot lost the asker: free now, and measured from where the asker stands now. */
      const next = () => {
        if (heardAs.from.id === undefined) return undefined
        for (let candidate = rest.shift(); candidate; candidate = rest.shift()) {
          if (stage.speaking(candidate.username) || observer.fightingNow(candidate.username) || answeringNow(candidate.username)) continue
          if (!observer.within(candidate.username, heardAs.from.id, hearingReach)) continue
          const cell = observer.cellOfUnit(candidate.username, heardAs.from.id)
          if (!cell) continue
          const fresh = { ...heardAs, from: { ...heardAs.from, at: cell } }
          const built = build(candidate.username, fresh, reading)
          if (built) return { ...built, username: candidate.username, heardAs: fresh }
        }
        return undefined
      }
      return take(heardAs, reading, candidates[0].username, { crowd, next })
    }
    // Party chat: an addressed bot in the party, the one bot when one player is with it, or for a place or a buff,
    // the bot that heard it first.
    const party = heardAs.party
    if (!party) return decline("noParty")
    const reading = /** @type {ReturnType<typeof createMatcher>} */ (matcher).understand(heardAs.text, { channel: "party", hearing: party.bots })
    if (!reading.understood) return decline(reading.reason)
    const who = reading.addressedTo ?? (reading.you ? youIs(reading, { channel: "party", party: { bots: party.bots, players: party.players } }) : heardAs.name)
    // A buff request with no one bot meant is the bot that heard it first: never left to his code.
    if (reading.intent === "buff") {
      tally.understood++
      return buffRequest(heardAs, reading, observer.usernameOf(who ?? heardAs.name))
    }
    const username = who ? observer.usernameOf(who) : undefined
    if (!username) return decline("noAnswerer")
    const self = observer.answerView(username)
    if (!self) return decline("noAnswerer")
    tally.understood++
    return take(heardAs, reading, username, { crowd: false })
  }

  /** Whether the slice listens now: on, not switched off by its faults, holding the files, and loaded. */
  const listening = () => Boolean(settings().on && !switchedOff && held() && matcher && unit)

  /**
   * Runs one of the slice's own jobs, counting a failure on its own fault counter, never Town talk's (the review
   * of 2b). Never throws.
   * @template T
   * @param {string} where
   * @param {() => T} work
   * @param {T} [otherwise]  what a failed job gives back
   * @returns {T | undefined}
   */
  const guarded = (where, work, otherwise) => {
    try {
      return work()
    } catch (error) {
      fault(where, error)
      return otherwise
    }
  }

  return {
    /** Whether the slice listens now; the observer asks before it turns a chat event into data. */
    listening: () => guarded("the switch", listening, false) ?? false,
    /**
     * The observer's ear: whether the slice takes this message. Never throws.
     * @param {Heard} heardAs
     */
    hear(heardAs) {
      if (!listening()) return false
      if (!heardAs.from.name || names.has(heardAs.from.name)) return false
      try {
        // A player's item links (gear links) are read as the words they show.
        if (installed) heardAs = { ...heardAs, text: linksAsWords(heardAs.text, installed) }
        if (heardAs.channel === "whisper") return whispered(heardAs)
        // One decision per message, however many bots heard it: the first takes a pending claim before matching,
        // so a matcher that throws is counted once, and the others read what it decided (spec 02, "Faults").
        const key = heardAs.channel === "public" ? `public|${heardAs.map}|${heardAs.from.name}|${heardAs.text}` : `party|${heardAs.party?.name}|${heardAs.from.name}|${heardAs.text}`
        const { first, claim } = claims.claim(key, wall())
        if (!first) return claim.state === "taken"
        try {
          const taken = decide(heardAs)
          claim.state = taken ? "taken" : "declined"
          return taken
        } catch (error) {
          claim.state = "failed"
          throw error
        }
      } catch (error) {
        fault(`a ${heardAs.channel} message`, error)
        return false
      }
    },
    /** Whether a bot is answering a player now, for the director (spec 02). @param {string} username */
    answering(username) {
      const until = answering.get(username)
      if (until === undefined) return false
      if (until > wall()) return true
      answering.delete(username)
      return false
    },
    /**
     * Gear links: a player's item links in a message as the words they show, with the install's names; the text as it
     * was before the names are read. Never throws. @param {string} text
     */
    wordsOf(text) {
      try {
        return installed ? linksAsWords(text, installed) : text
      } catch (error) {
        fault("reading item links", error)
        return text
      }
    },
    /** Takes the install's tables the layer read. @param {import("./install.mjs").Tables} read */
    install(read) {
      tables = read
      guarded("its install tables", rebuild)
    },
    /**
     * Loads the unit when its files changed; a refused table keeps the last good unit (spec 02, "Content"). The
     * files' stamp is kept only once a load has gone through, so a failed one is tried again. Never throws.
     */
    async load() {
      try {
        const now = await unitStamp(dir)
        if (now === stamp) return
        const loaded = await loadUnderstandContent(dir, { voices: voiceNames })
        for (const problem of loaded.errors.slice(0, 5)) tell(`Being understood: ${problem.file}: ${problem.where}: ${problem.message}`)
        if (!loaded.tables && unit?.tables) {
          tell("Being understood: its tables were refused, so the last good ones stay")
          unit = { ...loaded, tables: unit.tables }
        } else unit = loaded
        rebuild()
        stamp = now
      } catch (error) {
        fault("loading its content", error)
      }
    },
    /** Forgets what is past its time: every 10 seconds. */
    prune() {
      guarded("pruning", () => {
        const now = wall()
        claims.prune(now)
        for (const [username, until] of answering) if (until <= now) answering.delete(username)
      })
    },
    /** The settings changed: the host changing the switch after the slice switched itself off is the sign to try again. */
    settingsChanged() {
      guarded("its settings", () => {
        if (switchedOff && settings().on !== switchedOff.on) {
          switchedOff = undefined
          recent = []
        }
      })
    },
    /** What live.json and the admin page show; on a failure, the counts it could still read. */
    status() {
      return guarded("its status", status, /** @type {any} */ ({ mode: "unknown", errors: { ...errors, recent: recent.length } }))
    },
    /** Counts an error as the slice's own entry points do. */
    fault,
    /** Ends the lines still waiting to be said: the layer is stopping. */
    stop() {
      for (const cancel of timers) cancel()
      timers.clear()
    },
  }

  /** What live.json and the admin page show. */
  function status() {
    const s = settings()
    const cards = unit ? [...unit.cards.values()] : []
    return {
      mode: switchedOff ? "switchedOff" : s.on ? "on" : "off",
      switchedOff: switchedOff ? { at: switchedOff.at, reason: switchedOff.reason } : null,
      content: {
        cards: cards.length, reviewed: cards.filter(card => card.reviewed && !card.retired).length, tables: Boolean(unit?.tables), matcher: Boolean(matcher),
        refused: unit?.refused ?? [], errors: (unit?.errors ?? []).slice(0, 20).map(problem => `${problem.file}: ${problem.where}: ${problem.message}`),
        coverage: (unit?.coverage ?? []).map(problem => `${problem.where}: ${problem.message}`), names: nameProblems.slice(0, 20).map(problem => `${problem.where}: ${problem.message}`),
      },
      tally: structuredClone(tally), errors: { ...errors, recent: recent.length }, claims: claims.sizes(), answering: answering.size,
    }
  }
}
