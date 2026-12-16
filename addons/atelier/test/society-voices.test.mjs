// The fork's living world (spec 01, "Voices, after the fe-dialogue voices study"): every bot's voice and leaning
// (addons/atelier/server/society/voices.mjs). A voice is a weighted pick from a hash of the username, by the bot's temperament,
// aspiration and class, and never changes; over a whole world the shares stay close to the fe-dialogue skill's
// casting page: plain the most common single voice, the strong voices rare. Names here are made up.
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { jobs } from "../../../server/bots/builds.mjs"
import { createLife } from "../../../server/world/life.mjs"
import { speakerFacts } from "../server/society/facts.mjs"
import { planRoster } from "../../../server/bots/builds.mjs"
import { aboveAll, baseShares, castVoice, createVoiceBook, leaningIds, leanings, towards, voiceWeights, voices } from "../server/society/voices.mjs"

/** A made-up world of `count` bots: usernames, his jobs in turn, and his life records' temperament and aspiration. */
function world(count = 20000) {
  return Array.from({ length: count }, (_, index) => {
    const life = createLife(`Made Up ${index}`)
    return { username: `made_up_${index}`, job: jobs[index % jobs.length].name, temperament: life.temperament, aspiration: life.aspiration }
  })
}

test("the 27 voices of the casting page, with shares that add up to 100", () => {
  assert.equal(voices.length, 27)
  assert.equal(new Set(voices).size, 27)
  assert.deepEqual(Object.keys(baseShares).sort(), [...voices].sort())
  assert.equal(Object.values(baseShares).reduce((sum, share) => sum + share, 0), 100)
  assert.deepEqual(Object.keys(leanings).sort(), ["arrogant", "cold-certain", "cutting", "direct", "gloomy", "indifferent", "mean", "mercenary", "polite-contempt", "sarcastic"])
  for (const [voice, list] of Object.entries(leanings)) {
    assert.ok(list.length >= 2 && list.length <= 3, `${voice} has two or three leanings`)
    assert.ok(list.filter(leaning => leaning.nudge === "bold").length <= 1 && list.filter(leaning => leaning.nudge === "patient").length <= 1)
  }
  assert.ok(leaningIds.every(id => /^[a-z-]+\.[a-z-]+$/.test(id)))
})

test("twelve bots' first voices are pinned, so a change to the table that would recast new bots is seen", () => {
  // Saved bots keep theirs whatever the table says (createVoiceBook); this pins what a bot new to the book is given.
  const pinned = /** @type {[string, string, string, string, string, string?][]} */ ([
    ["bot_aldric", "Knight", "bold", "hunt", "sarcastic", "sarcastic.then-kindness"], ["bot_brynn", "Priest", "patient", "help", "proud"],
    ["bot_corin", "Wizard", "curious", "collect", "eager"], ["bot_dalia", "Assassin Cross", "sociable", "prosper", "gentle"],
    ["bot_elowen", "Sage", "patient", "explore", "arrogant", "arrogant.open"], ["bot_faren", "Blacksmith", "bold", "prosper", "plain"],
    ["bot_gwen", "Dancer", "sociable", "explore", "hearty"], ["bot_hale", "Monk", "bold", "hunt", "vain"],
    ["bot_iris", "High Priest", "curious", "help", "gentle"], ["bot_joss", "Rogue", "sociable", "collect", "indifferent", "indifferent.costless-offer"],
    ["bot_kael", "Paladin", "patient", "hunt", "courteous"], ["bot_lune", "Alchemist", "curious", "collect", "eager"],
  ])
  for (const [username, job, temperament, aspiration, voice, leaning] of pinned) {
    assert.deepEqual(castVoice({ username, job, temperament, aspiration }), leaning ? { voice, leaning } : { voice }, username)
  }
})

test("the book keeps a bot's first voice for good: a changed table, a new class or a restart doesn't recast it", () => {
  const book = createVoiceBook()
  const bot = { username: "Made_Up_Keeper", job: "Blacksmith", temperament: "bold", aspiration: "prosper" }
  const first = /** @type {{ voice: string }} */ (book.castOf(bot))
  assert.ok(book.takeChanged() && !book.takeChanged(), "a new voice marks the book changed, once")
  // Whatever the bot becomes later, the book answers with what it was given first.
  assert.deepEqual(book.castOf({ ...bot, job: "Whitesmith", temperament: "patient", aspiration: "help" }), first)
  assert.equal(book.castOf({ ...bot, temperament: undefined, username: "someone_new" }), undefined, "nothing for a bot without its life record")
  const again = createVoiceBook(JSON.parse(JSON.stringify(book.toJSON())))
  assert.deepEqual(again.castOf({ ...bot, username: "made_up_keeper", job: "Priest" }), first, "and after a restart, read from voices.json")
  assert.equal(again.takeChanged(), false)
  // A saved entry the table no longer knows is left out, not trusted.
  assert.equal(createVoiceBook({ bots: [["x", "whispery"]] }).size(), 0)
})

test("on the 2,000-bot roster's own usernames the shares come out as the weights say", () => {
  const roster = planRoster(2000)
  let expected = 0
  let plain = 0
  for (const plan of roster) {
    const life = createLife(plan.name)
    const weights = voiceWeights({ temperament: life.temperament, aspiration: life.aspiration, job: plan.job })
    const total = weights.reduce((sum, [, weight]) => sum + weight, 0)
    expected += (new Map(weights).get("plain") ?? 0) / total
    if (castVoice({ username: plan.username, job: plan.job, temperament: life.temperament, aspiration: life.aspiration })?.voice === "plain") plain++
  }
  const [want, got] = [(100 * expected) / roster.length, (100 * plain) / roster.length]
  assert.ok(Math.abs(want - got) < 2, `plain: the weights give ${want.toFixed(1)}%, the roster gets ${got.toFixed(1)}%`)
  // Names that differ only in their last letter share a voice no more often than any two bots do.
  let same = 0
  const pairs = 4000
  for (let index = 0; index < pairs; index++) {
    const cast = (/** @type {string} */ last) => castVoice({ username: `bot_neighbour${index}${last}`, job: "Knight", temperament: "bold", aspiration: "hunt" })?.voice
    if (cast("a") === cast("b")) same++
  }
  const weights = voiceWeights({ job: "Knight", temperament: "bold", aspiration: "hunt" })
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0)
  const chance = weights.reduce((sum, [, weight]) => sum + (weight / total) ** 2, 0)
  assert.ok(same / pairs < chance * 1.5, `neighbouring names share a voice ${((100 * same) / pairs).toFixed(1)}% of the time, chance is ${(100 * chance).toFixed(1)}%`)
})

test("a first pick ignores the username's case and waits until the temperament and aspiration are known", () => {
  // What keeps a voice for good is the book (the test above); this is only the pick for a bot the book lacks.
  const bot = { username: "made_up_7", job: "Monk", temperament: "bold", aspiration: "hunt" }
  const first = castVoice(bot)
  assert.deepEqual(castVoice({ ...bot, username: "MADE_UP_7" }), first, "usernames compare without case")
  assert.equal(castVoice({ ...bot, temperament: undefined }), undefined)
  assert.equal(castVoice({ ...bot, aspiration: undefined }), undefined)
  assert.ok(voices.includes(/** @type {any} */ (first).voice))
})

test("a class keeps its voice when it moves within its line, and leanings pull the weights the casting page's way", () => {
  for (const [from, to] of [["Blacksmith", "Whitesmith"], ["Rogue", "Stalker"], ["Bard", "Clown"], ["Dancer", "Gypsy"]]) {
    assert.deepEqual(voiceWeights({ temperament: "bold", aspiration: "hunt", job: from }), voiceWeights({ temperament: "bold", aspiration: "hunt", job: to }), `${from} and ${to}`)
  }
  const weight = (/** @type {Parameters<typeof voiceWeights>[0]} */ bot, /** @type {string} */ voice) => new Map(voiceWeights(bot)).get(voice) ?? 0
  assert.ok(weight({ job: "Priest" }, "gentle") > weight({ job: "Knight" }, "gentle"))
  assert.ok(weight({ temperament: "bold" }, "shy") < baseShares.shy, "bold leans away from shy")
  assert.ok(weight({ job: "High Wizard" }, "arrogant") > weight({ job: "Wizard" }, "arrogant"), "above all for a High Wizard")
})

test("every class row leans as casting.md's Class table reads, for both classes of the row", () => {
  // Written from the table, row by row: an ordinary lean adds towards (2), "above all" for one class makes it aboveAll
  // (3) for that class; "for a Paladin" alone is an ordinary lean for the Paladin. Every other voice adds nothing.
  const lean = (/** @type {string[]} */ list, /** @type {Record<string, number>} */ more = {}) => ({ ...Object.fromEntries(list.map(voice => [voice, towards])), ...more })
  const knight = lean(["courteous", "blunt", "hearty", "devoted", "direct", "cold-certain"])
  const crusader = lean(["courteous", "devoted", "caretaker", "grand"])
  const priest = lean(["gentle", "caretaker", "courteous", "plain", "gloomy"])
  const monk = lean(["blunt", "hearty", "verdict", "direct", "mean"])
  const wizard = lean(["proud", "precise", "grand", "vain", "arrogant"])
  const sage = lean(["precise", "grand", "easy", "teasing", "cutting", "indifferent", "arrogant"])
  const hunter = lean(["verdict", "gentle", "precise", "eager", "direct", "indifferent"])
  const bard = lean(["teasing", "grand", "vain", "easy", "sarcastic"])
  const dancer = lean(["teasing", "eager", "vain", "hearty", "sarcastic", "polite-contempt"])
  const assassin = lean(["verdict", "devoted", "ominous", "blunt", "cold-certain", "mercenary", "indifferent"])
  const rogue = lean(["teasing", "easy", "blunt", "mercenary", "sarcastic", "mean"])
  const blacksmith = lean(["hearty", "blunt", "precise", "easy", "mercenary", "direct", "gloomy"])
  const alchemist = lean(["precise", "eager", "ominous", "shy", "indifferent", "cutting"])
  /** @type {[string, Record<string, number>][]} */
  const rows = [
    ["Knight", knight], ["Lord Knight", knight],
    ["Crusader", crusader], ["Paladin", { ...crusader, "cold-certain": towards }],
    ["Priest", priest], ["High Priest", priest],
    ["Monk", monk], ["Champion", monk],
    ["Wizard", wizard], ["High Wizard", { ...wizard, arrogant: aboveAll }],
    ["Sage", sage], ["Professor", { ...sage, cutting: aboveAll, indifferent: aboveAll }],
    ["Hunter", hunter], ["Sniper", hunter],
    ["Bard", bard], ["Clown", bard], ["Dancer", dancer], ["Gypsy", dancer],
    ["Assassin", assassin], ["Assassin Cross", { ...assassin, "cold-certain": aboveAll, mercenary: aboveAll, indifferent: aboveAll }],
    ["Rogue", rogue], ["Stalker", rogue],
    ["Blacksmith", blacksmith], ["Whitesmith", blacksmith],
    ["Alchemist", alchemist], ["Creator", alchemist],
  ]
  for (const [job, expected] of rows) {
    const weights = new Map(voiceWeights({ job }))
    for (const voice of voices) assert.equal(weights.get(voice), baseShares[voice] + (expected[voice] ?? 0), `${job}, ${voice}`)
  }
})

test("over a whole world, plain is the most common voice and the strong ones stay rare", () => {
  const counts = new Map()
  const leaned = new Map()
  const bots = world()
  for (const bot of bots) {
    const cast = /** @type {{ voice: string, leaning?: string }} */ (castVoice(bot))
    counts.set(cast.voice, (counts.get(cast.voice) ?? 0) + 1)
    assert.equal(Boolean(cast.leaning), Object.hasOwn(leanings, cast.voice), `${cast.voice} has a leaning exactly when it has leanings`)
    if (cast.leaning) {
      assert.ok(cast.leaning.startsWith(`${cast.voice}.`))
      leaned.set(cast.leaning, (leaned.get(cast.leaning) ?? 0) + 1)
    }
  }
  const share = (/** @type {string} */ voice) => (100 * (counts.get(voice) ?? 0)) / bots.length
  for (const voice of voices) assert.ok(share(voice) > 1, `${voice} is heard: ${share(voice).toFixed(1)}%`)
  for (const voice of voices) if (voice !== "plain") assert.ok(share(voice) < share("plain"), `plain outnumbers ${voice}`)
  assert.ok(share("plain") >= 10 && share("plain") < 20, `plain is under a fifth: ${share("plain").toFixed(1)}%`)
  for (const voice of ["cold-certain", "polite-contempt", "arrogant", "mean", "cutting", "grand", "vain", "ominous"]) {
    assert.ok(share(voice) < 4, `${voice} stays rare: ${share(voice).toFixed(1)}%`)
  }
  for (const id of leaningIds) assert.ok((leaned.get(id) ?? 0) > 0, `${id} is someone's leaning`)
})

test("temperament nudges the leaning: bold bots toward the harshest, sociable ones toward the deed", () => {
  const count = (/** @type {string} */ temperament, /** @type {string} */ leaning) => {
    let found = 0
    let mercenaries = 0
    for (let index = 0; index < 40000 && mercenaries < 600; index++) {
      const cast = castVoice({ username: `nudged_${index}`, job: "Blacksmith", temperament, aspiration: "prosper" })
      if (cast?.voice !== "mercenary") continue
      mercenaries++
      if (cast.leaning === leaning) found++
    }
    return found / mercenaries
  }
  assert.ok(count("bold", "mercenary.full-price") > count("sociable", "mercenary.full-price"))
  assert.ok(count("sociable", "mercenary.cut-for-friend") > count("bold", "mercenary.cut-for-friend"))
})

test("speaker facts carry the voice and the leaning once the life record is there", () => {
  const now = Date.UTC(2026, 11, 10, 12)
  const view = { username: "made_up_3", job: "Sage", life: { temperament: "curious", aspiration: "explore", memories: [], visits: {} } }
  const facts = speakerFacts(view, now)
  const cast = /** @type {{ voice: string, leaning?: string }} */ (castVoice({ username: "made_up_3", job: "Sage", temperament: "curious", aspiration: "explore" }))
  assert.deepEqual([...(/** @type {Set<string>} */ (facts["speaker.voice"]))], [cast.voice])
  assert.deepEqual([...(/** @type {Set<string>} */ (facts["speaker.leaning"]))], cast.leaning ? [cast.leaning] : [])
  const before = speakerFacts({ username: "made_up_3", job: "Sage" }, now)
  assert.equal(before["speaker.voice"], undefined)
  assert.equal(before["speaker.leaning"], undefined)
})

test("a variant written for some voices is said only by a speaker of one of them", async () => {
  const { readFileSync } = await import("node:fs")
  const path = await import("node:path")
  const { stringify } = await import("yaml")
  const { checkContent, contentDir } = await import("../server/society/cards.mjs")
  const { chooseCard, countSayable } = await import("../server/society/choose.mjs")
  const { canFill, linesFor, pickVariant, voicesOf } = await import("../server/society/lines.mjs")
  const towns = { name: "towns.yaml", text: readFileSync(path.join(contentDir, "towns.yaml"), "utf8") }
  const card = {
    id: "test.voiced", tier: "ambient", moment: "idle", reviewed: false, cast: { a: {} },
    beats: [{ who: "a", say: [
      { voices: ["gloomy"], say: "It's going to rain on the whole party again, I can feel it." },
      { voices: ["direct.bare-reason", "plain"], say: ["I'm heading out now.", "Anyone coming?"] },
    ] }],
  }
  const content = checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards: [card] }) }])
  assert.deepEqual(content.errors, [])
  const checked = /** @type {import("../server/society/cards.mjs").Card} */ (content.cards.get("test.voiced"))
  assert.ok(checked.voiced)
  assert.deepEqual(checked.beats[0].say.map(variant => variant.voices), [["gloomy"], ["direct.bare-reason", "plain"]])
  const as = (/** @type {string[]} */ ids) => ({ voices: { a: new Set(ids) } })
  assert.deepEqual(linesFor(checked.beats[0], as(["gloomy", "gloomy.stays"]), () => 0), ["It's going to rain on the whole party again, I can feel it."])
  assert.deepEqual(linesFor(checked.beats[0], as(["direct", "direct.bare-reason"]), () => 0), ["I'm heading out now.", "Anyone coming?"])
  assert.equal(linesFor(checked.beats[0], as(["mean", "mean.no-reason"]), () => 0), undefined, "with no ordinary variant, a voice none names has nothing to say")
  assert.equal(canFill(checked.beats, {}), false, "nor has a speaker whose voice isn't known")
  const facts = { "speaker.voice": new Set(["plain"]), "speaker.leaning": new Set() }
  assert.deepEqual([...voicesOf(facts)], ["plain"])
  const heard = { heardAt: () => undefined }
  const moment = (/** @type {object} */ speakerFacts) => ({ place: {}, cast: { a: { facts: speakerFacts } }, listeners: [], heard, now: 0, window: 1, playUnreviewed: true, random: () => 0 })
  assert.equal(chooseCard(content, "idle", { ...moment(facts), fill: { voices: { a: voicesOf(facts) } } })?.card.id, "test.voiced")
  const mean = { "speaker.voice": new Set(["mean"]), "speaker.leaning": new Set(["mean.no-reason"]) }
  assert.equal(chooseCard(content, "idle", { ...moment(mean), fill: { voices: { a: voicesOf(mean) } } }), undefined)
  assert.equal(countSayable(content, [{ place: {}, facts, paired: false }], { playUnreviewed: true }).sayable, 1)
  assert.equal(countSayable(content, [{ place: {}, facts: mean, paired: false }], { playUnreviewed: true }).sayable, 0)
  // With an ordinary variant beside them, every voice of the first seventeen the others don't name says that one;
  // one of the ten newer voices says it only when it is marked neutral.
  const withOrdinary = (/** @type {unknown} */ ordinary) => checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards: [{ ...card, beats: [{ who: "a", say: [...card.beats[0].say, ordinary] }] }] }) }])
  const open = withOrdinary("I'm going hunting, does anyone want to come?")
  const openBeat = /** @type {import("../server/society/cards.mjs").Card} */ (open.cards.get("test.voiced")).beats[0]
  assert.deepEqual(linesFor(openBeat, as(["hearty", "hearty.loud"]), () => 0), ["I'm going hunting, does anyone want to come?"])
  assert.equal(linesFor(openBeat, as(["mean", "mean.no-reason"]), () => 0), undefined, "a mean bot never says the ordinary warm line")
  assert.deepEqual(linesFor(openBeat, as(["gloomy", "gloomy.stays"]), () => 0), ["It's going to rain on the whole party again, I can feel it."], "a gloomy bot says only its own")
  assert.equal(countSayable(open, [{ place: {}, facts: mean, paired: false }], { playUnreviewed: true }).sayable, 0)
  const flat = withOrdinary({ neutral: true, say: "Hunting time. Anyone coming?" })
  assert.deepEqual(flat.errors, [])
  const flatBeat = /** @type {import("../server/society/cards.mjs").Card} */ (flat.cards.get("test.voiced")).beats[0]
  assert.deepEqual(linesFor(flatBeat, as(["mean", "mean.no-reason"]), () => 0), ["Hunting time. Anyone coming?"], "a neutral line suits every voice")
  assert.deepEqual(pickVariant(flatBeat, as(["gloomy"]), () => 0), { messages: ["It's going to rain on the whole party again, I can feel it."], own: true })
  assert.deepEqual(pickVariant(flatBeat, as(["mean"]), () => 0), { messages: ["Hunting time. Anyone coming?"], own: false })
  assert.equal(countSayable(flat, [{ place: {}, facts: mean, paired: false }], { playUnreviewed: true }).sayable, 1)
  assert.ok(withOrdinary({ neutral: true, voices: ["mean"], say: "Hunting." }).errors.length, "neutral and voices together fail")
  const bad = checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards: [{ ...card, beats: [{ who: "a", say: [{ voices: ["whispery"], say: "Hello there.", tone: 1 }] }] }] }) }])
  assert.ok(bad.errors.some(problem => /unknown voice or leaning whispery/.test(problem.message)))
  assert.ok(bad.errors.some(problem => /unknown key tone/.test(problem.message)))
})

test("a saved leaning the table no longer knows is picked again, as a first cast picks it; the voice stays (the 1e merge review, D6)", () => {
  const bot = { username: "Made_Up_Repick", job: "Knight", temperament: "bold", aspiration: "hunt" }
  for (const saved of [["made_up_repick", "gloomy", "gloomy.renamed"], ["made_up_repick", "gloomy"], ["made_up_repick", "gloomy", "mean.no-reason"]]) {
    const book = createVoiceBook({ version: 1, bots: [saved] })
    assert.equal(book.takeChanged(), false)
    assert.deepEqual(book.castOf({ ...bot, temperament: undefined }), { voice: "gloomy" }, "until its temperament is known it keeps the voice alone")
    const cast = /** @type {{ voice: string, leaning?: string }} */ (book.castOf(bot))
    assert.equal(cast.voice, "gloomy", JSON.stringify(saved))
    assert.ok(cast.leaning && leaningIds.includes(cast.leaning) && cast.leaning.startsWith("gloomy."), `${JSON.stringify(saved)} gets ${cast.leaning}`)
    assert.equal(cast.leaning, createVoiceBook({ version: 1, bots: [saved] }).castOf(bot)?.leaning, "the same pick every time")
    assert.equal(book.takeChanged(), true, "and the book is saved again")
    assert.deepEqual(book.castOf({ ...bot, temperament: "patient" }), cast, "once picked, it is kept")
  }
  // A voice without leanings keeps no leaning; an unknown voice is left out and counted.
  assert.deepEqual(createVoiceBook({ bots: [["x", "plain", "gloomy.stays"]] }).castOf({ username: "x", temperament: "bold", aspiration: "hunt" }), { voice: "plain" })
  const mixed = createVoiceBook({ bots: [["x", "whispery"], ["y", "plain"], "junk"] })
  assert.deepEqual([mixed.size(), mixed.skipped()], [1, 2])
})

/** A layer in a fresh folder over one sitter by Prontera's fountain with a player in hearing, Town talk on. */
async function voicedLayer(/** @type {string} */ root, /** @type {string} */ name = "Voiced", from = Date.UTC(2026, 11, 10, 12)) {
  const { start } = await import("../server/society/index.mjs")
  const { FakeBot, handClock, namedCards, writeLocale, writeSettings } = await import("./society-fakes.mjs")
  writeSettings(root, { townTalk: true, playUnreviewed: true, fixedGapSeconds: 15 })
  writeLocale(root)
  const bot = new FakeBot({ name, role: "sitter" }, "prontera", 156, 191)
  bot.life = /** @type {any} */ ({ temperament: "bold", aspiration: "hunt", memories: [], visits: {} })
  bot.sees("Listener", 158, 191)
  /** @type {string[]} */
  const logged = []
  const clock = handClock(from)
  const layer = await start({ bots: [bot], humanMaps: new Set(["prontera"]), names: new Set([name]), root, log: message => logged.push(message), contentDir: namedCards(), timers: false, wall: clock.now })
  await layer.run("bots")
  return { layer, bot, logged }
}
const voicesFile = (/** @type {string} */ root, name = "voices.json") => path.join(root, ".bifrost", "world", "society", name)

test("voices.json is written, read back across a restart, and the observer speaks with the saved voice, not a fresh pick", async () => {
  const { tempRoot } = await import("./society-fakes.mjs")
  const root = tempRoot()
  const first = await voicedLayer(root)
  first.bot.say("Buying Jellopy, three Zeny each.")
  await first.layer.run("heard")
  await first.layer.stop()
  const saved = JSON.parse(readFileSync(voicesFile(root), "utf8"))
  const entry = saved.bots.find((/** @type {any[]} */ one) => one[0] === "bot_voiced")
  assert.ok(entry, "the bot's first voice is saved")
  // Another voice for the same bot, as if the table had changed since: the saved one is what it speaks with.
  const other = entry[1] === "gloomy" ? ["bot_voiced", "mean", "mean.grudging-yes"] : ["bot_voiced", "gloomy", "gloomy.stays"]
  writeFileSync(voicesFile(root), JSON.stringify({ version: 1, bots: [other] }))
  const again = await voicedLayer(root)
  again.bot.say("Buying Jellopy, three Zeny each.")
  const line = again.layer.live().maps.prontera.at(-1)
  assert.equal(line.kind, "card")
  assert.equal(line.voice, other[1], "the voice the observer passed is the book's")
  await again.layer.stop()
})

test("a damaged voices.json is kept aside and the host told before it is written anew; a failed write is tried again", async () => {
  const { tempRoot } = await import("./society-fakes.mjs")
  const root = tempRoot()
  mkdirSync(path.dirname(voicesFile(root)), { recursive: true })
  writeFileSync(voicesFile(root), "{\"version\": 1, \"bots\": [[\"bot_voi")
  const { layer, bot, logged } = await voicedLayer(root)
  assert.ok(logged.some(message => /voices\.json is not a voice book, so it is kept as voices\.unreadable-2026-12-10T12-00-00-000Z\.json/.test(message)), logged.join("\n"))
  assert.equal(readFileSync(voicesFile(root, "voices.unreadable-2026-12-10T12-00-00-000Z.json"), "utf8"), "{\"version\": 1, \"bots\": [[\"bot_voi")
  bot.say("Buying Jellopy, three Zeny each.")
  // The write fails once (a folder stands where the file goes): the voices are still marked to save.
  rmSync(voicesFile(root))
  mkdirSync(voicesFile(root))
  await layer.run("heard")
  assert.ok(layer.live().errors.total >= 1, "the failed write is counted")
  rmSync(voicesFile(root), { recursive: true })
  await layer.run("heard")
  assert.ok(JSON.parse(readFileSync(voicesFile(root), "utf8")).bots.some((/** @type {any[]} */ one) => one[0] === "bot_voiced"), "and written at the next save")
  await layer.stop()
})

test("reading voices.json fails open: a file that can't be read, or a copy that can't be kept aside, leaves it unwritten and the layer on (the fix round's review)", async () => {
  const { tempRoot } = await import("./society-fakes.mjs")
  // A folder where the file goes: reading it fails.
  const unreadable = tempRoot()
  mkdirSync(voicesFile(unreadable), { recursive: true })
  const one = await voicedLayer(unreadable)
  assert.ok(one.logged.some(message => /voices\.json could not be read/.test(message)), one.logged.join("\n"))
  one.bot.say("Buying Jellopy, three Zeny each.")
  assert.equal(one.layer.live().mode, "on")
  await one.layer.run("heard")
  assert.equal(one.layer.live().errors.total, 0, "and nothing tries to write over it")
  await one.layer.stop()
  // A damaged file whose copy can't be written (a folder stands where the copy goes): the start goes on.
  const blocked = tempRoot()
  mkdirSync(voicesFile(blocked, "voices.unreadable-2026-12-10T12-00-00-000Z.json"), { recursive: true })
  writeFileSync(voicesFile(blocked), "not json")
  const two = await voicedLayer(blocked)
  assert.ok(two.logged.some(message => /voices\.json could not be kept aside/.test(message)), two.logged.join("\n"))
  two.bot.say("Buying Jellopy, three Zeny each.")
  assert.equal(two.layer.live().mode, "on", "Town talk still plays")
  await two.layer.run("heard")
  assert.equal(readFileSync(voicesFile(blocked), "utf8"), "not json", "and the damaged file is not written over")
  await two.layer.stop()
})

test("a second damaged voices.json gets its own copy, so an earlier copy is never overwritten", async () => {
  const { tempRoot } = await import("./society-fakes.mjs")
  const root = tempRoot()
  mkdirSync(path.dirname(voicesFile(root)), { recursive: true })
  writeFileSync(voicesFile(root), "first damage")
  const first = await voicedLayer(root, "Voiced", Date.UTC(2026, 11, 10, 12))
  await first.layer.stop()
  writeFileSync(voicesFile(root), "second damage")
  const second = await voicedLayer(root, "Voiced", Date.UTC(2026, 11, 11, 9, 30))
  await second.layer.stop()
  assert.equal(readFileSync(voicesFile(root, "voices.unreadable-2026-12-10T12-00-00-000Z.json"), "utf8"), "first damage")
  assert.equal(readFileSync(voicesFile(root, "voices.unreadable-2026-12-11T09-30-00-000Z.json"), "utf8"), "second damage")
})
