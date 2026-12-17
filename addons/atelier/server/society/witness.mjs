// @ts-check
// Atelier (spec 07, "Where events come from"): the witness, the third module allowed to touch
// bots (the lead's L2), and only to listen. While the record of events is on, it keeps one lasting function in the
// `waiters` of every bot standing on a hunting ground (his `#event` hands every event to them last,
// server/bots.mjs), and takes it away when the bot leaves the grounds, signs out or the record is switched off.
// The function returns at once for every event type the record doesn't use (`stop` bursts of millions were
// measured after a game server restart), and turns the rest into plain calls on the registry and the events module.
// It reads public fields only: `plan`, `accountId`, `map`, `position` and the walk fields, `dead`, `units`, `party`,
// `session.idle` and `waiters`, each with a seam test. It never changes a bot; its whole body is one `try`, since a
// throw in a waiter closes that bot's connection (client/session.mjs). The probe that measured phase A1 is not here:
// it lives on the local branch `road-probe`.
import { performance } from "node:perf_hooks"

/** The event types the record uses; every other type returns at once. */
export const usedTypes = new Set(["entity", "walk", "stop", "vanish", "attack", "revive", "skillEffect", "itemUsed", "levelUp", "itemAnnounce", "partyPosition", "party", "partyMember", "partyLeave", "map", "name", "health", "skillUnit", "mvp"])
/** One call in this many is timed, for the meter (spec 07, "the listener in sampled batches"). */
export const sampleEvery = 16
/** Resurrection's skill id and the Yggdrasil Leaf's item id (rAthena's pre-renewal databases). */
const resurrection = 54
const leaf = 610

/**
 * @typedef {import("./registry.mjs").Cell} Cell
 * @typedef {{ accountId: number, username: string, name: string, party: string | undefined, map: string, at: Cell | undefined, level: number, dead: boolean }} View
 */

/**
 * @param {object} deps
 * @param {any[]} deps.bots  his list of signed-in bots
 * @param {{ isGround: (map: unknown) => boolean }} deps.grounds
 * @param {ReturnType<typeof import("./registry.mjs").createRegistry>} deps.registry
 * @param {ReturnType<typeof import("./events.mjs").createEvents>} deps.events
 * @param {ReturnType<typeof import("./tally.mjs").createTally>} [deps.tally]  the kill judgement (phase A2)
 * @param {() => number} deps.play  play time, ms
 * @param {() => number} deps.areaSize
 * @param {(where: string, error: unknown) => void} deps.fault
 * @param {() => number} [deps.wall]
 */
export function createWitness({ bots, grounds, registry, events, tally, play, areaSize, fault, wall = Date.now }) {
  /** The listener on each bot that has one. @type {Map<any, (event: any) => void>} */
  const listening = new Map()
  /** The latest look at every bot, as plain views. @type {View[]} */
  let views = []
  /** The same views by account id. @type {Map<number, View>} */
  let viewOf = new Map()
  /** The account ids of the bots that carry a listener: each counts its own hits (spec 07, "The witness"). @type {Set<number>} */
  let listeningIds = new Set()
  /** Roster bots' homunculi, to their owners: a bot's own homunculus counts to the bot. @type {Map<number, number>} */
  let homunOwner = new Map()
  /**
   * Ground spells' units, to their casters: a ground spell hits under its unit's id. rAthena gives each unit an id from
   * one counter for the whole map server (`map_get_new_object_id`, skill.cpp:11712), so the id is the key and the map
   * is checked. Every bot in sight sees each unit appear, so a known one is only touched.
   * @type {Map<number, { map: string, creator: number, at: number }>}
   */
  const casterOf = new Map()
  const cost = { calls: 0, used: 0, sampled: 0, sampledMs: 0, byType: /** @type {Record<string, [number, number]>} */ ({}) }

  /**
   * Where a bot is now. Its `position` is where its walk ends (server/bots.mjs), so a walking bot is placed part-way
   * along its walk, as his private `#livePosition` does from the same public fields (and observe.mjs `cellOf`).
   * @param {any} bot @param {number} now
   * @returns {Cell | undefined}
   */
  const liveCell = (bot, now) => {
    const { walkFrom, walkTo, walkStart, walkEnd, position } = bot
    if (!walkFrom || !walkTo || now >= walkEnd || walkEnd <= walkStart) return position ? { x: position.x, y: position.y } : undefined
    const part = Math.max(0, Math.min(1, (now - walkStart) / (walkEnd - walkStart)))
    return { x: Math.round(walkFrom.x + (walkTo.x - walkFrom.x) * part), y: Math.round(walkFrom.y + (walkTo.y - walkFrom.y) * part) }
  }
  /**
   * Where a unit a bot sees is now: its `position` is its last stop, and a walk his code noted (`unit.walk`, with
   * its start time and its ms a cell) is followed part-way.
   * @param {any} unit @param {number} now
   * @returns {Cell | undefined}
   */
  const unitCell = (unit, now) => {
    const walk = unit?.walk
    if (walk?.from && walk?.to && walk.speed > 0) {
      const cells = Math.max(Math.abs(walk.to.x - walk.from.x), Math.abs(walk.to.y - walk.from.y))
      const part = cells ? Math.max(0, Math.min(1, (now - walk.at) / (walk.speed * cells))) : 1
      return { x: Math.round(walk.from.x + (walk.to.x - walk.from.x) * part), y: Math.round(walk.from.y + (walk.to.y - walk.from.y) * part) }
    }
    return unit?.position ? { x: unit.position.x, y: unit.position.y } : undefined
  }

  /**
   * Who a hit on a monster came from, as the kill judgement names it: a person (a bot, a bot's own homunculus, a
   * player bots know by name, or the caster of a ground spell) on their side, or `other` (another's homunculus, a
   * mercenary, a monster, a ground spell whose caster isn't known).
   * @param {any} bot @param {number} id @returns {import("./tally.mjs").Source}
   */
  const sourceOf = (bot, id) => {
    let accountId = id
    const ground = casterOf.get(id)
    if (ground && ground.map === bot.map) accountId = ground.creator
    accountId = homunOwner.get(accountId) ?? accountId
    const isPerson = accountId === bot.accountId || viewOf.has(accountId) || bot.units.get(accountId)?.kind === 0
    const person = isPerson ? registry.personOf(accountId) : undefined
    const side = person ? registry.sideOf(accountId) : undefined
    if (!person || !side) return { kind: "other" }
    const sideKey = "party" in side ? `party:${side.party}` : "bot" in side ? `bot:${side.bot}` : `lone:${side.lone}`
    const personKey = "bot" in person ? `bot:${person.bot}` : "player" in person ? `player:${person.player}` : "other"
    return { kind: "person", person, side, sideKey, personKey, accountId }
  }

  /** The bots alive within area_size of a cell on a map, by the latest look. @param {string} map @param {Cell | undefined} at */
  const nearOf = (map, at) => () => {
    if (!at) return []
    const reach = areaSize()
    return views.filter(view => view.map === map && !view.dead && view.at && Math.max(Math.abs(view.at.x - at.x), Math.abs(view.at.y - at.y)) <= reach).map(view => view.username)
  }
  /** Where a person is: a roster bot by the latest look, a player by the registry. @param {number} accountId */
  const whereOf = accountId => {
    const view = viewOf.get(accountId)
    if (view) return { map: view.map, at: view.at }
    const seen = placeOf.get(accountId)
    if (seen && wall() - seen.wall < 10 * 60000) return seen
    // A member of a known party, where the party packets last placed them.
    return memberPlace.get(accountId)
  }
  /** Known parties' members by the party packets, at the latest look. @type {Map<number, { map: string, at: Cell | undefined }>} */
  let memberPlace = new Map()
  /** Where players were last seen on grounds. @type {Map<number, { map: string, at: Cell | undefined, wall: number }>} */
  const placeOf = new Map()

  /**
   * One event of one bot on a ground.
   * @param {any} bot @param {any} event
   */
  function handle(bot, event) {
    const now = wall()
    const map = bot.map
    const self = bot.accountId
    const watcher = bot.plan.username
    switch (event.type) {
      case "entity": {
        const at = event.to ?? event.from
        if (event.kind === 5) {
          // An id whose monster died, seen again, is its respawn: the dead monster's fight takes no more hits.
          tally?.seen(map, event.id)
          registry.seeMonster(map, event.id, event.job, at, event.hp, event.maxHp, now, play)
          if (tally && event.maxHp > 0) tally.hp(map, event.id, event.hp, event.maxHp, now)
        }
        else if (event.kind === 0) {
          // Most of these are other bots coming into view; their names and places come from the look instead.
          if (event.name && !viewOf.has(event.id)) {
            registry.seeName(event.id, event.name, now)
            placeOf.set(event.id, { map, at, wall: now })
          }
          if (event.dead) events.died({ who: event.id, map, at, watcher, died: false, near: nearOf(map, at), wall: now, play: play() })
          else if (events.isOpen(event.id)) events.alive(event.id, now, play())
        }
        return
      }
      case "name":
        // A player's name can come in a packet of its own after the unit; his handler has put it on the unit.
        if (event.name && !viewOf.has(event.id) && bot.units.get(event.id)?.kind === 0) {
          registry.seeName(event.id, event.name, now)
          placeOf.set(event.id, { map, at: bot.units.get(event.id).position, wall: now })
        }
        return
      case "walk":
      case "stop":
        if (events.isOpen(event.id)) events.alive(event.id, now, play())
        return
      case "vanish": {
        // His handler has run: a dead player's unit is kept and marked dead, but for any other reason the unit is
        // already gone (server/bots.mjs, `vanish`), so a body that leaves is known by its open death.
        const unit = bot.units.get(event.id)
        const person = event.id === self || unit?.kind === 0 || Boolean(registry.botOf(event.id))
        if (event.reason === 1) {
          if (person) {
            const body = event.id === self ? liveCell(bot, now) : unitCell(unit, now)
            events.died({ who: event.id, map, at: body, watcher, died: true, near: nearOf(map, body), wall: now, play: play() })
            if (event.id === self) tally?.observerLeft(self, "died")
          } else {
            const monster = registry.monster(map, event.id)
            if (tally && monster) tally.died({ map, unit: event.id, job: monster.job, at: monster.at, wall: now, play: play() })
            registry.monsterDied(map, event.id)
          }
        } else if (!person) tally?.lost(map, event.id, self, `vanish ${event.reason}`)
        else if (events.isOpen(event.id)) events.vanished(event.id, event.reason, watcher, liveCell(bot, now), now, play())
        return
      }
      case "attack": {
        const damage = event.damage
        if (!damage) return
        const target = event.target
        if (target === self || bot.units.get(target)?.kind === 0 || registry.botOf(target)) {
          if (damage > 0) registry.hitPerson(target, event.source, now)
          // A monster that hits this bot puts it in the fight: the first bot in a fight is its witness.
          if (tally && target === self && bot.units.get(event.source)?.kind === 5) tally.engage(map, event.source, self, now)
          return
        }
        if (damage > 0) registry.hitMonster(map, target, event.source, damage, now)
        // A fight whose monster has died stays open until it is judged, for hits read late through this connection.
        if (tally && (registry.monster(map, target) || tally.fight(map, target)) && tally.counts(map, target, self, event.source, now, damage)) {
          tally.hit({ map, unit: target, observer: self, sourceId: event.source, sourceOf: () => sourceOf(bot, event.source), damage, wall: now, land: now + Math.max(0, event.attackMotion || 0) })
        }
        return
      }
      case "health":
        if (tally) tally.hp(map, event.id, event.hp, event.maxHp, now)
        return
      case "skillUnit": {
        if (!event.creator) return
        const known = casterOf.get(event.id)
        if (known && known.map === map && known.creator === event.creator) known.at = now
        else casterOf.set(event.id, { map, creator: event.creator, at: now })
        return
      }
      case "mvp":
        tally?.banner(map, event.id, now)
        return
      case "revive":
        events.revived(event.id, map, now, play())
        return
      case "skillEffect":
        // A failed cast (`ok` false) revives nobody, and its caster is never put in `by`.
        if (event.skill === resurrection && event.ok !== false) events.resurrectionEffect(event.target, event.source, event.amount, now)
        return
      case "itemUsed":
        if (event.id === leaf && event.ok !== false) events.leafUsed(event.user, now)
        return
      case "levelUp": {
        // A bot's level-up is written from its own event only: rAthena sends it its new base level just before the
        // effect (pc_checkbaselevelup), so its `plan.level` is right, where another bot's last look may be one short.
        if (event.id !== self && viewOf.has(event.id)) return
        const level = event.job || event.id !== self ? undefined : bot.plan.level
        const at = event.id === self ? liveCell(bot, now) : unitCell(bot.units.get(event.id), now)
        events.levelUp({ who: event.id, job: Boolean(event.job), level, map, at: at ? { x: at.x, y: at.y } : undefined, wall: now, play: play() })
        return
      }
      case "itemAnnounce":
        events.announced({ name: event.name, item: event.itemId, monster: event.monster, source: event.source, where: whereOf, wall: now, play: play() })
        return
      case "partyPosition":
        if (event.x === -1 && event.y === -1 && events.isOpen(event.accountId)) events.partyGone(event.accountId, now)
        return
      case "party":
        if (event.name && Array.isArray(event.members)) registry.partyPacket({ list: { party: event.name, members: event.members.map((/** @type {any} */ member) => member.accountId) } }, now)
        for (const member of event.members ?? []) if (member.online === false && events.isOpen(member.accountId)) events.partyOffline(member.accountId, now, play())
        return
      case "partyMember":
        if (event.name && typeof event.member?.accountId === "number") registry.partyPacket({ joined: { accountId: event.member.accountId, party: event.name } }, now)
        if (event.member?.online === false && events.isOpen(event.member.accountId)) events.partyOffline(event.member.accountId, now, play())
        return
      case "partyLeave":
        if (typeof event.accountId === "number") registry.partyPacket({ left: event.accountId }, now)
        return
      case "map":
        tally?.observerLeft(self, "map")
        events.ownMapChange(self, now, play())
        events.watcherLeft(watcher, now)
        return
    }
  }

  /** The listener for one bot: one `try`, and sampled timing. @param {any} bot */
  const listenerFor = bot => (/** @type {any} */ event) => {
    cost.calls++
    const type = event?.type
    if (!usedTypes.has(type)) return
    // A unit walking or stopping matters only while some death is open (a body standing up); a burst of millions of
    // `stop` packets after a game server restart was measured in phase A1.
    if ((type === "stop" || type === "walk") && !events.anyOpen()) return
    cost.used++
    const timed = cost.used % sampleEvery === 0
    const started = timed ? performance.now() : 0
    try {
      handle(bot, event)
    } catch (error) {
      fault("the witness", error)
    }
    if (timed) {
      const took = performance.now() - started
      cost.sampled++
      cost.sampledMs += took
      const entry = (cost.byType[event.type] ??= [0, 0])
      entry[0]++
      entry[1] += took
    }
  }

  /** @param {any} bot */
  const detach = bot => {
    const listener = listening.get(bot)
    if (!listener) return
    listening.delete(bot)
    if (Array.isArray(bot.waiters)) bot.waiters = bot.waiters.filter((/** @type {unknown} */ item) => item !== listener)
    events.watcherLeft(bot.plan?.username, wall())
    // Signed out or gone from the ground: the fights it witnessed have nobody counting them now (A2 review, item 5).
    if (typeof bot.accountId === "number") tally?.observerLeft(bot.accountId, "detached")
  }

  return {
    /**
     * The look every 2 seconds: who stands where, the known parties, and a listener on every bot on a ground and
     * none elsewhere. With `on` false every listener is taken away.
     * @param {boolean} on
     */
    look(on) {
      /** @type {View[]} */
      const next = []
      /** @type {Map<string, Map<number, { accountId: number, name: string }>>} */
      const parties = new Map()
      /** @type {Map<number, { map: string, at: Cell | undefined }>} */
      const places = new Map()
      for (const bot of bots) {
        const signedIn = !bot.session?.idle && typeof bot.accountId === "number"
        if (signedIn) {
          const party = bot.party?.name
          next.push({
            accountId: bot.accountId, username: bot.plan.username, name: bot.plan.name, party, map: bot.map,
            at: bot.position ? { x: bot.position.x, y: bot.position.y } : undefined, level: bot.plan.level, dead: Boolean(bot.dead),
          })
          if (party && bot.party.members) {
            const members = parties.get(party) ?? new Map()
            for (const member of bot.party.members.values()) {
              members.set(member.accountId, { accountId: member.accountId, name: member.name })
              if (member.map) places.set(member.accountId, { map: member.map, at: member.x || member.y ? { x: member.x, y: member.y } : undefined })
            }
            members.set(bot.accountId, { accountId: bot.accountId, name: bot.plan.name })
            parties.set(party, members)
          }
        }
        const wanted = on && signedIn && grounds.isGround(bot.map)
        if (wanted && !listening.has(bot) && Array.isArray(bot.waiters)) {
          // The players already in sight when the listener arrives: their entity packets came before it, and
          // server/bots.mjs keeps the name on the unit. Without this a player standing there is `other`.
          for (const unit of bot.units?.values?.() ?? []) if (unit?.kind === 0 && unit.name && !viewOf.has(unit.id)) registry.seeName(unit.id, unit.name, wall())
          const listener = listenerFor(bot)
          listening.set(bot, listener)
          bot.waiters.push(listener)
        } else if (!wanted && listening.has(bot)) detach(bot)
      }
      // A bot gone from his list (signed out and dropped) loses its listener too.
      if (listening.size) {
        const present = new Set(bots)
        for (const bot of [...listening.keys()]) if (!present.has(bot)) detach(bot)
      }
      views = next
      memberPlace = places
      viewOf = new Map(next.map(view => [view.accountId, view]))
      listeningIds = new Set([...listening.keys()].map(bot => bot.accountId))
      homunOwner = new Map(bots.filter(bot => bot.homun?.gid).map(bot => [bot.homun.gid, bot.accountId]))
      const stale = wall() - 60000
      for (const [key, entry] of casterOf) if (entry.at < stale) casterOf.delete(key)
      registry.setWorld(next, new Map([...parties].map(([name, members]) => [name, [...members.values()]])), wall())
    },
    /** Takes every listener away. */
    stop() {
      for (const bot of [...listening.keys()]) detach(bot)
    },
    /** How many bots carry a listener. */
    count: () => listening.size,
    /** The listener's own cost: calls, calls it used, and the time of the sampled ones scaled to all. */
    cost: () => ({ ...cost, estimatedMs: cost.sampled ? (cost.sampledMs / cost.sampled) * cost.used : 0 }),
    /** Whether a bot counts its own hits: it carries a listener. @param {number} accountId */
    countsOwn: accountId => listeningIds.has(accountId),
    /** For tests: the handler itself. */
    handle,
  }
}

