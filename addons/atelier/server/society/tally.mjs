// @ts-check
// Atelier (spec 07, "Kills", phase A2): the kill judgement. For each monster bots on a hunting
// ground fight, it keeps who hit it and for how much, by side and by person, and when it dies it judges, by the
// spec's rules and nothing looser, who took the last hit, who did the most, whether the kill was taken from a side
// that did the work, and whether the count can be trusted at all (`partial`). These records drive lines that blame
// real players, so every rule leans toward no claim: an unclear or partial record names nobody.
//
// What phase A1 measured on the game server, which the rules rest on (road-a1-measurements.md): a hit is sent to the
// target's area, so the bot that first fights a monster (its witness) sees every hit on it while it stays near; a
// ground spell hits under its unit's id; a monster's HP comes in `health` packets to those that hurt it and in
// `entity` once hurt; slaves die with their master without a hit; the MVP banner comes about 250 ms before the
// boss's death; the last hit earns the quest kill and the kill event, never experience or loot, which follow damage.
//
// It takes plain values from the witness and gives plain records to `emit`; it must not reach into bots, read files
// or write them. Times are the wall clock (ms); records carry play time from `play`.
import { recordVersion } from "./events.mjs"

/** A fight nobody has touched for this long is forgotten, ms (the registry drops a monster after a minute unseen). */
export const fightUnseen = 60000
/** The last hit must land within this long before the death (its packet time plus `attackMotion`), ms. */
export const lastHitWithin = 1000
/** A landing this much after the death packet is still before it: the server applies damage, then sends the death. */
export const landSlack = 300
/** No other side's damaging hit may land within this long before the last hit, ms. */
export const othersQuietFor = 1500
/** The side that did the work must have hit within this long before the death for a kill to count as taken, ms. */
export const workRecentFor = 5000
/** The most damage must be at least this many times the next, or it is unclear. */
export const topMargin = 1.25
/**
 * How far a hit's landing time (its packet time plus `attackMotion`) may be off the server's, ms: an HP packet counts
 * the hits that landed by its own time plus this. The HP packet comes when damage lands, which is `attackMotion` after
 * the attack packet that a bot counted it by (measured in the test world, A2).
 */
export const landSlack2 = 200
/** An HP packet is checked against the hits this long after it came, so a hit counted through another bot's connection is in, ms. */
export const settleHp = 1000
/** `partial` when HP falls this share of its maximum faster than the counted hits. */
export const missedShare = 0.05
/** `partial` when `other` dealt more than this share of the counted damage, or the monster's heals came to more than this share of its maximum. */
export const otherShare = 0.1
/** A contested fight: two sides, neither `other`, each with at least this share. */
export const contestedShare = 0.05
/** A taken kill: the side that did the work has at least this share, the one that took it under the next. */
export const workShare = 0.5
export const takerShare = 0.2
/** The MVP banner counts for a boss that dies within this long after it, ms (measured: about 250 ms). */
export const bannerWithin = 10000
/** At most this many kill records an hour; past it, kills naming a player and bosses still go, bots' alone don't. */
export const killsAnHour = 2000

/**
 * @typedef {import("./registry.mjs").Person} Person
 * @typedef {import("./registry.mjs").Side} Side
 * @typedef {{ kind: "person", person: Person, side: Side, sideKey: string, personKey: string } | { kind: "other" }} Source  who a hit came from
 * @typedef {{ sourceKey: string, sideKey: string, damage: number, at: number, land: number }} Hit
 * @typedef {object} Fight
 * @property {string} map
 * @property {number} unit
 * @property {number | undefined} witness  the account id of the bot that counts others' hits
 * @property {Set<string>} why  the reasons it is partial
 * @property {number | undefined} maxHp
 * @property {{ hp: number, wall: number, checked: boolean, first: boolean }[]} hpLog  the latest HP packets, when they came, and whether they were checked
 * @property {{ amount: number, wall: number }[]} healLog
 * @property {string[]} lostWhy  why the witness changed, for the status file
 * @property {number | undefined} fullFrom  when it was last seen at full HP before the fight, if it was
 * @property {number} counted  all damage counted
 * @property {number} heals
 * @property {Hit[]} hits  every counted hit, in the order counted
 * @property {Map<string, Source>} sources  each person by their key, as last seen
 * @property {Map<string, Side>} sides  each side by its key: a person whose side changed in the fight keeps both
 * @property {number} touched
 */

/**
 * @param {object} deps
 * @param {(job: number) => boolean} deps.isBoss  an MVP by its job alone
 * @param {(map: string, unit: number) => { mob: number, unit: number, seen: number } | undefined} deps.monsterRef  the registry's name for it
 * @param {(accountId: number) => Person | undefined} deps.personOf
 * @param {(record: import("./events.mjs").EventRecord) => void} deps.emit
 * @param {() => string} deps.newId
 * @param {(accountId: number) => boolean} deps.countsOwn  whether a bot with a listener of its own counts its hits itself
 * @param {(map: string, unit: number) => { hp: number | undefined, maxHp: number | undefined, unhurtAt?: number } | undefined} [deps.knownHp]  what the registry knew of its HP before the fight
 */
export function createTally({ isBoss, monsterRef, personOf, emit, newId, countsOwn, knownHp = () => undefined }) {
  /**
   * Fights by the monster's id. rAthena gives every monster its id from one counter for the whole map server and skips
   * ids still in use (`npc_get_new_npc_id`, mob.cpp:469, npc.cpp:73-85), so the id alone names a live monster; the map is
   * checked as well. Every bot near a monster looks its fight up on each hit, departure and death it sees, so the key
   * is the number, not a string built each time.
   * @type {Map<number, Fight>}
   */
  const fights = new Map()
  /** Banners by map: the winner and when. @type {Map<string, { winner: number, at: number }[]>} */
  const banners = new Map()
  const tally = { fights: 0, kills: 0, plain: 0, bosses: 0, contested: 0, taken: 0, partial: 0, capped: 0, hits: 0 }
  /** The last few judgements, plainly, for the record's status file: what was counted and why it came out as it did. @type {object[]} */
  const latest = []
  let hourStart = 0
  let hourCount = 0

  /** The fight with a monster on a map, if one is open. @param {string} map @param {number} unit */
  const fightAt = (map, unit) => {
    const fight = fights.get(unit)
    return fight && fight.map === map ? fight : undefined
  }
  /** @param {string} map @param {number} unit @param {number} wall */
  const fightOf = (map, unit, wall) => {
    let fight = fightAt(map, unit)
    if (!fight) {
      fight = { map, unit, witness: undefined, why: new Set(), maxHp: undefined, hpLog: [], healLog: [], lostWhy: [], fullFrom: undefined, counted: 0, heals: 0, hits: [], sources: new Map(), sides: new Map(), touched: wall }
      fights.set(unit, fight)
      tally.fights++
      // A monster first seen already hurt (its `entity` packet carries HP once it is hurt) is partial from the start.
      const known = knownHp(map, unit)
      if (known && typeof known.maxHp === "number" && known.maxHp > 0 && typeof known.hp === "number" && known.hp >= 0) {
        fight.maxHp = known.maxHp
        if (known.hp < known.maxHp) fight.why.add("alreadyHurt")
        fight.hpLog.push({ hp: known.hp, wall, checked: true, first: true })
      } else if (known && typeof known.unhurtAt === "number") fight.fullFrom = known.unhurtAt
    }
    fight.touched = wall
    return fight
  }

  /** The share of the counted damage a key holds, with the killing hit capped. @param {Map<string, number>} totals */
  const sharesOf = totals => {
    const total = [...totals.values()].reduce((sum, value) => sum + value, 0)
    return [...totals].map(([key, value]) => ({ key, share: total > 0 ? value / total : 0 })).sort((one, other) => other.share - one.share)
  }
  /** The leader if it holds at least `topMargin` times the next. @param {{ key: string, share: number }[]} shares */
  const topOf = shares => {
    if (!shares.length || shares[0].share <= 0) return undefined
    return shares.length === 1 || shares[0].share >= topMargin * shares[1].share ? shares[0].key : undefined
  }

  return {
    /**
     * A bot is in a fight with a monster: it hit it or was hit by it. The first such bot is the monster's witness.
     * @param {string} map @param {number} unit @param {number} observer @param {number} wall
     */
    engage(map, unit, observer, wall) {
      const fight = fightOf(map, unit, wall)
      if (fight.witness === undefined) fight.witness = observer
    },
    /**
     * Whether this bot counts a hit it saw: its own, or, as the monster's witness, one from anyone but a bot that
     * counts its own. Every bot near a fight sees every hit on it, so the witness asks this first and builds the hit
     * only for the one bot that counts it.
     * @param {string} map @param {number} unit @param {number} observer @param {number} sourceId @param {number} wall
     */
    counts(map, unit, observer, sourceId, wall) {
      if (sourceId === observer) return true
      const fight = fightOf(map, unit, wall)
      return observer === fight.witness && !countsOwn(sourceId)
    },
    /**
     * A hit on a monster, as one bot saw it. It is counted if the bot made it itself, or if the bot is the monster's
     * witness and the hit's source is not a bot that counts its own.
     * @param {object} hit
     * @param {string} hit.map @param {number} hit.unit @param {number} hit.observer  the bot whose listener saw it
     * @param {number} hit.sourceId @param {() => Source} hit.sourceOf  who it came from, asked only when it is counted
     * @param {number} hit.damage  negative for a heal
     * @param {number} hit.wall  when the packet came @param {number} hit.land  when it lands: the packet time plus `attackMotion`
     */
    hit({ map, unit, observer, sourceId, sourceOf, damage, wall, land }) {
      const own = sourceId === observer
      const fight = fightOf(map, unit, wall)
      if (own && fight.witness === undefined) fight.witness = observer
      if (!own && (observer !== fight.witness || countsOwn(sourceId))) return
      if (damage < 0) {
        fight.heals += -damage
        fight.healLog.push({ amount: -damage, wall })
        return
      }
      if (!(damage > 0)) return
      const source = sourceOf()
      const sourceKey = source.kind === "person" ? source.personKey : "other"
      fight.sources.set(sourceKey, source)
      if (source.kind === "person") fight.sides.set(source.sideKey, source.side)
      fight.hits.push({ sourceKey, sideKey: source.kind === "person" ? source.sideKey : "other", damage, at: wall, land })
      fight.counted += damage
      tally.hits++
    },
    /**
     * The monster's HP, from a `health` or `entity` packet. The first one tells whether it was already hurt; each
     * later one, whether it fell faster than the hits counted, which means hits nobody counted.
     * @param {string} map @param {number} unit @param {number} hp @param {number} maxHp @param {number} wall
     */
    hp(map, unit, hp, maxHp, wall) {
      if (!(maxHp > 0) || !(hp >= 0)) return
      const fight = fightAt(map, unit)
      if (!fight) return
      fight.touched = wall
      fight.maxHp = maxHp
      // The same packet reaches every bot that hurt the monster: one entry for each HP.
      if (fight.hpLog.some(entry => entry.hp === hp && Math.abs(entry.wall - wall) < 500)) return
      fight.hpLog.push({ hp, wall, checked: false, first: fight.hpLog.length === 0 })
      while (fight.hpLog.length > 16 && fight.hpLog[0].checked) fight.hpLog.shift()
    },
    /** A monster left its witness's sight (it walked off, teleported, or the witness did). @param {string} map @param {number} unit @param {number} observer */
    lost(map, unit, observer, reason = "lost") {
      const fight = fightAt(map, unit)
      if (!fight || fight.witness !== observer) return
      fight.witness = undefined
      fight.why.add("witnessChanged")
      fight.lostWhy.push(reason)
    },
    /** A bot died or changed map: every fight it witnessed lost its witness. @param {number} observer */
    observerLeft(observer, reason = "left") {
      for (const fight of fights.values()) {
        if (fight.witness !== observer) continue
        fight.witness = undefined
        fight.why.add("witnessChanged")
        fight.lostWhy.push(reason)
      }
    },
    /** The MVP banner on a map, naming its winner. @param {string} map @param {number} winner @param {number} wall */
    banner(map, winner, wall) {
      const list = (banners.get(map) ?? []).filter(entry => wall - entry.at <= bannerWithin)
      list.push({ winner, at: wall })
      banners.set(map, list)
    },
    /**
     * A monster died. Its fight is judged once, a boss or a contested fight is written as a `kill`, and the rest are
     * only counted.
     * @param {object} death
     * @param {string} death.map @param {number} death.unit @param {number} death.job @param {{ x: number, y: number } | undefined} death.at
     * @param {number} death.wall @param {number} death.play
     */
    died({ map, unit, job, at, wall, play }) {
      const fight = fightAt(map, unit)
      if (fight) fights.delete(unit)
      const boss = isBoss(job)
      // The banner comes just before the boss's death; it is taken off the map's list so it can name only one kill.
      /** @type {Person | null} */
      let mvp = null
      if (boss) {
        const list = banners.get(map) ?? []
        const found = list.findIndex(entry => wall - entry.at >= 0 && wall - entry.at <= bannerWithin)
        if (found !== -1) {
          mvp = personOf(list[found].winner) ?? null
          list.splice(found, 1)
        }
      }
      if (!fight || !fight.hits.length) return undefined
      settle(fight, wall, true)
      const judged = judge(fight, wall)
      // The last few judgements, plain or not, go to the status file so a reader can see why a fight came out as it did.
      latest.push({
        map, unit, job, at: wall, witness: fight.witness ?? null, hits: fight.hits.length, counted: fight.counted, maxHp: fight.maxHp ?? null,
        why: [...fight.why], lostWhy: fight.lostWhy, last: judged.last, taken: judged.taken,
        sides: judged.sideShares.map(entry => [entry.key, Math.round(entry.share * 1000) / 1000]),
      })
      if (latest.length > 8) latest.shift()
      const sides = judged.sideShares.filter(entry => entry.key !== "other")
      const contested = sides.length >= 2 && sides[1].share >= contestedShare
      if (!boss && !contested) {
        tally.plain++
        return judged
      }
      const record = {
        v: recordVersion, id: newId(), kind: "kill", at: wall, play, map, x: at ? at.x : null, y: at ? at.y : null,
        mob: monsterRef(map, unit) ?? { mob: job, unit, seen: 0 }, boss, contested,
        last: judged.last, topSide: judged.topSide, topPerson: judged.topPerson,
        shares: {
          sides: judged.sideShares.map(entry => ({ side: entry.key === "other" ? "other" : judged.sideOf(entry.key), share: round(entry.share) })),
          people: judged.personShares.map(entry => ({ who: entry.key === "other" ? "other" : judged.personOf(entry.key), share: round(entry.share) })),
        },
        taken: judged.taken, partial: judged.partial, ...(judged.partial ? { partialWhy: [...fight.why] } : {}), mvp,
      }
      // The cap an hour: past it, only kills that name a player, and bosses, are written.
      if (wall - hourStart >= 3600000) [hourStart, hourCount] = [wall, 0]
      const namesPlayer = JSON.stringify(record).includes("\"player\":")
      if (hourCount >= killsAnHour && !boss && !namesPlayer) {
        tally.capped++
        return judged
      }
      hourCount++
      tally.kills++
      if (boss) tally.bosses++
      if (contested) tally.contested++
      if (judged.taken) tally.taken++
      if (judged.partial) tally.partial++
      emit(record)
      return judged
    },
    /** Forgets fights nobody touched for a minute, and old banners. @param {number} wall */
    prune(wall) {
      for (const [key, fight] of fights) {
        if (wall - fight.touched > fightUnseen) fights.delete(key)
        else settle(fight, wall, false)
      }
      for (const [map, list] of banners) {
        const kept = list.filter(entry => wall - entry.at <= bannerWithin)
        if (kept.length) banners.set(map, kept)
        else banners.delete(map)
      }
    },
    /**
     * Strikes a forgotten player from the fights still open, so no kill record names them.
     * @param {string} key
     */
    forget(key) {
      for (const fight of fights.values()) {
        for (const [sourceKey, source] of fight.sources) {
          if (source.kind !== "person") continue
          const person = "player" in source.person && source.person.player === key ? { player: "forgotten" } : source.person
          const side = "lone" in source.side && source.side.lone === key ? { lone: "forgotten" } : source.side
          fight.sources.set(sourceKey, { ...source, person, side })
        }
        for (const [sideKey, side] of fight.sides) if ("lone" in side && side.lone === key) fight.sides.set(sideKey, { lone: "forgotten" })
      }
    },
    /** Drops everything, as on a restart or when the record goes off. */
    clear() {
      fights.clear()
      banners.clear()
    },
    /** @param {string} map @param {number} unit */
    fight: (map, unit) => fightAt(map, unit),
    tally: () => ({ ...tally, open: fights.size, latest: [...latest] }),
  }

  /**
   * Checks the HP packets that have waited long enough (or all, at the death) against the hits counted as landed by
   * then: the damage the monster had taken (its maximum less its HP, plus what it healed) may not exceed what was
   * counted, at all at the first sight (it was already hurt) or by more than 5% of its maximum later (hits nobody
   * counted). Counting by landing time, and cumulatively, keeps an HP packet that lags the attack packets, or comes
   * through another bot's connection first, from looking like a missed hit.
   * @param {Fight} fight @param {number} wall @param {boolean} all
   */
  function settle(fight, wall, all) {
    if (!fight.maxHp) return
    for (const entry of fight.hpLog) {
      if (entry.checked || (!all && wall - entry.wall < settleHp)) continue
      entry.checked = true
      const landed = fight.hits.reduce((sum, hit) => sum + (hit.land <= entry.wall + landSlack2 ? hit.damage : 0), 0)
      const healed = fight.healLog.reduce((sum, heal) => sum + (heal.wall <= entry.wall + landSlack2 ? heal.amount : 0), 0)
      const deficit = fight.maxHp - entry.hp + healed - landed
      // Seen at full HP before the fight, its first HP packet is held to the same 5% as the rest.
      const first = entry.first && fight.fullFrom === undefined
      if (first && deficit > 0) fight.why.add("alreadyHurt")
      else if (!first && deficit > missedShare * fight.maxHp) fight.why.add("hitsMissed")
    }
  }

  /**
   * The judgement of one fight at its monster's death (spec 07, "Kills").
   * @param {Fight} fight @param {number} wall  when the death came
   */
  function judge(fight, wall) {
    if (fight.maxHp === undefined) fight.why.add("maxHpUnknown")
    const hits = fight.hits
    // The killing hit counts only up to the HP left, and what lands after it counts for nothing. From the last HP
    // packet before the fight's last landing (the packet that comes with the killing blow says 0, and must not be
    // the one read), the hits are walked in landing order: each counts up to the HP still left, and the one that
    // brings it to 0 is the killing hit. A hit landing within the slack of that packet is taken as already in it,
    // which leaves more HP to reach: doubt falls on the side of no claim. A twin packet of the same blow (Bowling Bash
    // sends two) that lands after the killing one counts 0.
    const amounts = hits.map(hit => hit.damage)
    let killing = -1
    for (let index = 0; index < hits.length; index++) if (killing === -1 || hits[index].land >= hits[killing].land) killing = index
    /** @type {number | undefined} */
    let hpLeft
    const lastLand = killing === -1 ? 0 : hits[killing].land
    // Seen at full HP before the fight, with no HP packet before its end (a one-blow kill), it had its maximum then.
    const atFull = fight.fullFrom !== undefined && fight.maxHp ? { hp: fight.maxHp, wall: fight.fullFrom } : undefined
    const before = killing === -1 ? undefined : [...fight.hpLog].reverse().find(entry => entry.wall <= lastLand - landSlack2) ?? atFull
    if (before) {
      let remaining = before.hp + fight.healLog.filter(heal => heal.wall > before.wall).reduce((sum, heal) => sum + heal.amount, 0)
      const order = hits.map((hit, index) => index).filter(index => hits[index].land > before.wall + landSlack2).sort((one, other) => hits[one].land - hits[other].land || one - other)
      let found = -1
      for (const index of order) {
        if (found !== -1) {
          amounts[index] = 0
          continue
        }
        if (hits[index].damage >= remaining) {
          found = index
          hpLeft = remaining
          amounts[index] = Math.max(0, remaining)
        } else remaining -= hits[index].damage
      }
      // The counted hits never brought it to 0: something uncounted did, and the last landing hit reached nothing.
      if (found === -1) hpLeft = remaining + (order.includes(killing) ? hits[killing].damage : 0)
      else killing = found
    }
    /** @type {Map<string, number>} */
    const bySide = new Map()
    /** @type {Map<string, number>} */
    const byPerson = new Map()
    let other = 0
    hits.forEach((hit, index) => {
      const amount = amounts[index]
      bySide.set(hit.sideKey, (bySide.get(hit.sideKey) ?? 0) + amount)
      byPerson.set(hit.sourceKey, (byPerson.get(hit.sourceKey) ?? 0) + amount)
      if (hit.sideKey === "other") other += amount
    })
    const total = [...bySide.values()].reduce((sum, value) => sum + value, 0)
    if (total > 0 && other / total > otherShare) fight.why.add("otherDealt")
    if (fight.maxHp && fight.heals > otherShare * fight.maxHp) fight.why.add("healed")
    const partial = fight.why.size > 0
    const sideShares = sharesOf(bySide)
    const personShares = sharesOf(byPerson)
    const sourceOf = (/** @type {string} */ key) => fight.sources.get(key)
    const sideOf = (/** @type {string} */ sideKey) => fight.sides.get(sideKey) ?? "other"
    const personOf = (/** @type {string} */ personKey) => {
      const source = sourceOf(personKey)
      return source && source.kind === "person" ? source.person : "other"
    }

    // The last hit, by every condition or not at all.
    /** @type {Person | "unclear" | null} */
    let last = killing === -1 ? null : "unclear"
    let lastSide = ""
    let lastPerson = ""
    if (killing !== -1 && !partial) {
      const hit = hits[killing]
      const source = sourceOf(hit.sourceKey)
      const landed = hit.land <= wall + landSlack && wall - hit.land <= lastHitWithin
      const reached = hpLeft !== undefined && hpLeft > 0 && hit.damage >= hpLeft
      const quiet = !hits.some(other => other !== hit && other.sideKey !== hit.sideKey && other.land <= hit.land && hit.land - other.land <= othersQuietFor)
      if (landed && reached && quiet && source?.kind === "person") {
        last = source.person
        lastSide = source.sideKey
        lastPerson = hit.sourceKey
      }
    }
    const topSideKey = partial ? undefined : topOf(sideShares)
    const topPersonKey = partial ? undefined : topOf(personShares)
    // Taken: a person on side L took the last hit from a known party or bot D that did the work and was still at it,
    // and was never among D's members in this fight (a player who left a party and finished the monster is not one
    // who took it from that party).
    const shareOf = (/** @type {string} */ key) => sideShares.find(entry => entry.key === key)?.share ?? 0
    const work = topSideKey ? sideOf(topSideKey) : "other"
    const taken = Boolean(
      !partial && last && last !== "unclear" && lastSide && topSideKey && topSideKey !== lastSide && topSideKey !== "other"
      && typeof work === "object" && ("party" in work || "bot" in work)
      && shareOf(topSideKey) >= workShare && shareOf(lastSide) < takerShare
      && hits.some(hit => hit.sideKey === topSideKey && hit.land <= wall + landSlack && wall - hit.land <= workRecentFor)
      && !hits.some(hit => hit.sourceKey === lastPerson && hit.sideKey === topSideKey),
    )
    return {
      partial, last, taken, sideShares, personShares, sideOf, personOf,
      topSide: topSideKey ? sideOf(topSideKey) : "unclear", topPerson: topPersonKey ? personOf(topPersonKey) : "unclear",
    }
  }
}

/** A share kept to three places. @param {number} value */
const round = value => Math.round(value * 1000) / 1000
