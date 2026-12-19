// @ts-check
// Atelier (spec 01, "Overheard in town"): the observer, one of the two modules allowed to touch
// bots (perform.mjs, in phase 1d, is the other). It turns what a bot is and sees into plain data for the engine:
// where it stands, its facts, whether it is busy or free, and the players within hearing. It installs the wrapper
// round each bot's `say`, which asks the engine what to say and then speaks through the upstream's own `say`. And
// it notes when a bot hands a finished quest in, which his life memories can't tell from a quest just taken.
//
// It reads only public fields of his Bot (server/bots.mjs), and the seam tests fail when a rebase renames one. It
// must not make a bot do anything but say the line it was about to say, or a card's line in its place; it must not
// decide what is said (swap.mjs and director.mjs do), keep a bot's values past the moment, or let an error out
// into his code. For the director it gives plain views of the maps with a player on them, and for the performer
// the bot behind a username.
//
// For Being understood (spec 02) it also puts `understand` on each bot it wraps: the function the three marked
// lines in his chat handlers call. It turns the chat event into plain data and asks the slice (understand/index.mjs)
// whether it takes the message; it never throws and answers false on any error, so his reply runs. It gives the
// slice plain views too: the bots and players round a cell, and one bot as an answer reads it.
//
// For Being noticed (spec 02, phase 2f) it keeps one listener in the `waiters` of each bot the slice's pass names
// (bots in town within reach of a player), turns the five events the slice reads into plain data, and takes every
// listener away when the slice is off. It decides nothing about them: notice/index.mjs does.
import { performance } from "node:perf_hooks"
import { levelOf, wear } from "../../../../server/bots/builds.mjs"
import { distance, facingDirection } from "../../../../server/bots/navigation.mjs"
import { giverOf, questDone, questFailed } from "../../../../server/bots/quests.mjs"
import { socialReply } from "../../../../server/bots/social.mjs"
import { memoryGreeting } from "../../../../server/world/life.mjs"
import { routineRole, townZones } from "../../../../server/bots/world.mjs"
import { emoteReach } from "./notice/react.mjs"
import { listenerKey } from "./pace.mjs"

/**
 * @typedef {import("./facts.mjs").Cell} Cell
 * @typedef {{ key: string, id: number, name: string, at: Cell }} Player  a player character a bot sees
 * @typedef {(text: string, look: (reach: number) => import("./swap.mjs").Look) => string | undefined} Decide
 * @typedef {{ original: (text: string) => unknown, wrapper: (text: string) => unknown, understand: (...args: any[]) => boolean, questDoneAt?: number, done: Map<number, boolean> }} Notes
 *
 * A chat message as one bot heard it (spec 02), plain: what the slice decides from.
 * @typedef {object} Heard
 * @property {"whisper" | "public" | "party"} channel
 * @property {string} username  the bot that heard it
 * @property {string} name  its character name
 * @property {string} map
 * @property {Cell | undefined} at
 * @property {string} text  as the packet carries it: "Name : text" in public and party chat
 * @property {{ name: string, id?: number, accountId?: number, at?: Cell }} from  the speaker
 * @property {{ name: string, bots: string[], players: number } | undefined} party  for party chat: its name, the roster
 *   bots in it that are online, and the other online players besides the speaker
 * @property {boolean} fighting  a target set, or hit in the last 5 seconds
 * @property {boolean} silent  for a whisper: his code would say nothing to it (no memory greeting, no social reply)
 * @property {string} [remembered]  for a whisper: his memory greeting for the sender, which his fallback would say to
 *   anything they whisper (Atelier's greetings, 2026-12-18, say it only as a greeting)
 * @property {string} [his]  for a whisper: his `socialReply` to it, the answer a stranger gets
 * @property {boolean} [partner]  for a whisper: the sender is in the bot's party
 *
 * A bot round a cell, for choosing who answers the crowd, or who notices a player (`busy`: spec 01's busy; `casting`:
 * casting, or with buffs a player asked for still to cast, his `buffOrders`).
 * @typedef {{ username: string, name: string, at: Cell, free: boolean, fighting: boolean, busy?: boolean, casting?: boolean, sitting?: boolean, settled?: boolean, role?: string, partied?: boolean }} Near
 *   `sitting`, `settled` (in its town routine on its home map) and `role` (the routine his `#soloTick` runs it in):
 *   for Being noticed's sitting together (phase 2g)
 *
 * A unit a bot sees, plain (Being noticed): its kind and name as his `units` keep them, where it stands, his
 * `facing` for it, the job its last `entity` packet showed, whether it is in the bot's party, and whether it is a
 * roster bot (or a server-side shell player, which joins `names` too).
 * @typedef {{ id: number, kind: number, name: string, at: Cell | undefined, facing: number | undefined, job: number | undefined, party: boolean, bot: boolean }} SeenUnit
 *
 * An event a listener kept for Being noticed (spec 02, phase 2f), plain. `unit` is the player it is about: the
 * caster of a `cast` or `skillEffect` on the bot (none when the effect names the bot as its own caster, `self`), the
 * one who levelled, changed class or showed an emote.
 * @typedef {object} Noticed
 * @property {"cast" | "castCancel" | "skillEffect" | "levelUp" | "look" | "emote" | "posture"} type
 * @property {number} at  wall clock, ms
 * @property {{ username: string, name: string, accountId: number, map: string, at: Cell | undefined, busy: boolean, fighting: boolean, casting: boolean, walking: boolean }} noticer
 *   the bot whose listener kept it
 * @property {SeenUnit} [unit]
 * @property {number} [skill]
 * @property {number} [duration]  a cast's time, ms
 * @property {number} [amount]  a skill effect's amount (Heal's)
 * @property {boolean} [ok]
 * @property {boolean} [self]  the effect names the bot as its own caster, or the cast is the bot's own
 * @property {boolean} [jobLevel]  a job level rather than a base level
 * @property {number} [value]  the new class of a `look` part 0
 * @property {number} [emote]
 * @property {boolean} [sitting]  for a `posture`: whether the player sat down or stood up
 * @property {Cell[]} [others]  for an emote: every other unit within 4 cells of the player; left out when the player
 *   doesn't stand within 3 cells of this bot facing it, so no other bot that saw the emote looks at its units
 *
 * A wrapped bot on a map with a player on it, as the director sees it: plain data, never a bot.
 * @typedef {object} Stand
 * @property {string} username
 * @property {string} name  its character name
 * @property {Cell} at
 * @property {boolean} free  may be cast: not busy, and sitting or standing still (spec 01, "The director")
 * @property {boolean} sitting
 * @property {boolean} [walking]  on its way somewhere: why a bot that isn't busy isn't free, for the director's counts
 * @property {string} [kind]  what it is doing in this town (`kindOf`), for the director's counts and the census
 * @property {{ what: "tour" | "rest", until: number }} [spell]  the tour or the rest it is on, and when that ends (wall
 *   clock), for the census: a stroll changes a bot's kind for a moment, and never its tour
 * @property {boolean} settled  in its town routine on its home map, the one place the short hold reaches
 * @typedef {{ speakers: Stand[], players: Map<string, Player> }} Scene  one map: its bots and the players they see
 *
 * One bot now, for the checks before each beat of an exchange.
 * @typedef {object} Standing
 * @property {string} map
 * @property {string} [name]  its character name
 * @property {Cell | undefined} at
 * @property {boolean} busy
 * @property {boolean} free
 * @property {Player[]} listeners  the players within the reach asked for
 */

/** One listener call in this many is timed, as the witness times its own (witness.mjs). */
export const earSample = 16

/**
 * The observer of one bot process.
 * @param {object} world  what the upstream's `runBots` shares
 * @param {any[]} world.bots  his list of signed-in bots, which grows as they join
 * @param {Set<string>} world.humanMaps  the maps with a player on them (his `refreshHumanMaps`)
 * @param {Set<string>} world.names  every roster bot's character name, which tells bots from players
 * @param {(bot: import("./voices.mjs").Castable) => import("./voices.mjs").Cast | undefined} [world.castOf]  the layer's
 *   book of voices: a bot's voice as first given, kept for good
 * @param {() => boolean} [world.castVisitors]  the host's setting, read at every look: whether a visitor on a tour and a
 *   bot resting away from home may be cast (the cast-anyone-in-town spec, phase 2a). Left out, they may not, as before
 */
export function createObserver({ bots, humanMaps, names, castOf, castVisitors = () => false }) {
  /** What the layer keeps about each wrapped bot. @type {Map<any, Notes>} */
  const wrapped = new Map()
  /** Being understood's ear (spec 02): set by the layer at start, so a bot wrapped before it answers false. @type {((heard: Heard) => boolean) | undefined} */
  let hear
  /** Where the slice's own errors go. @type {(where: string, error: unknown) => void} */
  let hearFault = () => {}
  /** Whether the slice listens now: read before a chat event is turned into data, so a switch that is off costs nothing. */
  let listening = () => false
  /**
   * Gear links: when to read a message's item links as words, and how. Asked before the message is read, so with
   * nothing to protect the hook still costs nothing. @type {{ when: () => boolean, of: (text: string) => string }}
   */
  let asWords = { when: () => false, of: text => text }
  /**
   * NPC sightings by map and shown names, kept 10 seconds: NPCs stand still, and an answer asks on every reply
   * (spec 02, "the small per-map sightings list"). @type {Map<string, { at: number, cells: Cell[] }>}
   */
  const sightings = new Map()
  /** The wrapped bots by account name, for the director's and the performer's questions about one bot. @type {Map<string, any>} */
  const byUsername = new Map()
  /** How many of `bots` were looked at; the list only grows. */
  let next = 0
  /** The maps where a signed-in bot sees a player, from the last pass over his list, and when it was taken (wall ms). */
  let peopled = { at: -Infinity, maps: /** @type {Set<string>} */ (new Set()) }

  /**
   * Where a bot is now. Its `position` is where its walk ends, so a walking bot is placed part-way along the
   * straight line of its walk, as his private `#livePosition` does from the same public fields.
   * @param {any} bot
   * @param {number} now
   * @returns {Cell | undefined}
   */
  function cellOf(bot, now) {
    const { walkFrom, walkTo, walkStart, walkEnd, position } = bot
    if (!walkFrom || !walkTo || now >= walkEnd || walkEnd <= walkStart) return position ? { x: position.x, y: position.y } : undefined
    const part = Math.max(0, Math.min(1, (now - walkStart) / (walkEnd - walkStart)))
    return { x: Math.round(walkFrom.x + (walkTo.x - walkFrom.x) * part), y: Math.round(walkFrom.y + (walkTo.y - walkFrom.y) * part) }
  }

  /** His `#withParty`, from the same public fields: some other online member of its party is a player. @param {any} bot */
  const withPlayers = bot => {
    if (!bot.party?.members) return false
    for (const member of bot.party.members.values()) if (member.online && member.accountId !== bot.accountId && !names.has(member.name)) return true
    return false
  }

  /** In a fight: a target set, or hit in the last 5 seconds (spec 02, "Which bots act"). @param {any} bot @param {number} now */
  const fighting = (bot, now) => Boolean(bot.target) || now - (bot.lastHitAt ?? 0) < 5000

  /**
   * A chat event as plain data (spec 02). Public chat names its speaker by unit id, a whisper by name, party chat by
   * account id among the party's members.
   * @param {any} bot
   * @param {"whisper" | "public" | "party"} channel
   * @param {any} event
   * @param {any} [speaker]  his unit for the speaker, which his public handler has already found
   * @returns {Heard}
   */
  function heardOf(bot, channel, event, speaker) {
    const now = Date.now()
    const text = String(event?.text ?? "")
    /** @type {Heard["from"]} */
    let from
    /** @type {Heard["party"]} */
    let party
    if (channel === "whisper") from = { name: String(event.from ?? "") }
    else if (channel === "public") {
      const unit = speaker ?? bot.units?.get(event.id)
      const cell = unit?.position ?? unit?.to
      // A player's unit id is their account id, as his code assumes (`server/bots.mjs` sets a leader's position
      // from the unit with the leader's account id), so a hirer asking in public is known by account.
      from = { name: String(unit?.name ?? ""), id: event.id, accountId: typeof event.id === "number" ? event.id : undefined, at: cell ? { x: cell.x, y: cell.y } : undefined }
    } else {
      const members = bot.party?.members
      const sender = members?.get(event.accountId)
      const name = sender?.name ?? (text.includes(" : ") ? text.slice(0, text.indexOf(" : ")).trim() : "")
      from = { name, accountId: event.accountId }
      const list = members ? [...members.values()] : []
      party = {
        name: String(bot.party?.name ?? ""),
        bots: list.filter(member => member.online && names.has(member.name)).map(member => member.name),
        players: list.filter(member => member.online && !names.has(member.name) && member.accountId !== event.accountId).length,
      }
    }
    // His whisper fallback (`#onWhisper`): a memory greeting, else his social reply. Its random pick never decides
    // whether there is one, so a fixed one is enough to ask.
    const silent = channel === "whisper" && !(bot.life && memoryGreeting(bot.life, from.name)) && !socialReply(text, bot.plan.name, bot.plan.job, () => 0)
    /** @type {Heard} */
    const heard = { channel, username: bot.plan.username, name: bot.plan.name, map: bot.map, at: cellOf(bot, now), text, from, party, fighting: fighting(bot, now), silent }
    if (channel === "whisper") {
      heard.remembered = (bot.life && memoryGreeting(bot.life, from.name)) || undefined
      heard.his = socialReply(text, bot.plan.name, bot.plan.job, typeof bot.random === "function" ? bot.random : Math.random)
      heard.partner = [...bot.party?.members?.values?.() ?? []].some(member => member.name === from.name)
    }
    return heard
  }

  /**
   * The function his chat handlers call (spec 02, "The hooks"): true when the slice took the message. It never
   * throws; on any error it answers false and his reply runs.
   * @param {any} bot
   */
  const understandFor = bot => (/** @type {any} */ channel, /** @type {any} */ event, /** @type {any} */ speaker) => {
    // HOOK-LIMITED: this borrows Being understood's three marked lines (public, party, whisper) to reach the message his
    // own replies read next, because no hook of gear links' own runs at the top of his bots' event handling. So guild
    // chat isn't reached (players send words there; share-links.mjs guildBound), and it runs only while Being
    // understood or his AI is on. With a hook: one marked line at the top of #event in server/bots.mjs would read every
    // chat event's links as words, for every channel.
    // Gear links: a player's item links are read as the words they show, in the very message his handler goes on with,
    // so his own replies after this line (his AI's among them) read "+7 Buckler", never the code. Only when that
    // matters (asWords.when): with Being understood and his AI both off, the message is not read here at all.
    try {
      if (asWords.when() && typeof event?.text === "string") {
        const words = asWords.of(event.text)
        if (words !== event.text) event.text = words
      }
    } catch {}
    try {
      if (!hear || !listening()) return false
      return hear(heardOf(bot, channel, event, speaker)) === true
    } catch (error) {
      try {
        hearFault("the understand hook", error)
      } catch {}
      return false
    }
  }

  /**
   * Whether a bot has its hands full with something his `#isFree` also rules out since v0.11.0 (server/bots.mjs):
   * a trade with another bot under way, an NPC it has just touched, or a craft at the workshop (bots/workshop.mjs,
   * 8 seconds). Such a bot is busy, so it is neither cast nor given a line.
   * @param {any} bot
   */
  const occupied = bot => Boolean(bot.worldTrade || bot.touchedNpc || bot.crafting)

  /**
   * Whether a bot is busy (spec 01: "Busy bots don't speak"): dead, in an NPC dialog, in a party, at a stall, on
   * an errand, under a guild's order, or signed out.
   * @param {any} bot
   */
  const busy = bot => Boolean(bot.dead || bot.busyDialog || bot.party || bot.marketOpen || bot.errand || bot.guildOrder || bot.session?.idle || occupied(bot))

  /**
   * Whether the director may cast a bot (spec 01, "The director"): not busy, not a hired companion, not on a trip
   * to another town, standing or sitting still, and not a battleground bot.
   * @param {any} bot
   * @param {number} now
   */
  const free = (bot, now, visitors = false) => !busy(bot) && !bot.companion && (!bot.worldExplore || (visitors && visiting(bot, now))) && now >= (bot.walkEnd ?? 0) && bot.plan?.role !== "battleground"

  /**
   * Whether a bot is a visitor here: on a trip whose place is this town, with time left on it, and in a town role.
   * That is a wanderer's city tour (server/bots.mjs, the wanderer branch of `#soloTick`): its home for the tour is
   * the town visited, so it runs the town routine there and the hold reaches it. A tour that has run out is not
   * cleared until the bot's next tick, up to 25 seconds on, and then it walks home at once: such a bot is
   * travelling. A hunter-role bot never tours a town today (his "explore" goal picks hunting zones); if a rebase
   * gave one a town, it would run the hunting loop there, so the role is asked too.
   * @param {any} bot
   * @param {number} now
   */
  const visiting = (bot, now) => bot.worldExplore?.zone?.map === bot.map && bot.worldExplore.until > now && routineRole(bot.plan.role, bot.map) !== "hunter"

  /**
   * Whether a bot is in the town routine of its home map, the one place the short hold reaches (the marked line in
   * his `#soloTick`, server/bots.mjs): his `routineRole` sends a hunter, and anyone out in a field, to the hunting
   * loop instead, and a bot away from home is on its way back.
   * @param {any} bot
   */
  const settled = bot => routineRole(bot.plan.role, bot.map) !== "hunter" && (!bot.plan.home?.map || bot.plan.home.map === bot.map)

  /**
   * The routine his `#soloTick` runs a bot in (server/bots.mjs): a support bot whose life goal is to help, in a town,
   * is a town Priest ("buffer"); anyone else as his `routineRole` says. A seam test pins his expression.
   * @param {any} bot
   */
  const townRole = bot => (bot.life?.goal === "help" && bot.job?.archetype === "support" && townZones.some(zone => zone.map === bot.map) ? "buffer" : routineRole(bot.plan.role, bot.map))

  /**
   * What a bot is doing in the town it stands in: for counting (census.mjs), for the director's reasons a bot wasn't
   * cast, and, with the host's `castVisitors` on, for who may be cast (`standing`). In the order his main loop and `#soloTick` decide (server/bots.mjs): a party,
   * a hired companion, a stall, an errand, something that stops it (dead, an NPC dialog, a guild's order), then where
   * it is going. `travelling`: away from home and walking back, or setting off on a trip. `visitor`: on a trip whose
   * place is this town (a wanderer's city tour), so it runs the town routine here. `resting`: away from home and
   * sitting out a rest (its life goal), a hunter between hunts among them. `idleHunter`: away from home with no way
   * back for now, or a hunter with no field, so the hunting loop runs with nothing to hunt. `routine`: at home.
   * @param {any} bot
   * @param {number} now
   */
  const kindOf = (bot, now) => {
    if (bot.party) return "party"
    if (bot.companion) return "companion"
    if (bot.marketOpen) return "vendor"
    if (bot.errand) return "errand"
    if (bot.dead || bot.busyDialog || bot.guildOrder || occupied(bot)) return "busy"
    const visitor = visiting(bot, now)
    const away = Boolean(bot.plan.home?.map && bot.plan.home.map !== bot.map)
    const walking = now < (bot.walkEnd ?? 0)
    if ((bot.worldExplore && !visitor) || (away && !visitor && walking)) return "travelling"
    if (walking) return "walking"
    if (visitor) return "visitor"
    if (away) return bot.life?.goal === "rest" && bot.sitting === true ? "resting" : (bot.homeUnreachableUntil ?? 0) > now ? "idleHunter" : "travelling"
    return routineRole(bot.plan.role, bot.map) === "hunter" ? "idleHunter" : "routine"
  }

  /**
   * Whether the director may cast a bot in a held exchange, with its kind and the tour or rest it is on. A town's
   * own bot in its routine may be, as always. With the host's `castVisitors` setting on, so may a visitor on a tour,
   * which runs the town routine in the town it visits (so the hold in `#soloTick` reaches it; being free, it may also
   * say a solo line and counts in the pace, like anyone standing there), and a bot resting
   * away from home, which sits in the rest branch for 90 to 270 seconds. Castable is by kind and nothing wider: a
   * traveller stands still too (just arrived, on a portal, waiting for a Kafra), and must not be stopped on its way.
   * @param {any} bot
   * @param {number} now
   * @param {boolean} visitors  the host's setting
   */
  const standing = (bot, now, visitors) => {
    const kind = kindOf(bot, now)
    // A tour is timed whatever the visitor is doing this second (a stroll makes it "walking" for a moment). A rest is
    // timed only while the bot is resting: its life goal is "rest" just as well while it travels, runs an errand or
    // stands in a party, and none of that is a rest (the test world of 2026-12-14 counted 701 such "rests" of 30
    // seconds where 50 real ones lasted 153).
    const spell = visiting(bot, now) ? { what: /** @type {const} */ ("tour"), until: bot.worldExplore.until }
      : kind === "resting" && Number.isFinite(bot.life?.goalUntil) ? { what: /** @type {const} */ ("rest"), until: bot.life.goalUntil } : undefined
    return { settled: settled(bot) || (visitors && (kind === "visitor" || kind === "resting")), kind, spell }
  }

  /**
   * What a bot carries, for `speaker.carries`: the ids in its bag that it isn't wearing (his `inventory`, filled
   * from the game's packets). Read only when a card asks, since a bag holds dozens of entries.
   * @param {any} bot
   * @returns {Iterable<number> | undefined}
   */
  const carriesOf = bot => {
    const bag = bot.inventory
    if (!(bag instanceof Map)) return undefined
    return {
      *[Symbol.iterator]() {
        for (const item of bag.values()) if (item && Number.isInteger(item.id) && item.count > 0 && !item.equipped) yield item.id
      },
    }
  }

  /**
   * A bot's plain view for its speaker facts. The job's id goes with its name, and the family comes from the id.
   * The job is the one the bot plays now (`bot.job`), not its roster's: since his v0.11.0 an apprentice
   * (bots/careers.mjs) is a Knight or an Assassin in the roster while it is still a Novice, a Swordsman or a Thief,
   * so its roster job would give it a Knight's lines at Level 1. A job outside his 26 has no class family and no
   * level band, so only cards that ask for neither fit it.
   * @param {any} bot @param {Notes} notes @returns {import("./facts.mjs").SpeakerView}
   */
  const viewOf = (bot, notes) => ({
    username: bot.plan.username, job: bot.job?.name ?? bot.plan.job, jobId: bot.job?.id, role: bot.plan.role, level: levelOf(bot.plan), sitting: bot.sitting === true, map: bot.map,
    home: bot.plan.home?.map, life: bot.life, questDoneAt: notes.questDoneAt, carries: carriesOf(bot),
    cast: castOf?.({ username: bot.plan.username, job: bot.plan.job, temperament: bot.life?.temperament, aspiration: bot.life?.aspiration }),
  })

  /**
   * The players a bot sees, as his `refreshHumanMaps` finds them: units of kind 0 that are neither the bot itself
   * nor a name on the roster. With `at` and `reach`, only those in the square `reach` cells round `at`, which is
   * who hears a line said there (rAthena's clif_send, AREA_CHAT_WOC).
   * @param {any} bot
   * @param {Cell} [at]
   * @param {number} [reach]
   * @returns {Player[]}
   */
  function playersSeen(bot, at, reach = 0) {
    /** @type {Player[]} */
    const found = []
    for (const unit of bot.units.values()) {
      if (unit.kind !== 0 || unit.id === bot.accountId || !unit.name || names.has(unit.name)) continue
      const cell = unit.position ?? unit.to
      if (!cell) continue
      if (at && (Math.abs(cell.x - at.x) > reach || Math.abs(cell.y - at.y) > reach)) continue
      found.push({ key: listenerKey(unit.id, unit.name), id: unit.id, name: unit.name, at: { x: cell.x, y: cell.y } })
    }
    return found
  }

  /**
   * A bot at the moment it speaks, as plain data.
   * @param {any} bot
   * @param {Notes} notes
   * @param {number} reach  how far its line is heard; 0 to leave the players out
   * @returns {import("./swap.mjs").Look}
   */
  function look(bot, notes, reach) {
    const now = Date.now()
    const at = cellOf(bot, now)
    const plan = bot.plan
    const listeners = reach > 0 && at ? playersSeen(bot, at, reach) : []
    return {
      username: plan.username, name: plan.name, map: bot.map, at, busy: busy(bot), view: viewOf(bot, notes),
      // Not asked of his `humanMaps`: that set is up to 3 seconds behind a player who has just arrived.
      listeners,
      // A player within reach, or one some bot on the map sees. Not his `humanMaps`: it also names the map of every bot
      // whose party holds a player anywhere, which would keep an empty map chattering (the fix round's review). Asked
      // only with a reach, as the players are: the swap asks with none when it only applies the fix.
      peopled: reach > 0 && (listeners.length > 0 || Boolean(bot.map && peopledMaps(now).has(bot.map))),
    }
  }

  /** How old the maps with a seen player may be, ms: his `humanMaps` is refreshed this often too, so a player who has just arrived waits no longer than there. */
  const peopledFor = 3000
  /**
   * The maps where a signed-in bot sees a player, taken again when older than `peopledFor`. The pass looks at every
   * bot, not only those on his `humanMaps`, which would add its own 3 seconds to a new player's wait; a map is
   * looked at only until one bot there sees someone. It runs only when a line is decided on a map with no listener.
   * @param {number} now  wall clock, ms
   */
  function peopledMaps(now) {
    if (now - peopled.at < peopledFor) return peopled.maps
    /** @type {Set<string>} */
    const maps = new Set()
    for (const bot of bots) {
      if (!bot.map || maps.has(bot.map) || bot.session?.idle) continue
      for (const unit of bot.units.values()) {
        if (unit.kind === 0 && unit.id !== bot.accountId && unit.name && !names.has(unit.name)) {
          maps.add(bot.map)
          break
        }
      }
    }
    peopled = { at: now, maps }
    return maps
  }

  /**
   * Wraps one bot's `say`. The wrapper is the bot's own property, over the method of his class, so every
   * `this.say(...)` in his code comes through it; what it says goes through the method it captured, so nothing the
   * fork says comes through the wrapper again. On any error it says his text unchanged.
   * @param {any} bot
   * @param {Decide} decide
   * @param {(where: string, error: unknown) => void} fault
   */
  function wrap(bot, decide, fault) {
    if (wrapped.has(bot) || bot.plan?.role === "battleground" || typeof bot.say !== "function") return false
    const original = bot.say
    /** @type {Notes} */
    const notes = { original, wrapper: original, understand: understandFor(bot), done: new Map() }
    notes.wrapper = function say(/** @type {string} */ text) {
      let line = /** @type {string | undefined} */ (text)
      try {
        line = decide(text, reach => look(bot, notes, reach))
      } catch (error) {
        line = text
        try {
          fault("the say wrapper", error)
        } catch {}
      }
      return line === undefined ? undefined : original.call(bot, line)
    }
    bot.say = notes.wrapper
    bot.understand = notes.understand
    wrapped.set(bot, notes)
    byUsername.set(bot.plan.username, bot)
    return true
  }

  // Being noticed (spec 02, phase 2f): one listener in the `waiters` of each bot the slice's pass chose, and none
  // anywhere else. His `#event` hands every event to `waiters` last, with no catch of its own, and a throw there
  // closes that bot's connection, so the listener catches everything. It keeps five event types and returns at once
  // for the rest; one call in `earSample` is timed, for the slice's line in the meter.
  /** The listener on each bot that has one. @type {Map<any, (event: any) => void>} */
  const ears = new Map()
  /** Where the listeners send what they keep, and where their errors go. */
  let earHear = /** @type {(seen: Noticed) => void} */ (() => {})
  let earFault = /** @type {(where: string, error: unknown) => void} */ (() => {})
  const earCost = { calls: 0, kept: 0, sampled: 0, sampledMs: 0 }

  /**
   * A unit a bot sees, as plain data; undefined when it isn't there.
   * @param {any} bot
   * @param {number} id
   * @returns {SeenUnit | undefined}
   */
  function seenUnit(bot, id) {
    const unit = bot.units?.get(id)
    if (!unit) return undefined
    const cell = unit.position ?? unit.to
    const name = typeof unit.name === "string" ? unit.name : ""
    return {
      id, kind: unit.kind, name, at: cell ? { x: cell.x, y: cell.y } : undefined, facing: unit.facing, job: unit.job,
      party: Boolean(bot.party?.members?.has?.(id)), bot: names.has(name),
    }
  }

  /**
   * One of the five events as plain data for the slice, or undefined when it can't be about this bot noticing a
   * player: the cheap checks of who it names come first.
   * @param {any} bot
   * @param {any} event
   * @returns {Noticed | undefined}
   */
  function noticedOf(bot, event) {
    const self = bot.accountId
    /** @type {SeenUnit | undefined} */
    let unit
    switch (event.type) {
      case "cast":
        if (event.target !== self) return undefined
        // The bot's own cast on itself is kept too: it clears what a player's earlier cast of that skill left.
        if (event.source !== self) unit = seenUnit(bot, event.source)
        break
      case "castCancel":
        if (event.id === self) return undefined
        unit = seenUnit(bot, event.id)
        break
      case "skillEffect":
        if (event.target !== self) return undefined
        // Kyrie Eleison names its target as its own caster (rAthena kyrieeleison.cpp): then there is no other unit.
        if (event.source !== self) unit = seenUnit(bot, event.source)
        break
      case "levelUp":
      case "emote":
        if (event.id === self) return undefined
        unit = seenUnit(bot, event.id)
        break
      case "look":
        if (event.part !== 0 || event.id === self) return undefined
        unit = seenUnit(bot, event.id)
        break
      case "posture":
        if (event.id === self) return undefined
        unit = seenUnit(bot, event.id)
        break
      default:
        return undefined
    }
    // Only a player's acts are noticed: a pet's emotion and a monster's level up come with their own ids.
    const own = event.type === "skillEffect" || (event.type === "cast" && event.source === self)
    if (!own && (!unit || unit.kind !== 0 || !unit.name || unit.bot)) return undefined
    const now = Date.now()
    /** @type {Noticed} */
    const seen = {
      type: event.type, at: now,
      noticer: {
        username: bot.plan.username, name: bot.plan.name, accountId: self, map: bot.map, at: cellOf(bot, now),
        busy: busy(bot), fighting: fighting(bot, now), casting: (bot.buffOrders?.length ?? 0) > 0 || (bot.castingUntil ?? 0) > now,
        walking: now < (bot.walkEnd ?? 0),
      },
      unit,
    }
    if (event.type === "cast") Object.assign(seen, { skill: event.skill, duration: event.duration ?? 0, self: event.source === self })
    else if (event.type === "skillEffect") Object.assign(seen, { skill: event.skill, amount: event.amount, ok: event.ok === true, self: event.source === self })
    else if (event.type === "levelUp") seen.jobLevel = event.job === true
    else if (event.type === "look") seen.value = event.value
    else if (event.type === "posture") seen.sitting = event.sitting === true
    else if (event.type === "emote") {
      seen.emote = event.emote
      // The units round the player, for the slice's question of whom an emote is aimed at: looked at only by a bot
      // the player stands close to and faces (one step either side), since a crowd of bots sees every emote.
      const at = unit?.at
      const me = seen.noticer.at
      const facing = unit?.facing
      if (at && me && facing !== undefined && distance(at, me) <= emoteReach && [0, 1, 7].includes((facingDirection(at, me) - facing + 8) % 8)) {
        /** @type {Cell[]} */
        const others = []
        for (const other of bot.units.values()) {
          if (other.id === event.id) continue
          const cell = other.position ?? other.to
          if (cell && Math.abs(cell.x - at.x) <= 4 && Math.abs(cell.y - at.y) <= 4) others.push({ x: cell.x, y: cell.y })
        }
        seen.others = others
      }
    }
    return seen
  }

  /** @param {any} bot */
  function earFor(bot) {
    return (/** @type {any} */ event) => {
      const type = event?.type
      const timed = ++earCost.calls % earSample === 0
      const from = timed ? performance.now() : 0
      if (type === "cast" || type === "castCancel" || type === "skillEffect" || type === "levelUp" || type === "look" || type === "emote" || type === "posture") {
        try {
          const seen = noticedOf(bot, event)
          if (seen) {
            earCost.kept++
            earHear(seen)
          }
        } catch (error) {
          try {
            earFault("a noticing listener", error)
          } catch {}
        }
      }
      if (timed) {
        earCost.sampled++
        earCost.sampledMs += performance.now() - from
      }
    }
  }

  /** Takes one bot's listener away. @param {any} bot */
  function deafen(bot) {
    const ear = ears.get(bot)
    if (!ear) return
    ears.delete(bot)
    try {
      // His `until` replaces the list instead of changing it, so the listener is taken off the same way.
      if (Array.isArray(bot.waiters)) bot.waiters = bot.waiters.filter((/** @type {unknown} */ item) => item !== ear)
    } catch {}
  }

  return {
    /**
     * Wraps the bots that joined since the last look: they sign in over several minutes with no event to say so.
     * @param {Decide} decide
     * @param {(where: string, error: unknown) => void} fault
     * @returns {number} how many were wrapped
     */
    wrapNew(decide, fault) {
      let added = 0
      if (next > bots.length) next = 0
      for (; next < bots.length; next++) if (wrap(bots[next], decide, fault)) added++
      return added
    },
    /** Gives every bot its own `say` back. */
    unwrap() {
      for (const bot of [...ears.keys()]) deafen(bot)
      for (const [bot, notes] of wrapped) {
        if (bot.say === notes.wrapper) delete bot.say
        if (bot.understand === notes.understand) delete bot.understand
      }
      wrapped.clear()
      byUsername.clear()
      next = 0
    },
    /** How many bots are wrapped. */
    count: () => wrapped.size,
    /**
     * Being noticed's pass (spec 02, phase 2f): a listener on every wrapped bot, signed in, on a map `town` accepts,
     * within `reach` cells of a player it sees, and none on any other bot. With `town` undefined, every listener is
     * taken away.
     * @param {((map: string) => boolean) | undefined} town
     * @param {number} reach
     * @param {(seen: Noticed) => void} hear
     * @param {(where: string, error: unknown) => void} fault
     * @returns {number} how many bots carry a listener now
     */
    ears(town, reach, hear, fault) {
      earHear = hear
      earFault = fault
      if (!town) {
        for (const bot of [...ears.keys()]) deafen(bot)
        return 0
      }
      const now = Date.now()
      for (const [bot] of wrapped) {
        // A bot's own units are everything within its view (rAthena's area_size, 14 cells by default), so the first
        // player among them within `reach` settles it: one scan of one bot's units, stopping early, and none at all
        // on a map without a player (his `humanMaps`) or outside a town.
        let wanted = false
        if (!bot.session?.idle && bot.map && humanMaps.has(bot.map) && town(bot.map)) {
          const at = cellOf(bot, now)
          if (at) {
            for (const unit of bot.units.values()) {
              if (unit.kind !== 0 || unit.id === bot.accountId || !unit.name || names.has(unit.name)) continue
              const cell = unit.position ?? unit.to
              if (cell && distance(at, cell) <= reach) {
                wanted = true
                break
              }
            }
          }
        }
        if (wanted && !ears.has(bot) && Array.isArray(bot.waiters)) {
          const ear = earFor(bot)
          ears.set(bot, ear)
          bot.waiters.push(ear)
        } else if (!wanted && ears.has(bot)) deafen(bot)
      }
      // His list only grows (a bot that signs out stays in it, idle), so a listener outside `wrapped` is all to clear.
      for (const bot of [...ears.keys()]) if (!wrapped.has(bot)) deafen(bot)
      return ears.size
    },
    /**
     * One bot sitting with a player (Being noticed, phase 2g), as the slice checks it every pass: where it is, whether
     * it is busy, fighting or sitting, whether its rest goal keeps it seated, and the player as it sees them now
     * (undefined when it no longer sees them). Undefined when the bot is gone or signed out.
     * @param {string} username
     * @param {number} unitId
     */
    sittingView(username, unitId) {
      const bot = byUsername.get(username)
      if (!bot || bot.session?.idle) return undefined
      const now = Date.now()
      const unit = bot.units?.get(unitId)
      const cell = unit?.position ?? unit?.to
      return {
        map: bot.map, at: cellOf(bot, now), busy: busy(bot), fighting: fighting(bot, now), sitting: bot.sitting === true,
        resting: bot.life?.goal === "rest",
        player: unit && cell ? { at: { x: cell.x, y: cell.y }, sitting: unit.sitting === true } : undefined,
      }
    },
    /** How many bots carry a noticing listener. */
    earCount: () => ears.size,
    /** The listeners' own cost: calls, calls kept, and the sampled ones' time scaled to every call, ms. */
    earCost: () => ({ ...earCost, estimatedMs: earCost.sampled ? (earCost.sampledMs / earCost.sampled) * earCost.calls : 0 }),
    /**
     * Gives Being understood its ear (spec 02): what the `understand` property of every wrapped bot asks.
     * @param {(heard: Heard) => boolean} ear
     * @param {(where: string, error: unknown) => void} fault  the slice's own fault counter
     * @param {() => boolean} [on]  whether the slice listens now, asked before anything else
     * @param {{ when: () => boolean, of: (text: string) => string }} [words]  gear links: when to read a message's item
     *   links as words, and how; done in the message the hook hands over, whether the slice listens or not
     */
    listen(ear, fault, on = () => true, words) {
      hear = ear
      hearFault = fault
      listening = on
      if (words) asWords = words
    },
    /**
     * The wrapped bots on a map within `reach` cells of a cell, by his Euclidean `distance`, that reach his public
     * chat handler (signed in, not in a party with a player: his `#event` skips those), and the players there.
     * @param {string} map
     * @param {Cell} cell
     * @param {number} reach
     * @param {{ withPlayers?: boolean }} [options]  `withPlayers`: also the bots in a party with a player, which are
     *   left out otherwise (his `#withParty` bots), for Atelier's greetings
     * @returns {{ bots: Near[], players: { name: string, at: Cell }[] }}
     */
    around(map, cell, reach, options = {}) {
      const now = Date.now()
      /** @type {Near[]} */
      const near = []
      /** @type {Map<string, { name: string, at: Cell }>} */
      const players = new Map()
      for (const [bot] of wrapped) {
        if (bot.map !== map || bot.session?.idle) continue
        const at = cellOf(bot, now)
        if (!at || distance(at, cell) > reach) continue
        const partied = withPlayers(bot)
        if (!partied || options.withPlayers) near.push({ username: bot.plan.username, name: bot.plan.name, at, free: free(bot, now), fighting: fighting(bot, now), busy: busy(bot), casting: (bot.buffOrders?.length ?? 0) > 0 || (bot.castingUntil ?? 0) > now, sitting: bot.sitting === true, settled: settled(bot), role: townRole(bot), partied })
        for (const player of playersSeen(bot)) if (distance(player.at, cell) <= reach) players.set(player.key, { name: player.name, at: player.at })
      }
      return { bots: near, players: [...players.values()] }
    },
    /**
     * One wrapped bot as an answer reads it (spec 02, "Truth"), or undefined when it is gone: its gear, level and
     * class, party and hiring, where it is going, its voice, and its map's size. Gear is undefined until its
     * inventory has arrived after sign-in, and skills until its skill list has.
     * @param {string} username
     */
    answerView(username) {
      const bot = byUsername.get(username)
      const notes = bot && wrapped.get(bot)
      if (!notes || bot.session?.idle) return undefined
      const now = Date.now()
      const position = cellOf(bot, now)
      if (!position || !bot.map) return undefined
      const bag = bot.inventory instanceof Map && bot.inventory.size ? [...bot.inventory.values()] : undefined
      const learned = bot.learnedSkills instanceof Map && bot.learnedSkills.size
        ? new Map([...bot.learnedSkills].map(([id, value]) => [id, typeof value === "number" ? value : value?.level ?? 0]))
        : undefined
      const members = bot.party?.members ? [...bot.party.members.values()].map(member => ({ name: member.name, accountId: member.accountId, online: member.online, leader: member.leader })) : undefined
      // A hirer is kept as an account and a character id (server/world/service.mjs); while the hirer leads the
      // companion's party, the party says the name too, so a whispering hirer is known by name.
      const owner = bot.companion?.owner
      // Outside a party, the hirer standing in sight is known by name from the unit with the hirer's account id.
      const ownerName = owner && (members?.find(member => member.accountId === owner.accountId)?.name ?? bot.units?.get(owner.accountId)?.name)
      const errand = bot.errand
      const target = errand?.kind === "mvp" ? errand.campaign?.[Math.max(0, errand.index ?? 0)] : undefined
      const cast = viewOf(bot, notes).cast
      return {
        username, name: bot.plan.name, map: bot.map, position, level: bot.plan.level, jobId: bot.look?.job ?? bot.job?.id, jobLevel: bot.jobLevel ?? bot.job?.jobLevel, // His apprentices carry their real Job Level in `jobLevel`; every other bot has its build's.
        equipped: bag?.filter(item => item.equipped && item.equipped !== wear.arrow).map(item => ({ id: item.id, refine: item.refine ?? 0, location: item.equipped, cards: item.cards ?? [] })),
        skills: learned, sp: bot.sp, maxSp: bot.maxSp,
        party: { role: bot.plan.role, accountId: bot.accountId, party: members ? { members } : undefined, companion: bot.companion ? { owner: owner ? { accountId: owner.accountId, name: ownerName } : undefined, benched: Boolean(bot.companion.benched) } : undefined },
        going: {
          map: bot.map, home: bot.plan.home?.map,
          errand: errand ? {
            kind: errand.kind, step: errand.steps?.[0],
            giver: errand.giver ? { npc: errand.giver.npc, map: errand.giver.map, mob: errand.giver.mob } : undefined,
            mvp: target ? { mob: target.mob?.id, map: target.spawn?.map } : undefined, ground: errand.ground?.map,
          } : undefined,
          explore: bot.worldExplore?.zone?.map, routeGoal: bot.route?.goal, resting: bot.sitting === true && bot.life?.goal === "rest",
        },
        voices: cast ? new Set([cast.voice, ...(cast.leaning ? [cast.leaning] : [])]) : undefined,
        size: bot.grid?.width && bot.grid?.height ? { width: bot.grid.width, height: bot.grid.height } : undefined,
      }
    },
    /** The account name of a wrapped bot with this character name, or undefined. @param {string} name */
    usernameOf(name) {
      for (const [bot] of wrapped) if (bot.plan.name === name) return /** @type {string} */ (bot.plan.username)
      return undefined
    },
    /**
     * The cells of NPCs by these names that wrapped bots on a map see now (spec 02: Bifrost's Warper, Healer & Buffer
     * and Job Master are named only where a bot has seen one). An NPC's name may carry a hidden "#suffix", which
     * the game does not show.
     * @param {string} map
     * @param {readonly string[]} shown  the names as the game shows them
     * @returns {Cell[]}
     */
    npcsSeen(map, shown) {
      const key = `${map}|${shown.join("|")}`
      const now = Date.now()
      const kept = sightings.get(key)
      if (kept && now - kept.at < 10000) return kept.cells
      /** @type {Map<string, Cell>} */
      const found = new Map()
      for (const [bot] of wrapped) {
        if (bot.map !== map || bot.session?.idle) continue
        for (const unit of bot.units.values()) {
          if (unit.kind === 0 || typeof unit.name !== "string") continue
          const name = unit.name.split("#")[0].trim()
          const cell = unit.position ?? unit.to
          if (cell && shown.includes(name)) found.set(`${cell.x},${cell.y}`, { x: cell.x, y: cell.y })
        }
        if (found.size) break
      }
      const cells = [...found.values()]
      if (sightings.size > 500) sightings.clear()
      sightings.set(key, { at: now, cells })
      return cells
    },
    /**
     * Where a player a bot sees stands now, or undefined when the bot is gone or no longer sees them: a crowd
     * answer handed to the next bot is measured from here (the review of 2b).
     * @param {string} username
     * @param {number} unitId
     * @returns {Cell | undefined}
     */
    cellOfUnit(username, unitId) {
      const bot = byUsername.get(username)
      if (!bot || bot.session?.idle) return undefined
      const unit = bot.units?.get(unitId)
      const cell = unit?.position ?? unit?.to
      return cell ? { x: cell.x, y: cell.y } : undefined
    },
    /** Whether a bot is in a fight now (spec 02, "Which bots act"). @param {string} username */
    fightingNow(username) {
      const bot = byUsername.get(username)
      return Boolean(bot && fighting(bot, Date.now()))
    },
    /** A bot's job id, for the matcher's smith rule, without building its whole answer view. @param {string} username */
    jobIdOf(username) {
      const bot = byUsername.get(username)
      return bot ? (bot.look?.job ?? bot.job?.id) : undefined
    },
    /**
     * Whether a player stands within `reach` of a bot now, by his `distance`, and where: for a crowd answer's check
     * before it is said (spec 02: the asker may have walked out of hearing).
     * @param {string} username
     * @param {number} unitId
     * @param {number} reach
     */
    within(username, unitId, reach) {
      const bot = byUsername.get(username)
      if (!bot || bot.session?.idle) return false
      const unit = bot.units?.get(unitId)
      const cell = unit?.position ?? unit?.to
      const at = cellOf(bot, Date.now())
      return Boolean(cell && at && distance(at, cell) <= reach)
    },
    /**
     * Notes the quests handed in since the last look: a quest whose kills were all counted has left the bot's
     * Quest Log. One whose giver's favor was spoiled meanwhile (Myu's Wild Roses) only left it, as his own hand-in
     * tells them apart (`questFailed`). A signed-out bot is skipped, since its Quest Log is sent again on sign-in.
     * @param {number} now  wall clock, ms, the clock his life memories use
     */
    noteQuests(now) {
      for (const [bot, notes] of wrapped) {
        const log = bot.questLog
        if (!log || (!log.size && !notes.done.size) || bot.session?.idle) continue
        for (const [id, spoiled] of notes.done) {
          if (log.has(id)) continue
          notes.done.delete(id)
          if (!spoiled) notes.questDoneAt = now
        }
        for (const [id, entry] of log) {
          // The cheap test first: most quests in a log are still being hunted, and his `giverOf` searches his table.
          if (!questDone(entry)) continue
          const giver = giverOf(id)
          if (giver?.fail !== id) notes.done.set(id, Boolean(giver && questFailed(giver, log)))
        }
      }
    },
    /**
     * The players on each map that has one, from one pass over the bots on his `humanMaps`. That set also holds
     * maps where a bot's party has a player in it, so a map can come back with nobody on it.
     * @returns {Map<string, Map<string, Player>>}
     */
    players() {
      /** @type {Map<string, Map<string, Player>>} */
      const found = new Map()
      for (const bot of bots) {
        if (!bot.map || !humanMaps.has(bot.map) || bot.session?.idle) continue
        let here = found.get(bot.map)
        if (!here) found.set(bot.map, (here = new Map()))
        for (const player of playersSeen(bot)) here.set(player.key, player)
      }
      return found
    },
    /**
     * The director's view (spec 01, "The director"): every map with a player on it, with its wrapped bots and the
     * players they see, from one pass over his list. His `humanMaps` also holds maps where a party has a player in
     * it, so a map nobody is seen on is left out. A signed-out bot is skipped, and a bot between maps has no place.
     * @param {number} now  wall clock, ms: his walk times use it
     * @returns {Map<string, Scene>}
     */
    scenes(now) {
      /** @type {Map<string, Scene>} */
      const found = new Map()
      const visitors = castVisitors()
      for (const bot of bots) {
        if (!bot.map || !humanMaps.has(bot.map) || bot.session?.idle) continue
        let scene = found.get(bot.map)
        if (!scene) found.set(bot.map, (scene = { speakers: [], players: new Map() }))
        for (const player of playersSeen(bot)) scene.players.set(player.key, player)
        const at = wrapped.has(bot) ? cellOf(bot, now) : undefined
        if (at) scene.speakers.push({ username: bot.plan.username, name: bot.plan.name, at, free: free(bot, now, visitors), sitting: bot.sitting === true, walking: now < (bot.walkEnd ?? 0), ...standing(bot, now, visitors) })
      }
      for (const [map, scene] of found) if (!scene.players.size) found.delete(map)
      return found
    },
    /**
     * One wrapped bot now, with the players within `reach` cells of it, or undefined when it is gone.
     * @param {string} username
     * @param {number} now  wall clock, ms
     * @param {number} [reach]
     * @returns {Standing | undefined}
     */
    stand(username, now, reach = 0) {
      const bot = byUsername.get(username)
      if (!bot) return undefined
      const at = cellOf(bot, now)
      return { map: bot.map, name: bot.plan.name, at, busy: busy(bot), free: free(bot, now, castVisitors()), listeners: reach > 0 && at ? playersSeen(bot, at, reach) : [] }
    },
    /**
     * A wrapped bot's voice and leaning, for choosing its line (Being noticed), without building its whole view; undefined
     * when it is gone or has no voice yet.
     * @param {string} username
     * @returns {Set<string> | undefined}
     */
    voicesOf(username) {
      const bot = byUsername.get(username)
      if (!bot) return undefined
      const cast = castOf?.({ username: bot.plan.username, job: bot.plan.job, temperament: bot.life?.temperament, aspiration: bot.life?.aspiration })
      return cast ? new Set([cast.voice, ...(cast.leaning ? [cast.leaning] : [])]) : undefined
    },
    /** One wrapped bot's plain view for its speaker facts, or undefined when it is gone. @param {string} username */
    view(username) {
      const bot = byUsername.get(username)
      const notes = bot && wrapped.get(bot)
      return notes ? viewOf(bot, notes) : undefined
    },
    /**
     * For the performer alone, the other module allowed to hold a bot: the bot behind a username and the `say` the
     * wrapper captured, so what the fork says never comes back through the wrapper.
     * @param {string} username
     * @returns {{ bot: any, say: (text: string) => unknown } | undefined}
     */
    actor(username) {
      const bot = byUsername.get(username)
      const notes = bot && wrapped.get(bot)
      return notes ? { bot, say: notes.original } : undefined
    },
  }
}
