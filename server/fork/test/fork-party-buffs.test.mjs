// @ts-check
// Bifrost fork, the forced-buff fix (a kept patch in the owner's server/bots/combat.mjs `decideSupport`, until he
// takes it; BR-003): a party "buff" command, or an MVP squad's gather, gives every party member one round of buffs.
// Before the fix the Priest cast Blessing on herself on every tick of the forced window, since `forceBuff` skipped
// the has-it-already check and she is always first in `partyAllies`. Through the owner's `decideAction`, recording
// each cast's status the way server/bots.mjs does after a `useSkill` (#setStatus with `statusMs`).
import assert from "node:assert/strict"
import { test } from "node:test"
import { buildSkills, efst, jobOf, skills } from "../../bots/builds.mjs"
import { decideAction } from "../../bots/combat.mjs"

const priest = /** @type {any} */ (jobOf("Priest"))
const self = 1
const leader = 2
const knight = 3

/**
 * A Priest in a party with a player (the leader) and a Knight, all in reach and unhurt, with no monsters about.
 * @param {{ learned?: number[], statuses?: Map<number, Map<number, number>> }} [options]
 */
function party({ learned, statuses = new Map() } = {}) {
  const me = { accountId: self, name: "Vaelane", jobId: priest.id, position: { x: 50, y: 50 }, hp: 5000, maxHp: 5000, sp: 2000, maxSp: 2000, dead: false }
  const members = new Map([
    [self, { accountId: self, name: "Vaelane", online: true, leader: false, map: "prontera" }],
    [leader, { accountId: leader, name: "Sohvi", online: true, leader: true, map: "prontera", hp: 4000, maxHp: 4000 }],
    [knight, { accountId: knight, name: "Knight", online: true, leader: false, map: "prontera", hp: 6000, maxHp: 6000 }],
  ])
  const units = new Map([
    [leader, { id: leader, kind: 0, name: "Sohvi", job: 4008, position: { x: 52, y: 51 } }],
    [knight, { id: knight, kind: 0, name: "Knight", job: 7, position: { x: 49, y: 52 } }],
  ])
  const skillMap = new Map(buildSkills(priest))
  const learnedSkills = learned ? new Map([...skillMap].filter(([id]) => learned.includes(id))) : skillMap
  return { me, members, units, learnedSkills, statuses }
}

/**
 * Runs the planner `ticks` times, 0.92 s apart (the pace of a Blessing with no after-cast delay, measured in the test
 * world), applying each cast as the bot does: its tracked status and Magnificat's timer. Returns the casts.
 * @param {ReturnType<typeof party>} world
 * @param {{ ticks: number, forceBuff: boolean, now?: number, lastMagniAt?: number }} run
 */
function cast(world, { ticks, forceBuff, now = 1_000_000, lastMagniAt = 0 }) {
  /** @type {{ skill: number, target: number }[]} */
  const casts = []
  for (let i = 0; i < ticks; i++, now += 920) {
    const action = decideAction({
      now, map: "prontera", job: priest, party: { members: world.members }, stance: "balanced", inventory: new Map(),
      cooldowns: new Map(), aggroTargets: new Map(), failedResTargets: new Map(), learnedSkills: world.learnedSkills,
      statuses: world.statuses, units: world.units, self: world.me, forceBuff, lastMagniAt,
    })
    if (!action) continue
    assert.equal(action.type, "useSkill")
    casts.push({ skill: action.skill, target: action.targetId })
    if (action.tag === "magnificat") lastMagniAt = now
    if (action.tracksStatus !== undefined) {
      if (!world.statuses.has(action.targetId)) world.statuses.set(action.targetId, new Map())
      world.statuses.get(action.targetId)?.set(action.tracksStatus, now + action.statusMs)
    }
  }
  return casts
}

test("a forced Blessing goes to the Priest, then to each party member, never to herself twice in a row", () => {
  const casts = cast(party({ learned: [skills.blessing] }), { ticks: 3, forceBuff: true })
  assert.deepEqual(casts.map(one => one.target), [self, leader, knight])
  assert.ok(casts.every(one => one.skill === skills.blessing))
})

test("a party buff command refreshes every buff on everyone once, also over an MVP gather's 15 seconds", () => {
  // Everyone carries buffs cast 100 seconds ago (by her or another Priest): the command refreshes them all.
  const now = 1_000_000
  const old = (/** @type {number} */ ms) => now - 100_000 + ms
  const statuses = new Map([self, leader, knight].map(id => [id, new Map([
    [efst.blessing, old(220_000)], [efst.incAgi, old(220_000)], [efst.kyrie, old(90_000)],
  ])]))
  // 17 ticks of 0.92 s: the 15 seconds the MVP squad's gather forces (server/bots.mjs, `forceBuffUntil = now + 15000`).
  const casts = cast(party({ statuses }), { ticks: 17, forceBuff: true, now, lastMagniAt: now - 10_000 })
  const each = casts.map(one => `${one.skill}>${one.target}`)
  assert.equal(new Set(each).size, each.length, `no buff twice on one member: ${each.join(", ")}`)
  for (const target of [self, leader, knight]) {
    assert.ok(each.includes(`${skills.blessing}>${target}`), `Blessing on ${target}`)
    assert.ok(each.includes(`${skills.agility}>${target}`), `Increase AGI on ${target}`)
    // Kyrie Eleison goes to the leader, the tank and herself (the owner's defPriority), which here is everyone.
    assert.ok(each.includes(`${skills.kyrie}>${target}`), `Kyrie Eleison on ${target}`)
  }
})

test("unforced upkeep is unchanged: fresh buffs are left alone, and missing ones are cast once each", () => {
  const casts = cast(party(), { ticks: 12, forceBuff: false })
  const each = casts.map(one => `${one.skill}>${one.target}`)
  assert.deepEqual(each, [
    `${skills.magnificat}>${self}`,
    `${skills.blessing}>${self}`, `${skills.agility}>${self}`,
    `${skills.blessing}>${leader}`, `${skills.agility}>${leader}`,
    `${skills.blessing}>${knight}`, `${skills.agility}>${knight}`,
    `${skills.kyrie}>${self}`, `${skills.kyrie}>${leader}`, `${skills.kyrie}>${knight}`,
  ])
})
