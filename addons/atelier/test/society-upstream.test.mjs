// The fork's living world (spec 01): seams with his chat lines (server/bots/social.mjs `lines`). The tagged copy,
// content/upstream.yaml, is checked against his live pools both ways, so a line he changes fails here; his roles and
// pools still match; the list of his untagged lines, empty today, names a new line of his until it is tagged; and his
// lines keep loading when a file of written cards is refused.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { parse, stringify } from "yaml"
import { roles } from "../../../server/bots/builds.mjs"
import { lines } from "../../../server/bots/social.mjs"
import { checkContent, contentDir, describe, errandPools, loadContent } from "../server/society/cards.mjs"
import { hisLines, untaggedLines } from "../server/society/fix.mjs"

/** @type {Record<string, { say: string, needs?: object, retired?: string }[]>} */
const copy = parse(readFileSync(path.join(contentDir, "upstream.yaml"), "utf8")).upstream
const pools = [...roles, ...Object.keys(errandPools)]
const his = (/** @type {string} */ pool) => /** @type {string[]} */ (lines[pool])
const towns = { name: "towns.yaml", text: readFileSync(path.join(contentDir, "towns.yaml"), "utf8") }
const upstream = { name: "upstream.yaml", text: readFileSync(path.join(contentDir, "upstream.yaml"), "utf8") }
const plain = { id: "test.plain", tier: "ambient", moment: "idle", reviewed: false, cast: { a: {} }, beats: [{ who: "a", say: ["Nice and quiet today."] }] }

test("every line in his idle and errand pools is in upstream.yaml, under the same pool", () => {
  for (const pool of pools) {
    const tagged = new Set((copy[pool] ?? []).map(entry => entry.say))
    for (const text of his(pool)) assert.ok(tagged.has(text), `his ${pool} line "${text}" is missing from upstream.yaml (new, or changed?)`)
  }
})

test("every line in upstream.yaml is in his pools, under the same pool", () => {
  for (const [pool, entries] of Object.entries(copy)) {
    for (const { say } of entries) assert.ok(his(pool)?.includes(say), `upstream.yaml's ${pool} line "${say}" is no longer his (changed or removed?)`)
  }
})

test("his roles and pools match: each role has its own pool of lines, and so has each errand", () => {
  for (const pool of pools) {
    assert.ok(Array.isArray(lines[pool]) && his(pool).length > 0, `his lines have a ${pool} pool`)
    assert.ok(his(pool).every(text => typeof text === "string" && text.length > 0), `${pool} holds text`)
  }
  assert.deepEqual(Object.keys(copy).sort(), [...pools].sort(), "the tagged copy has one pool per role of his, and his four errand pools")
})

test("his untagged lines: none today, and a new line of his is listed until it is tagged", async () => {
  const content = await loadContent()
  assert.deepEqual(untaggedLines(hisLines(lines, roles), content.upstreamByText), [])
  const added = { ...lines, sitter: [...his("sitter"), "Selling Jellopy by the stack."] }
  assert.deepEqual(untaggedLines(hisLines(added, roles), content.upstreamByText), [{ pool: "sitter", text: "Selling Jellopy by the stack." }])
  const role = { ...lines, trader: ["A line of a new role."] }
  assert.deepEqual(untaggedLines(hisLines(role, [...roles, "trader"]), content.upstreamByText), [{ pool: "trader", text: "A line of a new role." }], "a new role's pool too")
})

test("the five place-bound lines carry the spec's tags, and no other line has any", () => {
  const tagged = Object.entries(copy).flatMap(([pool, entries]) => entries.filter(entry => entry.needs).map(entry => [pool, entry.say, entry.needs]))
  assert.deepEqual(tagged, [
    ["wanderer", "Which way is Geffen from here?", { "place.town": { none: ["geffen"] } }],
    ["wanderer", "Heading to Payon after this, anyone coming?", { "place.town": { none: ["payon"] } }],
    ["wanderer", "The fountain is busy today.", { "place.features": { all: ["fountain"] } }],
    ["buffer", "Free Blessing and Increase AGI by the fountain!", { "place.here": { all: ["fountain"] } }],
    ["hunter", "Anyone else hunting down here?", { "place.inTown": false }],
  ])
})

test("a retired line says why, and his own example of a deed the layer can't check is one", async () => {
  const retired = Object.values(copy).flat().filter(entry => entry.retired)
  assert.ok(retired.every(entry => typeof entry.retired === "string" && entry.retired.length > 10))
  assert.ok(retired.some(entry => entry.say === "Just topped off my pots, ready to head out."))
  const content = await loadContent()
  const card = content.upstreamByText.get("Just topped off my pots, ready to head out.")
  assert.ok(card?.retired)
  assert.ok(!content.byMoment.get("idle")?.includes(card), "a retired line is never offered to choose")
})

test("his lines: unknown pools fail, and a refused file leaves the rest of the content standing", () => {
  const bad = checkContent([towns, upstream, { name: "test.yaml", text: stringify({ schema: 1, cards: [plain, { ...plain, id: "test.bad", tier: "rare" }] }) }])
  assert.deepEqual(bad.refused, ["test.yaml"])
  assert.ok(!bad.cards.has("test.plain"), "a refused file is refused whole")
  assert.ok([...bad.cards.keys()].some(id => id.startsWith("upstream.")), "his lines still load")
  const unknown = checkContent([towns, { name: "upstream.yaml", text: stringify({ schema: 1, upstream: { farmer: [{ say: "Nice crops." }] } }) }])
  assert.match(unknown.errors.map(describe).join("\n"), /not one of his idle or errand pools/)
})
