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
// The rest of what `npm start` and the bot process load, so a module that cannot load without the fork shows here.
await load("../../server/bots.mjs")
await load("../../server/admin.mjs")
await load("../../server/spectate.mjs")
await load("../../server/locale/build.mjs")

const strip = (/** @type {any[]} */ roster) => roster.map(({ password, ...bot }) => bot)
const saved = savedFile ? JSON.parse(readFileSync(savedFile, "utf8")) : []
// An item his table translates (1864, line 0), installed once in English and once lost to a missing font.
const table = Buffer.from('tbl = { [1864] = { identifiedDescriptionName = { "Installed English" } }, [1865] = { identifiedDescriptionName = { "?? ??? 5% ??." } } }')

process.stdout.write(JSON.stringify({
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
