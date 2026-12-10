// The fork's living world (spec 01): the closed list of facts (server/fork/society/facts.mjs) against the
// upstream's values it reads at run time (his jobs, roles, districts, errand tables, createLife and weather), and how
// place and speaker facts are worked out from plain views.
import assert from "node:assert/strict"
import test from "node:test"
import { jobs, roles } from "../bots/builds.mjs"
import { cityDistricts } from "../bots/cities.mjs"
import { kafras, toolDealers } from "../bots/errands.mjs"
import { createLife } from "../world/life.mjs"
import { weatherForMap } from "../../client/render/weather.mjs"
import { loadContent } from "../fork/society/cards.mjs"
import {
  districtAt, families, featuresNamed, holds, levelBand, lifeValues, placeFacts, recentFor, speakerFacts, vocabulary,
  voiceOf, weatherKinds,
} from "../fork/society/facts.mjs"

const content = await loadContent()
const { places } = content
const hours = 3600000
const now = Date.UTC(2026, 11, 10, 12)

test("every job of his has a class family in the fork's table, and no id is in two families", () => {
  const ids = Object.values(families).flat()
  assert.equal(new Set(ids).size, ids.length, "each job id has one family")
  for (const job of jobs) assert.ok(speakerFacts({ username: "x", job: job.name }, now)["speaker.family"]?.size === 1, `${job.name} (${job.id}) has a family`)
  assert.deepEqual(Object.keys(families), ["novice", "swordman", "mage", "archer", "acolyte", "merchant", "thief", "taekwon", "ninja", "gunslinger"])
  const family = (/** @type {number} */ jobId) => [...(speakerFacts({ username: "x", jobId }, now)["speaker.family"] ?? [])][0]
  assert.equal(family(4008), "swordman", "Lord Knight")
  assert.equal(family(19), "archer", "Bard")
  assert.equal(family(4019), "merchant", "his Creator")
  assert.equal(family(4047), "taekwon", "Star Gladiator")
})

test("his temperaments and aspirations are read from createLife, and the sample finds them all", () => {
  const { temperament, aspiration } = lifeValues()
  const wider = { temperament: new Set(), aspiration: new Set() }
  for (let index = 0; index < 5000; index++) {
    const life = createLife(`wider sample ${index}`)
    wider.temperament.add(life.temperament)
    wider.aspiration.add(life.aspiration)
  }
  assert.deepEqual([...temperament].sort(), [...wider.temperament].sort())
  assert.deepEqual([...aspiration].sort(), [...wider.aspiration].sort())
  assert.ok(temperament.size >= 2 && aspiration.size >= 2)
})

test("the vocabulary takes his roles, jobs and districts as they are now", () => {
  const vocab = vocabulary(places)
  assert.deepEqual([...(vocab.get("speaker.role") ?? [])].sort(), [...roles].sort())
  assert.deepEqual([...(vocab.get("speaker.job") ?? [])].sort(), jobs.map(job => job.name).sort())
  for (const district of Object.values(cityDistricts).flat()) {
    assert.ok(vocab.get("place.district")?.has(district.name))
    assert.ok(vocab.get("place.districtKind")?.has(district.kind))
  }
  assert.equal(vocab.get("speaker.voice")?.size, 0, "no voices are named before phase 1e")
  assert.equal(voiceOf("botaldric"), undefined)
})

test("the fact sheets cover his 22 towns by map id, both ways", () => {
  assert.deepEqual([...places.towns.keys()].sort(), Object.keys(cityDistricts).sort())
  assert.equal(places.towns.size, 22)
  assert.ok(places.towns.has("xmas"), "Lutie is keyed by its map id")
})

test("fountains are listed only where the evidence is, and his district names still back two of them", () => {
  const withFountain = [...places.towns.values()].filter(place => place.features.some(feature => feature.id === "fountain")).map(place => place.town)
  assert.deepEqual(withFountain.sort(), ["lighthalzen", "prontera", "rachel"])
  for (const town of ["lighthalzen", "rachel"]) {
    const fountain = places.towns.get(town)?.features.find(feature => feature.id === "fountain")
    assert.ok(fountain)
    const named = cityDistricts[town].find(district => district.name === "Central Fountain")
    assert.ok(named, `${town} still has a district named Central Fountain`)
    assert.ok(Math.hypot(named.x - fountain.x, named.y - fountain.y) <= named.radius, `${town}'s fountain lies in it`)
  }
})

test("weather kinds match his weatherForMap, for every town and any sheet that records one", () => {
  for (const town of Object.keys(cityDistricts)) {
    const his = weatherForMap(town) ?? "none"
    assert.ok(weatherKinds.includes(his), `${town}: ${his} is a known weather`)
    const sheet = places.towns.get(town)?.weather
    if (sheet !== undefined) assert.equal(sheet, his, `${town}'s sheet agrees with his weather`)
  }
})

test("place facts: features near the speaker, in the town, Kafras and Tool Dealers from his tables", () => {
  const fountain = placeFacts(places, "prontera", { x: 156, y: 191 })
  assert.equal(fountain["place.inTown"], true)
  assert.ok(fountain["place.here"]?.has("fountain"))
  assert.deepEqual([...(fountain["place.town"] ?? [])], ["prontera"])
  const church = placeFacts(places, "prontera", { x: 226, y: 311 })
  assert.ok(!church["place.here"]?.has("fountain"), "no fountain by the church")
  assert.ok(church["place.features"]?.has("fountain"), "but one in town")
  assert.deepEqual([...(church["place.district"] ?? [])], ["Prontera Sanctuary"])
  assert.deepEqual([...(church["place.districtKind"] ?? [])], ["landmark"])
  const louyang = placeFacts(places, "louyang", { x: 217, y: 100 })
  assert.ok(!louyang["place.features"]?.has("fountain"))
  const kafra = kafras.louyang.spots[0]
  assert.ok(placeFacts(places, "louyang", kafra)["place.here"]?.has("kafra"))
  assert.ok(placeFacts(places, "prontera", toolDealers.prontera.door)["place.here"]?.has("tool-dealer"), "Prontera's dealer counts at its shop door")
  assert.ok(!placeFacts(places, "morocc", { x: 156, y: 93 })["place.features"]?.has("tool-dealer"), "Morocc's dealer stands in the ruins")
  assert.equal(placeFacts(places, "prontera", { x: 156, y: 191 })["place.tags"], undefined, "no tags are recorded in phase 1a")
})

test("place facts outside a town are known and empty, except tags and weather", () => {
  const field = placeFacts(places, "prt_fild08", { x: 200, y: 200 })
  assert.equal(field["place.inTown"], false)
  assert.equal(field["place.town"]?.size, 0)
  assert.equal(field["place.features"]?.size, 0)
  assert.equal(field["place.weather"], undefined)
  assert.ok(holds({ fact: "place.town", op: "none", values: ["geffen"] }, field), "outside Geffen")
  assert.ok(!holds({ fact: "place.town", op: "any", values: ["geffen"] }, field))
})

test("a hearing square touches every feature and district within reach", () => {
  const spot = { x: 156, y: 182 }
  assert.ok(!placeFacts(places, "prontera", spot)["place.here"]?.has("fountain"), "the spot itself is past the fountain's radius")
  assert.ok(placeFacts(places, "prontera", spot, 9)["place.here"]?.has("fountain"), "but someone within hearing stands by it")
  assert.equal(districtAt(places, "prontera", { x: 156, y: 78 })?.name, "South Gate Road")
})

test("an unknown fact meets no condition, not even none; an empty one meets none", () => {
  const facts = { "speaker.temperament": undefined, "place.here": new Set() }
  assert.ok(!holds({ fact: "speaker.temperament", op: "none", values: ["bold"] }, facts))
  assert.ok(!holds({ fact: "speaker.temperament", op: "any", values: ["bold"] }, facts))
  assert.ok(holds({ fact: "place.here", op: "none", values: ["fountain"] }, facts))
  assert.ok(!holds({ fact: "place.here", op: "all", values: ["fountain"] }, facts))
  assert.ok(holds({ fact: "place.here", op: "all", values: ["fountain"] }, { "place.here": new Set(["fountain", "kafra"]) }))
})

test("speaker facts from a plain view: job, level band, sitting, and unknown until his life record exists", () => {
  const facts = speakerFacts({ username: "botaldric", job: "Priest", role: "buffer", level: 72, sitting: true }, now)
  assert.deepEqual([...(facts["speaker.family"] ?? [])], ["acolyte"])
  assert.deepEqual([...(facts["speaker.archetype"] ?? [])], ["support"])
  assert.deepEqual([...(facts["speaker.level"] ?? [])], ["61-80"])
  assert.equal(facts["speaker.sitting"], true)
  assert.equal(facts["speaker.temperament"], undefined, "no life record yet")
  assert.equal(facts["speaker.recent"], undefined)
  assert.equal(levelBand(1), "1-30")
  assert.equal(levelBand(99), "81-99")
  assert.equal(levelBand(undefined), undefined)
})

test("recent deeds come from his life memories, and a first visit leaves out home and the first map", () => {
  const life = { temperament: "bold", aspiration: "hunt", visits: { prontera: now - 48 * hours, geffen: now - 600000 }, memories: [
    { kind: "discovery", map: "prontera", at: now - 600000 },
    { kind: "discovery", map: "geffen", at: now - 600000 },
    { kind: "died", map: "prt_fild08", at: now - 60000 },
    { kind: "trade", map: "geffen", at: now - recentFor - 1 },
    { kind: "quest", map: "geffen", at: now - 60000 },
  ] }
  const recent = (/** @type {object} */ view) => [...(speakerFacts({ username: "x", life, ...view }, now)["speaker.recent"] ?? [])].sort()
  assert.deepEqual(recent({ map: "geffen", home: "prontera" }), ["died", "firstVisit"], "an old trade is no longer recent; his quest memory says nothing of a quest done")
  assert.deepEqual(recent({ map: "geffen", home: "geffen" }), ["died"], "home is no first visit")
  assert.deepEqual(recent({ map: "prontera", home: "izlude" }), ["died"], "nor is the first map it ever recorded")
  assert.deepEqual(recent({ map: "geffen", home: "prontera", questDoneAt: now - 5000 }), ["died", "firstVisit", "questDone"])
})

test("feature words are found whole, in any case", () => {
  assert.deepEqual(featuresNamed("The Fountain is busy today."), ["fountain"])
  assert.deepEqual(featuresNamed("Meet me by the clock tower."), ["clock-tower"])
  assert.deepEqual(featuresNamed("Sandals and a relationship, nothing more."), [])
  assert.deepEqual(featuresNamed("Off to the Kafra, then the Tool Dealer."), [], "Kafras and Tool Dealers have no words")
})
