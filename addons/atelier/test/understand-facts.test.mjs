// @ts-check
// Being understood (spec 02, phase 2a): the fact readers as pure functions over plain views, with missing data.
// The gear formatter with card markers, level and class, the party rule, where it's going, buff eligibility,
// directions and their words, the part of town from a supplied grid size, places from his tables, and route phrases
// over a supplied graph built from the synthetic warps fixture, with the cache dropped when the graph's array
// changes. No server and no .bifrost: the install's names are the synthetic tables in data/understand-install.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { kafras } from "../../../server/bots/errands.mjs"
import { buildTravelGraph } from "../../../server/bots/travel.mjs"
import { installFixture } from "../scripts/understand-harness.mjs"
import { loadUnderstandContent } from "../server/society/understand/content.mjs"
import { installNames, readInstallTables } from "../server/society/understand/install.mjs"
import { compass, createRoutes, distanceWords, moreWords, needsWords, partOfTown, placeFacts } from "../server/society/understand/places.mjs"
import { buffPlan, cardsPhrase, gearFacts, goingFacts, isNoActMap, joinAnd, joinOr, keepsWhereaboutsPrivate, levelFacts, partyAnswer, withArticle } from "../server/society/understand/truth.mjs"

const names = installNames(await readInstallTables(installFixture))
const unit = await loadUnderstandContent()
const tables = /** @type {import("../server/society/understand/content.mjs").Tables} */ (unit.tables)
const roster = new Set(["Mira", "Galen", "Juno"])

test("names take the article a player would type", () => {
  assert.equal(withArticle("Zweihander", 10), "a +10 Zweihander")
  assert.equal(withArticle("Orcish Axe", 0), "an Orcish Axe")
  assert.equal(withArticle("Unicorn Horn", 0), "a Unicorn Horn", "the article goes by the sound")
  assert.equal(withArticle("Ulle's Cap", 0), "an Ulle's Cap")
  assert.equal(withArticle("Honor Gold Ring", 0), "an Honor Gold Ring")
  for (const one of ["Gladius", "Skin of Ventus", "Nemesis", "Book of Billows", "Kronos"]) assert.equal(withArticle(one, 9), `a +9 ${one}`, "one thing, though it ends in s")
  assert.equal(withArticle("Variant Shoes", 0), "Variant Shoes")
  assert.equal(withArticle("Variant Shoes", 9), "+9 Variant Shoes")
})

test("cards are counted and named; a slot marker that isn't a card is skipped", () => {
  assert.equal(cardsPhrase([4140, 4140, 4035, 0], names), "two Abysmal Knight Cards and a Hydra Card")
  // 255 marks a forged weapon and 254 a named one in RO's card slots: not cards, so not named.
  assert.equal(cardsPhrase([255, 0, 0, 0], names), "")
  assert.equal(cardsPhrase([254, 4073], names), "a Mantis Card")
})

test("the gear formatter: refine, name and counted cards per part; nothing on a part is null; unknown is undefined", () => {
  const gear = /** @type {Record<string, string | null | undefined>} */ (gearFacts([
    { id: 1171, refine: 10, location: 34, cards: [4140, 4140, 0, 0] },
    { id: 2376, refine: 9, location: 16, cards: [4105] },
    { id: 2621, refine: 0, location: 128, cards: [4073] },
    { id: 2234, refine: 0, location: 256 },
    { id: 2276, refine: 0, location: 512 },
  ], names))
  assert.ok(gear)
  assert.equal(gear.weapon, "a +10 Zweihander with two Abysmal Knight Cards in it")
  assert.equal(gear.shield, null, "a two-handed weapon is not a shield")
  assert.equal(gear.armor, "+9 Lord's Clothes with a Marc Card in them")
  assert.equal(gear.accessories, "a Ring with a Mantis Card in it")
  assert.equal(gear.headgear, "a Tiara and Angled Glasses")
  assert.equal(gear.garment, null)
  assert.equal(gear.cards, "two Abysmal Knight Cards, a Marc Card and a Mantis Card")
  assert.equal(gearFacts(undefined, names), undefined, "no inventory yet: the message goes to his code")
  const unknown = gearFacts([{ id: 9999, location: 2 }], names)
  assert.equal(unknown?.weapon, undefined, "an item the install doesn't name")
  assert.equal(gearFacts([], names)?.cards, null)
})

test("costume headgear is a fact of its own: what a player sees on the bot's head, upper first, without the word Costume", () => {
  const worn = [{ id: 2234, refine: 4, location: 256 }, { id: 32173, location: 2048 }, { id: 32101, location: 1024 }]
  const gear = gearFacts(worn, names)
  assert.equal(gear?.costume, "a Bunny Band and Glasses")
  assert.equal(gear?.headgear, "a +4 Tiara", "the real headgear is still its own part")
  assert.equal(gearFacts([{ id: 2234, location: 256 }], names)?.costume, null)
  assert.equal(gearFacts([{ id: 32999, location: 1024 }], names)?.costume, undefined, "a costume the install doesn't name")
})

test("a list of what a bot has joins with and; what it lacks joins with or", () => {
  assert.equal(joinAnd(["Blessing", "Increase AGI", "Gloria"]), "Blessing, Increase AGI and Gloria")
  assert.equal(joinOr(["Increase AGI", "Gloria"]), "Increase AGI or Gloria")
  assert.equal(joinOr(["Gloria"]), "Gloria")
})

test("level and class from the server's job id, the build's job level, and rebirth", () => {
  assert.deepEqual(levelFacts({ level: 92, jobId: 7, jobLevel: 50 }, names), { level: "92", job: "Knight", jobLevel: "50", trans: false })
  assert.equal(levelFacts({ level: 97, jobId: 4008 }, names).trans, true)
  assert.equal(levelFacts({ level: 97, jobId: 4008 }, names).jobLevel, undefined)
  assert.equal(levelFacts({ level: 50, jobId: 4047 }, names).job, undefined, "a class the install doesn't name is left out")
})

test("the party rule: his invite conditions and the hiring rule his worldPulse applies", () => {
  const asker = { name: "Tester", accountId: 9 }
  assert.equal(partyAnswer({}, roster, asker), "yes")
  assert.equal(partyAnswer({ role: "battleground" }, roster, asker), "battleground")
  assert.equal(partyAnswer({ companion: { owner: { accountId: 5, name: "Owner" } } }, roster, asker), "hired")
  assert.equal(partyAnswer({ companion: { owner: { accountId: 9, name: "Tester" } } }, roster, asker), "yes", "its own hirer may invite it")
  assert.equal(partyAnswer({ companion: { owner: { accountId: 9 }, benched: true } }, roster, asker), "hired", "a benched companion leaves any party")
  const playerParty = { members: [{ name: "Other", online: true, leader: true }, { name: "Mira", online: true }] }
  assert.equal(partyAnswer({ party: playerParty }, roster, asker), "inParty")
  assert.equal(partyAnswer({ party: { members: [{ name: "Other", online: false, leader: true }, { name: "Mira", online: true }] } }, roster, asker), "yes", "a leader offline is left")
  assert.equal(partyAnswer({ party: { members: [{ name: "Galen", online: true, leader: true }, { name: "Mira", online: true }] } }, roster, asker), "yes", "a party of bots is left for a player")
  assert.equal(partyAnswer({ party: { members: [{ name: "Tester", online: true, leader: true }, { name: "Mira", online: true }] } }, roster, asker), "withYou")
})

test("a hired or partied bot keeps where it is from anyone outside that party", () => {
  const stranger = { name: "Stranger" }
  assert.equal(keepsWhereaboutsPrivate({ companion: { owner: { accountId: 1 } } }, roster, stranger), true)
  assert.equal(keepsWhereaboutsPrivate({ accountId: 2, party: { members: [{ name: "Player", online: true, accountId: 1 }, { name: "Mira", accountId: 2, online: true }] } }, roster, stranger), true)
  assert.equal(keepsWhereaboutsPrivate({ accountId: 2, party: { members: [{ name: "Stranger", online: true, accountId: 1 }, { name: "Mira", accountId: 2, online: true }] } }, roster, stranger), false)
  assert.equal(keepsWhereaboutsPrivate({}, roster, stranger), false)
})

test("where it's going: the errand's step, a quest, an MVP hunt, a tour, a route, home, resting, or nothing", () => {
  assert.deepEqual(goingFacts({ map: "prontera", errand: { kind: "town", step: "shop" } }, names), { kind: "shop", place: "the Tool Dealer" })
  assert.deepEqual(goingFacts({ map: "prontera", errand: { kind: "town", step: "save" } }, names), { kind: "save", place: "the Kafra" })
  assert.deepEqual(goingFacts({ map: "prontera", errand: { kind: "quest", giver: { npc: "Langry", map: "gef_fild10", mob: 1023 } } }, names), { kind: "quest", giver: "Langry", monster: "Orc Warrior", map: "Geffen Field" })
  assert.deepEqual(goingFacts({ map: "prontera", errand: { kind: "mvp", mvp: { mob: 1150, map: "payon" } } }, names), { kind: "mvp", monster: "Moonlight Flower", map: "Payon" })
  assert.deepEqual(goingFacts({ map: "prontera", errand: { kind: "biolab" } }, names), { kind: "unknown" }, "a kind the fork doesn't know")
  assert.deepEqual(goingFacts({ map: "prontera", errand: { kind: "quest", giver: { npc: "Someone", mob: 4 } } }, names), { kind: "unknown" }, "a monster with no name")
  assert.deepEqual(goingFacts({ map: "prontera", explore: "gef_fild10" }, names), { kind: "explore", map: "Geffen Field" })
  assert.deepEqual(goingFacts({ map: "geffen", routeGoal: "prontera", home: "prontera" }, names), { kind: "home", map: "Prontera" })
  assert.deepEqual(goingFacts({ map: "geffen", routeGoal: "payon" }, names), { kind: "travel", map: "Payon" })
  assert.deepEqual(goingFacts({ map: "prontera", resting: true }, names), { kind: "rest" })
  assert.deepEqual(goingFacts({ map: "prontera" }, names), { kind: "nothing" })
})

test("buff eligibility: learned, reaching a player outside a party, SP kept back, and the bot's state", () => {
  const buffs = tables.buffs
  const of = (/** @type {string[]} */ ids) => ids.map(id => /** @type {import("../server/society/understand/content.mjs").BuffRow} */ (buffs.find(buff => buff.id === id)))
  const priest = { map: "prontera", sp: 500, maxSp: 600, skills: new Map([[34, 10], [29, 10], [74, 5]]) }
  const plan = buffPlan(priest, of(["blessing", "agility", "magnificat", "kyrie"]))
  assert.equal(plan.state, "free")
  assert.deepEqual(plan.buffs.map(buff => buff.status), ["cast", "cast", "partyOnly", "missing"])
  // 25% of 600 is kept back: from 220 SP, Blessing 10 (64) leaves 156, and Increase AGI 10 (45) would leave 111,
  // under 150, so it waits.
  const low = buffPlan({ ...priest, sp: 220 }, of(["blessing", "agility"]))
  assert.deepEqual(low.buffs.map(buff => buff.status), ["cast", "lowSp"])
  assert.equal(buffPlan({ ...priest, map: "prtg_cas01" }, of(["blessing"])).state, "noActMap")
  assert.equal(buffPlan({ ...priest, map: "bat_a01" }, of(["blessing"])).state, "noActMap")
  assert.equal(buffPlan({ ...priest, map: "pvp_y_1-2" }, of(["blessing"])).state, "noActMap")
  assert.equal(buffPlan({ ...priest, inParty: true }, of(["blessing"])).state, "withSomeone")
  assert.equal(buffPlan({ ...priest, fighting: true }, of(["blessing"])).state, "fighting")
  assert.equal(buffPlan({ ...priest, away: true }, of(["blessing"])).state, "away")
  assert.equal(buffPlan({ ...priest, skills: undefined }, of(["blessing"])).state, "noSkills")
  assert.equal(isNoActMap("guild_vs1"), true)
  assert.equal(isNoActMap("prontera"), false)
})

test("directions, distances in words, and the part of town by compass from the map's middle", () => {
  assert.equal(compass({ x: 100, y: 100 }, { x: 100, y: 150 }), "north")
  assert.equal(compass({ x: 100, y: 100 }, { x: 60, y: 60 }), "south-west")
  assert.equal(compass({ x: 100, y: 100 }, { x: 140, y: 110 }), "east")
  assert.equal(distanceWords(10), "just over there")
  assert.equal(distanceWords(50), "a short walk")
  assert.equal(distanceWords(51), "a fair walk")
  const size = { width: 300, height: 300 }
  assert.equal(partOfTown({ x: 150, y: 150 }, size), "the middle of town")
  assert.equal(partOfTown({ x: 20, y: 280 }, size), "the north-west of town")
  assert.equal(partOfTown({ x: 150, y: 20 }, size), "the south of town")
  assert.equal(moreWords(4), "four more")
})

test("what a job change needs, in the install's words", () => {
  assert.equal(needsWords({ jobLevel: 40, job: 2 }, names), "job level 40 as a Mage")
  assert.equal(needsWords({ jobLevel: 10, job: 0 }, names), "job level 10 as a Novice")
  assert.equal(needsWords({ baseLevel: 99, jobLevel: 50 }, names), "base level 99 and job level 50")
  assert.equal(needsWords({ jobLevel: 40, job: 4046 }, names), undefined, "a class the install doesn't name")
})

const warps = JSON.parse(readFileSync(path.join(installFixture, "warps.json"), "utf8"))

test("places from his tables: the nearest Kafra and how many more, a Tool Dealer's street door, helpers only when seen", () => {
  const view = { map: "prontera", origin: { x: 150, y: 180 }, fromPlayer: true, size: { width: 312, height: 392 } }
  const context = { places: tables.places, names }
  const kafra = placeFacts("kafra", view, context)
  assert.equal(kafra.kind, "here")
  assert.equal(kafra.others, moreWords(kafras.prontera.spots.length - 1))
  assert.ok(kafra.direction && kafra.distance && kafra.where)
  const dealer = placeFacts("tooldealer", view, context)
  assert.equal(dealer.kind, "door", "Prontera's Tool Dealer is inside, through a door on the street")
  assert.equal(placeFacts("kafra", { ...view, map: "rachel" }, context).kind, "unknown", "no Kafra in his table: never said absent")
  assert.equal(placeFacts("warper", view, context).kind, "unknown", "a helper nobody saw is never named")
  const seen = placeFacts("warper", { ...view, seen: (helper, map) => (helper === "warper" && map === "prontera" ? [{ x: 159, y: 192 }] : []) }, context)
  assert.equal(seen.kind, "here")
  assert.equal(seen.name, "Warper")
  assert.equal(placeFacts("tooldealer", { ...view, map: "izlude" }, context).kind, "unknown", "Izlude's dealer is reached through other rooms")
})

test("job change places, dungeons and towns: on this map, a vouched first step, or only the town", () => {
  const routes = createRoutes(buildTravelGraph(warps), names)
  const context = { places: tables.places, names, routes }
  const inProntera = { map: "prontera", origin: { x: 150, y: 180 }, fromPlayer: false, size: { width: 312, height: 392 } }
  const knight = placeFacts("job:knight", inProntera, context)
  assert.equal(knight.kind, "door")
  assert.equal(knight.needs, "job level 40 as a Swordman")
  const wizard = placeFacts("job:wizard", inProntera, context)
  assert.equal(wizard.kind, "route")
  assert.equal(wizard.town, "Geffen")
  assert.equal(wizard.routeFirst, "ask the Kafra to send you")
  assert.equal(wizard.routeTo, "Geffen")
  const orc = placeFacts("dungeon:orc", inProntera, context)
  assert.equal(orc.kind, "route")
  assert.equal(orc.town, "Geffen")
  assert.equal(placeFacts("dungeon:orc", { ...inProntera, map: "orcsdun01" }, context).kind, "already")
  const izlude = placeFacts("town:izlude", inProntera, context)
  assert.equal(izlude.kind, "route")
  assert.equal(izlude.routeArrives, true)
  assert.equal(placeFacts("town:prontera", inProntera, context).kind, "already")
  // Without a way the fork vouches for, only the town it is reached from.
  const nowhere = placeFacts("dungeon:orc", { ...inProntera, map: "alberta" }, { places: tables.places, names, routes: createRoutes(new Map(), names) })
  assert.equal(nowhere.kind, "town")
  assert.equal(nowhere.town, "Geffen")
})

test("a walk out of town is named by the exit's side, and a Warper only where one was seen", () => {
  const graph = buildTravelGraph({ prontera: [[156, 22, "prt_fild08"]], prt_fild08: [[170, 375, "prontera"]] })
  const routes = createRoutes(graph, names)
  const walk = routes.first("prontera", "prt_fild08", { size: { width: 312, height: 392 } })
  assert.deepEqual(walk, { kind: "walk", first: "head out the south exit", to: "Prontera Field", arrives: true })
  assert.equal(routes.first("prontera", "nowhere"), undefined)
  const warper = createRoutes(buildTravelGraph({}), names).first("izlude", "payon", { warper: { position: { x: 132, y: 120 }, mode: "all" } })
  assert.equal(warper?.kind, "warper")
})

test("the route cache answers again from memory, and drops an entry when the graph's array for the start changes", () => {
  const graph = buildTravelGraph(warps)
  const routes = createRoutes(graph, names)
  const first = routes.first("prontera", "geffen")
  assert.equal(routes.size(), 1)
  assert.equal(routes.first("prontera", "geffen"), first, "the same answer, from the cache")
  // His updateTopology clears the Map and sets new arrays: the old entry no longer matches and is worked out again.
  const rebuilt = buildTravelGraph({})
  graph.clear()
  for (const [map, edges] of rebuilt) graph.set(map, edges)
  const again = routes.first("prontera", "geffen")
  assert.notEqual(again, first)
  assert.equal(again?.kind, "kafra")
  assert.equal(routes.size(), 1)
})

test("the route cache keys by where an exit is measured from, and never keeps a missing answer", () => {
  const graph = buildTravelGraph({ prontera: [[156, 22, "prt_fild08"]], prt_fild08: [[170, 375, "prontera"]] })
  const routes = createRoutes(graph, names)
  // With no map size the exit's side is measured from the asker: two askers on either side hear different sides.
  const north = routes.first("prontera", "prt_fild08", { origin: { x: 156, y: 300 } })
  const south = routes.first("prontera", "prt_fild08", { origin: { x: 156, y: 5 } })
  assert.equal(north?.first, "head out the south exit")
  assert.equal(south?.first, "head out the north exit")
  assert.equal(routes.size(), 2)
  assert.equal(routes.first("prontera", "nowhere"), undefined)
  assert.equal(routes.size(), 2, "the miss is not kept")
})
