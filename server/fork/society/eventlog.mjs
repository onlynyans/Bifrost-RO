// @ts-check
// Bifrost fork, living world (spec 07, "Where it is kept, how long, how big"): the record of events on disk, the
// first part of the append-only event log (CONVENTIONS §5). Records go to day files in four folders under
// .bifrost/world/society/, by whom they name, so retention drops whole old days and never rewrites one:
//   events/players/<UTC day>.jsonl   records naming a player      events/bots/<UTC day>.jsonl   bots and monsters only
//   outings/players/<UTC day>.jsonl  outings with a player (A3)   outings/bots/<UTC day>.jsonl  bot parties' outings (A3)
// Records are appended in batches every 5 seconds. Each folder has a cap in days and in megabytes; the oldest days
// go first and today's file is never deleted. The one rewrite is forgetting a player: a request file the admin
// action leaves in society/forget/ is applied here, by the bot process, the one writer of these folders.
//
// It also keeps the index: the deaths and revives of the last 24 hours of play time, by person, rebuilt from the
// files at start. And it reads the files for the admin action `roadTalk.events`, which runs in the admin process.
// It must not decide what is recorded (events.mjs does) or reach into bots.
import { appendFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"

/**
 * The four folders, and what each keeps by default (spec 07). The events folders' megabytes come from A1's 4-hour run
 * at 1,000 bots with area_size 24 (2026-12-11): 465 deaths and 22 revives an hour, about 300 bytes a record, so
 * 3.3 MB a day at 1,000 bots and about 6.6 MB at 2,000. Seven days of bots' records are then about 46 MB, and 30 days
 * of records naming players at most about 200 MB even if every record named one. A2's kills will add to both and
 * measure again. The outings folders keep the spec's estimates until A3 measures them.
 */
export const folders = Object.freeze({
  "events/players": { days: 30, megabytes: 200 },
  "events/bots": { days: 7, megabytes: 100 },
  "outings/players": { days: 30, megabytes: 100 },
  "outings/bots": { days: 7, megabytes: 100 },
})
/** The index covers this much play time, ms (spec 07: "the last 24 hours of play time"). */
export const indexSpan = 24 * 3600000
/** The kinds the index keeps. */
export const indexedKinds = new Set(["death", "revive", "argument", "outing"])
/** A forgotten player is named this way in every record that keeps them (spec 07, `roadTalk.forget`). */
export const forgotten = "forgotten"

const dayName = /^\d{4}-\d{2}-\d{2}\.jsonl$/
/** The UTC day of a wall time. @param {number} wall */
export const dayOf = wall => new Date(wall).toISOString().slice(0, 10)

/**
 * The society folder of a checkout.
 * @param {string} root
 */
export const societyFolder = root => path.join(root, ".bifrost", "world", "society")

/** Whether a record names a player anywhere: a `player` or a lone side. @param {string} line */
export const namesPlayer = line => line.includes("\"player\":\"") || line.includes("\"lone\":\"")

/**
 * The people a record names, as keys: a bot's username or a player's key.
 * @param {unknown} value
 * @param {Set<string>} [into]
 */
export function peopleIn(value, into = new Set()) {
  if (Array.isArray(value)) for (const item of value) peopleIn(item, into)
  else if (value && typeof value === "object") {
    const record = /** @type {Record<string, unknown>} */ (value)
    if (typeof record.bot === "string") into.add(record.bot)
    if (typeof record.player === "string" && record.player !== forgotten) into.add(record.player)
    if (typeof record.lone === "string" && record.lone !== forgotten) into.add(record.lone)
    for (const field of Object.values(record)) if (field && typeof field === "object") peopleIn(field, into)
  }
  return into
}

/**
 * Strikes a player from a record: undefined when the player is its subject (their own death, revive, level or drop,
 * or an outing whose only player they were), else the record with their key and name replaced.
 * @param {Record<string, any>} record
 * @param {string} key  the player's key, "<account id>/<name>"
 */
export function strike(record, key) {
  const who = record.who
  if (who && typeof who === "object" && who.player === key) return undefined
  if (record.kind === "outing" && Array.isArray(record.players) && record.players.every((/** @type {any} */ entry) => entry?.player === key)) return undefined
  const name = key.slice(key.indexOf("/") + 1)
  /** @param {any} value @returns {any} */
  const replace = value => {
    if (Array.isArray(value)) return value.map(replace)
    if (!value || typeof value !== "object") return value
    if (value.player === key) return { ...value, player: forgotten, ...(value.name === name ? { name: forgotten } : {}) }
    if (value.lone === key) return { ...value, lone: forgotten }
    return Object.fromEntries(Object.entries(value).map(([field, inner]) => [field, replace(inner)]))
  }
  return replace(record)
}

/**
 * The record of events of one checkout, written by the bot process that holds the society lock.
 * @param {object} options
 * @param {string} options.root  the checkout, which holds .bifrost
 * @param {() => boolean} [options.held]  whether this process may write
 */
export function createEventLog({ root, held = () => true }) {
  const folder = societyFolder(root)
  /** Lines waiting to be appended, by "folder/day". @type {Map<string, string[]>} */
  let queue = new Map()
  /** The index: by person, the recent records of the indexed kinds. @type {Map<string, { kind: string, id: string, play: number }[]>} */
  const index = new Map()
  const tally = { records: 0, written: 0, bytes: 0, pruned: 0, forgotten: 0 }

  /** @param {{ kind: string, id: string, play: number }} entry @param {Set<string>} people */
  const indexEntry = (entry, people) => {
    for (const person of people) {
      const list = index.get(person) ?? []
      list.push(entry)
      index.set(person, list)
    }
  }

  return {
    folder,
    /**
     * Takes one record; it is written at the next flush.
     * @param {import("./events.mjs").EventRecord} record
     */
    add(record) {
      const line = JSON.stringify(record)
      const kind = String(record.kind)
      const into = `${kind === "outing" ? "outings" : "events"}/${namesPlayer(line) ? "players" : "bots"}/${dayOf(record.at)}`
      const list = queue.get(into) ?? []
      list.push(line)
      queue.set(into, list)
      tally.records++
      if (indexedKinds.has(kind)) indexEntry({ kind, id: record.id, play: record.play }, peopleIn(record))
    },
    /** How many records wait. */
    waiting: () => [...queue.values()].reduce((sum, list) => sum + list.length, 0),
    /** Appends what waits. Without the lock, nothing is written and the queue is dropped. */
    async flush() {
      const batch = queue
      queue = new Map()
      if (!held()) return
      for (const [into, lines] of batch) {
        const file = path.join(folder, ...into.split("/")) + ".jsonl"
        // Each batch starts on a line of its own, so a crash in the middle of one never joins two records; a batch
        // that fails stays queued for the next flush.
        const text = `\n${lines.join("\n")}\n`
        try {
          await mkdir(path.dirname(file), { recursive: true })
          await appendFile(file, text)
        } catch (error) {
          queue.set(into, [...lines, ...(queue.get(into) ?? [])])
          throw error
        }
        tally.written += lines.length
        tally.bytes += Buffer.byteLength(text)
      }
    },
    /**
     * Drops days past each folder's cap in days, then the oldest days while a folder is over its megabytes. Today's
     * file is never deleted.
     * @param {Record<string, { days: number, megabytes: number }>} caps @param {string} today
     */
    async prune(caps, today) {
      if (!held()) return
      for (const name of Object.keys(folders)) {
        const cap = caps[name] ?? folders[/** @type {keyof typeof folders} */ (name)]
        const dir = path.join(folder, ...name.split("/"))
        const files = (await readdir(dir).catch(() => [])).filter((/** @type {string} */ file) => dayName.test(file)).sort()
        const oldest = dayOf(Date.parse(`${today}T00:00:00Z`) - (cap.days - 1) * 86400000)
        /** @type {{ file: string, bytes: number }[]} */
        const kept = []
        for (const file of files) {
          const day = file.slice(0, 10)
          if (day < oldest && day !== today) {
            await unlink(path.join(dir, file)).catch(() => {})
            tally.pruned++
          } else kept.push({ file, bytes: (await stat(path.join(dir, file)).catch(() => ({ size: 0 }))).size })
        }
        let total = kept.reduce((sum, entry) => sum + entry.bytes, 0)
        for (const entry of kept) {
          if (total <= cap.megabytes * 1048576) break
          if (entry.file.slice(0, 10) === today) continue
          await unlink(path.join(dir, entry.file)).catch(() => {})
          total -= entry.bytes
          tally.pruned++
        }
      }
    },
    /**
     * Rebuilds the index from the files: the indexed records of the last 24 hours of play time.
     * @param {number} playNow
     */
    async rebuildIndex(playNow) {
      index.clear()
      for (const name of ["events/players", "events/bots", "outings/players", "outings/bots"]) {
        const dir = path.join(folder, ...name.split("/"))
        const files = (await readdir(dir).catch(() => [])).filter((/** @type {string} */ file) => dayName.test(file)).sort().slice(-3)
        for (const file of files) {
          for (const record of parseLines(await readFile(path.join(dir, file), "utf8").catch(() => ""))) {
            if (indexedKinds.has(record.kind) && typeof record.play === "number" && playNow - record.play <= indexSpan) indexEntry({ kind: record.kind, id: record.id, play: record.play }, peopleIn(record))
          }
        }
      }
    },
    /** Drops index entries older than 24 hours of play time. @param {number} playNow */
    pruneIndex(playNow) {
      for (const [person, list] of index) {
        const kept = list.filter(entry => playNow - entry.play <= indexSpan)
        if (kept.length) index.set(person, kept)
        else index.delete(person)
      }
    },
    /** A person's recent deaths, revives, arguments and outings. @param {string} person */
    recent: person => [...(index.get(person) ?? [])],
    /**
     * Applies every forget request that has no result yet: the player is struck from every record that names a
     * player, from the waiting queue and from the index, and the result is written beside the request.
     * @param {(key: string) => void} [alsoForget]  strikes the player elsewhere (spec 01's heard memory)
     */
    async applyForgets(alsoForget) {
      if (!held()) return []
      const dir = path.join(folder, "forget")
      const names = await readdir(dir).catch(() => [])
      const done = []
      for (const name of names.filter((/** @type {string} */ file) => /^[a-z0-9-]+\.json$/.test(file))) {
        const id = name.slice(0, -5)
        if (names.includes(`${id}.done.json`)) continue
        let key
        try {
          key = JSON.parse(await readFile(path.join(dir, name), "utf8"))?.player
        } catch {
          continue
        }
        if (typeof key !== "string" || !/^\d+\/.+$/.test(key)) continue
        const counts = { removed: 0, struck: 0, files: 0 }
        for (const sub of ["events/players", "outings/players"]) {
          const subDir = path.join(folder, ...sub.split("/"))
          for (const file of (await readdir(subDir).catch(() => [])).filter((/** @type {string} */ entry) => dayName.test(entry))) {
            const location = path.join(subDir, file)
            const text = await readFile(location, "utf8").catch(() => "")
            if (!text.includes(JSON.stringify(key))) continue
            const lines = []
            for (const record of parseLines(text)) {
              const struck = strike(record, key)
              if (!struck) counts.removed++
              else {
                if (JSON.stringify(struck) !== JSON.stringify(record)) counts.struck++
                lines.push(JSON.stringify(struck))
              }
            }
            await writeFile(`${location}.tmp`, lines.length ? `${lines.join("\n")}\n` : "")
            await rename(`${location}.tmp`, location)
            counts.files++
          }
        }
        for (const [into, lines] of queue) {
          queue.set(into, lines.flatMap(line => {
            const struck = strike(JSON.parse(line), key)
            if (!struck) counts.removed++
            return struck ? [JSON.stringify(struck)] : []
          }))
        }
        index.delete(key)
        alsoForget?.(key)
        tally.forgotten++
        await writeFile(path.join(dir, `${id}.done.json`), `${JSON.stringify({ version: 1, id, player: forgotten, doneAt: Date.now(), ...counts })}\n`)
        // The request itself held the player's key; once applied it keeps no trace of whom it named.
        await writeFile(path.join(dir, name), `${JSON.stringify({ version: 1, id, player: forgotten })}\n`)
        done.push({ id, ...counts })
      }
      return done
    },
    tally: () => ({ ...tally, waiting: [...queue.values()].reduce((sum, list) => sum + list.length, 0), indexed: index.size }),
  }
}

/** The records of a day file's text; a cut-off last line is skipped. @param {string} text @returns {Record<string, any>[]} */
export function parseLines(text) {
  const records = []
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    try {
      records.push(JSON.parse(line))
    } catch {}
  }
  return records
}

/**
 * Reads records for the admin action, read-only (spec 07, `roadTalk.events`).
 * @param {string} root
 * @param {{ day: string, folders: string[], kind?: string, map?: string, person?: string, limit: number, after?: string }} query
 */
export async function readEvents(root, { day, folders: which, kind, map, person, limit, after }) {
  const folder = societyFolder(root)
  /** @type {Record<string, any>[]} */
  let records = []
  for (const name of which) records.push(...parseLines(await readFile(path.join(folder, "events", name, `${day}.jsonl`), "utf8").catch(() => "")))
  records.sort((a, b) => a.at - b.at || String(a.id).localeCompare(String(b.id)))
  if (after) {
    const from = records.findIndex(record => record.id === after)
    records = from === -1 ? [] : records.slice(from + 1)
  }
  const picked = []
  for (const record of records) {
    if (kind && record.kind !== kind) continue
    if (map && record.map !== map) continue
    if (person && !peopleIn(record).has(person)) continue
    picked.push(record)
    if (picked.length > limit) break
  }
  const more = picked.length > limit
  const page = picked.slice(0, limit)
  /** @type {Set<string>} */
  const days = new Set()
  for (const name of ["players", "bots"]) for (const file of await readdir(path.join(folder, "events", name)).catch(() => [])) if (dayName.test(file)) days.add(file.slice(0, 10))
  return { records: page, next: more ? page.at(-1)?.id ?? null : null, days: [...days].sort() }
}

/**
 * The forget requests and their state, for the admin action.
 * @param {string} root
 */
export async function forgetRequests(root) {
  const dir = path.join(societyFolder(root), "forget")
  const names = await readdir(dir).catch(() => [])
  const list = []
  for (const name of names.filter((/** @type {string} */ file) => /^[a-z0-9-]+\.json$/.test(file))) {
    const id = name.slice(0, -5)
    let done
    try {
      done = names.includes(`${id}.done.json`) ? JSON.parse(await readFile(path.join(dir, `${id}.done.json`), "utf8")) : undefined
    } catch {}
    list.push(done ? { id, state: "done", removed: done.removed, struck: done.struck } : { id, state: "queued" })
  }
  return list
}

/**
 * Leaves a forget request for the bot process (spec 07, `roadTalk.forget`).
 * @param {string} root @param {string} key  the player's key @param {string} id
 */
export async function requestForget(root, key, id) {
  const dir = path.join(societyFolder(root), "forget")
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, `${id}.json`), `${JSON.stringify({ version: 1, id, player: key, at: Date.now() })}\n`)
}
