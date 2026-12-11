// @ts-check
// Bifrost fork, living world (spec 02, "How a question is recognised without an AI", steps 1 to 4): a player's chat
// text to words. Strips the "Name : " prefix that public and party packets carry, reads a leading address on the raw
// text before anything else changes it (as the owner's `parseCommand` in server/bots/social.mjs reads one), then
// normalises (lowercase, plain ASCII, runs of a letter shrunk to two, punctuation gone but "?" and "+", "?" a word of
// its own) and applies the shorthand table from words.yaml. It works on text alone: it must not reach into bots,
// read files or keep state between messages.

/**
 * A message's words after shorthand, with what the speaker typed for each (so "ar" and runs of a letter can be read
 * again later).
 * @typedef {{ word: string, typed: string }} Token
 * @typedef {object} Shorthand  words.yaml's shorthand, compiled
 * @property {Map<string, string[]>} single  one typed word to the words it stands for
 * @property {Map<string, { words: string[], to: string[] }[]>} phrases  first typed word to its phrases, longest first
 * @property {Set<string>} known  every word the tables know, so "agii" can fall back to "agi"
 */

/**
 * The speaker's name and the text after the "Name : " prefix of public and party packets; a whisper has none.
 * @param {string} text
 */
export function stripPrefix(text) {
  const at = text.indexOf(" : ")
  if (at <= 0) return { speaker: undefined, body: text.trim() }
  return { speaker: text.slice(0, at), body: text.slice(at + 3).trim() }
}

/**
 * The bot a message opens by addressing, read on the raw text: "Juno, what level are you", "Juno: party?" (spec 02,
 * step 2). Never "@Juno": the game client sends a public line that starts with "@" as a GM command, so no player can
 * say it (the lead's decision on 2b). His `parseCommand` also takes a bare first word ("Juno what level"); the
 * spec does not, since a bot named after a town or a god would be addressed whenever a player names the place, so a
 * bare name is read later with the other names, where a game word is never an address.
 * @param {string} body
 * @param {ReadonlyMap<string, string>} names  bot names by their lowercase form
 * @returns {{ to: string, rest: string } | undefined}
 */
export function leadingAddress(body, names) {
  const found = /^([A-Za-z0-9_]+)\s*[:,]\s*(\S.*)$/.exec(body)
  if (!found) return undefined
  const to = names.get(found[1].toLowerCase())
  return to ? { to, rest: found[2].trim() } : undefined
}

/**
 * Plain words: lowercase, ASCII, a run of three or more of one letter shrunk to three ("pleeeease" to "pleeease"; the
 * shorthand reads it as two, then one: applyShorthand),
 * apostrophes dropped ("where's" to "wheres"), other punctuation a space except "?" and "+", and "?" a word of its own
 * (a run of them one "?"). A "+" stays only before digits ("+10").
 * @param {string} text
 * @returns {string[]}
 */
export function words(text) {
  const plain = text.toLowerCase()
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/([a-z])\1{3,}/g, "$1$1$1")
    .replace(/['`]/g, "")
    .replace(/\?+/g, " ? ")
    .replace(/\+(?!\d)/g, " ")
    .replace(/[^a-z0-9?+ ]/g, " ")
  return plain.split(" ").filter(Boolean)
}

/**
 * Compiles words.yaml's shorthand table.
 * @param {Record<string, string>} table
 * @param {Iterable<string>} [known]  other words the tables know (entity names, intent words)
 * @returns {Shorthand}
 */
export function compileShorthand(table, known = []) {
  /** @type {Map<string, string[]>} */
  const single = new Map()
  /** @type {Map<string, { words: string[], to: string[] }[]>} */
  const phrases = new Map()
  const all = new Set(known)
  for (const [key, value] of Object.entries(table)) {
    const from = key.split(" ").filter(Boolean)
    const to = String(value).split(" ").filter(Boolean)
    for (const word of [...from, ...to]) all.add(word)
    if (from.length === 1) single.set(from[0], to)
    else {
      const list = phrases.get(from[0]) ?? []
      list.push({ words: from, to })
      list.sort((a, b) => b.words.length - a.words.length)
      phrases.set(from[0], list)
    }
  }
  return { single, phrases, known: all }
}

/**
 * A word the tables don't know, read with its stretched or doubled letters fewer ("agiii", "pleeease", "blees",
 * "partyy"): runs of three twice, then once, then every double letter once, until the tables know it. A word they
 * know stays as it is, and applyShorthand leaves a bot's name alone ("Reed" is not "red").
 * @param {string} word
 * @param {Shorthand} shorthand
 */
function unstretched(word, shorthand) {
  const knows = (/** @type {string} */ candidate) => shorthand.known.has(candidate) || shorthand.single.has(candidate)
  if (knows(word) || !/([a-z])\1/.test(word)) return word
  const stretched = /([a-z])\1\1/g
  const twice = word.replace(stretched, "$1$1")
  if (knows(twice)) return twice
  const once = word.replace(stretched, "$1")
  if (knows(once)) return once
  const single = once.replace(/([a-z])\1/g, "$1")
  return knows(single) ? single : twice
}

/**
 * Words after shorthand: phrases first (longest at each place), then single words, a stretched word read unstretched.
 * @param {string[]} list
 * @param {Shorthand} shorthand
 * @param {(word: string) => boolean} [keep]  words to take as typed (the bots' names)
 * @returns {Token[]}
 */
export function applyShorthand(list, shorthand, keep = () => false) {
  /** @type {Token[]} */
  const out = []
  const fixed = list.map(word => (keep(word) ? word : unstretched(word, shorthand)))
  for (let index = 0; index < fixed.length;) {
    const phrase = shorthand.phrases.get(fixed[index])?.find(entry => entry.words.every((word, offset) => fixed[index + offset] === word))
    if (phrase) {
      const typed = list.slice(index, index + phrase.words.length).join(" ")
      for (const word of phrase.to) out.push({ word, typed })
      index += phrase.words.length
      continue
    }
    const typed = list[index]
    for (const word of shorthand.single.get(fixed[index]) ?? [fixed[index]]) out.push({ word, typed })
    index++
  }
  return out
}
