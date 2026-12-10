// @ts-check
// Bifrost fork, living world (spec 01, "The out-of-place fix"): the always-on check that drops his idle and errand
// lines where they don't fit, such as "The fountain is busy today." in Louyang. His lines are recognised by their
// exact text, read from his live `lines` pools (server/bots/social.mjs) for every role in his `roles` and his four
// errand pools, never from the tagged copy; a line of his is dropped only when its tags in content/upstream.yaml
// need a place the speaker isn't in. Every other line passes untouched, his greetings and AI replies included,
// which carry players' names and words, at the cost of one lookup. It fails open: on any error the line is kept.
// It must not reach into bots; the wrapper that calls it (phase 1b) passes the text and a plain place.
import { holdsAll, placeFacts } from "./facts.mjs"
import { errandPools } from "./cards.mjs"

/**
 * His idle and errand lines by text, from his live pools: each role's pool, and his errand pools.
 * @param {Record<string, unknown>} lines  his `lines`
 * @param {readonly string[]} roles  his `roles`
 * @returns {Map<string, string>} text to pool
 */
export function hisLines(lines, roles) {
  const found = new Map()
  for (const pool of [...roles, ...Object.keys(errandPools)]) {
    const list = lines[pool]
    if (Array.isArray(list)) for (const text of list) if (typeof text === "string" && !found.has(text)) found.set(text, pool)
  }
  return found
}

/**
 * His lines his live pools hold that the tagged copy doesn't: new lines of his, which the page lists until they are
 * tagged (spec 01, "Content for this slice"). They still pass the fix, and Town talk still swaps them.
 * @param {Map<string, string>} his  from `hisLines`
 * @param {Map<string, unknown>} upstreamByText  from cards.mjs
 */
export function untaggedLines(his, upstreamByText) {
  return [...his].filter(([text]) => !upstreamByText.has(text)).map(([text, pool]) => ({ pool, text }))
}

/**
 * The fix for one set of content. `refresh` reads his pools again, for when content reloads.
 * @param {{ lines: Record<string, unknown>, roles: readonly string[], content: import("./cards.mjs").Content }} sources
 */
export function createFix({ lines, roles, content }) {
  let his = hisLines(lines, roles)
  return {
    refresh() {
      his = hisLines(lines, roles)
    },
    /** His pool for `text`, when it is one of his idle or errand lines. @param {string} text */
    poolOf(text) {
      return his.get(text)
    },
    /**
     * Whether to keep a line said on `map` at `at`: false only for one of his lines whose tags this place doesn't
     * meet. `card` is the line's tagged card, when it has one.
     * @param {string} text
     * @param {string} map
     * @param {import("./facts.mjs").Cell} at
     * @returns {{ keep: boolean, pool?: string, card?: import("./cards.mjs").Card }}
     */
    check(text, map, at) {
      try {
        const pool = his.get(text)
        if (!pool) return { keep: true }
        const card = content.upstreamByText.get(text)
        if (!card?.place.length) return { keep: true, pool, card }
        return { keep: holdsAll(card.place, placeFacts(content.places, map, at)), pool, card }
      } catch {
        return { keep: true }
      }
    },
  }
}
