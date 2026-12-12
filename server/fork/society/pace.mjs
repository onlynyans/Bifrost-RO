// @ts-check
// Bifrost fork, living world (spec 01, "The pace" and "Heard memory and play time"): how often each listener hears
// a line, and what each has heard. Matching the writing, a listener's gap is the no-repeat window times 1.5 over the
// number of cards a free bot near them can say (the director counts them, choose.mjs `countSayable`), so towns get
// livelier as lines are written; a host may set a fixed gap
// instead. Heard memory keeps, for each listener, the cards they heard and when, within caps, and goes to and from
// plain JSON for the store (phase 1b). Every time here is play time, passed in, never read from a clock; nothing
// here reaches into bots or touches files.

/** The defaults the host can change on the Town talk page (spec 01, "Settings"). */
export const paceDefaults = Object.freeze({
  /** No card is played to a listener twice within this, ms. */
  window: 60 * 60000,
  /** The shortest gap matching the writing gives, ms, unless the host sets another (`shortestGapSeconds`). */
  shortest: 15000,
  /** The window is spread over this many times the fitting cards, so a spot never runs dry within it. */
  spread: 1.5,
  /** Heard memory's caps: entries for each listener, and listeners. */
  perListener: 2000,
  listeners: 500,
})

/**
 * The gap between lines a listener hears, ms: the host's fixed gap when set, otherwise the window times 1.5 over
 * the cards a free bot near the listener can say, and never under the host's shortest gap (15 seconds unless they
 * set another). With about 100 such cards that is a line a minute, and twice the writing halves it. Infinity when
 * nothing fits.
 * @param {number} fitting  cards a free bot nearby can say (choose.mjs `countSayable`)
 * @param {{ window?: number, fixedGap?: number, shortest?: number }} [settings]
 */
export function gapFor(fitting, { window = paceDefaults.window, fixedGap, shortest = paceDefaults.shortest } = {}) {
  if (fixedGap !== undefined && fixedGap > 0) return fixedGap
  if (!(fitting > 0)) return Infinity
  return Math.max(shortest, (window * paceDefaults.spread) / fitting)
}

/**
 * Whether a listener is due: their gap has passed since the last line they heard. A moment needs every listener
 * within hearing to be due.
 * @param {number | undefined} lastLine  play time of the last line they heard
 * @param {number} now
 * @param {number} gap
 */
export function isDue(lastLine, now, gap) {
  return lastLine === undefined || now - lastLine >= gap
}

/**
 * A listener's key: account id and character name, since one account plays several characters.
 * @param {number | string} accountId
 * @param {string} name
 */
export const listenerKey = (accountId, name) => `${accountId}/${name}`

/**
 * @typedef {{ last: number, cards: Map<string, number> }} Ears
 * @typedef {{ version: 1, listeners: [string, number, [string, number][]][] }} HeardJson
 */

/**
 * Heard memory: for each listener, the cards they heard and when, in play time. A listener keeps at most
 * `perListener` entries and the memory at most `listeners` listeners, the oldest dropped first: Maps keep their
 * insertion order, and an entry heard again moves to the end.
 * @param {{ perListener?: number, listeners?: number }} [caps]
 */
export function createHeard({ perListener = paceDefaults.perListener, listeners = paceDefaults.listeners } = {}) {
  /** @type {Map<string, Ears>} */
  const all = new Map()
  return {
    /**
     * Notes that `listener` heard `card` at `now`.
     * @param {string} listener
     * @param {string} card
     * @param {number} now
     */
    record(listener, card, now) {
      let ears = all.get(listener)
      if (ears) all.delete(listener)
      else ears = { last: now, cards: new Map() }
      all.set(listener, ears)
      if (all.size > listeners) all.delete(/** @type {string} */ (all.keys().next().value))
      ears.last = Math.max(ears.last, now)
      ears.cards.delete(card)
      ears.cards.set(card, now)
      if (ears.cards.size > perListener) ears.cards.delete(/** @type {string} */ (ears.cards.keys().next().value))
    },
    /** When `listener` last heard `card`, or undefined. @param {string} listener @param {string} card */
    heardAt(listener, card) {
      return all.get(listener)?.cards.get(card)
    },
    /** When `listener` last heard any line, or undefined. @param {string} listener */
    lastLine(listener) {
      return all.get(listener)?.last
    },
    /**
     * Drops what is older than `keepFor` (the longest window in use: the host's, or a card's own if longer), and
     * listeners left with nothing.
     * @param {number} now
     * @param {number} keepFor
     */
    prune(now, keepFor) {
      for (const [listener, ears] of all) {
        for (const [card, at] of ears.cards) {
          if (now - at < keepFor) break
          ears.cards.delete(card)
        }
        if (!ears.cards.size && now - ears.last >= keepFor) all.delete(listener)
      }
    },
    /** How many listeners, and entries in all. */
    size() {
      let entries = 0
      for (const ears of all.values()) entries += ears.cards.size
      return { listeners: all.size, entries }
    },
    /** @returns {HeardJson} */
    toJSON() {
      return { version: 1, listeners: [...all].map(([listener, ears]) => [listener, ears.last, [...ears.cards]]) }
    },
    /**
     * Restores what `toJSON` gave, within the caps; anything malformed is skipped, since a cut-off file must not
     * stop the layer.
     * @param {unknown} json
     */
    load(json) {
      all.clear()
      const saved = /** @type {Partial<HeardJson> | undefined} */ (json)
      if (saved?.version !== 1 || !Array.isArray(saved.listeners)) return
      const valid = saved.listeners.filter(entry => Array.isArray(entry) && typeof entry[0] === "string" && Number.isFinite(entry[1]) && Array.isArray(entry[2]))
      for (const [listener, last, pairs] of valid.slice(-listeners)) {
        const cards = new Map(pairs.filter(pair => Array.isArray(pair) && typeof pair[0] === "string" && Number.isFinite(pair[1])).slice(-perListener))
        all.set(listener, { last, cards })
      }
    },
  }
}
