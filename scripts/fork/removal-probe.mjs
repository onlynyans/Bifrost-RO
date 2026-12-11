// @ts-check
// Bifrost fork: what the owner's game plans and builds, printed as JSON, for the removal test
// (server/fork/test/fork-removal.test.mjs). It runs with the fork's folders hidden (scripts/fork/without-fork.mjs),
// so it imports only his modules, and the test compares its answer with the fork's functions applied to it.
//
//   node --import ./scripts/fork/without-fork.mjs scripts/fork/removal-probe.mjs <saved roster.json>
import { readFileSync } from "node:fs"

const [savedFile] = process.argv.slice(2)
// Built from a URL, so the fork's type check does not follow them into his modules.
const load = (/** @type {string} */ file) => import(new URL(file, import.meta.url).href)
const builds = await load("../../server/bots/builds.mjs")
const world = await load("../../server/bots/world.mjs")
const cities = await load("../../server/bots/cities.mjs")
const scale = await load("../../server/bots/scale.mjs")
const translations = await load("../../server/locale/item-translations.mjs")
const items = await load("../../server/locale/items.mjs")
const combat = await load("../../server/bots/combat.mjs")
// The rest of what `npm start` and the bot process load, so a module that cannot load without the fork shows here.
await load("../../server/bots.mjs")
await load("../../server/admin.mjs")
await load("../../server/spectate.mjs")
await load("../../server/locale/build.mjs")

const strip = (/** @type {any[]} */ roster) => roster.map(({ password, ...bot }) => bot)
const saved = savedFile ? JSON.parse(readFileSync(savedFile, "utf8")) : []
// An item his table translates (1864, line 0), installed once in English and once lost to a missing font.
const table = Buffer.from('tbl = { [1864] = { identifiedDescriptionName = { "Installed English" } }, [1865] = { identifiedDescriptionName = { "?? ??? 5% ??." } } }')

// More classes (phase A): the decision of each of his jobs in one fight (a Golem beside it, a party with a Lord
// Knight), so the removal test can compare it with the fork present and its switch off.
const decisions = builds.jobs.map((/** @type {any} */ job) => {
  const ctx = {
    now: 1000000, map: "prt_fild08", grid: { width: 40, height: 40, cells: new Uint8Array(1600).fill(1) }, job, anchor: { x: 20, y: 20 }, stance: "balanced",
    self: { accountId: 100, name: "Bot", jobId: job.id, position: { x: 20, y: 20 }, hp: 9000, maxHp: 9000, sp: 600, maxSp: 600, dead: false, opt1: 0, opt2: 0, spirits: 5 },
    party: { name: "Party", members: new Map([[100, { accountId: 100, name: "Bot", job: job.id, online: true, x: 20, y: 20, hp: 9000, maxHp: 9000 }], [200, { accountId: 200, name: "Hero", job: 4008, online: true, leader: true, x: 19, y: 20, hp: 9000, maxHp: 9000 }]]) },
    units: new Map([[5000, { id: 5000, kind: 5, job: 1040, position: { x: 21, y: 20 }, maxHp: 5000, dead: false }]]),
    inventory: new Map([[1, { index: 1, id: 1750, count: 500 }]]), learnedSkills: new Map(builds.buildSkills(job)),
    statuses: new Map(), cooldowns: new Map(), aggroTargets: new Map(), zeny: 5000000,
  }
  const action = combat.decideAction(ctx)
  return [job.name, action ? { type: action.type, skill: action.skill, targetId: action.targetId } : null]
})
// A Whitesmith the fork set up, saved in his roster as a Blacksmith: his provisioning writes his own class ids only.
const smith = saved.find((/** @type {any} */ bot) => bot.job === "Blacksmith")
const provisioned = smith ? builds.batchCharacterStatements([], [{ bot: builds.planRoster(saved.length, saved).find((/** @type {any} */ bot) => bot.username === smith.username), charId: 1 }]) : ""

process.stdout.write(JSON.stringify({
  jobs: builds.jobs.map((/** @type {any} */ job) => [job.name, job.id]),
  battlegroundGroups: builds.battlegroundGroups,
  decisions,
  provisionedClasses: [...provisioned.matchAll(/class=(\d+)/g)].map(match => Number(match[1])),
  homeLayout: world.homeLayout,
  botNames: world.botNames,
  townZones: world.townZones,
  cityDistricts: cities.cityDistricts,
  maxBots: scale.MAX_BOT_COUNT,
  itemTranslations: [...translations.itemTranslations].map(([id, lines]) => [id, [...lines]]),
  itemText: Object.fromEntries([...items.readItemInfo(table)].map(([id, entry]) => [id, entry.description])),
  roster: strip(builds.planRoster(1000)),
  replanned: strip(builds.planRoster(saved.length, saved)),
  battleground: strip(builds.planBattlegroundRoster(builds.battlegroundRosterSize, [], "standard")),
}))
