// @ts-check
// Atelier (spec 01, "The talk log"): what bots said, for the host. Two things are kept. The live
// feed holds the last 200 lines for each map in memory, from every bot, each marked idle, card, errand, greeting,
// reply or other; index.mjs writes it to live.json for the Town talk page. The lasting record keeps only lines a
// player heard, and "nothing fit" near a player, as JSON lines in talk/<map>/<UTC day>.jsonl, within caps: 5,000
// records for each map and day, 200 MB in all with the oldest days removed first, 7 days, and never today's file.
// No player's words are kept in either: only fork lines and the upstream's idle and errand lines carry their text,
// while greetings, replies and the rest are noted by kind alone, since a greeting names a player and a reply can
// echo one. It is a feed for the host, not the event log of spec 03. It must not reach into bots or open files
// itself: the store (store.mjs) is passed in.

/** The caps (spec 01, "The talk log"); the host can change the days and the megabytes (settings.mjs). */
export const logDefaults = Object.freeze({ perMap: 200, perMapDay: 5000, megabytes: 200, days: 7 })
/** The version each record carries, so a later reader knows its shape. */
export const recordVersion = 1
/**
 * What a line can be marked as. The wrapper can't tell a reply from the other lines his code builds in place, so
 * today it marks both "other"; "reply" is for a caller that knows, such as the director (phase 1d).
 */
export const kinds = Object.freeze(["idle", "card", "errand", "greeting", "reply", "other", "answer", "notice"])
/**
 * The kinds whose text is kept: the fork's own lines and the upstream's fixed idle and errand lines. An answer
 * (spec 02) keeps the bot's line with the asker's name taken out, never the player's words; so does a reaction (Being noticed, kind `notice`).
 */
const textKinds = new Set(["idle", "card", "errand", "answer", "notice"])

/**
 * One line a bot said, or was about to say when the layer dropped it.
 * @typedef {object} Line
 * @property {number} at  wall clock, ms
 * @property {number} play  play time, ms
 * @property {string} map
 * @property {number} [x]  the cell the speaker stood on
 * @property {number} [y]
 * @property {string} [district]  the upstream's district the speaker stood in
 * @property {string} username  the speaker's account name, which a rename leaves alone
 * @property {string} name  the speaker's character name
 * @property {string} kind  one of `kinds`
 * @property {string} [pool]  the upstream's pool the line came from, when it is one of his: wanderer, errandShop, partyRecruit
 * @property {string} [moment]  for an idle, errand or card line: idle, errand.shop and so on
 * @property {string} [card]  the card's id
 * @property {number} [beat]  which beat of the card, from 0
 * @property {string} [lead]  for a card that was asked about: the id of the lead-in another bot said first. The asker's
 *   line is then beat 0 and the speaker's reply beat 1, under the card's id
 * @property {number} [part]  which message of the beat, from 0, when the beat is a thought of several messages
 * @property {string} [voice]  for a card's line: the speaker's voice
 * @property {boolean} [own]  for a card's line: whether it was written for the speaker's voice, not the ordinary one
 * @property {string} [text]  kept only for the kinds in `textKinds`
 * @property {number} heard  how many players were within hearing
 * @property {string} [dropped]  why it wasn't said: place (the fix), notDue, nothingFit, busy, tooLong, inExchange (the
 *   speaker was in the middle of an exchange) or cutOff (an exchange that ended before this beat)
 * @property {string} [cut]  for cutOff: what ended the exchange, such as walkedOff, busy, attack or playerSpoke
 * @property {boolean} [added]  the director added the line near a listener who was due; without it, a card's line took
 *   the place of one of the upstream's own
 * @property {{ tier?: string, matched?: string[], candidates?: number }} [why]  how a card was chosen
 * @property {string} [intent]  for an answer: what "a player asked" (spec 02's intent), never their words
 * @property {string} [channel]  for an answer: whisper, public or party
 */

/** The UTC day of a wall-clock time, as the record's files are named. @param {number} at */
export const dayOf = at => new Date(at).toISOString().slice(0, 10)

/** A map id as a folder name: map ids are lowercase letters, digits, _, @ and -, and anything else becomes _. */
const folderOf = (/** @type {string} */ map) => map.toLowerCase().replace(/[^a-z0-9_@-]/g, "_") || "_"

/**
 * Reads a day's record. A line that doesn't parse is skipped: the host ends the bot process at once on Windows
 * (`bots?.kill()` in scripts/host.mjs), which can cut the last line off, and the next start writes on from a new
 * line.
 * @param {string} text
 * @returns {Record<string, any>[]}
 */
export function parseRecords(text) {
  const records = []
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    try {
      const record = JSON.parse(line)
      if (record && typeof record === "object" && typeof record.v === "number") records.push(record)
    } catch {}
  }
  return records
}

/**
 * The talk log.
 * @param {{ perMap?: number, perMapDay?: number }} [caps]
 */
export function createTalkLog({ perMap = logDefaults.perMap, perMapDay = logDefaults.perMapDay } = {}) {
  /** @type {Map<string, Line[]>} */
  const feed = new Map()
  /** Records waiting to be written, by file name. @type {Map<string, string[]>} */
  let pending = new Map()
  /** What each of today's files holds so far. @type {Map<string, { count: number, cutOff: boolean }>} */
  const files = new Map()
  const tally = { lines: 0, recorded: 0, capped: 0 }
  let changed = false
  let flushing = false
  /** Set by `prune` when today's files alone fill the size cap; nothing more is recorded until that changes. */
  let full = false
  return {
    /**
     * Notes one line: in the live feed always, and in the lasting record when a player heard it, or when nothing
     * fit near a player.
     * @param {Line} line
     */
    note(line) {
      const kept = textKinds.has(line.kind) ? line : { ...line, text: undefined }
      let list = feed.get(kept.map)
      if (!list) feed.set(kept.map, (list = []))
      list.push(kept)
      if (list.length > perMap) list.shift()
      tally.lines++
      changed = true
      if (!(kept.heard > 0) || (kept.dropped && kept.dropped !== "nothingFit")) return
      const record = {
        v: recordVersion, play: Math.round(kept.play), at: kept.at, map: kept.map, x: kept.x, y: kept.y, district: kept.district, username: kept.username, name: kept.name,
        kind: kept.kind, pool: kept.pool, moment: kept.moment, card: kept.card, lead: kept.lead, beat: kept.beat, part: kept.part, text: kept.dropped ? undefined : kept.text, heard: kept.heard,
        nothingFit: kept.dropped ? true : undefined, added: kept.added, why: kept.why, voice: kept.voice, own: kept.own,
        intent: kept.intent, channel: kept.channel,
      }
      const file = `talk/${folderOf(kept.map)}/${dayOf(kept.at)}.jsonl`
      const waiting = pending.get(file)
      if (waiting) waiting.push(JSON.stringify(record))
      else pending.set(file, [JSON.stringify(record)])
    },
    /** The live feed: the last lines of each map, oldest first. */
    feed() {
      return Object.fromEntries(feed)
    },
    /** Whether the feed changed since this was last asked. */
    takeChanged() {
      const was = changed
      changed = false
      return was
    },
    /** How many lines were noted, recorded, and left out of the record by a cap. */
    tally: () => ({ ...tally }),
    /**
     * Writes the waiting records, each file up to its cap for the day. A file a killed process left cut off gets
     * a line break first, so the next record starts a line of its own.
     * @param {import("./store.mjs").Store} store
     */
    async flush(store) {
      if (flushing || !pending.size) return
      flushing = true
      const batch = pending
      pending = new Map()
      try {
        for (const [file, lines] of batch) {
          let state = files.get(file)
          if (!state) files.set(file, (state = await store.lines(file)))
          const taken = full ? [] : lines.slice(0, Math.max(0, perMapDay - state.count))
          if (taken.length && (await store.append(file, `${state.cutOff ? "\n" : ""}${taken.join("\n")}\n`))) {
            state.count += taken.length + (state.cutOff ? 1 : 0)
            state.cutOff = false
            tally.recorded += taken.length
          }
          tally.capped += lines.length - taken.length
          // Done with this file: only what an error interrupts is put back below.
          batch.delete(file)
        }
      } finally {
        // A write that failed keeps its records, and those of the files after it, for the next try, up to a day's cap.
        for (const [file, lines] of batch) pending.set(file, [...lines, ...(pending.get(file) ?? [])].slice(0, perMapDay))
        flushing = false
      }
    },
    /**
     * Removes days past the host's limit, then the oldest days while the record is over its size, never today's.
     * @param {import("./store.mjs").Store} store
     * @param {{ days?: number, megabytes?: number, today: string }} limits  today as `dayOf` gives it
     */
    async prune(store, { days = logDefaults.days, megabytes = logDefaults.megabytes, today }) {
      const first = dayOf(Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86400000)
      const kept = []
      let removed = 0
      for (const file of await store.talkFiles()) {
        if (file.day < first) {
          await store.remove(file.name)
          removed++
        } else kept.push(file)
      }
      kept.sort((one, other) => (one.day < other.day ? -1 : one.day > other.day ? 1 : 0))
      let bytes = kept.reduce((sum, file) => sum + file.bytes, 0)
      const limit = megabytes * 1024 * 1024
      for (const file of kept) {
        if (bytes <= limit || file.day >= today) break
        await store.remove(file.name)
        bytes -= file.bytes
        removed++
      }
      full = bytes > limit
      for (const name of files.keys()) if (!name.endsWith(`/${today}.jsonl`)) files.delete(name)
      return { removed, bytes, full }
    },
  }
}
