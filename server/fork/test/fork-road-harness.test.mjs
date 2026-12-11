// @ts-check
// The fork's living world, spec 07 phase A1: the synthetic stream (scripts/fork/road-harness.mjs) runs through the
// real record of events, writes records, and keeps the listener cheap. The bound here is loose, since test machines
// vary; the harness itself prints the share of a core at 2,000 bots, which spec 07 budgets at 0.5%.
import assert from "node:assert/strict"
import test from "node:test"
import { runHarness } from "../../../scripts/fork/road-harness.mjs"

test("the synthetic stream runs through the record, writes deaths, and costs the listener little per event", async () => {
  const result = await runHarness({ bots: 200, seconds: 10, maps: 10 })
  assert.ok(result.events > 200 * 10 * 8, `the stream ran (${result.events} events)`)
  assert.ok(result.records > 0, "deaths were written")
  assert.ok(result.usPerEvent < 3, `the listener took ${result.usPerEvent} µs an event`)
})
