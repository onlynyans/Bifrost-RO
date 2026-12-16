// The fork's living world (spec 01, "The pace" and "Heard memory and play time"): listeners' gaps, matching the
// writing or fixed, and heard memory with its caps, pruning and saved form (addons/atelier/server/society/pace.mjs). Every
// time is play time, passed in.
import assert from "node:assert/strict"
import test from "node:test"
import { createHeard, gapFor, isDue, listenerKey, paceDefaults } from "../server/society/pace.mjs"

const minute = 60000
const hour = 60 * minute

test("matching the writing, the gap is the window times 1.5 over the fitting cards, never under 15 seconds", () => {
  assert.equal(gapFor(100), 54000, "about a line a minute with 100 fitting cards")
  assert.equal(gapFor(200), 27000, "twice the writing halves the gap")
  assert.equal(gapFor(1000), 15000, "never under 15 seconds")
  assert.equal(gapFor(90, { window: 2 * hour }), 120000, "a longer window spreads the cards further")
  assert.equal(gapFor(0), Infinity, "nothing fits, nothing is due")
  assert.equal(gapFor(100, { fixedGap: 90000 }), 90000, "the host's fixed gap wins")
  assert.equal(paceDefaults.window, hour)
})

test("the host's shortest gap: matching the writing never gives less, and a fixed gap replaces it (IDEA-002)", () => {
  assert.equal(gapFor(1000, { shortest: 30000 }), 30000, "never more often than every 30 seconds")
  assert.equal(gapFor(100, { shortest: 60000 }), 60000, "it raises a gap the writing would set lower")
  assert.equal(gapFor(10, { shortest: 60000 }), 540000, "and leaves a longer one alone")
  assert.equal(gapFor(1000, { fixedGap: 20000, shortest: 60000 }), 20000, "a fixed gap replaces the matching, floor and all")
  assert.equal(gapFor(0, { shortest: 30000 }), Infinity)
})

test("a listener is due once their gap has passed since the last line they heard", () => {
  assert.ok(isDue(undefined, 0, 54000), "a listener who heard nothing is due")
  assert.ok(!isDue(1000, 54999, 54000))
  assert.ok(isDue(1000, 55000, 54000))
})

test("heard memory remembers who heard which card, and when", () => {
  const heard = createHeard()
  const ann = listenerKey(2000001, "Ann")
  assert.equal(ann, "2000001/Ann")
  heard.record(ann, "card.one", 1000)
  heard.record(ann, "card.two", 5000)
  heard.record(ann, "card.one", 9000)
  assert.equal(heard.heardAt(ann, "card.one"), 9000)
  assert.equal(heard.heardAt(ann, "card.two"), 5000)
  assert.equal(heard.heardAt(ann, "card.three"), undefined)
  assert.equal(heard.heardAt("2000002/Bob", "card.one"), undefined)
  assert.equal(heard.lastLine(ann), 9000)
  assert.deepEqual(heard.size(), { listeners: 1, entries: 2 })
})

test("each listener keeps at most 2,000 entries, and the memory 500 listeners, the oldest dropped first", () => {
  const heard = createHeard()
  for (let index = 0; index < 2005; index++) heard.record("1/Ann", `card.${index}`, index)
  assert.equal(heard.size().entries, 2000)
  assert.equal(heard.heardAt("1/Ann", "card.0"), undefined)
  assert.equal(heard.heardAt("1/Ann", "card.4"), undefined)
  assert.equal(heard.heardAt("1/Ann", "card.5"), 5)
  heard.record("1/Ann", "card.5", 3000)
  heard.record("1/Ann", "card.new", 3001)
  assert.equal(heard.heardAt("1/Ann", "card.5"), 3000, "a card heard again moves to the end")
  assert.equal(heard.heardAt("1/Ann", "card.6"), undefined)
  const many = createHeard()
  for (let index = 0; index < 501; index++) many.record(`${index}/L`, "card", index)
  many.record("0/L", "card", 600)
  many.record("501/L", "card", 601)
  assert.equal(many.size().listeners, 500)
  assert.equal(many.lastLine("0/L"), 600, "a listener heard again stays")
  assert.equal(many.lastLine("1/L"), undefined, "the listener heard longest ago goes")
})

test("pruning drops entries older than the longest window, and listeners left with nothing", () => {
  const heard = createHeard()
  heard.record("1/Ann", "card.old", 0)
  heard.record("1/Ann", "card.new", 50 * minute)
  heard.record("2/Bob", "card.old", 15 * minute)
  heard.prune(70 * minute, hour)
  assert.equal(heard.heardAt("1/Ann", "card.old"), undefined)
  assert.equal(heard.heardAt("1/Ann", "card.new"), 50 * minute)
  assert.equal(heard.heardAt("2/Bob", "card.old"), 15 * minute, "60 minutes have not passed for Bob's")
  heard.prune(75 * minute, hour)
  assert.deepEqual(heard.size(), { listeners: 1, entries: 1 }, "at exactly the window an entry goes, as choosing lets it play again")
  const longer = createHeard()
  longer.record("1/Ann", "card.long", 0)
  longer.prune(90 * minute, 2 * hour)
  assert.equal(longer.heardAt("1/Ann", "card.long"), 0, "a card's own longer window keeps its entries")
})

test("heard memory goes to plain JSON and back, so a restart doesn't replay the first lines", () => {
  const heard = createHeard()
  heard.record("1/Ann", "card.one", 1000)
  heard.record("2/Bob", "card.two", 2000)
  const restored = createHeard()
  restored.load(JSON.parse(JSON.stringify(heard.toJSON())))
  assert.deepEqual(restored.toJSON(), heard.toJSON())
  assert.equal(restored.heardAt("1/Ann", "card.one"), 1000)
  assert.equal(restored.lastLine("2/Bob"), 2000)
  assert.equal(heard.toJSON().version, 1)
})

test("loading skips what is malformed, and caps what is too long", () => {
  const heard = createHeard({ perListener: 2, listeners: 2 })
  heard.load({ version: 1, listeners: [
    ["0/Old", 1, [["card", 1]]],
    ["1/Ann", 10, [["a", 1], ["b", 2], ["c", 3]]],
    ["2/Bob", "never", [["a", 1]]],
    "not a listener",
    ["3/Cy", 20, [["a", "soon"], ["b", 5]]],
  ] })
  assert.deepEqual(heard.size(), { listeners: 2, entries: 3 }, "the last two listeners kept, Bob's and the string skipped")
  assert.equal(heard.heardAt("1/Ann", "a"), undefined, "Ann keeps her latest two")
  assert.equal(heard.heardAt("3/Cy", "b"), 5)
  heard.load({ version: 2, listeners: [] })
  assert.deepEqual(heard.size(), { listeners: 0, entries: 0 }, "another version starts empty")
  heard.load(undefined)
  assert.deepEqual(heard.size(), { listeners: 0, entries: 0 })
})
