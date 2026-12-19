// @ts-check
// Atelier (greetings, the host's request of 2026-12-18): which messages are only a greeting, and which bot they name.
// This is Atelier's change to Bifrost's behaviour: his `socialReply` (server/bots/social.mjs) knows six greeting
// words, and his bots answer one now and then, when the map's chatter slot is free; with Being understood on, a
// message this module calls a greeting is answered instead by the bot it names or the nearest free bot (index.mjs).
// A message with anything else in it ("hi, where is the Kafra?", "hi, buff pls") is not a greeting here: the matcher
// reads it as before. It must not reach into bots.

/** Single words that greet: "hi", "hii", "heyyy", "heya", "hiya", "hello", "helo", "hai", "yo", "sup", "howdy", "morning"... */
const word = /^(?:h+i+|hiy+a+|he+y+a*|hel+o+|hai|yo+|sup|greetings|howdy|mornin|morning|o\/|\\o)$/
/** Greetings of more than one word, as a player types them ("good morning", "how are you", "whats up"). */
const phrase = /(?:^| )(?:good (?:morning|afternoon|evening|day)|how (?:are|r) (?:you|u|ya)|hows? (?:is )?it going|wh?at?s+ up)(?= |$)/g
/** Words that may stand beside a greeting without making it anything else: "hi there", "hello everyone", "hi again!". */
const filler = new Set(["there", "all", "everyone", "everybody", "guys", "folks", "friend", "friends", "again", "yall", "ya", "you", "u", "and", "to", "too"])

/**
 * The words of a message, as a greeting reads them: lowercase, the "Name : " prefix of public and party chat taken
 * off, "o/" kept as a word, smileys and other punctuation dropped.
 * @param {string} text
 */
export function greetingWords(text) {
  const at = text.indexOf(" : ")
  const body = at > 0 ? text.slice(at + 3) : text
  return body.toLowerCase()
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/(^|\s)(o\/|\\o)(?=\s|$)/g, " o/ ")
    .replace(/['`]/g, "")
    .replace(/[^a-z0-9/ ]/g, " ")
    .split(" ")
    .filter(Boolean)
}

/**
 * A message that is only a greeting, or undefined. `addressedTo` is the bot it names (the first roster name in it,
 * as a whole word, with its roster spelling), or undefined when it names none.
 * @param {string} text  as the packet carries it
 * @param {Map<string, string>} roster  every roster bot's name, lowercased, to its spelling
 * @returns {{ addressedTo: string | undefined } | undefined}
 */
export function greetingOf(text, roster) {
  const all = greetingWords(text)
  if (!all.length || all.length > 8) return undefined
  /** @type {string | undefined} */
  let addressedTo
  const rest = []
  for (const one of all) {
    // A filler word never names a bot, whatever the roster holds: "hi friend" greets everyone (the lead's review, 2026-12-19).
    const name = filler.has(one) ? undefined : roster.get(one)
    if (name && !word.test(one)) {
      addressedTo ??= name
      continue
    }
    rest.push(one)
  }
  // The greeting itself: greeting words and phrases, with filler beside them and nothing else.
  const left = ` ${rest.join(" ")} `.replace(phrase, " o/ ").split(" ").filter(Boolean)
  let greeted = false
  for (const one of left) {
    if (word.test(one)) greeted = true
    else if (!filler.has(one)) return undefined
  }
  return greeted ? { addressedTo } : undefined
}

/**
 * The roster's names, lowercased, for `greetingOf`.
 * @param {Iterable<string>} names
 */
export function rosterOf(names) {
  return new Map([...names].map(name => [name.toLowerCase(), name]))
}
