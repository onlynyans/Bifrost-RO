// @ts-check
// Atelier (spec 01, "The Town talk page"): the admin actions behind the Town talk page. The
// upstream's admin server (server/admin.mjs) sends every POST to /api/world to `world.admin`, behind the admin
// token; `withTownTalk` wraps that one function, so a POST whose action begins with "townTalk." is answered here
// and every other call goes to his function as it came. It never touches `world.handle`, which serves players.
//
// The page and the bot process share nothing but files in .bifrost/world/society/ (store.mjs lists them). This
// module reads what the bot process writes (live.json, lock.json, the talk record) and is the one writer of
// settings.json, which the bot process rereads every 5 seconds: the Town talk switch, the settings, and `struck`,
// the ids of the cards the host struck. While the page is open it keeps the file `watching` fresh, so the bot
// process writes every map's feed. The content is read from the content files here too, so the page lists the
// cards while no bot process runs. Bad input is refused with a reason, and nothing here reaches into bots.
//
// Being understood (spec 02) has an action of its own on the same page, `understood.save`, for its section of the same
// settings file, which this module still writes alone; the page reads its state from `townTalk.live`. Being noticed
// (spec 02, phase 2f) has `noticed.save` for its section, `noticed`, the same way.
import { mkdir, readdir, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { roles } from "../../../server/bots/builds.mjs"
import { lines } from "../../../server/bots/social.mjs"
import { atomicJson } from "../../../server/world/store.mjs"
import { contentDir as liveContent, describe, loadContent } from "../server/society/cards.mjs"
import { hisLines, untaggedLines } from "../server/society/fix.mjs"
import { loadNames } from "../server/society/install.mjs"
import { parseRecords } from "../server/society/log.mjs"
import { checkSettings, settingsDefaults } from "../server/society/settings.mjs"
import { checkNoticed } from "../server/society/notice/settings.mjs"
import { checkUnderstood } from "../server/society/understand/settings.mjs"
import { createStore, lockStale } from "../server/society/store.mjs"

/** Every action of the page begins with this, so none can be taken for one of the upstream's. */
export const prefix = "townTalk."
/** Being understood's actions (spec 02) begin with this: its block on the same page, answered here too. */
export const understoodPrefix = "understood."
/** Being noticed's actions (spec 02, phase 2f) begin with this: its block on the same page, answered here too. */
export const noticedPrefix = "noticed."
/** The file `watching` is written again once it is this old, ms; the bot process asks for under 60 seconds. */
export const watchEvery = 15000
/** The bot process writes live.json at least every 15 seconds; past this it has stopped, ms. */
export const liveStale = 45000
/** How many struck cards the settings file may list. */
export const struckLimit = 5000
/** How many records of one day and town are sent at most: the record's own cap for a day (log.mjs). */
export const recordLimit = 5000

/** The settings the page is shown. The struck list sits in the same file and has an action of its own (strike). */
const settingKeys = /** @type {Exclude<keyof typeof settingsDefaults, "struck">[]} */ (Object.keys(settingsDefaults).filter(key => key !== "struck"))
/** The settings Town talk's save takes: Being understood's and Being noticed's sections have their own saves, and a Town talk save must never replace them. */
const savedByTownTalk = settingKeys.filter(key => key !== "understood" && key !== "noticed")
/** A card's id, as schema 1 writes it (schema.mjs) and as the tagged copy of his lines builds it (cards.mjs). */
const cardId = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/
/** A map's folder in the talk record (log.mjs `folderOf`) and a day's file. */
const mapFolder = /^[a-z0-9_@-]{1,40}$/
const dayName = /^\d{4}-\d{2}-\d{2}$/
/** Windows refuses to replace a file another process has open for a moment (the bot process reading it). */
// ENOENT is the bot process starting between this save's write and its rename: taking its lock, it sweeps every
// .tmp file of the folder (store.mjs), this save's among them. Each try writes a new one.
const busyCodes = new Set(["EPERM", "EBUSY", "EACCES", "ENOENT"])

const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)

/**
 * An error the admin server answers with: its `status` and `message` become the reply (server/admin.mjs).
 * @param {string} message
 * @param {number} [status]
 */
function refuse(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

/** Whether a process is running: signal 0 only asks. @param {number} pid */
function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM"
  }
}

/** The struck card ids a settings file lists, leaving out anything that isn't one. @param {unknown} list */
function struckFrom(list) {
  if (!Array.isArray(list)) return []
  return [...new Set(list.filter(id => typeof id === "string" && id.length <= 200 && cardId.test(id)))].slice(0, struckLimit)
}

/** One need of a card in words, as the talk log's "why" writes them (choose.mjs). @param {string} part @param {any} condition */
const needText = (part, condition) =>
  `${part}${condition.fact} ${Array.isArray(condition.values) ? `${condition.op} ${condition.values.join("|")}` : condition.value ? "yes" : "no"}`

/**
 * A variant of a beat as the messages it sends: one today, up to three in a row once a beat's `say` lists them
 * (spec 01, "The voice").
 * @param {any} variant
 * @returns {string[]}
 */
function messagesOf(variant) {
  if (typeof variant === "string") return [variant]
  if (typeof variant?.text === "string") return [variant.text]
  const list = Array.isArray(variant) ? variant : Array.isArray(variant?.messages) ? variant.messages : []
  return list.flatMap(messagesOf)
}

/**
 * A card as the page lists it: plain text and numbers only.
 * @param {any} card
 * @param {Set<string>} struck
 */
function cardRow(card, struck) {
  const needs = [...(card.place ?? []).map((/** @type {any} */ condition) => needText("", condition))]
  for (const part of Object.keys(card.cast ?? {})) for (const condition of card.cast[part]) needs.push(needText(`${part}.`, condition))
  return {
    id: card.id, file: card.file, his: Boolean(card.pool), pool: card.pool, tier: card.tier, moment: card.moment, reviewed: card.reviewed === true,
    retired: card.retired, elsewhere: card.elsewhere, needs, struck: struck.has(card.id),
    beats: (card.beats ?? []).map((/** @type {any} */ beat) => ({
      who: beat.who, say: (beat.say ?? []).map(messagesOf), emote: beat.emote, wait: beat.wait,
      // Who says each variant: the voices or leanings it was written for, "neutral" for a flat line any voice may say,
      // or nothing for an ordinary one (said by the first seventeen voices), so the host can see which voice says what.
      voices: (beat.say ?? []).map((/** @type {any} */ variant) => (Array.isArray(variant?.voices) ? [...variant.voices] : variant?.neutral === true ? ["neutral"] : [])),
    })),
  }
}

/**
 * The page's actions for one host.
 * @param {string} root  the checkout, which holds .bifrost
 * @param {{ now?: () => number, alive?: (pid: number) => boolean, contentDir?: string }} [options]  for tests
 */
export function createTalkActions(root, { now = Date.now, alive = isAlive, contentDir = liveContent } = {}) {
  const store = createStore(root, { now })
  const settingsFile = store.path("settings.json")
  /** Writes to settings.json wait for the one before, so two saves never read the same file and lose one. */
  let writing = Promise.resolve()
  let watchedAt = -Infinity
  /** live.json as parsed last, kept while the file is the same: with 2,000 bots it holds some 8 MB. */
  let liveSeen = { mark: "", value: /** @type {any} */ (undefined) }
  let contentSeen = { mark: "", at: 0, value: /** @type {import("../server/society/cards.mjs").Content | undefined} */ (undefined) }
  let names = { at: -Infinity, value: /** @type {import("../server/society/lines.mjs").Names} */ ({}) }

  /** A file's size and time as one word, or "" when there is none. @param {string} file */
  const markOf = async file => {
    const info = await stat(file).catch(() => undefined)
    return info ? `${info.mtimeMs}:${info.size}` : ""
  }

  /** What settings.json holds now: the settings as the bot process will read them, and the struck cards. */
  async function saved() {
    const text = await store.readText(settingsFile)
    /** @type {any} */
    let raw
    try {
      raw = text === undefined ? undefined : JSON.parse(text)
    } catch {
      return { exists: true, readable: false, raw: undefined, settings: { ...settingsDefaults }, struck: /** @type {string[]} */ ([]), problems: ["the settings file is not complete JSON"] }
    }
    const { struck, ...rest } = isMap(raw) ? raw : {}
    // `struck` is this module's own key; the settings beside it are checked as the bot process checks them.
    const checked = checkSettings(raw === undefined ? undefined : isMap(raw) ? rest : raw)
    const settings = /** @type {Record<string, unknown>} */ ({})
    for (const key of settingKeys) settings[key] = checked.settings[key]
    return { exists: text !== undefined, readable: true, raw: isMap(raw) ? raw : undefined, settings, struck: struckFrom(struck), problems: checked.problems }
  }
  /** What the page is told of the file. @param {Awaited<ReturnType<typeof saved>>} file */
  const savedView = file => ({ exists: file.exists, readable: file.readable, settings: file.settings, struck: file.struck, problems: file.problems })

  /**
   * Changes settings.json: reads it, lets `change` build what it holds next, and writes that whole. A file that
   * can't be read as JSON is left alone, since writing over it would lose the struck cards it may list.
   * @param {(raw: Record<string, any>, file: Awaited<ReturnType<typeof saved>>) => Record<string, any>} change
   */
  function update(change) {
    const next = writing.then(async () => {
      const file = await saved()
      if (!file.readable) throw refuse("settings.json in .bifrost/world/society is not complete JSON. Repair or delete that file, then save again.", 409)
      const value = { ...change(file.raw ?? {}, file), version: 1 }
      for (let attempt = 0; ; attempt++) {
        try {
          await atomicJson(settingsFile, value)
          break
        } catch (error) {
          if (attempt >= 3 || !busyCodes.has(/** @type {NodeJS.ErrnoException} */ (error).code ?? "")) throw error
          await new Promise(resolve => setTimeout(resolve, 60))
        }
      }
      return savedView(await saved())
    })
    writing = next.then(() => {}, () => {})
    return next
  }

  /** Keeps `watching` fresh, so the bot process writes every map's feed while the page is open. */
  async function watch() {
    if (now() - watchedAt < watchEvery) return
    watchedAt = now()
    // The time is written, not an empty file, so the file's own time moves on every system.
    await mkdir(store.folder, { recursive: true })
    await writeFile(store.path("watching"), String(now()))
  }

  async function readLive() {
    const mark = await markOf(store.path("live.json"))
    if (!mark) return undefined
    if (mark !== liveSeen.mark) {
      const value = await store.readJson("live.json")
      // A file caught half replaced reads as nothing; what was read before stays until the next look.
      if (isMap(value)) liveSeen = { mark, value }
    }
    return liveSeen.value
  }

  /** The content as its files check now; read again only when a file changed. */
  async function readContent() {
    const files = (await readdir(contentDir).catch(() => /** @type {string[]} */ ([]))).filter(name => name.endsWith(".yaml")).sort()
    const mark = (await Promise.all(files.map(async name => `${name}:${await markOf(path.join(contentDir, name))}`))).join("|")
    if (mark !== contentSeen.mark || !contentSeen.value) contentSeen = { mark, at: now(), value: await loadContent(contentDir) }
    return /** @type {import("../server/society/cards.mjs").Content} */ (contentSeen.value)
  }

  /** A map's name in the install's words, up to its first comma, or undefined. @param {string} map */
  async function mapName(map) {
    if (now() - names.at > 5 * 60000) names = { at: now(), value: await loadNames(root).catch(() => ({})) }
    return names.value.map?.(map)?.split(",")[0].trim() || undefined
  }

  const actions = {
    /**
     * The layer's state, the saved settings, how many lines each map has, and one map's live feed.
     * @param {{ map?: unknown }} input
     */
    async live({ map }) {
      if (map !== undefined && (typeof map !== "string" || !mapFolder.test(map))) throw refuse("map: a map id, such as prontera")
      await watch().catch(() => {})
      const [live, lock, file, content] = [await readLive(), await store.readJson("lock.json"), await saved(), await readContent().catch(() => undefined)]
      const running = Number.isInteger(lock?.pid) && alive(lock.pid) && now() - (lock.at ?? 0) < lockStale && Boolean(live) && now() - (live.at ?? 0) < liveStale
      const { maps: feeds = {}, lines: counts = {}, ...state } = live ?? {}
      const towns = content?.places.towns
      const listed = []
      for (const id of new Set([...Object.keys(counts), ...Object.keys(state.players ?? {}), ...(towns ? towns.keys() : [])])) {
        listed.push({ map: id, name: await mapName(id), town: Boolean(towns?.has(id)), lines: counts[id] ?? 0, players: state.players?.[id] ?? 0 })
      }
      listed.sort((one, other) => Number(other.town) - Number(one.town) || (one.name ?? one.map).localeCompare(other.name ?? other.map))
      return {
        at: now(),
        // Whether the bot process that runs Town talk is up: it holds the lock and wrote live.json lately.
        process: { running, everRan: Boolean(live), lastWrote: live?.at ?? null },
        state: live ? state : null,
        saved: savedView(file),
        maps: listed,
        feed: typeof map === "string" ? { map, written: Object.hasOwn(feeds, map), lines: Array.isArray(feeds[map]) ? feeds[map] : [] } : null,
      }
    },

    /** The content as its files check now: the cards, what was refused and why, and his lines not yet tagged. */
    async content() {
      const [content, file] = [await readContent(), await saved()]
      const struck = new Set(file.struck)
      const cards = [...content.cards.values()].map(card => cardRow(card, struck))
      const written = cards.filter(card => !card.his)
      return {
        checkedAt: contentSeen.at,
        counts: {
          cards: cards.length, written: written.length, his: cards.length - written.length,
          // Held cards (retired written ones) are counted apart from those waiting for review, and his retired lines
          // apart from the written ones, so neither total hides inside the other.
          unchecked: written.filter(card => !card.reviewed && !card.retired).length, held: written.filter(card => card.retired).length,
          retired: cards.filter(card => card.his && card.retired).length, struck: file.struck.length,
        },
        refused: content.refused, errors: content.errors.map(describe), warnings: content.warnings.map(describe),
        untagged: untaggedLines(hisLines(lines, roles), content.upstreamByText),
        cards,
        // Struck ids no loaded card carries: a card that was renamed or removed after it was struck.
        struckMissing: file.struck.filter(id => !content.cards.has(id)),
      }
    },

    /**
     * What players heard: the days the record holds, and one day of one town when both are named.
     * @param {{ map?: unknown, day?: unknown }} input
     */
    async record({ map, day }) {
      const files = (await store.talkFiles()).map(file => ({ map: file.map, day: file.day, bytes: file.bytes }))
      files.sort((one, other) => (one.day < other.day ? 1 : one.day > other.day ? -1 : one.map.localeCompare(other.map)))
      const named = /** @type {Record<string, string | undefined>} */ ({})
      for (const id of new Set(files.map(file => file.map))) named[id] = await mapName(id)
      if (map === undefined && day === undefined) return { files, names: named, records: null }
      if (typeof map !== "string" || !mapFolder.test(map)) throw refuse("map: a map id, such as prontera")
      if (typeof day !== "string" || !dayName.test(day)) throw refuse("day: a day as 2026-12-10")
      const text = await store.readText(store.path(`talk/${map}/${day}.jsonl`))
      const records = text === undefined ? [] : parseRecords(text)
      return { files, names: named, map, day, total: records.length, records: records.slice(-recordLimit) }
    },

    /**
     * Saves settings. Only the settings named are changed; any value out of range refuses the whole save.
     * @param {{ settings?: unknown }} input
     */
    async save({ settings }) {
      if (!isMap(settings)) throw refuse("settings: the settings to change, by name")
      const given = /** @type {Record<string, unknown>} */ (settings)
      const unknown = Object.keys(given).filter(key => !savedByTownTalk.includes(/** @type {any} */ (key)))
      if (unknown.length) throw refuse(`unknown setting ${unknown.join(", ")}`)
      const { problems } = checkSettings(given)
      // checkSettings says what it would use in place of a bad value; here the value is refused, so that part goes.
      if (problems.length) throw refuse(problems.map(problem => problem.replace(/; using .*$/, "")).join("; "))
      return { saved: await update(raw => ({ ...raw, ...given })) }
    },

    /**
     * Strikes a card, or takes the strike back. A struck card's id is kept in the settings file's `struck` list.
     * @param {{ card?: unknown, struck?: unknown }} input
     */
    async strike({ card, struck }) {
      if (typeof card !== "string" || card.length > 200 || !cardId.test(card)) throw refuse("card: a card's id")
      if (typeof struck !== "boolean") throw refuse("struck: true to strike the card, false to take the strike back")
      if (struck && !(await readContent()).cards.has(card)) throw refuse(`no loaded card has the id ${card}`, 404)
      return {
        saved: await update((raw, file) => {
          const list = file.struck.filter(id => id !== card)
          if (struck) list.push(card)
          if (list.length > struckLimit) throw refuse(`at most ${struckLimit} cards can be struck`)
          return { ...raw, struck: list }
        }),
      }
    },
  }

  /** Being understood's action (spec 02). */
  const understoodActions = {
    /**
     * Changes the settings it names in Being understood's section; one bad value refuses the whole save.
     * @param {{ settings?: unknown }} input
     */
    async save({ settings }) {
      if (!isMap(settings)) throw refuse("settings: Being understood's settings to change, by name")
      const { problems } = checkUnderstood(settings)
      if (problems.length) throw refuse(problems.map(problem => problem.replace(/; using .*$/, "")).join("; "))
      const file = await update(raw => ({ ...raw, understood: { ...(isMap(raw.understood) ? raw.understood : {}), ...(/** @type {Record<string, unknown>} */ (settings)) } }))
      return { saved: file.settings.understood }
    },
  }

  /** Being noticed's action (spec 02, phase 2f). */
  const noticedActions = {
    /**
     * Changes the settings it names in Being noticed's section; one bad value refuses the whole save.
     * @param {{ settings?: unknown }} input
     */
    async save({ settings }) {
      if (!isMap(settings)) throw refuse("settings: Being noticed's settings to change, by name")
      const { problems } = checkNoticed(settings)
      if (problems.length) throw refuse(problems.map(problem => problem.replace(/; using .*$/, "")).join("; "))
      const file = await update(raw => ({ ...raw, noticed: { ...(isMap(raw.noticed) ? raw.noticed : {}), ...(/** @type {Record<string, unknown>} */ (settings)) } }))
      return { saved: file.settings.noticed }
    },
  }

  return {
    /**
     * Answers one POST of the page.
     * @param {Record<string, any>} input  the request's JSON; its `action` begins with `prefix`, `understoodPrefix` or `noticedPrefix`
     */
    async run(input) {
      const action = String(input.action)
      const understood = action.startsWith(understoodPrefix)
      const noticed = action.startsWith(noticedPrefix)
      const name = action.slice((understood ? understoodPrefix : noticed ? noticedPrefix : prefix).length)
      const table = /** @type {Record<string, (input: any) => Promise<unknown>>} */ (understood ? understoodActions : noticed ? noticedActions : actions)
      if (!Object.hasOwn(table, name)) throw refuse(understood ? `unknown Being understood action ${name}` : noticed ? `unknown Being noticed action ${name}` : `unknown Town talk action ${name}`)
      try {
        return await table[name](input)
      } catch (error) {
        if (Number.isInteger(/** @type {any} */ (error)?.status)) throw error
        // His server answers 400 for an error without a status; a fault of this module's own is a 500.
        throw refuse(`The Town talk page could not do that: ${error instanceof Error ? error.message : error}`, 500)
      }
    },
  }
}

/**
 * Wraps `world.admin` so the page's actions are answered here. Everything else reaches the upstream's function
 * with the arguments it was given.
 * @param {{ admin: (method: string, input?: any) => Promise<any> }} world  his world service (server/world/service.mjs)
 * @param {{ root: string, log?: (message: string) => void, now?: () => number, alive?: (pid: number) => boolean, contentDir?: string }} options
 *   `log` is told once where the draft page is
 */
export function withTownTalk(world, { root, log, ...options }) {
  const his = world.admin
  if (typeof his !== "function") throw new Error("world.admin is no longer the admin's way in")
  const actions = createTalkActions(root, options)
  world.admin = (method, input) => {
    const ours = method === "POST" && isMap(input) && typeof input.action === "string" && (input.action.startsWith(prefix) || input.action.startsWith(understoodPrefix) || input.action.startsWith(noticedPrefix))
    return ours ? actions.run(input) : his.call(world, method, input)
  }
  import("./road-actions.mjs").then(road => road.withRoadTalk(world, { root, now: options.now })).catch(error => log?.(`  The record of events' actions are off: ${error?.message ?? error}`)) // spec 07, phase A1: roadTalk.events and roadTalk.forget wrap the same function; a broken module leaves the Town talk page as it is
  // The host is told where the draft page is at start, besides the admin page's link to it: its address takes the admin link's token after the #.
  log?.("  Town talk (draft page): the Admin panel link, with talk.html put before the #.")
  return world
}
