// @ts-check
// The fork's living world (the asker lead-in spec, 2026-12-13, draft 4): a solo card that can be asked about, with the
// replies written for each lead-in. The schema's
// checks on `asked` (addons/atelier/server/society/schema.mjs); whether a lead-in fits two speakers, the bounded search for the
// bot that asks, and the two-beat form (asked.mjs); the director's try after it has chosen a solo card, and every way
// it falls back to the line said alone (director.mjs); the stage's check before the answer (play.mjs); the layer end
// to end, where the line asked and the line said alone are one line to heard memory; and what the written content
// must keep true (the fingerprints, the hold, the lints). Every fixture is written here or read from the content.
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { stringify } from "yaml"
import { lintsOf, pairsOf, unanswering } from "../scripts/asked-pairs.mjs"
import { answerWait, answerable, askedForm, askersMost, findAsker, leadFits } from "../server/society/asked.mjs"
import { checkContent, contentDir, loadContent, nameProblems } from "../server/society/cards.mjs"
import { createDirector } from "../server/society/director.mjs"
import { paces, start } from "../server/society/index.mjs"
import { parseRecords } from "../server/society/log.mjs"
import { createObserver } from "../server/society/observe.mjs"
import { createHeard } from "../server/society/pace.mjs"
import { createPerformer, holdLimit } from "../server/society/perform.mjs"
import { createStage, holdTail } from "../server/society/play.mjs"
import { newerVoices } from "../server/society/lines.mjs"
import { leadsMost } from "../server/society/schema.mjs"
import { messageGap, scriptOf } from "../server/society/script.mjs"
import { checkSettings, settingsDefaults } from "../server/society/settings.mjs"
import { exchangeWords, leanings, voiceWords } from "../server/society/voices.mjs"
import { FakeBot, handClock, tempRoot, writeLocale, writeSettings } from "./society-fakes.mjs"

const towns = { name: "towns.yaml", text: readFileSync(path.join(contentDir, "towns.yaml"), "utf8") }
/** The line every test card says: a plain variant, a neutral one, and one each for two voices. */
const say = ["I go in first, and I like it that way.", { neutral: true, say: "I go in first." }, { voices: ["blunt"], say: "I go in first. Don't argue." }, { voices: ["mean"], say: "Most tanks fold in ten seconds, so I go in first." }]
/** The replies to the test lead-in: a plain one, a neutral one, and one for a voice. */
const reply = ["The tank does. That would be me.", { neutral: true, say: "The tank goes in first." }, { voices: ["blunt"], say: "I do. Don't argue." }]
const lead = { id: "who-first", reviewed: true, by: { "speaker.family": { none: ["swordman"] } }, say: [{ neutral: true, say: "Who goes in first when a party hunts?" }, { voices: ["shy"], say: "Um, who goes in first?" }], reply }
const front = {
  id: "test.front", tier: "ambient", moment: "idle", reviewed: true, cast: { a: { "speaker.family": { any: ["swordman"] } } }, needs: { "place.inTown": true },
  asked: [lead], beats: [{ who: "a", say }],
}
/** @param {object[]} cards */
const check = (...cards) => checkContent([towns, { name: "test.yaml", text: stringify({ schema: 1, cards }) }])
/** The card `front` with its `asked` block or its first lead-in changed. @param {Record<string, unknown>} [leadChanges] @param {Record<string, unknown>} [cardChanges] */
const fronted = (leadChanges = {}, cardChanges = {}) => ({ ...front, asked: [{ ...lead, ...leadChanges }], ...cardChanges })
/**
 * @param {RegExp} pattern
 * @param {object[]} cards
 */
function refuses(pattern, ...cards) {
  const found = check(...cards).errors.map(problem => problem.message)
  assert.ok(found.some(message => pattern.test(message)), `expected ${pattern}, got:\n${found.join("\n") || "(no errors)"}`)
}
const loaded = check(front)
assert.deepEqual(loaded.errors, [])
const card = /** @type {import("../server/society/cards.mjs").Card} */ (loaded.cards.get("test.front"))
const firstLead = /** @type {NonNullable<typeof card.asked>} */ (card.asked)[0]
/** The same card with no neutral reply: one of the ten newer voices, having no reply of its own, can't answer it. */
const noNeutral = check(fronted({ reply: reply.filter(variant => typeof variant === "string" || !("neutral" in variant)) }))
assert.deepEqual(noNeutral.errors, [])
const bareCard = /** @type {import("../server/society/cards.mjs").Card} */ (noNeutral.cards.get("test.front"))
const voices = (/** @type {string[]} */ ...ids) => new Set(ids)

test("the schema: a solo idle card takes one to six lead-ins, each with who asks, where, what is said, and the replies to it", () => {
  assert.deepEqual([firstLead.id, firstLead.reviewed, firstLead.beat.who, firstLead.beat.say.length, firstLead.reply.who, firstLead.reply.say.length, firstLead.reply.wait], ["who-first", true, "b", 2, "a", 3, answerWait])
  assert.deepEqual(firstLead.by, [{ fact: "speaker.family", op: "none", values: ["swordman"] }])
  refuses(/only a solo idle card can be asked about/, { ...front, moment: "errand.shop" })
  refuses(/only a solo idle card can be asked about/, { ...front, moment: "exchange", cast: { a: {}, b: { near: "a", within: 5 } }, beats: [{ who: "a", say: ["One."] }, { who: "b", say: ["Two."] }] })
  refuses(/a list of one to 6 lead-ins.*read and leads are gone/, { ...front, asked: { read: "r00000000", leads: [lead] } })
  refuses(/unknown key kind/, fronted({ kind: "question" }))
  refuses(/read is gone: a reply no longer follows the card's own line/, fronted({ read: "r00000000" }))
  assert.deepEqual(check(fronted({ id: undefined })).errors.map(problem => problem.where), ["card test.front.asked[0]"], "a lead-in without an id is named by its place in the list")
  // The old shape on a retired card is a warning, like the rest of what is wrong with a card that never plays.
  const old = check({ ...front, retired: "kept as written", asked: { read: "r00000000", leads: [{ ...lead, answers: ["blunt"], reply: undefined }] } })
  assert.deepEqual(old.errors, [])
  assert.ok(old.warnings.some(problem => /in a retired card: asked: a list of one to 6 lead-ins.*read and leads are gone/.test(problem.message)), JSON.stringify(old.warnings))
  const oldLead = check({ ...front, retired: "kept as written", asked: [{ ...lead, answers: ["blunt"], read: "r00000000", reply: undefined }] })
  assert.deepEqual(oldLead.errors, [])
  for (const pattern of [/answers is gone/, /read is gone/, /reply: what the card's speaker answers/]) assert.ok(oldLead.warnings.some(problem => pattern.test(problem.message)), String(pattern))
  refuses(/answers is gone: a lead-in carries its own replies now\. Write reply/, fronted({ answers: ["blunt"] }))
  refuses(/a list of one to 6 lead-ins/, { ...front, asked: Array.from({ length: leadsMost + 1 }, (_, number) => ({ ...lead, id: `lead-${number}` })) })
  refuses(/a list of one to 6 lead-ins/, { ...front, asked: [] })
  assert.deepEqual(check({ ...front, asked: Array.from({ length: leadsMost }, (_, number) => ({ ...lead, id: `lead-${number}` })) }).errors, [])
  refuses(/id used twice on this card/, { ...front, asked: [lead, lead] })
  refuses(/id: lowercase words joined by hyphens/, fronted({ id: "Who First" }))
  refuses(/reviewed: true once the checker/, fronted({ reviewed: undefined }))
  refuses(/unknown fact speaker\.mood/, fronted({ by: { "speaker.mood": { any: ["glad"] }, "speaker.family": { none: ["swordman"] } } }))
  refuses(/unknown value for speaker\.family: wizard/, fronted({ by: { "speaker.family": { none: ["swordman", "wizard"] } } }))
  refuses(/by takes speaker facts; place facts go in the lead-in's needs/, fronted({ by: { "speaker.family": { none: ["swordman"] }, "place.inTown": true } }))
  refuses(/a lead-in's needs are place facts/, fronted({ needs: { "a.speaker.sitting": true } }))
  refuses(/a lead-in is one message or two/, fronted({ say: [["One.", "Two.", "Three."]] }))
  refuses(/names \{district\}, which is the answerer's/, fronted({ say: ["Is {district} always this busy?"] }))
  refuses(/names a fountain but doesn't need one/, fronted({ say: ["Who goes in first, the one by the fountain?"] }))
  refuses(/\{c\} names c, who is not in this card's cast/, fronted({ say: ["Who goes in first, {c}?"] }))
  assert.deepEqual(check(fronted({ say: ["{a}, who goes in first? I'm {b}."], needs: { "place.here": { all: ["fountain"] } } })).errors, [], "both names are slots, and a place need is checked where the asker stands")
})

test("a lead-in carries its own replies: none is refused, and a reply is checked like any line, where the card's speaker stands", () => {
  refuses(/reply: what the card's speaker answers.*A lead-in without a reply is not played/, fronted({ reply: undefined }))
  refuses(/reply: what the card's speaker answers/, fronted({ reply: [] }))
  refuses(/a reply is one message or two/, fronted({ reply: [["One.", "Two.", "Three."]] }))
  refuses(/unknown voice or leaning grumpy/, fronted({ reply: [{ voices: ["grumpy"], say: "I do." }] }))
  refuses(/plain ASCII only/, fronted({ reply: ["I do\u2014always."] }))
  refuses(/\{c\} names c, who is not in this card's cast/, fronted({ reply: ["I do, {c}."] }))
  assert.deepEqual(check(fronted({ reply: ["I do, {b}. Ask {a} anything."] })).errors, [], "both names are slots in a reply too")
  // A reply is said by the card's speaker, so a feature it names rests on the card's own needs, not the lead-in's.
  refuses(/"I do, right up to the fountain\." names a fountain but doesn't need one/, fronted({ reply: ["I do, right up to the fountain."], needs: { "place.here": { all: ["fountain"] } } }))
  assert.deepEqual(check(fronted({ reply: ["I do, right up to the fountain."] }, { needs: { "place.here": { all: ["fountain"] } } })).errors, [])
  refuses(/names a siege day \("Saturday"\)/, fronted({ reply: ["I do, at every siege on Saturday."] }))
})

test("nobody asks about their own class: on a card pinned to a class, each lead-in's by leaves it out or names another", () => {
  refuses(/nobody asks about their own class/, fronted({ by: undefined }))
  refuses(/nobody asks about their own class/, fronted({ by: { "speaker.family": { none: ["mage"] } } }))
  refuses(/nobody asks about their own class/, fronted({ by: { "speaker.job": { any: ["Knight", "Wizard"] } } }))
  assert.deepEqual(check(fronted({ by: { "speaker.family": { any: ["mage", "thief"] } } })).errors, [])
  assert.deepEqual(check(fronted({ by: { "speaker.job": { any: ["Wizard"] } } })).errors, [])
  // A card pinned by job may be asked by another job of the same family: a Wizard asks a Sage.
  const sage = fronted({ by: { "speaker.job": { any: ["Wizard", "High Wizard"] } } }, { cast: { a: { "speaker.job": { any: ["Sage", "Professor"] } } } })
  assert.deepEqual(check(sage).errors, [])
  refuses(/this card's speaker is Sage or Professor/, { ...sage, asked: [{ ...lead, by: { "speaker.job": { any: ["Wizard", "Sage"] } } }] })
  // A card for anyone has no class to leave out.
  assert.deepEqual(check(fronted({ by: undefined }, { cast: { a: {} } })).errors, [])
})

test("a retired lead-in keeps its words: what is wrong with it is a warning, and a bad lead-in refuses its file while the rest stands", () => {
  const retired = check(fronted({ retired: "the reply never fit", reply: undefined, say: [["One.", "Two.", "Three."]] }))
  assert.deepEqual(retired.errors, [])
  assert.ok(retired.warnings.some(problem => /in a retired lead-in: a lead-in is one message or two/.test(problem.message)))
  assert.ok(retired.warnings.some(problem => /in a retired lead-in: reply: what the card's speaker answers/.test(problem.message)))
  const good = { name: "good.yaml", text: stringify({ schema: 1, cards: [{ ...front, id: "test.good" }] }) }
  const bad = { name: "bad.yaml", text: stringify({ schema: 1, cards: [fronted({ reply: undefined })] }) }
  const both = checkContent([towns, good, bad])
  assert.deepEqual([both.refused, both.cards.has("test.good"), both.cards.has("test.front")], [["bad.yaml"], true, false])
})

test("a lead-in fits when the asker is who it asks for, stands where it asks, can say it in its voice, and the speaker has a reply in its own", () => {
  const place = () => ({ "place.inTown": true })
  const mage = { "speaker.family": voices("mage") }
  const fill = (/** @type {Set<string>} */ a, /** @type {Set<string>} */ b) => ({ cast: { a: "Ann", b: "Ben" }, voices: { a, b } })
  const fits = (/** @type {Set<string>} */ a, /** @type {Set<string>} */ b, asker = mage, more = {}, which = firstLead) => leadFits(which, { fill: fill(a, b), asker, place, ...more })
  assert.equal(fits(voices("plain"), voices("plain")), true, "a speaker with no reply of its own gives a plain one")
  assert.equal(fits(voices("blunt"), voices("plain")), true, "blunt has a reply of its own")
  assert.equal(fits(voices("mean"), voices("plain")), true, "a newer voice with no reply of its own gives the neutral one")
  const bare = /** @type {NonNullable<typeof bareCard.asked>} */ (bareCard.asked)[0]
  assert.equal(fits(voices("mean"), voices("plain"), mage, {}, bare), false, "and with no neutral reply it has nothing to answer with, so it isn't asked")
  assert.equal(fits(voices("plain"), voices("plain"), mage, {}, bare), true, "the first seventeen still have the plain one")
  assert.deepEqual([answerable(bare, { voices: { a: voices("mean") } }), answerable(bare, { voices: { a: voices("blunt") } }), answerable(firstLead, { voices: { a: voices("mean") } })], [false, true, true])
  assert.equal(fits(voices("plain"), voices("plain"), { "speaker.family": voices("swordman") }), false, "the asker is of the class by leaves out")
  assert.equal(fits(voices("plain"), voices("plain"), /** @type {any} */ ({})), false, "an asker whose class isn't known yet meets no need")
  assert.equal(fits(voices("plain"), voices("shy")), true, "the asker's own variant")
  assert.equal(fits(voices("plain"), voices("cutting", "cutting.precise")), true, "a newer voice asks with the neutral variant")
  const shyOnly = { ...firstLead, beat: { ...firstLead.beat, say: firstLead.beat.say.filter(variant => variant.voices), gate: { named: voices("shy"), neutral: false, ordinary: false, slotted: false } } }
  assert.equal(leadFits(shyOnly, { fill: fill(voices("plain"), voices("cutting")), asker: mage, place }), false, "with neither its own variant nor a neutral one, a newer voice can't ask")
  assert.equal(leadFits(shyOnly, { fill: fill(voices("plain"), voices("shy")), asker: mage, place }), true, "a lead-in written for one voice is asked by that voice alone")
  assert.equal(leadFits({ ...firstLead, reviewed: false }, { fill: fill(voices("plain"), voices("plain")), asker: mage, place }), false, "an unread lead-in doesn't play")
  assert.equal(leadFits({ ...firstLead, reviewed: false }, { fill: fill(voices("plain"), voices("plain")), asker: mage, place, playUnreviewed: true }), true, "but where unread lines may")
  assert.equal(leadFits({ ...firstLead, retired: "never fit" }, { fill: fill(voices("plain"), voices("plain")), asker: mage, place, playUnreviewed: true }), false, "a retired one never")
  // A reply may name the asker: both names are always there when the director casts the two.
  const named = /** @type {import("../server/society/cards.mjs").Card} */ (check(fronted({ reply: ["I do, {b}."] })).cards.get("test.front"))
  const naming = /** @type {NonNullable<typeof named.asked>} */ (named.asked)[0]
  assert.equal(leadFits(naming, { fill: fill(voices("plain"), voices("plain")), asker: mage, place }), true)
  assert.equal(/** @type {import("../server/society/script.mjs").Script} */ (scriptOf(askedForm(named, naming), { fill: fill(voices("plain"), voices("plain")), random: () => 0, fits: () => true })).steps[1].text, "I do, Ben.")
  // The lead-in's place is the asker's: it is asked for only when the lead-in has needs, and decides.
  const placed = /** @type {import("../server/society/cards.mjs").Card} */ (check(fronted({ needs: { "place.here": { all: ["fountain"] } } })).cards.get("test.front"))
  const withNeeds = /** @type {NonNullable<typeof placed.asked>} */ (placed.asked)[0]
  let asked = 0
  const at = (/** @type {string[]} */ here) => () => (asked++, { "place.here": new Set(here) })
  assert.equal(leadFits(withNeeds, { fill: fill(voices("plain"), voices("plain")), asker: mage, place: at(["fountain"]) }), true)
  assert.equal(leadFits(withNeeds, { fill: fill(voices("plain"), voices("plain")), asker: mage, place: at([]) }), false)
  fits(voices("plain"), voices("plain"), mage, { place: at([]) })
  assert.equal(asked, 2, "a lead-in without needs never asks where the asker stands")
})

test("the form: the card's id, the lead-in by b, then the reply by a two seconds later, by a's own voice; the card's own line is not in it", () => {
  const form = askedForm(card, firstLead)
  assert.deepEqual([form.id, form.moment, form.asked, form.beats.map(beat => [beat.who, beat.wait])], ["test.front", "exchange", undefined, [["b", undefined], ["a", answerWait]]])
  for (const [own, words] of /** @type {const} */ ([["plain", "The tank does. That would be me."], ["blunt", "I do. Don't argue."], ["mean", "The tank goes in first."]])) {
    const fill = { cast: { a: "Ann", b: "Ben" }, voices: { a: voices(own), b: voices("shy") } }
    const script = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(form, { fill, random: () => 0, fits: () => true }))
    assert.deepEqual(script.steps.map(step => [step.at, step.who, step.beat, step.text]), [[0, "b", 0, "Um, who goes in first?"], [answerWait * 1000, "a", 1, words]])
  }
})

test("no form outlasts the hold: the longest the schema allows is two messages, the wait, then two, which is 6 seconds", async () => {
  /** How long a form can take from its first message to its last, ms, each side at its longest variant and gap. @param {import("../server/society/schema.mjs").Lead} each */
  const longest = each => [each.beat, each.reply].reduce((sum, beat) => sum + Math.max(0, ...beat.say.map(variant => (variant.length - 1) * messageGap.most)), answerWait * 1000)
  // Four messages as long as chat allows, at the longest gaps: scripted, not only added up.
  const full = (/** @type {string} */ word) => `${word} `.repeat(40).slice(0, 170).trim()
  const long = check(fronted({ say: [[full("who"), full("first")]], reply: [[full("tank"), full("me")]] }))
  assert.deepEqual(long.errors, [])
  const worst = /** @type {import("../server/society/cards.mjs").Card} */ (long.cards.get("test.front"))
  const scripted = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(askedForm(worst, /** @type {NonNullable<typeof worst.asked>} */ (worst.asked)[0]), { fill: { cast: { a: "Ann", b: "Ben" } }, random: () => 0.999, fits: () => true }))
  assert.deepEqual([scripted.steps.length, scripted.length, longest(/** @type {NonNullable<typeof worst.asked>} */ (worst.asked)[0])], [4, 6000, 6000])
  assert.ok(scripted.length + holdTail <= holdLimit)
  const content = await loadContent()
  for (const one of content.cards.values()) for (const each of one.asked ?? []) {
    if (one.retired || each.retired) continue
    assert.ok(longest(each) + holdTail <= holdLimit, `${one.id}.${each.id} runs ${longest(each)} ms`)
    const script = scriptOf(askedForm(one, each), { fill: { town: "prontera", cast: { a: "A".repeat(23), b: "B".repeat(23) }, voices: { a: new Set(), b: new Set() } }, random: () => 0.999, fits: () => true })
    if (!("problem" in script)) assert.ok(script.length + holdTail <= holdLimit, `${one.id}.${each.id} scripted at ${script.length} ms`)
  }
})

test("a retired card that lost its beats still loads with its lead-ins: nothing throws, in the loader or in the listing", () => {
  const broken = check({ ...front, retired: "the class it was written for is gone", beats: undefined })
  assert.deepEqual(broken.errors, [])
  assert.ok(broken.warnings.some(problem => /in a retired card/.test(problem.message)))
  assert.equal(broken.cards.get("test.front")?.asked?.length, 1)
  const listed = pairsOf(broken)
  assert.deepEqual([listed[0].card, listed[0].alone, listed[0].leads[0].replies.length], ["test.front", [], 3])
  assert.deepEqual(check({ ...front, retired: "gone", beats: "none" }).errors, [])
})

test("a card pinned with all is pinned as with any, and a lead-in may rest on a feature being absent only where a card may", () => {
  refuses(/nobody asks about their own class/, fronted({ by: undefined }, { cast: { a: { "speaker.family": { all: ["swordman"] } } } }))
  assert.deepEqual(check(fronted({}, { cast: { a: { "speaker.family": { all: ["swordman"] } } } })).errors, [])
  refuses(/rests on a feature being absent, which only a complete fact sheet can say/, fronted({ needs: { "place.here": { none: ["fountain"] } } }))
  const complete = [...loaded.places.towns.values()].find(place => place.complete)?.town
  const open = [...loaded.places.towns.values()].find(place => !place.complete)?.town
  assert.ok(complete, "a town with a complete fact sheet")
  assert.deepEqual(check(fronted({ needs: { "place.here": { none: ["fountain"] }, "place.town": { any: [complete] } } })).errors, [], "the lead-in's own town")
  assert.deepEqual(check(fronted({ needs: { "place.here": { none: ["fountain"] } } }, { needs: { "place.town": { any: [complete] } } })).errors, [], "or the card's town, since the asker stands within 7 cells")
  if (open) refuses(/isn't marked complete/, fronted({ needs: { "place.here": { none: ["fountain"] }, "place.town": { any: [open] } } }))
})

test("a lead-in's words and its replies get the warnings a card's line gets: a voice's length, and a name this install can't write", () => {
  const wordy = "Honestly, I have always wondered who it is that goes in first when a party sets out to hunt, the tank in the heavy armor or simply whoever happens to be the fastest on their feet."
  const long = check(fronted({ say: [{ neutral: true, say: "Who goes in first when a party hunts?" }, { voices: ["cold-certain"], say: wordy.slice(0, 170) }], reply: [...reply, { voices: ["cold-certain"], say: wordy.slice(0, 170) }] }))
  assert.deepEqual(long.errors, [])
  for (const where of ["card test.front.asked.who-first", "card test.front.asked.who-first.reply"]) {
    assert.ok(long.warnings.some(problem => problem.where === where && /cold-certain talks in/.test(problem.message)), `${where}: ${JSON.stringify(long.warnings)}`)
  }
  const slotted = check(fronted({ say: ["Who goes in first against {monster:1002}s?"], reply: ["Against {monster:1002}s? Anyone can."] }))
  assert.deepEqual(slotted.errors, [])
  const problems = nameProblems(slotted, { monster: () => undefined })
  assert.deepEqual(problems.map(problem => [problem.where, problem.message]), [
    ["card test.front.asked.who-first", "{monster:1002} has no name in this install, so the lead-in is never said"],
    ["card test.front.asked.who-first.reply", "{monster:1002} has no name in this install, so this reply is never given"],
  ])
  // A card says a problem once however many of its beats have it, and once more for a lead-in that has it too.
  const twice = check(
    { id: "test.pair", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: {}, b: { near: "a", within: 5 } }, beats: [{ who: "a", say: ["Seen any {monster:1002}s?"] }, { who: "b", say: ["No {monster:1002}s today."] }] },
    fronted({ say: ["Who goes in first against {monster:1002}s?"] }, { beats: [{ who: "a", say: ["{monster:1002}s first, then me.", { voices: ["blunt"], say: "Me, then the {monster:1002}s." }] }] }),
  )
  assert.deepEqual(twice.errors, [])
  assert.deepEqual(nameProblems(twice, { monster: () => undefined }).map(problem => problem.where), ["card test.pair", "card test.front", "card test.front.asked.who-first"])
})

test("a voice's length in an exchange: the formal voices run to 30 words a message and mean, blunt and direct stay short; a reply may be as short as its answer", () => {
  const words = (/** @type {number} */ count) => [...Array.from({ length: count - 1 }, () => "ab"), "done."].join(" ")
  const said = (/** @type {string} */ voice, /** @type {number} */ count) => ({ voices: [voice], say: words(count) })
  const warned = (/** @type {ReturnType<typeof check>} */ found) => found.warnings.filter(problem => /runs \d+ words; /.test(problem.message)).map(problem => `${problem.where}: ${/runs \d+ words; .*/.exec(problem.message)?.[0]}`)
  // Replies: only the longest counts.
  const replies = check(fronted({ reply: [...reply, said("proud", 32), said("arrogant", 32), said("polite-contempt", 3), said("mean", 22), said("direct", 20), said("cold-certain", 1), said("gentle", 50)] }))
  assert.deepEqual([replies.errors, warned(replies)], [[], []], "30 for the formal voices, 20 and 18 for the short ones, each with two words of slack; no least; a voice with no range is not held to one")
  const over = check(fronted({ reply: [...reply, said("proud", 33), said("blunt", 23), said("direct", 21), said("mean", 23), said("precise", 33)] }))
  assert.deepEqual(warned(over), ["proud talks in at most 30 in a reply", "blunt talks in at most 20 in a reply", "direct talks in at most 18 in a reply", "mean talks in at most 20 in a reply", "precise talks in at most 30 in a reply"]
    .map((range, order) => `card test.front.asked.who-first.reply: runs ${[33, 23, 21, 23, 33][order]} words; ${range}`))
  // A lead-in is held at both ends, like any beat of an exchange.
  const leads = check(fronted({ say: [{ neutral: true, say: "Who goes in first?" }, said("cold-certain", 6), said("grand", 33), said("courteous", 30), said("mean", 12)] }))
  assert.deepEqual(warned(leads), ["card test.front.asked.who-first: runs 6 words; cold-certain talks in 9 to 30 in an exchange", "card test.front.asked.who-first: runs 33 words; grand talks in 1 to 30 in an exchange"])
  // An exchange card: the ten newer voices get the wider ranges; the first seventeen are not held to any, as before.
  const pair = (/** @type {object[]} */ lines) => check({ id: "test.pair", tier: "ambient", moment: "exchange", reviewed: true, cast: { a: {}, b: { near: "a", within: 5 } }, beats: [{ who: "a", say: ["Busy day?", ...lines] }, { who: "b", say: ["Not really."] }] })
  assert.deepEqual(warned(pair([said("arrogant", 28), said("cold-certain", 30), said("mean", 20), said("proud", 45), said("blunt", 40)])), [])
  assert.deepEqual(warned(pair([said("arrogant", 33), said("indifferent", 17)])), ["card test.pair: runs 33 words; arrogant talks in 10 to 30 in an exchange", "card test.pair: runs 17 words; indifferent talks in 8 to 14 in an exchange"])
  // A solo line keeps the conversation-turn ranges.
  assert.deepEqual(warned(check({ ...front, asked: undefined, beats: [{ who: "a", say: [...say.slice(0, 2), said("arrogant", 28), said("proud", 45)] }] })), ["card test.front: runs 28 words; arrogant talks in 10 to 15"])
  for (const [voice, [least, most]] of Object.entries(voiceWords)) assert.ok(exchangeWords[voice][0] === least && exchangeWords[voice][1] >= most, `${voice}: an exchange is never held tighter than a turn`)
  for (const formal of ["arrogant", "proud", "polite-contempt", "precise", "grand", "courteous", "cold-certain", "vain"]) assert.equal(exchangeWords[formal][1], 30, formal)
  assert.deepEqual([exchangeWords.mean[1], exchangeWords.blunt[1], exchangeWords.direct[1]], [20, 20, 18])
})

test("replies are left out of the share of lines that open on I: an answer to 'who goes in first?' opens that way by nature", () => {
  const without = check({ ...front, asked: undefined }).style
  const withReplies = check(fronted({ reply: ["I do.", { neutral: true, say: "I go in first." }, { voices: ["blunt"], say: "I do, and I'd do it again." }] })).style
  assert.deepEqual([withReplies.iOpenings, withReplies.variants - without.variants], [without.iOpenings, 2], "the lead-in's two variants are counted; its three replies, all opening on I, are not")
})

test("the search for the asker is bounded: one cheap pass, then at most 8 bots looked at, sitters first and then the nearest", () => {
  const speaker = { name: "Ann", at: { x: 100, y: 100 }, sitting: false }
  const crowd = Array.from({ length: 30 }, (_, index) => ({ name: `Bot${index}`, at: { x: 100 + (index % 7) + 1, y: 100 + (index % 5) }, sitting: index % 10 === 9 }))
  const far = { name: "Far", at: { x: 108, y: 100 }, sitting: true }
  /** @type {string[]} */
  const looked = []
  const around = (/** @type {Record<string, unknown>} */ more = {}) => ({
    speaker, fill: { cast: { a: "Ann" }, voices: { a: voices("plain") } }, speakers: [speaker, far, ...crowd], unready: () => undefined, random: () => 0,
    factsOf: (/** @type {typeof speaker} */ other) => (looked.push(other.name), { "speaker.family": voices("swordman") }),
    placeOf: () => ({}), fillFor: (/** @type {typeof speaker} */ other) => ({ cast: { a: "Ann", b: other.name }, voices: { a: voices("plain"), b: voices("plain") } }), ...more,
  })
  assert.equal(findAsker(card, around()), undefined, "nobody fits: every one is a swordman")
  assert.equal(looked.length, askersMost, "and 8 were looked at, not 30")
  assert.deepEqual(looked.slice(0, 3), ["Bot9", "Bot29", "Bot19"], "the sitters first, the nearer of them before the farther")
  const away = (/** @type {string} */ name) => Math.max(...Object.values(/** @type {typeof speaker} */ (crowd.find(one => one.name === name)).at).map((value, index) => Math.abs(value - (index ? 100 : 100))))
  assert.deepEqual(looked.slice(3).map(away), [...looked.slice(3).map(away)].sort((one, other) => one - other), "then the nearest")
  assert.ok(!looked.includes("Far") && !looked.includes("Ann"), "a bot past 7 cells, and the speaker itself, are never looked at")
  looked.length = 0
  const found = findAsker(card, around({ factsOf: (/** @type {typeof speaker} */ other) => (looked.push(other.name), { "speaker.family": voices(other.name === "Bot29" ? "mage" : "swordman") }) }))
  assert.deepEqual([found?.asker.name, found?.lead.id, looked], ["Bot29", "who-first", ["Bot9", "Bot29"]], "it stops at the first that fits")
  looked.length = 0
  assert.equal(findAsker(card, around({ unready: (/** @type {typeof speaker} */ other) => (other.name === "Bot3" ? undefined : "busy") })), undefined)
  assert.deepEqual(looked, ["Bot3"], "a bot that isn't ready costs nothing but the pass")
  const refused = findAsker(card, around({ factsOf: () => ({ "speaker.family": voices("mage") }), accept: (/** @type {typeof speaker} */ other) => other.name === "Bot19" }))
  assert.equal(refused?.asker.name, "Bot19", "a bot whose own listeners rule it out is passed over for the next")
  looked.length = 0
  assert.equal(findAsker(bareCard, around({ fill: { cast: { a: "Ann" }, voices: { a: voices("mean") } } })), undefined)
  assert.deepEqual(looked, [], "a speaker with no reply to give in its voice: nobody near is looked at")
})

// ---- The director, over plain views ----

const solo = { id: "test.solo", tier: "ambient", moment: "idle", reviewed: true, cast: { a: { "speaker.family": { any: ["mage"] } } }, beats: [{ who: "a", say: ["Quiet today."] }] }
const directed = check(front, solo)
assert.deepEqual(directed.errors, [])
/** The same content with no neutral reply on the lead-in. */
const bare = check(fronted({ reply: reply.filter(variant => typeof variant === "string" || !("neutral" in variant)) }), solo)
assert.deepEqual(bare.errors, [])
const player = { key: "1/Player", id: 1, name: "Player", at: { x: 100, y: 100 } }
/** A bot's plain view. @param {string} name @param {number} x @param {string} job @param {Record<string, unknown>} [more] */
const stand = (name, x, job, more = {}) => ({ username: `bot_${name.toLowerCase()}`, name, at: { x, y: 100 }, free: true, sitting: false, settled: true, job, voice: "plain", ...more })

/**
 * A director over one map's plain views, with a stage that notes what it was asked to start.
 * @param {ReturnType<typeof stand>[]} speakers
 * @param {{ players?: typeof player[], state?: Record<string, unknown>, rolls?: number[], refuse?: string[], heard?: [string, string, number][], fits?: (name: string, text: string) => boolean }} [options]
 */
function directing(speakers, { players = [player], state: changes = {}, rolls = [], refuse = [], heard: before = [], fits = () => true } = {}) {
  const now = 1000000
  /** @type {import("../server/society/play.mjs").Playing[]} */
  const asked = []
  /** @type {string[]} */
  const did = []
  const heard = createHeard()
  for (const [key, id, ago] of before) heard.record(key, id, now - ago)
  const state = /** @type {any} */ ({ content: directed, on: true, logging: true, hearing: 9, window: 3600000, fixedGap: 15000, playUnreviewed: false, struck: new Set(), exchangeShare: 0.25, askedShare: 1, names: {}, world: {}, siege: {}, ...changes })
  const observer = {
    scenes: () => new Map([["prontera", { speakers, players: new Map(players.map(one => [one.key, one])) }]]),
    view(/** @type {string} */ username) {
      did.push(`view ${username}`)
      const found = speakers.find(one => one.username === username)
      return found && { username, role: "wanderer", job: found.job, level: 50, sitting: found.sitting, map: "prontera", home: "prontera", cast: { voice: found.voice } }
    },
  }
  const stage = {
    speaking: () => false,
    start(/** @type {import("../server/society/play.mjs").Playing} */ playing) {
      did.push(`start ${playing.kind} ${playing.card.id}${playing.lead ? ` ${playing.lead}` : ""} ${Object.values(playing.cast).map(actor => actor.name).join("+")}`)
      if (refuse.includes(playing.kind)) return false
      asked.push(playing)
      return true
    },
  }
  let roll = 0
  // The first roll picks solo over an exchange (0.9 is past the exchange share); the rest are the test's, in the order
  // the director rolls: the speaker among the nearest few, the card, the line's variant, then the asked share.
  const random = () => (roll === 0 ? (roll++, 0.9) : rolls[roll++ - 1] ?? 0)
  const director = createDirector({ observer, stage, state: () => state, heard, log: { note: () => {} }, fits, playNow: () => now, wallNow: () => now, hearingMargin: 2, random })
  director.tick()
  return { started: asked, did, starts: did.filter(line => line.startsWith("start")), tally: director.tally() }
}

test("the director asks about a chosen card when a bot near its speaker can: an exchange under the card's id, marked with the lead-in", () => {
  const { started, tally } = directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard")])
  assert.equal(started.length, 1)
  const [playing] = started
  assert.deepEqual([playing.kind, playing.card.id, playing.moment, playing.lead, playing.cast.a.name, playing.cast.b.name, playing.added], ["exchange", "test.front", "exchange", "who-first", "Knight", "Mage", true])
  assert.deepEqual(playing.script.steps.map(step => [step.who, step.text]), [["b", "Who goes in first when a party hunts?"], ["a", "The tank does. That would be me."]])
  assert.deepEqual([tally.askedTried, tally.askedCast, tally.solo, tally.exchangesCast], [1, 1, 0, 0])
})

test("in every other case the line is said alone, as it would have been", () => {
  const pair = () => [stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard")]
  /** @param {ReturnType<typeof directing>} run @param {string} why @param {number} [tried] */
  const alone = (run, why, tried = 1) => {
    assert.deepEqual(run.starts.filter(line => !line.startsWith("start exchange")), ["start solo test.front Knight"], why)
    assert.deepEqual([run.started.at(-1)?.kind, run.started.at(-1)?.lead, run.tally.askedTried, run.tally.askedCast, run.tally.solo], ["solo", undefined, tried, 0, 1], why)
  }
  alone(directing(pair(), { state: { exchangeShare: 0 } }), "two-bot conversations are switched off", 0)
  alone(directing(pair(), { state: { askedShare: 0 } }), "asked moments are switched off", 0)
  alone(directing(pair(), { state: { askedShare: 0.5 }, rolls: [0, 0, 0, 0.5] }), "the share's roll falls outside", 0)
  assert.equal(directing(pair(), { state: { askedShare: 0.5 }, rolls: [0, 0, 0, 0.49] }).started[0].kind, "exchange", "and inside it, the card is asked about")
  alone(directing([stand("Knight", 101, "Knight", { settled: false }), stand("Mage", 103, "Wizard")]), "the speaker is not in its town routine, so the hold can't reach it", 0)
  alone(directing([stand("Knight", 101, "Knight")]), "no bot is near")
  alone(directing([stand("Knight", 101, "Knight"), stand("Mage", 109, "Wizard")]), "the only other bot is past 7 cells")
  alone(directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard", { settled: false })]), "the other bot is not settled")
  alone(directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard", { free: false })]), "the other bot is busy")
  alone(directing([stand("Knight", 101, "Knight"), stand("Other", 103, "Crusader")]), "only the speaker's own class is near")
  alone(directing([stand("Knight", 101, "Knight", { voice: "mean" }), stand("Mage", 103, "Wizard")], { state: { content: bare } }), "the speaker's voice has no reply to give")
  assert.equal(directing([stand("Knight", 101, "Knight", { voice: "mean" }), stand("Mage", 103, "Wizard")]).started[0].script.steps[1].text, "The tank goes in first.", "with a neutral reply, a newer voice answers with it")
  assert.equal(directing([stand("Knight", 101, "Knight", { voice: "blunt" }), stand("Mage", 103, "Wizard")]).started[0].script.steps[1].text, "I do. Don't argue.", "a voice with a reply of its own gives it")
  // A player in the asker's hearing but not the speaker's, who heard the card within the window: the asker is ruled out.
  const aside = { key: "2/Aside", id: 2, name: "Aside", at: { x: 119, y: 100 } }
  alone(directing([stand("Knight", 101, "Knight"), stand("Mage", 108, "Wizard")], { players: [player, aside], heard: [["2/Aside", "test.front", 10 * 60000]] }), "a listener near the asker heard the card ten minutes ago")
  assert.equal(directing([stand("Knight", 101, "Knight"), stand("Mage", 108, "Wizard")], { players: [player, aside], heard: [["2/Aside", "test.front", 61 * 60000]] }).started[0].kind, "exchange", "past the window, they may hear it again")
  // The stage refuses the exchange (one of the two began something else): the solo line is still said.
  const refused = directing(pair(), { refuse: ["exchange"] })
  assert.deepEqual(refused.starts, ["start exchange test.front who-first Knight+Mage", "start solo test.front Knight"])
  assert.deepEqual([refused.started.map(one => one.kind), refused.tally.askedCast, refused.tally.solo], [["solo"], 0, 1])
})

test("the director counts why a try fell back: one way out a try, and the bots that stood in the way by cause", () => {
  const out = (/** @type {ReturnType<typeof directing>} */ run) => run.tally.askedWhy
  const empty = { out: {}, unready: {}, misfit: {}, listeners: {}, could: {} }
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard")])), empty, "a try that is cast counts nothing")
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight", { voice: "mean" }), stand("Mage", 103, "Wizard")], { state: { content: bare } })), { ...empty, out: { noAnswer: 1 } })
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight")])), { ...empty, out: { nobodyNear: 1 } })
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Mage", 109, "Wizard")])), { ...empty, out: { nobodyNear: 1 }, could: { readyWithin10: 1, readyWithin12: 1 } }, "a ready bot 8 cells off")
  assert.deepEqual(out(directing([stand("Knight", 98, "Knight"), stand("Mage", 109, "Wizard")])).could, { readyWithin12: 1 }, "11 cells off, and still within the listener's hearing")
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard", { free: false, walking: true })])), { ...empty, out: { noneReady: 1 }, unready: { walking: 1 }, could: { "only:walking": 1 } })
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard", { free: false }), stand("Thief", 104, "Rogue", { settled: false }), stand("Sage", 105, "Sage", { free: false, walking: true })])),
    { ...empty, out: { noneReady: 1 }, unready: { busy: 1, notSettled: 1, walking: 1 } }, "each bot within 7 cells by its cause; not only walking, so walking alone would not have turned it")
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Other", 103, "Crusader"), stand("Third", 104, "Paladin")])), { ...empty, out: { noFit: 1 }, misfit: { by: 2 } })
  // A newer voice with no variant of its own: the lead-in's neutral line serves it, so take the neutral line away.
  const shyOnly = check(fronted({ say: [{ voices: ["shy"], say: "Um, who goes in first?" }] }), solo)
  assert.deepEqual(shyOnly.errors, [])
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard", { voice: "cutting" })], { state: { content: shyOnly } })), { ...empty, out: { noFit: 1 }, misfit: { variant: 1 }, could: { variant: 1 } })
  const aside = { key: "2/Aside", id: 2, name: "Aside", at: { x: 119, y: 100 } }
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Mage", 108, "Wizard")], { players: [player, aside], heard: [["2/Aside", "test.front", 10 * 60000]] })), { ...empty, out: { listeners: 1 }, listeners: { heardTheCard: 1 } })
  assert.deepEqual(out(directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard")], { refuse: ["exchange"] })), { ...empty, out: { stage: 1 } })
  // The lead-in is too long for chat from this asker: the script has a problem, and the line is said alone.
  const tooLong = directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard")], { fits: (name, text) => !(name === "Mage" && /Who goes in first/.test(text)) })
  assert.deepEqual([out(tooLong), tooLong.starts], [{ ...empty, out: { script: 1 } }, ["start solo test.front Knight"]])
  // A reply this install can't write (no name for the monster): it can't be given, so nobody is looked at, no asker
  // is blamed for it, and the line is said alone.
  const unnamed = check(fronted({ reply: ["Me, and the {monster:1002}s know it."] }), solo)
  assert.deepEqual(unnamed.errors, [])
  const unfilled = directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard")], { state: { content: unnamed } })
  assert.deepEqual([out(unfilled), unfilled.starts, unfilled.did.filter(line => line === "view bot_mage")], [{ ...empty, out: { noAnswer: 1 } }, ["start solo test.front Knight"], []])
  const named = directing([stand("Knight", 101, "Knight"), stand("Mage", 103, "Wizard")], { state: { content: unnamed, names: { monster: () => "Poring" } } })
  assert.equal(named.started[0].script.steps[1].text, "Me, and the Porings know it.", "with a name for it, the reply is given")
})

test("the director's reasons name the kind of bot that stood near, and count the tries a visitor, a resting bot or an idling hunter would have turned", () => {
  const knight = () => stand("Knight", 101, "Knight")
  /** A bot kept out today only by its kind: away from home, so not settled, but still and not busy. */
  const away = (/** @type {string} */ kind, /** @type {Record<string, unknown>} */ more = {}) => stand("Mage", 103, "Wizard", { settled: false, kind, ...more })
  for (const kind of ["visitor", "resting", "idleHunter"]) {
    const run = directing([knight(), away(kind)])
    assert.deepEqual([run.tally.askedWhy.out, run.tally.askedWhy.unready, run.tally.askedWhy.could, run.started[0].kind], [{ noneReady: 1 }, { [`would:${kind}`]: 1 }, { [`only:would:${kind}`]: 1, [`cast:${kind}`]: 1 }, "solo"], `${kind}: counted, and still not cast`)
  }
  // A visitor on a tour is not free today (it is on a trip); that alone keeps it out, and it is counted the same.
  assert.deepEqual(directing([knight(), stand("Mage", 103, "Wizard", { free: false, settled: false, kind: "visitor" })]).tally.askedWhy.unready, { "would:visitor": 1 })
  // The kinds that stay out are named as themselves, and turn nothing.
  for (const kind of ["errand", "travelling", "vendor", "party", "companion", "busy", "walking"]) {
    const run = directing([knight(), away(kind, { free: false })])
    assert.deepEqual([run.tally.askedWhy.unready, Object.keys(run.tally.askedWhy.could).filter(key => key.startsWith("cast:"))], [{ [kind]: 1 }, []], kind)
  }
  // A visitor that also spoke within its 40 seconds, or stands out of the listener's hearing, would not have been ready either.
  assert.deepEqual(directing([stand("Knight", 108, "Knight"), stand("Mage", 110, "Wizard", { settled: false, kind: "visitor" })]).tally.askedWhy.unready, { outOfHearing: 1 })
  // Written exchanges: the same count. With the share at 1 every moment is to be an exchange; nobody is cast, and why is counted.
  const pairless = directing([knight(), away("resting")], { state: { exchangeShare: 1 }, rolls: [] })
  assert.deepEqual(pairless.tally.exchangeWhy, { tried: 1, out: { noPartner: 1 }, unready: { "would:resting": 1 }, could: { "cast:resting": 1 } })
  const busy = directing([knight(), away("errand", { free: false })], { state: { exchangeShare: 1 } })
  assert.deepEqual(busy.tally.exchangeWhy, { tried: 1, out: { noPartner: 1 }, unready: { errand: 1 }, could: {} })
  const paired = directing([knight(), stand("Mage", 103, "Wizard")], { state: { exchangeShare: 1 } })
  assert.deepEqual([paired.tally.exchangeWhy.tried, paired.tally.exchangeWhy.out], [1, { noCard: 1 }], "a pair stood ready; the test content has no exchange card for it")
})

test("in a crowd the director looks closely at 8 bots at the most", () => {
  const crowd = Array.from({ length: 30 }, (_, index) => stand(`Guard${index}`, 102 + (index % 6), "Crusader"))
  const { did, started } = directing([stand("Knight", 101, "Knight"), ...crowd])
  assert.equal(started[0].kind, "solo")
  assert.equal(did.filter(line => line.startsWith("view bot_guard")).length, askersMost)
})

// ---- The stage, with the real observer and performer ----

test("the answer isn't said to a player who heard the card before this playing began: the exchange ends there", () => {
  const scene = (/** @type {boolean} */ withLead, source = card, late = true) => {
    const clock = handClock()
    const a = new FakeBot({ name: "Ann" }, "prontera", 100, 100)
    const b = new FakeBot({ name: "Ben", job: "Wizard" }, "prontera", 103, 100)
    const bots = [a, b]
    for (const bot of bots) bot.units.set(900001, { id: 900001, kind: 0, name: "Player", position: { x: 104, y: 104 } })
    const names = new Set(bots.map(bot => bot.plan.name))
    const observer = createObserver({ bots, humanMaps: new Set(["prontera"]), names })
    observer.wrapNew(text => text, () => {})
    const heard = createHeard()
    /** @type {import("../server/society/log.mjs").Line[]} */
    const noted = []
    const state = /** @type {any} */ ({ content: loaded, on: true, logging: true, hearing: 9, window: 3600000, playUnreviewed: true, struck: new Set(), exchangeShare: 0.25, names: {}, world: {}, siege: {} })
    const stage = createStage({ observer, performer: createPerformer({ actor: observer.actor, names, fault: () => {} }), state: () => state, heard, log: { note: line => noted.push(line) },
      playNow: clock.now, wallNow: clock.now, schedule: clock.schedule, hearingMargin: 2, holdLimit })
    const fill = { cast: { a: "Ann", b: "Ben" }, voices: { a: voices("plain"), b: voices("plain") } }
    const form = askedForm(source, /** @type {NonNullable<typeof source.asked>} */ (source.asked)[0])
    const script = /** @type {import("../server/society/script.mjs").Script} */ (scriptOf(form, { fill, random: () => 0, fits: () => true }))
    const started = stage.start({ kind: "exchange", card: form, moment: "exchange", map: "prontera", lead: withLead ? "who-first" : undefined, script, added: true,
      cast: { a: { username: a.plan.username, name: "Ann" }, b: { username: b.plan.username, name: "Ben" } } })
    assert.equal(started, true)
    if (!late) return { a, b, noted, tally: () => stage.tally(), heard, clock, script }
    // A second player, who heard this card alone ten minutes ago, walks into hearing after the lead-in.
    const walker = a.sees("Late", 101, 103)
    b.units.set(walker, a.units.get(walker))
    const lateKey = /** @type {any} */ (observer.stand(a.plan.username, clock.now(), 11)).listeners.find((/** @type {any} */ one) => one.name === "Late" || one.key.includes("Late")).key
    heard.record(lateKey, "test.front", clock.now() - 10 * 60000)
    clock.pass(answerWait * 1000)
    return { a, b, noted, tally: () => stage.tally(), heard, clock, script }
  }
  const asked = scene(true)
  assert.deepEqual([asked.b.spoken, asked.a.spoken], [["Who goes in first when a party hunts?"], []], "the lead-in was said, the reply was not")
  assert.deepEqual([asked.tally().exchanges.reasons, asked.tally().asked], [{ repeat: 1 }, { started: 1, finished: 0, cutOff: 1 }])
  assert.equal(asked.noted.at(-1)?.cut, "repeat")
  assert.deepEqual([asked.a.townTalkHold, asked.b.townTalkHold], [0, 0], "and both holds are lifted")
  // A written exchange behaves as it always did: whoever arrives mid-way overhears it.
  const written = scene(false)
  assert.deepEqual(written.a.spoken, ["The tank does. That would be me."])
  assert.deepEqual(written.tally().asked, { started: 0, finished: 0, cutOff: 0 })
  // A lead-in of two messages and a reply of two, through the stage: in order, the reply 2 seconds after the
  // lead-in's last message, both bots held for the whole of it and a moment more.
  const two = /** @type {import("../server/society/cards.mjs").Card} */ (check(fronted({ say: [["Who goes in first?", "I never know."]], reply: [["The tank does.", "That would be me."]] })).cards.get("test.front"))
  const both = scene(true, two, false)
  assert.deepEqual(both.script.steps.map(step => [step.who, step.beat, step.message, step.text]), [["b", 0, 0, "Who goes in first?"], ["b", 0, 1, "I never know."], ["a", 1, 0, "The tank does."], ["a", 1, 1, "That would be me."]])
  assert.equal(both.script.steps[2].at - both.script.steps[1].at, answerWait * 1000)
  for (const bot of [both.a, both.b]) assert.ok((bot.townTalkHold ?? 0) - Date.now() > both.script.length && (bot.townTalkHold ?? 0) - Date.now() <= holdLimit, "held for its length and a moment more, 12 seconds at most")
  both.clock.pass(both.script.length)
  assert.deepEqual([both.b.spoken, both.a.spoken, both.tally().asked], [["Who goes in first?", "I never know."], ["The tank does.", "That would be me."], { started: 1, finished: 1, cutOff: 0 }])
  assert.deepEqual(both.noted.filter(line => line.text).map(line => [line.name, line.beat, line.part, line.lead]), [["Ben", 0, 0, "who-first"], ["Ben", 0, 1, "who-first"], ["Ann", 1, 0, "who-first"], ["Ann", 1, 1, "who-first"]])
})

// ---- The whole layer ----

/** A content folder with the live fact sheets and tagged lines, and `cards`. @param {object[]} cards */
function contentWith(cards) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "bifrost-content-"))
  for (const name of ["towns.yaml", "upstream.yaml"]) writeFileSync(path.join(folder, name), readFileSync(path.join(contentDir, name)))
  writeFileSync(path.join(folder, "test.yaml"), stringify({ schema: 1, cards }))
  return folder
}

/**
 * A layer over a Knight sitting in Payon and a Wizard three cells off, with a player in sight of both.
 * @param {{ settings?: Record<string, unknown>, random?: () => number }} [options]
 */
async function town({ settings = {}, random = () => 0 } = {}) {
  const clock = handClock()
  const root = tempRoot()
  writeSettings(root, { townTalk: true, playUnreviewed: false, fixedGapSeconds: 15, exchangeShare: 0.25, askedShare: 1, ...settings })
  writeLocale(root)
  const a = new FakeBot({ name: "Knight", role: "sitter" }, "payon", 150, 100)
  a.sitting = true
  const b = new FakeBot({ name: "Mage", role: "wanderer", job: "Wizard" }, "payon", 153, 100)
  const bots = [a, b]
  for (const bot of bots) bot.units.set(900001, { id: 900001, kind: 0, name: "Player", position: { x: 152, y: 104 } })
  const layer = await start({ bots, humanMaps: new Set(["payon"]), names: new Set(bots.map(bot => bot.plan.name)), root, log: () => {},
    contentDir: contentWith([front, solo]), timers: false, wall: clock.now, schedule: clock.schedule, random })
  /** @param {number} ms */
  const pass = async ms => {
    for (let left = ms; left > 0; left -= paces.director) {
      clock.pass(Math.min(left, paces.director))
      await layer.run("bots")
      await layer.run("director")
    }
  }
  return { layer, clock, root, a, b, pass }
}
// The first roll of each moment picks solo over an exchange; every other roll is 0.
const soloFirst = () => {
  let calls = 0
  return () => (calls++ === 0 ? 0.9 : 0)
}

test("the layer: an asked moment plays held and facing, is in the feed and the stored record with its lead-in, and the card isn't heard again within the hour in either form", async () => {
  const { layer, root, a, b, pass } = await town({ random: () => 0.3 })
  assert.equal(layer.live().mode, "on")
  await layer.run("director")
  assert.deepEqual([b.spoken, a.spoken], [["Who goes in first when a party hunts?"], []], "the Wizard asks first")
  assert.ok((a.townTalkHold ?? 0) > Date.now() - 1 && (b.townTalkHold ?? 0) > 0, "both are held")
  assert.deepEqual([a.acts[0]?.[0], b.acts[0]?.[0]], ["turn", "turn"], "and turn to each other")
  await pass(answerWait * 1000)
  assert.deepEqual(a.spoken, ["The tank does. That would be me."], "the Knight answers with the reply written for that lead-in, not with the line it says alone")
  const live = layer.live()
  assert.deepEqual([live.director.askedCast, live.director.asked, live.director.exchanges.started], [1, { started: 1, finished: 1, cutOff: 0 }, 1])
  const feed = live.maps.payon.filter((/** @type {any} */ line) => line.card === "test.front")
  assert.deepEqual(feed.map((/** @type {any} */ line) => [line.name, line.moment, line.lead, line.beat, line.text, line.heard]), [
    ["Mage", "exchange", "who-first", 0, "Who goes in first when a party hunts?", 1], ["Knight", "exchange", "who-first", 1, "The tank does. That would be me.", 1],
  ])
  assert.ok(feed[0].why?.tier, "the first step says why the card was chosen")
  // Most of an hour of moments (a player who stands still for the whole hour stops being a listener): the Knight has
  // nothing else to say, and the card comes back in neither form.
  await pass(58 * 60000)
  assert.deepEqual([a.spoken.length, b.spoken.filter(line => /goes in first/.test(line)).length], [1, 1], "not alone, and not asked, within the window")
  await layer.run("record")
  const day = new Date(Date.UTC(2026, 11, 10, 12)).toISOString().slice(0, 10)
  const records = parseRecords(readFileSync(path.join(root, ".bifrost", "world", "society", "talk", "payon", `${day}.jsonl`), "utf8"))
  assert.deepEqual(records.filter(record => record.card === "test.front").map(record => [record.lead, record.beat, record.moment]), [["who-first", 0, "exchange"], ["who-first", 1, "exchange"]], "the stored record keeps the lead-in")
})

test("the layer: a card heard alone is not asked about within the hour either, and with asked moments off it is only ever said alone", async () => {
  const off = await town({ settings: { askedShare: 0 }, random: () => 0.3 })
  await off.layer.run("director")
  assert.deepEqual([off.a.spoken, off.b.spoken.filter(line => /goes in first/.test(line))], [["I go in first, and I like it that way."], []])
  // The same world with the share turned up after the line was heard alone: an hour passes and nobody asks.
  writeSettings(off.root, { townTalk: true, playUnreviewed: false, fixedGapSeconds: 15, exchangeShare: 0.25, askedShare: 1 })
  await off.layer.run("settings")
  await off.pass(58 * 60000)
  assert.deepEqual([off.a.spoken.length, off.b.spoken.filter(line => /goes in first/.test(line))], [1, []], "heard alone, so not asked within the window")
  assert.equal(off.layer.live().director.askedCast, 0)
  const none = await town({ settings: { exchangeShare: 0 }, random: soloFirst() })
  await none.layer.run("director")
  assert.deepEqual([none.a.spoken.length, none.b.spoken.filter(line => /goes in first/.test(line)).length], [1, 0], "no two-bot conversations: no asked moments")
})

// ---- The setting, and the written content ----

test("the asked share is a setting: half by default, from 0 to 1, and anything else gives the default", () => {
  assert.equal(settingsDefaults.askedShare, 0.5)
  assert.deepEqual([checkSettings({ askedShare: 0 }).settings.askedShare, checkSettings({ askedShare: 1 }).settings.askedShare, checkSettings({ askedShare: 0.2 }).problems], [0, 1, []])
  for (const bad of [-0.1, 1.5, "half", null]) {
    const checked = checkSettings({ askedShare: bad })
    assert.deepEqual([checked.settings.askedShare, checked.problems], [0.5, ["askedShare is a number from 0 to 1; using 0.5"]])
  }
})

test("castVisitors is a setting: on by default, true or false only, and anything else gives the default with a reason", () => {
  assert.equal(settingsDefaults.castVisitors, true)
  assert.deepEqual([checkSettings({ castVisitors: false }).settings.castVisitors, checkSettings({ castVisitors: true }).problems, checkSettings({}).settings.castVisitors], [false, [], true])
  for (const bad of ["yes", 1, 0, null, "false"]) {
    const checked = checkSettings({ castVisitors: bad })
    assert.deepEqual([checked.settings.castVisitors, checked.problems], [true, ["castVisitors is true or false; using true"]])
  }
})

test("the written content: a reviewed lead-in sits on a reviewed card, and no lead-in or reply is written on two cards", async () => {
  const content = await loadContent()
  assert.deepEqual(content.errors, [])
  const asked = [...content.cards.values()].filter(one => one.asked?.length)
  assert.ok(asked.length >= 3, "the samples carry lead-ins")
  /** @type {Map<string, string>} */
  const texts = new Map()
  /** @type {Map<string, string>} */
  const replies = new Map()
  for (const one of asked) for (const each of one.asked ?? []) {
    assert.ok(!each.reviewed || one.reviewed, `${one.id}.${each.id} is reviewed on a card that isn't`)
    for (const variant of each.beat.say) {
      const text = variant.map(message => message.text.toLowerCase()).join(" | ")
      assert.equal(texts.get(text), undefined, `"${text}" is the lead-in of ${texts.get(text)} and of ${one.id}.${each.id}: a lead-in belongs to one card, or it could be heard twice within the hour`)
      texts.set(text, `${one.id}.${each.id}`)
    }
    // A reply is short and written to its question ("I do.", "Good."), so the same words turn up easily on two
    // cards, and two card ids would let a player hear them twice within the hour. Within one card it can't happen.
    for (const variant of each.reply.say) {
      const text = variant.map(message => message.text.toLowerCase()).join(" | ")
      const other = replies.get(text)
      assert.ok(other === undefined || other === one.id, `the reply "${text}" is on ${other} and on ${one.id}: word one of them differently`)
      replies.set(text, one.id)
    }
  }
})

test("the listing: each lead-in with its replies, the voices that can't answer, and a class word nobody is pinned to, in a lead-in or a reply", async () => {
  const pinned = /** @type {import("../server/society/cards.mjs").Card} */ (check(fronted({
    say: ["We Wizards never go in first, and Knights know why.", { voices: ["cutting"], say: "You would go in first, {a}." }],
    reply: ["Knights do, and people like you stand behind a Priest.", { voices: ["blunt"], say: "I do." }],
  })).cards.get("test.front"))
  const flags = lintsOf(pinned, /** @type {NonNullable<typeof pinned.asked>} */ (pinned.asked)[0])
  assert.equal(flags.length, 2, "a jab at the other bot is not flagged: between two bots it is wanted")
  assert.match(flags[0], /^"Wizard" in the lead-in .*neither the card's speaker nor the asker is pinned to that class$/)
  assert.match(flags[1], /^"Priest" in the reply .*neither the card's speaker nor the asker is pinned to that class$/)
  const listed = pairsOf(loaded)[0]
  assert.deepEqual([listed.alone.length, listed.leads[0].says.map(one => one.voice), listed.leads[0].replies.map(one => one.voice), listed.leads[0].unanswering], [4, ["neutral", "shy"], ["plain", "neutral", "blunt"], []])
  assert.deepEqual(unanswering(/** @type {NonNullable<typeof bareCard.asked>} */ (bareCard.asked)[0]), [...newerVoices], "with no neutral reply, each of the ten newer voices is listed as never asked")
  // A reply for one leaning is that leaning's alone: the voice's other leanings are listed by id.
  const [first, ...others] = leanings.mean.map(leaning => `mean.${leaning.id}`)
  const gated = (/** @type {string[]} */ named, ordinary = true) => ({ ...firstLead, reply: { ...firstLead.reply, gate: { named: voices(...named), neutral: false, ordinary, slotted: false } } })
  assert.deepEqual(unanswering(gated([first])).filter(id => id.startsWith("mean")), others)
  assert.ok(!unanswering(gated(["mean"])).some(id => id.startsWith("mean")), "a reply for the voice covers all its leanings")
  assert.deepEqual(unanswering(gated(["blunt", "mean"], false)).slice(0, 3), ["plain", "verdict", "devoted"], "with no plain reply, the first seventeen voices without their own are named")
  assert.ok(!unanswering(gated(["blunt"], false)).includes("blunt"))
  // What the checker has looked at and let stand, by card and lead-in. A new flag in the content fails here until it is read.
  /** @type {Record<string, string[]>} */
  const looked = {}
  const content = await loadContent()
  for (const entry of pairsOf(content)) for (const each of entry.leads) assert.deepEqual(each.flags, looked[`${entry.card}.${each.id}`] ?? [], `${entry.card}.${each.id}`)
})

test("choosing a card does no work for lead-ins: choose.mjs never reads them", () => {
  const text = readFileSync(path.join(contentDir, "..", "choose.mjs"), "utf8")
  assert.ok(!/\.asked\b|asked\.mjs/.test(text), "choose.mjs reads a card's lead-ins")
})
