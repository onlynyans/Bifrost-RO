// @ts-check
// The town headcount (addons/population-engine/scripts/headcount.mjs): @whomap3's lines sorted into Bifrost bots, Population Engine shells
// and people, the counting character left out, and the table it prints.
import assert from "node:assert/strict"
import test from "node:test"
import { formatTable, isShellAccount, sortPlayers } from "../scripts/headcount.mjs"

test("players are sorted by shell account id, then by the bot roster, and the counter leaves itself out", () => {
  const lines = [
    "(CID:95000935/AID:95000935)Name: Tohumi| Location: prontera 160 116",
    "(CID:150010/AID:2000010)Name: Brynn| Location: prontera 150 180",
    "(CID:150011/AID:2000011)Name: A Friend| Location: prontera 151 181",
    "(CID:150099/AID:2000099)Name: Headcount1a2b| Location: prontera 155 185",
    "3 players found in map 'prontera'.",
  ]
  assert.deepEqual(sortPlayers(lines, new Set(["Brynn"]), "Headcount1a2b"), { bots: 1, shells: 1, people: 1 })
  assert.equal(isShellAccount(94999999), false)
  assert.equal(isShellAccount(99999999), true)
})

test("the table shows towns with anyone in them, bots and shells together, and the totals", () => {
  const table = formatTable([
    { town: "prontera", bots: 40, shells: 300, people: 2 },
    { town: "einbroch", bots: 0, shells: 0, people: 0 },
    { town: "izlude", bots: 10, shells: 100, people: 0 },
  ])
  const lines = table.split("\n")
  assert.match(lines[0], /Town\s+Bots\s+Shells\s+Bots\+shells\s+People/)
  assert.match(lines[1], /^prontera\s+40\s+300\s+340\s+2$/)
  assert.ok(!table.includes("einbroch"), "an empty town is left out")
  assert.match(lines.at(-1) ?? "", /^All towns\s+50\s+400\s+450\s+2$/)
})
