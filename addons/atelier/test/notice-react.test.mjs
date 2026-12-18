// @ts-check
// Atelier (spec 02, "Being noticed", phase 2f): the rules of noticing (addons/atelier/server/society/notice/react.mjs),
// its limits (limits.mjs) and its content (notice/content.mjs). Each test fails on a wrong version of its rule: a
// thanks for a cast that didn't work or came from a bot, Kyrie's caster taken from its effect, a mount counted as an
// advancement, an emote taken as aimed at a bot it doesn't face, an emote given back that his performer refuses.
import assert from "node:assert/strict"
import test from "node:test"
import { emotes, skills } from "../../../server/bots/builds.mjs"
import { checkNoticeContent, loadNoticeContent } from "../server/society/notice/content.mjs"
import { caps, createLimits } from "../server/society/notice/limits.mjs"
import {
  aimedAt, castSlack, casterOf, emoteReply, isAdvance, isFightMap, kyrieSkill, mutedEmote, readAdvances, readEmoteTable, thankedSkills, thanksFor,
} from "../server/society/notice/react.mjs"
import { fillVariant } from "../server/society/understand/answer.mjs"
import { checkAnswerLine, installNamesOutsideSlots, noticeMoments } from "../server/society/understand/schema.mjs"

/** @typedef {import("../server/society/observe.mjs").Noticed} Noticed */
/** @typedef {import("../server/society/observe.mjs").SeenUnit} SeenUnit */

/** A player a bot sees. @param {Partial<SeenUnit>} [over] @returns {SeenUnit} */
const player = (over = {}) => ({ id: 2000001, kind: 0, name: "Ann", at: { x: 100, y: 100 }, facing: 0, job: 0, party: false, bot: false, ...over })
const noticer = { username: "bot_brynn", name: "Brynn", accountId: 150001, map: "prontera", at: { x: 100, y: 102 }, busy: false, fighting: false, casting: false, walking: false }
/** A skill effect on the bot. @param {Partial<Noticed>} [over] @returns {Noticed} */
const effect = (over = {}) => ({ type: "skillEffect", at: 1000000, noticer, unit: player(), skill: skills.blessing, amount: 10, ok: true, self: false, ...over })

test("the skills thanked are his buffs any player may cast on anyone: none of the party skills or songs", () => {
  for (const id of [skills.heal, skills.blessing, skills.agility, skills.assumptio, skills.kyrie, skills.impositio, skills.suffragium]) assert.ok(thankedSkills.has(id), `skill ${id}`)
  for (const id of [skills.magnificat, skills.gloria, skills.angelus, skills.windWalk, skills.poemOfBragi]) assert.ok(!thankedSkills.has(id), `skill ${id} reaches only a party or a square`)
  assert.equal(kyrieSkill, skills.kyrie)
})

test("a buff is thanked when a player cast it and it worked; a recast that starts no new status is thanked too", () => {
  const thanks = thanksFor(effect(), undefined)
  assert.equal(thanks?.player.name, "Ann")
  assert.equal(thanks?.name, "Blessing")
  assert.equal(thanks?.heal, false)
  assert.equal(thanksFor(effect({ ok: false }), undefined), undefined, "a cast that didn't work")
  assert.equal(thanksFor(effect({ skill: skills.magnificat }), undefined), undefined, "a party skill")
  assert.equal(thanksFor(effect({ unit: player({ bot: true }) }), undefined), undefined, "a roster bot's cast")
  assert.equal(thanksFor(effect({ unit: player({ kind: 5 }) }), undefined), undefined, "a monster's")
  assert.equal(thanksFor(effect({ unit: player({ party: true }) }), undefined), undefined, "a party member's: On the road's")
  assert.equal(thanksFor(effect({ unit: player({ name: "" }) }), undefined), undefined, "a player whose name isn't known")
  assert.equal(thanksFor(effect({ unit: undefined }), undefined), undefined, "a caster out of sight")
  assert.equal(thanksFor({ ...effect(), type: "cast" }, undefined), undefined, "only an effect")
  // The thanks are for the cast: the server sends `ok` for a recast at the same level though no new status comes.
  assert.ok(thanksFor(effect({ at: 2000000 }), undefined))
})

test("a heal is thanked only with an amount above 0", () => {
  assert.equal(thanksFor(effect({ skill: skills.heal, amount: 0 }), undefined), undefined, "a Heal under Berserk shows 0")
  const thanks = thanksFor(effect({ skill: skills.heal, amount: 1200 }), undefined)
  assert.equal(thanks?.heal, true)
})

test("Kyrie Eleison names the bot as its own caster, so its caster is the player of the cast packet before it", () => {
  const own = effect({ skill: skills.kyrie, self: true, unit: undefined, at: 1003000 })
  const cast = { unit: player({ name: "Kyrie Ann" }), at: 1000000, duration: 2000 }
  assert.equal(thanksFor(own, undefined), undefined, "no cast seen: no caster, no thanks")
  assert.equal(thanksFor(own, cast)?.player.name, "Kyrie Ann")
  assert.equal(casterOf({ ...own, at: cast.at + cast.duration + castSlack + 1 }, cast), undefined, "a cast too long before")
  assert.equal(casterOf({ ...own, at: cast.at - 1 }, cast), undefined, "a cast after the effect")
  assert.equal(casterOf({ ...own, skill: skills.blessing }, { ...cast }), undefined, "only Kyrie names the bot as its caster")
  assert.equal(casterOf(own, { ...cast, unit: player({ bot: true }) }), undefined, "a roster bot's Kyrie")
  assert.equal(casterOf(effect({ unit: player({ name: "Real" }) }), cast)?.name, "Real", "an effect that names its caster ignores the cast")
  // The lead's review of 2f, item 5: the bot's own cast is never a player's.
  assert.equal(casterOf(own, { ...cast, unit: player({ id: noticer.accountId, name: "Brynn" }) }), undefined, "the bot's own Kyrie")
})

test("the allow-list of advancements: the job tree counts, and mounts and outfits never do", async () => {
  const unit = await loadNoticeContent()
  const table = /** @type {NonNullable<typeof unit.tables>} */ (unit.tables).advances
  const yes = [[0, 1], [0, 4], [0, 23], [0, 4046], [1, 7], [1, 14], [3, 19], [3, 20], [7, 4001], [13, 4001], [21, 4001], [4001, 4002], [4002, 4008], [4002, 4015], [4005, 4009], [4023, 4024], [4024, 4030], [4046, 4047], [4046, 4049]]
  for (const [from, to] of yes) assert.ok(isAdvance(from, to, table), `${from} to ${to}`)
  // A Knight, Crusader, Lord Knight, Paladin, Baby Knight or Baby Crusader on a Peco, and a Star Gladiator's union.
  const mounts = [[7, 13], [14, 21], [4008, 4014], [4015, 4022], [4030, 4036], [4037, 4044], [4047, 4048]]
  for (const [on, off] of mounts) {
    assert.ok(!isAdvance(on, off, table), `${on} mounting`)
    assert.ok(!isAdvance(off, on, table), `${off} getting down`)
  }
  // The wedding, Christmas, summer, Hanbok, Oktoberfest and second summer outfits, on and off.
  for (const outfit of [22, 26, 27, 28, 29, 30]) for (const job of [0, 1, 7, 4008]) {
    assert.ok(!isAdvance(job, outfit, table), `${job} into outfit ${outfit}`)
    assert.ok(!isAdvance(outfit, job, table), `outfit ${outfit} back to ${job}`)
  }
  assert.ok(!isAdvance(0, 9, table), "a Novice made a Wizard by a command is not an advancement")
  assert.ok(!isAdvance(7, 7, table) && !isAdvance(undefined, 7, table), "no change, or no known class before")
  assert.deepEqual(readAdvances([{ from: 1, to: [] }, { from: "x", to: [7] }]).problems.length, 2)
})

test("an emote is aimed at a bot only from within 3 cells, facing it, with nobody nearer in that direction", () => {
  // Facing 0 is north (y up), as his facingDirection counts it; the bot stands two cells north.
  const ann = player({ at: { x: 100, y: 100 }, facing: 0 })
  const bot = { x: 100, y: 102 }
  assert.ok(aimedAt(ann, bot, []))
  assert.ok(aimedAt({ ...ann, facing: 1 }, bot, []), "one step either side, as his Back Stab reads a facing")
  assert.ok(aimedAt({ ...ann, facing: 7 }, bot, []))
  assert.ok(!aimedAt({ ...ann, facing: 2 }, bot, []), "two steps off")
  assert.ok(!aimedAt({ ...ann, facing: 4 }, bot, []), "facing away")
  assert.ok(!aimedAt({ ...ann, facing: undefined }, bot, []), "a facing nobody knows")
  assert.ok(!aimedAt(ann, { x: 100, y: 104 }, []), "4 cells away")
  assert.ok(!aimedAt(ann, bot, [{ x: 100, y: 101 }]), "someone nearer in that direction")
  assert.ok(aimedAt(ann, bot, [{ x: 98, y: 98 }, { x: 100, y: 102 }, { x: 100, y: 100 }]), "someone nearer behind, the bot's own cell, and the player's own")
  assert.ok(!aimedAt(ann, { x: 100, y: 100 }, []), "standing on the same cell")
})

test("the table of emotes given back: every emote is his, the muted mark is never answered, and a heart gets no line", async () => {
  const unit = await loadNoticeContent()
  const table = /** @type {NonNullable<typeof unit.tables>} */ (unit.tables).emotes
  for (const row of table.values()) if (row.back) assert.ok(Object.hasOwn(emotes, row.back), `${row.id} gives back ${row.back}`)
  assert.equal(emoteReply(18, table)?.back, "smile", "/heh")
  assert.equal(emoteReply(15, table)?.line, "thanks", "/thx is answered with a line")
  assert.equal(emoteReply(7, table)?.line, "anger", "/ag")
  assert.equal(emoteReply(3, table)?.line, undefined, "/lv: an emote back, never a line")
  assert.equal(emoteReply(29, table)?.back, "question", "/gg is a giggle, not good game")
  assert.equal(emoteReply(mutedEmote, new Map([[mutedEmote, { id: mutedEmote, back: "smile" }]])), undefined, "34 is never answered, whatever the table says")
  assert.equal(emoteReply(undefined, table), undefined)
  const problems = readEmoteTable([{ id: 34, back: "smile" }, { id: 40, back: "grin" }, { id: 41 }, { id: 42, line: "joy" }, { id: 18, back: "smile" }, { id: 18, back: "smile" }]).problems
  assert.ok(problems.some(problem => /34/.test(problem)), "the muted mark")
  assert.ok(problems.some(problem => /unknown emote grin/.test(problem)), "a name his performer refuses")
  assert.ok(problems.some(problem => /gives back an emote, a line, or both/.test(problem)))
  assert.ok(problems.some(problem => /line is thanks or anger/.test(problem)))
  assert.ok(problems.some(problem => /listed twice/.test(problem)))
})

test("the reaction cards load clean, cover every 2f moment for both kinds of voice, and only the voice sets the host approved are reviewed", async () => {
  const unit = await loadNoticeContent()
  assert.deepEqual(unit.errors, [])
  assert.deepEqual(unit.coverage, [])
  for (const moment of noticeMoments) assert.ok((unit.byMoment.get(moment) ?? []).length, moment)
  assert.ok([...unit.cards.values()].every(card => card.tier === "notice"))
  // The host approved the two voice sets on 2026-12-18 ("Both, approved"): the playing cards of Claude's and Gemini's
  // voices are reviewed. Retired cards and the first any-voice cards of 2f and 2g still wait for the host.
  const approved = (/** @type {{ id: string, file?: string, retired?: string }} */ card) => !card.retired && /^notice\..+\.(voices|gemini)\.1$/.test(card.id)
  for (const card of unit.cards.values()) assert.equal(card.reviewed, approved(card), card.id)
  assert.equal([...unit.cards.values()].filter(approved).length, 18)
  // No skill, job or item name is written out: they come through slots (spec 02, "How a line can't go beyond its facts").
  // Only cards that play are read: a retired card keeps a writer's old words word for word (Gemini's first, untrimmed
  // set among them), and they are never said.
  assert.deepEqual(installNamesOutsideSlots([...unit.cards.values()].filter(card => !card.retired), ["Blessing", "Increase AGI", "Heal", "Kyrie Eleison", "Knight", "Wizard", "Swordman", "Priest"]), [])
})

test("a class name takes the article it is said with: \"a {job}\" says an Acolyte and a Knight, in every job line", async () => {
  const unit = await loadNoticeContent()
  const variants = (unit.byMoment.get("notice.job") ?? []).flatMap(card => card.beats[0].say)
  const articled = variants.filter(variant => variant.some(message => /(^|[^A-Za-z'])(a|an|A|An) \{job\}/.test(message.text)))
  // The older any-voice card writes "a {job}" (job.yaml), and so does one voiced line.
  assert.ok(articled.length >= 10, `${articled.length} lines write "a {job}"`)
  for (const job of ["Acolyte", "Archer", "Assassin", "Alchemist", "Assassin Cross"]) {
    for (const variant of articled) {
      const said = /** @type {string[]} */ (fillVariant(variant, { asker: "Ann", job })).join(" | ")
      assert.match(said, new RegExp(`(^|[^A-Za-z])(an|An) ${job}`), said)
      assert.doesNotMatch(said, new RegExp(`(^|[^A-Za-z])(a|A) ${job}`), said)
    }
  }
  for (const variant of articled) {
    const said = /** @type {string[]} */ (fillVariant(variant, { asker: "Ann", job: "Knight" })).join(" | ")
    assert.match(said, /(^|[^A-Za-z])(a|A) Knight/, said)
    assert.doesNotMatch(said, /(^|[^A-Za-z])(an|An) Knight/, said)
  }
  // The capital the line wrote stays: "A {job} now?" says "An Acolyte now?"; and a slot with no article before it is left alone.
  const line = (/** @type {string} */ text) => [checkAnswerLine(text, "test", () => assert.fail(text))]
  assert.deepEqual(fillVariant(line("A {job} now? Congratulations."), { job: "Acolyte" }), ["An Acolyte now? Congratulations."])
  assert.deepEqual(fillVariant(line("An {job} now? Congratulations."), { job: "Knight" }), ["A Knight now? Congratulations."])
  assert.deepEqual(fillVariant(line("Look at the new {job}!"), { job: "Acolyte" }), ["Look at the new Acolyte!"])
  assert.deepEqual(fillVariant(line("Thanks for the {buff.name}, {asker}."), { "buff.name": "Increase AGI", asker: "Ann" }), ["Thanks for the Increase AGI, Ann."])
})

test("the content refuses a card that isn't a reaction, a moment 2f doesn't play, and a missing table", () => {
  const card = (/** @type {string} */ tier, /** @type {string} */ moment) => `schema: 1\ncards:\n  - id: x.one\n    tier: ${tier}\n    moment: ${moment}\n    reviewed: false\n    cast: { a: {} }\n    beats:\n      - who: a\n        say:\n          - "Thanks."\n`
  const tables = [{ name: "advances.yaml", text: "schema: 1\nsource: test\nadvances:\n  - { from: 0, to: [1] }\n" }, { name: "emotes.yaml", text: "schema: 1\nsource: test\nemotes:\n  - { id: 18, back: smile }\n" }]
  assert.deepEqual(checkNoticeContent([...tables, { name: "a.yaml", text: card("notice", "notice.thanks") }]).errors, [])
  assert.ok(checkNoticeContent([...tables, { name: "a.yaml", text: card("answer", "answer.gear") }]).errors.some(problem => /tier notice/.test(problem.message)))
  assert.ok(checkNoticeContent([...tables, { name: "a.yaml", text: card("notice", "notice.remembered") }]).errors.some(problem => /Being noticed plays/.test(problem.message)))
  const missing = checkNoticeContent([tables[0]])
  assert.equal(missing.tables, undefined)
  assert.ok(missing.errors.some(problem => problem.file === "emotes.yaml" && problem.message === "missing"))
})

test("the limits: one claim per event, each kind's gap per bot and player, one line per player every 2 minutes", () => {
  const limits = createLimits()
  const t = 5000000
  assert.equal(limits.claim("level|1|base|5000", t), true)
  assert.equal(limits.claim("level|1|base|5000", t + 100), false, "another bot saw the same level up")
  assert.equal(limits.claim("level|1|base|5000", t + caps.claimFor), true, "a claim lapses")
  for (const kind of /** @type {const} */ (["thanks", "level", "emote"])) {
    limits.pairUsed(kind, "bot_a", "Ann", t)
    assert.equal(limits.pairFree(kind, "bot_a", "Ann", t + caps[kind] - 1), false, kind)
    assert.equal(limits.pairFree(kind, "bot_a", "Ann", t + caps[kind]), true, kind)
    assert.equal(limits.pairFree(kind, "bot_b", "Ann", t + 1), true, `${kind}: another bot`)
    assert.equal(limits.pairFree(kind, "bot_a", "Ben", t + 1), true, `${kind}: another player`)
  }
  assert.deepEqual([caps.thanks, caps.level, caps.emote, caps.line], [600000, 1800000, 120000, 120000], "spec 02's caps")
  limits.pairUsed("job", "bot_a", "Ann", t)
  assert.equal(limits.pairFree("job", "bot_a", "Ann", t), true, "a class change is always congratulated")
  limits.lineUsed("Ann", t)
  assert.equal(limits.lineFree("Ann", t + caps.line - 1), false)
  assert.equal(limits.lineFree("Ann", t + caps.line), true)
})

test("an emote burst is counted once per emote, however many bots saw it, and a burst of casts is one event", () => {
  const limits = createLimits()
  const t = 9000000
  // Ten bots see each emote: still one emote each.
  for (let bot = 0; bot < 10; bot++) assert.equal(limits.emoteSeen("Ann", "1|18|9000", t), false)
  assert.equal(limits.emoteSeen("Ann", "1|2|9001", t + 1000), false)
  assert.equal(limits.emoteSeen("Ann", "1|3|9002", t + 2000), false)
  assert.equal(limits.emoteSeen("Ann", "1|5|9003", t + 3000), true, "the fourth in 10 seconds")
  assert.equal(limits.emoteSeen("Ann", "1|5|9003", t + 3100), true, "the same emote seen by another bot says the same")
  assert.equal(limits.emoteSeen("Ann", "1|18|9020", t + 20000), false, "once they stop")
  assert.equal(limits.inBurst("bot_a", "Ann", t), false)
  assert.equal(limits.inBurst("bot_a", "Ann", t + caps.burst - 1), true)
  assert.equal(limits.inBurst("bot_a", "Ann", t + 2 * caps.burst), false)
  limits.prune(t + 10 * 60 * 60000)
  assert.deepEqual(limits.sizes(), { claims: 0, pairs: 0, lines: 0, emotes: 0, casts: 0 }, "everything is forgotten in time")
})

test("review 4: castles, battlegrounds and PvP rooms are fight maps, and towns are not", () => {
  for (const map of ["prtg_cas01", "payg_cas03", "bat_a01", "bat_c02", "pvp_y_1-1", "pvp_n_8-5"]) assert.ok(isFightMap(map), map)
  for (const map of ["prontera", "payon", "geffen", "prt_fild08"]) assert.ok(!isFightMap(map), map)
})
