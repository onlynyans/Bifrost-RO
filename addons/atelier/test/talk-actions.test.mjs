// @ts-check
// The fork's Town talk page (spec 01, "The Town talk page"): its admin actions (addons/atelier/admin/talk-actions.mjs).
// Settings are read and written, with bad input refused and the file left as it was; a struck card is written to
// the settings file's `struck` list; the record is read by day and town, a cut-off last line skipped; the layer's
// state is read from what the bot process wrote, and said plainly when it never ran or has stopped; and the wrapper
// round `world.admin` passes everything that isn't the page's to the upstream's function untouched.
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { createTalkActions, liveStale, noticedPrefix, prefix, watchEvery, withTownTalk } from "../admin/talk-actions.mjs"
import { settingsDefaults } from "../server/society/settings.mjs"
import { handClock, tempRoot, writeLocale, writeSettings } from "./society-fakes.mjs"

const society = (/** @type {string} */ root, /** @type {string[]} */ ...names) => path.join(root, ".bifrost", "world", "society", ...names)
const settingsIn = (/** @type {string} */ root) => JSON.parse(readFileSync(society(root, "settings.json"), "utf8"))
/** Runs one of the page's actions. @param {ReturnType<typeof createTalkActions>} actions @param {string} name @param {object} [input] */
const ask = (actions, name, input = {}) => /** @type {Promise<any>} */ (actions.run({ ...input, action: `${prefix}${name}` }))
/** The refusal an action answers with. @param {Promise<unknown>} asked @param {number} status @param {RegExp} message */
async function refused(asked, status, message) {
  await assert.rejects(asked, (/** @type {any} */ error) => {
    assert.equal(error.status, status, error.message)
    assert.match(error.message, message)
    return true
  })
}

test("settings: the defaults without a file, a save that changes only what it names, and what the bot process will read", async () => {
  const root = tempRoot()
  const actions = createTalkActions(root)
  const first = await ask(actions, "live")
  const { struck: noneStruck, ...defaults } = settingsDefaults
  assert.deepEqual(first.saved, { exists: false, readable: true, settings: defaults, struck: [...noneStruck], problems: [] })

  const { saved } = await ask(actions, "save", { settings: { townTalk: true, fixedGapSeconds: 30 } })
  assert.equal(saved.settings.townTalk, true)
  assert.equal(saved.settings.fixedGapSeconds, 30)
  assert.equal(saved.settings.noRepeatMinutes, settingsDefaults.noRepeatMinutes, "a setting not named keeps its value")
  assert.deepEqual(settingsIn(root), { townTalk: true, fixedGapSeconds: 30, version: 1 })

  await ask(actions, "save", { settings: { fixedGapSeconds: 0, exchangeShare: 0.5, noRepeatMinutes: 90, playUnreviewed: true, logDays: 3, logMegabytes: 50 } })
  assert.deepEqual(settingsIn(root), { townTalk: true, fixedGapSeconds: 0, exchangeShare: 0.5, noRepeatMinutes: 90, playUnreviewed: true, logDays: 3, logMegabytes: 50, version: 1 })
  assert.deepEqual((await ask(actions, "live")).saved.settings, { townTalk: true, fixedGapSeconds: 0, shortestGapSeconds: 15, noRepeatMinutes: 90, exchangeShare: 0.5, askedShare: 0.5, castVisitors: true, playUnreviewed: true, logDays: 3, logMegabytes: 50, siegeSchedule: "tuesday 18-21, tuesday 21-23, thursday 18-21, thursday 21-23, saturday 16-18, saturday 21-23", siegeTimeZone: "UTC", understood: { on: false, crowd: true, requestsPer10Minutes: 6, perMinute: 10, perHour: 120, spReserve: 0.25, hint: true, playUnreviewed: false, links: true, greetings: true }, noticed: { on: false, sitting: true } })
})

test("settings: bad input is refused with its reason, and the file stays as it was", async () => {
  const root = tempRoot()
  const actions = createTalkActions(root)
  await ask(actions, "save", { settings: { townTalk: true } })
  const before = readFileSync(society(root, "settings.json"), "utf8")
  await refused(ask(actions, "save", {}), 400, /settings/)
  await refused(ask(actions, "save", { settings: [] }), 400, /settings/)
  await refused(ask(actions, "save", { settings: { townTalk: "yes" } }), 400, /townTalk is true or false$/)
  await refused(ask(actions, "save", { settings: { fixedGapSeconds: 5 } }), 400, /fixedGapSeconds is a whole number from 15 to 3600, or 0 to match the writing$/)
  await refused(ask(actions, "save", { settings: { fixedGapSeconds: null } }), 400, /fixedGapSeconds/)
  await refused(ask(actions, "save", { settings: { shortestGapSeconds: 10 } }), 400, /shortestGapSeconds is a whole number from 15 to 3600$/)
  await refused(ask(actions, "save", { settings: { noRepeatMinutes: 1.5 } }), 400, /noRepeatMinutes/)
  await refused(ask(actions, "save", { settings: { exchangeShare: 2 } }), 400, /exchangeShare is a number from 0 to 1$/)
  await refused(ask(actions, "save", { settings: { townTalk: false, logDays: 0 } }), 400, /logDays/)
  await refused(ask(actions, "save", { settings: { townTak: true } }), 400, /unknown setting townTak/)
  // The struck list has its own action, and the version is the file's own.
  await refused(ask(actions, "save", { settings: { struck: ["a.card"] } }), 400, /unknown setting struck/)
  // Being understood's section is saved only by its own action, so a Town talk save can't replace it (the review of 2b).
  await refused(ask(actions, "save", { settings: { understood: { on: true } } }), 400, /unknown setting understood/)
  await refused(ask(actions, "save", { settings: { noticed: { on: true } } }), 400, /unknown setting noticed/)
  await refused(ask(actions, "save", { settings: { version: 2 } }), 400, /unknown setting version/)
  assert.equal(readFileSync(society(root, "settings.json"), "utf8"), before, "one bad value refuses the whole save")
  await refused(ask(actions, "nonsense"), 400, /unknown Town talk action nonsense/)
})

test("Being noticed's switch is saved by its own action, alone, and a wrong value or an unknown setting is refused", async () => {
  const root = tempRoot()
  const actions = createTalkActions(root)
  await ask(actions, "save", { settings: { townTalk: true } })
  const notice = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ input = {}) => /** @type {Promise<any>} */ (actions.run({ ...input, action: `${noticedPrefix}${name}` }))
  assert.deepEqual(await notice("save", { settings: { on: true } }), { saved: { on: true, sitting: true } })
  assert.deepEqual(await notice("save", { settings: { sitting: false } }), { saved: { on: true, sitting: false } }, "sitting together has its own switch")
  const saved = (await ask(actions, "live")).saved.settings
  assert.equal(saved.noticed.on, true)
  assert.equal(saved.townTalk, true, "the rest of the file is kept")
  await refused(notice("save", { settings: { on: "yes" } }), 400, /noticed.on is true or false/)
  await refused(notice("save", { settings: { remembered: true } }), 400, /unknown setting noticed.remembered/)
  await refused(notice("save", {}), 400, /Being noticed's settings/)
  await refused(notice("forget"), 400, /unknown Being noticed action forget/)
  assert.equal((await ask(actions, "live")).saved.settings.noticed.on, true, "a refused save changes nothing")
})

test("settings: a file a host edited by hand keeps what the page doesn't know, and one that isn't JSON is never written over", async () => {
  const root = tempRoot()
  const actions = createTalkActions(root)
  writeSettings(root, { version: 1, townTalk: true, noRepeatMinutes: 9999, later: "kept", struck: ["sample.plans", 7, "Not An Id"] })
  const seen = (await ask(actions, "live")).saved
  assert.equal(seen.settings.noRepeatMinutes, settingsDefaults.noRepeatMinutes, "an out-of-range value reads as the bot process reads it")
  assert.deepEqual(seen.struck, ["sample.plans"], "only card ids count as struck")
  assert.equal(seen.problems.length, 2)
  assert.ok(seen.problems.every((/** @type {string} */ problem) => !problem.includes("struck")), "the struck list is not a problem here")
  await ask(actions, "save", { settings: { noRepeatMinutes: 30 } })
  assert.deepEqual(settingsIn(root), { version: 1, townTalk: true, noRepeatMinutes: 30, later: "kept", struck: ["sample.plans", 7, "Not An Id"] })

  writeSettings(root, '{ "townTalk": true, "struck": ["sample.pl')
  const broken = (await ask(actions, "live")).saved
  assert.equal(broken.readable, false)
  assert.deepEqual(broken.settings, { ...settingsDefaults })
  await refused(ask(actions, "save", { settings: { townTalk: false } }), 409, /not complete JSON/)
  await refused(ask(actions, "strike", { card: "sample.plans", struck: true }), 409, /not complete JSON/)
  assert.equal(readFileSync(society(root, "settings.json"), "utf8"), '{ "townTalk": true, "struck": ["sample.pl')
})

test("striking a card writes its id to the settings file's struck list, and taking it back removes it", async () => {
  const root = tempRoot()
  const actions = createTalkActions(root)
  await ask(actions, "save", { settings: { townTalk: true } })
  const first = await ask(actions, "strike", { card: "sample.fountain.coins", struck: true })
  assert.deepEqual(first.saved.struck, ["sample.fountain.coins"])
  await ask(actions, "strike", { card: "sample.plans", struck: true })
  await ask(actions, "strike", { card: "sample.fountain.coins", struck: true })
  assert.deepEqual(settingsIn(root), { townTalk: true, version: 1, struck: ["sample.plans", "sample.fountain.coins"] })
  // Saving settings afterwards leaves the list alone.
  await ask(actions, "save", { settings: { townTalk: false } })
  assert.deepEqual(settingsIn(root).struck, ["sample.plans", "sample.fountain.coins"])

  const content = await ask(actions, "content")
  const card = (/** @type {string} */ id) => content.cards.find((/** @type {any} */ entry) => entry.id === id)
  assert.equal(card("sample.plans").struck, true)
  assert.equal(card("sample.kafra.queue").struck, false)
  assert.equal(content.counts.struck, 2)

  await ask(actions, "strike", { card: "sample.plans", struck: false })
  assert.deepEqual(settingsIn(root).struck, ["sample.fountain.coins"])
  await refused(ask(actions, "strike", { card: "no.such.card", struck: true }), 404, /no loaded card has the id no\.such\.card/)
  await refused(ask(actions, "strike", { card: "../settings", struck: true }), 400, /card/)
  await refused(ask(actions, "strike", { card: "sample.plans" }), 400, /struck/)
  await refused(ask(actions, "strike", { card: 7, struck: true }), 400, /card/)
  // A card that was removed after it was struck can still be taken off the list, and the page is told of it.
  writeSettings(root, { version: 1, struck: ["sample.fountain.coins", "gone.card"] })
  assert.deepEqual((await ask(actions, "content")).struckMissing, ["gone.card"])
  await ask(actions, "strike", { card: "gone.card", struck: false })
  assert.deepEqual(settingsIn(root).struck, ["sample.fountain.coins"])
})

test("two saves at once both land", async () => {
  const root = tempRoot()
  const actions = createTalkActions(root)
  await Promise.all([
    ask(actions, "save", { settings: { townTalk: true } }), ask(actions, "strike", { card: "sample.plans", struck: true }),
    ask(actions, "save", { settings: { logDays: 2 } }), ask(actions, "strike", { card: "sample.kafra.queue", struck: true }),
  ])
  const file = settingsIn(root)
  // Which strike lands first is not fixed; that neither is lost is.
  assert.deepEqual({ ...file, struck: [...file.struck].sort() }, { townTalk: true, version: 1, struck: ["sample.kafra.queue", "sample.plans"], logDays: 2 })
})

test("the record is read by day and town, and a cut-off last line is skipped", async () => {
  const root = tempRoot()
  writeLocale(root)
  const actions = createTalkActions(root)
  const empty = await ask(actions, "record")
  assert.deepEqual(empty, { files: [], names: {}, records: null })

  const line = (/** @type {object} */ record) => JSON.stringify({ v: 1, map: "prontera", username: "bot_aria", name: "Aria", kind: "card", heard: 1, ...record })
  mkdirSync(society(root, "talk", "prontera"), { recursive: true })
  mkdirSync(society(root, "talk", "payon"), { recursive: true })
  writeFileSync(society(root, "talk", "prontera", "2026-12-09.jsonl"), `${line({ at: 1, card: "a.one", text: "First." })}\n${line({ at: 2, card: "a.two", text: "Second." })}\n`)
  // The host ends the bot process at once on Windows, which can cut the last line off (log.mjs).
  writeFileSync(society(root, "talk", "prontera", "2026-12-10.jsonl"),
    `${line({ at: 3, card: "a.one", text: "First.", why: { tier: "ambient", matched: ["place.here all fountain"], candidates: 3 } })}\n${line({ at: 4, kind: "idle", nothingFit: true, text: undefined })}\n${line({ at: 5, text: "Cut" }).slice(0, 40)}`)
  writeFileSync(society(root, "talk", "payon", "2026-12-10.jsonl"), `${line({ at: 6, map: "payon", text: "In Payon." })}\n`)
  writeFileSync(society(root, "talk", "payon", "notes.txt"), "not a day of the record")

  const listed = await ask(actions, "record")
  assert.deepEqual(listed.files.map((/** @type {any} */ file) => `${file.day} ${file.map}`), ["2026-12-10 payon", "2026-12-10 prontera", "2026-12-09 prontera"], "newest day first")
  assert.equal(listed.names.prontera, "Prontera", "a town's name in the install's words, up to its first comma")
  assert.equal(listed.names.payon, undefined)
  assert.equal(listed.records, null)

  const day = await ask(actions, "record", { map: "prontera", day: "2026-12-10" })
  assert.equal(day.total, 2, "the cut-off line is skipped")
  assert.deepEqual(day.records.map((/** @type {any} */ record) => record.at), [3, 4])
  assert.deepEqual(day.records[0].why, { tier: "ambient", matched: ["place.here all fountain"], candidates: 3 })
  assert.equal(day.records[1].nothingFit, true)
  assert.deepEqual((await ask(actions, "record", { map: "prontera", day: "2026-12-09" })).records.map((/** @type {any} */ record) => record.text), ["First.", "Second."])
  assert.deepEqual((await ask(actions, "record", { map: "payon", day: "2026-12-10" })).records.map((/** @type {any} */ record) => record.text), ["In Payon."])
  assert.deepEqual((await ask(actions, "record", { map: "geffen", day: "2026-12-10" })).records, [], "a town with no record that day")

  await refused(ask(actions, "record", { map: "prontera" }), 400, /day/)
  await refused(ask(actions, "record", { day: "2026-12-10" }), 400, /map/)
  await refused(ask(actions, "record", { map: "../../..", day: "2026-12-10" }), 400, /map/)
  await refused(ask(actions, "record", { map: "prontera", day: "2026-12-10/../x" }), 400, /day/)
  await refused(ask(actions, "record", { map: "Prontera", day: "2026-12-10" }), 400, /map/)
})

test("the layer's state: never ran, running with one map's feed, and stopped", async () => {
  const root = tempRoot()
  writeLocale(root)
  const clock = handClock()
  let alive = true
  const actions = createTalkActions(root, { now: clock.now, alive: () => alive })

  const never = await ask(actions, "live", { map: "prontera" })
  assert.deepEqual(never.process, { running: false, everRan: false, lastWrote: null })
  assert.equal(never.state, null)
  assert.deepEqual(never.feed, { map: "prontera", written: false, lines: [] })
  const prontera = never.maps.find((/** @type {any} */ entry) => entry.map === "prontera")
  assert.deepEqual(prontera, { map: "prontera", name: "Prontera", town: true, lines: 0, players: 0 }, "the towns with a fact sheet are listed before any bot spoke")
  assert.ok(never.maps.every((/** @type {any} */ entry) => entry.town))

  // While the page asks, `watching` is kept fresh, so the bot process writes every map's feed (index.mjs).
  const watching = society(root, "watching")
  assert.ok(existsSync(watching), "the first look writes it")
  const stamp = () => readFileSync(watching, "utf8")
  const firstStamp = stamp()
  clock.pass(watchEvery - 1000)
  await ask(actions, "live")
  assert.equal(stamp(), firstStamp, "not on every look")
  clock.pass(2000)
  await ask(actions, "live")
  assert.notEqual(stamp(), firstStamp, "but again before the bot process would stop")

  const said = { at: clock.now(), play: 5000, map: "prontera", username: "bot_aria", name: "Aria", kind: "card", card: "sample.plans", text: "Heading out today?", heard: 1, why: { tier: "ambient", matched: [], candidates: 2 } }
  const writeLive = (/** @type {object} */ more = {}) => writeFileSync(society(root, "live.json"), JSON.stringify({
    version: 1, at: clock.now(), play: 5000, mode: "on", switchedOff: null, settings: { ...settingsDefaults, townTalk: true }, settingsProblems: [], areaSize: 14, hearing: 9,
    content: { good: true, loadedAt: clock.now(), cards: 42, reviewed: 38, refused: [], errors: [], warnings: [], untagged: [] }, bots: { signedIn: 20, wrapped: 20 },
    players: { prontera: 1 }, heard: { listeners: 1, entries: 3 }, errors: { total: 0, recent: 0 }, tally: { swapped: 1 }, log: { lines: 2, recorded: 1, capped: 0 },
    cpu: { upMs: 60000, totalMs: 12, share: 0.0002, lastMinuteMs: 12, lastMinuteShare: 0.0002, parts: { wrapper: { ms: 10, calls: 40 } } },
    feed: "every map", lines: { prontera: 1, prt_fild08: 1 }, maps: { prontera: [said], prt_fild08: [{ ...said, map: "prt_fild08", kind: "other", text: undefined, heard: 0 }] }, ...more,
  }))
  writeLive()
  writeFileSync(society(root, "lock.json"), JSON.stringify({ pid: 4242, at: clock.now() }))

  const running = await ask(actions, "live", { map: "prontera" })
  assert.deepEqual(running.process, { running: true, everRan: true, lastWrote: clock.now() })
  assert.equal(running.state.mode, "on")
  assert.equal(running.state.cpu.parts.wrapper.calls, 40)
  assert.equal(running.state.maps, undefined, "every map's feed stays on the server; the page asks for one map")
  assert.equal(running.state.lines, undefined)
  assert.deepEqual(running.feed, { map: "prontera", written: true, lines: [said] })
  const maps = Object.fromEntries(running.maps.map((/** @type {any} */ entry) => [entry.map, entry]))
  assert.deepEqual(maps.prontera, { map: "prontera", name: "Prontera", town: true, lines: 1, players: 1 })
  assert.deepEqual(maps.prt_fild08, { map: "prt_fild08", name: "Prontera Field", town: false, lines: 1, players: 0 })
  assert.equal(running.maps.at(-1).map, "prt_fild08", "towns first")
  assert.equal((await ask(actions, "live")).feed, null, "no map asked, no feed sent")
  assert.deepEqual((await ask(actions, "live", { map: "geffen" })).feed, { map: "geffen", written: false, lines: [] })
  await refused(ask(actions, "live", { map: "../x" }), 400, /map/)

  // The lock's holder is gone: the host stopped the bots.
  alive = false
  assert.equal((await ask(actions, "live")).process.running, false)
  alive = true
  assert.equal((await ask(actions, "live")).process.running, true)
  // The process runs but stopped writing its state.
  clock.pass(liveStale + 1000)
  writeFileSync(society(root, "lock.json"), JSON.stringify({ pid: 4242, at: clock.now() }))
  const stopped = await ask(actions, "live", { map: "prontera" })
  assert.equal(stopped.process.running, false)
  assert.equal(stopped.process.everRan, true)
  assert.equal(stopped.feed.lines.length, 1, "what it last wrote is still shown")
  // It switched itself off, and says why.
  clock.pass(1000)
  writeLive({ mode: "switchedOff", switchedOff: { at: clock.now(), reason: "20 errors in 10 minutes, the last in the wrapper: boom" } })
  const off = await ask(actions, "live")
  assert.equal(off.process.running, true)
  assert.equal(off.state.switchedOff.reason, "20 errors in 10 minutes, the last in the wrapper: boom")
  // A live.json caught half written keeps what was read before.
  clock.pass(1000)
  writeFileSync(society(root, "live.json"), '{ "version": 1, "mode": "o')
  assert.equal((await ask(actions, "live")).state.mode, "switchedOff")
})

test("the content: every card with its lines, what is not checked yet, his lines not yet tagged, and files refused with the reason", async () => {
  const root = tempRoot()
  const content = await ask(createTalkActions(root), "content")
  assert.deepEqual(content.refused, [])
  assert.deepEqual(content.errors, [])
  assert.deepEqual(content.untagged, [], "every line of his is tagged in upstream.yaml")
  assert.equal(content.counts.cards, content.cards.length)
  assert.equal(content.counts.written + content.counts.his, content.counts.cards)
  assert.equal(content.counts.his, 38, "his 26 idle and 12 errand lines")
  const coins = content.cards.find((/** @type {any} */ card) => card.id === "sample.fountain.coins")
  assert.deepEqual({ ...coins, beats: undefined }, {
    id: "sample.fountain.coins", file: "samples.yaml", his: false, pool: undefined, tier: "ambient", moment: "idle", reviewed: false, retired: undefined, elsewhere: undefined,
    needs: ["place.here all fountain", "a.speaker.role any sitter|wanderer"], struck: false, beats: undefined,
  })
  assert.deepEqual(coins.beats, [{ who: "a", say: [["Someone threw a {item:909} in the fountain again. Who does that?"], ["Another {item:909} in the fountain. People are strange."]], emote: undefined, wait: undefined, voices: [[], []] }])
  const queue = content.cards.find((/** @type {any} */ card) => card.id === "sample.kafra.queue")
  assert.deepEqual(queue.beats.map((/** @type {any} */ beat) => [beat.who, beat.say.length, beat.emote, beat.wait]), [["a", 1, undefined, undefined], ["b", 1, undefined, 3], ["a", 0, "sweat", undefined]])
  const fountain = content.cards.find((/** @type {any} */ card) => card.his && card.beats[0].say[0][0] === "The fountain is busy today.")
  assert.equal(fountain.pool, "wanderer")
  assert.equal(fountain.reviewed, true)
  assert.ok(content.cards.some((/** @type {any} */ card) => card.his && typeof card.retired === "string"), "a line Town talk never chooses says why")
  assert.equal(content.counts.unchecked, content.cards.filter((/** @type {any} */ card) => !card.his && !card.reviewed && !card.retired).length)
  assert.equal(content.counts.held, content.cards.filter((/** @type {any} */ card) => !card.his && card.retired).length)
  assert.ok(content.counts.held > 0, "the held originals are counted apart")
  assert.equal(content.counts.retired, content.cards.filter((/** @type {any} */ card) => card.his && card.retired).length)
  // Each variant carries the voices that say it, so the page can show them.
  const voiced = content.cards.find((/** @type {any} */ card) => card.beats.some((/** @type {any} */ beat) => beat.voices.some((/** @type {string[]} */ ids) => ids.length)))
  assert.ok(voiced, "a card with a variant written for some voices")
  for (const beat of voiced.beats) assert.equal(beat.voices.length, beat.say.length)

  // A content folder with one file that fails its checks, and a line of his that the tagged copy lacks.
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-content-"))
  writeFileSync(path.join(folder, "towns.yaml"), "schema: 1\ntowns:\n  prontera: {}\n")
  writeFileSync(path.join(folder, "upstream.yaml"), 'schema: 1\nupstream:\n  wanderer:\n    - say: "The fountain is busy today."\n')
  writeFileSync(path.join(folder, "bad.yaml"), 'schema: 1\ncards:\n  - id: bad.card\n    tier: ambient\n    moment: idle\n    reviewed: true\n    cast: { a: {} }\n    needs: { place.nowhere: true }\n    beats: [{ who: a, say: ["Hello."] }]\n')
  const broken = await ask(createTalkActions(root, { contentDir: folder }), "content")
  assert.deepEqual(broken.refused, ["bad.yaml"])
  assert.ok(broken.errors.length >= 1 && broken.errors.every((/** @type {string} */ reason) => reason.startsWith("bad.yaml: ")), "each reason names its file")
  assert.ok(!broken.cards.some((/** @type {any} */ card) => card.id === "bad.card"), "a refused file gives no cards")
  assert.equal(broken.cards.length, 1)
  assert.ok(broken.untagged.length >= 30, "his other lines are listed until they are tagged")
  assert.ok(broken.untagged.every((/** @type {any} */ line) => typeof line.pool === "string" && typeof line.text === "string"))
})

test("the wrapper round world.admin answers the page's actions and passes everything else to his function untouched", async () => {
  const root = tempRoot()
  /** @type {unknown[][]} */
  const calls = []
  const world = {
    marker: "his",
    /** @param {string} method @param {unknown} [input] */
    async admin(method, input) {
      calls.push([this?.marker, method, input])
      return { his: true }
    },
    handle() {
      return "players"
    },
  }
  const hisHandle = world.handle
  assert.equal(withTownTalk(world, { root }), world)
  assert.equal(world.handle, hisHandle, "world.handle, which serves players, is not touched")

  assert.deepEqual(await world.admin("GET", {}), { his: true })
  assert.deepEqual(await world.admin("POST", { action: "economy", enabled: true }), { his: true })
  assert.deepEqual(await world.admin("POST", { mod: { id: "x" } }), { his: true })
  // Only a POST is the page's: his GET takes no input, and a townTalk action in one is not answered.
  assert.deepEqual(await world.admin("GET", { action: "townTalk.live" }), { his: true })
  assert.deepEqual(await world.admin("POST", null), { his: true })
  assert.deepEqual(await world.admin("POST", { action: 7 }), { his: true })
  assert.deepEqual(await world.admin("POST"), { his: true })
  assert.deepEqual(calls, [
    ["his", "GET", {}], ["his", "POST", { action: "economy", enabled: true }], ["his", "POST", { mod: { id: "x" } }], ["his", "GET", { action: "townTalk.live" }],
    ["his", "POST", null], ["his", "POST", { action: 7 }], ["his", "POST", undefined],
  ])

  const live = await world.admin("POST", { action: "townTalk.live" })
  assert.equal(live.process.everRan, false)
  assert.equal(calls.length, 7, "his function is not called for the page's actions")
  await refused(world.admin("POST", { action: "townTalk.nonsense" }), 400, /unknown Town talk action/)
  await refused(world.admin("POST", { action: "townTalk.constructor" }), 400, /unknown Town talk action/)
  assert.throws(() => withTownTalk(/** @type {any} */ ({ handle() {} }), { root }), /world\.admin/, "a rebase that moves the admin's way in is noticed at start")
})
