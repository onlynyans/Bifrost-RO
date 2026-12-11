// @ts-check
// Bifrost fork, living world (spec 01, "Exchanges" and "The performer"): turns a card into a script, the steps a
// speaker or two will play and when. For each beat it picks one variant, fills its one to three messages in the
// install's words, and times them: beats 2 to 4 seconds apart unless the card gives a wait, and the messages of one
// thought a second or two apart, longer after a long message, the way people type in chat. A script is worked out
// whole before anything is said, so its length is known for the hold, and no exchange starts with a message the
// game's chat would refuse. It must not reach into bots, read a clock or set a timer: play.mjs plays what it makes.
import { pickVariant, voiceIn } from "./lines.mjs"

/** Between two beats when the card gives no wait, ms (spec 01, "The performer"). */
export const beatGap = Object.freeze({ least: 2000, most: 4000 })
/** Between two messages of one thought, ms (spec 01, "The voice": a second or two apart). */
export const messageGap = Object.freeze({ least: 1000, most: 2000 })
/** A message this long or longer is followed by the longest gap: typing it takes that long. */
const longMessage = 125
/**
 * The longest a cast bot is held in place, ms (spec 01, "Changes after phase 0, phase 1a and the research"). An
 * exchange that runs longer plays on, but its bots are free to walk off after this.
 */
export const holdLimit = 12000

/**
 * One step of a script: a message, an emote, or both at once, by one part.
 * @typedef {object} Step
 * @property {number} at  ms after the script starts
 * @property {string} who  the part: a or b
 * @property {number} beat  which beat of the card, from 0
 * @property {number} message  which message of the beat, from 0
 * @property {number} messages  how many messages the beat has
 * @property {string} [text]
 * @property {string} [emote]  one of his emotes, by name, shown with the beat's first message
 * @property {string} [voice]  the speaker's voice, for the talk log
 * @property {boolean} [own]  whether the line was written for the speaker's voice or leaning
 * @typedef {{ steps: Step[], length: number }} Script  `length`: when the last step plays, ms after the first
 */

/** The gap after a message of `length` characters, before the next message of the same thought. @param {number} length */
export const gapAfter = length => messageGap.least + Math.round((messageGap.most - messageGap.least) * Math.min(1, length / longMessage))

/**
 * How long a card can take to play at the most, from its first step to its last: every wait it doesn't give taken
 * at its longest, and each beat's longest variant. The content checks warn when an exchange can outlast the hold.
 * @param {import("./schema.mjs").Card} card
 */
export function longestRun(card) {
  let length = 0
  for (const [index, beat] of card.beats.entries()) {
    if (index > 0) length += beat.wait !== undefined ? beat.wait * 1000 : beatGap.most
    length += Math.max(0, ...beat.say.map(variant => (variant.length - 1) * messageGap.most))
  }
  return length
}

/**
 * The script of one playing of a card, or why there is none: `unfilled` when this place or install can't fill a
 * beat's slots, `tooLong` when a filled message is past what the game's chat takes with its speaker's name.
 * @param {import("./schema.mjs").Card} card
 * @param {object} with_
 * @param {import("./lines.mjs").Fill} with_.fill
 * @param {() => number} with_.random
 * @param {(name: string, text: string) => boolean} with_.fits  whether the chat packet takes the message from that speaker
 * @returns {Script | { problem: "unfilled" | "tooLong" }}
 */
export function scriptOf(card, { fill, random, fits }) {
  /** @type {Step[]} */
  const steps = []
  let at = 0
  for (const [index, beat] of card.beats.entries()) {
    if (index > 0) at += beat.wait !== undefined ? beat.wait * 1000 : beatGap.least + Math.round(random() * (beatGap.most - beatGap.least))
    const picked = beat.say.length ? pickVariant(beat, fill, random) : { messages: /** @type {string[]} */ ([]), own: false }
    if (!picked) return { problem: "unfilled" }
    const { messages, own } = picked
    const voice = voiceIn(fill.voices?.[beat.who])
    if (!messages.length) {
      steps.push({ at, who: beat.who, beat: index, message: 0, messages: 0, emote: beat.emote })
      continue
    }
    const name = fill.cast?.[beat.who] ?? ""
    for (const [part, text] of messages.entries()) {
      if (!fits(name, text)) return { problem: "tooLong" }
      if (part > 0) at += gapAfter(messages[part - 1].length)
      steps.push({ at, who: beat.who, beat: index, message: part, messages: messages.length, text, emote: part === 0 ? beat.emote : undefined, voice, own })
    }
  }
  return { steps, length: at }
}
