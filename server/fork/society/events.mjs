// @ts-check
// Bifrost fork, living world (spec 07, "Deaths and revives", "Levels and drops"): turns what bots on hunting grounds
// see into records, one record per happening however many bots see it. A death is held open from the moment a
// person dies to its end, one open death per person, and written once at its end with everyone who watched the
// body; a revive is written for each revive that ends an open death, with who brought them back and how; a level
// and a card announcement are each written once within a 10-second window.
//
// What phase A1 measured on the game server (spec 07 draft 5, and road-a1-measurements.md in the group's notes):
// - a death is `vanish` reason 1; a release, and a body leaving a watcher's sight, are both reason 0; a sign-out 2;
//   Play Dead sends no reason at all but looks like a body to anyone who comes into view;
// - a revive and its Resurrection effect come in the same millisecond, the effect second, and the effect's level
//   tells a leaf (always level 1) from the skill; a leaf's `itemUsed` comes when it is clicked, seconds earlier;
// - a Token of Siegfried is an effect whose source is the dead one; Kaizel revives before any death is sent;
// - the card announcement is sent when a player picks the card up, naming that player, so the one named holds it.
//
// It takes plain values from the witness and gives plain records to `emit`; it must not reach into bots, read files
// or write them. Times are the wall clock (ms) for windows, and play time for the records' `play`.

/** The record's schema version. */
export const recordVersion = 1
/**
 * A death whose watchers have all lost sight of the body stays open this long, unwatched, before it is written
 * `outOfView`, ms. Until then a body seen again reattaches to it, and seeing the person alive, a release, a sign-out
 * or a death on another map ends it (the lead's decision on A1's review, 2026-12-11).
 */
export const outOfViewAfter = 60 * 60000
/** A second death packet for an open death within this long is the same death seen by another bot, ms. */
export const sameDeath = 2000
/** A leaf's `itemUsed` counts for a revive only this long before it: its level-1 cast is 6 seconds at the least DEX, plus 1, ms. */
export const leafWindow = 7000
/**
 * How many cells inside the edge of a watcher's area the body must be for reason 0 to count as a release: positions
 * are known only to within a few cells (a bot's walk, a unit's last stop), and doubt must fall on the side of no
 * claim, since a wrong `savePoint` becomes "you let them walk back".
 */
export const releaseMargin = 4
/** A death that ends `stoodUp` within this long is not written, ms. */
export const stoodUpQuiet = 60000
/** How far before the death the last hit may come and still be `by`, ms. */
export const byWithin = 3000
/** How far either side of the revive its Resurrection effect may come, ms (measured: the same millisecond). */
export const effectWindow = 1000
/** A party's (-1, -1) for a dead member is settled this long later, so a sign-out's own signs can come first, ms. */
export const settleAfter = 1500
/** The window in which one level-up or one announcement is one happening, ms. */
export const sameWindow = 10000
/** The card ids the owner's code treats as cards (server/bots.mjs, its rare-drop line). */
export const isCard = (/** @type {number} */ item) => item >= 4001 && item <= 4699

/**
 * @typedef {import("./registry.mjs").Cell} Cell
 * @typedef {import("./registry.mjs").Person} Person
 * @typedef {{ v: number, id: string, kind: string, at: number, play: number, map: string, x: number | null, y: number | null, [field: string]: unknown }} EventRecord
 * @typedef {object} OpenDeath
 * @property {string} id
 * @property {number} who  the dead one's account id
 * @property {Person} person
 * @property {string} map
 * @property {Cell | undefined} at
 * @property {number} wall  when it began
 * @property {number} play
 * @property {boolean} seenDead  opened from a body in sight only, with no death seen
 * @property {unknown} side
 * @property {Person | "unknown"} by
 * @property {string[]} near
 * @property {Set<string>} watching  the bots that see the body now
 * @property {Set<string>} watchers  every bot that saw it
 * @property {number} unwatchedSince  when the last watcher lost sight of it, or 0 while watched
 * @property {number} pendingGone  when the party showed the dead one off the map, or 0
 */

/**
 * @param {object} deps
 * @param {ReturnType<typeof import("./registry.mjs").createRegistry>} deps.registry
 * @param {(record: EventRecord) => void} deps.emit
 * @param {() => string} deps.newId
 * @param {() => number} deps.areaSize  the game server's area_size
 */
export function createEvents({ registry, emit, newId, areaSize }) {
  /** @type {Map<number, OpenDeath>} */
  const open = new Map()
  /** Revives waiting for their effect. @type {Map<number, { death: OpenDeath, wall: number, play: number, map: string }>} */
  const reviving = new Map()
  /** Effects that came before their revive. @type {Map<number, { source: number, level: number, wall: number }>} */
  const effects = new Map()
  /** Leaves used, by the user's account id. @type {Map<number, number>} */
  const leaves = new Map()
  /** One happening within its window: kind and key to when it was last seen. @type {Map<string, number>} */
  const recent = new Map()
  const tally = { deaths: 0, revives: 0, levels: 0, drops: 0, dropped: 0, ignored: 0 }

  /** @param {string} key @param {number} wall */
  const firstIn = (key, wall) => {
    const last = recent.get(key)
    recent.set(key, wall)
    return last === undefined || wall - last >= sameWindow
  }
  /** @param {Cell | undefined} at */
  const cell = at => ({ x: at ? at.x : null, y: at ? at.y : null })
  /** Whether a body was clearly inside a watcher's area; unknown cells are never. @param {OpenDeath} death @param {Cell | undefined} watcherAt */
  const inSight = (death, watcherAt) => Boolean(death.at && watcherAt) && Math.max(Math.abs(/** @type {Cell} */ (death.at).x - /** @type {Cell} */ (watcherAt).x), Math.abs(/** @type {Cell} */ (death.at).y - /** @type {Cell} */ (watcherAt).y)) <= areaSize() - releaseMargin

  /**
   * Ends an open death and writes it, unless the rules drop it.
   * @param {OpenDeath} death @param {string} ended @param {number} wall @param {number} play
   */
  function end(death, ended, wall, play) {
    if (open.get(death.who) === death) open.delete(death.who)
    const dropped = (ended === "stoodUp" && wall - death.wall < stoodUpQuiet) || (death.seenDead && ended !== "revived" && ended !== "savePoint")
    if (dropped) {
      tally.dropped++
      return false
    }
    tally.deaths++
    emit({
      v: recordVersion, id: death.id, kind: "death", at: death.wall, play: death.play, map: death.map, ...cell(death.at),
      who: death.person, side: death.side ?? null, by: death.by, near: death.near, watchers: [...death.watchers],
      ended, after: Math.round((wall - death.wall) / 1000), ...(death.seenDead ? { seenDead: true } : {}),
    })
    return true
  }

  /**
   * Writes a revive once its effect is known, or its window has passed.
   * @param {number} who @param {{ death: OpenDeath, wall: number, play: number, map: string }} waiting
   * @param {{ source: number, level: number, wall: number } | undefined} effect
   */
  function writeRevive(who, waiting, effect) {
    reviving.delete(who)
    const { death } = waiting
    let how = "unknown"
    /** @type {Person | "unknown"} */
    let by = "unknown"
    if (effect) {
      by = registry.personOf(effect.source) ?? "unknown"
      const leaf = leaves.get(effect.source)
      if (effect.source === who) how = "self"
      else if (effect.level === 1 && leaf !== undefined && leaf >= death.wall && waiting.wall - leaf <= leafWindow) how = "leaf"
      else if (effect.level >= 2) how = "resurrection"
    }
    tally.revives++
    emit({
      v: recordVersion, id: newId(), kind: "revive", at: waiting.wall, play: waiting.play, map: death.map, ...cell(death.at),
      who: death.person, death: death.id, after: Math.round((waiting.wall - death.wall) / 1000), by, how,
    })
  }

  return {
    /**
     * A person died where a bot on a ground saw it (`vanish` reason 1), or a body came into a bot's sight (`entity`
     * that is dead). One open death per person: a second sight adds a watcher, or reopens a death its watchers
     * had lost.
     * @param {object} seen
     * @param {number} seen.who
     * @param {string} seen.map
     * @param {Cell | undefined} seen.at  the body's cell
     * @param {string} seen.watcher  the bot that saw it
     * @param {boolean} seen.died  a death seen (reason 1), not a body found
     * @param {() => string[]} seen.near  the bots alive within area_size of the body, asked only for a new death
     * @param {number} seen.wall @param {number} seen.play
     */
    died({ who, map, at, watcher, died, near, wall, play }) {
      const known = open.get(who)
      // The same death: a body seen again on its map, or the death packet as another bot got it. A death packet
      // later than that, or anything on another map, means the open one ended unseen: it is written `outOfView`
      // (and dropped if it was only ever seen dead), never `savePoint`, which no bot saw.
      if (known && known.map === map && (!died || (!known.seenDead && wall - known.wall <= sameDeath))) {
        known.watching.add(watcher)
        known.watchers.add(watcher)
        known.unwatchedSince = 0
        return known
      }
      if (known) end(known, "outOfView", wall, play)
      const person = registry.personOf(who)
      if (!person) {
        tally.ignored++
        return undefined
      }
      const hit = died ? registry.lastHitOn(who, wall, byWithin) : undefined
      /** @type {Person | "unknown"} */
      let by = "unknown"
      if (hit) by = registry.monsterRef(map, hit.source) ?? registry.personOf(hit.source) ?? "unknown"
      /** @type {OpenDeath} */
      const death = {
        id: newId(), who, person, map, at, wall, play, seenDead: !died, side: registry.sideOf(who), by,
        near: near().filter(username => !("bot" in person) || username !== person.bot),
        watching: new Set([watcher]), watchers: new Set([watcher]), unwatchedSince: 0, pendingGone: 0,
      }
      open.set(who, death)
      return death
    },
    /**
     * A person seen alive. With a death open, it ends `stoodUp` (Play Dead, or a revive no bot saw).
     * @param {number} who @param {number} wall @param {number} play
     */
    alive(who, wall, play) {
      const death = open.get(who)
      if (death && !reviving.has(who) && wall - death.wall > 500) end(death, "stoodUp", wall, play)
    },
    /**
     * A body left a bot's sight. Reason 0 with the bot still in range of it is a release; reason 2 a sign-out;
     * anything else only ends that bot's watching.
     * @param {number} who @param {number} reason @param {string} watcher @param {Cell | undefined} watcherAt
     * @param {number} wall @param {number} play
     */
    vanished(who, reason, watcher, watcherAt, wall, play) {
      const death = open.get(who)
      if (!death || reason === 1) return
      if (reason === 0 && watcherAt && inSight(death, watcherAt)) return void end(death, "savePoint", wall, play)
      if (reason === 2) return void end(death, "signedOut", wall, play)
      death.watching.delete(watcher)
      if (!death.watching.size && !death.unwatchedSince) death.unwatchedSince = wall
    },
    /** A bot changed map or left the grounds: it no longer sees any body. @param {string} watcher @param {number} wall */
    watcherLeft(watcher, wall) {
      for (const death of open.values()) {
        if (!death.watching.delete(watcher)) continue
        if (!death.watching.size && !death.unwatchedSince) death.unwatchedSince = wall
      }
    },
    /** A bot's own map change. Dead, it went back to its save point. @param {number} who @param {number} wall @param {number} play */
    ownMapChange(who, wall, play) {
      const death = open.get(who)
      if (death) end(death, "savePoint", wall, play)
    },
    /** A known party showed a dead member off the map (-1, -1): a release, unless a sign-out shows within moments. @param {number} who @param {number} wall */
    partyGone(who, wall) {
      const death = open.get(who)
      if (death && !death.pendingGone) death.pendingGone = wall
    },
    /** A known party showed a dead member offline. @param {number} who @param {number} wall @param {number} play */
    partyOffline(who, wall, play) {
      const death = open.get(who)
      if (death) end(death, "signedOut", wall, play)
    },
    /**
     * A revive. It ends the open death, if there is one, and is written once its effect comes.
     * @param {number} who @param {string} map @param {number} wall @param {number} play
     */
    revived(who, map, wall, play) {
      const death = open.get(who)
      if (!death || reviving.has(who)) return
      end(death, "revived", wall, play)
      const waiting = { death, wall, play, map }
      const effect = effects.get(who)
      if (effect && Math.abs(effect.wall - wall) <= effectWindow) writeRevive(who, waiting, effect)
      else reviving.set(who, waiting)
    },
    /**
     * A Resurrection effect (skill 54) on someone; `level` is the packet's amount.
     * @param {number} target @param {number} source @param {number} level @param {number} wall
     */
    resurrectionEffect(target, source, level, wall) {
      const waiting = reviving.get(target)
      if (waiting && Math.abs(waiting.wall - wall) <= effectWindow) writeRevive(target, waiting, { source, level, wall })
      else effects.set(target, { source, level, wall })
    },
    /** A Yggdrasil Leaf used. @param {number} user @param {number} wall */
    leafUsed(user, wall) {
      leaves.set(user, wall)
    },
    /**
     * A level-up effect of a person on a ground.
     * @param {object} up
     * @param {number} up.who @param {boolean} up.job @param {number | undefined} up.level  a bot's own level only
     * @param {string} up.map @param {Cell | undefined} up.at @param {number} up.wall @param {number} up.play
     */
    levelUp({ who, job, level, map, at, wall, play }) {
      const person = registry.personOf(who)
      if (!person || !firstIn(`level:${who}:${job}`, wall)) return
      tally.levels++
      emit({ v: recordVersion, id: newId(), kind: "level", at: wall, play, map, ...cell(at), who: person, job, ...(level ? { level } : {}) })
    },
    /**
     * A card announcement naming someone. It is a record when the one named is a person bots saw on a ground or a
     * member of a known party.
     * @param {object} drop
     * @param {string} drop.name @param {number} drop.item @param {string | undefined} drop.monster @param {string} drop.source
     * @param {(accountId: number) => { map: string, at: Cell | undefined } | undefined} drop.where
     * @param {number} drop.wall @param {number} drop.play
     */
    announced({ name, item, monster, source, where, wall, play }) {
      if (!firstIn(`drop:${name}:${item}`, wall)) return
      const id = registry.idOfName(name)
      const person = id === undefined ? undefined : registry.personOf(id)
      const place = id === undefined ? undefined : where(id)
      if (!person || !place) return
      tally.drops++
      emit({
        v: recordVersion, id: newId(), kind: "drop", at: wall, play, map: place.map, ...cell(place.at),
        who: person, item, monster: monster ?? null, source, card: isCard(item), looted: true,
      })
    },
    /**
     * Settles what waited: revives past their window, a party's (-1, -1) past its own, deaths nobody has seen for
     * an hour, and windows that are over.
     * @param {number} wall @param {number} play
     */
    tick(wall, play) {
      for (const [who, waiting] of reviving) if (wall - waiting.wall > effectWindow) writeRevive(who, waiting, undefined)
      for (const death of [...open.values()]) {
        if (death.pendingGone && wall - death.pendingGone >= settleAfter) end(death, "savePoint", wall, play)
        else if (death.unwatchedSince && wall - death.unwatchedSince >= outOfViewAfter) end(death, "outOfView", wall, play)
      }
      for (const [key, at] of recent) if (wall - at > sameWindow) recent.delete(key)
      for (const [target, effect] of effects) if (wall - effect.wall > effectWindow) effects.delete(target)
      for (const [user, at] of leaves) if (wall - at > 60000) leaves.delete(user)
    },
    /** The open deaths, for the index and the meter. */
    openDeaths: () => [...open.values()],
    /** @param {number} who */
    isOpen: who => open.has(who),
    /** Whether any death is open at all. */
    anyOpen: () => open.size > 0,
    /** Forgets everything open, without writing it: the record went off, or a restart. */
    clear() {
      open.clear()
      reviving.clear()
      effects.clear()
      leaves.clear()
      recent.clear()
    },
    /**
     * Strikes a forgotten player from what is open: their own open death and its waiting revive go unwritten, and
     * where they killed someone whose death is open, `by` names them no more.
     * @param {string} key  the player's key
     */
    forget(key) {
      for (const [who, death] of [...open]) {
        if ("player" in death.person && death.person.player === key) open.delete(who)
        else if (typeof death.by === "object" && "player" in death.by && death.by.player === key) death.by = { player: "forgotten" }
      }
      for (const [who, waiting] of [...reviving]) if ("player" in waiting.death.person && waiting.death.person.player === key) reviving.delete(who)
    },
    tally: () => ({ ...tally, open: open.size }),
  }
}
