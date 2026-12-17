// @ts-check
// Atelier (spec 07, "Where events come from"): what the record of events needs to know about the
// units bots see on hunting grounds. Three things, kept in memory only:
// - the monster registry, one per map: each monster bots there have seen, keyed by its unit id and the play time
//   it was first seen, since a spawn's monster keeps its id across respawns (measured in phase A1: rAthena reuses
//   the spawn's own `mob_data`, mob.cpp:1064-1130, and a random-class spawn may even come back as another job);
// - the last damaging hit each person took, kept 5 seconds, which names who or what killed them;
// - sides: a known party (one with a roster bot in it, named as the packets name it), a bot not in a party, or a
//   lone player whose own party, if any, isn't known.
// It works on plain values the witness passes (ids, cells, times) and returns plain values; it must not reach into
// bots, read files or keep anything past the windows below.

/** A monster unseen this long is dropped, ms (spec 07). */
export const unseenFor = 60000
/** A person's last hit is kept this long, ms (spec 07: "kept 5 seconds"). */
export const lastHitFor = 5000
/** How many of a monster's last hits are kept, for A2's kill judgement to start from. */
export const hitsKept = 8

/**
 * @typedef {{ x: number, y: number }} Cell
 * @typedef {{ bot: string } | { player: string } | { mob: number, unit: number, seen: number }} Person  how every record names someone
 * @typedef {{ party: string } | { bot: string } | { lone: string }} Side
 * @typedef {{ unit: number, job: number, seen: number, at: Cell | undefined, hp: number | undefined, maxHp: number | undefined,
 *   lastSeen: number, hits: { source: number, damage: number, at: number }[], unhurtAt?: number }} Monster  `seen` is play time; `lastSeen`, hit times and `unhurtAt`
 *   (when it was last seen at full HP: rAthena puts HP in its `entity` packet only while it is hurt, clif.cpp:1166-1171) are wall time
 * @typedef {{ accountId: number, username: string, name: string, party: string | undefined }} BotView  a roster bot, as the witness sees it
 */

/** A player's key, spec 01's listener key (pace.mjs `listenerKey`). @param {number} accountId @param {string} name */
export const playerKey = (accountId, name) => `${accountId}/${name}`

export function createRegistry() {
  /** @type {Map<string, Map<number, Monster>>} */
  const maps = new Map()
  /** The last damaging hit on each person, by account id. @type {Map<number, { source: number, at: number }>} */
  const lastHits = new Map()
  /** Players' names by account id, as bots last saw them. @type {Map<number, { name: string, at: number }>} */
  const names = new Map()
  /** The roster bots by account id, from the witness's look every 2 seconds. @type {Map<number, BotView>} */
  let bots = new Map()
  /** The known parties' members' account ids, by the party's name. @type {Map<string, Set<number>>} */
  let parties = new Map()
  /** Which known party each member is in. @type {Map<number, string>} */
  let partyOf = new Map()
  /**
   * When each person's party last changed, as far as is known: from the party packets bots get the moment someone
   * joins or leaves (rAthena sends both to the whole party: `clif_party_member_info`, clif.cpp:7805-7843, and
   * `clif_party_withdraw` from party.cpp:809), or from the look 2 seconds later. @type {Map<number, number>}
   */
  const sideChanged = new Map()
  /** Puts a person in a party, or in none, now. @param {number} accountId @param {string | undefined} party @param {number} wall */
  const setParty = (accountId, party, wall) => {
    const was = partyOf.get(accountId)
    if (was === party) return
    if (was) parties.get(was)?.delete(accountId)
    if (party) {
      partyOf.set(accountId, party)
      const members = parties.get(party) ?? new Set()
      members.add(accountId)
      parties.set(party, members)
    } else partyOf.delete(accountId)
    sideChanged.set(accountId, wall)
  }

  const mapOf = (/** @type {string} */ map) => {
    let found = maps.get(map)
    if (!found) maps.set(map, (found = new Map()))
    return found
  }

  return {
    /**
     * A monster in sight. The first sight sets its key; later sights refresh what is known.
     * @param {string} map @param {number} unit @param {number} job @param {Cell | undefined} at
     * @param {number | undefined} hp @param {number | undefined} maxHp @param {number} wall
     * @param {() => number} play  play time, asked only at the first sight
     */
    seeMonster(map, unit, job, at, hp, maxHp, wall, play) {
      const here = mapOf(map)
      let monster = here.get(unit)
      if (!monster) {
        monster = { unit, job, seen: play(), at, hp: undefined, maxHp: undefined, lastSeen: wall, hits: [], unhurtAt: undefined }
        here.set(unit, monster)
      }
      monster.job = job
      if (at) monster.at = at
      if (typeof maxHp === "number" && maxHp > 0) {
        monster.hp = hp
        monster.maxHp = maxHp
        monster.unhurtAt = undefined
      } else if (monster.hp === undefined) monster.unhurtAt = wall
      monster.lastSeen = wall
      return monster
    },
    /** @param {string} map @param {number} unit */
    monster: (map, unit) => maps.get(map)?.get(unit),
    /**
     * A damaging hit on a monster. The same packet reaches every bot near it, so a hit already kept is not kept again.
     * @param {string} map @param {number} unit @param {number} source @param {number} damage @param {number} wall
     */
    hitMonster(map, unit, source, damage, wall) {
      const monster = maps.get(map)?.get(unit)
      if (!monster) return
      monster.lastSeen = wall
      if (monster.hits.some(hit => hit.source === source && hit.damage === damage && Math.abs(hit.at - wall) < 100)) return
      monster.hits.push({ source, damage, at: wall })
      if (monster.hits.length > hitsKept) monster.hits.shift()
    },
    /**
     * A monster died: it leaves the registry, and what was known of it is returned.
     * @param {string} map @param {number} unit
     */
    monsterDied(map, unit) {
      const here = maps.get(map)
      const monster = here?.get(unit)
      here?.delete(unit)
      return monster
    },
    /** How a record names a monster, by what the registry knows. @param {string} map @param {number} unit */
    monsterRef(map, unit) {
      const monster = maps.get(map)?.get(unit)
      return monster ? { mob: monster.job, unit, seen: monster.seen } : undefined
    },
    /**
     * A damaging hit on a person.
     * @param {number} target @param {number} source @param {number} wall
     */
    hitPerson(target, source, wall) {
      lastHits.set(target, { source, at: wall })
    },
    /**
     * The last damaging hit on a person within `within` ms before `wall`.
     * @param {number} target @param {number} wall @param {number} within
     */
    lastHitOn(target, wall, within) {
      const hit = lastHits.get(target)
      return hit && wall - hit.at <= within && wall >= hit.at ? hit : undefined
    },
    /** A player's name as bots saw it. @param {number} accountId @param {string} name @param {number} wall */
    seeName(accountId, name, wall) {
      if (name && !bots.has(accountId)) names.set(accountId, { name, at: wall })
    },
    /** @param {number} accountId */
    nameOf: accountId => bots.get(accountId)?.name ?? names.get(accountId)?.name,
    /** The account id of a player bots saw by this name lately. @param {string} name */
    idOfName(name) {
      for (const [id, entry] of names) if (entry.name === name) return id
      for (const view of bots.values()) if (view.name === name) return view.accountId
      return undefined
    },
    /** @param {number} accountId */
    botOf: accountId => bots.get(accountId),
    /**
     * The roster bots and their parties, from the witness's look. A party is known when a roster bot is in it.
     * @param {BotView[]} views
     * @param {Map<string, { accountId: number, name: string }[]>} partyMembers  each known party's members, players included
     * @param {number} [wall]  now, to note whose party changed since the last look
     */
    setWorld(views, partyMembers, wall) {
      const before = partyOf
      bots = new Map(views.map(view => [view.accountId, view]))
      parties = new Map([...partyMembers].map(([name, members]) => [name, new Set(members.map(member => member.accountId))]))
      partyOf = new Map()
      for (const [name, members] of partyMembers) {
        for (const member of members) {
          partyOf.set(member.accountId, name)
          if (!bots.has(member.accountId) && member.name) names.set(member.accountId, { name: member.name, at: names.get(member.accountId)?.at ?? 0 })
        }
      }
      if (wall === undefined) return
      for (const [accountId, party] of partyOf) if (before.get(accountId) !== party) sideChanged.set(accountId, wall)
      for (const accountId of before.keys()) if (!partyOf.has(accountId)) sideChanged.set(accountId, wall)
    },
    /**
     * A party packet a bot got: someone joined (`partyMember`), the whole list (`party`), or someone left
     * (`partyLeave`). It takes effect at once, so a player who joins a bots' party is never counted as lone for the
     * 2 seconds until the next look.
     * @param {{ joined?: { accountId: number, party: string }, list?: { party: string, members: number[] }, left?: number }} change @param {number} wall
     */
    partyPacket(change, wall) {
      if (change.joined) setParty(change.joined.accountId, change.joined.party, wall)
      if (change.list) {
        const now = new Set(change.list.members)
        for (const accountId of now) setParty(accountId, change.list.party, wall)
        for (const accountId of [...(parties.get(change.list.party) ?? [])]) if (!now.has(accountId)) setParty(accountId, undefined, wall)
      }
      if (change.left !== undefined) setParty(change.left, undefined, wall)
    },
    /** When a person's party last changed, if it did while the record watched. @param {number} accountId */
    sideChangedAt: accountId => sideChanged.get(accountId),
    /**
     * How a record names a person, or undefined when nothing is known of them.
     * @param {number} accountId
     * @returns {Person | undefined}
     */
    personOf(accountId) {
      const roster = bots.get(accountId)
      if (roster) return { bot: roster.username }
      const name = names.get(accountId)?.name
      return name ? { player: playerKey(accountId, name) } : undefined
    },
    /**
     * The side a person is on (spec 07, "Sides").
     * @param {number} accountId
     * @returns {Side | undefined}
     */
    sideOf(accountId) {
      const party = partyOf.get(accountId)
      if (party) return { party }
      const roster = bots.get(accountId)
      if (roster) return { bot: roster.username }
      const name = names.get(accountId)?.name
      return name ? { lone: playerKey(accountId, name) } : undefined
    },
    /** Whether a person is in a known party, and that party's members. @param {string} party */
    membersOf: party => parties.get(party),
    /** @param {number} accountId */
    partyNameOf: accountId => partyOf.get(accountId),
    /** Forgets a player's name, so no later record names them by it. @param {string} key  "<account id>/<name>" */
    forget(key) {
      const id = Number(key.slice(0, key.indexOf("/")))
      if (names.get(id)?.name === key.slice(key.indexOf("/") + 1)) names.delete(id)
    },
    /** Drops monsters unseen for a minute, last hits past their window and old names. @param {number} wall */
    prune(wall) {
      for (const [map, here] of maps) {
        for (const [unit, monster] of here) if (wall - monster.lastSeen > unseenFor) here.delete(unit)
        if (!here.size) maps.delete(map)
      }
      for (const [id, hit] of lastHits) if (wall - hit.at > lastHitFor) lastHits.delete(id)
      for (const [id, entry] of names) if (entry.at && wall - entry.at > 30 * 60000 && !partyOf.has(id)) names.delete(id)
    },
    /** Sizes, for the meter and the harness. */
    size() {
      let monsters = 0
      for (const here of maps.values()) monsters += here.size
      return { maps: maps.size, monsters, lastHits: lastHits.size, names: names.size }
    },
  }
}
