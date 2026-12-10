// @ts-check
// Bifrost fork, living world (spec 01, "Budgets"): the layer's own running time. Everything the layer does runs on
// the bot process's one thread, so the time its entry points take is the processor time it costs; the bot
// process's total is too noisy to judge the layer by. Each entry point is timed under a name (the wrapper, the
// tick, the files), and the report gives the total, the last minute and the share of one core. The budget is 2% of
// one core at 2,000 bots. It must not reach into bots or touch files.
import { performance } from "node:perf_hooks"

/**
 * @typedef {{ upMs: number, totalMs: number, share: number, lastMinuteMs: number, lastMinuteShare: number,
 *   parts: Record<string, { ms: number, calls: number }> }} MeterReport
 */

/**
 * A meter. `now` gives milliseconds from a steady clock.
 * @param {() => number} [now]
 */
export function createMeter(now = () => performance.now()) {
  const started = now()
  /** @type {Map<string, { ms: number, calls: number }>} */
  const parts = new Map()
  // The last minute, in one bucket for each second: `second[i]` says which second bucket i holds.
  const spent = new Float64Array(60)
  const second = new Float64Array(60).fill(-1)
  let total = 0
  /**
   * Counts `ms` under `name`.
   * @param {string} name
   * @param {number} ms
   */
  function add(name, ms) {
    const part = parts.get(name)
    if (part) {
      part.ms += ms
      part.calls++
    } else parts.set(name, { ms, calls: 1 })
    total += ms
    const at = Math.floor(now() / 1000)
    const bucket = at % 60
    if (second[bucket] !== at) {
      second[bucket] = at
      spent[bucket] = 0
    }
    spent[bucket] += ms
  }
  return {
    add,
    /**
     * Runs `work` and counts the time it took, whether it returns or throws. For work that awaits, only the part
     * before its first await is counted, which is the part that holds the thread.
     * @template Result
     * @param {string} name
     * @param {() => Result} work
     * @returns {Result}
     */
    time(name, work) {
      const from = now()
      try {
        return work()
      } finally {
        add(name, now() - from)
      }
    },
    /**
     * Wraps a value on its way to JSON.stringify so that turning it into text is counted too, even when another
     * module does it later (the upstream's `atomicJson` does, after an await). JSON.stringify visits keys in order
     * and leaves out a key whose `toJSON` gives undefined, so the two extra keys start and stop the watch and never
     * reach the file.
     * @param {string} name
     * @param {Record<string, unknown>} value
     */
    timedJson(name, value) {
      let from = 0
      return {
        " start": { toJSON: () => void (from = now()) },
        ...value,
        " stop": { toJSON: () => void add(name, now() - from) },
      }
    },
    /** @returns {MeterReport} */
    report() {
      const at = Math.floor(now() / 1000)
      let lastMinute = 0
      for (let bucket = 0; bucket < 60; bucket++) if (second[bucket] >= 0 && at - second[bucket] < 60) lastMinute += spent[bucket]
      const up = Math.max(1, now() - started)
      const round = (/** @type {number} */ ms) => Math.round(ms * 1000) / 1000
      return {
        upMs: Math.round(up), totalMs: round(total), share: total / up, lastMinuteMs: round(lastMinute), lastMinuteShare: lastMinute / Math.min(up, 60000),
        parts: Object.fromEntries([...parts].map(([name, part]) => [name, { ms: round(part.ms), calls: part.calls }])),
      }
    },
  }
}
