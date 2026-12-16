// The fork's living world (spec 01, "Choosing a card"): addons/atelier/server/society/choose.mjs keeps the cards whose needs
// are met, whose cast fits and that no listener present heard within the window, keeps the highest tier, and picks
// at random by weight. Choosing must take under 50 microseconds. Cards are written here; facts come from plain views.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { stringify } from "yaml"
import { seeded } from "../../../server/bots/builds.mjs"
import { cityDistricts } from "../../../server/bots/cities.mjs"
import { checkContent, contentDir, loadContent } from "../server/society/cards.mjs"
import { chooseCard, countFitting, ownVoiceWeight } from "../server/society/choose.mjs"
import { placeFacts, speakerFacts } from "../server/society/facts.mjs"
import { createHeard } from "../server/society/pace.mjs"

const towns = { name: "towns.yaml", text: readFileSync(path.join(contentDir, "towns.yaml"), "utf8") }
/** Content of these cards and the real fact sheets. @param {object[]} cards */
const contentOf = (...cards) => {
  const content = checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards }) }])
  assert.deepEqual(content.errors, [])
  return content
}
const { places } = await loadContent()
const hour = 3600000
const wall = Date.UTC(2026, 11, 10, 12)
const line = (/** @type {string} */ id, /** @type {object} */ fields = {}) => ({
  id, tier: "ambient", moment: "idle", reviewed: true, cast: { a: {} }, beats: [{ who: "a", say: [`Line ${id}.`] }], ...fields,
})
/** A speaker at a cell. @param {object} view @param {{ x: number, y: number }} at */
const speaker = (view, at = { x: 156, y: 191 }) => ({
  facts: speakerFacts({ username: "botaldric", job: "Knight", role: "wanderer", level: 50, sitting: false, life: { temperament: "curious", aspiration: "help", memories: [], visits: {} }, ...view }, wall),
  at,
})
const fountain = placeFacts(places, "prontera", { x: 156, y: 191 })
/**
 * A moment by the Prontera fountain, with one listener and an empty memory unless given.
 * @param {object} [changes]
 */
const moment = (changes = {}) => ({
  place: fountain, cast: { a: speaker({}) }, listeners: ["1/Ann"], heard: createHeard(), now: 10 * hour, window: hour, random: () => 0, ...changes,
})

test("only cards whose place needs and cast needs are met are chosen", () => {
  const content = contentOf(
    line("test.fountain", { needs: { "place.here": { all: ["fountain"] } }, beats: [{ who: "a", say: ["By the fountain."] }] }),
    line("test.sitter", { cast: { a: { "speaker.role": { any: ["sitter"] } } } }),
  )
  assert.equal(chooseCard(content, "idle", moment())?.card.id, "test.fountain")
  const church = placeFacts(places, "prontera", { x: 226, y: 311 })
  assert.equal(chooseCard(content, "idle", moment({ place: church })), undefined, "no fountain by the church, and a wanderer isn't a sitter")
  assert.equal(chooseCard(content, "idle", moment({ place: church, cast: { a: speaker({ role: "sitter" }) } }))?.card.id, "test.sitter")
  assert.equal(chooseCard(content, "exchange", moment()), undefined, "no card for the moment")
})

test("a card no listener present heard within the window is kept; one heard is not", () => {
  const content = contentOf(line("test.one"), line("test.two", { repeat: 120 }))
  const heard = createHeard()
  heard.record("2/Bob", "test.one", 10 * hour - 30 * 60000)
  heard.record("1/Ann", "test.two", 10 * hour - 90 * 60000)
  assert.equal(chooseCard(content, "idle", moment({ heard, listeners: ["1/Ann"] }))?.card.id, "test.one", "Ann heard test.two 90 min ago, within its own 120")
  assert.equal(chooseCard(content, "idle", moment({ heard, listeners: ["1/Ann", "2/Bob"] })), undefined, "every listener present counts")
  assert.equal(chooseCard(content, "idle", moment({ heard, listeners: ["2/Bob"], now: 10 * hour + 31 * 60000 }))?.card.id, "test.one", "past the window it may play again")
  assert.equal(chooseCard(content, "idle", moment({ heard, listeners: ["1/Ann"], window: 3 * hour }))?.card.id, "test.one", "a card can't ask for less than the host's window")
  assert.equal(chooseCard(content, "idle", moment({ heard, listeners: ["2/Bob"], window: 3 * hour }))?.card.id, "test.two")
})

test("the highest tier that fits wins; unread cards play only where allowed; retired ones never", async () => {
  const content = contentOf(
    line("test.plain"),
    line("test.visit", { tier: "contextual", needs: { "a.speaker.recent": { any: ["firstVisit"] } } }),
    line("test.unread", { tier: "contextual", reviewed: false }),
    line("test.retired", { tier: "contextual", retired: "a test of retirement" }),
  )
  // An Assassin: his class's towns (morocc) don't include Prontera, so a first visit there can be true.
  const visitor = speaker({ job: "Assassin", map: "prontera", home: "izlude", life: { memories: [{ kind: "discovery", map: "prontera", at: wall - 60000 }], visits: { izlude: 0, prontera: wall - 60000 } } })
  assert.equal(chooseCard(content, "idle", moment({ cast: { a: visitor } }))?.card.id, "test.visit")
  assert.equal(chooseCard(content, "idle", moment())?.card.id, "test.plain", "an unread card stays quiet by default")
  assert.equal(chooseCard(content, "idle", moment({ playUnreviewed: true }))?.card.id, "test.unread", "and plays in the test world")
  const live = await loadContent()
  for (let roll = 0; roll < 1; roll += 0.01) {
    const choice = chooseCard(live, "idle", moment({ random: () => roll, cast: { a: speaker({ role: "wanderer" }) } }))
    assert.ok(choice && !choice.card.retired, "his retired lines are never chosen")
  }
})

test("an exchange needs its b near a, within the card's reach", () => {
  const content = contentOf({
    id: "test.pair", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: {}, b: { near: "a", within: 3, "speaker.sitting": true } },
    beats: [{ who: "a", say: ["Hi, {b}."] }, { who: "b", say: ["Hi."] }],
  })
  const a = speaker({}, { x: 156, y: 191 })
  const near = speaker({ username: "botbeth", sitting: true }, { x: 158, y: 193 })
  const far = speaker({ username: "botbeth", sitting: true }, { x: 160, y: 191 })
  assert.equal(chooseCard(content, "exchange", moment({ cast: { a, b: near } }))?.card.id, "test.pair")
  assert.equal(chooseCard(content, "exchange", moment({ cast: { a, b: far } })), undefined, "four cells is past its reach")
  assert.equal(chooseCard(content, "exchange", moment({ cast: { a, b: speaker({ username: "botbeth" }, { x: 157, y: 191 }) } })), undefined, "b must be sitting")
  assert.equal(chooseCard(content, "exchange", moment({ cast: { a } })), undefined, "no b, no exchange")
})

test("a card whose slots this install can't fill is skipped", () => {
  const content = contentOf(line("test.item", { tier: "contextual", beats: [{ who: "a", say: ["A {item:909} here."] }] }), line("test.plain"))
  assert.equal(chooseCard(content, "idle", moment({ fill: { names: {} } }))?.card.id, "test.plain")
  assert.equal(chooseCard(content, "idle", moment({ fill: { names: { item: () => "Jellopy" } } }))?.card.id, "test.item")
})

test("cards are weighed by the needs and preferences they meet, and by how long since the listeners heard them", () => {
  const content = contentOf(
    line("test.plain"),
    line("test.fitting", { needs: { "place.here": { all: ["fountain"] }, "place.inTown": true }, beats: [{ who: "a", say: ["By the fountain."] }] }),
    line("test.preferred", { prefer: { "a.speaker.temperament": { any: ["curious"] } } }),
  )
  const counts = new Map()
  const random = seeded(7)
  for (let index = 0; index < 6000; index++) {
    const id = chooseCard(content, "idle", moment({ random }))?.card.id
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  // Weights 1, 3 and 2: a sixth, a half and a third.
  assert.ok(Math.abs(counts.get("test.plain") / 6000 - 1 / 6) < 0.03, `plain: ${counts.get("test.plain")}`)
  assert.ok(Math.abs(counts.get("test.fitting") / 6000 - 1 / 2) < 0.03, `fitting: ${counts.get("test.fitting")}`)
  assert.ok(Math.abs(counts.get("test.preferred") / 6000 - 1 / 3) < 0.03, `preferred: ${counts.get("test.preferred")}`)
  const heard = createHeard()
  heard.record("1/Ann", "test.fitting", 10 * hour - hour - 1)
  const later = new Map()
  for (let index = 0; index < 6000; index++) {
    const id = chooseCard(content, "idle", moment({ heard, random }))?.card.id
    later.set(id, (later.get(id) ?? 0) + 1)
  }
  // Heard just past the window, test.fitting weighs 3 x 1 instead of 3 x 3: 3 of 3 + 3 + 6.
  assert.ok(Math.abs(later.get("test.fitting") / 6000 - 3 / 12) < 0.03, `fitting after hearing: ${later.get("test.fitting")}`)
})

test("a choice says why: its tier, what it matched and how many cards could have played", () => {
  const content = contentOf(line("test.plain"), line("test.fitting", {
    cast: { a: { "speaker.role": { any: ["wanderer"] } } }, needs: { "place.here": { all: ["fountain"] } },
    prefer: { "a.speaker.temperament": { any: ["curious"] } }, beats: [{ who: "a", say: ["By the fountain."] }],
  }))
  const choice = chooseCard(content, "idle", moment({ random: () => 0.99 }))
  assert.equal(choice?.card.id, "test.fitting")
  assert.deepEqual(choice?.why, { tier: "ambient", matched: ["place.here all fountain", "a.speaker.role any wanderer", "prefer a.speaker.temperament any curious"], candidates: 2 })
})

test("fitting cards are counted for a spot from its place needs alone", async () => {
  const live = await loadContent()
  const spot = (/** @type {string} */ map, /** @type {number} */ x, /** @type {number} */ y) => placeFacts(live.places, map, { x, y }, 9)
  const unread = [...live.cards.values()].filter(card => !card.reviewed && !card.retired && ["idle", "exchange"].includes(card.moment)).length
  const fountain = countFitting(live, spot("prontera", 156, 190))
  assert.equal(countFitting(live, spot("prontera", 156, 190), { playUnreviewed: true }) - fountain >= 1, true, "samples count only in the test world")
  assert.ok(fountain > countFitting(live, spot("louyang", 217, 100)), "Louyang has no fountain to talk about")
  assert.ok(unread >= 1)
})

test("choosing a card takes under 50 microseconds", () => {
  const random = seeded(11)
  const townNames = Object.keys(cityDistricts)
  const cards = Array.from({ length: 300 }, (_, index) => line(`test.perf.${index}`, {
    tier: index % 10 === 0 ? "contextual" : "ambient",
    needs: index % 3 === 0 ? { "place.town": { any: [townNames[index % townNames.length], "prontera"] } } : { "place.inTown": true },
    cast: { a: index % 4 === 0 ? { "speaker.role": { any: ["wanderer", "sitter"] } } : {} },
    prefer: { "a.speaker.temperament": { any: ["curious"] } },
    beats: [{ who: "a", say: index % 5 === 0 ? [`In {town} again, case ${index}.`] : [`Case ${index}.`] }],
  }))
  const content = contentOf(...cards)
  const heard = createHeard()
  for (let index = 0; index < 600; index++) heard.record(`${index % 3}/L`, `test.perf.${Math.floor(random() * 300)}`, 10 * hour - random() * 2 * hour)
  const at = moment({ heard, listeners: ["0/L", "1/L"], random, fill: { town: "prontera", names: { map: (/** @type {string} */ id) => id } } })
  for (let index = 0; index < 2000; index++) chooseCard(content, "idle", at)
  // Ten batches, judged by the fastest: other work on the machine (`node --test` runs every file at once, and CI has
  // few cores) only ever adds time to a batch, so the fastest is the code's own cost.
  const batches = 10
  const rounds = 2000
  let fastest = Infinity
  for (let batch = 0; batch < batches; batch++) {
    const started = process.hrtime.bigint()
    for (let index = 0; index < rounds; index++) chooseCard(content, "idle", at)
    fastest = Math.min(fastest, Number(process.hrtime.bigint() - started) / 1000 / rounds)
  }
  assert.ok(fastest < 50, `${fastest.toFixed(1)} us a choice over 300 cards, in the fastest of ${batches} batches`)
})

test("a card written for the speaker's own voice is picked four times as often as an ordinary one (ownVoiceWeight)", () => {
  // Two cards alike but for one having a variant in the plain voice: a plain speaker picks it 4 times in 5, and a
  // speaker of another voice, for whom both are ordinary, picks each about half the time.
  const content = contentOf(
    line("test.own", { beats: [{ who: "a", say: [{ voices: ["plain"], say: "I'm off to the fields in a bit." }, { neutral: true, say: "Off to the fields soon." }] }] }),
    line("test.ordinary", { beats: [{ who: "a", say: [{ neutral: true, say: "Off to the fields later." }] }] }),
  )
  const share = (/** @type {string[]} */ voices) => {
    const random = seeded(23)
    let own = 0
    const rounds = 5000
    for (let round = 0; round < rounds; round++) {
      if (chooseCard(content, "idle", moment({ random, fill: { voices: { a: new Set(voices) } } }))?.card.id === "test.own") own++
    }
    return own / rounds
  }
  assert.equal(ownVoiceWeight, 4)
  const plain = share(["plain"])
  assert.ok(Math.abs(plain - ownVoiceWeight / (ownVoiceWeight + 1)) < 0.03, `a plain speaker picks its own card ${plain}`)
  const other = share(["gloomy"])
  assert.ok(Math.abs(other - 0.5) < 0.03, `another voice picks it ${other}`)
})
