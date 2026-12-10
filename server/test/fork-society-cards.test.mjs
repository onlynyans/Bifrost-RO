// The fork's living world (spec 01): the content checks of schema 1 (server/fork/society/cards.mjs and lines.mjs).
// Unknown facts, values, slots and cast names fail, and so do missing features, feature words a card doesn't need,
// text that isn't plain ASCII, lines over 110 characters at their longest fill, duplicate ids and reserved keys. A
// refused file leaves the others standing. Every fixture is written here; none comes from a host's files.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { stringify } from "yaml"
import { checkContent, contentDir, describe, loadContent } from "../fork/society/cards.mjs"
import { canFill, fillLine, lineFor } from "../fork/society/lines.mjs"

const towns = { name: "towns.yaml", text: readFileSync(path.join(contentDir, "towns.yaml"), "utf8") }
const plain = { id: "test.plain", tier: "ambient", moment: "idle", reviewed: false, cast: { a: {} }, beats: [{ who: "a", say: ["Nice and quiet today."] }] }
const pair = {
  id: "test.pair", tier: "ambient", moment: "exchange", reviewed: false, cast: { a: {}, b: { near: "a", within: 4 } },
  beats: [{ who: "a", say: ["Busy day, {b}?"] }, { who: "b", say: ["Not really."], wait: 3 }, { who: "a", emote: "smile" }],
}
/** A cards file of these cards, checked with the real fact sheets. @param {object[]} cards */
const check = (...cards) => checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards }) }])
/** The messages of the errors these cards raise. @param {object[]} cards */
const errors = (...cards) => check(...cards).errors.map(problem => problem.message)
/** @param {object} changes */
const card = changes => ({ ...plain, ...changes })

/**
 * Asserts the cards raise an error matching `pattern`.
 * @param {RegExp} pattern
 * @param {object[]} cards
 */
function refuses(pattern, ...cards) {
  const found = errors(...cards)
  assert.ok(found.some(message => pattern.test(message)), `expected ${pattern}, got:\n${found.join("\n") || "(no errors)"}`)
}

test("the fork's own content passes every check, with nothing to warn about", async () => {
  const content = await loadContent()
  assert.deepEqual(content.errors.map(describe), [])
  assert.deepEqual(content.warnings.map(describe), [])
  assert.ok(content.cards.has("sample.kafra.queue"), "the sample cards load")
})

test("a plain card and a plain exchange pass", () => {
  assert.deepEqual(errors(plain, pair), [])
  const content = check(plain, pair)
  assert.equal(content.byMoment.get("exchange")?.[0].id, "test.pair")
  assert.equal(content.cards.get("test.pair")?.within, 4)
})

test("unknown facts fail, in needs, in a part and in preferences", () => {
  refuses(/unknown fact place\.nowhere/, card({ needs: { "place.nowhere": { any: ["x"] } } }))
  refuses(/unknown fact speaker\.mood/, card({ cast: { a: { "speaker.mood": { any: ["glad"] } } } }))
  refuses(/unknown fact speaker\.mood/, card({ prefer: { "a.speaker.mood": { any: ["glad"] } } }))
  refuses(/a speaker fact names its part: a\.speaker\.role/, card({ needs: { "speaker.role": { any: ["sitter"] } } }))
  refuses(/place facts go in needs/, card({ cast: { a: { "place.town": { any: ["prontera"] } } } }))
})

test("unknown values fail, and so do conditions that can never be met", () => {
  refuses(/unknown value for place\.town: atlantis/, card({ needs: { "place.town": { any: ["atlantis"] } } }))
  refuses(/unknown value for speaker\.role: farmer/, card({ cast: { a: { "speaker.role": { any: ["farmer"] } } } }))
  refuses(/unknown value for place\.here: volcano/, card({ needs: { "place.here": { all: ["volcano"] } } }))
  refuses(/holds one value/, card({ needs: { "place.town": { all: ["prontera", "geffen"] } } }))
  refuses(/unknown operator some/, card({ needs: { "place.town": { some: ["prontera"] } } }))
  refuses(/true or false/, card({ needs: { "place.inTown": "yes" } }))
  refuses(/takes a list of values/, card({ needs: { "place.town": { any: [] } } }))
})

test("unknown slots and stray braces fail", () => {
  refuses(/unknown slot \{weather\}/, card({ beats: [{ who: "a", say: ["Some {weather} we're having."] }] }))
  refuses(/opens or closes no slot/, card({ beats: [{ who: "a", say: ["Look {over there."] }] }))
  refuses(/unknown slot \{item:jellopy\}/, card({ beats: [{ who: "a", say: ["A {item:jellopy}."] }] }))
})

test("unknown cast names fail wherever a part is named", () => {
  refuses(/b is not in this card's cast/, card({ beats: [{ who: "b", say: ["Hello."] }] }))
  refuses(/\{b\} names b, who is not in this card's cast/, card({ beats: [{ who: "a", say: ["Hello, {b}."] }] }))
  refuses(/b is not in this card's cast/, card({ needs: { "b.speaker.role": { any: ["sitter"] } } }))
  refuses(/unknown cast name c/, { ...pair, cast: { ...pair.cast, c: {} } })
  refuses(/c is not a part before it/, { ...pair, cast: { a: {}, b: { near: "c", within: 3 } } })
  refuses(/c is not in this card's cast/, { ...pair, beats: [...pair.beats, { who: "c", say: ["Me too."] }] })
  refuses(/only b stands near another part/, card({ cast: { a: { near: "b" } } }))
})

test("a line naming a feature must need it, or talk about another town that has it", () => {
  refuses(/names a fountain but doesn't need one/, card({ beats: [{ who: "a", say: ["The fountain is lovely."] }] }))
  assert.deepEqual(errors(card({ needs: { "place.here": { all: ["fountain"] } }, beats: [{ who: "a", say: ["The fountain is lovely."] }] })), [])
  assert.deepEqual(errors(card({ needs: { "place.features": { any: ["fountain"] } }, beats: [{ who: "a", say: ["The fountain is lovely."] }] })), [])
  refuses(/names a fountain but doesn't need one/, card({ needs: { "place.features": { any: ["fountain", "canal"] } }, beats: [{ who: "a", say: ["The fountain is lovely."] }] }))
  assert.deepEqual(errors(card({ elsewhere: "prontera", beats: [{ who: "a", say: ["Prontera has a fountain."] }] })), [])
  refuses(/louyang's fact sheet doesn't list/, card({ elsewhere: "louyang", beats: [{ who: "a", say: ["Louyang has a fountain."] }] }))
  refuses(/elsewhere names a town with a fact sheet/, card({ elsewhere: "atlantis" }))
  refuses(/can't rest on one being absent/, card({ needs: { "place.features": { none: ["fountain"] } } }))
  const elsewhere = check(card({ elsewhere: "prontera", beats: [{ who: "a", say: ["Prontera has a fountain."] }] })).cards.get("test.plain")
  assert.deepEqual(elsewhere?.place, [{ fact: "place.town", op: "none", values: ["prontera"] }], "a card about another town never plays there")
})

test("a feature no sheet lists yet is only a warning, since the sheets grow in phase 1e", () => {
  const content = check(card({ needs: { "place.here": { all: ["canal"] } }, beats: [{ who: "a", say: ["The canal is high today."] }] }))
  assert.deepEqual(content.errors, [])
  assert.match(content.warnings.map(describe).join("\n"), /no fact sheet lists canal yet/)
  assert.ok(content.cards.has("test.plain"))
})

test("text is plain ASCII: curly quotes, dashes and ellipses arrive as ? over Latin-1", () => {
  refuses(/U\+2019.*plain ASCII only/, card({ beats: [{ who: "a", say: ["It’s quiet."] }] }))
  refuses(/U\+2014/, card({ beats: [{ who: "a", say: ["Quiet — too quiet."] }] }))
  refuses(/U\+2026/, card({ beats: [{ who: "a", say: ["Well…"] }] }))
  refuses(/spaces at an end/, card({ beats: [{ who: "a", say: ["Quiet. "] }] }))
})

test("a line is at most 110 characters at its longest fill", () => {
  const at = (/** @type {number} */ length) => card({ beats: [{ who: "a", say: ["x".repeat(length)] }] })
  assert.deepEqual(errors(at(110)), [])
  refuses(/runs to 111 characters/, at(111))
  // An item's name may run to 50 characters (rAthena's ITEM_NAME_LENGTH), so 61 more is one too many.
  assert.deepEqual(errors(card({ beats: [{ who: "a", say: [`${"x".repeat(60)}{item:909}`] }] })), [])
  refuses(/runs to 111 characters/, card({ beats: [{ who: "a", say: [`${"x".repeat(61)}{item:909}`] }] }))
  refuses(/runs to 1\d\d characters/, { ...pair, beats: [{ who: "a", say: [`${"y".repeat(90)}, {b}`] }, ...pair.beats.slice(1)] })
})

test("ids are lowercase words, used once in all the content", () => {
  refuses(/id used twice in this file/, plain, plain)
  refuses(/id: lowercase words joined by dots/, card({ id: "Test Card" }))
  const content = checkContent([towns, { name: "a.yaml", text: stringify({ schema: 1, cards: [plain] }) }, { name: "b.yaml", text: stringify({ schema: 1, cards: [plain] }) }])
  assert.match(content.errors.map(describe).join("\n"), /b\.yaml: card test\.plain: id already used in a\.yaml/)
  assert.deepEqual(content.refused, ["b.yaml"])
  assert.equal(content.cards.get("test.plain")?.file, "a.yaml", "the first file keeps its card")
})

test("schema 1 refuses the reserved keys and unknown ones", () => {
  for (const key of ["requires", "effects", "llm", "branches"]) refuses(new RegExp(`${key} is reserved for a later schema`), card({ [key]: [] }))
  refuses(/llm is reserved/, card({ beats: [{ who: "a", say: ["Hello."], llm: "rewrite" }] }))
  refuses(/unknown key colour/, card({ colour: "blue" }))
  const wrongSchema = checkContent([towns, { name: "test.yaml", text: stringify({ schema: 2, cards: [plain] }) }])
  assert.match(wrongSchema.errors.map(describe).join("\n"), /reads schema 1/)
})

test("beats keep one shape: solo lines have one, exchanges 2 to 4 with both parts speaking", () => {
  refuses(/a solo line has one beat/, card({ beats: [{ who: "a", say: ["Hi."] }, { who: "a", say: ["Bye."] }] }))
  refuses(/a solo line says something/, card({ beats: [{ who: "a", emote: "smile" }] }))
  refuses(/exchange needs a part b/, { ...pair, cast: { a: {} } })
  refuses(/within: 1 to 5 cells/, { ...pair, cast: { a: {}, b: { near: "a", within: 9 } } })
  refuses(/b never speaks/, { ...pair, beats: [{ who: "a", say: ["Hi."] }, { who: "b", emote: "smile" }] })
  refuses(/an exchange has 2 to 4 beats/, { ...pair, beats: [pair.beats[0]] })
  refuses(/wait: 1 to 10 seconds/, { ...pair, beats: [{ ...pair.beats[0], wait: 2 }, ...pair.beats.slice(1)] })
  refuses(/unknown emote shrug/, { ...pair, beats: [...pair.beats.slice(0, 2), { who: "a", emote: "shrug" }] })
  refuses(/tier: ambient or contextual/, card({ tier: "rare" }))
  refuses(/moment: idle/, card({ moment: "lunch" }))
  refuses(/reviewed: true once the host has read it/, card({ reviewed: "no" }))
})

test("fact sheets list checked features only, and never the errand NPCs his tables give", () => {
  const sheets = (/** @type {object} */ body) => checkContent([{ name: "towns.yaml", text: stringify({ schema: 1, towns: body }) }]).errors.map(problem => problem.message).join("\n")
  assert.match(sheets({ prontera: { features: [{ id: "kafra", x: 1, y: 1, radius: 8, checked: "yes" }] } }), /comes from his errand tables/)
  assert.match(sheets({ prontera: { features: [{ id: "fountain", x: 1, y: 1, radius: 8 }] } }), /checked: how and when/)
  assert.match(sheets({ prontera: { colour: "grey" } }), /unknown key colour/)
  assert.match(sheets({ prontera: { weather: "fog" } }), /unknown weather fog/)
  assert.match(sheets({ prontera: { tags: ["windy"] } }), /unknown tag windy/)
  assert.match(sheets({ Prontera: {} }), /keyed by its map id/)
})

test("slots fill in the install's words: towns up to the comma, nothing when a name is missing", () => {
  const content = check(card({ beats: [{ who: "a", say: ["In {town}, {a}? Mind the {item:909}."] }] }), card({ id: "test.near", beats: [{ who: "a", say: ["{nearbyMonster} again."] }] }))
  assert.deepEqual(content.errors, [])
  const [variant] = content.cards.get("test.plain")?.beats[0].say ?? []
  const names = { map: () => "Prontera, the Capital of Rune-Midgarts Kingdom", item: (/** @type {number} */ id) => (id === 909 ? "Jellopy" : undefined) }
  assert.equal(fillLine(variant, { town: "prontera", cast: { a: "Aldric" }, names }), "In Prontera, Aldric? Mind the Jellopy.")
  assert.equal(fillLine(variant, { town: "prontera", cast: { a: "Aldric" }, names: { map: names.map } }), undefined, "no item name on this install")
  const near = content.cards.get("test.near")
  assert.ok(near?.slotted)
  assert.ok(!canFill(near?.beats ?? [], { town: "prontera", names: {} }))
  const monsters = { monster: (/** @type {number} */ id) => `Monster ${id}`, nearbyMonsters: () => [1002] }
  assert.equal(lineFor(near?.beats[0] ?? { say: [] }, { town: "prontera", names: monsters }, () => 0), "Monster 1002 again.")
})
