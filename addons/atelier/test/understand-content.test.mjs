// @ts-check
// Being understood (spec 02, phase 2a): the answer unit's content and its loader, the install readers, and card
// choice. The unit loads on its own, outside what Town talk reads, and a broken answer file refuses only itself; the
// schema refuses a digit outside a slot, an unknown slot, fact or value, a voice or leaning Town talk doesn't know,
// and install names outside slots (against the synthetic tables); every moment phase 2b plays has an ordinary and
// a neutral variant. Choosing prefers the bot's voice, skips cards heard within the window while another fits,
// and still answers when every fitting card was heard.
import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { installFixture } from "../scripts/understand-harness.mjs"
import { checkContent, contentDir, loadContent } from "../server/society/cards.mjs"
import { chooseAnswer, composeAnswer, fillVariant, splitMessage } from "../server/society/understand/answer.mjs"
import { checkUnderstandContent, intentIds, loadUnderstandContent, understandDir } from "../server/society/understand/content.mjs"
import { installNames, readInstallTables, tablesFrom } from "../server/society/understand/install.mjs"
import { checkAnswerCards, installNamesOutsideSlots, requiredMoments } from "../server/society/understand/schema.mjs"
import { buildTravelGraph } from "../../../server/bots/travel.mjs"
import { createRoutes } from "../server/society/understand/places.mjs"
import { lineLimit } from "../server/society/lines.mjs"
import { voices } from "../server/society/voices.mjs"

const unit = await loadUnderstandContent()
const tables = /** @type {import("../server/society/understand/content.mjs").Tables} */ (unit.tables)
const install = await readInstallTables(installFixture)
const names = installNames(install)
const { readFile } = await import("node:fs/promises")
const files = async () => {
  const list = ["words.yaml", "intents.yaml", "propernouns.yaml", "buffs.yaml", "places.yaml", ...readdirSync(path.join(understandDir, "answers")).map(name => `answers/${name}`)]
  return Promise.all(list.map(async name => ({ name, text: await readFile(path.join(understandDir, name), "utf8") })))
}

test("the unit loads clean: its tables, the eight intents, and an ordinary and a neutral variant for every moment phase 2b plays", () => {
  assert.deepEqual(unit.errors, [])
  assert.deepEqual(unit.coverage, [])
  assert.ok(unit.tables)
  assert.deepEqual(tables.intents.map(intent => intent.id).sort(), [...intentIds].sort())
  for (const moment of requiredMoments) {
    const variants = (unit.byMoment.get(moment) ?? []).flatMap(card => card.beats.flatMap(beat => beat.say))
    assert.ok(variants.some(variant => !variant.voices), `${moment}: an ordinary variant`)
    assert.ok(variants.some(variant => variant.neutral), `${moment}: a neutral variant, for the newer voices`)
  }
  // The host approved every any-voice card that plays (2026-12-12); retired ones keep their lines with a reason,
  // unreviewed. The gear answers in the voices wait for the host, so they play only where unchecked cards may.
  // Atelier's greeting cards (2026-12-18) wait for the host's reading; the one that only says his own line is reviewed.
  const awaiting = new Set(["answer.greeting.plain.1", "answer.greeting.again.plain.1"])
  for (const card of unit.cards.values()) assert.equal(card.reviewed, !card.retired && !awaiting.has(card.id), card.id)
  assert.ok([...unit.cards.values()].some(card => card.retired))
  for (const card of unit.cards.values()) if (card.retired) assert.ok(!unit.byMoment.get(card.moment)?.includes(card), card.id)
})

test("Town talk never reads the unit: its loader reads its content folder flat, and the unit lives in a folder of its own", async () => {
  const talk = await loadContent(contentDir)
  assert.deepEqual(talk.refused, [])
  assert.ok(![...talk.cards.keys()].some(id => id.startsWith("answer.")))
  assert.ok(understandDir.replace(/\\/g, "/").includes("/content/understand/"))
  // An answer file dropped by mistake beside Town talk's files is refused there on its own, and refuses nothing else.
  const answers = await readFile(path.join(understandDir, "answers", "replies.yaml"), "utf8")
  const towns = await readFile(path.join(contentDir, "towns.yaml"), "utf8")
  const checked = checkContent([{ name: "towns.yaml", text: towns }, { name: "stray.yaml", text: answers }])
  assert.deepEqual(checked.refused, ["stray.yaml"])
})

test("a broken answer file refuses only itself; a broken table refuses the tables", async () => {
  const good = await files()
  const brokenAnswer = checkUnderstandContent([...good, { name: "answers/zz-broken.yaml", text: "schema: 1\ncards:\n  - id: Bad Id\n" }])
  assert.deepEqual(brokenAnswer.refused, ["answers/zz-broken.yaml"])
  assert.ok(brokenAnswer.tables)
  assert.equal(brokenAnswer.cards.size, unit.cards.size)
  const brokenTable = checkUnderstandContent(good.map(file => (file.name === "intents.yaml" ? { ...file, text: "schema: 1\nintents: [1]\n" } : file)))
  assert.equal(brokenTable.tables, undefined)
  assert.equal(brokenTable.cards.size, unit.cards.size, "answers stay loaded; the caller keeps the last good tables")
})

/** @param {unknown[]} cards @param {ReadonlySet<string>} [voices] */
const problems = (cards, voices) => {
  /** @type {string[]} */
  const found = []
  checkAnswerCards(cards, "test.yaml", { voices }, (where, message) => found.push(`${where}: ${message}`))
  return found
}
const card = (/** @type {Record<string, unknown>} */ change) => ({
  id: "answer.test.1", tier: "answer", moment: "answer.level", reviewed: false, cast: { a: {} }, needs: {},
  beats: [{ who: "a", say: ["I'm a level {level} {job}."] }], ...change,
})

test("the schema: digits only through slots, known slots, facts and values, voices once named, plain ASCII, the chat limit", () => {
  assert.deepEqual(problems([card({})]), [])
  assert.match(problems([card({ beats: [{ who: "a", say: ["I'm level 92."] }] })]).join(), /digit outside a slot/)
  assert.match(problems([card({ beats: [{ who: "a", say: ["I'm {lvl}."] }] })]).join(), /unknown slot \{lvl\}/)
  assert.match(problems([card({ needs: { "ask.what": { any: ["height"] } } })]).join(), /unknown value/)
  assert.match(problems([card({ needs: { "speaker.mood": true } })]).join(), /unknown fact/)
  assert.match(problems([card({ voice: "plain" })]).join(), /unknown key voice/, "voices are named per variant, as Town talk's are")
  assert.deepEqual(problems([card({ beats: [{ who: "a", say: [{ voices: ["plain", "direct.bare-reason"], say: "Level {level}." }, { neutral: true, say: "I'm a level {level} {job}." }] }] })]), [])
  assert.match(problems([card({ beats: [{ who: "a", say: [{ voices: ["chirpy"], say: "Level {level}." }] }] })]).join(), /unknown voice or leaning chirpy/)
  assert.match(problems([card({ beats: [{ who: "a", say: [{ say: "Level {level}." }] }] })]).join(), /names its voices, or says neutral/)
  assert.match(problems([card({ beats: [{ who: "a", say: ["Café time."] }] })]).join(), /plain ASCII/)
  assert.match(problems([card({ beats: [{ who: "a", say: ["x".repeat(lineLimit + 1)] }] })]).join(), /runs to/)
  assert.match(problems([card({ moment: "notice.level" })]).join(), /answer\.\* moment/)
  assert.match(problems([card({ requires: {} })]).join(), /reserved/)
  assert.match(problems([card({ beats: [{ who: "a", say: ["Hi."], emote: "wave" }] })]).join(), /unknown emote/)
})

test("no install name outside a slot: the unit's cards are clean against the synthetic tables, and a card that names one is caught", () => {
  const allNames = [...install.items.values()].map(item => item.name).concat([...install.skills.values()], [...install.jobs.values()], [...install.monsters.values()], [...install.maps.values()])
  assert.deepEqual(installNamesOutsideSlots([...unit.cards.values()], allNames), [])
  const bad = checkAnswerCards([card({ beats: [{ who: "a", say: ["I'd ask a Priest about Blessing."] }] })], "test.yaml", {}, () => {})
  const found = installNamesOutsideSlots(bad, allNames)
  assert.equal(found.length, 1)
  assert.match(found[0].message, /names (Priest|Blessing)/)
})

test("the install readers: skill, job and item names, cards marked, monsters from both tables, and nothing when files are missing", async () => {
  assert.equal(names.skill(34), "Blessing")
  assert.equal(names.job(4009), "High Priest")
  assert.equal(names.item(1171), "Zweihander")
  assert.equal(names.isCard(4140), true)
  assert.equal(names.isCard(1171), false)
  assert.equal(names.monster(1023), "Orc Warrior")
  assert.equal(names.monster(1150), "Moonlight Flower")
  assert.equal(names.map("prontera"), "Prontera")
  const empty = await readInstallTables(path.join(installFixture, "missing"))
  assert.equal(empty.items.size + empty.skills.size + empty.jobs.size + empty.maps.size, 0)
  assert.equal(tablesFrom({ skills: { x: { name: "Bad" }, 5: { name: "" } } }).skills.size, 0)
})

test("splitting a long line at sentence ends, into at most three messages", () => {
  const long = `${"a".repeat(100)}. ${"b".repeat(100)}.`
  assert.deepEqual(splitMessage(long), [`${"a".repeat(100)}.`, `${"b".repeat(100)}.`])
  assert.equal(splitMessage("x".repeat(lineLimit + 5)), undefined)
  const [checked] = checkAnswerCards([card({ beats: [{ who: "a", say: [["{gear.weapon}. {gear.weapon}.", "{gear.weapon}. {gear.weapon}."]] }] })], "t", {}, () => {})
  const weapon = `${"w".repeat(100)}`
  assert.equal(fillVariant(checked.beats[0].say[0], { "gear.weapon": weapon }), undefined, "four messages after splitting is too many")
})

/** @param {Partial<import("../server/society/understand/answer.mjs").Ask>} change */
const ask = change => ({ moment: "answer.level", facts: { "ask.what": "level" }, slots: { level: "92", job: "Knight" }, listener: "Tester", now: 100000, window: 60000, playUnreviewed: true, random: () => 0, ...change })

test("choosing: unchecked cards only where allowed, the bot's voice first, then the most needs, then fresh ones, and always an answer", () => {
  assert.ok(chooseAnswer(unit.byMoment, ask({ playUnreviewed: false })), "the host approved the cards, so they play everywhere")
  const unread = new Map([...unit.byMoment].map(([moment, cards]) => [moment, cards.map(card => ({ ...card, reviewed: false }))]))
  assert.equal(chooseAnswer(unread, ask({ playUnreviewed: false })), undefined, "a card the host hasn't read plays only where unchecked cards may")
  const any = chooseAnswer(unit.byMoment, ask({}))
  assert.ok(any && /level 92 Knight/.test(any.messages[0]))
  // A card with variants in the bot's own voice is preferred, and says them; another voice gets the ordinary ones.
  const voiced = checkAnswerCards([card({ id: "answer.level.voiced.1", beats: [{ who: "a", say: [{ voices: ["plain"], say: "Level {level}, and I'm a {job}." }, "I'm a {job}, level {level}."] }] })], "v", undefined, () => {})
  const withVoice = new Map(unit.byMoment)
  withVoice.set("answer.level", [...(unit.byMoment.get("answer.level") ?? []), ...voiced])
  const own = chooseAnswer(withVoice, ask({ voices: new Set(["plain"]) }))
  assert.equal(own?.card.id, "answer.level.voiced.1")
  assert.deepEqual(own?.messages, ["Level 92, and I'm a Knight."])
  assert.notEqual(chooseAnswer(withVoice, ask({ voices: new Set(["gentle"]), random: () => 0.99 }))?.messages[0], "Level 92, and I'm a Knight.")
  // A newer voice says only neutral variants (Town talk's rule): every answer.level card it can say is neutral.
  for (let pick = 0; pick < 1; pick += 0.1) {
    const cold = chooseAnswer(unit.byMoment, ask({ voices: new Set(["cold-certain", "cold-certain.one-sentence"]), random: () => pick }))
    if (!cold) throw new assert.AssertionError({ message: "a newer voice has no answer" })
    const variants = cold.card.beats[0].say.filter(variant => variant.neutral).map(variant => variant.map(message => message.text.replace("{level}", "92").replace("{job}", "Knight")).join(" | "))
    assert.ok(variants.includes(cold.messages.join(" | ")), cold.messages.join(" | "))
  }
  // Two cards that fit alike: one heard within the window is skipped while the other fits, whatever the random
  // pick; when both were heard, the one heard longest ago is said.
  const pair = checkAnswerCards([
    card({ id: "answer.level.one.1", beats: [{ who: "a", say: ["One {level}."] }] }),
    card({ id: "answer.level.two.1", beats: [{ who: "a", say: ["Two {level}."] }] }),
  ], "pair", {}, () => {})
  const twoCards = new Map([["answer.level", pair]])
  const heardOne = { heardAt: (/** @type {string} */ _, /** @type {string} */ id) => (id === "answer.level.one.1" ? 90000 : undefined) }
  for (const pick of [0, 0.5, 0.99]) assert.equal(chooseAnswer(twoCards, ask({ heard: heardOne, random: () => pick }))?.card.id, "answer.level.two.1")
  const heardBoth = { heardAt: (/** @type {string} */ _, /** @type {string} */ id) => (id === "answer.level.one.1" ? 90000 : 50000) }
  assert.equal(chooseAnswer(twoCards, ask({ heard: heardBoth }))?.card.id, "answer.level.two.1")
  const heardLong = { heardAt: () => 10000 }
  assert.ok(chooseAnswer(twoCards, ask({ heard: heardLong })), "heard before the window: fresh again")
})

/** @returns {import("../server/society/understand/answer.mjs").Scene} */
const scene = () => ({
  asker: { name: "Tester", cell: { x: 150, y: 180 } },
  self: {
    map: "prontera", position: { x: 156, y: 190 }, level: 92, jobId: 8, jobLevel: 50,
    equipped: [{ id: 1631, refine: 9, location: 2, cards: [4035] }], skills: new Map([[34, 10], [73, 10]]),
    party: {}, going: { map: "prontera", errand: { kind: "town", step: "shop" } },
  },
  roster: new Set(["Mira"]), names, tables, towns: new Set(Object.keys(tables.places.towns)), size: { width: 312, height: 392 },
})
/** @param {Partial<import("../server/society/understand/match.mjs").Understood>} change @returns {import("../server/society/understand/match.mjs").Understood} */
const reading = change => ({ understood: true, intent: "level", ask: undefined, follow: false, buffs: [], place: undefined, from: undefined, refine: false, addressedTo: "Mira", you: true, crowd: false, ...change })

test("composing: each intent's moment, facts and slots from the bot's state, and nothing when a fact isn't in yet", () => {
  assert.equal(composeAnswer(reading({ intent: "gear", ask: "weapon" }), scene())?.slots["gear.weapon"], "a +9 Holy Stick with a Hydra Card in it")
  const noInventory = scene()
  noInventory.self.equipped = undefined
  assert.equal(composeAnswer(reading({ intent: "gear" }), noInventory), undefined)
  assert.equal(composeAnswer(reading({ intent: "buff", buffs: ["blessing"] }), scene()), undefined, "a buff request is his code's: his bots cast it (spec 02 rule 3)")
  assert.deepEqual(composeAnswer(reading({ intent: "hasBuff", buffs: ["kyrie"] }), scene())?.facts["hasBuff.has"], true)
  assert.deepEqual(composeAnswer(reading({ intent: "hasBuff", buffs: ["assumptio"] }), scene())?.facts["hasBuff.has"], false)
  const hired = scene()
  hired.self.party = { companion: { owner: { accountId: 5, name: "Owner" } } }
  assert.equal(composeAnswer(reading({ intent: "going", ask: "here" }), hired)?.moment, "answer.withSomeone")
  assert.equal(composeAnswer(reading({ intent: "party" }), hired)?.moment, "answer.party.hired")
  assert.equal(composeAnswer(reading({ intent: "party", follow: true }), scene())?.moment, "answer.party.follow")
  assert.equal(composeAnswer(reading({ intent: "where", place: "warper" }), scene())?.moment, "answer.unknown", "a Warper nobody saw")
  assert.equal(composeAnswer(reading({ intent: "bot", ask: "human" }), scene())?.facts["ask.polarity"], "human")
  const here = composeAnswer(reading({ intent: "going", ask: "here" }), scene())
  assert.equal(here?.slots["here.town"], "Prontera")
  // Every intent but a buff request, which is left to his code before it is composed.
  for (const intent of intentIds.filter(id => id !== "buff")) {
    const composed = composeAnswer(reading({ intent, ask: intent === "going" ? "going" : undefined, place: intent === "where" ? "kafra" : undefined, buffs: intent.endsWith("uff") ? ["blessing"] : [] }), scene())
    assert.ok(composed, intent)
    assert.ok(chooseAnswer(unit.byMoment, ask({ ...composed })), `${intent}: a line`)
  }
})

test("a route asked from another town says from there, never from here", () => {
  const routed = scene()
  routed.self.map = "payon"
  routed.routes = createRoutes(buildTravelGraph({}), names)
  const composed = composeAnswer(reading({ intent: "where", place: "town:geffen", from: "town:prontera" }), routed)
  if (!composed) throw new assert.AssertionError({ message: "no answer composed" })
  assert.equal(composed.facts["route.fromHere"], false)
  const said = chooseAnswer(unit.byMoment, ask({ ...composed }))?.messages.join(" ") ?? ""
  assert.ok(said && !/\bhere\b/i.test(said), said)
  assert.match(said, /From there/)
})

test("the gear answers in the voices: every voice has a line on every card, and each card stands beside an any-voice card with the same needs", () => {
  const needsOf = (/** @type {import("../server/society/understand/schema.mjs").AnswerCard} */ card) => JSON.stringify(card.needs)
  const playing = [...unit.cards.values()].filter(card => !card.retired)
  const voiced = playing.filter(card => card.file === "answers/gear-voices.yaml")
  assert.ok(voiced.length >= 20, `${voiced.length} cards`)
  for (const card of voiced) {
    const say = card.beats[0].say
    assert.ok(say.every(variant => variant.voices?.length === 1), `${card.id}: each line belongs to one voice`)
    assert.deepEqual([...new Set(say.map(variant => variant.voices?.[0]))], [...voices], `${card.id}: a line or more for each voice, in the skill's order`)
    const beside = playing.filter(other => other.file !== card.file && other.moment === card.moment && needsOf(other) === needsOf(card))
    assert.equal(beside.length, 1, `${card.id}: the card a bot falls back to when its own line doesn't fit`)
    const filled = say.map(variant => variant.map(message => message.text).join(" "))
    assert.equal(new Set(filled).size, filled.length, `${card.id}: no two voices say the same`)
  }
})

test("a bot says its own voice's line, and the any-voice line where the voices are not reviewed yet or its line is too long", () => {
  const composed = composeAnswer(reading({ intent: "gear", ask: "weapon" }), scene())
  if (!composed) throw new assert.AssertionError({ message: "no answer composed" })
  for (const voice of voices) {
    const own = chooseAnswer(unit.byMoment, ask({ ...composed, voices: new Set([voice]) }))
    assert.equal(own?.card.id, "answer.gear.weapon.voices.1", voice)
    assert.match(own?.messages.join(" ") ?? "", /a \+9 Holy Stick with a Hydra Card in it/, voice)
    const unread = unit.cards.get("answer.gear.weapon.voices.1")?.reviewed === false
    if (unread) assert.equal(chooseAnswer(unit.byMoment, ask({ ...composed, voices: new Set([voice]), playUnreviewed: false }))?.card.id, "answer.gear.weapon.plain.1", voice)
  }
  // The proud line names the weapon inside a long sentence, so a very long name does not fit it; "It's ..." still does.
  const long = { ...composed, slots: { ...composed.slots, "gear.weapon": `a ${"Very Long Name ".repeat(10)}Stick` } }
  assert.equal(chooseAnswer(unit.byMoment, ask({ ...long, voices: new Set(["proud"]) }))?.card.id, "answer.gear.weapon.plain.1")
})

test("asked about its head, a bot in a costume names the costume and then its real headgear", () => {
  const dressed = scene()
  dressed.self.equipped = [{ id: 1631, refine: 9, location: 2, cards: [4035] }, { id: 2234, refine: 0, location: 256, cards: [] }, { id: 32101, refine: 0, location: 1024, cards: [] }]
  for (const part of ["headgear", "costume"]) {
    const composed = composeAnswer(reading({ intent: "gear", ask: part }), dressed)
    if (!composed) throw new assert.AssertionError({ message: "no answer composed" })
    const said = chooseAnswer(unit.byMoment, ask({ ...composed }))
    assert.equal(said?.card.id, "answer.gear.costume.1", part)
    assert.match(said?.messages.join(" ") ?? "", /a Bunny Band.*a Tiara/)
  }
  const plain = composeAnswer(reading({ intent: "gear", ask: "costume" }), scene())
  if (!plain) throw new assert.AssertionError({ message: "no answer composed" })
  assert.equal(chooseAnswer(unit.byMoment, ask({ ...plain }))?.card.id, "answer.gear.costume.none.1")
})

test("asked about one position of its head, a bot names only what is there, and says so when nothing is", () => {
  const dressed = scene()
  dressed.self.equipped = [{ id: 1631, refine: 9, location: 2, cards: [4035] }, { id: 2234, refine: 4, location: 256, cards: [] }, { id: 32101, refine: 0, location: 1024, cards: [] }, { id: 32173, refine: 0, location: 2048, cards: [] }]
  const said = (/** @type {string} */ part) => {
    const composed = composeAnswer(reading({ intent: "gear", ask: part }), dressed)
    if (!composed) throw new assert.AssertionError({ message: `no answer composed for ${part}` })
    return chooseAnswer(unit.byMoment, ask({ ...composed }))?.messages.join(" ") ?? ""
  }
  assert.match(said("upper"), /a costume: a Bunny Band\. .*real (headgear|one) in that spot is a \+4 Tiara/)
  assert.match(said("middle"), /a costume: Glasses/)
  assert.doesNotMatch(said("middle"), /Tiara|Bunny/)
  assert.match(said("lower"), /anything around my mouth/)
  assert.match(said("face"), /Glasses/)
  // Costume Glasses over the eyes and a real mask showing at the mouth: never "it's all costume".
  dressed.self.equipped = [{ id: 32173, refine: 0, location: 2048, cards: [] }, { id: 2276, refine: 0, location: 1, cards: [] }]
  assert.match(said("face"), /mix\. The costume is Glasses, and (the|my) real headgear is Angled Glasses/)
  assert.match(said("lower"), /Angled Glasses/)
  // The whole head and the whole outfit say which is which too (the test world's Cassia: costume over her upper and
  // lower headgear, real Sunglasses in plain sight), never "it's just a costume".
  dressed.self.equipped = [{ id: 1631, refine: 9, location: 2, cards: [4035] }, { id: 2376, refine: 0, location: 16, cards: [] }, { id: 2234, refine: 0, location: 256, cards: [] }, { id: 32101, refine: 0, location: 1024, cards: [] }, { id: 2276, refine: 0, location: 512, cards: [] }]
  for (const part of ["headgear", "costume", "all"]) {
    const line = said(part)
    assert.match(line, /mix\. The costume is a Bunny Band, and (the|my) real headgear is Angled Glasses/, part)
    assert.doesNotMatch(line, /just costume/, part)
  }
})

test("a job change place in town is measured from the player asking in public, and from the bot otherwise", () => {
  const inPublic = composeAnswer(reading({ intent: "where", place: "job:knight" }), scene())
  if (!inPublic) throw new assert.AssertionError({ message: "no answer composed" })
  assert.equal(inPublic.facts["place.fromPlayer"], true)
  assert.match(chooseAnswer(unit.byMoment, ask({ ...inPublic }))?.messages.join(" ") ?? "", /of you,/)
  const whispered = scene()
  whispered.asker = { name: "Tester", cell: undefined }
  const fromBot = composeAnswer(reading({ intent: "where", place: "job:knight" }), whispered)
  if (!fromBot) throw new assert.AssertionError({ message: "no answer composed" })
  assert.match(chooseAnswer(unit.byMoment, ask({ ...fromBot }))?.messages.join(" ") ?? "", /of here,/)
})

test("asked for buffs it lacks, it names those, and never says it has none when it has others", () => {
  const asked = composeAnswer(reading({ intent: "hasBuff", buffs: ["assumptio", "gloria"] }), scene())
  assert.ok(asked)
  const said = chooseAnswer(unit.byMoment, ask({ ...asked }))?.messages.join(" ") ?? ""
  assert.match(said, /Assumptio or Gloria/)
  assert.doesNotMatch(said, /any buffs/)
  const some = composeAnswer(reading({ intent: "hasBuff", buffs: ["blessing", "gloria"] }), scene())
  assert.ok(some)
  assert.match(chooseAnswer(unit.byMoment, ask({ ...some }))?.messages.join(" ") ?? "", /I have Blessing. I don.t have Gloria, though./)
})

test("greetings, review 6: a line that writes out an install name is left out, and the rest of its card plays", async () => {
  const { installNamePattern, withoutNamedLines } = await import("../server/society/understand/schema.mjs")
  const message = (/** @type {string} */ text) => ({ text, parts: [{ text }], longest: text.length })
  const variant = (/** @type {string} */ text, /** @type {string[]} */ voices) => Object.assign([message(text)], { voices })
  const card = { id: "answer.greeting.test.1", file: "test.yaml", tier: "answer", moment: "answer.greeting", reviewed: true, needs: [], slots: new Set(),
    beats: [{ who: "a", say: [variant("Hello. Talk business or move along.", ["mercenary"]), variant("Hello, talk business or move along.", ["mercenary"]), variant("Hi.", ["plain"])] }] }
  const kept = withoutNamedLines(/** @type {any} */ (card), installNamePattern(["Talk", "Zweihander"]))
  assert.deepEqual(kept?.beats[0].say.map(v => v[0].text), ["Hello, talk business or move along.", "Hi."])
  const none = { ...card, beats: [{ who: "a", say: [variant("Talk.", ["plain"])] }] }
  assert.equal(withoutNamedLines(/** @type {any} */ (none), installNamePattern(["Talk"])), undefined, "a card with no line left isn't played")
  assert.equal(withoutNamedLines(/** @type {any} */ (card), undefined), card)
})

