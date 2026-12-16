// The fork's living world (spec 01, "The out-of-place fix"): addons/atelier/server/society/fix.mjs drops his five
// place-bound lines where their place isn't, keeps them where it is, and lets every other line pass, his untagged
// lines and other pools included. It reads his lines from his live pools and fails open.
import assert from "node:assert/strict"
import test from "node:test"
import { roles } from "../../../server/bots/builds.mjs"
import { lines } from "../../../server/bots/social.mjs"
import { loadContent } from "../server/society/cards.mjs"
import { createFix } from "../server/society/fix.mjs"

const content = await loadContent()
const fix = createFix({ lines, roles, content })
/** Whether the fix keeps `text` said on `map` at x, y. */
const keeps = (/** @type {string} */ text, /** @type {string} */ map, /** @type {number} */ x, /** @type {number} */ y) => fix.check(text, map, { x, y }).keep

test("\"The fountain is busy today.\" needs a fountain in the town", () => {
  const line = "The fountain is busy today."
  assert.ok(keeps(line, "prontera", 60, 330), "anywhere in Prontera")
  assert.ok(!keeps(line, "rachel", 65, 130), "his district name there is not evidence of a fountain")
  assert.ok(!keeps(line, "louyang", 217, 100), "Louyang has none")
  assert.ok(keeps(line, "aldebaran", 140, 131), "Al De Baran has four, seen in the test world")
  assert.ok(!keeps(line, "payon", 152, 230), "Payon has none")
  assert.ok(!keeps(line, "prt_fild08", 200, 200), "nor has a field")
})

test("\"Free Blessing and Increase AGI by the fountain!\" needs a fountain nearby", () => {
  const line = "Free Blessing and Increase AGI by the fountain!"
  assert.ok(keeps(line, "prontera", 156, 191), "on the fountain's south rim")
  assert.ok(keeps(line, "prontera", 139, 204), "on its west side")
  assert.ok(!keeps(line, "prontera", 226, 311), "not by the church")
  assert.ok(!keeps(line, "prontera", 156, 78), "nor at the south gate")
  assert.ok(!keeps(line, "louyang", 217, 100))
})

test("\"Which way is Geffen from here?\" needs to be outside Geffen", () => {
  const line = "Which way is Geffen from here?"
  assert.ok(!keeps(line, "geffen", 119, 59))
  assert.ok(keeps(line, "prontera", 156, 191))
  assert.ok(keeps(line, "gef_fild07", 100, 100), "a field outside Geffen is outside Geffen")
})

test("\"Heading to Payon after this, anyone coming?\" needs to be outside Payon", () => {
  const line = "Heading to Payon after this, anyone coming?"
  assert.ok(!keeps(line, "payon", 152, 230))
  assert.ok(keeps(line, "alberta", 117, 56))
  assert.ok(keeps(line, "pay_dun00", 50, 50))
})

test("\"Anyone else hunting down here?\" needs to be outside a town, since hunter-role bots idle in towns too", () => {
  const line = "Anyone else hunting down here?"
  assert.ok(!keeps(line, "izlude", 128, 114))
  assert.ok(!keeps(line, "xmas", 147, 134), "Lutie is a town too")
  assert.ok(keeps(line, "prt_fild08", 200, 200))
  assert.ok(keeps(line, "pay_dun00", 50, 50))
})

test("his untagged lines, retired ones included, and his other pools pass untouched", () => {
  for (const pool of [...roles, "errandShop", "errandStorage", "errandSave", "backToTown"]) {
    for (const text of /** @type {string[]} */ (lines[pool])) {
      const card = content.upstreamByText.get(text)
      if (card?.place.length) continue
      assert.ok(keeps(text, "louyang", 217, 100), `${pool}: ${text}`)
      assert.equal(fix.poolOf(text), pool)
    }
  }
  assert.ok(keeps("Hi, Ann!", "louyang", 1, 1), "greetings carry a player's name and pass as they are")
  assert.ok(keeps("Party heading to the fountain, who's in?", "louyang", 1, 1), "a line of another pool passes, even naming a fountain")
  assert.equal(fix.poolOf("Hi, Ann!"), undefined)
})

test("his lines are recognised from his live pools: a new line is his at once, and passes until it's tagged", () => {
  const pools = { ...lines, wanderer: [...lines.wanderer, "The fountain is new today."] }
  const live = createFix({ lines: pools, roles, content })
  assert.equal(live.poolOf("The fountain is new today."), "wanderer")
  assert.ok(live.check("The fountain is new today.", "louyang", { x: 1, y: 1 }).keep, "untagged, it passes as his")
  pools.wanderer.push("Another new line.")
  assert.equal(live.poolOf("Another new line."), undefined)
  live.refresh()
  assert.equal(live.poolOf("Another new line."), "wanderer", "refresh reads his pools again")
})

test("the fix fails open: on any error the line is kept", () => {
  const broken = createFix({ lines, roles, content: { ...content, places: /** @type {any} */ (null) } })
  assert.ok(broken.check("The fountain is busy today.", "louyang", { x: 1, y: 1 }).keep)
  assert.ok(fix.check("The fountain is busy today.", "louyang", /** @type {any} */ (null)).keep)
})
