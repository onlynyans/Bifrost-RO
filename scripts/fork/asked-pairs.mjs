// @ts-check
// Bifrost fork, living world (the asker lead-in spec, 2026-12-13): lists every asker lead-in in the written content
// with exactly the lines that can follow it, for whoever writes a lead-in, the checker agent that reads it, and the
// host's sample. For each card that can be asked about: its fingerprint as written and as it is now; then for each
// lead-in who may ask, its variants, the variants of the card's line that answer it (those that name no voice, and
// those of a voice the lead-in names in `answers`), the variants that are left out and so are only ever said alone,
// and what a reader should look at twice (`lintsOf`). It also exports those checks for the content test. It reads the
// content files and nothing else: no server, no .bifrost.
//
//   node scripts/fork/asked-pairs.mjs [--unreviewed] [--card <id>]
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { jobs } from "../../server/bots/builds.mjs"
import { fingerprintOf } from "../../server/fork/society/asked.mjs"
import { loadContent } from "../../server/fork/society/cards.mjs"
import { families, familyOfJobName } from "../../server/fork/society/facts.mjs"
import { pinnedClass } from "../../server/fork/society/schema.mjs"

/**
 * The five sharp voices (the fe-dialogue skill's list): they give opinions about a thing, a place or a kind of
 * player, never about the one they are talking to.
 */
export const sharpVoices = Object.freeze(["mean", "polite-contempt", "arrogant", "cutting", "sarcastic"])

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
 * What a reader should look at twice in one lead-in. These are not errors: whether a class word or a "you" is fair
 * depends on who it is about, which no pattern can tell. A class word is flagged when neither speaker is pinned to
 * that class: the asker may be speaking of a class nobody guaranteed. A variant written for a sharp voice is flagged
 * when it says "you", "your", "this one" or the answerer's name: a sharp voice aims at a kind, not at the listener.
 * @param {Card} card
 * @param {Lead} lead
 * @returns {string[]}
 */
export function lintsOf(card, lead) {
  /** @type {string[]} */
  const flags = []
  const answerer = familiesOf(card.cast.a ?? [])
  const asker = familiesOf(lead.by)
  for (const variant of lead.beat.say) {
    const text = textOf(variant)
    for (const [word, family] of classWords(text)) {
      if (!answerer?.has(family) && !asker?.has(family)) flags.push(`"${word}" in "${text}": neither the card's speaker nor the asker is pinned to that class`)
    }
    const sharp = (variant.voices ?? []).filter(id => sharpVoices.includes(id.split(".")[0]))
    const aimed = /\b(you|your|yours|you're|you've|you'd|you'll|this one)\b|\{a\}/i.exec(text)
    if (sharp.length && aimed) flags.push(`"${aimed[0]}" in the ${sharp.join(", ")} variant "${text}": a sharp voice aims at a kind of player or a skill, never the listener`)
  }
  return flags
}

/**
 * Every lead-in in the content, with what can follow it.
 * @param {import("../../server/fork/society/cards.mjs").Content} content
 */
export function pairsOf(content) {
  return [...content.cards.values()].filter(card => card.asked).map(card => {
    const asked = /** @type {NonNullable<Card["asked"]>} */ (card.asked)
    // A retired card may have lost its beats; its lead-ins are still listed, with nothing to follow them.
    const line = card.beats[0]?.say ?? []
    return {
      card: card.id, file: card.file, reviewed: card.reviewed, read: asked.read, now: fingerprintOf(card),
      leads: asked.leads.map(lead => ({
        id: lead.id, reviewed: lead.reviewed, retired: lead.retired,
        by: lead.by.map(condition => `${condition.fact} ${"values" in condition ? `${condition.op} ${condition.values.join("|")}` : condition.value}`),
        needs: lead.place.map(condition => `${condition.fact} ${"values" in condition ? `${condition.op} ${condition.values.join("|")}` : condition.value}`),
        says: lead.beat.say.map(variant => ({ voice: labelOf(variant), text: textOf(variant) })),
        answers: line.filter(variant => !variant.voices || variant.voices.some(id => lead.answers.has(id))).map(variant => ({ voice: labelOf(variant), text: textOf(variant) })),
        alone: line.filter(variant => variant.voices && !variant.voices.some(id => lead.answers.has(id))).map(variant => ({ voice: labelOf(variant), text: textOf(variant) })),
        flags: lintsOf(card, lead),
      })),
    }
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { unreviewed: { type: "boolean", default: false }, card: { type: "string" } } })
  const content = await loadContent()
  for (const problem of content.errors) console.log(`REFUSED ${problem.file}: ${problem.where}: ${problem.message}`)
  const said = (/** @type {{ voice: string, text: string }[]} */ list) => list.map(one => `      [${one.voice}] ${one.text}`).join("\n")
  for (const entry of pairsOf(content)) {
    if (values.card && entry.card !== values.card) continue
    const leads = entry.leads.filter(lead => !values.unreviewed || !lead.reviewed)
    if (!leads.length) continue
    console.log(`\n${entry.card} (${entry.file}${entry.reviewed ? "" : ", card not reviewed"})`)
    console.log(entry.read === entry.now ? `  read: "${entry.read}"` : `  read: "${entry.read}" BUT THE LINE NOW GIVES "${entry.now}": read every lead-in below against it again, then write the new value`)
    for (const lead of leads) {
      console.log(`  lead-in ${lead.id}${lead.retired ? ` (retired: ${lead.retired})` : lead.reviewed ? "" : " (not reviewed)"}`)
      console.log(`    asked by: ${lead.by.join("; ") || "any bot"}${lead.needs.length ? `, standing where: ${lead.needs.join("; ")}` : ""}`)
      console.log(`    the asker says:\n${said(lead.says)}`)
      console.log(`    answered by:\n${said(lead.answers)}`)
      if (lead.alone.length) console.log(`    never follows it (said alone only):\n${said(lead.alone)}`)
      for (const flag of lead.flags) console.log(`    LOOK TWICE: ${flag}`)
    }
  }
}
