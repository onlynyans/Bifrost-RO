// @ts-check
// Atelier (spec 02, "Being noticed", phase 2f): Being noticed in the bot process. Bots in a town react to what a
// player does near them or to them: thanks for a buff or a heal, a word when a player levels up or advances to a new
// class beside them, and an emote (or a short line) back for an emote aimed at them. Every two seconds its pass asks
// the observer to keep one listener on each bot within 14 cells of a player on a town map with a fact sheet, and none
// anywhere else; with the switch off it takes every listener away and does nothing more. The listeners hand over
// five event types as plain data (observe.mjs `Noticed`); the rules are react.mjs's, the limits limits.mjs's.
//
// One event is decided once, however many bots saw it (a claim per event); one bot reacts with a line, and up to
// two others may answer with an emote only. A player hears at most one noticing line every 2 minutes from every bot
// together, so blessing the whole plaza gets one thanks and some emotes. Nothing is given back but words and emotes:
// a buff in return would have to go through the owner's private casting (the spec's note of 2026-12-17). A bot that
// is busy (spec 01), fighting, casting (his `buffOrders`), speaking in Town talk or answering never reacts.
//
// It speaks through a performer of its own and keeps its own fault counter (20 in 10 minutes switch Being noticed
// off, never Town talk or Being understood), and loads its own content (notice/content.mjs). Its lines are recorded
// in the talk record as kind `notice`, with the player's name taken out. It must not reach into bots.
import { listenerOf } from "../understand/index.mjs"
import { chooseAnswer } from "../understand/answer.mjs"
import { voiceNames } from "../understand/schema.mjs"
import { loadNoticeContent, noticeDir, noticeStamp } from "./content.mjs"
import { caps, createLimits } from "./limits.mjs"
import { aimedAt, emoteReply, isAdvance, isFightMap, isPlayer, kyrieSkill, levelReach, thanksFor } from "./react.mjs"

/** The slice switches itself off after this many errors within this long. */
export const faultLimit = 20
export const faultWindow = 10 * 60000
/** Bots within this many cells of a player on a town map carry a listener (spec 02, "Listening without a cost"). */
export const listenReach = 14
/** A reacting bot is not free for the director until this long after it reacted, ms (spec 02). */
export const reactingFor = 5000
/** At most this many other bots answer one event with an emote, and each does so half the time. */
export const othersMost = 2
/** How long after the event a bot reacts, ms: from the first to the last, as a player would. */
export const delayLeast = 900
export const delayMost = 2200
/** Between the messages of one reaction, ms, as Town talk spaces a thought's messages. */
export const messageGap = 1400
/** The record of each player's last class is kept this long after it was last seen, ms. */
const jobKeptFor = 60 * 60000
/** Sitting together (phase 2g): a player sitting this close to a bot, cells; the sitting lasts this long at most, ms. */
export const sitReach = 2
export const sitMost = 3 * 60000
/** A sitting ends when the player is this far away, cells, or out of the bot's sight. */
export const sitLeave = 3
/** The hold that keeps a seated bot in its place, renewed by the pass when less than `holdRenewAt` is left, ms. */
export const sitHold = 12000
export const holdRenewAt = 4000
/** How often a bot that sits down says something as it does, by chance. */
export const sitLineShare = 0.5

/**
 * @typedef {import("../observe.mjs").Noticed} Noticed
 * @typedef {import("../observe.mjs").SeenUnit} SeenUnit
 * @typedef {object} Deps
 * @property {any} observer  the layer's observer (observe.mjs)
 * @property {ReturnType<typeof import("../perform.mjs").createPerformer>} performer  the slice's own, whose faults are counted here
 * @property {{ speaking(username: string): boolean }} stage
 * @property {{ note(line: import("../log.mjs").Line): void }} talk
 * @property {{ heardAt(listener: string, card: string): number | undefined, record(listener: string, card: string, now: number): void }} heard
 * @property {() => import("./settings.mjs").Noticed} settings
 * @property {() => boolean} playUnreviewed  whether cards nobody has checked may play (Being understood's setting, shared)
 * @property {() => number} window  the no-repeat window, ms (Town talk's setting)
 * @property {() => boolean} held  whether this process holds the society's files
 * @property {() => ReadonlySet<string>} towns  the town maps with a fact sheet
 * @property {() => number} hearing  how far public chat is heard, cells (Town talk's, from the game server's area_size)
 * @property {(username: string) => boolean} answering  whether a bot is answering a player for Being understood
 * @property {() => number} wall
 * @property {() => number} playNow
 * @property {() => number} [random]
 * @property {(work: () => void, ms: number) => (() => void)} schedule  runs work later, caught by the caller
 * @property {(message: string) => void} tell  one line to the host's log
 * @property {string} [contentDir]
 */

/** @param {Deps} deps */
export function createNoticing(deps) {
  const { observer, performer, stage, talk, heard, settings, held, wall, playNow, schedule, tell } = deps
  const random = deps.random ?? Math.random
  const dir = deps.contentDir ?? noticeDir
  const limits = createLimits()

  /** @type {import("./content.mjs").NoticeUnit | undefined} */
  let unit
  let stamp = ""
  /** The install's job names. @type {ReadonlyMap<number, string>} */
  let jobNames = new Map()
  /** The last `cast` of a skill on a bot, by `bot account|skill`: Kyrie's caster. @type {Map<string, { unit: SeenUnit, at: number, duration: number }>} */
  const casts = new Map()
  /** Each player's last class as the fork saw it, by unit id: his `units` keep only an `entity` packet's. @type {Map<number, { job: number, at: number }>} */
  const lastJob = new Map()

  // Faults: the slice's own count, which can switch Being noticed off and nothing else.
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
    cancelAll()
    tell(`Being noticed switched itself off after ${switchedOff.reason}. Change its switch in the settings to try again.`)
  }

  /** Bots reacting, until when (wall clock). @type {Map<string, number>} */
  const reacting = new Map()
  /** Timers of reactions still to come, so a stop or a switch going off can end them. @type {Set<() => void>} */
  const timers = new Set()
  /** Ends every reaction still to come. */
  function cancelAll() {
    for (const cancel of timers) cancel()
    timers.clear()
  }
  const tally = {
    /** Events kept by the listeners, by type. @type {Record<string, number>} */
    seen: {},
    lines: 0, emotes: 0, lost: 0,
    /** Reactions held back, by reason. @type {Record<string, number>} */
    held: {},
    /** Lines said, by moment. @type {Record<string, number>} */
    moments: {},
  }
  let listeners = 0
  /** @param {string} why */
  const hold = why => {
    tally.held[why] = (tally.held[why] ?? 0) + 1
  }

  /** Whether the slice works now: on, not switched off by its faults, holding the files, and loaded. */
  const working = () => Boolean(settings().on && !switchedOff && held() && unit?.tables)
  /** Whether a bot on this map may notice anything: a town with a fact sheet, never a castle, battleground or PvP map. @param {string | undefined} map */
  const noticingMap = map => Boolean(map && deps.towns().has(map) && !isFightMap(map))

  /**
   * Bots sitting with a player (phase 2g), by username: the player, the map, when it began, whether the fork sat the
   * bot down (only then does it stand it up), and when its hold ends.
   * @type {Map<string, { player: SeenUnit, map: string, since: number, sat: boolean, holdUntil: number }>}
   */
  const sittings = new Map()
  /** Why sittings ended, and how many began. */
  const sittingTally = { began: 0, /** @type {Record<string, number>} */ ended: {} }

  /**
   * Why a bot may not react now, or undefined when it may (its plain view from the listener or the observer).
   * @param {{ username: string, busy?: boolean, fighting?: boolean, casting?: boolean }} one
   */
  function free(one) {
    if (one.busy) return "busy"
    if (one.fighting) return "fighting"
    if (one.casting) return "casting"
    if (stage.speaking(one.username)) return "speaking"
    if (deps.answering(one.username) || (reacting.get(one.username) ?? 0) > wall() || sittings.has(one.username)) return "answering"
    return undefined
  }

  /**
   * A line for a moment, chosen and filled in the bot's voice, or undefined when none fits.
   * @param {string} username
   * @param {string} moment
   * @param {Record<string, string | boolean | undefined>} facts
   * @param {Record<string, string | null | undefined>} slots
   * @param {string} player
   */
  function lineFor(username, moment, facts, slots, player) {
    if (!unit) return undefined
    return chooseAnswer(unit.byMoment, {
      moment, facts, slots, voices: observer.voicesOf(username), listener: listenerOf(player), heard, now: playNow(), window: deps.window(),
      playUnreviewed: deps.playUnreviewed(), random,
    })
  }

  /**
   * Acts after a short delay: the bot faces the player, then shows its emote and says its line, if it is still
   * there, on the same town map, and still free. Every limit was taken when the reaction was decided, so a reaction
   * lost here stays spent.
   * @param {string} username
   * @param {SeenUnit} player
   * @param {string} map  where it was decided
   * @param {{ emote?: string, line?: NonNullable<ReturnType<typeof chooseAnswer>>, moment?: string }} what
   */
  function act(username, player, map, what) {
    const delay = delayLeast + Math.floor(random() * (delayMost - delayLeast))
    reacting.set(username, wall() + delay + reactingFor + (what.line ? what.line.messages.length * messageGap : 0))
    /** @param {number} index */
    const step = index => {
      let cancel = () => {}
      cancel = schedule(() => {
        timers.delete(cancel)
        // Switched off, or the lock lost, since it was decided: nothing more is said.
        if (!working()) {
          tally.lost++
          hold("notWorking")
          return
        }
        const here = observer.stand(username, wall())
        if (!here || !here.at) {
          tally.lost++
          return
        }
        if (here.map !== map || !noticingMap(here.map)) {
          tally.lost++
          hold("leftTown")
          return
        }
        // What may have changed since it was decided: a fight, a Town talk exchange, an answer to a player.
        const busy = here.busy ? "busy" : observer.fightingNow(username) ? "fighting" : stage.speaking(username) ? "speaking" : deps.answering(username) ? "answering" : undefined
        if (busy) {
          tally.lost++
          hold(`${busy}Later`)
          return
        }
        // The player must still be within hearing: a buff reaches 9 cells, and a bot or a player may have walked on.
        if (index === 0 && !observer.within(username, player.id, deps.hearing())) {
          tally.lost++
          hold("outOfHearing")
          return
        }
        if (index === 0) {
          if (player.at) performer.face(username, player.at)
          if (what.emote && performer.emote(username, what.emote)) tally.emotes++
        }
        const line = what.line
        if (!line) return
        const text = line.messages[index]
        if (!performer.say(username, text)) {
          tally.lost++
          return
        }
        tally.lines++
        if (index === 0) {
          tally.moments[what.moment ?? ""] = (tally.moments[what.moment ?? ""] ?? 0) + 1
          heard.record(listenerOf(player.name), line.card.id, playNow())
        }
        talk.note({
          at: wall(), play: playNow(), map: here.map, x: here.at.x, y: here.at.y, username, name: here.name ?? username, kind: "notice",
          moment: what.moment, card: line.card.id, part: line.messages.length > 1 ? index : undefined,
          // The bot's own line, with the player's name taken out: no player's name is kept (spec 02, rule 8).
          text: text.split(player.name).join("a player"), heard: 1,
        })
        reacting.set(username, wall() + (line.messages.length - index - 1) * messageGap + reactingFor)
        if (index + 1 < line.messages.length) step(index + 1)
      }, index === 0 ? delay : messageGap)
      timers.add(cancel)
    }
    step(0)
  }

  /**
   * One bot's reaction to a player: a line (with `withLine`, an emote shown with it) when the limits allow it, or
   * the emote `alone` when only a line is held back. Any reaction spends the bot's emote limit for that player too,
   * so a bot never answers twice in a row. The limits are taken here, when it is decided.
   * @param {string} username
   * @param {SeenUnit} player
   * @param {string} map
   * @param {{ kind: import("./limits.mjs").Kind, moment?: string, facts?: Record<string, string | boolean | undefined>, slots?: Record<string, string | null | undefined>, withLine?: string, alone?: string }} how
   * @returns {boolean} whether it reacts
   */
  function react(username, player, map, how) {
    const now = wall()
    if (!limits.pairFree(how.kind, username, player.name, now)) {
      hold(`${how.kind}Pair`)
      return false
    }
    const lineFree = limits.lineFree(player.name, now)
    const line = how.moment && lineFree ? lineFor(username, how.moment, how.facts ?? {}, { asker: player.name, ...how.slots }, player.name) : undefined
    if (how.moment && !line) hold(lineFree ? "noLine" : "playerLine")
    if (line) {
      limits.lineUsed(player.name, now)
      limits.pairUsed(how.kind, username, player.name, now)
      limits.pairUsed("emote", username, player.name, now)
      act(username, player, map, { line, moment: how.moment, emote: how.withLine })
      return true
    }
    if (!how.alone) return false
    if (!limits.pairFree("emote", username, player.name, now)) {
      hold("emotePair")
      return false
    }
    limits.pairUsed("emote", username, player.name, now)
    act(username, player, map, { emote: how.alone })
    return true
  }

  /**
   * Up to two other bots near the player answer with an emote alone, each half the time, within their own limits.
   * @param {string} map
   * @param {SeenUnit} player
   * @param {readonly any[]} near  the free bots near the player, nearest first
   * @param {string | undefined} first  the bot that said the line, if one did
   * @param {string} emote
   */
  function others(map, player, near, first, emote) {
    let given = 0
    for (const one of near) {
      if (given >= othersMost) break
      if (one.username === first || random() >= 0.5) continue
      const now = wall()
      if (!limits.pairFree("emote", one.username, player.name, now)) continue
      limits.pairUsed("emote", one.username, player.name, now)
      act(one.username, player, map, { emote })
      given++
    }
  }

  /** A buff or a heal on the bot (spec 02, reaction 1). @param {Noticed} seen */
  function onEffect(seen) {
    const key = `${seen.noticer.accountId}|${seen.skill}`
    const cast = casts.get(key)
    // A cast record is used once: the effect it led to consumes it, whether it is thanked or not.
    if (seen.skill === kyrieSkill && seen.self) casts.delete(key)
    const thanks = thanksFor(seen, cast)
    if (!thanks) return
    const player = thanks.player
    if (limits.inBurst(seen.noticer.username, player.name, seen.at)) return hold("burst")
    const busy = free(seen.noticer)
    if (busy) return hold(busy)
    react(seen.noticer.username, player, seen.noticer.map, {
      kind: "thanks", moment: "notice.thanks", facts: { "notice.got": thanks.heal ? "heal" : "buff" }, slots: { "buff.name": thanks.name },
      withLine: random() < 0.4 ? "thanks" : undefined, alone: "thanks",
    })
  }

  /**
   * A level up or a class change beside bots (spec 02, reaction 2): the nearest free bot within 5 cells whose limits
   * allow a line says it, and up to two others may emote. When no bot may say it (the player heard a noticing line in
   * the last 2 minutes, or every bot near has its gap for this player), the emotes still come: one congratulation,
   * then emotes.
   * @param {Noticed} seen
   * @param {"level" | "job"} kind
   * @param {{ facts: Record<string, string>, slots: Record<string, string | undefined> }} fill
   */
  function onAdvance(seen, kind, fill) {
    const player = /** @type {SeenUnit} */ (seen.unit)
    const at = player.at
    if (!at) return hold("noCell")
    const near = observer.around(seen.noticer.map, at, levelReach).bots
      .filter((/** @type {any} */ one) => !free(one))
      .sort((/** @type {any} */ a, /** @type {any} */ b) => Number(b.free) - Number(a.free) || Math.hypot(a.at.x - at.x, a.at.y - at.y) - Math.hypot(b.at.x - at.x, b.at.y - at.y))
    if (!near.length) return hold("nobodyFree")
    const now = wall()
    const map = seen.noticer.map
    const first = limits.lineFree(player.name, now) ? near.find((/** @type {any} */ one) => limits.pairFree(kind, one.username, player.name, now)) : undefined
    const moment = kind === "level" ? "notice.level" : "notice.job"
    if (first && react(first.username, player, map, { kind, moment, facts: fill.facts, slots: fill.slots, alone: "ok" })) return others(map, player, near, first.username, "ok")
    hold(first ? "noLine" : limits.lineFree(player.name, now) ? `${kind}Pair` : "playerLine")
    others(map, player, near, undefined, "ok")
  }

  /** A player's emote, answered only by the bot it is aimed at (spec 02, reaction 4). @param {Noticed} seen */
  function onEmote(seen) {
    const player = /** @type {SeenUnit} */ (seen.unit)
    // Every bot in view sees the emote: it is counted towards a burst once, whichever bot it is aimed at.
    const bursting = limits.emoteSeen(player.name, `${player.id}|${seen.emote}|${Math.floor(seen.at / 1000)}`, seen.at)
    // The listener builds `others` only for a player close enough and facing this bot (observe.mjs): every other bot
    // that saw the emote stops here.
    if (!seen.others || !aimedAt(player, seen.noticer.at, seen.others)) return
    // Two bots the same distance away in the same direction would both pass: one answers.
    if (!limits.claim(`emote|${player.id}|${seen.emote}|${Math.floor(seen.at / 1000)}`, seen.at)) return
    if (bursting) return hold("emoteBurst")
    const tables = unit?.tables
    if (!tables) return
    const reply = emoteReply(seen.emote, tables.emotes)
    if (!reply) return hold("emoteUnanswered")
    const busy = free(seen.noticer)
    if (busy) return hold(busy)
    react(seen.noticer.username, player, seen.noticer.map, {
      kind: "emote", moment: reply.line ? "notice.emote" : undefined, facts: reply.line ? { "notice.emote": reply.line } : {}, alone: reply.back,
    })
  }

  /**
   * Ends a sitting: the fork stands the bot up if it sat it down, it is still seated, and its rest goal isn't keeping
   * it seated (spec 02, reaction 3); and it lets go of its hold.
   * @param {string} username
   * @param {string} reason
   * @param {{ sitting: boolean, resting: boolean } | undefined} [view]  the bot as the pass saw it, when it did
   */
  function endSitting(username, reason, view) {
    const sitting = sittings.get(username)
    if (!sitting) return
    sittings.delete(username)
    sittingTally.ended[reason] = (sittingTally.ended[reason] ?? 0) + 1
    // The ends that come without the pass's view (the player stood, a switch, the layer stopping) look now, so a bot
    // whose rest goal keeps it seated is left seated. A bot the fork sat down is stood up on any other end, whether or
    // not the server has told it yet that it sat: a stand that comes too early is harmless, a missing one is not.
    const now = view ?? observer.sittingView(username, sitting.player.id)
    if (sitting.sat && reason !== "botStood" && !now?.resting) performer.sit(username, false)
    performer.release(username)
  }

  /**
   * A player sat down or stood up (spec 02, reaction 3, phase 2g). Sitting within 2 cells of a settled bot that is
   * the nearest bot to them: a bot already sitting says a line; a standing one sits down beside them, sometimes with
   * a line, and stays while they do, 3 minutes at most. Standing up ends a sitting with that player. A town Priest
   * (his buffer routine) is left out entirely: it keeps buffing (the lead's decision, 2026-12-17), and its queue of
   * buffs is empty for a second or two after each step, so "casting" alone can't keep it out. A sitter is sat by
   * nobody but itself: between its walk and its own sitting it waits in a pause and then a seated loop that never
   * checks the hold (his `#soloTick`), so a sitter already seated only gets a word.
   * @param {Noticed} seen
   */
  function onPosture(seen) {
    const player = /** @type {SeenUnit} */ (seen.unit)
    if (!seen.sitting) {
      for (const [username, sitting] of [...sittings]) if (sitting.player.id === player.id) endSitting(username, "playerStood")
      return
    }
    if (!settings().sitting) return
    if (!limits.claim(`sit|${player.id}|${Math.floor(seen.at / 1000)}`, seen.at)) return
    if ([...sittings.values()].some(sitting => sitting.player.id === player.id)) return
    const at = player.at
    if (!at) return hold("noCell")
    // The nearest bot to the player, whoever it is: a nearer bot that can't react means nobody does.
    const nearest = observer.around(seen.noticer.map, at, sitReach).bots
      .sort((/** @type {any} */ a, /** @type {any} */ b) => Math.hypot(a.at.x - at.x, a.at.y - at.y) - Math.hypot(b.at.x - at.x, b.at.y - at.y))[0]
    if (!nearest) return
    const busy = nearest.role === "buffer" ? "buffer" : free(nearest)
      ?? (!nearest.settled ? "unsettled" : nearest.sitting ? undefined : nearest.role === "sitter" ? "sitter" : !nearest.free ? "walking" : undefined)
    if (busy) return hold(`sit ${busy}`)
    const now = wall()
    if (!limits.pairFree("sit", nearest.username, player.name, now)) return hold("sitPair")
    const map = seen.noticer.map
    if (nearest.sitting) {
      // Sitting already (a sitter on its bench, a bot resting): a word, and nothing to undo afterwards.
      react(nearest.username, player, map, { kind: "sit", moment: "notice.sit", facts: { "notice.sit": "already" } })
      return
    }
    limits.pairUsed("sit", nearest.username, player.name, now)
    limits.pairUsed("emote", nearest.username, player.name, now)
    const line = random() < sitLineShare && limits.lineFree(player.name, now) ? lineFor(nearest.username, "notice.sit", { "notice.sit": "joins" }, { asker: player.name }, player.name) : undefined
    if (line) limits.lineUsed(player.name, now)
    sittings.set(nearest.username, { player, map, since: now, sat: true, holdUntil: now + sitHold })
    sittingTally.began++
    // It turns to the player and sits at once, held in place; the line comes after, as a person sits and then speaks.
    performer.face(nearest.username, at)
    performer.sit(nearest.username, true)
    performer.hold(nearest.username, sitHold)
    if (line) act(nearest.username, player, map, { line, moment: "notice.sit" })
  }

  /**
   * Every pass: each sitting checked, and its hold renewed. It ends when the player stands or leaves, after 3
   * minutes, when the bot is taken by something else (an errand, a fight, a party, signing out), when it leaves the
   * town, or when the bot isn't seated any more.
   */
  function keepSittings() {
    const now = wall()
    for (const [username, sitting] of [...sittings]) {
      const view = observer.sittingView(username, sitting.player.id)
      const reason = !view ? "botGone"
        : view.map !== sitting.map || !noticingMap(view.map) ? "leftTown"
          : view.busy ? "busy" : view.fighting ? "fighting"
            : !view.sitting && now - sitting.since > 3000 ? "botStood"
              : !view.player ? "playerLeft"
                : !view.player.sitting ? "playerStood"
                  : view.at && Math.hypot(view.player.at.x - view.at.x, view.player.at.y - view.at.y) > sitLeave ? "playerLeft"
                    : now - sitting.since >= sitMost ? "cap" : undefined
      if (reason) {
        endSitting(username, reason, view)
        continue
      }
      if (sitting.holdUntil - now < holdRenewAt) {
        performer.hold(username, sitHold)
        sitting.holdUntil = now + sitHold
      }
    }
  }

  /** Ends every sitting: the slice stops working or the layer stops. @param {string} reason */
  function endAllSittings(reason) {
    for (const username of [...sittings.keys()]) endSitting(username, reason)
  }

  /** One event a listener kept. @param {Noticed} seen */
  function hear(seen) {
    if (!working()) return
    // A bot that left town between the pass and this event notices nothing (a castle, a battleground, a field).
    if (!noticingMap(seen.noticer.map)) return
    tally.seen[seen.type] = (tally.seen[seen.type] ?? 0) + 1
    switch (seen.type) {
      case "cast": {
        if (seen.skill === undefined) return
        const key = `${seen.noticer.accountId}|${seen.skill}`
        // A cast by the bot itself (its own Kyrie) is never a player's: it clears what a player's earlier cast left.
        if (seen.self || !seen.unit) casts.delete(key)
        else casts.set(key, { unit: seen.unit, at: seen.at, duration: seen.duration ?? 0 })
        return
      }
      case "castCancel":
        // A cast that was broken never lands: its record goes, so a later effect is not credited to it.
        for (const [key, cast] of casts) if (cast.unit.id === seen.unit?.id) casts.delete(key)
        return
      case "skillEffect":
        return onEffect(seen)
      case "levelUp": {
        const player = seen.unit
        if (!isPlayer(player)) return
        // Every bot in view sees it: the first decides for all, a bot in a party with the player too (see "look").
        if (!limits.claim(`level|${player?.id}|${seen.jobLevel ? "job" : "base"}|${Math.floor(seen.at / 1000)}`, seen.at)) return
        return onAdvance(seen, "level", { facts: { "notice.level": seen.jobLevel ? "job" : "base" }, slots: {} })
      }
      case "look": {
        const player = /** @type {SeenUnit} */ (seen.unit)
        if (seen.value === undefined || !limits.claim(`look|${player.id}|${seen.value}`, seen.at)) return
        const from = lastJob.get(player.id)?.job ?? player.job
        lastJob.delete(player.id)
        lastJob.set(player.id, { job: seen.value, at: seen.at })
        // Whether the bot that saw it first is in a party with the player doesn't matter: the bot chosen to react
        // never is (a bot in a party is busy), so a party member seeing it first must not silence the others.
        if (!unit?.tables || !isAdvance(from, seen.value, unit.tables.advances)) return hold("notAdvance")
        const name = jobNames.get(seen.value)
        if (!name) return hold("noJobName")
        return onAdvance(seen, "job", { facts: {}, slots: { job: name } })
      }
      case "emote":
        return onEmote(seen)
      case "posture":
        return onPosture(seen)
    }
  }

  /**
   * Runs one of the slice's own jobs, counting a failure on its own fault counter. Never throws.
   * @template T
   * @param {string} where
   * @param {() => T} work
   * @param {T} [otherwise]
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
    /**
     * The pass, every 2 seconds: listeners on the bots near players in town while the slice works, none otherwise.
     * Never throws.
     */
    look() {
      guarded("its pass", () => {
        if (!working()) {
          // Switched off or the lock lost: every listener goes, and so does every reaction still to come; a bot
          // sitting with a player stands up.
          cancelAll()
          endAllSittings("notWorking")
          listeners = observer.ears(undefined, listenReach, hear, fault)
          return
        }
        if (!settings().sitting) endAllSittings("sittingOff")
        keepSittings()
        const towns = deps.towns()
        listeners = observer.ears((/** @type {string} */ map) => towns.has(map), listenReach, (/** @type {Noticed} */ seen) => guarded("an event", () => hear(seen)), fault)
      })
    },
    /** Whether a bot is reacting to a player now, for the director. @param {string} username */
    reacting(username) {
      if (sittings.has(username)) return true
      const until = reacting.get(username)
      if (until === undefined) return false
      if (until > wall()) return true
      reacting.delete(username)
      return false
    },
    /** Takes the install's job names. @param {{ jobs: ReadonlyMap<number, string> }} tables */
    install(tables) {
      guarded("its install tables", () => {
        jobNames = tables.jobs
      })
    },
    /** Loads the content when its files changed; a refused table keeps the last good tables. Never throws. */
    async load() {
      try {
        const now = await noticeStamp(dir)
        if (now === stamp) return
        const loaded = await loadNoticeContent(dir, { voices: voiceNames })
        for (const problem of loaded.errors.slice(0, 5)) tell(`Being noticed: ${problem.file}: ${problem.where}: ${problem.message}`)
        if (!loaded.tables && unit?.tables) {
          tell("Being noticed: its tables were refused, so the last good ones stay")
          unit = { ...loaded, tables: unit.tables }
        } else unit = loaded
        stamp = now
      } catch (error) {
        fault("loading its content", error)
      }
    },
    /** Forgets what is past its time: every 10 seconds. */
    prune() {
      guarded("pruning", () => {
        const now = wall()
        limits.prune(now)
        for (const [username, until] of reacting) if (until <= now) reacting.delete(username)
        for (const [key, cast] of casts) if (now - cast.at > 30000) casts.delete(key)
        for (const [id, kept] of lastJob) if (now - kept.at > jobKeptFor) lastJob.delete(id)
        while (lastJob.size > 5000) lastJob.delete(/** @type {number} */ (lastJob.keys().next().value))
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
    /** What live.json and the admin page show. */
    status() {
      return guarded("its status", status, /** @type {any} */ ({ mode: "unknown", errors: { ...errors, recent: recent.length } }))
    },
    /** One event, as a listener hands it over: for tests. */
    hear: (/** @type {Noticed} */ seen) => guarded("an event", () => hear(seen)),
    /** Counts an error as the slice's own entry points do. */
    fault,
    /** Ends the reactions still to come and takes every listener away: the layer is stopping. */
    stop() {
      cancelAll()
      guarded("stopping", () => endAllSittings("stopped"))
      guarded("stopping", () => void observer.ears(undefined, listenReach, hear, fault))
      listeners = 0
    },
  }

  /** What live.json and the admin page show. */
  function status() {
    const s = settings()
    const cards = unit ? [...unit.cards.values()] : []
    return {
      mode: switchedOff ? "switchedOff" : s.on ? "on" : "off",
      switchedOff: switchedOff ? { at: switchedOff.at, reason: switchedOff.reason } : null,
      listeners, cost: observer.earCost(),
      content: {
        cards: cards.length, reviewed: cards.filter(card => card.reviewed && !card.retired).length, tables: Boolean(unit?.tables),
        refused: unit?.refused ?? [], errors: (unit?.errors ?? []).slice(0, 20).map(problem => `${problem.file}: ${problem.where}: ${problem.message}`),
        coverage: (unit?.coverage ?? []).map(problem => `${problem.where}: ${problem.message}`),
      },
      tally: structuredClone(tally), errors: { ...errors, recent: recent.length }, limits: limits.sizes(), reacting: reacting.size,
      sittings: { now: sittings.size, began: sittingTally.began, ended: { ...sittingTally.ended } },
    }
  }
}

export { caps }
