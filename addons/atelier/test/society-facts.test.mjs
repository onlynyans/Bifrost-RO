// The fork's living world (spec 01): the closed list of facts (addons/atelier/server/society/facts.mjs) against the
// upstream's values it reads at run time (his jobs, roles, districts, errand tables, createLife and weather), and how
// place and speaker facts are worked out from plain views.
import assert from "node:assert/strict"
import test from "node:test"
import { jobs, roles } from "../../../server/bots/builds.mjs"
import { cityDistricts } from "../../../server/bots/cities.mjs"
import { kafras, toolDealers } from "../../../server/bots/errands.mjs"
import { townZones } from "../../../server/bots/world.mjs"
import { createLife } from "../../../server/world/life.mjs"
import { districtRenames, forkAreas } from "../server/towns.mjs"
import { weatherForMap } from "../../../client/render/weather.mjs"
import { loadContent } from "../server/society/cards.mjs"
import {
  districtAt, families, featuresNamed, holds, levelBand, lifeValues, placeFacts, recentFor, speakerFacts, vocabulary,
  voiceOf, weatherKinds,
} from "../server/society/facts.mjs"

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
  const set = (/** @type {string} */ fact) => /** @type {Set<string>} */ (vocab.get(fact))
  assert.deepEqual([...set("speaker.role")].sort(), [...roles].sort())
  // His jobs, his four transcendent classes among them, so a card naming one passes.
  assert.deepEqual([...set("speaker.job")].sort(), [...new Set([...jobs.map(job => job.name), "Whitesmith", "Stalker", "Clown", "Gypsy"])].sort())
  for (const district of [...Object.values(cityDistricts).flat(), ...Object.values(forkAreas).flat()]) {
    assert.ok(set("place.district").has(district.name))
    assert.ok(set("place.districtKind").has(district.kind))
  }
  assert.equal(set("speaker.voice").size, 27, "the fe-dialogue skill's 27 voices")
  assert.equal(set("speaker.leaning").size, 30, "and the 30 leanings of its ten newer voices")
  assert.ok(set("speaker.leaning").has("gloomy.stays"))
  assert.ok(vocab.get("speaker.carries") instanceof RegExp, "any item id")
  for (const fact of ["siege.on", "siege.today", "siege.yesterday"]) assert.ok(vocab.has(fact) && vocab.get(fact) === undefined, `${fact} is yes or no`)
  assert.equal(voiceOf({ username: "botaldric" }), undefined, "no voice before his life record says the temperament")
})

test("district names: his, with the fork's plain names for the false ones, then the fork's own for what his leave out", () => {
  const names = (/** @type {string} */ town) => cityDistricts[town].map(district => district.name)
  for (const [town, renames] of Object.entries(districtRenames)) {
    for (const [false_, plain] of Object.entries(renames)) {
      assert.ok(!names(town).includes(false_), `${town}: "${false_}" is gone`)
      assert.ok(names(town).includes(plain.name), `${town}: "${plain.name}" stands in its place`)
    }
  }
  for (const town of ["lighthalzen", "rachel"]) assert.ok(!names(town).some(name => /fountain/i.test(name)), `${town} names no fountain`)
  assert.ok(names("prontera").includes("Central Fountain"), "Prontera's fountain is real")
  // The fork's own names are for Town talk alone: his wanderers and vendors pick from his list, which doesn't hold them.
  assert.ok(!cityDistricts.prontera.some(district => district.name === "Main Avenue"))
  // Every cell of every crowd spot of the fork's Prontera lies in a named part of town.
  for (const zone of townZones.filter(one => one.map === "prontera")) {
    assert.ok(districtAt(places, "prontera", zone), `${zone.x},${zone.y} lies in a district`)
    for (let x = zone.x - zone.radius; x <= zone.x + zone.radius; x++) {
      for (let y = zone.y - zone.radius; y <= zone.y + zone.radius; y++) {
        if ((x - zone.x) ** 2 + (y - zone.y) ** 2 > zone.radius ** 2) continue
        assert.ok(districtAt(places, "prontera", { x, y }), `${x},${y}, in the spot round ${zone.x},${zone.y}, lies in a district`)
      }
    }
  }
  assert.equal(districtAt(places, "prontera", { x: 156, y: 219 })?.name, "Central Fountain", "north of the basin is the fountain too")
  assert.equal(districtAt(places, "prontera", { x: 205, y: 309 })?.name, "Prontera Sanctuary", "the Priests before the church")
  assert.deepEqual(placeFacts(places, "prontera", { x: 156, y: 146 })["place.districtKind"], new Set(["avenue"]))
})

test("the fact sheets cover his 22 towns by map id, both ways", () => {
  assert.deepEqual([...places.towns.keys()].sort(), Object.keys(cityDistricts).sort())
  assert.equal(places.towns.size, 22)
  assert.ok(places.towns.has("xmas"), "Lutie is keyed by its map id")
})

test("fountains are listed only where the evidence is: a district's name alone is not evidence", () => {
  const withFountain = [...places.towns.values()].filter(place => place.features.some(feature => feature.id === "fountain")).map(place => place.town)
  // Every fountain listed was seen in the test world or rests on rAthena (Geffen's, on its Sign quest and the host's
  // decision). Lighthalzen's and Rachel's "Central Fountain" districts are names only, and Rachel shows none.
  assert.ok(withFountain.includes("prontera") && withFountain.includes("geffen") && !withFountain.includes("rachel"))
  assert.ok(!withFountain.includes("louyang") && !withFountain.includes("payon"))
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
  assert.deepEqual([...(placeFacts(places, "prontera", { x: 156, y: 191 })["place.tags"] ?? [])], ["capital"], "Prontera's sheet says it is the capital")
  assert.deepEqual(placeFacts(places, "louyang", { x: 217, y: 100 })["place.tags"], new Set(["eastern"]), "Louyang's sheet gives it its tag")
  // A sheet with no tags line records none, which is unknown rather than empty.
  const untagged = [...places.towns.values()].find(place => place.tags === undefined)
  if (untagged) assert.equal(placeFacts(places, untagged.town, { x: 150, y: 150 })["place.tags"], undefined, "a sheet with no tags records none")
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
  // A class has been to the towns of its job changes, and a reborn one to Juno: no first visit there.
  assert.deepEqual(recent({ map: "geffen", home: "prontera", job: "Wizard" }), ["died"], "a Wizard changed job in Geffen")
  assert.deepEqual(recent({ map: "geffen", home: "prontera", job: "Professor" }), ["died"], "so did a Professor, a reborn Sage")
  assert.deepEqual(recent({ map: "geffen", home: "prontera", job: "Knight" }), ["died", "firstVisit"], "a Knight's towns are Izlude and Prontera")
  const juno = { ...life, visits: { ...life.visits, yuno: now - 600000 }, memories: [...life.memories, { kind: "discovery", map: "yuno", at: now - 600000 }] }
  const recentIn = (/** @type {object} */ view) => [...(speakerFacts({ username: "x", life: juno, home: "prontera", map: "yuno", ...view }, now)["speaker.recent"] ?? [])].sort()
  assert.deepEqual(recentIn({ job: "Stalker" }), ["died"], "a reborn bot began its rebirth in Juno")
  assert.deepEqual(recentIn({ job: "Rogue" }), ["died", "firstVisit"])
})

test("reborn: a transcendent class by job id, his four new ones included, unknown without a job", () => {
  const reborn = (/** @type {object} */ view) => speakerFacts({ username: "x", ...view }, now)["speaker.reborn"]
  assert.equal(reborn({ job: "Lord Knight" }), true)
  assert.equal(reborn({ job: "Knight" }), false)
  // rAthena's e_job: Whitesmith 4011, Stalker 4018, Clown 4020, Gypsy 4021.
  for (const jobId of [4011, 4018, 4020, 4021]) assert.equal(reborn({ jobId }), true, `job ${jobId}`)
  assert.equal(reborn({ jobId: 12 }), false, "an Assassin")
  assert.equal(reborn({}), undefined)
})

test("feature words are found whole, in any case", () => {
  assert.deepEqual(featuresNamed("The Fountain is busy today."), ["fountain"])
  assert.deepEqual(featuresNamed("Meet me by the clock tower."), ["clock-tower"])
  assert.deepEqual(featuresNamed("Sandals and a relationship, nothing more."), [])
  assert.deepEqual(featuresNamed("Off to the Kafra, then the Tool Dealer."), [], "Kafras and Tool Dealers have no words")
})
