// The previewer's job lines: the reader in tools/job-lines.mjs on a small Lua script in the client's own shape
// (synthetic, not the game's file), and the committed job-lines.json the page reads.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { readJobParents } from "../tools/job-lines.mjs"

const script = Buffer.from(`
JOBID = { JT_NOVICE = 0, JT_SWORDMAN = 1, JT_KNIGHT = 7, JT_KNIGHT_H = 4008, JT_RUNE_KNIGHT = 4054, JT_RUNE_KNIGHT_H = 4060 }
JOB_INHERIT_LIST = {
  [JOBID.JT_SWORDMAN] = JOBID.JT_NOVICE,
  [JOBID.JT_KNIGHT] = JOBID.JT_SWORDMAN,
  [JOBID.JT_KNIGHT_H] = JOBID.JT_KNIGHT,
  [JOBID.JT_RUNE_KNIGHT] = JOBID.JT_KNIGHT,
}
JOB_INHERIT_LIST2 = {
  [JOBID.JT_RUNE_KNIGHT_H] = JOBID.JT_KNIGHT_H,
  [JOBID.JT_KNIGHT] = JOBID.JT_NOVICE,
}
`, "latin1")

test("reads each job's parent from the client's inheritance lists", () => {
  assert.deepEqual(readJobParents(script), { 1: 0, 7: 1, 4008: 7, 4054: 7, 4060: 4008 }, "the first list wins where both name a job")
  assert.deepEqual(readJobParents(undefined), {})
})

test("a table keyed 1, 2, 3 ... keeps its ids", () => {
  assert.deepEqual(readJobParents(Buffer.from("JOB_INHERIT_LIST = { [1] = 0, [2] = 0, [3] = 0 }", "latin1")), { 1: 0, 2: 0, 3: 0 })
})

test("the committed table leads each first class from Novice and each job on from its own", async () => {
  const parents = JSON.parse(await readFile(new URL("../web/job-lines.json", import.meta.url), "utf8"))
  for (const first of [1, 2, 3, 4, 5, 6]) assert.equal(parents[first], 0)
  assert.equal(parents[7], 1, "Knight comes from Swordman")
  assert.equal(parents[4008], 7, "Lord Knight from Knight")
  assert.equal(parents[4054], 7, "Rune Knight from Knight")
  assert.equal(parents[13], undefined, "a mounted Knight is placed by its name, not by this table")
  for (const [id, parent] of Object.entries(parents)) assert.ok(Number.isInteger(parent) && /^\d+$/.test(id))
})
