// @ts-check
// Being understood (spec 02, "The corpus"): the corpus run, as `npm test` runs it. About 600 player messages written
// for the purpose (data/understand-corpus.yaml, never taken from players), at least a third of them near misses,
// read by the matcher against the spec's thresholds: no act taken on a message that asks for none, at most 1%
// misread, at least 85% understood. Every message the matcher understands gets a line from the any-voice cards, and
// composing, choosing and filling an answer takes under 0.3 ms. scripts/fork/understand-harness.mjs prints the
// full report.
import assert from "node:assert/strict"
import test from "node:test"
import { answerTiming, buildMatcher, readCorpus, scoreCorpus, thresholds } from "../../../scripts/fork/understand-harness.mjs"

const corpus = await readCorpus()
const built = await buildMatcher({ roster: corpus.context.roster })

test("the corpus is the size the spec asks for, a third of it near misses, written in plain ASCII with no repeats", () => {
  const none = corpus.messages.filter(entry => entry.want === "none").length
  assert.ok(corpus.messages.length >= 550, `${corpus.messages.length} messages`)
  assert.ok(none * 3 >= corpus.messages.length, `${none} near misses`)
  const seen = new Set()
  for (const entry of corpus.messages) {
    assert.ok(!/[^\x20-\x7e]/.test(entry.say), entry.say)
    assert.ok(!seen.has(entry.say.toLowerCase()), `twice: ${entry.say}`)
    seen.add(entry.say.toLowerCase())
    if (entry.want === "none") assert.ok(entry.note, `a near miss says what kind: ${entry.say}`)
  }
})

test("the matcher meets the thresholds: no wrong act, at most 1% misread, at least 85% understood", () => {
  const score = scoreCorpus(corpus, built.matcher)
  assert.equal(score.rates.actedWrongly, thresholds.actedWrongly, "a buff request read on a message that asks for none")
  assert.ok(score.rates.misread <= thresholds.misread, `misread ${score.rates.misread}`)
  assert.ok(score.rates.understood >= thresholds.understood, `understood ${score.rates.understood}`)
})

test("no near miss is taken, and every message understood reads the buffs, place, part and ask its label gives", () => {
  const score = scoreCorpus(corpus, built.matcher)
  const taken = score.wrong.filter(({ entry }) => entry.want === "none").map(({ entry, got }) => `${entry.say} (read ${got})`)
  assert.deepEqual(taken, [], "near misses taken")
  assert.equal(score.none.taken, 0)
  const wrongEntities = score.wrong.filter(({ entry, got }) => entry.want === got).map(({ entry, entities }) => `${entry.say}: ${JSON.stringify(entities)}`)
  assert.deepEqual(wrongEntities, [], "understood with the wrong entities")
  for (const [intent, row] of Object.entries(score.byIntent)) assert.equal(row.entities, row.hits, intent)
})

test("whispers to a smith are in the corpus, so the smith rule for \"ar\" is exercised", () => {
  assert.ok(corpus.messages.some(entry => entry.smith && entry.want === "buff"))
  assert.ok(corpus.messages.some(entry => entry.smith && entry.want === "none"))
})

test("every understood message gets a line, and composing, choosing and filling an answer takes under 0.3 ms", async () => {
  const timing = await answerTiming(corpus, built, { rounds: 5 })
  assert.deepEqual(timing.silent, [])
  assert.ok(timing.msPerAnswer < 0.3, `${timing.msPerAnswer} ms`)
})
