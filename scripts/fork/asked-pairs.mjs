// @ts-check
// Bifrost fork, living world (the asker lead-in spec, 2026-12-13, draft 4): lists every asker lead-in in the written
// content with the replies that can follow it, for whoever writes one, the checker agent that reads it, and the
// host's sample. For each card that can be asked about: the line its speaker says alone, since the same bot says
// that and the replies on different days and they must not contradict each other; then for each lead-in who may ask,
// each way the asker says it, each reply the card's speaker may give, the voices that have no reply and so are never
// asked this, and what a reader should look at twice (`lintsOf`). The rule to read for: every reply answers every
// variant of its lead-in. It also exports the flags for the content test. It reads the content files and nothing
// else: no server, no .bifrost.
//
//   node scripts/fork/asked-pairs.mjs [--unreviewed] [--card <id>]
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { jobs } from "../../server/bots/builds.mjs"
import { loadContent } from "../../server/fork/society/cards.mjs"
import { families, familyOfJobName } from "../../server/fork/society/facts.mjs"
import { newerVoices } from "../../server/fork/society/lines.mjs"
import { leanings, voices } from "../../server/fork/society/voices.mjs"
import { pinnedClass } from "../../server/fork/society/schema.mjs"

/** The word people say for each class family, beside the job names themselves. */
const familyWords = Object.freeze({ swordman: ["swordman", "swordsman", "swordsmen", "swordmen"], mage: ["mage", "mages"], archer: ["archer", "archers"], acolyte: ["acolyte", "acolytes"], merchant: ["merchant", "merchants"], thief: ["thief", "thieves"] })

/**
 * @typedef {import("../../server/fork/society/schema.mjs").Card} Card
 * @typedef {import("../../server/fork/society/schema.mjs").Lead} Lead
 * @typedef {import("../../server/fork/society/facts.mjs").Condition} Condition
 */

/** A variant as one line of text, its messages joined as the skill's checker reads them. @param {import("../../server/fork/society/lines.mjs").Variant} variant */
const textOf = variant => variant.map(message => message.text).join(" | ")
const labelOf = (/** @type {import("../../server/fork/society/lines.mjs").Variant} */ variant) => (variant.voices ? variant.voices.join(", ") : variant.neutral ? "neutral" : "plain")
const said = (/** @type {import("../../server/fork/society/lines.mjs").Variant[]} */ variants) => variants.map(variant => ({ voice: labelOf(variant), text: textOf(variant) }))

/** The families a part is pinned to, as the schema reads them, or undefined when it names none. @param {readonly Condition[]} conditions */
const familiesOf = conditions => pinnedClass(conditions)?.families

/**
 * The class families a text names, by a job's name or a family's word, plurals included ("Sages", "Thieves").
 * @param {string} text
 * @returns {Map<string, string>}  the family, by the word found
 */
export function classWords(text) {
  /** @type {Map<string, string>} */
  const found = new Map()
  for (const job of jobs) {
    const family = familyOfJobName(job.name)
    if (family && new RegExp(`\\b${job.name}s?\\b`).test(text)) found.set(job.name, family)
  }
  for (const [family, words] of Object.entries(familyWords)) {
    for (const word of words) if (Object.hasOwn(families, family) && new RegExp(`\\b${word}\\b`, "i").test(text)) found.set(word, family)
  }
  return found
}

/**
 * What a reader should look at twice in one lead-in and its replies. These are not errors: whether a class word is
 * fair depends on who it is about, which no pattern can tell. A class word is flagged, in the lead-in or in a reply,
 * when neither speaker is pinned to that class: someone may be speaking of a class nobody guaranteed. A direct jab
 * at the other bot ("people like you") is not flagged: between two bots it is wanted (the host, 2026-12-13).
 * @param {Card} card
 * @param {Lead} lead
 * @returns {string[]}
 */
export function lintsOf(card, lead) {
  /** @type {string[]} */
  const flags = []
  const answerer = familiesOf(card.cast.a ?? [])
  const asker = familiesOf(lead.by)
  for (const [part, beat] of /** @type {const} */ ([["the lead-in", lead.beat], ["the reply", lead.reply]])) {
    for (const variant of beat.say) {
      const text = textOf(variant)
      for (const [word, family] of classWords(text)) {
        if (!answerer?.has(family) && !asker?.has(family)) flags.push(`"${word}" in ${part} "${text}": neither the card's speaker nor the asker is pinned to that class`)
      }
    }
  }
  return flags
}

/**
 * The voices and leanings that are never asked this lead-in, by id, because it has no reply they may say. One of the
 * first seventeen voices needs a reply of its own or a plain one. One of the ten newer voices needs a reply written
 * for the voice, or for its own leaning, or one marked neutral: a reply for another leaning of its voice is not its.
 * @param {Lead} lead
 * @returns {string[]}
 */
export function unanswering(lead) {
  const gate = lead.reply.gate
  const named = gate?.named ?? new Set()
  /** @type {string[]} */
  const none = []
  for (const voice of voices) {
    if (named.has(voice)) continue
    if (!newerVoices.has(voice)) {
      if (!gate?.ordinary) none.push(voice)
    } else if (!gate?.neutral) {
      const ids = (leanings[voice] ?? []).map(leaning => `${voice}.${leaning.id}`)
      const uncovered = ids.filter(id => !named.has(id))
      none.push(...(uncovered.length === ids.length ? [voice] : uncovered))
    }
  }
  return none
}

/**
 * Every lead-in in the content, with what can follow it.
 * @param {import("../../server/fork/society/cards.mjs").Content} content
 */
export function pairsOf(content) {
  return [...content.cards.values()].filter(card => card.asked?.length).map(card => ({
    card: card.id, file: card.file, reviewed: card.reviewed,
    // A retired card may have lost its beats; its lead-ins are still listed.
    alone: said(card.beats[0]?.say ?? []),
    leads: (card.asked ?? []).map(lead => ({
      id: lead.id, reviewed: lead.reviewed, retired: lead.retired,
      by: lead.by.map(condition => `${condition.fact} ${"values" in condition ? `${condition.op} ${condition.values.join("|")}` : condition.value}`),
      needs: lead.place.map(condition => `${condition.fact} ${"values" in condition ? `${condition.op} ${condition.values.join("|")}` : condition.value}`),
      says: said(lead.beat.say), replies: said(lead.reply.say), unanswering: unanswering(lead), flags: lintsOf(card, lead),
    })),
  }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { unreviewed: { type: "boolean", default: false }, card: { type: "string" } } })
  const content = await loadContent()
  for (const problem of content.errors) console.log(`REFUSED ${problem.file}: ${problem.where}: ${problem.message}`)
  const lines = (/** @type {{ voice: string, text: string }[]} */ list) => list.map(one => `      [${one.voice}] ${one.text}`).join("\n")
  for (const entry of pairsOf(content)) {
    if (values.card && entry.card !== values.card) continue
    const leads = entry.leads.filter(lead => !values.unreviewed || !lead.reviewed)
    if (!leads.length) continue
    console.log(`\n${entry.card} (${entry.file}${entry.reviewed ? "" : ", card not reviewed"})`)
    console.log(`  said alone, by the same bot on another day:\n${lines(entry.alone).replace(/^ {6}/gm, "    ")}`)
    for (const lead of leads) {
      console.log(`  lead-in ${lead.id}${lead.retired ? ` (retired: ${lead.retired})` : lead.reviewed ? "" : " (not reviewed)"}`)
      console.log(`    asked by: ${lead.by.join("; ") || "any bot"}${lead.needs.length ? `, standing where: ${lead.needs.join("; ")}` : ""}`)
      console.log(`    the asker says:\n${lines(lead.says)}`)
      console.log(`    the card's speaker replies (each must answer every line above):\n${lines(lead.replies)}`)
      if (lead.unanswering.length) console.log(`    never asked this, having no reply to give: ${lead.unanswering.join(", ")}`)
      for (const flag of lead.flags) console.log(`    LOOK TWICE: ${flag}`)
    }
  }
}
