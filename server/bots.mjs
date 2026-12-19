// Bot players: ordinary accounts that sign in through the same bridge as a browser and live in the world.
// Each bot runs a real GameSession (client/session.mjs) in Node with:
//   - Full Pre-Renewal builds (+7 gear, class skills, Basic Skill Lv.9, weight-safe potions/gemstones/arrows)
//   - Server-exact multi-leg A* movement (client/pathfinding.mjs), facing turns, emotes, and town routines
//   - Party Mode: auto-accepts player party invites, follows the leader across maps & Endless Tower (1F-102F),
//     obeys natural party/whisper commands, and runs tactical Pre-Renewal class AI (High Priest res/heals/buffs,
//     Tank aggro peeling & Devotion, High Wizard AoE clusters, Sniper kiting, Professor SP battery & Spell Breaker,
//     Champion Zen->Fury->Asura, and emergency potions / Token of Siegfried).
//   - Errands with rAthena's own NPCs (bots/errands.mjs): saving and storage at a Kafra, selling loot and buying
//     wings and potions at a Tool Dealer, hunting parties of bots that go out from town and come back, and
//     hunting quests from the NPCs on the fields, counted in the Quest Log (bots/quests.mjs).
import { levelingParty, expeditionGround, battleLine, squadAction } from "./bots/squads.mjs"
import { workshop, workshopTrip, workshopTick, workshopEvent } from "./bots/workshop.mjs"
import { careerJob, train, trainingGround } from "./bots/careers.mjs"
import { marketEvent, marketTick, merchants, purchaseReceipt } from "./bots/market.mjs"
import { marketBook } from "./world/economy.mjs"
import { worldStore } from "./world/store.mjs"
import { createWorldWorker } from "./world/worker.mjs"
import { createLife, remember, chooseLifeGoal, memoryGreeting } from "./world/life.mjs"
import { database, provisionRoster } from "./bots/provision.mjs"
import { shop, kafra } from "./bots/services.mjs"
import { talkNpc } from "./bots/dialogue.mjs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { isMvpMob } from "../client/mvp.mjs"
import { nonStackableKinds } from "../client/state.mjs"
import {
  accountStatements, batchAccountStatements, batchCharacterStatements, batchLoadoutStatements, botNames, buffs,
  buildInventory, buildSkills, buildVersion, cards, consumables, efst, emotes, fitsLevel, gearScore, homunculusSpecFor,
  homunculusStatements, homunculusTemplates, huntZones, isTranscendent, jobOf, jobs, levelOf, places, planBattlegroundRoster,
  planRoster, quote, roles, seeded, setupStatements, skills, townSpots, townZones, wear, worldZoneFor,
} from "./bots/builds.mjs"
import {
  battleSpot, battleView, battlegroundQueues, chooseForQueue, dangerAt, defenderReach, dutyFor, dutyPoint, enemyBaseFor,
  castWindowMs, escapeCell, flankCell, freshFieldState, freshTeamPlan, hasObjectives, isBattlegroundMap, nearestEnemy,
  nearestSighting, noteAnnouncement, noteArea, noteDanger, noteOpened, noteSightings, objectiveFocus, openCellNear,
  ownBaseFor, queueForMap, queueWants, raiderReach, refugeFor, retreating, sideFor, teamFocus, teamShape,
  marchIndependently, unstackCell, withBattlefieldWalls,
} from "./bots/battle.mjs"
import { createAidPlan } from "./bots/recovery.mjs"
import { applyEquipment, chooseGearHunt, equipmentPlan, equipmentResult, independent, refineArmor } from "./bots/progression.mjs"
import { loadCombatData } from "./bots/elements.mjs"
import { afterCastDelays, buffsLeft, companionRecovery, decideAction, decideHomunculus, decideSurvival, findItem, missingItemCauses, orderedBuff, partyAllies, regroupAfterDefeat, reuseDelays, undeadMobs, visibleMonsters } from "./bots/combat.mjs" // Atelier: Heal on the Undead (a kept patch).
import { battleMove, lineOf, nextBuff, playbookOf } from "./bots/playbooks.mjs"
import {
  canReach, distance, facingDirection, findDenseCluster, findNamedNpc, findReachablePortal, formationSpot,
  facingAfter, followRoute, hasLineOfSight, isInstanceMap, isTowerMap, isWalkable, kiteCell, nearest, normalizeMapName, planPortalWalk, planWalk,
  portalSprites, stepToward, towerGateFor, trackWalks, walkDurationMs, wanderTarget, withoutDoors,
} from "./bots/navigation.mjs"
import {
  baseTownFor, chooseErrand, healingPotions, kafraNpcSprites, kafras, partyName, pickCompanions,
  potionCount, sellable, storable, supplyVendor, toolDealers,
} from "./bots/errands.mjs"
import {
  applyQuestEvent, chooseQuest, huntFor, pickCount, questDone, questFailed, questItems, sparedMonsters,
} from "./bots/quests.mjs"
import { routineRole } from "./bots/world.mjs"
import { createGuilds, guildFounders } from "./bots/guilds.mjs"
import { adventureItems, adventureLine, adventureStep, chooseAdventure, parseAdventureProgress } from "./bots/adventures.mjs"
import { ChatPacer, companionCommand, lines, nameIn, parseCommand, socialReply } from "./bots/social.mjs"
import { buffOrder, givenKey, listBuffs, readBuffRequest, shareBuffs, supportBuffs } from "./bots/buffs.mjs"
import { createLlmResponder, defaultLlmConfig } from "./bots/llm.mjs"
import { canClear, chooseWorldHunt, chooseWorldSquad, engageWalk, loadMvpCatalog, noteBossDanger, worldHuntRules, searchWaypoints, spawnArea } from "./bots/mvps.mjs"
import { stillness } from "./bots/telemetry.mjs"
import { siegeView, isCastleMap, emperiumId, forbiddenInCastle } from "./bots/siege.mjs"
import { castleWaypoint, emperiumSpots, loadCastleWarps, loadRoomWarps, parseGuildOrder } from "./bots/castles.mjs"
import {
  buildTravelGraph, isTransitBlocked, kafraSprites, kafraTeleports, loadPortalAreas, loadWorldWarps, nearestSpot,
  edgeKey, officialTransitNpcs, planWorldRoute, warperDungeonMenus, warperFieldMenus, warperSpots, warperTownPatterns, worldCostsFrom,
} from "./bots/travel.mjs"
import { biolabCamps, canEnterBiolab3, chooseBiolabSquad, isBiolab3, noteGroundProtection } from "./bots/biolab.mjs"
import { districtsFor, pickCityDistrict, pickNeighborCity, pickUncrowdedCell } from "./bots/cities.mjs"
import {
  branchRules, canCastAbracadabra, canPopNextBranch, chooseBranchSquad, chooseHocusSquad,
  decideHocusMemberAction, hasAbracadabra, hasBloodyBranch, hasDeadBranch, hocusRules, pickEventField,
} from "./bots/events.mjs"
import { adaptiveTickScale, createBotIndex, createSharedGridCache, loginWaveTuning, pruneTimedMap } from "./bots/scale.mjs"

export {
  ChatPacer, accountStatements, batchAccountStatements, batchCharacterStatements, batchLoadoutStatements, botNames,
  buffs, buildInventory, buildSkills, buildTravelGraph, buildVersion, canReach, cards, consumables, decideAction,
  decideHomunculus, decideSurvival, distance, efst, emotes, facingDirection, findDenseCluster, findItem, findNamedNpc,
  findReachablePortal, formationSpot, hasLineOfSight, homunculusSpecFor, homunculusStatements, homunculusTemplates,
  huntZones, isInstanceMap, isTowerMap, isTransitBlocked, isWalkable, jobOf, jobs, kafraSprites, kafraTeleports,
  kiteCell, lines, loadWorldWarps, nearest, nearestSpot, normalizeMapName, officialTransitNpcs, parseCommand, places,
  planRoster, planWorldRoute, portalSprites, roles, seeded, setupStatements, skills, socialReply, stepToward,
  towerGateFor, townSpots, townZones, visibleMonsters, wanderTarget, warperDungeonMenus, warperFieldMenus,
  warperSpots, warperTownPatterns, wear, worldZoneFor,
}

export { database }
// How long the map server has to answer a request for a skill: both run on the host, and a party turn lasts 450 ms.
const buffAnswerMs = 400
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const between = (low, high, random = Math.random) => low + random() * (high - low)
const pick = (list, random) => list[Math.floor(random() * list.length)]

// Landmark NPC sprites in Prontera / Alberta / Endless Tower.
const npcSprites = {
  warper: 811,
  townWarper: 721,
  healer: 909,
  towerStone: 406,
  invisibleNpc: 844,
}

/**
 * Signs `count` bots in through the bridge at `url` (with the host's invite `token`) and keeps them busy until
 * `stop()` is called. `GameSession` reads the bridge's address from `globalThis.location`, so this runs in a
 * process of its own (scripts/bots.mjs).
 */
export async function runBots({
  url, token, count, root, log = console.log, cells, roster: customRoster, warps, allowWarper = true, battleground,
  telemetry,
}) {
  const { GameSession } = await import("../client/session.mjs")
  const loginCodec = await import("../client/login-codec.mjs")
  const { approachCell } = await import("../client/controls.mjs")
  globalThis.location = new URL(url)

  const combatData = battleground ? {} : await loadCombatData(root, !customRoster)
  const nativeWorldWarps = warps ?? await loadWorldWarps(root)
  const worldWarps = structuredClone(nativeWorldWarps)
  const travelGraph = buildTravelGraph(worldWarps)
  const castleWarps = await loadCastleWarps(root)
  // Warps that land on their own map (Geffen Tower, the mazes, caves, interiors): a walk across such a map hops through them.
  const roomWarps = await loadRoomWarps(root)
  // The cells each portal covers: bots keep off them while walking about (navigation.mjs withoutDoors).
  const nativePortalAreas = await loadPortalAreas(root)
  const portalAreas = structuredClone(nativePortalAreas)
  const updateTopology = mods => {
    for(const key of Object.keys(worldWarps))delete worldWarps[key]
    Object.assign(worldWarps,structuredClone(nativeWorldWarps))
    for(const key of Object.keys(portalAreas))delete portalAreas[key]
    Object.assign(portalAreas,structuredClone(nativePortalAreas))
    for(const mod of Object.values(mods))if(mod.enabled!==false)for(const warp of mod.warps??[]){
      (worldWarps[warp.map]??=[]).push([warp.x,warp.y,warp.to])
      (portalAreas[warp.map]??=[]).push([warp.x,warp.y,0,0])
    }
    const graph=buildTravelGraph(worldWarps)
    travelGraph.clear()
    for(const [key,value] of graph)travelGraph.set(key,value)
    sharedMapGrids.clear()
  }

  // Single shared map walkability cache across all bots so 1,000 bots share one Uint8Array pair per map.
  const sharedMapGrids = createSharedGridCache(
    async map => {
      const grid = await cells(map).catch(() => undefined)
      return grid ? withBattlefieldWalls(map, grid) : undefined
    },
    map => {
      const clean = normalizeMapName(map)
      return portalAreas[clean] ?? worldWarps[clean]
    },
  )
  // Per-map ground protection tracker (Safety Wall 1x1 vs Pneuma 3x3) so Bio Lab / MVP Priests never overlap them.
  const groundCellsByMap = new Map()
  const groundCellsFor = map => {
    const key = normalizeMapName(map)
    let entry = groundCellsByMap.get(key)
    if (!entry) {
      entry = new Map()
      groundCellsByMap.set(key, entry)
    }
    return entry
  }
  const townMapSet = new Set(townZones.map(z => z.map))
  // Autonomous Bio Lab 3 (lhz_dun03) pro expeditions and Hocus Pocus / Bloody Branch / Dead Branch social events.
  const biolabRuns = {
    allowed: !customRoster && !battleground,
    nextAt: Date.now() + between(3 * 60000, 6 * 60000),
  }
  const socialEvents = {
    allowed: !customRoster && !battleground,
    nextHocusAt: Date.now() + between(hocusRules.firstAfterMs, hocusRules.firstAfterMs + 3 * 60000),
    nextBranchAt: Date.now() + between(branchRules.firstAfterMs, branchRules.firstAfterMs + 3 * 60000),
    recentFields: new Map(),
  }

  // Battleground bots (`battleground`: { name, tier }) are a roster of their own, kept apart from the world's.
  const file = path.join(root, ".bifrost", battleground ? "bg-bots.json" : "bots.json")
  // Live Admin settings (LLM bot chat & Warper toggle/mode) read from .bifrost/admin-rates.json so toggles apply immediately.
  let llmConfig = { ...defaultLlmConfig }
  let warperConfig = { enabled: allowWarper, mode: "all" }
  // MVP hunts the world's bots start by themselves (bots/mvps.mjs worldHuntRules). Not for a roster a script made
  // (scripts/mvp-hunt.mjs runs its own squad) or a battleground host. The admin page's switch applies live.
  const worldHunts = {
    allowed: !customRoster && !battleground,
    enabled: true,
    nextAt: Date.now() + worldHuntRules.firstAfterMs,
    recent: new Map(),
    catalog: undefined,
  }
  let classSellers = false
  let zenyRefill = false
  const ratesPath = path.join(root, ".bifrost", "admin-rates.json")
  const refreshAdminSettings = async () => {
    try {
      const saved = JSON.parse(await readFile(ratesPath, "utf8"))
      llmConfig = {
        enabled: Boolean(saved?.llmEnabled),
        endpoint: typeof saved?.llmEndpoint === "string" && saved.llmEndpoint ? saved.llmEndpoint : defaultLlmConfig.endpoint,
        model: typeof saved?.llmModel === "string" && saved.llmModel ? saved.llmModel : defaultLlmConfig.model,
        apiKey: typeof saved?.llmApiKey === "string" ? saved.llmApiKey : "",
      }
      warperConfig = {
        enabled: allowWarper && Boolean(saved?.npcs?.warper ?? saved?.helpers ?? true),
        mode: saved?.warperMode === "towns_only" ? "towns_only" : "all",
      }
      classSellers = Boolean(saved?.npcs?.classSupplies ?? saved?.helpers)
      worldHunts.enabled = saved?.botMvpHunts !== false
      zenyRefill = saved?.botZenyRefill === true
    } catch {
      llmConfig = { ...defaultLlmConfig }
      warperConfig = { enabled: allowWarper, mode: "all" }
    }
  }
  await refreshAdminSettings()
  const llmTimer = setInterval(refreshAdminSettings, 6000)
  llmTimer.unref?.()
  const llm = createLlmResponder({ getConfig: () => llmConfig })
  const saved = customRoster ? [] : JSON.parse(await readFile(file, "utf8").catch(() => "[]"))
  // Protect recruited and pending companions when rotating in jobs added since the last launch.
  const companions = !battleground && saved.length ? (await worldStore(root).read()).companions : undefined
  const roster = customRoster ?? (battleground ? planBattlegroundRoster(count, saved, battleground.tier) : planRoster(count, saved, companions))
  const quotes = marketBook()
  const controls = new Map()
  const rosterUsers = new Set(roster.map(bot => bot.username))
  const save = customRoster ? async () => {} : async () => {
    // Saved bots the roster no longer uses are kept, so their accounts are found again if it grows.
    const all = [...roster, ...saved.filter(old => !rosterUsers.has(old.username))]
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify(all, null, 2)}\n`)
  }
  await save()
  // A bot that saves at a Kafra writes the roster a few seconds later, once for all that saved meanwhile.
  let saveTimer
  const saveSoon = () => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => save().catch(() => {}), 5000)
    saveTimer.unref?.()
  }
  // English map names for what bots say about where they go (the host's text tables; ids when there are none).
  const mapNames = JSON.parse(await readFile(path.join(root, ".bifrost", "locale", "en", "maps.json"), "utf8").catch(() => "{}"))
  const mapName = map => mapNames[map] ?? map
  // Atelier: Which monsters are Undead, for Priests who Heal them as an attack (bots/combat.mjs undeadMobs). The host's
  // leveling table has each monster's element; without it Priests simply never do it.
  const leveling = JSON.parse(await readFile(path.join(root, ".bifrost", "locale", "en", "leveling.json"), "utf8").catch(() => "{}"))
  for (const [id, monster] of Object.entries(leveling.monsters ?? {})) if (monster?.element === "Undead") undeadMobs.add(Number(id))

  const mapPacers = new Map()
  const pacerFor = map => {
    const key = map || "prontera"
    let p = mapPacers.get(key)
    if (!p) {
      p = new ChatPacer({ gap: 11000, own: 70000 })
      mapPacers.set(key, p)
    }
    return p
  }
  const partyPacer = new ChatPacer({ gap: 3500, own: 12000 })
  const greeted = new Set()
  // The last lines said in public, read once for every bot that hears them (#onBuffRequest). `handled` is whether a bot
  // answers the request, undefined until the first to hear it has decided.
  const heardLines = new Map()
  const hearBuffRequest = event => {
    const now = Date.now()
    const key = `${event.id}:${event.text}`
    const known = heardLines.get(key)
    if (known && now - known.at < 3000) return known
    for (const [old, { at }] of heardLines) if (now - at >= 3000) heardLines.delete(old)
    const line = event.text.includes(" : ") ? event.text.slice(event.text.indexOf(" : ") + 3) : event.text
    const request = readBuffRequest(line, names)
    const heard = { at: now, line, request, named: request && nameIn(line, [...names]), handled: undefined }
    heardLines.set(key, heard)
    return heard
  }
  const announcedMvps = new Set()
  const aid = createAidPlan()
  const bots = []
  const population = createBotIndex(townMapSet)
  let stopping = false
  // The MVP hunt under way, if any (#mvpTick): one squad hunts at a time, so every bot's events can carry its
  // number. `telemetry` (bots/telemetry.mjs) is optional; without it the hooks below do nothing.
  let activeHunt
  const trace = (kind, who, data) => telemetry?.emit(kind, who, { hunt: activeHunt?.id, ...data })

  // Battleground news for the host's terminal, gathered over a few seconds so a whole team is one line.
  const battleNews = new Map()
  const reportBattle = (key, line) => {
    const entry = battleNews.get(key) ?? { names: new Set(), timer: undefined }
    battleNews.set(key, entry)
    return name => {
      entry.names.add(name)
      clearTimeout(entry.timer)
      entry.timer = setTimeout(() => {
        const said = line(entry.names.size)
        if (said) log(said)
        entry.names.clear()
      }, 4000)
      entry.timer.unref?.()
    }
  }
  // A bot that only took another's turn in a line is not news.
  const queuedNews = new Map()
  const queuedFor = name => {
    if (!queuedNews.has(name)) queuedNews.set(name, reportBattle(`queued:${name}`, count => (count > 1 ? `${count} battleground bots are waiting in the ${name} queue.` : undefined)))
    return queuedNews.get(name)
  }
  // The score of each match, said once however many bots see it (KVM: how many of each side still stand).
  let lastScore = ""
  const scoreNews = (map, lion, eagle) => {
    const line = `${map}: Guillaume ${lion}, Croix ${eagle}.`
    if (line !== lastScore) log(line)
    lastScore = line
  }
  const enteredNews = new Map()
  const enteredFor = map => {
    if (!enteredNews.has(map)) enteredNews.set(map, reportBattle(`entered:${map}`, count => `${count} battleground bot${count === 1 ? "" : "s"} went into ${queueForMap(map)?.name ?? "the battle"} on ${map}.`))
    return enteredNews.get(map)
  }
  const names = new Set(roster.map(bot => bot.name))
  const noteShells = await import("../addons/population-engine/server/population.mjs").then(population => population.shellNoter(names), () => undefined) // Atelier: Population Engine shells (server-side players, rathena/addons/population-engine) join `names` when a bot sees one, so every check that tells bots from humans by name leaves them out (addons/population-engine/server/population.mjs); without the fork, nothing.
  // Tracks which maps currently have a human player so those maps run at 1.0x full speed while empty maps stay calm.
  // Deduplicated background error reporter: logs each unique error at most once per minute instead of hiding it or flooding.
  const reportedErrors = new Map()
  const reportOnce = (scope, error) => {
    const msg = error instanceof Error ? error.message : String(error)
    const key = `${scope}:${msg}`
    const now = Date.now()
    if (now - (reportedErrors.get(key) ?? 0) < 60000) return
    reportedErrors.set(key, now)
    log(`[${scope}] ${msg}`)
  }
  const humanMaps = new Set()
  const refreshHumanMaps = () => {
    try {
      humanMaps.clear()
      for (const bot of bots) {
        if (!bot.map || humanMaps.has(bot.map) || bot.session.idle) continue
        const members = bot.party?.members
        if (members) {
          let hasHumanMember = false
          for (const m of members instanceof Map ? members.values() : members) {
            if (m?.name && !names.has(m.name)) {
              hasHumanMember = true
              break
            }
          }
          if (hasHumanMember) {
            humanMaps.add(bot.map)
            continue
          }
        }
        for (const unit of bot.units.values()) {
          if (unit.kind === 0 && unit.id !== bot.accountId && unit.name && !names.has(unit.name)) {
            humanMaps.add(bot.map)
            break
          }
        }
      }
    } catch (error) {
      reportOnce("refreshHumanMaps", error)
    }
  }
  const humanMapsTimer = setInterval(refreshHumanMaps, 3000)
  humanMapsTimer.unref?.()
  // Where each team's bots last saw the other camp's objects, by map and camp (battle.mjs noteSightings).
  const sightings = new Map()
  const sightingsFor = (map, side) => {
    const key = `${map}:${side}`
    if (!sightings.has(key)) sightings.set(key, new Map())
    return sightings.get(key)
  }
  // Each team's plan for its match (battle.mjs freshTeamPlan): its called target, duties and area spells. The
  // server gives every match's teams new ids, so a plan never outlives its match.
  const teamPlans = new Map()
  const teamPlanFor = (map, camp) => {
    const key = `${map}:${camp}`
    if (!teamPlans.has(key)) teamPlans.set(key, freshTeamPlan())
    return teamPlans.get(key)
  }

  if (await import("../addons/atelier/server/upstream.mjs").then(atelier => atelier.hooks.fitIdentities(roster, { root, log, names, database, quote }), () => false)) await save() // Atelier: saved bots whose names and sexes it brought in line are written to the database (addons/atelier/server/names.mjs); without it, nothing.
  await provisionRoster({ roster, companions, names, combatData, customRoster, battleground, root, cells, log, save, zenyRefill })

  const founders = battleground || customRoster ? new Map() : guildFounders(roster, companions, sql => database(sql, root))
  const guilds = founders.size ? createGuilds(bots, founders) : undefined

  class Bot {
    plan
    job
    session
    accountId
    map = ""
    position
    grid
    walkGrid
    speed = 150
    walkFrom
    walkTo
    lastConfirmedFrom
    walkStart = 0
    walkEnd = 0
    walkConfirmed = false
    pendingMoveAt = 0
    moveMisses = 0
    hp = 0
    maxHp = 0
    sp = 0
    maxSp = 0
    spirits = 0
    opt1 = 0
    opt2 = 0
    sitting = false
    dead = false
    deadSince = 0
    target
    units = new Map()
    groundItems = new Map()
    lootAttempts = new Map()
    inventory = new Map()
    learnedSkills = new Map()
    statuses = new Map()
    cooldowns = new Map()
    aggroTargets = new Map()
    failedResTargets = new Map()
    lastSkillSent
    pendingItemSkillTarget
    homun
    enteredMapAt = 0
    waiters = []
    companion
    life
    worldNews = []
    worldTrade
    worldResting = false
    worldSettingsKey
    worldExplore
    marketConfig
    marketPrices = {}
    marketShops = new Map()
    marketCart = new Map()
    marketHasCart = false
    marketOpen = false
    marketUntil = 0
    marketNext = 0
    // While a shop is being set up (the cart on its way, a walk to its spot, the cast): the bot starts nothing else.
    marketSetupUntil = 0
    marketCartAsked = 0
    marketSpent = 0
    marketDay = 0
    marketBrowsing
    marketStockIds = new Set()

    // Party & Endless Tower state.
    party
    partyOrder = "follow" // "follow" | "stay" | "sit"
    stance = "balanced"   // "balanced" | "aggressive" | "passive"
    wantTower = false
    portalRequested = false
    floorCleared = false
    towerCooldownUntil = 0
    nextNpcAttemptAt = 0
    busyDialog = false
    npcQueue = []
    npcWake
    sleepWake
    blockedShortcuts = new Set()
    blockedEdges = new Set()
    blockedEdgesHunt = 0
    noWarperMaps = new Map()
    homeUnreachableUntil = 0
    route
    unreachableWarnedMap = ""

    // Pacing & combat timestamps.
    // Pre-Renewal Gravitation Field holds its caster in place for the field's life (rAthena status.cpp gives
    // SC_GRAVITATION with val3 BCT_SELF a movement restriction) and makes the caster's other skills deal no damage
    // (skill.cpp skill_attack). The bot treats that time as one long cast: every check that waits for a cast to
    // end also waits for the field. Bjorn and Ragnhild sent walks into it and counted them as refused.
    #castEnd = 0
    castingSkill
    anchoredUntil = 0
    // The after-cast delay of the bot's last skill (combat.mjs afterCastDelays), and which send it was counted for:
    // a skill that hits many times (Meteor Storm's meteors) starts it once.
    actDelayUntil = 0
    actDelayFor = 0
    get castingUntil() {
      return Math.max(this.#castEnd, this.anchoredUntil)
    }
    set castingUntil(value) {
      this.#castEnd = value
    }
    lastActionAt = 0
    lastMoveAt = 0
    lastItemAt = 0
    lastAttack = 0
    lastSafetyWallAt = 0
    lastPneumaAt = 0
    lastWebAt = 0
    lastSanctuaryAt = 0
    lastMagniAt = 0
    lastMobSeenAt = 0
    lastFlyWingAt = 0
    lastPruneAt = 0
    cityDistrict
    cityTourEndsAt = 0
    lastLexAt = 0
    lastExhaleAt = 0
    lastLpAt = 0
    lastSongAt = 0
    performingUntil = 0
    catchingUp = false
    lastQuagAt = 0
    lastFogAt = 0
    lastDispellAt = 0
    lastJokeAt = 0
    lastMemorizeAt = 0
    lastGloriaAt = 0
    lastPressureAt = 0
    lastGrandCrossAt = 0
    lastHeadCrushAt = 0
    lastHammerAt = 0
    lastDemoAt = 0
    lastPitcherAt = 0
    lastCoatAt = 0
    aoeCycle = 0
    // What players asked this bot to cast (bots/buffs.mjs), oldest first, and how long a song asked for plays on
    // without a fight to play it for.
    buffOrders = []
    lastBuffOrder
    lastBuffOrderAt = 0
    encoreUntil = 0
    forceHealUntil = 0
    forceResUntil = 0
    forceSpUntil = 0
    nextTownPauseUntil = 0
    townGoal
    // Atelier: When a town Priest set out for its `townGoal`; a walk it cannot finish in a minute and a half is given up.
    townGoalSince = 0

    // Errands (bots/errands.mjs): the one under way ({ kind: "town" | "party" | "member", ... }), when the next
    // may start, the party this bot was asked to join, its Zeny and weight (in tenths, as rAthena sends them),
    // when a hunter last came out of town and how long it hunts before going back, and its town for errands.
    #errand
    get errand() { return this.#errand }
    set errand(value) {
      const previous = this.#errand?.kind
      this.#errand = value
      population.changeErrand(this, previous)
    }
    nextErrandAt = 0
    // Atelier: A town bot's next outing (a party hunt, a quest, a story run, a squad, or joining another bot's) waits until
    // this time, so it stays home for half an hour or more and players find it there (Bifrost's own pacing).
    nextOutingAt = 0
    invitedTo
    zeny = 0
    weight = 0
    maxWeight = 0
    huntStartedAt = Date.now()
    huntLengthMs = 0
    baseTown
    keepIds
    // Quests (bots/quests.mjs): the Quest Log as the server sends it (quest id -> { objectives }), the monsters its
    // quests forbid killing, when the next quest may be looked for, and quest givers left alone for a while
    // (npc name -> until), such as one that did not hand out its quest.
    questLog = new Map()
    spared = new Set()
    adventureProgress
    adventureCheckedAt = 0
    nextAdventureAt = 0
    adventureCooldowns = new Map()
    lastHuntWake = 0
    nextQuestAt = 0
    giversOff = new Map()

    // Battleground state: this bot's team (the server's bg_id), everyone's team, teammates' HP and their places
    // on the minimap (also out of sight), the other team's base, and where it stands with the queue ("idle",
    // "applying", "waiting" or "entering").
    camp = 0
    // The War of Emperium: this bot's guild (0 for none) and the guilds allied with it.
    guildOrder
    guildId = 0
    guildAllies = new Set()
    camps = new Map()
    teamHealth = new Map()
    teamPositions = new Map()
    enemyBase
    ownBase
    // The other team's area spells this bot has seen (battle.mjs, noteDanger), the enemy it is going after, how
    // long it takes to notice a casting circle, and where in a line of its team it walks.
    dangers = new Map()
    focus
    reactionMs = 0
    lane = 0
    // The last Body Relocation (Snap) sent and where the bot stood then; whether it is backing off hurt (battle.mjs
    // retreating), when and where it started falling back to its healer, and until when it does not try again
    // after a fall-back that got nowhere.
    snapTried
    backingOff = false
    fallingBack
    fallBackAfter = 0
    // In a match: its duty in the team (battle.mjs dutyFor), its row and spot in the formation, until when it
    // gathers with its respawn wave, since when a front line has waited for its rows on the march, and when it
    // last used each skill (playbooks.mjs battleMove `every`).
    duty
    line
    spot
    regroupUntil = 0
    waitingSince = 0
    march = {}
    marchPatience = 5000
    independentFocus = false
    lastMoves = new Map()
    // When something last hit this bot or cut its cast off (battle.mjs castWindowMs), how long each skill's cast
    // bar lasted last time (combat.mjs castWouldBreak), and the status a skill it is casting was counted on to give
    // (a Devotion, a buff), taken back if the cast is cut off or refused.
    lastHitAt = 0
    castTimes = new Map()
    pendingMark
    queue = "idle"
    queueSince = 0
    nextQueueAt = 0
    // The battleground this bot was sent to queue for (the roster's turns, `fillQueues` below), when it last
    // fought in one, and when it was asked to step out of a line that waited too long.
    assignment
    playedAt = 0
    leavingSince = 0
    // In Tierra Gorge and Flavius: the camp it fights for ("guillaume" or "croix"), what it has heard of the
    // battle (battle.mjs noteAnnouncement), and the route of a long walk across the field.
    side
    field = freshFieldState()
    longWalk
    // Hunt telemetry: when this bot's vitals were last written, how long it has stood on one cell (and the length at
    // which that is next reported, which grows so a bot stuck for minutes is not reported every few seconds), and
    // how long it has trailed its party's leader.
    lastSampleAt = 0
    stillFor = stillness()
    stuckMark = 12000
    // The last branch of a party member's turn and of its route step, for the telemetry's stuck events.
    tickBranch = undefined
    routeNote = undefined
    lagSince = 0
    lagMark = 20000

    constructor(plan) {
      this.plan = plan
      this.guildSeat = founders.get(plan.username)
      this.foundingUntil = this.guildSeat === undefined ? 0 : Date.now() + 100000
      this.companion = companions?.[plan.username]
      this.job = jobOf(plan.job)
      // Live appearance for the Field Journal's companion portraits; refined on sign-in and `look` packets.
      this.look = {
        job: this.job.id, sex: plan.sex === "F" ? "Female" : "Male", hair: plan.hair ?? 1,
        hairColor: plan.hairColor ?? 0, clothesColor: plan.clothesColor ?? 0,
        weapon: 0, shield: 0, headTop: 0, headMid: 0, headBottom: 0, robe: 0,
      }
      // Seeded from the whole name, so no two bots move in step.
      this.random = seeded([...plan.name].reduce((hash, letter) => Math.imul(hash ^ letter.charCodeAt(0), 16777619), 2166136261) ^ Date.now())
      this.reactionMs = between(250, 750, this.random)
      this.lane = Math.round((this.random() - 0.5) * 12)
      this.marchPatience = between(2500, 6500, this.random)
      this.independentFocus = this.random() < 0.55
      // The first errand comes a few minutes in, at a different moment for each bot, so a town does not empty at once.
      this.nextErrandAt = Date.now() + between(15000, 90000, this.random)
      // Atelier: Town bots leave on their first outing anywhere in the first hour, not all at once.
      this.nextOutingAt = Date.now() + between(5 * 60000, 60 * 60000, this.random)
      this.huntLengthMs = between(10 * 60000, 30 * 60000, this.random)
      this.session = new GameSession(loginCodec, event => this.#event(event))
    }

    #setStatus(id, statusId, on, remaining) {
      let table = this.statuses.get(id)
      if (!table) {
        table = new Map()
        this.statuses.set(id, table)
      }
      if (!on) {
        table.delete(statusId)
      } else {
        const until = remaining && remaining > 0 && remaining !== 9999 ? Date.now() + remaining : Infinity
        table.set(statusId, until)
      }
    }

    // A skill the server refused for want of an item (a gemstone, arrows) waits until an item comes into the bag,
    // as a player stops pressing it. A battleground bot gets its supplies back between matches
    // (rathena/npc/bifrost_bg_supplies.txt).
    #holdUntilRestocked(skill) {
      this.cooldowns.set(skill, Infinity)
    }

    #restocked() {
      for (const [skill, until] of this.cooldowns) if (until === Infinity) this.cooldowns.delete(skill)
    }

    // The status a cast was counted on to give, taken back when the cast is cut off or refused: a Devotion that
    // never landed left its teammate marked as guarded for 75 seconds, so no Crusader tried it again.
    #takeBackMark() {
      const mark = this.pendingMark
      if (!mark) return
      this.pendingMark = undefined
      if (mark.status !== undefined) this.#setStatus(mark.targetId, mark.status, false)
      if (mark.status === efst.performing) this.performingUntil = 0
      mark.order?.given.delete(givenKey(mark.skill, mark.targetId))
      if (mark.guards && isBattlegroundMap(this.map)) teamPlanFor(this.map, this.camp).guarded.delete(mark.targetId)
    }

    /**
     * Counts a buff as given when the bot asks for it, and takes that back when the server does not take the request.
     * rAthena answers every skill it takes with a cast packet, an instant one too (unit_skilluse_id2), but refuses one
     * inside the caster's act delay without a word: clif_skill_fail is silent about USESKILL_FAIL_SKILLINTERVAL unless
     * @showdelay is on. The act delay is the caster's attack motion (unit_set_attackdelay), about the length of a
     * turn, so Increase AGI right after an instant Blessing was refused nearly every time and yet counted as given for
     * four minutes. A request refused three times over is let be for ten seconds, so that the others get their turn.
     */
    #markBuff(action) {
      const last = this.pendingMark
      if (last && !last.taken) this.#takeBackMark()
      const key = givenKey(action.skill, action.targetId)
      this.unanswered = this.unanswered?.key === key ? { key, count: this.unanswered.count + 1 } : { key, count: 1 }
      const mark = this.pendingMark = {
        skill: action.skill, targetId: action.targetId, status: action.tracksStatus, guards: Boolean(action.guards),
        order: action.ordered ? this.buffOrders[0] : undefined, taken: false,
      }
      mark.order?.given.add(key)
      if (mark.status !== undefined) this.#setStatus(mark.targetId, mark.status, true, action.statusMs)
      setTimeout(() => {
        if (stopping || this.pendingMark !== mark || mark.taken) return
        if (this.unanswered.count < 3) return this.#takeBackMark()
        this.pendingMark = undefined
        this.unanswered = undefined
        // hasStatus counts a buff as gone four seconds before it ends.
        if (mark.status !== undefined) this.#setStatus(mark.targetId, mark.status, true, 14000)
      }, buffAnswerMs)
    }

    /** The server took the buff just asked for; once it has `landed`, nothing can cut it off any more. */
    #confirmMark(landed = false) {
      this.unanswered = undefined
      if (landed) this.pendingMark = undefined
      else this.pendingMark.taken = true
    }

    /**
     * Whether a skill's effect is this bot's own although the packet names its target as the source, as rAthena does for
     * Kyrie Eleison (clif_skill_nodamage(target, *target) in skills/acolyte/kyrieeleison.cpp). Missed, the bot never
     * learned of the two seconds of delay after it, and the server refused its next casts.
     */
    #namedForTarget(event) {
      const sent = this.lastSkillSent
      return event.source === event.target && sent?.skill === event.skill && sent.targetId === event.target
    }

    #pause(ms, { fixed = false } = {}) {
      const scale = fixed ? 1 : adaptiveTickScale({
        hasHuman: Boolean(this.map && humanMaps.has(this.map)),
        inHumanParty: this.#withParty(),
        inActiveEvent: this.plan.role === "battleground"
          || Boolean(this.guildOrder)
          || ["mvp", "biolab", "hocus", "branch"].includes(this.errand?.kind)
          || (this.errand?.kind === "member" && ["mvp", "biolab", "hocus", "branch"].includes(this.errand.leader?.errand?.kind)),
        isTown: townMapSet.has(this.map),
        totalBots: bots.length,
      })
      const delay = Math.max(50, Math.round(ms * scale))
      return new Promise(resolve => {
        const timer = setTimeout(() => {
          this.sleepWake = undefined
          resolve()
        }, delay)
        this.sleepWake = () => {
          clearTimeout(timer)
          this.sleepWake = undefined
          resolve()
        }
      })
    }

    #wake() {
      this.sleepWake?.()
    }

    #livePosition(now = Date.now()) {
      if (!this.walkFrom || !this.walkTo || now >= this.walkEnd || this.walkEnd <= this.walkStart) {
        return this.position
      }
      const t = Math.max(0, Math.min(1, (now - this.walkStart) / (this.walkEnd - this.walkStart)))
      return {
        x: Math.round(this.walkFrom.x + (this.walkTo.x - this.walkFrom.x) * t),
        y: Math.round(this.walkFrom.y + (this.walkTo.y - this.walkFrom.y) * t),
      }
    }

    #clearWalk(pos) {
      this.walkFrom = undefined
      this.walkTo = undefined
      this.walkStart = 0
      this.walkEnd = 0
      this.walkConfirmed = false
      this.pendingMoveAt = 0
      this.moveMisses = 0
      if (pos) {
        this.position = pos
        this.lastConfirmedFrom = pos
      }
    }

    /** The map's cells to walk on: shared raw + door-masked grids across all bots on the same map. */
    #setGrid(map, entry) {
      if (entry?.raw && entry?.walk) {
        this.grid = entry.raw
        this.walkGrid = entry.walk
        return
      }
      this.grid = withBattlefieldWalls(map, entry)
      const clean = normalizeMapName(map)
      this.walkGrid = withoutDoors(this.grid, portalAreas[clean] ?? worldWarps[clean])
    }

    #onMapEntered(rawMap, position) {
      const map = normalizeMapName(rawMap)
      const prevMap = this.map
      this.hallUnavailable = false
      this.map = map
      population.move(this, prevMap)
      this.enteredMapAt = Date.now()
      this.worldResting = false
      this.#clearWalk(position)
      this.units.clear()
      this.touchedNpc = undefined
      this.groundItems.clear()
      this.lootAttempts.clear()
      this.aggroTargets.clear()
      this.failedResTargets.clear()
      if (this.dead) this.recoverUntil = this.enteredMapAt + 12000
      this.dead = false
      this.deadSince = 0
      this.sitting = false
      this.target = undefined
      if (this.homun) {
        this.homun.position = undefined
        this.homun.target = undefined
      }
      this.castingUntil = 0
      this.anchoredUntil = 0
      this.actDelayUntil = 0
      this.performingUntil = 0
      this.catchingUp = false
      this.lastHitAt = 0
      this.pendingMark = undefined
      this.buffOrders = []
      this.floorCleared = false
      this.portalRequested = false
      this.townGoal = undefined
      this.route = undefined
      this.nextNpcAttemptAt = 0
      // The server sends the team again on arrival in a battleground.
      this.camp = 0
      this.camps.clear()
      this.teamHealth.clear()
      // The server only sends a teammate's place again when it moves; a respawn on the same field keeps them.
      if (prevMap !== map) this.teamPositions.clear()
      this.dangers.clear()
      this.focus = undefined
      // The bases, like the side, are known from where the battle first puts the bot: a team that took Tierra
      // Gorge's flag respawns beside the middle (301,209), nearer Guillaume's base whichever team it is.
      if (prevMap !== map) {
        this.enemyBase = enemyBaseFor(map, position)
        this.ownBase = ownBaseFor(map, position)
      }
      this.longWalk = undefined
      this.march = {}
      this.waitingSince = 0
      this.backingOff = false
      // Every arrival in a match (its start, a respawn, the Battle Therapist's release of a respawn wave) is a
      // moment to gather and buff before going in.
      if (isBattlegroundMap(map)) this.regroupUntil = Date.now() + between(6000, 10000, this.random)
      if (this.plan.role === "battleground" && isBattlegroundMap(map) && prevMap !== map) {
        enteredFor(map)(this.plan.name)
        // The camp is known from where the battle first puts the bot; a respawn later can be anywhere (a team that
        // took Tierra Gorge's flag respawns beside it).
        this.side = sideFor(map, position)
        this.field = freshFieldState()
        this.playedAt = Date.now()
        this.assignment = queueForMap(map)?.name ?? this.assignment
      }
      if (this.plan.role === "battleground" && !isBattlegroundMap(map) && prevMap && isBattlegroundMap(prevMap)) {
        // Back in the lobby after a match: rest, then wait to be sent to a queue again.
        this.queue = "idle"
        this.assignment = undefined
        this.side = undefined
        this.nextQueueAt = Date.now() + between(20000, 60000, this.random)
      }
      if (isTowerMap(map)) this.wantTower = false
      if (prevMap !== map) {
        if (this.party) {
          for (const member of this.party.members.values()) {
            if (member.accountId !== this.accountId) {
              member.x = 0
              member.y = 0
              if (member.map !== map) member.dead = false
            }
          }
        }
        this.grid = undefined
        this.walkGrid = undefined
        sharedMapGrids.get(map).then(entry => {
          if (this.map === map && entry) {
            this.#setGrid(map, entry)
            this.#wake()
          }
        }).catch(() => {})
      }
      this.#wake()
    }

    /**
     * Hunt telemetry for one packet (bots/telemetry.mjs). Each bot writes only what it did or suffered itself, so
     * a hit seen by ten bots is still one event; the MVP's own casts come from the leader's view alone.
     */
    #trace(event, now) {
      const who = this.plan.name
      const mvp = activeHunt.mvpGid
      switch (event.type) {
        case "attack":
          if (mvp !== undefined && event.source === this.accountId && event.target === mvp) {
            trace("dmg", who, { target: "mvp", skill: event.skill, amount: event.damage, critical: event.critical || undefined })
          } else if (mvp !== undefined && event.source === mvp && event.target === this.accountId) {
            trace("mvp.hit", who, { target: who, skill: event.skill, amount: event.damage })
          } else if (mvp !== undefined && event.target === mvp && this.errand?.kind === "mvp" && event.source !== this.accountId && !this.party?.members.has(event.source)) {
            // A ground spell (Storm Gust, Meteor Storm, Lord of Vermilion) hits as the skill unit it made, not as the
            // caster, so the leader's view is where its damage is seen once; the report counts it as "area".
            // The MVP's own Heal (Baphomet's skill 28) comes as a hit on itself with a negative amount; it is a
            // heal, not damage, and the report adds it up apart.
            if (event.damage > 0) trace("dmg", "area", { target: "mvp", skill: event.skill, amount: event.damage })
            else if (event.damage < 0) trace("mvp.heal", who, { skill: event.skill, amount: -event.damage })
          }
          break
        case "cast":
          if (event.source === this.accountId) trace("cast", who, { skill: event.skill, duration: event.duration })
          if (mvp !== undefined && event.source === mvp && this.errand?.kind === "mvp") {
            trace("mvp.cast", who, { skill: event.skill, ground: !event.target || undefined, duration: event.duration, x: event.x, y: event.y, target: event.target ? this.units.get(event.target)?.name || event.target : undefined })
          }
          break
        case "skillFailed":
          trace("skill.fail", who, { skill: event.skill, cause: event.cause })
          break
        case "groundSkill":
          if (event.source === this.accountId && event.skill === skills.gravitationField) trace("anchor", who, { skill: event.skill, ms: 4000 + 1000 * (event.level || 5) })
          break
        case "vanish":
          if (event.id === this.accountId && event.reason === 1) trace("death", who, { map: this.map, x: this.position?.x, y: this.position?.y })
          break
        case "revive":
          if (event.id === this.accountId) trace("revive", who, { map: this.map })
          break
        case "mvp":
          trace("mvp.exp", who, {})
          break
        case "itemAdded":
          trace("loot", who, { item: event.item?.id, amount: event.item?.count })
          break
      }
    }

    /** Hunt telemetry for an action the class AI chose, other than walking and waiting. */
    #traceAction(action) {
      if (action.type === "move" || action.type === "waitDead") return
      const target = action.targetId === undefined ? undefined : action.targetId === activeHunt.mvpGid ? "mvp" : this.units.get(action.targetId)?.name || this.party?.members.get(action.targetId)?.name || undefined
      // How far the target or the spot is from where the bot stands, and whether a straight line reaches it: a
      // spell that never shows a cast bar was dropped by the server for one or the other (battle_check_range).
      const here = this.#livePosition(Date.now())
      const spot = action.x !== undefined ? action : action.targetId !== undefined && action.targetId !== this.accountId ? this.units.get(action.targetId)?.position : undefined
      const reach = here && spot ? { dist: Math.round(Math.max(Math.abs(spot.x - here.x), Math.abs(spot.y - here.y))), los: this.grid ? hasLineOfSight(this.grid, here, spot) : undefined } : {}
      trace("act", this.plan.name, { action: action.type, skill: action.skill, level: action.level, target, tag: action.tag, item: action.itemId, ...reach })
    }

    /**
     * Every few seconds, while a hunt is on: this bot's vitals and place, and whether it has stood still too long
     * (a stuck walker) or trails its leader too far (a straggler). A bot is "stuck" only where it should be moving:
     * the leader on the march, a member more than twenty cells from the leader, or anyone dead-still on a walk.
     */
    #sample(now) {
      if (!this.position || this.session.idle) return
      const who = this.plan.name
      const here = this.#livePosition(now) ?? this.position
      const fighting = activeHunt.stage === "engage"
      if (now - this.lastSampleAt >= (fighting ? 2000 : 5000)) {
        this.lastSampleAt = now
        // opt1 (stone, frozen, stunned, asleep) and the turn's last branch say why a bot that did nothing stood by.
        trace("vitals", who, { hp: this.hp, maxHp: this.maxHp, sp: this.sp, maxSp: this.maxSp, map: this.map, x: Math.round(here.x), y: Math.round(here.y), dead: this.dead || undefined, opt1: this.opt1 || undefined, branch: this.tickBranch || undefined })
      }
      const leaderBot = this.errand?.kind === "mvp" ? this : this.errand?.leader
      // How long the leader has stood waiting for its squad in this hunt (hunt.end's `waitedMs`).
      if (leaderBot === this) {
        if (activeHunt.waiting && this.lastWaitSample) activeHunt.waitedMs = (activeHunt.waitedMs ?? 0) + Math.min(5000, now - this.lastWaitSample)
        this.lastWaitSample = now
      }
      const leaderPos = leaderBot && leaderBot !== this && leaderBot.map === this.map ? leaderBot.#livePosition(now) : undefined
      const away = leaderPos ? distance(here, leaderPos) : 0
      // A member a map behind its leader has somewhere to go as surely as one far behind on the same map: the
      // Dark Lord hunt lost Thorgrim for ten minutes on gef_fild05 without a word, because only same-map stalls counted.
      const elsewhere = Boolean(leaderBot && leaderBot !== this && leaderBot.map !== this.map)
      // A bot that attacked or cast in the last few seconds is fighting, not stuck.
      const busy = now - this.lastActionAt < 5000
      const mustMove = !this.dead && !this.sitting && !busy && now >= this.castingUntil && (leaderBot === this ? ["travel", "search"].includes(activeHunt.stage) && !activeHunt.waiting : away > 14 || elsewhere)
      // Standing still counts only from when the bot was meant to move: a leader that looted or recovered for two
      // minutes has not been stuck for two minutes the moment it sets out.
      if (!mustMove) this.stillFor = stillness()
      const stillMs = mustMove ? this.stillFor(here, now) : 0
      if (!mustMove || stillMs === 0) this.stuckMark = 12000
      else if (stillMs >= this.stuckMark) {
        this.stuckMark = stillMs * 3
        trace("stuck", who, {
          ms: stillMs, map: this.map, x: Math.round(here.x), y: Math.round(here.y),
          why: leaderBot === this ? `leader in ${activeHunt.stage}` : elsewhere ? `the leader is on ${leaderBot.map}` : `${Math.round(away)} cells from the leader`,
          // What the bot was trying when it stood still: the last branch of its turn (#partyTick, #followRoute).
          branch: this.tickBranch, route: this.routeNote, grid: this.grid ? undefined : "not loaded",
          // For finding the cause: monsters close by, failed walks in a row, whether the last walk was confirmed.
          foes: visibleMonsters(this.#combatContext(now, here), 10).length, misses: this.moveMisses, walking: this.walkConfirmed || undefined, idleMs: this.lastActionAt ? now - this.lastActionAt : undefined,
        })
      }
      if (leaderBot && leaderBot !== this && leaderPos && away > 20 && !this.dead) {
        this.lagSince ||= now
        if (now - this.lagSince >= this.lagMark) {
          this.lagMark = (now - this.lagSince) * 2
          trace("lag", who, { away, ms: now - this.lagSince })
        }
      } else {
        this.lagSince = 0
        this.lagMark = 20000
      }
    }

    #event(event) {
      const now = Date.now()
      noteShells?.(event) // Atelier: before anything reads `names` for this event (addons/population-engine/server/population.mjs).
      if (telemetry && activeHunt) this.#trace(event, now)
      switch (event.type) {
        case "map":
          this.accountId = event.accountId
          this.#onMapEntered(event.map, event.position)
          break
        case "changeMap":
          this.#onMapEntered(event.map, { x: event.x, y: event.y })
          break
        case "camp":
          if (event.id === this.accountId) this.camp = event.camp
          if (event.camp) this.camps.set(event.id, event.camp)
          else this.camps.delete(event.id)
          break
        case "campHealth":
          this.teamHealth.set(event.id, { hp: event.hp, maxHp: event.maxHp })
          break
        case "campPosition":
          if (event.position) this.teamPositions.set(event.id, { position: event.position, job: event.job, name: event.name })
          else this.teamPositions.delete(event.id)
          break
        case "battlegroundScore":
          if (isBattlegroundMap(this.map)) scoreNews(this.map, event.lion, event.eagle)
          break
        case "battlegroundApplied":
          if (event.result === "accepted" || event.result === "duplicate") {
            if (this.queue !== "waiting") queuedFor(event.name)(this.plan.name)
            this.queue = "waiting"
            this.queueSince = now
          } else {
            this.queue = "idle"
            this.assignment = undefined
            this.nextQueueAt = now + 60000
            // "reconnect" is the queue saying a match is being called in just now; it is not worth a line.
            if (event.result !== "reconnect") log(`${this.plan.name} could not queue for ${event.name}: ${event.result}.`)
          }
          break
        case "battlegroundQueue":
          if (this.plan.role === "battleground" && event.waiting > 0) {
            this.session.battlegroundAnnounce("queue", event.name, event.waiting)
          }
          break
        case "battlegroundReady":
          if (this.plan.role === "battleground") this.session.battlegroundAnnounce("ready", event.name)
          // Accept the call to enter at a human pace, well inside rAthena's 20 seconds.
          this.queue = "entering"
          setTimeout(() => {
            if (!stopping) this.session.battlegroundAnswer(true, event.name, event.lobby)
          }, between(800, 4000, this.random))
          break
        case "battlegroundCancelled":
        case "battlegroundQueueEnded":
          if (!isBattlegroundMap(this.map)) {
            this.queue = "idle"
            this.assignment = undefined
            // Leaving a queue keeps a character out of every queue for a minute (SC_ENTRY_QUEUE_APPLY_DELAY).
            const rest = this.leavingSince ? between(70000, 120000, this.random) : between(3000, 8000, this.random)
            this.leavingSince = 0
            this.nextQueueAt = Math.max(this.nextQueueAt, now + rest)
          }
          break
        case "selfWalk": {
          const from = event.from ?? this.#livePosition(now) ?? this.position
          const to = event.position
          this.walkFrom = from
          this.walkTo = to
          this.lastConfirmedFrom = from
          this.walkStart = now
          this.walkEnd = now + walkDurationMs(this.grid, from, to, this.speed)
          this.walkConfirmed = true
          this.pendingMoveAt = 0
          this.moveMisses = 0
          this.position = to
          this.sitting = false
          this.lastMoveAt = now
          break
        }
        case "stats":
          if (this.plan.career) this.training = { ...this.training, ...event }
          break
        case "parameter":
          if (this.plan.career) {
            if (event.values.jobLevel) this.jobLevel = event.values.jobLevel
            this.training = { ...this.training, ...event.values }
          }
          if (event.values.speed !== undefined && event.values.speed > 0) this.speed = event.values.speed
          if (event.values.hp !== undefined) this.hp = event.values.hp
          if (event.values.maxHp !== undefined) this.maxHp = event.values.maxHp
          if (event.values.sp !== undefined) this.sp = event.values.sp
          if (event.values.maxSp !== undefined) this.maxSp = event.values.maxSp
          if (event.values.zeny !== undefined) this.zeny = event.values.zeny
          if (event.values.weight !== undefined) this.weight = event.values.weight
          if (event.values.maxWeight !== undefined) this.maxWeight = event.values.maxWeight
          // A bot grows as a player does (its hunts and quests give EXP): the roster keeps the level it has reached.
          if (event.values.baseLevel > 0 && this.plan.role !== "battleground" && event.values.baseLevel !== this.plan.level) {
            this.plan.level = event.values.baseLevel
            if (this.plan.career) this.plan.home = trainingGround(this.plan.level, huntZones)
            saveSoon()
          }
          break
        case "quests":
        case "questHunts":
        case "questRemoved":
          applyQuestEvent(this.questLog, event)
          this.spared = sparedMonsters(this.questLog)
          break
        case "recovery": {
          // A potion, Indulge or another heal shown to the player comes as the amount gained, with no new total
          // (client/state.mjs reads it the same way). A Professor whose SP was filled so still counted it low and
          // sent Indulge for minutes, which rAthena refuses without a word while SP is full.
          const limit = event.stat === "sp" ? this.maxSp : this.maxHp
          this[event.stat] = Math.min(limit || Infinity, this[event.stat] + Math.max(0, event.amount))
          break
        }
        case "spirits":
          if (event.id === this.accountId) this.spirits = event.count
          break
        case "look": {
          if (event.id !== this.accountId) break
          const lookKeys = { 0: "job", 1: "hair", 2: "weapon", 3: "headBottom", 4: "headTop", 5: "headMid", 6: "hairColor", 7: "clothesColor", 8: "shield", 12: "robe" }
          const key = lookKeys[event.part]
          if (key) {
            this.look[key] = event.value
            if (key === "weapon" && event.value2 !== undefined) this.look.shield = event.value2
          }
          break
        }
        case "tradeRequest": {
          const owner=this.companion?.owner
          const leader=this.#partyLeader()
          const allowed=owner && leader?.accountId===owner.accountId && event.charId===owner.characterId
          if(allowed)this.worldTrade={actor:owner,name:event.name,at:now}
          this.session.tradeReply(Boolean(allowed))
          break
        }
        case "tradeReply":
          if(this.worldTrade && event.result===3 && now-this.worldTrade.at<30000) {
            if(this.worldTrade.index)this.session.tradeAdd(this.worldTrade.index,this.worldTrade.count)
            this.session.tradeLock()
          } else this.worldTrade=undefined
          break
        case "tradeItem":
          if(this.worldTrade)this.session.tradeLock()
          break
        case "tradeItemAck":
          if(this.worldTrade && event.result!==0){this.session.tradeCancel();this.worldTrade=undefined}
          break
        case "tradeLocked":
          if(this.worldTrade && !event.self && now-this.worldTrade.at<30000)this.session.tradeCommit()
          break
        case "tradeCancelled": this.worldTrade=undefined; break
        case "tradeDone":
          if(event.ok&&this.worldTrade&&this.life)remember(this.life,{kind:"trade",who:this.worldTrade.name,map:this.map},now)
          this.worldTrade=undefined
          break
        case "makingResult":
        case "makableItems": workshopEvent(this, event, now); break
        case "vendingSign":
        case "vendingSignGone":
        case "vendingBuyFailed":
        case "cartInfo":
        case "cartAdded":
        case "cartRemoved":
        case "cartOff":
        case "vendingSetup":
        case "vendingOpened":
        case "vendingResult":
        case "vendingSold":
        case "vendingList":
          marketEvent(this, event, now, quotes, () => this.#gearPlan()?.goals)
          break
        case "inventoryStart":
          if (event.inventory === 0) this.inventory.clear()
          if (event.inventory === 1) this.marketCart.clear()
          break
        case "inventoryItems":
          if(event.inventory===1)for(const item of event.items)this.marketCart.set(item.index,{...item})
          if (event.inventory === 0) {
            for (const item of event.items) this.inventory.set(item.index, { ...item })
            this.#restocked()
          }
          break
        case "itemAdded": {
          workshopEvent(this, event, now)
          purchaseReceipt(this, event.item, now)
          // The server sends how many were added: a stackable item joins its stack, as in the player's own
          // inventory (client/state.mjs), which keeps the count and the arrows worn in the ammunition slot.
          const known = this.inventory.get(event.item.index)
          const stacks = known?.id === event.item.id && !nonStackableKinds.has(event.item.kind)
          this.inventory.set(event.item.index, stacks ? { ...known, count: known.count + event.item.count } : { ...event.item })
          this.#restocked()
          break
        }
        case "itemUsed":
          if (event.user === this.accountId && event.ok) {
            const entry = this.inventory.get(event.index)
            if (entry) {
              entry.count = event.remaining
              if (entry.count <= 0) this.inventory.delete(event.index)
            }
          }
          break
        case "itemRemoved": {
          const entry = this.inventory.get(event.index)
          if (entry) {
            entry.count -= event.count
            if (entry.count <= 0) this.inventory.delete(event.index)
          }
          break
        }
        case "smithResult":
        case "itemIdentified":
        case "cardCompounded":
          equipmentResult(this.inventory, event)
          break
        case "equipResult":
          if (event.ok) {
            const entry = this.inventory.get(event.index)
            if (entry) entry.equipped = event.location
          }
          break
        case "unequipResult":
          if (event.ok) {
            const entry = this.inventory.get(event.index)
            if (entry) entry.equipped = 0
          }
          break
        case "ammoEquipped":
          for (const item of this.inventory.values()) {
            if (item.location === 0x8000) item.equipped = item.index === event.index ? 0x8000 : 0
          }
          break
        case "skills":
          if (event.replace) this.learnedSkills.clear()
          for (const sk of event.skills) {
            if (sk.level > 0) this.learnedSkills.set(sk.id, sk.level)
          }
          break
        case "skillRemoved":
          this.learnedSkills.delete(event.id)
          break
        case "itemSkill":
          // ZC_AUTORUN_SKILL: Delayconsume items (Butterfly Wing, Yggdrasil Leaf) AND SA_ABRACADABRA's rolled skills!
          // Target masks from rAthena skill.hpp (INF_*): 1 = Enemy, 2 = Ground, 4 = Self, 16 = Friend.
          if (event.skill) {
            const { id, level, kind } = event.skill
            if (kind & 4) {
              this.session.useSkill(id, level, this.accountId)
            } else if (kind & 16) {
              if (this.pendingItemSkillTarget && now <= this.pendingItemSkillTarget.expiresAt) {
                const targetId = this.pendingItemSkillTarget.targetId
                this.pendingItemSkillTarget = undefined
                this.session.useSkill(id, level, targetId)
              } else {
                this.session.useSkill(id, level, this.accountId)
              }
            } else if (kind & 1) {
              // Enemy skill (e.g. SA_CLASSCHANGE turning a normal field mob into an MVP!): pick nearest living mob.
              const here = this.#livePosition(now) ?? this.position
              const mobs = [...this.units.values()]
                .filter(u => u.kind === 5 && !u.dead && u.position && (!here || distance(here, u.position) <= 14))
                .sort((a, b) => (isMvpMob(a.job) ? 1 : 0) - (isMvpMob(b.job) ? 1 : 0) || (here ? distance(here, a.position) - distance(here, b.position) : 0))
              const target = mobs[0]
              if (target) this.session.useSkill(id, level, target.id)
            } else if (kind & 2) {
              // Ground skill (e.g. SA_SUMMONMONSTER, Storm Gust, Meteor Storm): cast on nearest mob or beside self.
              const here = this.#livePosition(now) ?? this.position
              const mob = [...this.units.values()]
                .filter(u => u.kind === 5 && !u.dead && u.position && (!here || distance(here, u.position) <= 12))
                .sort((a, b) => (here ? distance(here, a.position) - distance(here, b.position) : 0))[0]
              const cell = mob?.position ?? (here ? { x: Math.round(here.x) + 1, y: Math.round(here.y) } : undefined)
              if (cell) this.session.useSkillAt(id, level, Math.round(cell.x), Math.round(cell.y))
            }
          }
          break
        case "warpList":
          if (event.maps?.includes("SavePoint")) {
            this.session.selectWarp(event.skill, "SavePoint")
          }
          break
        case "skillCooldown":
          this.cooldowns.set(event.skill, now + event.duration)
          break
        case "statusEffect":
          this.#setStatus(event.id, event.status, event.on, event.remaining)
          // A song can end early when SP runs out or the performer changes equipment.
          if (event.id === this.accountId && event.status === efst.performing && !event.on) this.performingUntil = 0
          break
        case "stateChange":
          if (event.id === this.accountId) {
            this.opt1 = event.opt1
            this.opt2 = event.opt2
          } else {
            const unit = this.units.get(event.id)
            if (unit) {
              unit.opt1 = event.opt1
              unit.opt2 = event.opt2
            }
          }
          break
        case "entity": {
          if (event.id === this.accountId) break
          const pos = event.to ?? event.from
          const unit = trackWalks({
            id: event.id, kind: event.kind, job: event.job, speed: event.speed,
            name: event.name || this.units.get(event.id)?.name || "",
            position: pos,
            hp: event.hp, maxHp: event.maxHp, dead: event.dead, sitting: event.sitting,
            opt1: event.opt1, opt2: event.opt2,
            // Which way it faces, for Back Stab (bots/combat.mjs decideMelee).
            facing: facingAfter(this.units.get(event.id), event),
            // A player's guild, for telling friend from foe in the War of Emperium (bots/siege.mjs).
            guildId: event.guildId ?? this.units.get(event.id)?.guildId,
          })
          // A unit that comes into sight walking is on its way from `from` to `to`.
          if (event.from && event.to && (event.from.x !== event.to.x || event.from.y !== event.to.y)) unit.walk = { from: event.from, to: event.to, at: now, speed: event.speed }
          this.units.set(event.id, unit)
          if (event.kind === 5 && !event.dead && !this.busyDialog && this.plan.role !== "battleground" && now - this.lastHuntWake >= 700) {
            this.lastHuntWake = now
            this.#wake()
          }
          if (event.kind === 0) {
            const member = this.party?.members.get(event.id)
            if (member) {
              member.dead = Boolean(event.dead)
              if (event.dead) member.hp = 0
              else if (event.hp > 0) member.hp = event.hp
              if (event.maxHp > 0) member.maxHp = event.maxHp
              if (pos) {
                member.x = pos.x
                member.y = pos.y
              }
            }
            if (event.name) this.#greet(event)
          }
          if (event.kind === 8 && this.homun && this.homun.gid === event.id && pos) {
            this.homun.position = pos
          }
          if (event.kind === 5 && !event.dead && isMvpMob(event.job, event.maxHp) && this.party && !announcedMvps.has(event.id)) {
            announcedMvps.add(event.id)
            if (partyPacer.take(this.plan.name)) {
              this.session.emote(emotes.surprise)
              this.partySay(pick(lines.mvpSpotted, this.random))
            }
          }
          break
        }
        case "name": {
          const unit = this.units.get(event.id)
          if (unit) unit.name = event.name
          break
        }
        case "turn": {
          const unit = this.units.get(event.id)
          if (unit) unit.facing = event.direction
          break
        }
        case "health": {
          const unit = this.units.get(event.id)
          if (unit) {
            unit.hp = event.hp
            unit.maxHp = event.maxHp
          }
          break
        }
        case "walk":
        case "stop":
        case "jump":
        case "fastMove": {
          if (event.id === this.accountId) {
            this.#clearWalk(event.position)
          } else {
            const unit = this.units.get(event.id)
            if (unit && (event.type === "walk" || event.type === "stop")) unit.facing = facingAfter(unit, event)
            if (unit && event.type === "walk" && event.from && event.position) unit.walk = { from: event.from, to: event.position, at: now, speed: unit.speed }
            else if (unit) unit.position = event.position
            const member = this.party?.members.get(event.id)
            if (member && event.position) {
              member.x = event.position.x
              member.y = event.position.y
            }
            if (this.homun && this.homun.gid === event.id && event.position) {
              this.homun.position = event.position
            }
          }
          break
        }
        case "cast": {
          const until = now + Math.max(400, event.duration || 800)
          if (event.source === this.accountId) {
            if (event.skill === this.pendingMark?.skill) this.#confirmMark()
            this.castingUntil = until
            this.castingSkill = event.skill
            this.castTimes.set(event.skill, event.duration)
          } else {
            const unit = this.units.get(event.source)
            if (unit) {
              unit.castingUntil = until
              unit.castingSkill = event.skill
            }
            // An enemy's casting circle on the ground: step out before the spell lands.
            if (!event.target && (this.#isEnemy(event.source) || unit?.kind === 5)) {
              noteDanger(this.dangers, { ...event, now, castMs: event.duration || 0, seen: now + this.reactionMs })
            }
            // A monster's own big spell (Baphomet's Earthquake, its Brandish Spear): step out while it casts.
            if (unit?.kind === 5 && unit.position) {
              const target = event.target === this.accountId ? this.#livePosition(now) ?? this.position : this.units.get(event.target)?.position
              noteBossDanger(this.dangers, { source: event.source, skill: event.skill, caster: unit.position, target, now, castMs: event.duration || 0, seen: now + this.reactionMs })
            }
          }
          break
        }
        case "castCancel":
          if (event.id === this.accountId) {
            this.castingUntil = 0
            if (this.lastSkillSent) aid.failed(this.party, this.accountId, this.lastSkillSent.skill, this.lastSkillSent.targetId)
            // Something hit the bot: it holds its long casts until it is clear (combat.mjs castWouldBreak), so it
            // does not start the same one again at once from the same spot.
            this.lastHitAt = now
            this.#takeBackMark()
          } else {
            const unit = this.units.get(event.id)
            if (unit) unit.castingUntil = 0
          }
          break
        case "skillFailed":
          this.castingUntil = 0
          if (event.skill === this.pendingMark?.skill) this.#takeBackMark()
          if (event.skill === this.lastSkillSent?.skill) aid.failed(this.party, this.accountId, event.skill, this.lastSkillSent?.targetId)
          if (this.job.song && event.skill === this.job.song) this.performingUntil = 0
          // Raging Palm Strike is refused only without Explosion Spirits: whatever the bot thought, Fury is off.
          if (event.skill === skills.palmStrike) this.statuses.get(this.accountId)?.delete(efst.explosionSpirits)
          if (event.skill) {
            if (missingItemCauses.has(event.cause)) {
              this.#holdUntilRestocked(event.skill)
            } else if (event.skill === skills.resurrection && this.lastSkillSent?.skill === skills.resurrection && now - this.lastSkillSent.at < 3000) {
              // Mark only this target as briefly failed so the Priest rotates to other dead teammates or walks closer!
              this.failedResTargets.set(this.lastSkillSent.targetId, now + 6000)
              this.cooldowns.set(event.skill, Math.max(this.cooldowns.get(event.skill) ?? 0, now + 700))
            } else {
              // Short backoff on failed skill so a bot never freezes spamming a rejected weapon/catalyst/delay skill.
              this.cooldowns.set(event.skill, Math.max(this.cooldowns.get(event.skill) ?? 0, now + (event.cause === 0 ? 1200 : 4500)))
            }
          }
          break
        case "actionFailure":
          // 0 is rAthena's ARROWFAIL_NO_AMMO (clif_arrow_fail): nothing in the ammunition slot, sent for a shot or,
          // as its cast ends, for a skill that shoots. A player puts on another kind of arrow it carries; with none
          // left, the skill waits until the bot is restocked.
          if (event.reason === 0) {
            // The skill whose cast just ended, or one without a cast bar (Arrow Shower) sent a moment ago.
            const sent = this.lastSkillSent
            const casting = sent && ((this.castingUntil && now <= this.castingUntil + 1000) || now - sent.at < 500) ? sent.skill : undefined
            this.castingUntil = 0
            const spare = [...this.inventory.values()].find(item => item.location === wear.arrow && !item.equipped && item.count > 0)
            if (spare) this.session.equip(spare.index, wear.arrow)
            else if (casting) this.#holdUntilRestocked(casting)
          }
          break
        case "skillEffect":
        case "groundSkill":
          if (this.life && event.source !== this.accountId && event.target === this.accountId && event.skill === skills.resurrection) {
            const helper = this.party?.members.get(event.source)
            if (helper) remember(this.life, { kind: "rescued", who: helper.name, map: this.map }, now)
          }
          if (event.source === this.accountId || this.#namedForTarget(event)) {
            const landing = this.#landing(event.skill, now)
            if (landing) this.castingUntil = 0
            this.#startActDelay(event.skill, now)
            // The field lasts 4 s plus 1 s a level (skill_db HW_GRAVITATION Duration1); the bot casts level 5.
            if (event.type === "groundSkill" && event.skill === skills.gravitationField) this.anchoredUntil = now + 4000 + 1000 * (event.level || 5)
            if (event.skill === this.pendingMark?.skill) this.#confirmMark(true)
            // Amplify Magic Power is consumed on the next offensive spell cast.
            if (landing && event.skill !== skills.magicPower) this.statuses.get(this.accountId)?.delete(efst.magicPower)
          } else {
            const unit = this.units.get(event.source)
            if (unit) unit.castingUntil = 0
            if (event.type === "groundSkill" && (this.#isEnemy(event.source) || unit?.kind === 5)) {
              noteDanger(this.dangers, { ...event, now, seen: now + this.reactionMs })
            }
          }
          break
        case "attack": {
          if (event.source === this.accountId && event.skill) {
            const landing = this.#landing(event.skill, now)
            if (landing) this.castingUntil = 0
            this.#startActDelay(event.skill, now)
            if (event.skill === this.pendingMark?.skill) this.#confirmMark(true)
            if (landing && event.skill !== skills.magicPower) this.statuses.get(this.accountId)?.delete(efst.magicPower)
            // Asura Strike spends Explosion Spirits (rAthena's MO_EXTREMITYFIST ends SC_EXPLOSIONSPIRITS). A bot that
            // still counted Fury as on asked for Raging Palm Strike, which needs it, and was refused again and again.
            if (event.skill === skills.asuraStrike) this.statuses.get(this.accountId)?.delete(efst.explosionSpirits)
          }
          if (event.target === this.accountId && event.source !== this.accountId) {
            this.lastHitAt = now
            // Damage taken ends the bot's own Gravitation Field and frees it (rAthena status.cpp, status_damage).
            if (event.damage > 0) this.anchoredUntil = 0
            // Taking damage mid-walk triggers rAthena's damageMotion hitlock (~550ms without Endure); extend walkEnd
            // so the bot does not assume it arrived early and fire an out-of-range (>17-step) next leg.
            if (this.walkConfirmed && now < this.walkEnd && !this.statuses.get(this.accountId)?.has(efst.endure)) {
              this.walkEnd = Math.min(now + 4500, this.walkEnd + 550)
            }
          }
          const attacker = this.units.get(event.source)
          if (this.life && attacker?.kind === 0 && attacker.name && event.target === this.accountId && event.damage > 0 && isCastleMap(this.map)) {
            remember(this.life, { kind: "rival", who: attacker.name, map: this.map }, now)
          }
          // Whom each monster, or in a battleground each enemy player, is hitting, so tanks can peel it off.
          if ((attacker?.kind === 5 || this.#isEnemy(event.source)) && event.target) this.aggroTargets.set(event.source, event.target)
          break
        }
        case "vanish":
          if (event.id === this.accountId) {
            if (event.reason === 1) {
              this.dead = true
              this.deadSince = now
              this.performingUntil = 0
              if (activeHunt) this.huntDeaths = { hunt: activeHunt.id, count: (this.huntDeaths?.hunt === activeHunt.id ? this.huntDeaths.count : 0) + 1 }
              if(this.life)remember(this.life,{kind:"died",map:this.map},now)
            }
          } else {
            const unit = this.units.get(event.id)
            const member = this.party?.members.get(event.id)
            // The MVP a squad hunts left this bot's view: 1 means it died, anything else that it went out of sight
            // or teleported (#mvpTick tells a kill from a loss by this).
            if (activeHunt && event.id === activeHunt.mvpGid && !activeHunt.gone && this.errand?.kind === "mvp") activeHunt.gone = { reason: event.reason, at: now }
            // A camp's object that fell is no longer worth walking to.
            if (event.reason === 1 && this.side) sightingsFor(this.map, this.side).delete(event.id)
            if (this.homun && event.id === this.homun.gid) {
              if (event.reason === 1) {
                this.homun.alive = false
                this.homun.hp = 0
                this.homun.target = undefined
              } else {
                this.homun.position = undefined
              }
            }
            if (event.reason === 1 && (unit?.kind === 0 || member)) {
              // Keep dead player/party state on BOTH unit and party member so Priests know where to Resurrect them
              // even if the corpse briefly leaves the 14-cell view radius!
              if (unit) {
                unit.dead = true
                unit.hp = 0
              }
              if (member) {
                member.dead = true
                member.hp = 0
                if (unit?.position) {
                  member.x = unit.position.x
                  member.y = unit.position.y
                }
              }
            } else {
              this.units.delete(event.id)
              this.aggroTargets.delete(event.id)
              if (this.target === event.id) this.target = undefined
              if (this.homun?.target === event.id) this.homun.target = undefined
            }
          }
          break
        case "revive":
          if (event.id === this.accountId) {
            this.dead = false
            this.recoverUntil = now + 12000
            this.deadSince = 0
          } else {
            const unit = this.units.get(event.id)
            if (unit) unit.dead = false
            const member = this.party?.members.get(event.id)
            if (member) member.dead = false
            this.failedResTargets.delete(event.id)
          }
          break
        case "posture":
          if (event.id === this.accountId) this.sitting = event.sitting
          else {
            const unit = this.units.get(event.id)
            if (unit) unit.sitting = event.sitting
          }
          break
        case "groundItem":
          this.groundItems.set(event.id, event)
          break
        case "groundItemGone":
          this.groundItems.delete(event.id)
          this.lootAttempts.delete(event.id)
          break
        case "mvp":
          if (this.party && partyPacer.take(this.plan.name)) {
            this.session.emote(emotes.gg)
            this.partySay(pick(lines.mvpDown, this.random))
          }
          break
        case "party": {
          const prevLeader = this.#partyLeader()
          const prev = this.party?.members ?? new Map()
          const members = new Map()
          for (const m of event.members) {
            const old = prev.get(m.accountId)
            const nextMap = normalizeMapName(m.map)
            const sameMap = old && old.map === nextMap
            members.set(m.accountId, {
              ...old,
              ...m,
              map: nextMap,
              dead: sameMap ? Boolean(old.dead) : false,
              x: m.x ?? (sameMap ? old.x : 0),
              y: m.y ?? (sameMap ? old.y : 0),
            })
          }
          const wasInParty = Boolean(this.party)
          this.party = { name: event.name, members }
          const nextLeader = this.#partyLeader()
          if (!wasInParty || prevLeader?.map !== nextLeader?.map) this.#wake()
          // rAthena keeps a party over a sign-out: a hunting party of bots that a stopped host left behind is
          // left at sign-in. A party with a player in it is kept, online or not.
          if (!wasInParty && !this.errand && this.plan.role !== "battleground" && [...members.values()].every(m => names.has(m.name))) {
            setTimeout(() => {
              if (!stopping && this.party?.name === event.name && !this.errand && [...this.party.members.values()].every(m => names.has(m.name))) this.session.partyLeave()
            }, between(2000, 5000, this.random))
          }
          break
        }
        case "partyMember": {
          const prevLeader = this.#partyLeader()
          if (!this.party) this.party = { name: event.name, members: new Map() }
          const m = event.member
          const old = this.party.members.get(m.accountId)
          const nextMap = normalizeMapName(m.map)
          const sameMap = old && old.map === nextMap
          this.party.members.set(m.accountId, {
            ...old,
            ...m,
            map: nextMap,
            dead: sameMap ? Boolean(old.dead) : false,
            x: m.x || m.y ? m.x : (sameMap ? (old.x ?? 0) : 0),
            y: m.x || m.y ? m.y : (sameMap ? (old.y ?? 0) : 0),
          })
          const nextLeader = this.#partyLeader()
          if (prevLeader?.map !== nextLeader?.map) this.#wake()
          break
        }
        case "instanceQueue":
          if (this.party && /Endless Tower/i.test(event.name || "")) {
            this.wantTower = true
            this.#wake()
          }
          break
        case "instanceInfo":
          if (this.party && /Endless Tower/i.test(event.name || "")) {
            this.wantTower = true
            this.portalRequested = true
            this.#wake()
          }
          break
        case "instanceNotify":
          if (event.kind === 1 || event.kind === 2) {
            this.wantTower = false
            this.portalRequested = false
          }
          break
        case "partyHealth": {
          const member = this.party?.members.get(event.accountId)
          if (member) {
            member.hp = event.hp
            member.maxHp = event.maxHp
            if (event.maxHp > 0) member.dead = event.hp === 0
          }
          const unit = this.units.get(event.accountId)
          if (unit) {
            unit.hp = event.hp
            unit.maxHp = event.maxHp
            if (event.maxHp > 0) unit.dead = event.hp === 0
          }
          if (event.hp > 0) this.failedResTargets.delete(event.accountId)
          break
        }
        // Sent for a member out of sight too, whom nothing else tells of falling or getting up.
        case "partyAlive": {
          const member = this.party?.members.get(event.accountId)
          if (!member) break
          member.dead = event.dead
          if (event.dead) member.hp = 0
          else {
            // Its health follows in a packet of its own; a 0 kept until then would count it as fallen (partyAllies).
            if (member.hp === 0) Object.assign(member, { hp: undefined, maxHp: undefined })
            this.failedResTargets.delete(event.accountId)
          }
          break
        }
        case "partyJobLevel": {
          const member = this.party?.members.get(event.accountId)
          if (member) Object.assign(member, { job: event.job, level: event.level })
          break
        }
        case "homunInfo": {
          const prev = this.homun
          this.homun = {
            gid: prev?.gid,
            position: prev?.position,
            skills: prev?.skills ?? new Map(),
            lastSkillAt: prev?.lastSkillAt ?? 0,
            lastAttackAt: prev?.lastAttackAt ?? 0,
            lastFollowAt: prev?.lastFollowAt ?? 0,
            lastBuffAt: prev?.lastBuffAt ?? 0,
            lastBloodlustAt: prev?.lastBloodlustAt ?? 0,
            target: prev?.target,
            name: event.name,
            vaporized: event.vaporized,
            alive: event.alive,
            level: event.level,
            hunger: event.hunger,
            intimacy: event.intimacy,
            hp: event.hp,
            maxHp: event.maxHp,
            sp: event.sp,
            maxSp: event.maxSp,
          }
          break
        }
        case "homunParam":
          if (this.homun) {
            if (event.stat === 5) {
              this.homun.hp = event.value
              this.homun.alive = event.value > 0
            } else if (event.stat === 6) this.homun.maxHp = event.value
            else if (event.stat === 7) this.homun.sp = event.value
            else if (event.stat === 8) this.homun.maxSp = event.value
          }
          break
        case "homunState":
          if (event.kind === 0 && event.gid) {
            if (!this.homun) {
              this.homun = {
                gid: event.gid, alive: true, vaporized: false, hp: 1, maxHp: 1, sp: 0, maxSp: 0,
                skills: new Map(), lastSkillAt: 0, lastAttackAt: 0, lastFollowAt: 0, lastBuffAt: 0, lastBloodlustAt: 0,
              }
            } else {
              this.homun.gid = event.gid
            }
            const unit = this.units.get(event.gid)
            if (unit?.position) this.homun.position = unit.position
          }
          break
        case "homunSkills":
          if (!this.homun) {
            this.homun = {
              alive: true, vaporized: false, hp: 1, maxHp: 1, sp: 0, maxSp: 0,
              skills: new Map(), lastSkillAt: 0, lastAttackAt: 0, lastFollowAt: 0, lastBuffAt: 0, lastBloodlustAt: 0,
            }
          }
          this.homun.skills = new Map()
          for (const sk of event.skills) {
            if (sk.level > 0) this.homun.skills.set(sk.id, sk.level)
          }
          break
        case "partyPosition": {
          const member = this.party?.members.get(event.accountId)
          if (member) {
            member.x = event.x
            member.y = event.y
          }
          break
        }
        case "partyLeave":
          if (event.accountId === this.accountId) {
            this.party = undefined
            this.partyOrder = "follow"
            this.stance = "balanced"
            this.wantTower = false
            this.portalRequested = false
            if (this.errand?.kind === "member") this.#endErrand()
          } else {
            this.party?.members.delete(event.accountId)
          }
          break
        case "guildChat":
          this.#onGuildChat(event)
          break
        case "guildInvite":
          this.#onGuildInvite(event)
          break
        case "guildInfo":
        case "guildBelong":
          if (this.guildId !== (event.guildId || 0)) this.#resetGuild()
          this.guildId = event.guildId || 0
          this.guildName = event.name
          this.guildMaster = event.masterCharId === this.session.characterId || event.master === true
          // The emblem's version: 0 until the master sets one (bots/guilds.mjs gives a bot guild its own).
          if (event.emblem !== undefined) this.guildEmblem = event.emblem
          break
        case "guildRelations":
          this.guildAllies = new Set(event.relations.filter(entry => entry.relation === 0).map(entry => entry.guildId))
          break
        case "guildRelationRemoved":
          this.guildAllies.delete(event.guildId)
          this.guildRivals?.delete(event.guildId)
          break
        case "guildBroken":
        case "guildLeave":
          // guildLeave names the character that left or was expelled; guildBroken is the whole guild gone.
          if ((event.type === "guildBroken" && event.result === 0) || event.charId === this.session.characterId) {
            this.#resetGuild()
          }
          break
        case "partyInvite":
          this.#onPartyInvite(event)
          break
        case "partyChat":
          this.#onPartyChat(event)
          break
        case "whisper":
          this.#onWhisper(event)
          break
        case "chat":
          if (!event.self) this.#onPublicChat(event)
          break
        case "message": {
          if (event.channel === "system" && event.text === "Wait for your party leader to open this challenge.") this.hallUnavailable = true
          const career = this.plan.career && event.channel === "system" && /^bifrost:career (\d+) (\d+) (\d+)$/.exec(event.text)
          if (career) {
            this.job = careerJob(this.plan, Number(career[1]), this.job)
            this.look.job = this.job.id
            this.plan.level = Number(career[2])
            this.jobLevel = Number(career[3])
            this.plan.home = trainingGround(this.plan.level, huntZones)
            this.#questNews("became a " + this.job.name + ".")
            saveSoon()
            break
          }
          const progress = parseAdventureProgress(event.text)
          if (progress) {
            this.adventureProgress = progress
            this.adventureCheckedAt = Date.now()
            break
          }
        }
          // Flavius tells the map when a Crystal loses its Guardians and when a round ends.
          if (this.plan.role === "battleground" && hasObjectives(this.map) && noteAnnouncement(this.field, event.text)) {
            this.longWalk = undefined
            break
          }
          if (isTowerMap(this.map) && /All Monsters on the .* Level have been defeated/i.test(event.text)) {
            this.floorCleared = true
            this.#wake()
            if (this.party && partyPacer.take(this.plan.name)) {
              this.session.emote(emotes.ok)
              this.partySay(pick(lines.floorClear, this.random))
            }
          }
          break
        case "attackOutOfRange":
          // The server does not walk a character into range: the client does, then asks again.
          if (this.target) {
            const cell = approachCell(event.position, event.targetPosition, event.range, (x, y) => isWalkable(this.grid, x, y))
            this.session.move(cell.x, cell.y)
            setTimeout(() => this.target && this.session.attack(this.target), 650)
          }
          break
        case "error":
          if (!stopping) log(`${this.plan.name}: ${event.message}`)
          break
      }
      if (this.busyDialog && (event.type === "npcSay" || event.type === "npcNext" || event.type === "npcMenu" || event.type === "npcInput" || event.type === "npcClose" || event.type === "map" || event.type === "changeMap")) {
        this.npcQueue.push(event)
        this.npcWake?.()
      } else if (!this.busyDialog && event.type === "npcClose" && this.touchedNpc !== event.id) {
        // A close with no dialogue before it: rAthena's script end command sends one to the attached player
        // (script.cpp BUILDIN_FUNC(end)), so every kill that runs Bifrost's OnNPCKillEvent scripts (Rested EXP,
        // the Bounty Board) sends two. No window is open, so there is nothing to answer.
      } else if (!this.busyDialog && (event.type === "npcSay" || event.type === "npcNext" || event.type === "npcMenu" || event.type === "npcClose")) {
        // A dialogue the bot did not open: an NPC that speaks to whoever walks by (an OnTouch area). rAthena
        // refuses every walk while it is open (pc_cant_act checks npc_id), and Geffen's Continental Messenger
        // (128,90, three cells around) held one bot after another for a minute on the way north. Read it through
        // and close it, as a player clicks past it.
        if (this.touchedNpc !== event.id) {
          this.touchedNpc = event.id
          if (activeHunt) trace("npc.touch", this.plan.name, { map: this.map, npc: this.units.get(event.id)?.name ?? event.id })
        }
        const id = event.id
        if (event.type === "npcSay") {
          // Only marks the dialogue as open; its next, menu or close answer it.
        } else if (event.type === "npcNext") setTimeout(() => !stopping && this.session.npcContinue(id), between(250, 600, this.random))
        else if (event.type === "npcMenu") {
          this.session.npcSelect(id, 255)
          this.touchedNpc = undefined
        } else {
          this.session.npcCancel(id)
          this.touchedNpc = undefined
        }
      }
      if (guilds && (event.type.startsWith("guild") || event.type === "message")) guilds.onEvent(this, event)
      for (const waiter of [...this.waiters]) waiter(event)
    }

    until(predicate, description, ms = 15000) {
      return new Promise((resolve, reject) => {
        const done = (error, event) => {
          clearTimeout(timer)
          this.waiters = this.waiters.filter(item => item !== listen)
          if (error) reject(error)
          else resolve(event)
        }
        const listen = event => {
          if (event.type === "error") done(new Error(event.message))
          else if (predicate(event)) done(null, event)
        }
        const timer = setTimeout(() => done(new Error(`${this.plan.name} timed out waiting for ${description}.`)), ms)
        this.waiters.push(listen)
      })
    }

    say(text) {
      this.session.say(this.plan.name, text)
    }

    partySay(text) {
      this.session.partySay(this.plan.name, text)
    }

    #face(targetPos) {
      if (!this.position || !targetPos) return
      if (this.position.x === targetPos.x && this.position.y === targetPos.y) return
      this.session.turn(facingDirection(this.position, targetPos))
    }

    #greet(unit) {
      if (this.plan.role === "battleground") return
      if (names.has(unit.name) || greeted.has(unit.name) || this.plan.role === "hunter" || this.#withParty()) return
      if (!this.position || !unit.to || distance(this.position, unit.to) > 10 || this.random() > 0.55) return
      if (!pacerFor(this.map).take(this.plan.name)) return
      greeted.add(unit.name)
      setTimeout(() => {
        if (stopping || this.#withParty()) return
        this.#face(unit.to)
        this.session.emote(emotes.music)
        this.say(pick(lines.greetings, this.random).replace("%s", unit.name))
      }, between(1200, 3500, this.random))
    }

    // A player's guild invitation: a bot in no guild joins and fights for it in the War of Emperium. Battleground
    // bots fight for whichever team the queue gives them, so they stay out of guilds as they do of parties.
    #onGuildInvite(event) {
      const accept = this.plan.role !== "battleground" && !this.guildId
        && (!guilds?.isBotGuild(event.guildId) || (!this.companion?.owner && !this.companion?.pending && !this.party))
      this.session.guildReply(event.guildId, accept)
      // rAthena's guild_member_added sends belonginfo before its cached member position is always ready.
      // Ask for confirmed guild information after the join rather than treating an accepted invite as proof.
      if (accept) setTimeout(() => {
        if (!stopping) { this.session.guildMenu(); this.session.guildPage(0) }
      }, 1000)

      if (accept) setTimeout(() => !stopping && this.say(pick(lines.guildJoin, this.random)), between(1500, 3500, this.random))
    }

    #onPartyInvite(event) {
      // Battleground bots fight for whichever team the queue gives them, so they stay out of parties.
      if (this.plan.role === "battleground") {
        this.session.partyReply(event.partyId, false)
        return
      }
      // A hunting party of bots this bot was asked into (`#leadParty`).
      if (this.invitedTo && event.name === this.invitedTo && this.errand?.kind === "member") {
        this.invitedTo = undefined
        if (this.party) this.session.partyLeave()
        this.session.partyReply(event.partyId, true)
        setTimeout(() => !stopping && this.session.emote(emotes.ok), between(500, 1500, this.random))
        return
      }
      // Any other invitation is a player's: it comes before a hunt with bots.
      if (this.errand?.kind === "party" || this.errand?.kind === "member") this.#endErrand()
      // Accept party invites from players! If already in a party, leave the old one only if leader is offline.
      if (this.party) {
        const leader = this.#partyLeader()
        if (leader && leader.online && !names.has(leader.name)) {
          this.session.partyReply(event.partyId, false)
          return
        }
        this.session.partyLeave()
      }
      this.session.partyReply(event.partyId, true)
      this.partyOrder = "follow"
      this.stance = "balanced"
      this.#wake()
      setTimeout(() => {
        if (stopping || !this.party) return
        this.session.emote(emotes.ok)
        if (partyPacer.take(this.plan.name)) this.partySay(pick(lines.partyJoin, this.random))
      }, between(700, 1800, this.random))
    }

    // Bifrost's host-side controls operate through this bot's ordinary packets, never by editing live inventory rows.
    worldView() {
      if(this.session.idle || !this.map)return undefined
      const leader = this.#partyLeader()
      const equipped = [...this.inventory.values()]
        .filter(item => item.equipped && item.equipped !== wear.arrow)
        .map(item => ({ id: item.id, refine: item.refine ?? 0, location: item.equipped }))
      return { id: this.plan.username, name: this.plan.name, job: this.job.name, jobId: this.look?.job ?? this.job.id,
        archetype: this.job.archetype, level: this.plan.level, look: this.look ? { ...this.look } : undefined,
        equipped, map: this.map, position: this.position, accountId: this.accountId, leaderAccountId: leader?.accountId,
        hp: this.hp, maxHp: this.maxHp, sp: this.sp, maxSp: this.maxSp, dead: this.dead,
        guild: this.guildId ? this.guildName : undefined, guildId: this.guildId || undefined,
        goal: this.life?.goal, temperament: this.life?.temperament,
        skills: [...this.learnedSkills].map(([id,value]) => ({id,level:typeof value === "number" ? value : value.level})),
        inventory: this.companion?.owner ? [...this.inventory.values()] : undefined }
    }

    worldPulse(companion, savedLife) {
      this.life ??= createLife(this.plan.name, savedLife)
      const key=JSON.stringify([companion?.owner,companion?.benched,companion?.settings,this.party?.name])
      this.companion = companion
      if(key!==this.worldSettingsKey){
        this.worldSettingsKey=key
        this.stance = companion && !companion.benched ? companion.settings?.stance ?? "balanced" : "balanced"
        this.partyOrder = companion && !companion.benched && companion.settings?.movement === "stay" ? "stay" : "follow"
      }
      if(companion?.benched && this.party && Date.now()-(this.worldLeaveAt??0)>3000){this.worldLeaveAt=Date.now();this.session.partyLeave()}
      const actualLeader=this.#partyLeader()
      if(companion?.owner && actualLeader && !names.has(actualLeader.name) && actualLeader.accountId!==companion.owner.accountId && Date.now()-(this.worldLeaveAt??0)>3000){this.worldLeaveAt=Date.now();this.session.partyLeave()}
      if(this.marketOpen && this.party){this.session.vendingClose();this.marketOpen=false}
      const now = Date.now()
      const inTown = townMapSet.has(this.map)
      const previousGoal=this.life.goal
      const goal = chooseLifeGoal(this.life, {name:this.plan.name,inTown,resting:this.sitting,bagFull:this.maxWeight>0&&this.weight/this.maxWeight>0.45,canQuest:!this.#withParty()}, now)
      if(this.#withParty())this.worldExplore=undefined
      // Atelier: A town bot still home from its last outing does not set off exploring either (Bifrost's pacing).
      if(now >= this.foundingUntil && goal!==previousGoal && goal==="explore" && !this.party && !this.errand && this.hp>this.maxHp*0.6 && this.weight<this.maxWeight*0.45 && this.#homeTimeOver(now)){
        const cost = worldCostsFrom(travelGraph, this.map, { maxCost: 4 })
        const zone=huntZones.filter(zone=>zone.map!==this.map&&zone.level<=levelOf(this.plan)&&zone.level>=levelOf(this.plan)-25)
          .sort((a,b)=>(this.life.visits[a.map]??0)-(this.life.visits[b.map]??0)).slice(0,6)
          .find(zone => cost(zone.map) !== undefined)
        if(zone)this.worldExplore={zone,until:this.life.goalUntil}
        // Atelier: Back from exploring, a town bot stays home a while, as after any outing.
        if(zone && this.plan.role!=="hunter")this.nextOutingAt=this.life.goalUntil+between(30*60000,60*60000,this.random)
      }
      // A merchant in the mood to trade opens its own shop; the errand would take the same loot to a Tool Dealer first.
      if (goal !== previousGoal && goal === "market" && this.marketConfig?.enabled && merchants.has(this.job.name)) this.marketNext = Math.min(this.marketNext, now)
      else if (goal!==previousGoal && (goal === "story" || goal === "market")) this.nextErrandAt = Math.min(this.nextErrandAt, now)
      if (this.map && !this.life.visits[this.map]) {
        this.life.visits[this.map] = now
        this.life.visits = Object.fromEntries(Object.entries(this.life.visits).slice(-48))
        remember(this.life,{kind:"discovery",map:this.map},now)
        if(Object.keys(this.life.visits).length>1)this.worldNews.push({kind:"discovery",map:this.map,text:`reached ${mapName(this.map)} for the first time.`})
      }
      const leader = this.#partyLeader()
      if (!leader) this.lastRememberedLeader = undefined
      if (leader && leader.name !== this.plan.name && leader.name !== this.lastRememberedLeader) {
        remember(this.life,{kind:"party",who:leader.name,map:this.map},now)
        this.lastRememberedLeader = leader.name
      }
    }

    async worldCommand(command) {
      if (this.plan.role === "battleground") throw new Error("Battleground bots are not recruitable")
      const actor = this.units.get(command.actor.accountId)
      const leader = this.#partyLeader()
      if (["order","recruit","trade","returnItem","equip","unequip"].includes(command.action) && leader?.accountId !== command.actor.accountId)
        throw new Error("The companion must be in your party, with you leading")
      if (command.action === "bench" || command.action === "release") {
        if (this.party && Date.now()-(this.worldLeaveAt??0)>3000){this.worldLeaveAt=Date.now();this.session.partyLeave()}
        this.partyOrder = "follow"
        return "Returned to an independent routine"
      }
      if (command.action === "settings") return "Combat preferences saved"
      // The order's own word stands for the line a player would have typed: "buff" is read for which buffs it asks.
      if (command.action === "order") {
        const order = companionCommand(command.order, this.plan.name)
        if (!order) throw new Error("Unknown order")
        this.#handleCommand(order, leader.name)
        return "Order received"
      }
      if(command.action === "equip" || command.action === "unequip") {
        const item=this.inventory.get(command.index)
        if(!item)throw new Error("The item is no longer in this bag")
        if(command.action === "unequip")this.session.unequip(item.index)
        else if(item.location)this.session.equip(item.index,item.location)
        else throw new Error("This item is not equipment")
        return "Equipment request sent; the server checks class and level requirements"
      }
      if (command.action === "trade" || command.action === "returnItem") {
        if (!actor?.position || !this.position || distance(actor.position,this.position)>2) throw new Error("Stand within two cells of the companion")
        let item
        if (command.action === "returnItem") {
          item=this.inventory.get(command.index)
          if(!item || item.count<command.count)throw new Error("The companion no longer carries that amount")
          if(item.equipped)throw new Error("Unequip that item through the companion's gear controls first")
        }
        this.worldTrade = {actor:command.actor,index:item?.index,count:command.count,at:Date.now(),name:leader.name}
        this.session.tradeRequest(command.actor.accountId)
        return "Accept the normal trade window to exchange supplies"
      }
      return "Companion updated"
    }

    #llmContext() {
      return {
        name: this.plan.name,
        job: this.plan.job,
        level: this.plan.level ?? 85,
        map: this.map,
        role: this.plan.role,
        inParty: Boolean(this.#withParty()),
        inBattleground: isBattlegroundMap(this.map),
        summary: this.life?.memories?.slice(-2).map(m => `${m.kind}${m.map ? ` in ${m.map}` : ""}`).join(", "),
      }
    }

    #onGuildChat(event) {
      if (!this.guildId || this.plan.role === "battleground") return
      const order = parseGuildOrder(event.text, this.plan.name, [...names])
      if (!order) {
        const stripped = event.text.includes(" : ") ? event.text.slice(event.text.indexOf(" : ") + 3).trim() : event.text.trim()
        const speaker = event.text.includes(" : ") ? event.text.slice(0, event.text.indexOf(" : ")).trim() : "Guildmate"
        if (!names.has(speaker) && llmConfig.enabled && stripped && (stripped.toLowerCase().includes(this.plan.name.toLowerCase()) || this.random() < 0.25)) {
          llm.ask({ bot: this.#llmContext(), speaker, text: stripped, channel: "guild" }).then(reply => {
            if (reply && !stopping && partyPacer.take(this.plan.name)) this.session.guildSay(this.plan.name, reply)
          }).catch(() => {})
        }
        return
      }
      if (order.action === "cancel") {
        if (this.guildOrder?.automatic || guilds?.isBotGuild(this.guildId)) this.declinedWar = true
        this.guildOrder = undefined
      } else if (order.action === "retreat") {
        this.guildOrder = { action: "retreat", map: "prontera", point: { x: 156, y: 185 } }
      } else {
        const sender = [...this.units.values()].find(unit => unit.name === order.sender && unit.guildId === this.guildId)
        const previousMap = order.action === "rally" && sender ? this.map : this.guildOrder?.map
        const map = order.map ?? previousMap ?? (sender ? this.map : undefined)
        const point = order.point ?? (order.action === "rally" ? sender?.position : emperiumSpots[map])
        if (!isCastleMap(map) || !point || (order.action === "rally" && !order.point && map !== this.map)) {
          this.session.guildSay(this.plan.name, "Use siege <castle>, defend <castle>, rally <castle> <x> <y>, retreat, or cancel.")
          return
        }
        this.guildOrder = { action: order.action, map, point: { ...point } }
      }
      this.route = undefined
      this.target = undefined
      if (this.position && !this.dead) this.session.move(this.position.x, this.position.y)
      if (this.sitting) this.session.sit(false)
      if (partyPacer.take(this.plan.name)) this.session.guildSay(this.plan.name, this.guildOrder
        ? `${this.guildOrder.action}: ${this.guildOrder.map}.` : "Guild order cancelled.")
      log(`${this.plan.name}: guild order ${order.action}${this.guildOrder ? ` ${this.guildOrder.map}` : ""}.`)
      this.#wake()
    }

    #onPartyChat(event) {
      if (event.accountId === this.accountId) return
      const sender = this.party?.members.get(event.accountId)
      if (sender && names.has(sender.name)) return
      // Orders are the leader's; a buff anyone in the party may ask for.
      const cmd = parseCommand(event.text, [...names])
      if (cmd && (cmd.action === "buff" || event.accountId === this.#partyLeader()?.accountId)) {
        if (cmd.targetBot && cmd.targetBot.toLowerCase() !== this.plan.name.toLowerCase()) return
        this.#handleCommand(cmd, sender?.name)
        return
      }
      if (this.understand?.("party", event)) return // Atelier: Being understood (spec 02) answers a party question it understood, after his leader's commands; false leaves it to his reply (the observer of the fork's society layer sets it).
      if (!llmConfig.enabled) return
      const stripped = event.text.includes(" : ") ? event.text.slice(event.text.indexOf(" : ") + 3).trim() : event.text.trim()
      const speaker = sender?.name || (event.text.includes(" : ") ? event.text.slice(0, event.text.indexOf(" : ")).trim() : "Teammate")
      const mentionsMe = stripped.toLowerCase().includes(this.plan.name.toLowerCase())
      if (stripped && (mentionsMe || this.random() < 0.35)) {
        llm.ask({ bot: this.#llmContext(), speaker, text: stripped, channel: "party" }).then(reply => {
          if (reply && !stopping && (mentionsMe || partyPacer.take(this.plan.name))) this.partySay(reply)
        }).catch(() => {})
      }
    }

    #onWhisper(event) {
      if (names.has(event.from)) return
      const cmd = parseCommand(event.text, [...names])
      const member = cmd?.action === "buff" && [...this.party?.members.values() ?? []].some(m => m.name === event.from)
      if (cmd && this.party && (member || event.from === this.#partyLeader()?.name)) {
        this.#handleCommand(cmd, event.from, true)
        return
      }
      if (cmd?.action === "buff") {
        const asker = [...this.units.values()].find(unit => unit.kind === 0 && unit.name === event.from)
        this.session.whisper(event.from, this.#helpWhisperer(readBuffRequest(event.text, names), asker))
        return
      }
      if (cmd?.action === "help") {
        this.session.whisper(event.from, lines.helpReply)
        return
      }
      if (this.understand?.("whisper", event)) return // Atelier: Being understood (spec 02) answers a whisper it understood, after his party commands and help; false leaves it to his reply (the observer of the fork's society layer sets it).
      const fallback = () => (this.life && memoryGreeting(this.life, event.from)) || socialReply(event.text, this.plan.name, this.plan.job, this.random)
      if (llmConfig.enabled) {
        llm.ask({ bot: this.#llmContext(), speaker: event.from, text: event.text, channel: "whisper" }).then(reply => {
          const text = reply || fallback()
          if (text && !stopping) this.session.whisper(event.from, text)
        }).catch(() => {
          const text = fallback()
          if (text && !stopping) this.session.whisper(event.from, text)
        })
        return
      }
      const reply = fallback()
      if (reply) {
        setTimeout(() => !stopping && this.session.whisper(event.from, reply), between(800, 2000, this.random))
      }
    }

    #onPublicChat(event) {
      const speaker = this.units.get(event.id)
      if (!speaker || speaker.kind !== 0 || names.has(speaker.name)) return
      if (!this.position || !speaker.position || distance(this.position, speaker.position) > 7) return
      if (this.#onBuffRequest(event, speaker)) return // Atelier: changes Bifrost's behaviour (greetings, 2026-12-18): his "|| this.#withParty()" moved to below the hook, so a bot in a party with a player can answer a greeting in public.
      if (this.understand?.("public", event, speaker)) return // Atelier: Being understood (spec 02) answers a public question it understood, once for every bot that heard it; false leaves it to his reply (the observer of the fork's society layer sets it).
      if (this.#withParty()) return // Atelier: changes Bifrost's behaviour (greetings, 2026-12-18): his party check, now after the hook; Being understood takes only greetings from a bot in a party with a player, and everything else still stops here, as in his code.
      const mentionsMe = event.text.toLowerCase().includes(this.plan.name.toLowerCase())
      if (!mentionsMe && this.random() > 0.35) return
      if (llmConfig.enabled) {
        if (!pacerFor(this.map).take(this.plan.name)) return
        const stripped = event.text.includes(" : ") ? event.text.slice(event.text.indexOf(" : ") + 3).trim() : event.text.trim()
        llm.ask({ bot: this.#llmContext(), speaker: speaker.name, text: stripped, channel: "public" }).then(reply => {
          const text = reply || socialReply(event.text, this.plan.name, this.plan.job, this.random)
          if (!text || stopping || this.#withParty()) return
          this.#face(speaker.position)
          this.say(text)
        }).catch(() => {})
        return
      }
      const reply = socialReply(event.text, this.plan.name, this.plan.job, this.random)
      if (!reply || !pacerFor(this.map).take(this.plan.name)) return
      setTimeout(() => {
        if (stopping || this.#withParty()) return
        this.#face(speaker.position)
        this.say(reply)
      }, between(1000, 2600, this.random))
    }

    /** Whether this bot has one of the buffs players ask for: it knows it, its owner allows it and so does the map. */
    #knowsBuff(buff) {
      return this.learnedSkills.has(buff.skill) && !(isCastleMap(this.map) && forbiddenInCastle.has(buff.skill)) && !this.companion?.settings?.disabledSkills?.includes(buff.skill)
    }

    /** Whether it can cast that buff now: it has the SP and the bottle for it, and for a song an instrument or a whip in hand. */
    #canGive(buff) {
      return this.#knowsBuff(buff) && this.sp >= buff.sp && (!buff.item || Boolean(findItem(this.inventory, buff.item)))
        && (buff.reach !== "song" || [...this.inventory.values()].some(item => item.equipped & wear.rightHand))
    }

    /** What to say to a request this bot gives nothing of: the buff is not its own, or it cannot cast it just now. */
    #excuse(request) {
      return shareBuffs(request, [{ knows: buff => this.#knowsBuff(buff) }]).size ? "I can't right now, sorry." : "I don't have that one, sorry."
    }

    /** What this bot casts of a request when `helpers` share it out (bots/buffs.mjs `shareBuffs`). */
    #shareOf(request, helpers) {
      const shares = shareBuffs(request, helpers.map(bot => ({ bot, knows: buff => bot.#canGive(buff) })))
      return [...shares].find(([helper]) => helper.bot === this)?.[1] ?? []
    }

    /** Takes an order on, up to a few at a time, each with twenty seconds of its own to be cast in. The same again while it waits, or within three seconds, is one. */
    #orderBuffs(buffs, options) {
      const now = Date.now()
      const same = order => order.askerId === options.askerId && order.buffs.length === buffs.length && buffs.every(buff => order.buffs.includes(buff))
      if (this.buffOrders.length >= 4 || this.buffOrders.some(same) || (this.lastBuffOrder && now - this.lastBuffOrderAt < 3000 && same(this.lastBuffOrder))) return
      this.lastBuffOrder = buffOrder(buffs, { until: now + 20000 * (this.buffOrders.length + 1), ...options })
      this.lastBuffOrderAt = now
      this.buffOrders.push(this.lastBuffOrder)
      this.#wake()
    }

    /** Renews this bot's share of the common buffs on a whole squad of bots, before a fight. */
    refreshBuffs(squad, until) {
      const buffs = this.#shareOf({ buffs: [], common: true }, squad)
      const coats = Boolean(this.job.coats)
      if (buffs.length || coats) this.#orderBuffs(buffs, { askerId: this.accountId, everyone: true, coats, until })
    }

    /** Whether this bot can stop for a player outside its party. */
    #freeToHelp() {
      return !this.dead && !this.session.idle && Boolean(this.position) && !this.#withParty() && !this.errand && !this.guildOrder
        && !this.busyDialog && !this.marketOpen && !this.worldTrade && this.plan.role !== "battleground"
        && !isCastleMap(this.map) && Date.now() - this.lastHitAt > 5000
    }

    /** The buffs of a request this bot can put on someone outside its party. */
    #forStranger(request) {
      return this.#shareOf(request, [this]).filter(buff => buff.reach === "anyone" || buff.reach === "song")
    }

    /**
     * Takes up a request for buffs in public chat. A party's own bots answer its members; anyone else gets the bot they
     * name, or the free one nearby that knows the most of what they ask for. Every bot that hears a line comes here, so
     * the first to hear it decides for all. Returns whether the line needs no other answer.
     */
    #onBuffRequest(event, speaker) {
      const heard = hearBuffRequest(event)
      if (!heard.request) return false
      const { request, named } = heard
      if (this.party?.members.has(speaker.id)) {
        if (named && named !== this.plan.name) return true
        this.#handleCommand({ action: "buff", targetBot: named, raw: heard.line }, speaker.name)
        return true
      }
      heard.handled ??= this.#findHelper(request, speaker, named)
      return heard.handled
    }

    /** Has the best bot near a player outside its party cast what they ask for. False when none here can. */
    #findHelper(request, speaker, named) {
      const near = population.onMap(this.map).filter(bot => bot.position && distance(bot.position, speaker.position) <= 9)
      // Their own party's bots have heard them too.
      if (!named && near.some(bot => bot.party?.members.has(speaker.id) && bot.#shareOf(request, [bot]).length)) return true
      const helper = near.filter(bot => (!named || bot.plan.name === named) && bot.#freeToHelp())
        .map(bot => ({ bot, count: bot.#forStranger(request).length }))
        .filter(({ count }) => count)
        .sort((a, b) => b.count - a.count || distance(a.bot.position, speaker.position) - distance(b.bot.position, speaker.position))[0]?.bot
      if (!helper) return false
      const buffs = helper.#forStranger(request)
      helper.#orderBuffs(buffs, { askerId: speaker.id })
      if (pacerFor(this.map).take(helper.plan.name)) setTimeout(() => !stopping && helper.say(`${listBuffs(buffs)}, coming up!`), between(400, 900, this.random))
      return true
    }

    /** Takes up a whispered request from someone outside the party, and returns the answer. */
    #helpWhisperer(request, asker) {
      const buffs = this.#forStranger(request)
      if (!buffs.length) {
        const own = this.#shareOf(request, [this])
        return own.length ? `I can only cast ${listBuffs(own)} for my own party. Send me an invite!` : this.#excuse(request)
      }
      if (!this.#freeToHelp()) return "I can't right now, sorry."
      if (!asker?.position || distance(asker.position, this.position) > 9) return "Come and stand by me, then ask again."
      this.#orderBuffs(buffs, { askerId: asker.id })
      return `${listBuffs(buffs)}, coming up!`
    }

    #handleCommand(cmd, fromName, viaWhisper = false) {
      const now = Date.now()
      const reply = text => {
        if (viaWhisper && fromName) this.session.whisper(fromName, text)
        else if (partyPacer.take(this.plan.name) || cmd.targetBot) this.partySay(text)
      }
      switch (cmd.action) {
        case "follow":
          this.partyOrder = "follow"
          this.portalRequested = false
          if (this.sitting) this.session.sit(false)
          this.session.emote(emotes.ok)
          reply("Following!")
          break
        case "stay":
          this.partyOrder = "stay"
          this.portalRequested = false
          this.session.emote(emotes.nod)
          reply("Holding position here.")
          break
        case "sit":
          this.partyOrder = "sit"
          this.portalRequested = false
          if (!this.sitting) this.session.sit(true)
          reply("Taking a seat.")
          break
        case "stand":
          this.partyOrder = "stay"
          if (this.sitting) this.session.sit(false)
          this.session.emote(emotes.ok)
          break
        case "portal":
          this.partyOrder = "follow"
          this.portalRequested = true
          if (this.map === "prontera" || this.map === "e_tower") this.wantTower = true
          this.session.emote(emotes.go)
          reply("Heading through the portal!")
          break
        case "tower":
          this.partyOrder = "follow"
          this.wantTower = true
          this.portalRequested = true
          this.session.emote(emotes.go)
          reply("On my way to Endless Tower!")
          break
        case "buff": {
          const request = readBuffRequest(cmd.raw, names)
          const asker = [...this.party.members.values()].find(member => member.name === fromName)
          if (!request || !asker) break
          const asked = cmd.targetBot || viaWhisper
          const helpers = asked ? [this] : bots.filter(bot => bot.map === this.map && !bot.dead && !bot.session.idle && this.party.members.has(bot.accountId))
          const buffs = this.#shareOf(request, helpers)
          const coats = Boolean(this.job.coats) && request.common
          if (buffs.length || coats) this.#orderBuffs(buffs, { askerId: asker.accountId, everyone: request.everyone, coats })
          if (!buffs.length) {
            if (coats) reply("Coating up!")
            // With nobody to cast it, the first bot that would otherwise have it says so for the party.
            else if (asked || (!shareBuffs(request, helpers.map(bot => ({ knows: buff => bot.#canGive(buff) }))).size
              && [...shareBuffs(request, helpers.map(bot => ({ bot, knows: buff => bot.#knowsBuff(buff) }))).keys()][0]?.bot === this)) reply(this.#excuse(request))
          } else reply(request.common ? "Buffs coming right up!" : `${listBuffs(buffs)}, coming up!`)
          break
        }
        case "heal":
          this.forceHealUntil = now + 8000
          if (this.job.archetype === "support" || this.job.name === "Monk" || this.job.name === "Champion") reply("Healing now!")
          else if (this.job.bottles) reply("Pitching potions now!")
          break
        case "res":
          this.forceResUntil = now + 10000
          if (this.job.archetype === "support") reply("Looking for fallen teammates!")
          break
        case "sp":
          this.forceSpUntil = now + 8000
          if (this.job.name === "Professor") reply("Sending SP your way!")
          break
        case "aggressive":
          this.stance = "aggressive"
          this.partyOrder = "follow"
          this.session.emote(emotes.go)
          reply("Going all in!")
          break
        case "defensive":
          this.stance = "passive"
          reply("Playing it safe, holding fire.")
          break
        case "reset":
          this.wantTower = false
          this.portalRequested = false
          if (this.dead) {
            this.session.respawn()
          } else {
            const bwing = findItem(this.inventory, consumables.butterflyWing)
            if (bwing) this.session.use(bwing.index)
          }
          reply("Heading back to Prontera.")
          break
        case "leave":
          reply(pick(lines.partyLeave, this.random))
          setTimeout(() => !stopping && this.session.partyLeave(), 600)
          break
        case "status": {
          const hpP = this.maxHp ? Math.round((this.hp / this.maxHp) * 100) : 100
          const spP = this.maxSp ? Math.round((this.sp / this.maxSp) * 100) : 100
          const pots = findItem(this.inventory, consumables.whitePot)?.count ?? 0
          const gems = findItem(this.inventory, consumables.blueGem)?.count
          const extra = gems !== undefined ? `, ${gems} gems` : ""
          const msg = `${this.plan.job} | ${this.map} | HP ${hpP}% SP ${spP}% | ${pots} pots${extra} (${this.partyOrder}/${this.stance})`
          if (viaWhisper && fromName) this.session.whisper(fromName, msg)
          else this.partySay(msg)
          break
        }
        case "help":
          reply(lines.helpReply)
          break
      }
      this.#wake()
    }

    /**
     * Whether this bot plays as part of its party right now: a player (not another bot) of the party is online.
     * A party whose players have all signed off leaves its bots to carry on alone until one comes back.
     */
    #withParty() {
      if (!this.party) return false
      for (const member of this.party.members.values()) {
        if (member.online && member.accountId !== this.accountId && !names.has(member.name)) return true
      }
      return false
    }

    #partyLeader() {
      if (!this.party) return undefined
      const members = [...this.party.members.values()]
      return members.find(m => m.leader && !names.has(m.name))
        ?? members.find(m => !names.has(m.name) && m.online)
        ?? members.find(m => m.leader)
    }

    #chat(chance = 0.25) {
      if (this.random() < chance && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines[this.plan.role], this.random))
    }

    // The login server remembers an account for a few seconds after it leaves, and refuses it meanwhile.
    async #characters() {
      for (let attempt = 1; ; attempt++) {
        this.session.connect(token, this.plan.username, this.plan.password)
        try {
          return await this.until(event => event.type === "characters", "the character list")
        } catch (error) {
          this.session.close()
          if (attempt >= 5) throw error
          await sleep(4000)
        }
      }
    }

    #resetGuild() {
      this.guildId = 0
      this.guildMaster = false
      this.guildRivals = undefined
      this.guildSize = undefined
      this.guildPoints = undefined
      this.guildRefresh = 0
      this.approved = false
      this.guildOrder = undefined
      this.guildAllies = new Set()
      this.guildName = undefined
      this.guildEmblem = undefined
      this.knownRelations = undefined
      this.lastCampaign = undefined
    }

    async signIn({ quiet = false } = {}) {
      // A disconnected bot may have been expelled while offline. Re-establish membership from server
      // packets before accepting new orders, rather than retaining a stale guild or its orders.
      this.#resetGuild()
      const { plan } = this
      const list = await this.#characters()
      const mine = list.characters.find(character => character.name === plan.name) ?? list.characters[0]
      if (!mine) throw new Error(`${plan.name} has no character on this account.`)
      // The map server only sends Zeny when it changes; the character list carries what the bot starts with.
      this.zeny = mine.zeny ?? 0
      if (plan.career) {
        this.job = careerJob(plan, mine.job, this.job)
        this.jobLevel = mine.jobLevel
        this.training = {}
        this.plan.level = mine.level
        this.plan.home = trainingGround(mine.level, huntZones)
      }
      this.look = {
        job: mine.job ?? this.job.id, sex: plan.sex === "F" ? "Female" : "Male", hair: mine.hair ?? plan.hair ?? 1,
        hairColor: mine.hairColor ?? plan.hairColor ?? 0, clothesColor: mine.clothesColor ?? plan.clothesColor ?? 0,
        weapon: mine.weapon ?? 0, shield: mine.shield ?? 0,
        headTop: mine.headTop ?? 0, headMid: mine.headMid ?? 0, headBottom: mine.headBottom ?? 0, robe: mine.robe ?? 0,
      }
      // A new session is in no battleground queue, whatever the last one was waiting for.
      this.queue = "idle"
      this.assignment = undefined
      this.leavingSince = 0
      this.session.select(mine.slot)
      // A character server that never sends the bot on to the map (seen when 500 bots signed in again at once after
      // a game server restart) left the session between servers, neither playing nor idle, so `live` never signed
      // the bot in again. Closing it makes the next turn of `live` start afresh.
      await this.until(event => event.type === "map", "the map").catch(error => {
        this.session.close()
        throw error
      })
      this.#setGrid(this.map, await sharedMapGrids.get(this.map))
      if (!quiet) log(`${plan.name} the ${plan.job} is in ${this.map} at ${this.position.x},${this.position.y} (${plan.role}/${this.job.archetype}).`)
    }

    /** Executes a single tactical action produced by `decideAction()`. */
    #executeAction(action, now) {
      if (!action) return false
      if (this.plan.career && (action.type === "useSkill" || action.type === "useSkillAt")) {
        const learned = this.learnedSkills.get(action.skill)
        if (!learned) return false
        action = { ...action, level: Math.min(action.level, learned) }
      }
      if (telemetry && activeHunt) this.#traceAction(action)
      switch (action.type) {
        case "wait":
        case "waitDead":
          return true
        case "autoRevive":
          this.session.autoRevive()
          aid.sent(this.party, this.accountId, action, now)
          if (action.emote !== undefined) setTimeout(() => !stopping && this.session.emote(action.emote), 400)
          this.lastActionAt = now
          return true
        case "respawn":
          this.session.respawn()
          this.lastActionAt = now
          return true
        case "useItem":
          this.session.use(action.index)
          this.lastItemAt = now
          if (action.urgent && this.party && partyPacer.take(this.plan.name)) {
            this.session.emote(emotes.sweat)
            this.partySay(pick(lines.lowHp, this.random))
          }
          return true
        case "useItemOn":
          if (this.sitting) this.session.sit(false)
          this.pendingItemSkillTarget = { targetId: action.targetId, expiresAt: now + 3500 }
          this.session.use(action.index)
          aid.sent(this.party, this.accountId, action, now)
          this.lastItemAt = now
          this.lastActionAt = now
          if (action.callout === "resurrecting" && this.party && partyPacer.take(this.plan.name)) {
            this.partySay(pick(lines.resurrecting, this.random).replace("%s", action.targetName || "teammate"))
          }
          return true
        case "equip":
          if (action.location === wear.arrow) this.nextAmmoAt = now + 1500
          this.session.equip(action.index, action.location)
          this.lastActionAt = now
          return true
        case "move":
          if (this.opt1 === 1 || this.opt1 === 2 || this.opt1 === 3 || this.opt1 === 4 || this.opt1 === 6) return true
          // rAthena moves no one who is casting or held by Gravitation Field (unit_can_move); wait for it to end.
          if (now < this.castingUntil) return true
          if (this.sitting) this.session.sit(false)
          if (this.walkConfirmed && this.walkTo && now < this.walkEnd - 250 && distance(this.walkTo, action) <= 2) {
            return true
          }
          this.walkConfirmed = false
          this.pendingMoveAt = now
          this.session.move(action.x, action.y)
          this.lastMoveAt = now
          return true
        case "useSkill": {
          if (this.sitting) this.session.sit(false)
          const unit = this.units.get(action.targetId)
          if (unit?.position) this.#face(unit.position)
          this.session.useSkill(action.skill, action.level, action.targetId)
          aid.sent(this.party, this.accountId, action, now)
          this.lastSkillSent = { skill: action.skill, targetId: action.targetId, at: now }
          const reuse = reuseDelays.get(action.skill)
          if (reuse) this.cooldowns.set(action.skill, Math.max(this.cooldowns.get(action.skill) ?? 0, now + reuse))
          this.lastActionAt = now
          if (action.tracksStatus !== undefined || action.ordered) this.#markBuff(action)
          if (action.ordered && action.tag === "song") this.encoreUntil = now + 60000
          if (action.tag === "magnificat") this.lastMagniAt = now
          if (action.tag === "lex") this.lastLexAt = now
          if (action.tag === "exhale") this.lastExhaleAt = now
          if (action.tag === "song") {
            this.lastSongAt = now
            this.performingUntil = now + 180000
          }
          if (action.tag === "cancelSong") this.performingUntil = 0
          if (action.tag === "dispell") this.lastDispellAt = now
          if (action.tag === "spiderWeb") this.lastWebAt = now
          if (action.tag === "joke") this.lastJokeAt = now
          if (action.tag === "memorize") this.lastMemorizeAt = now
          if (action.tag === "gloria") this.lastGloriaAt = now
          if (action.tag === "pressure") this.lastPressureAt = now
          if (action.tag === "grandCross") this.lastGrandCrossAt = now
          if (action.tag === "headCrush") this.lastHeadCrushAt = now
          if (action.tag === "pitcher") this.lastPitcherAt = now
          if (action.tag === "coat") this.lastCoatAt = now
          if (action.tag === "aoe") this.aoeCycle++
          if (action.callout === "resurrecting" && this.party && partyPacer.take(this.plan.name)) {
            this.partySay(pick(lines.resurrecting, this.random).replace("%s", action.targetName || "teammate"))
          }
          return true
        }
        case "useSkillAt": {
          if (action.skill === skills.bodyRelocation) {
            // The last Snap left the bot where it stood (the server would not move it there): leave Snap alone
            // for a while instead of trying it every turn.
            const tried = this.snapTried
            if (tried && now - tried.at < 6000 && this.position && distance(tried.from, this.position) < 1) {
              this.cooldowns.set(action.skill, now + 10000)
              this.snapTried = undefined
              return false
            }
            if (this.position) this.snapTried = { at: now, from: { ...this.position } }
          }
          if (this.sitting) this.session.sit(false)
          this.#face(action)
          this.session.useSkillAt(action.skill, action.level, action.x, action.y)
          this.lastSkillSent = { skill: action.skill, at: now }
          this.lastActionAt = now
          if (action.tag === "safetyWall" || action.skill === skills.safetyWall) {
            this.lastSafetyWallAt = now
            noteGroundProtection(groundCellsFor(this.map), "safetyWall", action.x, action.y, now)
          }
          if (action.tag === "pneuma" || action.skill === skills.pneuma) {
            this.lastPneumaAt = now
            noteGroundProtection(groundCellsFor(this.map), "pneuma", action.x, action.y, now)
          }
          if (action.tag === "sanctuary") this.lastSanctuaryAt = now
          if (action.tag === "lp") this.lastLpAt = now
          if (action.tag === "quagmire") this.lastQuagAt = now
          if (action.tag === "fogWall") this.lastFogAt = now
          if (action.tag === "hammer") this.lastHammerAt = now
          if (action.tag === "demo") this.lastDemoAt = now
          if (action.tag === "pitcher") this.lastPitcherAt = now
          if (action.tag === "aoe") this.aoeCycle++
          return true
        }
        case "attack":
          if (this.sitting) this.session.sit(false)
          this.target = action.targetId
          if (now - this.lastAttack > 1800) {
            this.session.attack(action.targetId)
            this.lastAttack = now
          }
          this.lastActionAt = now
          return true
      }
      return false
    }

    #talkNpc(npcId, matchers, options) {
      return talkNpc(this, () => stopping, npcId, matchers, options)
    }

    /** Picks a nearby 1-2 cell walkable neighbor around `origin` to force a `selfWalk` position resync from rAthena. */
    #recoveryNudge(grid, origin, attempt) {
      if (!grid || !origin) return undefined
      const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]
      const start = attempt % dirs.length
      for (const step of [1, 2]) {
        for (let i = 0; i < dirs.length; i++) {
          const [dx, dy] = dirs[(start + i) % dirs.length]
          const x = origin.x + dx * step
          const y = origin.y + dy * step
          if (isWalkable(grid, x, y)) return { x, y }
        }
      }
      return undefined
    }

    /**
     * Whether a hit or effect of the bot's own skill is the cast the bot is in the middle of landing, and not a late
     * hit of an earlier spell: Meteor Storm's meteors and Storm Gust's waves keep coming for seconds after the cast
     * ends. Each one used to end the next cast early in the bot's eyes, so a High Wizard sent walks the server
     * refused (it walks no one who casts, unit_can_move) and took its new Amplify Magic Power as spent.
     */
    #landing(skill, now) {
      if (now >= this.#castEnd || !this.castingSkill || this.castingSkill === skill) {
        this.castingSkill = undefined
        return true
      }
      return false
    }

    /** The after-cast delay starts when the skill the bot last sent lands (rAthena skill_castend sets canact_tick). */
    #startActDelay(skill, now) {
      const sent = this.lastSkillSent
      const delay = afterCastDelays.get(skill)
      if (!delay || sent?.skill !== skill || this.actDelayFor === sent.at || now - sent.at > 20000) return
      this.actDelayFor = sent.at
      this.actDelayUntil = now + delay
      if (activeHunt) trace("delay", this.plan.name, { skill, ms: delay })
    }

    /** Walks smoothly toward `target` using multi-leg server-exact A* pathfinding (`nextLeg`) with desync recovery. */
    #walkToward(target, { exact = false } = {}) {
      // Do not send doomed walks or count desync misses while Stone Cursed, Frozen, Stunned, or Asleep.
      if (this.opt1 === 1 || this.opt1 === 2 || this.opt1 === 3 || this.opt1 === 4 || this.opt1 === 6) return false
      // A walk sent while the bot casts is refused (unit_can_move) and would count as a miss: wait for the cast.
      if (Date.now() < this.castingUntil) return true
      // So is one sent while it sits (unit_can_move's pc_issit): stand up first. Thorgrim sat down beside his leader
      // with low SP on gef_fild10 and, once the squad warped on, sent walks the server dropped for half an hour.
      if (this.sitting) {
        this.session.sit(false)
        return true
      }
      const gates = castleWarps.get(this.map) ?? roomWarps.get(this.map)
      if (gates && this.grid && this.position) {
        const next = castleWaypoint(this.grid, this.#livePosition(Date.now()), target, gates)
        if (next?.portal && this.#stepOutOfGate(next)) return true
        if (next) {
          target = next
          if (next.portal) exact = true
        } else if (isCastleMap(this.map)) return false
      }
      const now = Date.now()
      let here = this.#livePosition(now)
      if (!this.grid || !here || !target) return false
      if (distance(here, target) <= (exact ? 0.5 : 1.2)) return false

      // Detect silent server walk refusals (e.g. hitlock/freeze left the server behind `this.position`, pushing the
      // next leg past rAthena's 17-step `max_walk_path`): step shorter, then snap back to `lastConfirmedFrom` to resync.
      // A walk just sent and not yet answered: wait for the answer. A turn every half second that sent another
      // walk first restarted this clock before it ran out, so a refused walk was never counted and the recovery
      // below never ran: Sigrun stood at 57,28 in the Prontera maze for minutes, asking again twice a second.
      if (!this.walkConfirmed && this.pendingMoveAt > 0 && now - this.pendingMoveAt < 900) return true
      if (!this.walkConfirmed && this.pendingMoveAt > 0 && now - this.pendingMoveAt >= 900) {
        this.moveMisses++
        this.longWalk = undefined
        if (activeHunt && this.moveMisses === 3) trace("walk.refused", this.plan.name, { map: this.map, x: Math.round(here.x), y: Math.round(here.y), confirmed: this.lastConfirmedFrom ? `${this.lastConfirmedFrom.x},${this.lastConfirmedFrom.y}` : undefined, to: `${Math.round(target.x)},${Math.round(target.y)}` })
        if (this.moveMisses >= 2 && this.lastConfirmedFrom) {
          here = this.position = this.lastConfirmedFrom
        }
      }

      // A long walk (across a town to its Kafra, across a dungeon maze, or across Tierra Gorge/Flavius) is planned
      // once and reused while the goal stays within a few cells, so a moving leader or maze detour never thrashes A*.
      const longDist = distance(here, target) > 20
      // Walking keeps off the map's doors. A walk onto a portal on purpose (exact) does too until it is beside
      // that portal's cells; only the last steps may cross them, so no other door is stepped on on the way.
      const area = exact ? portalAreas[normalizeMapName(this.map)]?.find(([x, y, w, h]) => Math.abs(target.x - x) <= w && Math.abs(target.y - y) <= h) : undefined
      const reach = area ? Math.max(area[2], area[3]) + 3 : 3
      const beside = Math.max(Math.abs(here.x - target.x), Math.abs(here.y - target.y)) <= reach
      const grid = this.walkGrid && (!exact || !beside) ? this.walkGrid : this.grid
      const reusableLongWalk = this.longWalk && this.longWalk.grid === grid && this.longWalk.route
        && distance(this.longWalk.target, target) <= 6
      // Let an in-flight confirmed leg heading toward `target` finish cleanly before sending the next leg,
      // so we never request a >17-step leg from a destination the character has not yet reached on the server.
      if (this.walkConfirmed && this.walkTo && now < this.walkEnd - 300) {
        if (reusableLongWalk) return true
        if (distance(this.walkTo, target) < distance(here, target) - 0.5 || distance(this.walkTo, target) <= 2) {
          return true
        }
      }
      let leg
      if (this.moveMisses >= 3) {
        leg = this.#recoveryNudge(this.grid, this.lastConfirmedFrom ?? here, this.moveMisses)
      } else if (this.moveMisses >= 1) {
        leg = stepToward(grid, here, target, 4) ?? stepToward(this.grid, here, target, 4)
      } else {
        if (longDist || reusableLongWalk) {
          if (!reusableLongWalk && (!this.longWalk || this.longWalk.grid !== grid || distance(this.longWalk.target, target) > 6)) {
            const plan = exact ? planPortalWalk : planWalk
            this.longWalk = { target: { x: target.x, y: target.y }, grid, route: plan(grid, here, target) }
          }
          leg = followRoute(grid, here, this.longWalk.route)
          // Strayed from the route (a fight, a knock-back): plan it again next time. With no route at all the
          // step below finds what it can, without planning again until the goal changes.
          if (!leg && this.longWalk.route) this.longWalk = undefined
        }
        if (grid !== this.grid) leg ??= stepToward(grid, here, target)
        leg ??= stepToward(this.grid, here, target)
      }
      if (!leg) return false
      if (this.sitting) this.session.sit(false)
      this.walkConfirmed = false
      this.pendingMoveAt = now
      this.session.move(leg.x, leg.y)
      this.lastMoveAt = now
      return true
    }

    /**
     * rAthena fires a warp's touch area only when a character walks into it (npc_touch_area), so a bot that landed
     * or stopped inside one stands beside the gate for good: the Prontera maze held Bjorn at 73,96 by the gate at
     * 74,97. After three seconds that close without crossing, walk four cells out; the next walk comes back in.
     */
    #stepOutOfGate(gate) {
      const now = Date.now()
      const here = this.#livePosition(now)
      const key = `${this.map}:${gate.x},${gate.y}`
      if (!here || distance(here, gate) > 2.5) {
        if (this.gateTry?.key === key) this.gateTry = undefined
        return false
      }
      if (this.gateTry?.key !== key) {
        this.gateTry = { key, since: now }
        return false
      }
      if (now - this.gateTry.since < 3000) return false
      const grid = this.walkGrid ?? this.grid
      const out = wanderTarget(grid, here, 5, this.random, 60, cell => distance(cell, gate) < 4)
      const leg = out && stepToward(grid, here, out, 6)
      this.gateTry.since = now + 2500
      if (!leg) return false
      if (activeHunt) trace("gate.retry", this.plan.name, { map: this.map, gate: `${gate.x},${gate.y}`, from: `${Math.round(here.x)},${Math.round(here.y)}` })
      if (this.sitting) this.session.sit(false)
      this.walkConfirmed = false
      this.pendingMoveAt = now
      this.session.move(leg.x, leg.y)
      this.lastMoveAt = now
      return true
    }

    /**
     * A healer cornered alone (two monsters at arm's reach, hits landing, nobody of its party within eight cells)
     * gets out as a player does: Teleport, else a Fly Wing, else a Safety Wall under its own feet. Ragnhild and
     * Sigrun, alone in Prontera maze rooms, otherwise stood drinking potions until they fell.
     */
    #escapeWhenCornered(now) {
      if (this.dead || this.job.archetype !== "support" || now - this.lastHitAt > 2500 || now - (this.lastEscapeAt ?? 0) < 12000) return false
      if (now < this.castingUntil || !this.position) return false
      const here = this.#livePosition(now) ?? this.position
      if (visibleMonsters(this.#combatContext(now, here), 2).length < 2) return false
      const friendNear = [...(this.party?.members.values() ?? [])].some(member => {
        if (member.accountId === this.accountId || member.dead || member.map !== this.map) return false
        const at = this.units.get(member.accountId)?.position ?? (member.x || member.y ? member : undefined)
        return at && distance(at, here) <= 8
      })
      if (friendNear) return false
      let action
      const wing = findItem(this.inventory, consumables.flyWing)
      if (this.learnedSkills.has(skills.teleport) && this.sp >= 10) action = { type: "useSkill", skill: skills.teleport, level: 1, targetId: this.accountId, tag: "escape" }
      else if (wing) action = { type: "useItem", index: wing.index, itemId: wing.id }
      else if (this.learnedSkills.has(skills.safetyWall) && findItem(this.inventory, consumables.blueGem) && now - this.lastSafetyWallAt > 10000) {
        action = { type: "useSkillAt", skill: skills.safetyWall, level: this.learnedSkills.get(skills.safetyWall) ?? 1, x: Math.round(here.x), y: Math.round(here.y), tag: "safetyWall" }
      }
      if (!action) return false
      this.lastEscapeAt = now
      if (activeHunt) trace("escape", this.plan.name, { map: this.map, x: Math.round(here.x), y: Math.round(here.y), by: action.skill === skills.teleport ? "teleport" : action.type === "useItem" ? "fly wing" : "safety wall" })
      this.tickBranch = "cornered: escape"
      this.#executeAction(action, now)
      return true
    }

    /** Picks a random walkable cell away from warp portals using multi-leg pathfinding. */
    #walkRandom(home, radius) {
      if (!this.grid || !this.position) return false
      const portals = [...this.units.values()].filter(unit => portalSprites.has(unit.job) && unit.kind !== 0 && unit.kind !== 5)
      const nearPortal = cell => portals.some(portal => distance(cell, portal.position) <= 4)
      const cell = wanderTarget(this.walkGrid ?? this.grid, home, radius, this.random, 40, nearPortal)
      return cell ? this.#walkToward(cell) : false
    }

    /** Builds the pure snapshot context for `decideAction()`. */
    /** A player on the other battleground team (always false outside a battleground). */
    /**
     * Out of a monster's area spell this bot stands in (noteBossDanger, noteDanger), towards `towards` when it can.
     * A player sees the casting circle and walks out; Baphomet's Earthquake took five of the squad at once in the
     * Prontera maze while they stood and swung.
     */
    #dodgeArea(now, here, towards) {
      if (this.dead || !this.grid || !here || !this.dangers.size || isBattlegroundMap(this.map)) return false
      const danger = dangerAt(this.dangers, here, now, 0, { soft: false })
      if (!danger) return false
      const key = danger.key ?? `${danger.x},${danger.y}:${danger.until}`
      if (!canClear(danger, here, now, this.speed || 150)) {
        if (this.dodged !== key) {
          this.dodged = key
          if (activeHunt) trace("dodge", this.plan.name, { skill: danger.skill, map: this.map, x: Math.round(here.x), y: Math.round(here.y), stay: true })
        }
        return false
      }
      const safe = escapeCell(this.grid, { x: Math.round(here.x), y: Math.round(here.y) }, this.dangers, now, { towards, reach: danger.radius + 3 })
      if (!safe) return false
      if (this.dodged !== key) {
        this.dodged = key
        if (activeHunt) trace("dodge", this.plan.name, { skill: danger.skill, map: this.map, x: Math.round(here.x), y: Math.round(here.y), to: `${safe.x},${safe.y}`, ms: Math.max(0, danger.until - now) })
      }
      this.tickBranch = "dodge"
      this.#executeAction({ type: "move", x: safe.x, y: safe.y }, now)
      return true
    }

    /** Whether `action` would take this bot into a monster's area spell: a walk there, or a melee swing at a target in it. */
    #intoArea(action, now) {
      if (!this.dangers.size || isBattlegroundMap(this.map)) return false
      const hard = { soft: false }
      if (action.type === "move") return Boolean(dangerAt(this.dangers, action, now, 0, hard))
      if (action.type !== "attack") return false
      const target = this.units.get(action.targetId)?.position
      // A bot already standing in a split spell it chose to share swings on; one outside does not walk in.
      const danger = target && dangerAt(this.dangers, target, now, 0, hard)
      if (!danger?.boss) return false
      const here = this.#livePosition(now) ?? this.position
      return !(danger.split && here && dangerAt(this.dangers, here, now, 0, hard) === danger)
    }

    #isEnemy(id) {
      if (!this.camp || !isBattlegroundMap(this.map)) return false
      const side = this.camps.get(id)
      return Boolean(side) && side !== this.camp
    }

    #combatContext(now, anchor) {
      const livePos = this.#livePosition(now) ?? this.position
      const ctx = {
        now,
        map: this.map,
        // An MVP / Bio Lab / social event squad keeps off the map's portals when stepping in combat (walkGrid).
        grid: ["mvp", "biolab", "hocus", "branch"].includes(this.errand?.kind)
          || (this.errand?.kind === "member" && ["mvp", "biolab", "hocus", "branch"].includes(this.errand.leader?.errand?.kind))
          ? this.walkGrid ?? this.grid : this.grid,
        groundCells: groundCellsFor(this.map),
        damageRates: combatData.rates,
        aid: battleground ? undefined : aid,
        holdPosition: this.partyOrder !== "follow",
        nextAmmoAt: this.nextAmmoAt,
        job: this.job,
        anchor: anchor ?? livePos,
        stance: this.stance,
        self: {
          accountId: this.accountId,
          name: this.plan.name,
          jobId: this.job.id,
          position: livePos,
          hp: this.hp,
          maxHp: this.maxHp,
          sp: this.sp,
          maxSp: this.maxSp,
          spirits: this.spirits,
          dead: this.dead,
          opt1: this.opt1,
          opt2: this.opt2,
        },
        party: this.party,
        units: this.units,
        inventory: this.inventory,
        learnedSkills: this.companion?.settings?.disabledSkills?.length ? new Map([...this.learnedSkills].filter(([id]) => !this.companion.settings.disabledSkills.includes(id))) : this.learnedSkills,
        companionDuty: this.companion?.settings?.duty,
        healAt: (this.companion?.settings?.healAt ?? 86) / 100,
        statuses: this.statuses,
        cooldowns: this.cooldowns,
        aggroTargets: this.aggroTargets,
        failedResTargets: this.failedResTargets,
        homun: this.homun,
        homunReady: this.enteredMapAt > 0 && now - this.enteredMapAt > 4000,
        deadSince: this.deadSince,
        lastItemAt: this.lastItemAt,
        lastSafetyWallAt: this.lastSafetyWallAt,
        lastPneumaAt: this.lastPneumaAt,
        lastWebAt: this.lastWebAt,
        lastSanctuaryAt: this.lastSanctuaryAt,
        lastMagniAt: this.lastMagniAt,
        lastLexAt: this.lastLexAt,
        lastExhaleAt: this.lastExhaleAt,
        lastLpAt: this.lastLpAt,
        lastSongAt: this.lastSongAt,
        performingUntil: this.performingUntil,
        encoreUntil: this.encoreUntil,
        actDelayUntil: this.actDelayUntil,
        // A squad on the move leaves a High Wizard behind while its Gravitation Field holds it in place.
        mayAnchor: !activeHunt || activeHunt.stage === "engage",
        lastQuagAt: this.lastQuagAt,
        lastFogAt: this.lastFogAt,
        lastDispellAt: this.lastDispellAt,
        lastJokeAt: this.lastJokeAt,
        lastMemorizeAt: this.lastMemorizeAt,
        lastGloriaAt: this.lastGloriaAt,
        lastPressureAt: this.lastPressureAt,
        lastGrandCrossAt: this.lastGrandCrossAt,
        lastHeadCrushAt: this.lastHeadCrushAt,
        lastHammerAt: this.lastHammerAt,
        lastDemoAt: this.lastDemoAt,
        lastPitcherAt: this.lastPitcherAt,
        lastCoatAt: this.lastCoatAt,
        aoeCycle: this.aoeCycle,
        forceHeal: now < this.forceHealUntil,
        forceRes: now < this.forceResUntil,
        forceSp: now < this.forceSpUntil,
        // A hunting quest (bots/quests.mjs): monsters it forbids, and while its hunt is on, the one it counts.
        spare: this.spared.size ? this.spared : undefined,
        quarry: ["quest", "adventure", "gear"].includes(this.errand?.kind) && this.errand.stage === "hunt" ? this.errand.quarry : undefined,
      }
      ctx.buffOrder = this.#openBuffOrder(ctx)
      ctx.forceBuff = Boolean(ctx.buffOrder?.coats)
      // In a castle during the War of Emperium, other guilds are the enemy (bots/siege.mjs).
      const allies = this.guildOrder?.automatic ? guilds?.alliesFor(this.guildId) : undefined
      return siegeView(ctx, { guildId: this.guildId, allies: allies ?? this.guildAllies })
    }

    /** The order this bot is casting, once those that are done or out of time are put away. */
    #openBuffOrder(ctx) {
      for (; this.buffOrders.length; this.buffOrders.shift()) {
        const order = this.buffOrders[0]
        if (ctx.now >= order.until) continue
        if (order.coats || this.pendingMark?.order === order || buffsLeft({ ...ctx, buffOrder: order }, partyAllies(ctx)).length) return order
      }
      return undefined
    }

    /**
     * Keeps a bot that plays a song for someone outside its party where it stands until the encore is over, and ends
     * the song then: left to its routine it would walk off playing. False when it plays none, or has a fight on.
     */
    #playOn(now) {
      if (!this.encoreUntil || visibleMonsters(this.#combatContext(now, this.position), 7).length) return false
      const performing = now < this.performingUntil
      if (performing && now < this.encoreUntil) return true
      this.encoreUntil = 0
      if (performing && this.learnedSkills.has(skills.adaptation)) this.#executeAction({ type: "useSkill", skill: skills.adaptation, level: 1, targetId: this.accountId, tag: "cancelSong" }, now)
      return performing
    }

    /** Casts what someone outside the party asked for. False when there is nothing (left) to cast. */
    #serveBuffOrder(now) {
      if (!this.position || this.dead) return false
      if (!this.buffOrders.length) return this.#playOn(now)
      const ctx = this.#combatContext(now, this.position)
      if (!ctx.buffOrder) return this.#playOn(now)
      const action = now >= this.castingUntil && orderedBuff(ctx, partyAllies(ctx))
      if (action) this.#executeAction(action, now)
      return true
    }

    /** Runs the Alchemist/Creator's active Homunculus independently alongside the master's turn. */
    #tickHomunculus(now, anchor) {
      if (!this.job.homunculus || this.dead || !this.homun?.gid || !this.homun.alive || this.homun.vaporized) return
      const action = decideHomunculus(this.#combatContext(now, anchor))
      if (!action) return
      switch (action.type) {
        case "homunSkill":
          this.session.useSkill(action.skill, action.level, action.targetId)
          this.homun.lastSkillAt = now
          if (action.isBuff) this.homun.lastBuffAt = now
          if (action.isBloodlust) this.homun.lastBloodlustAt = now
          break
        case "homunAttack":
          this.session.homunAttack(action.gid, action.targetId, true)
          this.homun.lastAttackAt = now
          this.homun.target = action.targetId
          break
        case "homunFollow":
          this.session.homunFollow(action.gid)
          this.homun.lastFollowAt = now
          this.homun.target = undefined
          break
      }
    }

    /** A Warper NPC standing in view right now, as `planWorldRoute` takes it (only when the host allows them). */
    #visibleWarper() {
      if (!warperConfig.enabled) return undefined
      const npc = findNamedNpc(this.units.values(), { sprites: [npcSprites.warper, npcSprites.townWarper], namePattern: /warper/i })
      if (!npc?.position) return undefined
      this.noWarperMaps.delete(this.map)
      return { id: npc.id, job: npc.job, position: npc.position, mode: npc.job === npcSprites.warper ? "all" : "towns_only" }
    }

    /**
     * Takes the next step toward `goal` the way a player would: through the map's own warp portals, Kafra
     * teleports, ships and ferries, a Butterfly Wing home, or a town Warper when enabled on the host. A step
     * that does not work (a portal that cannot be reached, an NPC that is absent or will not send this character)
     * is ruled out and the route is planned again. Returns false when no route is known, so the caller can do something else.
     */
    async #followRoute(goal, now) {
      goal = normalizeMapName(goal)
      if (!goal || goal === this.map || !this.position || this.dead) return false
      if (!this.grid) {
        this.routeNote = "the map's cells are still loading"
        return true
      }
      // Every MVP hunt starts with a clean slate: a door found shut on the way to one hunting ground must not
      // close the way to the next.
      if (activeHunt && this.blockedEdgesHunt !== activeHunt.id) {
        this.blockedEdgesHunt = activeHunt.id
        this.blockedEdges.clear()
        this.route = undefined
      }
      let route = this.route
      if (!route || route.goal !== goal || route.map !== this.map || now >= route.replanAt) {
        const activeNoWarper = new Set()
        for (const [map, until] of this.noWarperMaps) {
          if (now < until) activeNoWarper.add(map)
          else this.noWarperMaps.delete(map)
        }
        const plan = planWorldRoute(travelGraph, this.map, goal, {
          // A Butterfly Wing takes the bot to where it last saved with a Kafra.
          saveMap: this.plan.saveMap ?? "prontera",
          hasButterflyWing: Boolean(findItem(this.inventory, consumables.butterflyWing)),
          position: this.#livePosition(now),
          visibleWarper: this.#visibleWarper(),
          warperHubs: warperConfig.enabled ? { mode: warperConfig.mode, blockedMaps: activeNoWarper } : undefined,
          blockedShortcuts: this.blockedShortcuts,
          blockedEdges: this.blockedEdges,
          towerCooldownBlocked: now < this.towerCooldownUntil,
          maxCost: 30,
        })
        route = this.route = { goal, map: this.map, step: plan?.steps[0], replanAt: now + (plan ? 45000 : 60000), tries: 0, since: now }
        if (!plan && this.unreachableWarnedMap !== `${this.map}>${goal}`) {
          this.unreachableWarnedMap = `${this.map}>${goal}`
          if (roster.length <= 16) log(`${this.plan.name} knows no way from ${this.map} to ${goal}.`)
        }
      }
      const step = route.step
      if (!step) {
        this.routeNote = `no way from ${this.map} to ${goal}`
        if (activeHunt && this.routeTraced !== `${this.map}>${goal}`) {
          this.routeTraced = `${this.map}>${goal}`
          trace("route.none", this.plan.name, { from: this.map, to: goal })
        }
        return false
      }
      this.routeNote = `${step.kind} ${step.to ?? ""} at ${step.spot ? `${step.spot.x},${step.spot.y}` : "?"}, try ${route.tries}`
      const giveUp = () => {
        if (activeHunt) trace("route.giveup", this.plan.name, { map: this.map, goal, step: step.kind, to: step.to, spot: step.spot, tries: route.tries, ms: now - route.since })
        if (step.kind === "warper") this.blockedShortcuts.add(step.shortcutKey)
        else this.blockedEdges.add(edgeKey(step, this.map))
        this.route = undefined
        return true
      }
      // Three minutes on one step means it is not working (blocked path, a door that stays shut).
      if (now - route.since > 180000) return giveUp()

      if (step.kind === "butterflyWing") {
        const wing = findItem(this.inventory, consumables.butterflyWing)
        if (!wing) return giveUp()
        if (now - this.lastItemAt > 2500) {
          this.session.use(wing.index)
          this.lastItemAt = now
        }
        return true
      }

      if (step.kind === "portal") {
        // The portal's own unit sits on the same cell when it is in view; walk right onto it.
        const here = this.#livePosition(now)
        const portal = [...this.units.values()].find(unit => portalSprites.has(unit.job) && unit.position && distance(unit.position, step.spot) <= 2)
        const spot = portal?.position ?? step.spot
        if (this.#walkToward(spot, { exact: true })) return true
        if (distance(here, spot) > 1.5 && ++route.tries > 6) return giveUp()
        // Standing on it: the server sends the change of map; nudge once in case the step landed beside it.
        if (distance(here, spot) <= 1.5 && now - this.lastMoveAt > 3000) {
          this.session.move(spot.x, spot.y)
          this.lastMoveAt = now
          if (++route.tries > 8) return giveUp()
        }
        return true
      }

      // An NPC: a Kafra, a ship's captain, the Tower Protection Stone, or a town Warper.
      const here = this.#livePosition(now)
      const npc = step.kind === "warper"
        ? (step.npcId ? this.units.get(step.npcId) : undefined)
          ?? findNamedNpc(this.units.values(), { sprites: [npcSprites.warper, npcSprites.townWarper], namePattern: /warper/i, near: step.spot, maxDist: 8 })
        : findNamedNpc(this.units.values(), { sprites: step.sprites, namePattern: step.namePattern, near: step.spot, maxDist: 6 })
      const spot = npc?.position ?? step.spot
      if (distance(here, spot) > 5) {
        if (this.#walkToward(spot)) return true
        return ++route.tries > 6 ? giveUp() : true
      }
      if (!npc) {
        // Wait for the in-flight walk leg to actually bring the NPC into view before counting a miss.
        if (this.walkConfirmed && now < this.walkEnd + 300) return true
        if (step.kind === "warper" && ++route.tries > 2) {
          this.noWarperMaps.set(this.map, now + 120000)
          this.route = undefined
          return true
        }
        return ++route.tries > 6 ? giveUp() : true
      }
      if (step.kind === "warper" && npc.job === npcSprites.townWarper && step.mode === "all") {
        // The server is running Towns-Only Warper; replan immediately with town-only rules instead of clicking dead dungeon menus.
        warperConfig = { enabled: allowWarper, mode: "towns_only" }
        this.route = undefined
        return true
      }
      if (now < this.nextNpcAttemptAt) return true
      this.nextNpcAttemptAt = now + 4000
      const result = await this.#talkNpc(npc.id, step.matchers, { repeatLast: Boolean(step.multiTalk) })
      // Captain Janssen's first trip takes four talks in a row (donation, story, the question, the boat), each
      // a full conversation that ends without a warp; advance quickly without counting completed chapters as failures.
      if (!result.warped) {
        if (step.multiTalk && result.ok) {
          this.nextNpcAttemptAt = Date.now() + 900
          if (++route.tries >= 8) return giveUp()
        } else if (++route.tries >= (step.multiTalk ? 6 : 3)) {
          return giveUp()
        }
      }
      return true
    }

    /** A hunting ground (or, for town roles, a town) this bot can walk, sail or teleport to from here, near ones first. */
    #reachableHome() {
      const zones = this.plan.role === "hunter" ? huntZones.filter(zone => fitsLevel(zone.map, levelOf(this.plan))) : townZones
      const costTo = worldCostsFrom(travelGraph, this.map, { maxCost: 12, blockedEdges: this.blockedEdges })
      const options = []
      for (const zone of zones) {
        if (zone.map === this.map) {
          options.push({ zone, cost: 0 })
          continue
        }
        const cost = costTo(zone.map)
        if (cost !== undefined) options.push({ zone, cost })
      }
      if (!options.length) return undefined
      options.sort((a, b) => a.cost - b.cost)
      const { zone } = pick(options.slice(0, 6), this.random)
      return { map: zone.map, x: zone.x, y: zone.y, radius: zone.radius }
    }

    /** Whether this bot needs to travel to another map (or enter ET from `e_tower`) to rejoin its party leader. */
    #needsMapTravel(leader, now) {
      const targetMap = leader?.map || (this.wantTower ? "e_tower" : "")
      const headingToTower = isTowerMap(targetMap) || targetMap === "e_tower" || this.wantTower
      if (headingToTower && !isTowerMap(this.map) && now < this.towerCooldownUntil) return false
      if (this.map === "e_tower" && (isTowerMap(targetMap) || this.portalRequested)) return true
      if (!targetMap || targetMap === this.map) return false
      return true
    }

    /** Handles travel between Prontera, Alberta, `e_tower`, and `1@tower`..`6@tower` to stay with the party leader. */
    async #travelToLeader(leader, now) {
      const targetMap = leader?.map || (this.wantTower ? "e_tower" : "")
      const leaderInTower = isTowerMap(targetMap)
      const leaderAtLobby = targetMap === "e_tower"
      const enterFromLobby = this.map === "e_tower" && (leaderInTower || this.portalRequested)
      if (!enterFromLobby && (!targetMap || targetMap === this.map)) return false
      const challenge = /thana_boss$/.test(targetMap) ? "tower" : /moc_fild21$/.test(targetMap) ? "rift" : undefined
      if (challenge && this.plan.level >= 90 && !this.dead && !this.hallUnavailable) {
        if (this.map !== "prontera") return this.#followRoute("prontera", now)
        if (now >= (this.nextHallAt ?? 0)) {
          this.session.whisper("npc:Bifrost Hall", challenge)
          this.nextHallAt = now + 12000
        }
        return true
      }
      if (this.dead) return false
      if ((leaderInTower || leaderAtLobby || this.wantTower) && !isTowerMap(this.map) && now < this.towerCooldownUntil) {
        return false
      }

      // 1. Anywhere outside the tower: go where the leader is (or to the tower lobby when the party heads into
      //    Endless Tower) by portals, Kafras, ships, a Butterfly Wing, or a Warper only if one is in view.
      if (!isTowerMap(this.map) && !enterFromLobby) {
        const goal = leaderInTower || ((leaderAtLobby || this.wantTower) && this.map !== "e_tower") ? "e_tower" : targetMap
        if (goal && goal !== this.map) return this.#followRoute(goal, now)
      }

      // 4. In `e_tower` while leader is inside `1@tower`..`6@tower` (or instance ready) -> Tower Protection Stone!
      if (enterFromLobby) {
        const stone = findNamedNpc(this.units.values(), {
          sprites: [npcSprites.towerStone],
          namePattern: /tower protection stone/i,
          near: places.towerLobby.stone,
          maxDist: 4,
        })
        const spot = stone?.position ?? places.towerLobby.stone
        if (distance(this.#livePosition(now), spot) > 6) {
          this.#walkToward(spot)
          return true
        }
        if (stone && now >= this.nextNpcAttemptAt) {
          this.nextNpcAttemptAt = now + 4500
          const res = await this.#talkNpc(stone.id, [/Enter the/i])
          if (/aftereffects/i.test(res.text)) {
            this.towerCooldownUntil = now + 600000
            this.wantTower = false
            this.portalRequested = false
            this.partySay(pick(lines.cooldownBlocked, this.random))
          } else if (/have been removed/i.test(res.text)) {
            this.nextNpcAttemptAt = now + 1000
          } else if (res.warped && partyPacer.take(this.plan.name)) {
            this.partySay(pick(lines.enteringTower, this.random))
          }
          return true
        }
        return true
      }

      // 5. Inside Endless Tower (`1@tower`..`5@tower`) and leader already climbed to the next map!
      if (isTowerMap(this.map) && leaderInTower) {
        if (this.map === "5@tower" && targetMap === "6@tower") {
          const crystalSpot = { x: 106, y: 109 }
          const crystal = findNamedNpc(this.units.values(), {
            sprites: [npcSprites.invisibleNpc],
            namePattern: /lucid crystal/i,
            near: crystalSpot,
            maxDist: 4,
          })
          if (distance(this.position, crystalSpot) > 5) {
            this.#walkToward(crystalSpot)
            return true
          }
          if (crystal && now >= this.nextNpcAttemptAt) {
            this.nextNpcAttemptAt = now + 4000
            await this.#talkNpc(crystal.id, [])
            return true
          }
          return true
        }
        const portal = findReachablePortal(this.grid, this.position, this.units.values(), 60)
        const gatePos = portal?.position ?? towerGateFor(this.map, this.grid, this.position)
        if (gatePos) {
          this.#walkToward(gatePos, { exact: true })
          return true
        }
      }

      return false
    }

    campaignOrder(order) {
      if (order && this.errand) this.#endErrand()
      this.guildOrder = order
      this.route = undefined
      this.target = undefined
      if (order && this.sitting && !this.dead) this.session.sit(false)
      this.#wake()
    }

    /** Guild orders take priority over party following, and survive a respawn until cancelled or dismissed. */
    async #guildTick() {
      const now = Date.now(), order = this.guildOrder
      if (order.automatic && (this.companion?.owner || this.companion?.pending || this.party)) {
        this.campaignOrder(undefined)
        return
      }
      if (order.automatic && this.dead) {
        if (now - this.deadSince >= 4000) this.session.respawn()
        return this.#pause(1000)
      }
      if (!this.position) return this.#pause(500)
      const traveling = this.map !== order.map || order.action === "retreat"
      const context = this.#combatContext(now, this.position)
      if (order.action === "retreat") context.stance = "passive"
      const survival = decideSurvival({ ...context, traveling })
      if (survival) {
        this.#executeAction(survival, now)
        return this.#pause(500)
      }
      if (this.dead || now < this.castingUntil) return this.#pause(500)
      if (this.map !== order.map) {
        await this.#followRoute(order.map, now)
        return this.#pause(650)
      }
      // Fight in the current room before moving onward. Retreat skips attacks, while rally and defend
      // keep combat near the ordered point instead of chasing enemies around the castle.
      const atGoal = distance(this.position, order.point) <= 6
      if (order.action !== "retreat" && (order.action === "siege" || atGoal)) {
        this.#tickHomunculus(now, order.point)
        const view = this.#combatContext(now, order.point)
        if (order.action !== "siege") {
          view.units = new Map([...view.units].filter(([, unit]) => unit.job !== emperiumId
            && (unit.kind !== 5 || (unit.position && distance(unit.position, order.point) <= 10))))
        }
        const action = decideAction(view)
        if (action) {
          this.#executeAction(action, now)
          return this.#pause(450)
        }
      }
      if (!atGoal) this.#walkToward(order.point)
      return this.#pause(650)
    }

    /** One responsive tick (~400ms) while in Party Mode (Endless Tower, MVP hunting, or dungeon co-op). */
    async #partyTick() {
      const now = Date.now()
      if (!this.position) return this.#pause(500)

      const leader = this.#partyLeader()
      const leaderUnit = leader ? this.units.get(leader.accountId) : undefined
      // In a squad led by a bot, the leader's own place: what a player's party map shows every second. The party
      // packets this bot holds went stale when the leader hopped a warp in the Prontera maze, and Leif2 stood
      // "beside" a leader 128 cells away.
      const leaderBot = this.errand?.kind === "member" ? this.errand.leader : undefined
      const leaderPos = leaderBot && leaderBot.map === this.map && leader?.accountId === leaderBot.accountId
        ? leaderBot.#livePosition(now) ?? leaderBot.position
        : leader && leader.map === this.map
          ? (leaderUnit?.position ?? (leader.x || leader.y ? { x: leader.x, y: leader.y } : undefined))
          : undefined

      // Pinned: hit in the last moments with a monster at arm's reach. Each hit stops a walk (rAthena's damage
      // motion), so a bot that only walks on is held in place until it dies: Bjorn and Ingrid in the Prontera maze,
      // walking after their leader through a dozen monsters without striking back. A pinned bot fights first.
      // A healer has nothing to strike back with: standing to fight, it only drinks potions until they run out
      // (Ragnhild, alone in a maze room with nine monsters). It keeps walking to the squad instead.
      const pinned = !this.dead && this.job.archetype !== "support" && now - this.lastHitAt < 2500
        && visibleMonsters(this.#combatContext(now, this.position), 2).length > 0
      if (this.#escapeWhenCornered(now)) return this.#pause(700)

      if (!this.dead && now < this.recoverUntil) {
        if (now < this.castingUntil) return this.#pause(250)
        const recovery = regroupAfterDefeat(this.#combatContext(now, this.position), this.recoverUntil)
        if (recovery) {
          this.#executeAction(recovery, now)
          return this.#pause(400)
        }
        this.recoverUntil = 0
      }

      // Priority 1: Rejoin the party leader when on another map (or entering Endless Tower from `e_tower`).
      // Run survival checks (potions / respawn if dead) first, then travel immediately instead of stalling on local mobs/buffs.
      if (!pinned && this.#needsMapTravel(leader, now)) {
        const survival = decideSurvival({ ...this.#combatContext(now, this.position), traveling: true })
        if (survival) {
          this.#executeAction(survival, now)
          return this.#pause(survival.type === "useItem" ? 300 : 750)
        }
        if (this.dead) return this.#pause(900)
        this.tickBranch = "travel"
        if (await this.#travelToLeader(leader, now)) return this.#pause(650)
        this.tickBranch = "travel: nothing to do"
      }

      // Priority 2: Inside Endless Tower when the leader already crossed into the next room/floor, head straight
      // through this room's exit gate (even if the gate is outside the 14-cell client view radius!).
      const leaderFarRoom = Boolean(isTowerMap(this.map) && leaderPos && this.grid && !canReach(this.grid, this.position, leaderPos, 3500))
      if (leaderFarRoom) {
        const survival = decideSurvival(this.#combatContext(now, this.position))
        if (survival) {
          this.#executeAction(survival, now)
          return this.#pause(survival.type === "useItem" ? 300 : 750)
        }
        if (this.dead) return this.#pause(900)
        const portal = findReachablePortal(this.grid, this.position, this.units.values(), 60)
        const gatePos = portal?.position ?? towerGateFor(this.map, this.grid, this.position)
        if (gatePos && this.#walkToward(gatePos, { exact: true })) return this.#pause(600)
      }

      // Priority 2.5: Catch up to a far-away party leader on the same map instead of stalling on corridor trash mobs.
      // Hysteresis (enter >18 cells, finish <=10 cells) keeps bots moving smoothly around dungeon mazes like ama_dun03,
      // while still letting them finish an MVP fight already happening beside them.
      const here = this.#livePosition(now) ?? this.position
      const awayToLeader = leaderPos ? distance(here, leaderPos) : 0
      const mvpRightHere = !this.dead && [...this.units.values()].some(
        u => u.kind === 5 && !u.dead && u.position && isMvpMob(u.job, u.maxHp) && distance(here, u.position) <= 13,
      )
      if (!leaderPos || this.partyOrder !== "follow" || awayToLeader <= 10 || (mvpRightHere && awayToLeader <= 26)) {
        this.catchingUp = false
      } else if (awayToLeader > 18 && (!mvpRightHere || awayToLeader > 26)) {
        this.catchingUp = true
      }
      if (this.catchingUp && leaderPos && !pinned) {
        const survival = decideSurvival({ ...this.#combatContext(now, here), traveling: true })
        if (survival) {
          this.#executeAction(survival, now)
          return this.#pause(survival.type === "useItem" ? 300 : 750)
        }
        if (this.dead) return this.#pause(900)
        // Cancel an active Bard/Dancer song so movement speed returns to normal while catching up.
        if (this.performingUntil && now < this.performingUntil && now - this.lastSongAt >= 5500
          && this.learnedSkills.has(skills.adaptation) && now >= this.castingUntil) {
          this.#executeAction({ type: "useSkill", skill: skills.adaptation, level: 1, targetId: this.accountId, tag: "cancelSong" }, now)
          return this.#pause(400)
        }
        this.tickBranch = "catch up"
        if (this.#walkToward(leaderPos)) return this.#pause(500)
        this.tickBranch = "catch up: no walk"
      }

      // Priority 2.8: out of a monster's area spell while it is cast (Earthquake, Lord of Vermilion).
      if (this.#dodgeArea(now, here, leaderPos)) return this.#pause(between(300, 450, this.random))

      // Priority 3: Survival, Homunculus, & class tactical AI (healing, res, buffs, kiting, spells, tanking).
      this.#tickHomunculus(now, leaderPos ?? this.position)
      if (now >= this.castingUntil) {
        // A pinned bot fights what holds it, wherever its leader is.
        const ctx = this.#combatContext(now, pinned ? here : leaderPos ?? this.position)
        const action = squadAction(ctx, controls, now)
        if (action && this.#intoArea(action, now)) {
          this.tickBranch = "hold: outside a monster's spell"
          return this.#pause(300)
        }
        if (action) {
          this.tickBranch = `${pinned ? "pinned, " : ""}fight: ${action.type}`
          this.#executeAction(action, now)
          return this.#pause(action.type === "useItem" ? 300 : 450)
        }
      } else {
        return this.#pause(250)
      }

      if (this.dead) return this.#pause(1000)

      // Inside Endless Tower: step through the unlocked floor gate once the room is cleared or commanded.
      if (isTowerMap(this.map)) {
        const roomMobs = visibleMonsters(this.#combatContext(now, this.position), 22)
        if ((this.floorCleared || this.portalRequested) && roomMobs.length === 0) {
          if (this.map === "5@tower" && this.portalRequested) {
            const crystalSpot = { x: 106, y: 109 }
            const crystal = findNamedNpc(this.units.values(), {
              sprites: [npcSprites.invisibleNpc],
              namePattern: /lucid crystal/i,
              near: crystalSpot,
              maxDist: 4,
            })
            if (distance(this.position, crystalSpot) > 5) {
              this.#walkToward(crystalSpot)
              return this.#pause(650)
            }
            if (crystal && now >= this.nextNpcAttemptAt) {
              this.nextNpcAttemptAt = now + 4000
              await this.#talkNpc(crystal.id, [])
              this.portalRequested = false
              return this.#pause(800)
            }
          }
          const portal = findReachablePortal(this.grid, this.position, this.units.values(), 60)
          const gatePos = portal?.position ?? towerGateFor(this.map, this.grid, this.position)
          if (gatePos && this.#walkToward(gatePos, { exact: true })) return this.#pause(600)
        }
      }

      // Recruited companions have their own rest thresholds. Ordinary party members who sat
      // for SP can finish recovering even when their leader never takes another step.
      if (!this.companion?.settings && this.partyOrder !== "sit" && this.sitting && this.maxSp > 0 && this.sp / this.maxSp >= 0.9) {
        this.session.sit(false)
        return this.#pause(300)
      }
      // Told to sit, it sits back down whenever nothing else needs doing, until told to stand or follow.
      if (this.partyOrder === "sit") {
        if (!this.sitting) this.session.sit(true)
        return this.#pause(1000)
      }
      if (this.partyOrder === "stay") {
        if (!this.companion?.settings && !this.sitting && this.maxSp > 0 && this.sp / this.maxSp < 0.85) this.session.sit(true)
        return this.#pause(1000)
      }

      // Follow the leader in a natural non-overlapping formation when on the same map & room.
      this.tickBranch = leaderPos ? "follow" : leader?.map === this.map ? "idle: the leader's place is unknown" : "idle"
      if (leaderPos && now - this.lastMoveAt > 900) {
        const away = distance(here, leaderPos)
        const leash = this.job.archetype === "tank" ? 4.5 : this.job.archetype === "support" ? 5 : 6.5
        if (away > leash) {
          // Walk straight to the leader until close so random formation cells don't thrash longWalk around walls.
          let spot = leaderPos
          if (away <= 12) {
            const occupied = [...this.party.members.values()]
              .filter(m => m.accountId !== this.accountId && m.map === this.map)
              .map(m => this.units.get(m.accountId)?.position ?? { x: m.x, y: m.y })
            const threat = visibleMonsters(this.#combatContext(now, leaderPos), 14)[0]
            const line = threat && battleLine(this.walkGrid ?? this.grid, leaderPos, threat.position, this.job.archetype, occupied)
            spot = line ?? formationSpot(this.walkGrid ?? this.grid, leaderPos, this.job.archetype, occupied, this.random) ?? leaderPos
          }
          this.#walkToward(spot)
          return this.#pause(650)
        }
        // When standing quietly beside the leader with low SP, sit for a moment like a real player.
        if (!this.companion?.settings && this.maxSp > 0 && this.sp / this.maxSp < 0.65 && !this.sitting && visibleMonsters(this.#combatContext(now, this.position), 14).length === 0) {
          this.session.sit(true)
          return this.#pause(1200)
        }
      }

      return this.#pause(450)
    }

    /** Picks up a nearby ground item when safe and not in combat. */
    #maybeLoot() {
      if (!this.position || this.groundItems.size === 0) return false
      const now = Date.now()
      const here = this.#livePosition(now)
      let best
      let bestScore = Infinity
      let bestDist = Infinity
      for (const drop of this.groundItems.values()) {
        if ((this.lootAttempts.get(drop.id)?.after ?? 0) > now) continue
        const d = distance(here, drop)
        // Prioritize cards (4001-4699) and rare drops over common trash, stretching search range to 10 cells.
        const itemId = drop.item ?? drop.nameId ?? 0
        const isCard = itemId >= 4001 && itemId <= 4699
        const maxRange = isCard ? 11 : 8
        if (d >= maxRange) continue
        const score = this.errand?.target?.id === itemId ? d - 15 : isCard ? d - 6 : d
        if (score < bestScore) {
          best = drop
          bestScore = score
          bestDist = d
        }
      }
      if (!best) return false
      if (bestDist <= 2) {
        if (now - (this.lastLootAt ?? 0) >= 800) {
          if (this.sitting) this.session.sit(false)
          this.session.pickUp(best.id)
          this.lastLootAt = now
          const bestItemId = best.item ?? best.nameId ?? 0
          if (bestItemId >= 4001 && bestItemId <= 4699 && this.random() < 0.6 && pacerFor(this.map).take(this.plan.name)) {
            this.session.emote(emotes.surprise)
            this.say(pick(lines.huntRareDrop, this.random))
          }
          const attempts = (this.lootAttempts.get(best.id)?.count ?? 0) + 1
          // Another player's drop may still be protected. Try other work before coming back to it.
          this.lootAttempts.set(best.id, { count: attempts % 4, after: now + (attempts >= 4 ? 10000 : 800) })
        }
        // Keep the drop until ZC_ITEM_DISAPPEAR confirms pickup; a request can be refused while walking.
        return true
      }
      this.#walkToward(best)
      return true
    }

    // ---- errands (bots/errands.mjs) ----

    /** Item ids of this bot's own build (gear, costumes and supplies): never sold or stored. */
    #keep() {
      this.keepIds ??= new Set([...buildInventory(this.plan).map(([id]) => id), ...Object.values(consumables), ...healingPotions, 7285, 7287, 7160, 2657])
      // A player's companion bot sells and stores nothing it carries: its owner manages its bag.
      if (this.companion?.owner || this.companion?.pending) return new Set([...this.keepIds, ...[...this.inventory.values()].map(item => item.id)])
      const progress = this.adventureProgress
      const story = this.errand?.kind === "adventure" || (progress && (
        (progress.moscovia > 0 && progress.moscovia < 39)
        || (progress.brasilis > 0 && progress.brasilis < 8)
        || (progress.biolab > 0 && !progress.laboratoryAccess)
        || (progress.ayothaya > 0 && progress.ayothaya < 3)
        || (progress.amatsu > 0 && progress.amatsu < 6)
      ))
      const keep = new Set(this.keepIds)
      if (story) for (const id of adventureItems) keep.add(id)
      if (this.guildSeat !== undefined) {
        keep.add(714)
        keep.add(658)
      }
      if (this.abyssStarted) for (const id of [1035, 1036, 1037]) keep.add(id)
      keep.add(2707)
      const recipe = workshop(this)
      if (recipe) {
        // Brewers can sell ore to smiths and smiths can offer herbs to brewers.
        const reserve = recipe.id === 501 ? [7144, 7134, 1093, 507, 501] : [612, 613, 1002, 998, 909, 1201]
        for (const id of reserve) keep.add(id)
      }
      if (this.plan.career) for (const id of [1201, 2301]) keep.add(id)
      if (combatData.equipment) {
        for (const id of equipmentPlan(this.plan, this.inventory, combatData.equipment.items).keep) keep.add(id)
        for (const item of this.inventory.values()) if (item.favorite || item.refine || item.cards?.some(Boolean)) keep.add(item.id)
      }
      return keep
    }

    /** The town this bot runs its errands in: its home, or for a hunter the town with a Tool Dealer nearest its hunting ground. */
    #errandTown() {
      const home = normalizeMapName(this.plan.home?.map)
      if (this.plan.role !== "hunter") return home
      if (this.baseTown === undefined) {
        const cost = worldCostsFrom(travelGraph, home, { maxCost: 10 })
        const towns = Object.keys(toolDealers).map(map => ({ map, cost: cost(map) }))
        this.baseTown = baseTownFor(towns) ?? null
      }
      return this.baseTown ?? undefined
    }

    /** A bot a party leader may ask along: a town bot on its own, with nothing under way. */
    #isFree() {
      return independent(this) && !this.worldTrade && !this.touchedNpc && !this.crafting && Date.now() >= this.foundingUntil && this.plan.role !== "hunter" && this.plan.role !== "battleground" && !this.errand && !this.party && !this.dead
        && !this.guildOrder && !this.busyDialog && !this.session.idle && Boolean(this.position) && this.#homeTimeOver() // Atelier: town pacing (a kept patch).
    }

    /** Whether a town bot has stayed home long enough for another outing (always, for a hunter). */
    #homeTimeOver(now = Date.now()) {
      return this.plan.role === "hunter" || now >= this.nextOutingAt
    }

    #freeNear() {
      const here = this.#livePosition()
      return population.onMap(this.map).filter(bot => bot !== this && bot.#isFree() && distance(bot.position, here) <= 22)
    }

    /** Whether this bot may put a hunting party together now: one party at a time per town, a few in the world. */
    #mayLeadParty() {
      if (!this.#isFree() || this.plan.role === "hunter" || this.plan.role === "buffer" || this.party || !this.position) return false
      if (population.count("party") >= Math.max(1, Math.floor(bots.length / 40)) || population.activeOnMap("party", this.map)) return false
      return this.#levelingCandidates().length >= 2
    }

    #levelingCandidates() {
      return population.onMap(this.map).filter(bot => bot !== this && bot.#isFree() && bot.plan.role !== "buffer"
        && Math.abs(bot.plan.level - this.plan.level) <= 15 && potionCount(bot.inventory) >= 10)
    }

    /**
     * Sets out on an MVP hunt of the world's own (bots/mvps.mjs worldHuntRules) when it is time for one: this bot
     * leads, the free strong bots around it go along, and the squad goes the way a script-led one does (#mvpTick).
     */
    #startWorldHunt(now) {
      if (!worldHunts.allowed || !worldHunts.enabled || now < worldHunts.nextAt || activeHunt) return false
      if (this.party || this.guildOrder || this.plan.role === "buffer" || this.plan.role === "hunter" || !this.position) return false
      if (levelOf(this.plan) < worldHuntRules.leaderLevel || potionCount(this.inventory) < 15) return false
      if (population.count("mvp")) return false
      const chosen = chooseWorldSquad(
        { level: levelOf(this.plan), archetype: this.job.archetype },
        this.#freeNear().filter(bot => potionCount(bot.inventory) >= 10).map(bot => ({ bot, level: levelOf(bot.plan), archetype: bot.job.archetype })),
        pickCompanions,
        this.random,
      )
      if (!chosen) return false
      try {
        worldHunts.catalog ??= loadMvpCatalog(root, combatData.stats)
      } catch (error) {
        worldHunts.allowed = false
        log(`Bot MVP hunts are off: ${error.message}`)
        return false
      }
      // What the squad can take (bots/mvps.mjs canTake) comes from each member's level, gear and job.
      const strengthOf = bot => ({ level: levelOf(bot.plan), gear: gearScore(bot.plan, bot.inventory), transcendent: isTranscendent(bot.job), archetype: bot.job.archetype })
      const cost = worldCostsFrom(travelGraph, this.map, { maxCost: worldHuntRules.maxCost, visibleWarper: this.#visibleWarper() })
      const target = chooseWorldHunt(worldHunts.catalog, {
        start: this.map, now, random: this.random, recent: worldHunts.recent, squad: [this, ...chosen.map(entry => entry.bot)].map(strengthOf),
        travel: (from, to) => cost(to),
      })
      if (!target) {
        worldHunts.nextAt = now + 10 * 60000
        return false
      }
      worldHunts.nextAt = now + between(...worldHuntRules.everyMs, this.random)
      worldHunts.recent.set(target.mob.id, now)
      const name = partyName(this.plan.name, this.random)
      const members = chosen.map(entry => entry.bot)
      for (const bot of members) {
        bot.errand = { kind: "member", party: name, leader: this, since: now }
        bot.invitedTo = name
        bot.route = undefined
        bot.townGoal = undefined
        if (bot.sitting) bot.session.sit(false)
      }
      const named = members.map(bot => bot.plan.name)
      const who = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]
      this.say(pick(lines.mvpRecruit, this.random).replace("%m", target.mob.name).replace("%s", mapName(target.spawn.map)).replace("%n", who))
      this.route = undefined
      if (this.sitting) this.session.sit(false)
      this.errand = {
        kind: "mvp", since: now, stage: "assemble", stageAt: now, name, members, campaign: [target], index: -1, results: [], world: true,
        done: results => {
          // A hunt that found nothing leaves that MVP alone for a while too.
          worldHunts.recent.set(target.mob.id, Date.now())
          if (roster.length <= 16) log(`${this.plan.name}'s MVP hunt for ${target.mob.name}: ${results.map(entry => entry.outcome).join(", ")}.`)
        },
      }
      this.#questNews(`leads ${named.length} bots after ${target.mob.name} on ${mapName(target.spawn.map)}.`)
      return true
    }

    /** Free high-level candidates across town (same map first, then other towns so distributed cities still form pro squads). */
    #freeSquadCandidates() {
      const ready = bot => bot !== this && bot.#isFree() && potionCount(bot.inventory) >= 12
      const sameMap = population.onMap(this.map).filter(ready)
      const otherTowns = population.towns.filter(bot => bot.map !== this.map && ready(bot))
      return [...sameMap, ...otherTowns]
    }

    /** Starts an autonomous pro Bio Lab 3 (lhz_dun03) party run with balanced Tank/Priest/HW/Sniper/Prof/Bard roles. */
    #startBiolabRun(now) {
      if (!biolabRuns.allowed || now < biolabRuns.nextAt) return false
      if (this.party || this.guildOrder || this.plan.role === "buffer" || this.plan.role === "hunter" || !this.position) return false
      if (!canEnterBiolab3({ job: this.job, level: levelOf(this.plan) }) || potionCount(this.inventory) < 15) return false
      if (population.count("biolab")) return false
      const route = planWorldRoute(travelGraph, this.map, "lhz_dun03", { maxCost: 14, visibleWarper: this.#visibleWarper() })
      if (!route) return false
      const toInfo = bot => ({ bot, job: bot.job, jobId: bot.job.id, level: levelOf(bot.plan), archetype: bot.job.archetype })
      const chosen = chooseBiolabSquad(toInfo(this), this.#freeSquadCandidates().map(toInfo), this.random)
      if (!chosen) return false
      biolabRuns.nextAt = now + between(14 * 60000, 24 * 60000, this.random)
      const name = partyName(`Bio3 ${this.plan.name}`, this.random)
      const members = chosen.map(entry => entry.bot)
      for (const bot of members) {
        bot.errand = { kind: "member", party: name, leader: this, since: now }
        bot.invitedTo = name
        bot.route = undefined
        bot.townGoal = undefined
        if (bot.sitting) bot.session.sit(false)
      }
      const named = members.map(bot => bot.plan.name)
      const who = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]
      this.say(pick(lines.biolabRecruit, this.random).replace("%n", who))
      this.route = undefined
      if (this.sitting) this.session.sit(false)
      this.errand = {
        kind: "biolab", since: now, stage: "create", stageAt: now, name, members,
        campIndex: Math.floor(this.random() * biolabCamps.length),
        nextRotateAt: 0, huntUntil: 0, town: normalizeMapName(this.plan.home?.map) || "lighthalzen",
      }
      this.#questNews(`leads a pro Bio Lab 3 squad (${named.length + 1} bots) into Somatology Lab F3.`)
      return true
    }

    /** Starts an organized Hocus Pocus (SA_ABRACADABRA 290) party on a verified open non-nobranch field. */
    #startHocusParty(now) {
      if (!socialEvents.allowed || now < socialEvents.nextHocusAt) return false
      if (this.party || this.guildOrder || this.plan.role === "buffer" || this.plan.role === "hunter" || !this.position) return false
      if (!hasAbracadabra(this) || levelOf(this.plan) < hocusRules.minLevel) return false
      if (population.count("hocus")) return false
      const field = pickEventField(
        this.map,
        worldCostsFrom(travelGraph, this.map, { maxCost: 10, visibleWarper: this.#visibleWarper() }),
        this.random, socialEvents.recentFields, now,
      )
      if (!field) return false
      const toInfo = bot => ({
        bot, job: bot.job, jobId: bot.job.id, level: levelOf(bot.plan),
        learnedSkills: bot.learnedSkills, inventory: bot.inventory,
      })
      const chosen = chooseHocusSquad(toInfo(this), this.#freeSquadCandidates().map(toInfo), this.random)
      if (!chosen) return false
      socialEvents.nextHocusAt = now + between(...hocusRules.everyMs, this.random)
      socialEvents.recentFields.set(field.map, now)
      const name = partyName(`Hocus ${this.plan.name}`, this.random)
      const members = chosen.map(entry => entry.bot)
      for (const bot of members) {
        bot.errand = { kind: "member", party: name, leader: this, since: now }
        bot.invitedTo = name
        bot.route = undefined
        bot.townGoal = undefined
        if (bot.sitting) bot.session.sit(false)
      }
      const named = members.map(bot => bot.plan.name)
      const who = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]
      this.say(pick(lines.hocusRecruit, this.random).replace("%s", mapName(field.map)).replace("%n", who))
      this.route = undefined
      if (this.sitting) this.session.sit(false)
      this.errand = {
        kind: "hocus", since: now, stage: "create", stageAt: now, name, members, field,
        casts: 0, lastRollAt: 0, sawBoss: false, startedRoll: false,
        town: normalizeMapName(this.plan.home?.map) || "prontera",
      }
      this.#questNews(`organized a Hocus Pocus party (${named.length + 1} bots) at ${mapName(field.map)}.`)
      return true
    }

    /** Starts an organized Bloody Branch (12103) or Dead Branch (604) party on a verified open non-nobranch field. */
    #startBranchParty(now) {
      if (!socialEvents.allowed || now < socialEvents.nextBranchAt) return false
      if (this.party || this.guildOrder || this.plan.role === "buffer" || this.plan.role === "hunter" || !this.position) return false
      if (population.count("branch")) return false
      const branchKind = hasBloodyBranch(this) && levelOf(this.plan) >= branchRules.bloodyMinLevel ? "bloody"
        : hasDeadBranch(this) && levelOf(this.plan) >= branchRules.deadMinLevel ? "dead" : undefined
      if (!branchKind) return false
      const field = pickEventField(
        this.map,
        worldCostsFrom(travelGraph, this.map, { maxCost: 10, visibleWarper: this.#visibleWarper() }),
        this.random, socialEvents.recentFields, now,
      )
      if (!field) return false
      const toInfo = bot => ({ bot, job: bot.job, jobId: bot.job.id, level: levelOf(bot.plan), inventory: bot.inventory })
      const chosen = chooseBranchSquad(toInfo(this), this.#freeSquadCandidates().map(toInfo), branchKind, this.random)
      if (!chosen) return false
      socialEvents.nextBranchAt = now + between(...branchRules.everyMs, this.random)
      socialEvents.recentFields.set(field.map, now)
      const label = branchKind === "bloody" ? "Bloody Branch" : "Dead Branch"
      const name = partyName(`${branchKind === "bloody" ? "BB" : "DB"} ${this.plan.name}`, this.random)
      const members = chosen.map(entry => entry.bot)
      for (const bot of members) {
        bot.errand = { kind: "member", party: name, leader: this, since: now }
        bot.invitedTo = name
        bot.route = undefined
        bot.townGoal = undefined
        if (bot.sitting) bot.session.sit(false)
      }
      const named = members.map(bot => bot.plan.name)
      const who = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]
      this.say(pick(lines.branchRecruit, this.random).replace("%b", label).replace("%s", mapName(field.map)).replace("%n", who))
      this.route = undefined
      if (this.sitting) this.session.sit(false)
      this.errand = {
        kind: "branch", branchKind, label, since: now, stage: "create", stageAt: now, name, members, field,
        popped: 0, maxPops: branchKind === "bloody" ? branchRules.maxBloodyPops : branchRules.maxDeadPops,
        lastPopAt: 0, fightingSummon: false,
        town: normalizeMapName(this.plan.home?.map) || "prontera",
      }
      this.#questNews(`organized a ${label} party (${named.length + 1} bots) at ${mapName(field.map)}.`)
      return true
    }

    #gearPlan() {
      if (this.plan.career || !combatData.equipment || !independent(this) || this.busyDialog) return
      return equipmentPlan(this.plan, this.inventory, combatData.equipment.items)
    }

    async #upgradeEquipment(now) {
      this.nextUpgradeAt = now + between(20000, 40000, this.random)
      const action = this.#gearPlan()?.action
      if (!action || visibleMonsters(this.#combatContext(now, this.position), 14).length) return false
      if (this.sitting) {
        this.session.sit(false)
        this.nextUpgradeAt = now + 600
        return true
      }
      const ok = await applyEquipment(this, action, () => !stopping && independent(this) && !this.errand)
      if (ok) {
        const name = id => combatData.equipment.items.get(id)?.name
        if (action.card) this.#questNews(`put ${name(action.card.id)} in ${name(action.piece.id)}.`)
        else if (action.type === "equip") this.#questNews(`equipped ${name(action.piece.id)}.`)
        // Finish identification, card insertion and equipping on successive solo ticks before taking a trip.
        this.nextUpgradeAt = now + 600
      }
      return true
    }

    #startGearTrip(now) {
      if (this.plan.career || !combatData.equipment || this.busyDialog || !independent(this) || this.plan.role === "buffer" || now < (this.nextGearAt ?? 0)
        || this.weight >= this.maxWeight * 0.42 || potionCount(this.inventory) < 15) return false
      const { goals, refine, needsLens, action } = this.#gearPlan()
      if (action) return false
      if (refine ? this.zeny >= 2000 : needsLens && this.zeny >= 40) {
        // rAthena npc/merchants/refine.txt puts Hollgrehenn in a different room of prt_in from the Tool Dealer.
        const smith = { map: "prt_in", door: { x: 179, y: 184 }, x: 63, y: 60, namePattern: /^Hollgrehenn/i }
        const vendor = refine ? smith : toolDealers.prontera
        this.errand = { kind: "town", town: "prontera", vendor, refine, needsLens, steps: ["shop"], since: now, tries: 0, stuck: 0 }
        this.nextGearAt = now + 10 * 60000
        return true
      }
      const production = workshop(this)
      const materials = production?.needs.filter(([id, n]) => (findItem(this.inventory, id)?.count ?? 0) < n)
      if (materials?.length) goals.push(...materials.map(([id]) => id))
      if (!goals.length || population.count("gear") >= Math.max(1, Math.floor(bots.length / 20)) || this.random() >= 0.3) return false
      this.nextGearAt = now + between(10 * 60000, 20 * 60000, this.random)
      const cost = worldCostsFrom(travelGraph, this.map, { maxCost: 8, blockedEdges: this.blockedEdges, visibleWarper: this.#visibleWarper() })
      const target = chooseGearHunt(goals, combatData.equipment.sources, levelOf(this.plan), map => {
        const distance = cost(map)
        if (distance === undefined) return
        return distance + (population.activeOnMap("gear", map) ? 4 : 0)
      }, this.random)
      if (!target || this.spared.has(target.mob)) return false
      target.needed = materials?.find(([id]) => id === target.id)?.[1] ?? 1
      this.errand = { kind: "gear", target, since: now, stage: "hunt", quarry: new Set([target.mob]), stuck: 0 }
      return true
    }

    async #gearHuntTick(now) {
      const { target, since } = this.errand
      if (!independent(this)) return this.#endErrand()
      if ((findItem(this.inventory, target.id)?.count ?? 0) >= target.needed) {
        this.#questNews(`found ${combatData.equipment.items.get(target.id).name}.`)
        this.nextUpgradeAt = now
        this.nextGearAt = now
        return this.#endErrand()
      }
      if (now - since >= 6 * 60000 || this.weight >= this.maxWeight * 0.45 || potionCount(this.inventory) < 10) return this.#endErrand()
      if (this.map !== target.map) {
        if (this.#defendOnTheWay(now)) return this.#pause(600)
        if (await this.#followRoute(target.map, now)) return this.#pause(800)
        return this.#endErrand()
      }
      return this.#huntField(now, this.position)
    }

    async #refineArmor(npc, original) {
      // Map changes refresh the inventory. Check the slot again at the counter.
      const piece = this.#gearPlan()?.refine
      if (!piece || piece.id !== original.id || piece.index !== original.index || this.zeny < 2000) return
      const before = piece.refine
      const opened = this.until(event => event.type === "smithOpen", "the smith", 4500).catch(() => undefined)
      await this.#talkNpc(npc.id)
      if (!await opened) return
      await refineArmor(this, piece, () => !stopping && independent(this) && this.#gearPlan()?.refine === piece)
      const after = this.inventory.get(piece.index)
      if (after?.id === piece.id && after.refine === before + 1) {
        this.#questNews(`refined ${combatData.equipment.items.get(piece.id).name} to +${after.refine}.`)
      }
    }

    #startErrand(now) {
      if (now < this.foundingUntil) return false
      // Special trips are for independent bots. A companion's owner manages its inventory,
      // and a bot never leaves a party to shop or loops on a closed or unaffordable seller.
      if (!this.party && !this.companion?.owner && !this.companion?.pending && this.zeny > 0 && this.maxWeight > 0 && this.weight < this.maxWeight * 0.42
        && now >= (this.nextSupplyAt ?? 0)) {
        const vendor = supplyVendor(this.job, this.inventory, classSellers)
        if (vendor) {
          this.nextSupplyAt = now + 10 * 60000
          this.errand = { kind: "town", town: vendor.town, vendor, steps: ["shop"], since: now, tries: 0, stuck: 0 }
          return true
        }
      }
      // Atelier: A town bot still home from its last outing only shops or stores (bots/errands.mjs), whatever else is on.
      const outing = this.#homeTimeOver(now)
      if (outing && workshopTrip(this, now)) {
        this.workshopTripAt = now + 15 * 60000
        this.errand = { kind: "workshop", since: now }
        return true
      }
      if (outing && this.#startWorldHunt(now)) return true // Atelier: town pacing (a kept patch).
      if (outing && this.#startBiolabRun(now)) return true
      if (outing && this.#startHocusParty(now)) return true
      if (outing && this.#startBranchParty(now)) return true
      if (outing && this.#startGearTrip(now)) return true
      // A healthy slice of bots run native story & dungeon-access quests so the world feels genuinely alive.
      if (outing && now >= this.nextAdventureAt && !this.companion?.owner && !this.companion?.pending && !this.party && !this.guildOrder && this.plan.role !== "buffer"
        && potionCount(this.inventory) >= 15 && population.count("adventure") < Math.max(2, Math.floor(bots.length / 18))
        && this.random() < 0.35) {
        this.nextAdventureAt = now + between(8 * 60000, 20 * 60000, this.random)
        const cost = worldCostsFrom(travelGraph, this.map, { maxCost: 8, visibleWarper: this.#visibleWarper() })
        const story = chooseAdventure({
          level: levelOf(this.plan),
          // Allow a fresh check after a closed sailing window, even when no other story is available.
          progress: now - this.adventureCheckedAt < 15 * 60000 ? this.adventureProgress
            : this.adventureProgress && { ...this.adventureProgress, hour: undefined },
          inventory: this.inventory, random: this.random, map: this.map, position: this.position, visits: this.life?.visits,
          skip: new Set([...this.adventureCooldowns].filter(([, until]) => until > now).map(([key]) => key)),
          cost: map => map === this.map ? 0 : cost(map),
        })
        if (story) {
          if (story.key === "abyss") this.abyssStarted = true
          this.errand = { kind: "adventure", story, since: now, query: true, tries: 0 }
          this.route = undefined
          if (this.sitting) this.session.sit(false)
          this.#questNews(`sets out for ${story.title}.`)
          return true
        }
      }
      const town = this.#errandTown()
      const keep = this.#keep()
      const quest = outing ? this.#questOffer(now) : undefined // Atelier: town pacing (a kept patch).
      const errand = (town || quest) && chooseErrand({
        role: this.plan.role,
        town,
        saveMap: this.plan.saveMap ?? "prontera",
        weight: this.weight,
        maxWeight: this.maxWeight,
        potions: potionCount(this.inventory),
        wings: findItem(this.inventory, consumables.butterflyWing)?.count ?? 0,
        loot: sellable(this.inventory, keep, questItems(this.questLog)).length,
        cards: storable(this.inventory, keep).length,
        huntedMs: now - this.huntStartedAt,
        huntLengthMs: this.huntLengthMs,
        partyOk: outing && this.#mayLeadParty(), // Atelier: town pacing (a kept patch).
        questOk: Boolean(quest),
        questOpen: Boolean(quest?.resume),
      }, this.random)
      // A quest turned down for now is looked at again in a while, not at every thought.
      if (quest && errand?.kind !== "quest") this.nextQuestAt = now + between(4 * 60000, 12 * 60000, this.random)
      if (!errand) {
        this.nextErrandAt = now + (this.plan.role === "hunter" ? 20000 : between(10 * 60000, 20 * 60000, this.random)) // Atelier: town pacing (a kept patch).
        return false
      }
      this.errand = { ...errand, since: now, stage: errand.kind === "party" ? "recruit" : "go", tries: 0, stuck: 0, reentries: 0, settleTries: 0 }
      if (errand.kind === "quest") {
        // A quest already under way goes straight back to its hunt; a new one starts at its giver.
        const open = this.questLog.get(quest.id)
        Object.assign(this.errand, {
          giver: quest.giver, id: quest.id, count: quest.count, quarry: new Set([quest.giver.mob]), handedIn: 0,
          npcPattern: new RegExp(`^${quest.giver.npc}(#|$)`),
          stage: open && !questDone(open) && !questFailed(quest.giver, this.questLog) ? "hunt" : "go",
          huntUntil: now + between(25 * 60000, 50 * 60000, this.random),
        })
        this.#questNews(quest.resume ? `goes back to ${quest.giver.npc}'s hunt (quest ${quest.id}).` : `heads for ${quest.giver.npc} on ${quest.giver.map} (${quest.count} ${quest.giver.monster}).`)
        if (!quest.resume && this.random() < 0.4 && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines.questOff, this.random).replace("%s", quest.giver.npc))
      }
      this.route = undefined
      this.townGoal = undefined
      if (this.sitting) this.session.sit(false)
      if (errand.kind === "town" && this.random() < 0.4 && pacerFor(this.map).take(this.plan.name)) {
        const said = this.plan.role === "hunter" ? lines.backToTown
          : errand.steps[0] === "shop" ? lines.errandShop : errand.steps[0] === "save" ? lines.errandSave : lines.errandStorage
        this.say(pick(said, this.random))
      }
      return true
    }

    /** Ends the errand under way and decides when the next may start. A party's leader lets its party go. */
    #endErrand() {
      const errand = this.errand
      if (!errand) return
      this.errand = undefined
      this.route = undefined
      this.invitedTo = undefined
      const now = Date.now()
      if (["party", "mvp", "biolab", "hocus", "branch"].includes(errand.kind)) {
        for (const bot of errand.members ?? []) if (bot.errand?.kind === "member" && bot.errand.leader === this) bot.#endErrand()
        if (this.party && this.party.name === errand.name) this.session.partyLeave()
      }
      if (errand.kind === "member" && this.party && this.party.name === errand.party) this.session.partyLeave()
      if (this.plan.role === "hunter" && errand.kind === "town") {
        this.huntStartedAt = now
        this.huntLengthMs = between(15 * 60000, 30 * 60000, this.random)
      }
      if (errand.kind === "adventure") {
        this.adventureCooldowns.set(errand.story.key, now + (errand.finished ? 60 : 6) * 60000)
        if (errand.accessory && !this.companion?.owner && !this.companion?.pending && !this.dead
          && this.inventory.get(errand.accessory.index)?.id === errand.accessory.id
          && findItem(this.inventory, 2707)?.equipped === wear.accRight) this.session.equip(errand.accessory.index, wear.accRight)
      }
      if (errand.kind === "quest") this.nextQuestAt = now + between(10 * 60000, 25 * 60000, this.random)
      // Atelier: A town bot thinks of its next errand 15 to 30 minutes on (Bifrost's pacing). Every 3 to 8 minutes, one whose
      // bag could not take 25 potions (a Priest's heavy kit) or whose Zeny ran short went back to the Tool Dealer
      // again and again, and town bots crowded the cell outside Prontera's tool shop door.
      this.nextErrandAt = now + (this.plan.role === "hunter" ? 20000 : between(15 * 60000, 30 * 60000, this.random))
      // Back from an outing, a town bot stays home 30 to 60 minutes before the next (a shop visit does not count).
      if (this.plan.role !== "hunter" && errand.kind !== "town") this.nextOutingAt = now + between(30 * 60000, 60 * 60000, this.random)
    }

    async #errandTick(now) {
      if (this.errand.kind === "workshop") {
        if (!workshop(this) || this.dead || now - this.errand.since > 5 * 60000) return this.#endErrand()
        if (this.map === "prontera") {
          if (now < this.enteredMapAt + 3000) return this.#pause(600)
          this.workshopAt = now
          return this.#endErrand()
        }
        if (this.#defendOnTheWay(now)) return this.#pause(600)
        if (await this.#followRoute("prontera", now)) return this.#pause(800)
        return this.#endErrand()
      }
      if (this.errand.kind === "gear") return this.#gearHuntTick(now)
      if (this.errand.kind === "town") return this.#townErrandTick(now)
      if (this.errand.kind === "party") return this.#leadPartyTick(now)
      if (this.errand.kind === "mvp") return this.#mvpTick(now)
      if (this.errand.kind === "biolab") return this.#biolabTick(now)
      if (this.errand.kind === "hocus") return this.#hocusTick(now)
      if (this.errand.kind === "branch") return this.#branchTick(now)
      if (this.errand.kind === "quest") return this.#questTick(now)
      if (this.errand.kind === "adventure") return this.#adventureTick(now)
      return this.#memberTick(now)
    }

    /** Survival on the way somewhere, and fighting back what picks on this bot. True when it did something. */
    #defendOnTheWay(now) {
      const survival = decideSurvival({ ...this.#combatContext(now, this.position), traveling: true })
      if (survival && survival.type !== "waitDead") {
        this.#executeAction(survival, now)
        return true
      }
      const attacked = [...this.aggroTargets].some(([mob, victim]) => victim === this.accountId && this.units.has(mob))
      if (attacked && now >= this.castingUntil) {
        const action = decideAction(this.#combatContext(now, this.position))
        if (action) return this.#executeAction(action, now)
      }
      return false
    }

    /** A trip to town: travel there, then each step at its Kafra or Tool Dealer, in the order a player does them. */
    async #townErrandTick(now) {
      const errand = this.errand
      if ((errand.refine || errand.needsLens) && !independent(this)) return this.#endErrand()
      // Ten minutes is plenty for a town errand; one that takes longer is stuck (a shut door, an NPC not there).
      if (now - errand.since > 10 * 60000) return this.#endErrand()
      if (this.dead) return this.#pause(1000)
      if (this.#defendOnTheWay(now)) return this.#pause(600)
      const step = errand.steps[0]
      if (!step) return this.#endErrand()
      const nextStep = () => {
        errand.steps.shift()
        errand.spot = undefined
        errand.tries = 0
        errand.stuck = 0
      }
      // Where the step happens: the town, or the map its Tool Dealer stands on (a shop's room, Morocc's ruins).
      const shop = step === "shop" ? errand.vendor ?? toolDealers[errand.town] : undefined
      const where = shop?.map ?? errand.town
      const here = this.#livePosition(now)
      if (this.map !== where) {
        if (shop?.door && this.map === errand.town) {
          // In through the shop's own door: step right onto it, as onto any portal.
          if (this.#walkToward(shop.door, { exact: true })) return this.#pause(between(700, 1000, this.random))
          if (distance(here, shop.door) <= 1.5 && now - this.lastMoveAt > 2500) {
            this.session.move(shop.door.x, shop.door.y)
            this.lastMoveAt = now
          }
          if (++errand.stuck > 10) nextStep()
          return this.#pause(900)
        }
        if (await this.#followRoute(shop?.door ? errand.town : where, now)) return this.#pause(between(600, 900, this.random))
        return this.#endErrand()
      }
      errand.spot ??= shop ? { x: shop.x, y: shop.y } : nearestSpot(kafras[errand.town]?.spots, here)
      const spot = errand.spot
      if (!spot) {
        nextStep()
        return this.#pause(300)
      }
      if (distance(here, spot) > 4) {
        if (this.#walkToward(spot)) {
          errand.stuck = 0
          return this.#pause(between(700, 1100, this.random))
        }
        if (++errand.stuck > 8) nextStep()
        return this.#pause(800)
      }
      if (this.walkConfirmed && now < this.walkEnd) return this.#pause(300)
      const npc = step === "shop"
        ? findNamedNpc(this.units.values(), { namePattern: shop.namePattern ?? /tool dealer/i, near: spot, maxDist: errand.vendor ? 1 : 6 })
        : findNamedNpc(this.units.values(), { sprites: kafraNpcSprites, namePattern: /^Kafra/i, near: spot, maxDist: 6 })
      if (!npc) {
        if (++errand.tries > 6) nextStep()
        return this.#pause(1000)
      }
      this.#face(npc.position)
      const visit = errand.refine ? this.#refineArmor(npc, errand.refine)
        : step === "shop" ? this.#atShop(npc, errand.vendor) : this.#atKafra(npc, step)
      await visit.catch(error => {
        if (!stopping && roster.length <= 16) log(`${this.plan.name}: ${error.message}`)
      })
      nextStep()
      // A moment at the counter before moving on.
      if (this.random() < 0.3) this.session.emote(pick([emotes.ok, emotes.smile, emotes.nod], this.random))
      return this.#pause(between(2000, 5000, this.random))
    }

    #atShop(npc, vendor, questItem) {
      return shop(this, npc, vendor, questItem, {
        keep: () => this.#keep(), gearPlan: () => this.#gearPlan(), pause: ms => this.#pause(ms),
      })
    }

    #atKafra(npc, step) {
      return kafra(this, npc, step, {
        keep: () => this.#keep(), talk: (id, menus) => this.#talkNpc(id, menus), pause: ms => this.#pause(ms), saveSoon,
      })
    }

    /** The bots of this bot's hunting party that are still with it. */
    #companions() {
      const errand = this.errand
      return (errand?.members ?? []).filter(bot => bot.errand?.kind === "member" && bot.errand.leader === this)
    }

    /** Whether a member of this bot's party is still on another map or far behind, and has not been for long. */
    #partyLagging(now) {
      const here = this.#livePosition(now)
      // An MVP squad of ten spreads out as it fights its way along; a member twenty cells off swinging at a
      // monster is with the squad. Twelve cells held the leader in gl_step for most of twelve minutes, waiting on
      // one member or another a few cells too far. Its members start catching up from eighteen (#partyTick).
      const far = ["mvp", "biolab", "hocus", "branch"].includes(this.errand.kind) ? 20 : 12
      const behind = this.#companions().some(bot => !bot.dead && !(activeHunt && bot.sittingOut === activeHunt.id && bot.map !== this.map) && (bot.map !== this.map || !bot.position || distance(bot.#livePosition(now), here) > far))
      if (!behind) {
        this.errand.waitSince = 0
        return false
      }
      this.errand.waitSince ||= now
      // A minute is long enough for a party near town: whoever is still behind follows the party's leader on its
      // own (#partyTick). An MVP squad waits three: on a long march (Prontera to the Glast Heim churchyard is a
      // dozen maps) a member left a map behind walks the rest alone and dies on the way. And it waits again after
      // a minute on the move, or a maze sweep strings the squad out across every room.
      if (this.errand.kind === "mvp") {
        if (now - this.errand.waitSince >= 240000) this.errand.waitSince = now
        return now - this.errand.waitSince < 180000
      }
      return now - this.errand.waitSince < 60000
    }

    /**
     * Leads a hunting party of bots: asks two or three free bots nearby along (a healer and a front line first),
     * makes the party, walks it to a hunting ground near town, hunts there a while and brings it back.
     */
    async #leadPartyTick(now) {
      const errand = this.errand
      const town = normalizeMapName(this.plan.home?.map)
      if (now - errand.since > 40 * 60000 && errand.stage !== "back" && errand.stage !== "disband") errand.stage = "back"
      switch (errand.stage) {
        case "recruit": {
          const chosen = levelingParty(this, this.#levelingCandidates(), 2 + Math.floor(this.random() * 2))
          // Ground the party's weakest can hold: monsters not far above its level (world.mjs fitsLevel).
          const weakest = Math.min(levelOf(this.plan), ...chosen.map(bot => levelOf(bot.plan)))
          const cost = worldCostsFrom(travelGraph, this.map, { maxCost: 7 })
          const grounds = huntZones.filter(zone => fitsLevel(zone.map, weakest)).map(zone => ({ ...zone, cost: cost(zone.map) }))
          const ground = expeditionGround([this, ...chosen], grounds, this.random)
          if (!chosen.length || !ground) return this.#endErrand()
          errand.ground = ground
          errand.name = partyName(this.plan.name, this.random)
          errand.members = chosen
          for (const bot of errand.members) {
            bot.errand = { kind: "member", party: errand.name, leader: this, since: now }
            bot.invitedTo = errand.name
            bot.route = undefined
            bot.townGoal = undefined
            if (bot.sitting) bot.session.sit(false)
          }
          const named = errand.members.map(bot => bot.plan.name)
          const who = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]
          this.say(pick(lines.partyRecruit, this.random).replace("%s", mapName(ground.map)).replace("%n", who))
          const created = this.until(event => event.type === "partyCreated", "the new party", 8000).catch(() => undefined)
          this.session.partyCreate(errand.name)
          errand.stage = "create"
          const result = await created
          // 0 is made; anything else (the name taken, already in a party) gives the hunt up.
          if (result?.result !== 0) return this.#endErrand()
          errand.stage = "invite"
          return this.#pause(between(1200, 2500, this.random))
        }
        case "create":
          return this.#pause(500)
        case "invite":
          for (const bot of this.#companions()) {
            this.session.partyInvite(bot.plan.name)
            await this.#pause(between(600, 1400, this.random))
          }
          errand.stage = "gather"
          errand.stageAt = Date.now()
          return this.#pause(1500)
        case "gather": {
          const companions = this.#companions()
          const joined = companions.filter(bot => bot.party?.name === errand.name)
          if (joined.length < companions.length && now - errand.stageAt < 20000) return this.#pause(800)
          if (!joined.length) return this.#endErrand()
          for (const bot of companions) if (!joined.includes(bot)) bot.#endErrand()
          errand.members = joined
          this.session.partyOption({ expShare: true, itemPickup: true, itemShare: true })
          this.#questNews("formed a leveling party for " + mapName(errand.ground.map) + " with " + joined.map(bot => bot.plan.name).join(", ") + ".")
          const voice = pick(joined, this.random)
          setTimeout(() => !stopping && voice.say(pick(lines.partyAccept, voice.random)), between(800, 2000, this.random))
          setTimeout(() => !stopping && this.errand === errand && this.say(pick(lines.partyOff, this.random).replace("%s", mapName(errand.ground.map))), between(3000, 4500, this.random))
          errand.stage = "out"
          return this.#pause(4500)
        }
        case "out":
        case "back": {
          const goal = errand.stage === "out" ? errand.ground.map : town
          if (this.dead) return this.#pause(1000)
          if (this.map === goal) {
            if (errand.stage === "out") {
              errand.stage = "hunt"
              for (const member of this.#companions()) {
                if (member.map !== this.map || !member.life || !this.life) continue
                remember(this.life, { kind: "expedition", who: member.plan.name, map: this.map }, now)
                remember(member.life, { kind: "expedition", who: this.plan.name, map: this.map }, now)
              }
              errand.huntUntil ||= now + between(6 * 60000, 12 * 60000, this.random)
            } else {
              // Home: the thanks wait for the party to come in (a Butterfly Wing is quicker for some than others).
              if (this.#partyLagging(now)) return this.#pause(1500)
              errand.stage = "disband"
              errand.stageAt = now
              this.say(pick(lines.partyThanks, this.random))
            }
            return this.#pause(800)
          }
          if (this.#defendOnTheWay(now)) return this.#pause(600)
          if (this.#partyLagging(now)) return this.#pause(1200)
          if (await this.#followRoute(goal, now)) return this.#pause(between(700, 1000, this.random))
          // No way there after all: home again, or straight to the end when home itself cannot be reached.
          if (errand.stage === "out") errand.stage = "back"
          else return this.#endErrand()
          return this.#pause(800)
        }
        case "hunt": {
          const ground = errand.ground
          if (this.dead) errand.died = true
          // The party is gone, or the leader died and is back at its save point: the hunt is over. Off the ground
          // any other way (a step onto the field's exit in a fight), it leads the party back in.
          if (this.map !== ground.map || !this.#companions().length) {
            // A party pulled out three times gives that ground up and goes home.
            const pulledOut = !errand.died && this.#companions().length && ++errand.reentries <= 3
            errand.stage = pulledOut ? "out" : "back"
            errand.died = false
            errand.settled = false
            errand.settleTries = 0
            return this.#pause(800)
          }
          const heavy = this.maxWeight > 0 && this.weight / this.maxWeight >= 0.45
          if (now >= errand.huntUntil || heavy || potionCount(this.inventory) < 10) {
            this.say(pick(lines.partyReturn, this.random))
            errand.stage = "back"
            return this.#pause(1500)
          }
          const anchor = { x: ground.x, y: ground.y }
          // In from the edge first: a party arrives beside the field's exit, and the server walks a bot that
          // attacks straight to its target, over the exit if that is the way. Only what attacks it is fought.
          const here = this.#livePosition(now)
          if (!errand.settled) {
            if (distance(here, anchor) <= 10 || ++errand.settleTries > 60) errand.settled = true
            else {
              if (this.#defendOnTheWay(now)) return this.#pause(600)
              if (this.#partyLagging(now)) return this.#pause(1000)
              if (!this.#walkToward(anchor)) errand.settled = true
              return this.#pause(between(700, 1000, this.random))
            }
          }
          this.#tickHomunculus(now, anchor)
          if (now < this.castingUntil) return this.#pause(300)
          const action = decideAction(this.#combatContext(now, anchor))
          if (action) {
            this.#executeAction(action, now)
            return this.#pause(action.type === "useItem" ? 350 : between(600, 1000, this.random))
          }
          if (this.#maybeLoot()) return this.#pause(800)
          if (this.#partyLagging(now)) return this.#pause(1000)
          if (this.maxSp > 0 && this.sp / this.maxSp < 0.4 && !this.sitting) {
            this.session.sit(true)
            await this.#pause(between(4000, 7000, this.random))
            if (!stopping) this.session.sit(false)
            return
          }
          this.#walkRandom(this.random() < 0.6 ? anchor : this.position, Math.min(14, ground.radius ?? 14))
          if (this.random() < 0.05 && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines.partyHunt, this.random))
          return this.#pause(between(2500, 4500, this.random))
        }
        case "disband":
          if (now - errand.stageAt > 4000) return this.#endErrand()
          return this.#pause(1000)
      }
      return this.#pause(800)
    }

    /** A bot in a hunting party led by another bot: it follows and fights as in a player's party (#partyTick). */
    async #memberTick(now) {
      const errand = this.errand
      const lead = errand.leader.errand
      if (!["party", "mvp", "biolab", "hocus", "branch"].includes(lead?.kind) || lead.name !== errand.party || lead.stage === "disband") return this.#endErrand()
      if (this.party?.name !== errand.party) {
        // Still waiting for the invitation.
        if (now - errand.since > 30000) return this.#endErrand()
        return this.#pause(600)
      }
      // An MVP squad picks up what the MVP dropped, once it is dead.
      if (lead.kind === "mvp" && lead.stage === "loot" && !this.dead && this.#maybeLoot()) return this.#pause(800)
      // During a Hocus Pocus rolling phase on the event field, Tanks lure & hold live bait mobs at the Professor's
      // feet for SA_CLASSCHANGE while Bard/Dancer keep Bragi/SFY up and DPS hold fire until an MVP spawns!
      if (lead.kind === "hocus" && lead.stage === "roll" && !this.dead && this.map === errand.leader.map && this.position && errand.leader.position) {
        const leaderPos = errand.leader.#livePosition(now) ?? errand.leader.position
        const ctx = this.#combatContext(now, leaderPos)
        const survival = decideSurvival(ctx)
        if (survival && survival.type !== "waitDead") {
          this.#executeAction(survival, now)
          return this.#pause(survival.type === "useItem" ? 300 : 650)
        }
        const mobs = visibleMonsters(ctx, 28)
        const hocusAction = decideHocusMemberAction(ctx, {
          leaderPos,
          mobs,
          isTank: this.job.archetype === "tank",
          random: this.random,
        })
        if (hocusAction) {
          if (hocusAction.type !== "wait") this.#executeAction(hocusAction, now)
          return this.#pause(hocusAction.type === "wait" ? 900 : between(600, 950, this.random))
        }
      }
      // A healer that died twice in this hunt and is back in town sits the rest of it out: walking alone through
      // the Prontera maze to the squad, Ragnhild died there three times in five minutes. It rejoins for the next.
      if (lead.kind === "mvp" && activeHunt && this.job.archetype === "support" && !this.dead
        && (this.huntDeaths?.hunt === activeHunt.id ? this.huntDeaths.count : 0) >= 2 && this.map !== errand.leader.map) {
        if (this.sittingOut !== activeHunt.id) {
          this.sittingOut = activeHunt.id
          trace("sitout", this.plan.name, { map: this.map, deaths: this.huntDeaths.count })
        }
        if (!this.sitting) this.session.sit(true)
        return this.#pause(2000)
      }
      return this.#partyTick()
    }

    // ---- MVP hunting (bots/mvps.mjs; Bifrost's own) ----

    /** The living MVP of the hunt under way, as this bot sees it, or undefined while it is out of view. */
    #huntedMvp() {
      if (!activeHunt) return undefined
      for (const unit of this.units.values()) {
        if (unit.kind === 5 && !unit.dead && unit.position && (unit.job === activeHunt.mobId || unit.id === activeHunt.mvpGid)) return unit
      }
      return undefined
    }

    /** Closes the hunt under way with its outcome, and goes on to the next MVP of the campaign (or ends it). */
    #finishHunt(outcome, reason) {
      const errand = this.errand
      const now = Date.now()
      trace("hunt.end", this.plan.name, { outcome, reason, ms: now - activeHunt.startedAt, waitedMs: Math.round(activeHunt.waitedMs ?? 0) })
      errand.results.push({ hunt: activeHunt.id, name: activeHunt.name, map: activeHunt.map, outcome, reason })
      activeHunt = undefined
      for (const bot of errand.members) bot.target = undefined
      errand.search = undefined
      errand.stage = "next"
      errand.stageAt = now
      return this.#pause(1500)
    }

    /**
     * The leader of an MVP squad (`startMvpHunt` below). For each MVP of the campaign, in order: the squad
     * recovers, walks to the MVP's map by the ways players have (the members follow their leader as in a player's
     * party, #partyTick), buffs, sweeps the spawn area stop by stop until anyone sees the MVP, fights it with the
     * class AI, picks up what it dropped, and goes on. Every step is written to the telemetry (bots/telemetry.mjs),
     * and a hunt that cannot go on says why in its `hunt.end` event instead of stopping the campaign.
     */
    async #mvpTick(now) {
      const errand = this.errand
      if (activeHunt) activeHunt.waiting = false
      const squad = [this, ...this.#companions().filter(bot => !bot.session.idle)]
      const here = this.#livePosition(now) ?? this.position
      const stage = name => {
        errand.stage = name
        errand.stageAt = now
        if (activeHunt) {
          activeHunt.stage = name
          trace("hunt.stage", this.plan.name, { stage: name })
        }
      }
      if (!here) return this.#pause(500)

      // Down: a healer's Resurrection brings the leader back within a minute, or it goes to its save point and
      // finds the squad again by the same ways as the others.
      if (this.dead) {
        errand.deadSince ??= now
        if (now - errand.deadSince > 60000) {
          errand.deadSince = undefined
          if (activeHunt) trace("respawn", this.plan.name, { map: this.map })
          this.session.respawn()
          return this.#pause(4000)
        }
        return this.#pause(1000)
      }
      errand.deadSince = undefined

      // Off the hunt's map in the middle of it (a step onto a portal in a fight, or a respawn at the save point):
      // the sweep's stops belong to the other map, so go back there first. The squad follows its leader.
      if (activeHunt && ["gather", "search", "engage"].includes(errand.stage) && this.map !== activeHunt.map) {
        activeHunt.offMap = (activeHunt.offMap ?? 0) + 1
        trace("hunt.offmap", this.plan.name, { map: this.map, wanted: activeHunt.map, times: activeHunt.offMap, from: errand.stage })
        if (activeHunt.offMap > 4) return this.#finishHunt("error", `the leader kept leaving ${activeHunt.map} (${activeHunt.offMap} times)`)
        errand.search = undefined
        stage("travel")
        return this.#pause(500)
      }

      switch (errand.stage) {
        case "assemble": {
          if (!this.party || this.party.name !== errand.name) {
            if (this.party) {
              this.session.partyLeave()
              return this.#pause(1500)
            }
            if (!errand.creating) {
              errand.creating = true
              const created = this.until(event => event.type === "partyCreated", "the new party", 8000).catch(() => undefined)
              this.session.partyCreate(errand.name)
              const result = await created
              if (result?.result !== 0) {
                errand.results.push({ outcome: "error", reason: "the squad's party could not be made" })
                return this.#finishCampaign()
              }
            }
            return this.#pause(800)
          }
          if (!errand.invited) {
            for (const bot of this.#companions()) {
              this.session.partyInvite(bot.plan.name)
              await this.#pause(between(500, 900, this.random))
            }
            errand.invited = true
            errand.stageAt = now
            return this.#pause(1500)
          }
          const companions = this.#companions()
          const joined = companions.filter(bot => bot.party?.name === errand.name)
          if (joined.length < companions.length && now - errand.stageAt < 30000) return this.#pause(800)
          for (const bot of companions) if (!joined.includes(bot)) bot.#endErrand()
          errand.members = joined
          trace("squad.ready", this.plan.name, { members: [this, ...joined].map(bot => bot.plan.name), left: companions.length - joined.length || undefined })
          stage("next")
          return this.#pause(500)
        }
        case "next": {
          const target = errand.campaign[++errand.index]
          if (!target) return this.#finishCampaign()
          errand.target = target
          const { mob, spawn } = target
          activeHunt = { id: errand.index + 1, mobId: mob.id, name: mob.name, map: spawn.map, spawn, stage: "recover", startedAt: now, mvpGid: undefined, gone: undefined, lost: 0 }
          trace("hunt.start", this.plan.name, { mvp: mob.id, name: mob.name, map: spawn.map, cost: target.cost, level: mob.level, hp: mob.hp, element: `${mob.element} ${mob.elementLevel}`, race: mob.race, atkMax: mob.atk[1], spawnRect: spawn.xs || spawn.ys ? `${spawn.x},${spawn.y} +-${spawn.xs},${spawn.ys}` : "anywhere" })
          stage("recover")
          return this.#pause(300)
        }
        case "recover": {
          const weak = squad.filter(bot => !bot.dead && ((bot.maxHp && bot.hp / bot.maxHp < 0.8) || (bot.maxSp && bot.sp / bot.maxSp < 0.6)))
          const down = squad.filter(bot => bot.dead)
          const healer = squad.some(bot => !bot.dead && bot.job.archetype === "support")
          if ((weak.length || (down.length && healer)) && now - errand.stageAt < 90000) {
            activeHunt.waiting = true
            if (this.maxSp > 0 && this.sp / this.maxSp < 0.6 && !this.sitting && !visibleMonsters(this.#combatContext(now, here), 12).length) this.session.sit(true)
            return this.#pause(1500)
          }
          if (this.sitting) this.session.sit(false)
          stage("travel")
          return this.#pause(300)
        }
        case "travel": {
          const goal = errand.target.spawn.map
          if (this.map === goal) {
            trace("hunt.arrived", this.plan.name, { map: goal, ms: now - activeHunt.startedAt })
            stage("gather")
            return this.#pause(500)
          }
          if (now - errand.stageAt > 25 * 60000) return this.#finishHunt("timeout", `${this.map} is still not ${goal} after 25 minutes of travel`)
          if (this.#defendOnTheWay(now)) return this.#pause(600)
          if (this.#partyLagging(now)) {
            activeHunt.waiting = true
            return this.#pause(1200)
          }
          if (await this.#followRoute(goal, now)) return this.#pause(between(700, 1000, this.random))
          return this.#finishHunt("error", `no way from ${this.map} to ${goal}`)
        }
        case "gather": {
          // Everyone on the spot and buffed before the sweep: a hunt that starts with half the squad behind
          // meets the MVP with it.
          // Three minutes is time for one more map: a member a map behind arrives, one lost on the way does not
          // hold the hunt for good. (Forty-five seconds sent the leader of the Dark Lord hunt in with 2 of 10.)
          const near = squad.filter(bot => bot.map === this.map && bot.position && distance(bot.#livePosition(now), here) <= 15)
          const expected = squad.filter(bot => bot.sittingOut !== activeHunt.id).length
          if (near.length < expected && now - errand.stageAt < 180000) {
            activeHunt.waiting = true
            return this.#pause(1000)
          }
          for (const bot of squad) bot.refreshBuffs(squad, now + 15000)
          // Whoever is still on another map after the wait sits this hunt out of the leader's waiting
          // (#partyLagging): it keeps travelling to the squad, but the sweep no longer stops every minute for it.
          // Thorgrim, stuck twelve maps back on gef_fild10, held the Stormy Knight sweep three minutes in four.
          for (const bot of squad) if (bot !== this && bot.map !== this.map) bot.sittingOut = activeHunt.id
          const missing = squad.filter(bot => !near.includes(bot)).map(bot => `${bot.plan.name}@${bot.map}${bot.dead ? " (down)" : ""}`)
          trace("hunt.gathered", this.plan.name, { near: near.length, of: squad.length, ms: now - errand.stageAt, missing: missing.length ? missing : undefined })
          stage("search")
          return this.#pause(5000)
        }
        case "search": {
          const witness = squad.find(bot => bot.#huntedMvp())
          const seen = witness?.#huntedMvp()
          if (seen) {
            activeHunt.mvpGid = seen.id
            activeHunt.engagedAt = now
            activeHunt.seenAt = now
            activeHunt.lastSeen = { x: seen.position.x, y: seen.position.y }
            trace("mvp.seen", witness.plan.name, { x: seen.position.x, y: seen.position.y, hp: seen.hp, maxHp: seen.maxHp, gid: seen.id, ms: now - activeHunt.startedAt })
            stage("engage")
            return this.#pause(200)
          }
          if (this.#defendOnTheWay(now)) return this.#pause(600)
          if (!errand.search) {
            const grid = this.walkGrid ?? this.grid
            if (!grid) return this.#pause(500)
            // A map split into rooms by its own warps (the Prontera maze, Geffen Tower) is swept room by room.
            // After a loss the sweep begins where the MVP was last seen, and goes outward from there.
            const from = errand.searchFrom ?? here
            errand.searchFrom = undefined
            const options = { area: spawnArea(grid, errand.target.spawn), gates: roomWarps.get(this.map) }
            let plan = searchWaypoints(grid, from, options)
            if (!plan.stops.length && from !== here) plan = searchWaypoints(grid, here, options)
            errand.search = { stops: plan.stops, i: 0, lap: 1, since: now, stopSince: now, skipped: 0, fails: 0 }
            trace("hunt.search", this.plan.name, { stops: plan.stops.length, coverage: Math.round(plan.coverage * 100) / 100, cells: plan.cells, rooms: plan.rooms > 1 ? plan.rooms : undefined, from: `${Math.round(from.x)},${Math.round(from.y)}` })
            if (!plan.stops.length) return this.#finishHunt("not-found", "no cell of the spawn area can be walked to from where the squad arrived")
          }
          const search = errand.search
          if (now - search.since > 14 * 60000) return this.#finishHunt("not-found", `the sweep took 14 minutes and found nothing (stop ${search.i} of ${search.stops.length} on lap ${search.lap}, ${search.skipped} skipped)`)
          const stop = search.stops[search.i]
          if (!stop) {
            if (search.lap >= 2) return this.#finishHunt("not-found", `two laps of ${search.stops.length} stops, ${search.skipped} skipped, and no ${activeHunt.name}`)
            // It may have walked on since: sweep again.
            search.lap++
            search.i = 0
            trace("hunt.lap", this.plan.name, { lap: search.lap })
            return this.#pause(500)
          }
          if (this.#partyLagging(now)) {
            activeHunt.waiting = true
            return this.#pause(1000)
          }
          const arrived = distance(here, stop) <= 3
          if (arrived || now - search.stopSince > 25000 || (!this.#walkToward(stop) && distance(here, stop) > 3 && ++search.fails > 3)) {
            if (!arrived) search.skipped++
            search.i++
            search.fails = 0
            search.stopSince = now
            if (search.i % 5 === 0) trace("hunt.progress", this.plan.name, { stop: search.i, of: search.stops.length })
            return this.#pause(200)
          }
          return this.#pause(between(500, 800, this.random))
        }
        case "engage": {
          const mvp = squad.map(bot => bot.#huntedMvp()).find(Boolean)
          if (!squad.some(bot => !bot.dead)) return this.#finishHunt("wipe", "every member of the squad was down at once")
          if (activeHunt.gone) {
            const { reason } = activeHunt.gone
            const fought = now - activeHunt.engagedAt
            if (reason === 1) {
              trace("mvp.killed", this.plan.name, { ms: fought })
              stage("loot")
              return this.#pause(800)
            }
            trace("mvp.lost", this.plan.name, { reason: `left the view of the leader (vanish reason ${reason})`, ms: fought })
            activeHunt.lost++
            activeHunt.mvpGid = undefined
            activeHunt.gone = undefined
            if (activeHunt.lost > 3) return this.#finishHunt("lost", `the MVP slipped away ${activeHunt.lost} times`)
            errand.search = undefined
            stage("search")
            return this.#pause(500)
          }
          if (now - activeHunt.engagedAt > 25 * 60000) return this.#finishHunt("timeout", "the fight went on for 25 minutes")
          // Out of everyone's sight with no vanish seen (the leader hopped a gate, or it walked off while nobody
          // looked): the Baphomet of the Prontera maze was last seen at minute 7 and the squad stood "in the fight"
          // for 23 minutes more. Twenty seconds unseen is a loss; the sweep starts again from where it was last.
          if (mvp) {
            activeHunt.seenAt = now
            activeHunt.lastSeen = { x: mvp.position.x, y: mvp.position.y }
          } else if (now - (activeHunt.seenAt ?? activeHunt.engagedAt) > 20000) {
            trace("mvp.lost", this.plan.name, { reason: "out of sight of the whole squad for 20 s", ms: now - activeHunt.engagedAt, x: activeHunt.lastSeen?.x, y: activeHunt.lastSeen?.y })
            activeHunt.lost++
            activeHunt.mvpGid = undefined
            activeHunt.seenAt = undefined
            if (activeHunt.lost > 3) return this.#finishHunt("lost", `the MVP slipped away ${activeHunt.lost} times`)
            errand.search = undefined
            errand.searchFrom = activeHunt.lastSeen
            stage("search")
            return this.#pause(500)
          }
          // Seen across a maze wall: close by as the crow flies, and out of reach of a blade or a spell. Go round by
          // the room's gates first (#walkToward finds them); the squad follows its leader through.
          const gates = roomWarps.get(this.map)
          if (mvp && gates && this.grid && castleWaypoint(this.grid, here, mvp.position, gates)?.portal) {
            this.tickBranch = "engage: to the MVP's room"
            if (this.#walkToward(mvp.position)) return this.#pause(500)
          }
          if (mvp && now - (activeHunt.stateAt ?? 0) >= 1000) {
            activeHunt.stateAt = now
            trace("mvp.state", this.plan.name, { hp: mvp.hp, maxHp: mvp.maxHp, x: mvp.position.x, y: mvp.position.y, casting: mvp.castingUntil > now || undefined })
          }
          if (this.#dodgeArea(now, here, undefined)) return this.#pause(between(300, 450, this.random))
          this.#tickHomunculus(now, mvp?.position ?? here)
          if (now < this.castingUntil) return this.#pause(250)
          const action = squadAction(this.#combatContext(now, mvp?.position ?? here), controls, now)
          if (action && this.#intoArea(action, now)) {
            this.tickBranch = "hold: outside a monster's spell"
            return this.#pause(300)
          }
          if (action) {
            this.#executeAction(action, now)
            return this.#pause(action.type === "useItem" ? 300 : between(450, 700, this.random))
          }
          if (this.#maybeLoot()) return this.#pause(800)
          const toward = engageWalk(here, mvp?.position, activeHunt.lastSeen)
          if (toward) {
            if (!mvp) this.tickBranch = "engage: to where the MVP was last seen"
            this.#walkToward(toward)
          }
          return this.#pause(500)
        }
        case "loot": {
          if (now - errand.stageAt < 25000) {
            if (this.#maybeLoot()) return this.#pause(800)
            activeHunt.waiting = true
            return this.#pause(1000)
          }
          return this.#finishHunt("killed")
        }
      }
      return this.#pause(800)
    }

    /** Ends the campaign: its results go to whoever awaits `startMvpHunt`, and the squad is let go. */
    #finishCampaign() {
      const errand = this.errand
      trace("campaign.end", this.plan.name, { hunts: errand.results.length, killed: errand.results.filter(entry => entry.outcome === "killed").length })
      activeHunt = undefined
      errand.done?.(errand.results)
      this.#endErrand()
      return this.#pause(500)
    }

    // ---- hunting quests (bots/quests.mjs) ----

    /** A line for the host's terminal about this bot's quests, when there are few enough bots to follow. */
    #questNews(text) {
      this.worldNews.push({kind:"quest",map:this.map,text})
      this.worldNews=this.worldNews.slice(-32)
      if(this.life)remember(this.life,{kind:"quest",map:this.map})
      if (!stopping && roster.length <= 16) log(`${this.plan.name} (Lv ${levelOf(this.plan)} ${this.plan.job}) ${text}`)
    }

    /** The quest this bot would go for now (bots/quests.mjs chooseQuest), or undefined; looked for every few minutes. */
    #questOffer(now) {
      if (now < this.nextQuestAt || this.plan.role === "buffer" || this.plan.role === "battleground") return undefined
      if (this.party || this.guildOrder || !this.position || this.dead) return undefined
      const costTo = worldCostsFrom(travelGraph, this.map, { maxCost: 8, blockedEdges: this.blockedEdges })
      const cost = (map, giver) => {
        if ((this.giversOff.get(giver) ?? 0) > now) return undefined
        if (map === this.map) return 0
        return costTo(map)
      }
      const reach = (from, to) => Boolean(planWorldRoute(travelGraph, from, to, { maxCost: 8 }))
      const full = giver => bots.filter(bot => bot !== this && bot.errand?.kind === "quest" && bot.errand.giver === giver).length >= 12
      const offer = chooseQuest({ level: levelOf(this.plan), log: this.questLog, cost, reach, random: this.random, full })
      if (!offer) this.nextQuestAt = now + between(8 * 60000, 15 * 60000, this.random)
      return offer
    }

    /** Leaves a quest giver alone for half an hour (no way there, not in its place, or no quest from it), and ends the errand. */
    #questGiveUp(now, why) {
      this.giversOff.set(this.errand.giver, now + 30 * 60000)
      this.#questNews(`gives up on ${this.errand.giver.npc}: ${why}.`)
      return this.#endErrand()
    }

    /**
     * A hunting quest: to its giver's field, take the quest there (or hand in one that is done), hunt its monster
     * where it lives while the server counts the kills in the Quest Log, and back for the reward; most times the
     * same again. A hunt broken off (a heavy bag, low potions, enough for now) stays in the Quest Log, and the next
     * quest errand takes it up where it was.
     */
    async #questTick(now) {
      const errand = this.errand
      if (this.companion?.owner || this.companion?.pending || this.party) return this.#endErrand()
      if (now - errand.since > 90 * 60000) return this.#endErrand()
      if (this.dead) return this.#pause(1000)
      if (errand.stage === "hunt") return this.#questHunt(now)
      if (errand.stage === "talk") return this.#questTalk(now)
      const { giver } = errand
      if (this.#defendOnTheWay(now)) return this.#pause(600)
      if (this.map !== giver.map) {
        if (await this.#followRoute(giver.map, now)) return this.#pause(between(600, 900, this.random))
        return this.#questGiveUp(now, `no way to ${giver.map}`)
      }
      const spot = { x: giver.x, y: giver.y }
      if (distance(this.#livePosition(now), spot) > 4) {
        if (this.#walkToward(spot)) {
          errand.stuck = 0
          return this.#pause(between(700, 1100, this.random))
        }
        if (++errand.stuck > 10) return this.#questGiveUp(now, "cannot walk to the quest giver")
        return this.#pause(800)
      }
      if (this.walkConfirmed && now < this.walkEnd) return this.#pause(300)
      errand.stage = "talk"
      errand.tries = 0
      return this.#pause(between(600, 1400, this.random))
    }

    /** At the quest giver: hand in a finished quest, the items it takes, and take its quest (again). */
    async #questTalk(now) {
      const errand = this.errand
      const { giver } = errand
      const npc = findNamedNpc(this.units.values(), { namePattern: errand.npcPattern, near: { x: giver.x, y: giver.y }, maxDist: 8 })
      if (!npc) {
        if (++errand.tries > 6) return this.#questGiveUp(now, "not at its place")
        return this.#pause(1000)
      }
      this.#face(npc.position)
      const name = giver.npc
      const entry = this.questLog.get(errand.id)
      const failed = questFailed(giver, this.questLog)
      if (entry && (questDone(entry) || failed)) {
        // Its reward (EXP; Myu's hairpin) and the quest leaves the Quest Log; a spoiled favor only leaves it.
        await this.#talkNpc(npc.id, giver.turnIn ? [giver.turnIn] : [], { repeatLast: true })
        await this.#pause(1200)
        if (this.questLog.has(errand.id)) {
          if (++errand.tries > 3) return this.#questGiveUp(now, "it did not take the quest back")
          return this.#pause(1500)
        }
        if (!failed) {
          errand.handedIn++
          this.#questNews(`handed in quest ${errand.id} to ${name} (${errand.count} ${giver.monster}).`)
          if (this.random() < 0.6 && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines.questThanks, this.random).replace("%s", name))
        } else {
          this.#questNews(`spoiled ${name}'s favor and starts over.`)
        }
      } else if (entry) {
        errand.stage = "hunt"
        return this.#pause(500)
      }
      const level = levelOf(this.plan)
      const offered = level >= giver.levels[0] && level <= giver.levels[1]
      // Items the giver takes for EXP, picked up on the way ("Gather Items"); the quest log kept them from the Tool Dealer.
      const item = giver.item
      const carried = item ? [...this.inventory.values()].reduce((sum, stack) => sum + (stack.id === item.id ? stack.count : 0), 0) : 0
      if (offered && item && carried >= item.count) {
        await this.#talkNpc(npc.id, [giver.gather], { repeatLast: true })
        this.#questNews(`gave ${name} ${item.count} of item ${item.id} for EXP.`)
        await this.#pause(between(1000, 2000, this.random))
      }
      // Again, most times: a bot comes back for a few rounds, as a player who found a good spot does.
      const heavy = this.maxWeight > 0 && this.weight / this.maxWeight >= 0.42
      const again = errand.handedIn === 0 || (errand.handedIn < 3 && this.random() < 0.6)
      if (!offered || !again || heavy || potionCount(this.inventory) < 15) return this.#endErrand()
      if (errand.handedIn) {
        errand.count = pickCount(giver, this.random)
        errand.id = giver.quests[errand.count]
        errand.huntUntil = now + between(25 * 60000, 50 * 60000, this.random)
      }
      await this.#talkNpc(npc.id, [giver.take(errand.count)], { repeatLast: true })
      await this.#pause(1200)
      if (!this.questLog.has(errand.id)) {
        if (++errand.tries > 2) return this.#questGiveUp(now, `it gave no quest ${errand.id}`)
        return this.#pause(2000)
      }
      this.#questNews(`took quest ${errand.id} from ${name}: ${errand.count} ${giver.monster}.`)
      if (this.random() < 0.5 && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines.questTaken, this.random).replace("%s", name).replace("%m", giver.monster))
      errand.stage = "hunt"
      errand.spot = undefined
      errand.settled = false
      errand.settleTries = 0
      return this.#pause(between(1000, 2500, this.random))
    }

    /** A native story chapter: its NPC conversations and real drop requirements, persisted by rAthena. */
    async #adventureTick(now) {
      const errand = this.errand
      if (now - errand.since > 90 * 60000 || this.dead || potionCount(this.inventory) < 10) return this.#endErrand()
      // Login NPCs briefly own the character after every map change, so do not whisper into their script.
      if (now - this.enteredMapAt < 2500) return this.#pause(700)
      if (this.touchedNpc) return this.#pause(500)
      if (this.map === "mosk_ship") {
        const ctx = this.#combatContext(now, this.position)
        if (visibleMonsters(ctx, 22).length) {
          const action = decideAction(ctx)
          if (action) this.#executeAction(action, now)
          errand.query = true
          return this.#pause(600)
        }
      }
      if (errand.query || !this.adventureProgress || errand.observedMap !== this.map) {
        const previous = this.adventureProgress?.[errand.story.key]
        const reply = this.until(event => event.type === "message" && parseAdventureProgress(event.text), "native quest progress", 6000)
        this.session.whisper("npc:BifrostAdventure", "state")
        try { await reply } catch { return this.#endErrand() }
        errand.query = false
        errand.observedMap = this.map
        const current = this.adventureProgress[errand.story.key]
        const said = current > previous && adventureLine(errand.story.key, current)
        if (said && pacerFor(this.map).take(this.plan.name)) this.say(said)
        errand.startedProgress ??= current
      }
      const here = this.#livePosition(now)
      const step = adventureStep(errand.story.key, this.adventureProgress, this.inventory, { map: this.map, position: here })
      if (step.type === "defer") return this.#endErrand()
      if (step.type === "gusli") {
        if (++errand.tries > 5) return this.#endErrand()
        errand.accessory ??= [...this.inventory.values()].find(item => item.equipped === wear.accRight)
        this.session.equip(step.item.index, wear.accRight)
        return this.#pause(900)
      }
      const key = `${this.adventureProgress[errand.story.key]}:${step.type}:${step.npc ?? step.item ?? `${step.x},${step.y}`}`
      if (key !== errand.step) {
        errand.step = key
        errand.tries = 0
        this.route = undefined
        if (step.type === "gather" && pacerFor(this.map).take(this.plan.name)) {
          this.say(`I need ${step.needed} ${step.name} for ${errand.story.title}. Time to hunt.`)
        }
      }
      if (step.type === "complete") {
        if (errand.story.key === "abyss") this.abyssStarted = false
        errand.finished = true
        const progressed = errand.story.key === "abyss" ? this.map === "abyss_01"
          : errand.story.key === "biolab"
          ? this.adventureProgress.laboratoryAccess
          : errand.story.key === "culvert"
            ? this.adventureProgress.culvertAccess
            : errand.story.key === "turtle"
              ? this.adventureProgress.turtleAccess
              : errand.story.key === "mrsmile"
                ? Boolean(findItem(this.inventory, 2278))
                : this.adventureProgress[errand.story.key] !== errand.startedProgress
        if (!progressed) return this.#endErrand()
        this.#questNews(`completed ${errand.story.title}.`)
        if (pacerFor(this.map).take(this.plan.name)) {
          const doneLine = {
            biolab: "Regenschirm's secret passage is open! I can enter Bio Lab through the Sewer Pipe now.",
            moscovia: "The Csar heard my story about Whale Island. I can return with the Gusli!",
            brasilis: "The ghost is at peace. The passage to the waterfall is open!",
            abyss: "The dragon relics opened the passage. We made it into Abyss Lake!",
            culvert: "Signed up for the Prontera Culvert campaign. Ready to clear the sewers!",
            turtle: "Grandpa Turtle pointed me to Gotanblue on the Alberta docks for Turtle Island.",
            ayothaya: "Boonthom wove the Holy Threads. Now I can cross into Ayothaya's Ancient Shrine!",
            amatsu: "Lord Ishida granted me the Transit Permit for Amatsu Dungeon!",
            mrsmile: "Got my very own Mr. Smile mask from Smile Assistance!",
          }[errand.story.key]
          if (doneLine) this.say(doneLine)
        }
        return this.#endErrand()
      }
      errand.stage = step.type === "gather" ? "hunt" : "talk"
      errand.quarry = step.type === "gather" ? new Set([step.mob]) : undefined
      if (this.map !== step.map) {
        if (this.#defendOnTheWay(now)) return this.#pause(600)
        // Indoor quest NPCs specify the town/field door warp so bots walk straight through it.
        if (step.door && this.map === step.door.map) {
          if (this.#walkToward(step.door, { exact: true })) return this.#pause(between(650, 950, this.random))
          if (distance(here, step.door) <= 1.5 && now - this.lastMoveAt > 2500) {
            this.session.move(step.door.x, step.door.y)
            this.lastMoveAt = now
          }
          if (++errand.tries > 10) return this.#endErrand()
          return this.#pause(850)
        }
        const travelGoal = step.door ? step.door.map : step.map
        if (await this.#followRoute(travelGoal, now)) return this.#pause(between(600, 1000, this.random))
        return this.#endErrand()
      }
      if (step.type === "warp") {
        errand.query = this.map === "mosk_ship"
        // Exact portal step (e.g. navigating the deterministic Bio Lab Cube Room maze rooms).
        if (this.#walkToward(step, { exact: true })) return this.#pause(between(600, 900, this.random))
        if (distance(here, step) <= 1.5 && now - this.lastMoveAt > 2500) {
          this.session.move(step.x, step.y)
          this.lastMoveAt = now
        }
        if (++errand.tries > 12) return this.#endErrand()
        return this.#pause(800)
      }
      if (step.type === "gather") {
        // Pick up drops before chasing another monster, or the bot leaves its quest materials behind.
        if (this.#maybeLoot()) return this.#pause(800)
        if (now < this.castingUntil) return this.#pause(350)
        const action = decideAction(this.#combatContext(now, this.position))
        if (action) { this.#executeAction(action, now); return this.#pause(between(650, 1000, this.random)) }
        if (distance(this.#livePosition(now), step) > 18 && this.#walkToward(step)) return this.#pause(800)
        this.#walkRandom(this.random() < 0.5 ? step : this.position, 28)
        return this.#pause(between(1000, 2200, this.random))
      }
      const npc = findNamedNpc(this.units.values(), { namePattern: new RegExp(`^${step.npc.split("#")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(#|$)`), near: step, maxDist: 8 })
      if (distance(this.#livePosition(now), step) > 3) {
        if (!this.#walkToward(step) && ++errand.tries > 10) return this.#endErrand()
        return this.#pause(700)
      }
      if (!npc) return ++errand.tries > 6 ? this.#endErrand() : this.#pause(1000)
      if (this.walkConfirmed && now < this.walkEnd) return this.#pause(300)
      const maxTries = step.retryable ? 30 : 12
      if (++errand.tries > maxTries) return this.#endErrand()
      if (step.type === "buy") {
        await this.#atShop(npc, true, step.item)
        return this.#pause(1000)
      }
      const before = this.adventureProgress[errand.story.key]
      const result = await this.#talkNpc(npc.id, step.menus, { repeatLast: true, readDelay: true, inputs: step.inputs ?? [] })
      errand.query = true
      if (!result.ok && errand.tries > (step.retryable ? 8 : 3)) return this.#endErrand()
      // The first trip home includes a twenty-second sleep2 in quests_moscovia.txt.
      if (before === 13 && this.map === "mosk_fild01") return this.#pause(21000)
      if (result.ok && errand.tries === 1) this.#questNews(`spoke to ${step.npc} for ${errand.story.title} (stage ${before}).`)
      return this.#pause(between(1000, 2200, this.random))
    }

    /** Hunting the quest's monster where it lives, until the Quest Log counts them all. */
    async #questHunt(now) {
      const errand = this.errand
      const { giver } = errand
      const entry = this.questLog.get(errand.id)
      // Gone from the Quest Log (given up at the NPC by a player's hand, or the server forgot it): nothing to hunt for.
      if (!entry) return this.#endErrand()
      if (questDone(entry) || questFailed(giver, this.questLog)) {
        if (questDone(entry)) {
          this.#questNews(`has all ${errand.count} ${giver.monster} for ${giver.npc}.`)
          if (this.random() < 0.5 && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines.questDone, this.random).replace("%s", giver.npc).replace("%m", giver.monster))
        }
        errand.stage = "go"
        errand.stuck = 0
        this.route = undefined
        return this.#pause(800)
      }
      // A heavy bag, low potions, or enough for now: the quest waits in the Quest Log while the bot sees to the rest.
      const heavy = this.maxWeight > 0 && this.weight / this.maxWeight >= 0.45
      if (now >= errand.huntUntil || heavy || potionCount(this.inventory) < 10) {
        this.#questNews(`breaks off ${giver.npc}'s hunt for now.`)
        return this.#endErrand()
      }
      errand.spot ??= huntFor(giver, (from, to) => Boolean(planWorldRoute(travelGraph, from, to, { maxCost: 8 })))
      const spot = errand.spot
      if (!spot) return this.#questGiveUp(now, `no way to where the ${giver.monster} live`)
      if (this.map !== spot.map) {
        errand.settled = false
        errand.settleTries = 0
        if (this.#defendOnTheWay(now)) return this.#pause(600)
        if (await this.#followRoute(spot.map, now)) return this.#pause(between(600, 900, this.random))
        return this.#questGiveUp(now, `no way to ${spot.map}`)
      }
      const anchor = { x: spot.x, y: spot.y }
      // Out into the field first, away from the edge it came in by.
      if (!errand.settled) {
        if (distance(this.#livePosition(now), anchor) <= 12 || ++errand.settleTries > 80) errand.settled = true
        else {
          if (this.#defendOnTheWay(now)) return this.#pause(600)
          if (!this.#walkToward(anchor)) errand.settled = true
          return this.#pause(between(700, 1000, this.random))
        }
      }
      return this.#huntField(now, anchor, giver)
    }

    async #huntField(now, anchor, giver) {
      this.#tickHomunculus(now, anchor)
      if (now < this.castingUntil) return this.#pause(300)
      const action = decideAction(this.#combatContext(now, anchor))
      if (action) {
        this.#executeAction(action, now)
        return this.#pause(action.type === "useItem" ? 350 : between(600, 1000, this.random))
      }
      if (this.#maybeLoot()) return this.#pause(800)
      if (this.maxSp > 0 && this.sp / this.maxSp < 0.4 && !this.sitting) {
        this.session.sit(true)
        await this.#pause(between(4000, 7000, this.random))
        if (!stopping) this.session.sit(false)
        return
      }
      // None of its monsters in sight: look further, round the spot where they live.
      this.#walkRandom(this.random() < 0.5 ? anchor : this.position, 30)
      if (giver && this.random() < 0.03 && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines.questHunt, this.random).replace("%m", giver.monster))
      return this.#pause(between(2000, 3500, this.random))
    }

    /** Shared party setup state machine (create -> invite -> gather) for Bio Lab 3, Hocus Pocus, and Branch squads. */
    async #advanceSquadSetup(errand, now, nextStage) {
      if (errand.stage === "create") {
        if (this.party) this.session.partyLeave()
        const created = this.until(event => event.type === "partyCreated", "the event party", 8000).catch(() => undefined)
        this.session.partyCreate(errand.name)
        errand.stage = "creating"
        const result = await created
        if (result?.result !== 0) return this.#endErrand()
        errand.stage = "invite"
        errand.stageAt = Date.now()
        return this.#pause(between(1000, 2000, this.random))
      }
      if (errand.stage === "creating") return this.#pause(500)
      if (errand.stage === "invite") {
        for (const bot of this.#companions()) {
          this.session.partyInvite(bot.plan.name)
          await this.#pause(between(500, 1200, this.random))
        }
        errand.stage = "gather"
        errand.stageAt = Date.now()
        return this.#pause(1200)
      }
      if (errand.stage === "gather") {
        const companions = this.#companions()
        const joined = companions.filter(bot => bot.party?.name === errand.name)
        if (joined.length < companions.length && now - errand.stageAt < 25000) return this.#pause(800)
        if (joined.length < 2) return this.#endErrand()
        for (const bot of companions) if (!joined.includes(bot)) bot.#endErrand()
        errand.members = joined
        errand.stage = nextStage
        errand.stageAt = now
        return this.#pause(1200)
      }
      return undefined
    }

    /**
     * Autonomous Bio Lab 3 (lhz_dun03) pro party runner:
     * travels to lhz_dun03, establishes a disciplined camp from verified walkable halls (biolab.mjs biolabCamps),
     * rotates halls cleanly, fights with zero Safety Wall / Pneuma mistakes, loots drops, and returns to town.
     */
    async #biolabTick(now) {
      const errand = this.errand
      if (["create", "creating", "invite", "gather"].includes(errand.stage)) {
        return this.#advanceSquadSetup(errand, now, "out")
      }
      if (now - errand.since > 25 * 60000 && errand.stage !== "back" && errand.stage !== "disband") errand.stage = "back"
      const here = this.#livePosition(now) ?? this.position
      if (!here) return this.#pause(500)

      if (this.dead) {
        errand.deadSince ??= now
        if (now - errand.deadSince > 45000) {
          errand.deadSince = undefined
          this.session.respawn()
          errand.stage = "back"
          return this.#pause(3500)
        }
        return this.#pause(900)
      }
      errand.deadSince = undefined

      switch (errand.stage) {
        case "out":
        case "back": {
          const goal = errand.stage === "out" ? "lhz_dun03" : errand.town
          if (this.map === goal) {
            if (errand.stage === "out") {
              errand.stage = "camp"
              errand.stageAt = now
              errand.huntUntil ||= now + between(10 * 60000, 16 * 60000, this.random)
              errand.nextRotateAt = now + between(3 * 60000, 5 * 60000, this.random)
              this.partySay(pick(lines.biolabCamp, this.random))
            } else {
              if (this.#partyLagging(now)) return this.#pause(1200)
              this.say(pick(lines.biolabReturn, this.random))
              errand.stage = "disband"
              errand.stageAt = now
            }
            return this.#pause(800)
          }
          if (this.#defendOnTheWay(now)) return this.#pause(550)
          if (this.#partyLagging(now)) return this.#pause(1100)
          if (await this.#followRoute(goal, now)) return this.#pause(between(650, 950, this.random))
          if (errand.stage === "out") errand.stage = "back"
          else return this.#endErrand()
          return this.#pause(800)
        }
        case "camp": {
          const companions = this.#companions()
          if (!isBiolab3(this.map) || companions.length < 2) {
            errand.stage = "back"
            return this.#pause(800)
          }
          const heavy = this.maxWeight > 0 && this.weight / this.maxWeight >= 0.48
          if (now >= errand.huntUntil || heavy || potionCount(this.inventory) < 10) {
            this.partySay(pick(lines.biolabReturn, this.random))
            errand.stage = "back"
            return this.#pause(1200)
          }
          if (now >= errand.nextRotateAt) {
            errand.campIndex = (errand.campIndex + 1) % biolabCamps.length
            errand.nextRotateAt = now + between(3 * 60000, 5 * 60000, this.random)
            this.partySay(pick(lines.biolabCamp, this.random))
          }
          const camp = biolabCamps[errand.campIndex % biolabCamps.length]
          this.#tickHomunculus(now, camp)
          if (now < this.castingUntil) return this.#pause(300)
          const action = decideAction(this.#combatContext(now, camp))
          if (action) {
            this.#executeAction(action, now)
            return this.#pause(action.type === "useItem" ? 300 : between(450, 750, this.random))
          }
          if (this.#maybeLoot()) return this.#pause(700)
          if (this.#partyLagging(now)) return this.#pause(900)
          if (distance(here, camp) > 8) {
            this.#walkToward(camp)
            return this.#pause(between(700, 1000, this.random))
          }
          this.#walkRandom(camp, 8)
          return this.#pause(between(1400, 2400, this.random))
        }
        case "disband":
          if (now - errand.stageAt > 4000) return this.#endErrand()
          return this.#pause(1000)
      }
      return this.#pause(800)
    }

    /**
     * Organized Hocus Pocus (SA_ABRACADABRA 290) party runner:
     * travels with Bard/Dancer/Priest/Tank/DPS to a verified open non-nobranch field, buffs up, casts Abracadabra
     * until an MVP/monster spawns, pauses casting to kill & loot cleanly as a team, then rolls again.
     */
    async #hocusTick(now) {
      const errand = this.errand
      if (["create", "creating", "invite", "gather"].includes(errand.stage)) {
        return this.#advanceSquadSetup(errand, now, "out")
      }
      if (now - errand.since > hocusRules.maxDurationMs && errand.stage !== "back" && errand.stage !== "disband") errand.stage = "back"
      const here = this.#livePosition(now) ?? this.position
      if (!here) return this.#pause(500)
      if (this.dead) {
        errand.deadSince ??= now
        if (now - errand.deadSince > 45000) {
          errand.deadSince = undefined
          this.session.respawn()
          errand.stage = "back"
          return this.#pause(3500)
        }
        return this.#pause(900)
      }
      errand.deadSince = undefined

      switch (errand.stage) {
        case "out":
        case "back": {
          const goal = errand.stage === "out" ? errand.field.map : errand.town
          if (this.map === goal) {
            if (errand.stage === "out") {
              errand.stage = "roll"
              errand.stageAt = now
            } else {
              if (this.#partyLagging(now)) return this.#pause(1200)
              this.say(pick(lines.partyThanks, this.random))
              errand.stage = "disband"
              errand.stageAt = now
            }
            return this.#pause(800)
          }
          if (this.#defendOnTheWay(now)) return this.#pause(550)
          if (this.#partyLagging(now)) return this.#pause(1100)
          if (await this.#followRoute(goal, now)) return this.#pause(between(650, 950, this.random))
          if (errand.stage === "out") errand.stage = "back"
          else return this.#endErrand()
          return this.#pause(800)
        }
        case "roll": {
          const companions = this.#companions()
          if (this.map !== errand.field.map || companions.length < 2) {
            errand.stage = "back"
            return this.#pause(800)
          }
          const spot = errand.field
          if (distance(here, spot) > 10) {
            if (this.#defendOnTheWay(now)) return this.#pause(550)
            this.#walkToward(spot)
            return this.#pause(between(700, 1000, this.random))
          }
          const ctx = this.#combatContext(now, spot)
          const mobs = visibleMonsters(ctx, 22)
          const mvp = mobs.find(m => isMvpMob(m.job))
          // Keep 1-2 normal bait mobs held by the Tank alive for SA_CLASSCHANGE; only pause Abracadabra for an MVP or 3+ mobs swarming camp!
          const closeTrash = mobs.filter(m => !isMvpMob(m.job) && distance(here, m.position) <= 6)
          const threats = mvp ? [mvp, ...closeTrash] : (closeTrash.length >= 3 ? closeTrash : [])
          if (mvp && !errand.sawBoss) {
            errand.sawBoss = true
            this.partySay(pick(lines.hocusBoss, this.random))
            if (mvp.name) this.#questNews(`summoned ${mvp.name} with Hocus Pocus on ${mapName(this.map)}!`)
          } else if (!mvp && errand.sawBoss) {
            errand.sawBoss = false
            this.partySay(pick(lines.mvpDown, this.random))
          }
          // When an MVP spawns or 3+ mobs crowd the camp, pause Abracadabra and fight cleanly with the party!
          if (threats.length) {
            if (now < this.castingUntil) return this.#pause(300)
            const action = decideAction(ctx)
            if (action) {
              this.#executeAction(action, now)
              return this.#pause(action.type === "useItem" ? 300 : between(500, 800, this.random))
            }
            const nearestThreat = threats.sort((a, b) => distance(here, a.position) - distance(here, b.position))[0]
            if (nearestThreat?.position && distance(here, nearestThreat.position) > 4) this.#walkToward(nearestThreat.position)
            return this.#pause(600)
          }
          if (this.#maybeLoot()) return this.#pause(700)
          const yellowGems = findItem(this.inventory, consumables.yellowGem)?.count ?? 0
          if (errand.casts >= hocusRules.maxCasts || yellowGems < 1) {
            this.partySay(pick(lines.partyReturn, this.random))
            errand.stage = "back"
            return this.#pause(1200)
          }
          const squad = [this, ...companions]
          // Fast Bragi Hocus Pocus spam (~1.2s per roll, 1 Yellow Gem with Mistress Card) until SA_CLASSCHANGE procs an MVP!
          if (now - errand.lastRollAt >= 1200 && canCastAbracadabra(ctx, mobs, squad)) {
            if (!errand.startedRoll) {
              errand.startedRoll = true
              this.partySay(pick(lines.hocusStart, this.random))
            }
            const skillLv = Math.min(10, this.learnedSkills.get(skills.abracadabra) ?? 10)
            this.#executeAction({ type: "useSkill", skill: skills.abracadabra, level: skillLv, targetId: this.accountId }, now)
            errand.casts++
            errand.lastRollAt = now
            return this.#pause(between(1100, 1600, this.random))
          }
          // Let SP recover / teammates gather cleanly between rolls.
          const support = decideAction(ctx)
          if (support) this.#executeAction(support, now)
          return this.#pause(1000)
        }
        case "disband":
          if (now - errand.stageAt > 4000) return this.#endErrand()
          return this.#pause(1000)
      }
      return this.#pause(800)
    }

    /**
     * Organized Bloody Branch (12103) / Dead Branch (604) party runner:
     * travels to a verified open non-nobranch field, pops strictly ONE branch at a time when the squad is
     * healthy and gathered, kills the spawned MVP/mob together, loots drops, then pops the next branch.
     */
    async #branchTick(now) {
      const errand = this.errand
      if (["create", "creating", "invite", "gather"].includes(errand.stage)) {
        return this.#advanceSquadSetup(errand, now, "out")
      }
      if (now - errand.since > branchRules.maxDurationMs && errand.stage !== "back" && errand.stage !== "disband") errand.stage = "back"
      const here = this.#livePosition(now) ?? this.position
      if (!here) return this.#pause(500)
      if (this.dead) {
        errand.deadSince ??= now
        if (now - errand.deadSince > 45000) {
          errand.deadSince = undefined
          this.session.respawn()
          errand.stage = "back"
          return this.#pause(3500)
        }
        return this.#pause(900)
      }
      errand.deadSince = undefined

      switch (errand.stage) {
        case "out":
        case "back": {
          const goal = errand.stage === "out" ? errand.field.map : errand.town
          if (this.map === goal) {
            if (errand.stage === "out") {
              errand.stage = "pop"
              errand.stageAt = now
            } else {
              if (this.#partyLagging(now)) return this.#pause(1200)
              this.say(pick(lines.partyThanks, this.random))
              errand.stage = "disband"
              errand.stageAt = now
            }
            return this.#pause(800)
          }
          if (this.#defendOnTheWay(now)) return this.#pause(550)
          if (this.#partyLagging(now)) return this.#pause(1100)
          if (await this.#followRoute(goal, now)) return this.#pause(between(650, 950, this.random))
          if (errand.stage === "out") errand.stage = "back"
          else return this.#endErrand()
          return this.#pause(800)
        }
        case "pop": {
          const companions = this.#companions()
          if (this.map !== errand.field.map || companions.length < 2) {
            errand.stage = "back"
            return this.#pause(800)
          }
          const spot = errand.field
          if (distance(here, spot) > 10) {
            if (this.#defendOnTheWay(now)) return this.#pause(550)
            this.#walkToward(spot)
            return this.#pause(between(700, 1000, this.random))
          }
          const ctx = this.#combatContext(now, spot)
          const mobs = visibleMonsters(ctx, 18)
          const threats = mobs.filter(m => isMvpMob(m.job) || distance(here, m.position) <= 10 || this.aggroTargets.has(m.id))
          if (threats.length) {
            errand.fightingSummon = true
            if (now < this.castingUntil) return this.#pause(300)
            const action = decideAction(ctx)
            if (action) {
              this.#executeAction(action, now)
              return this.#pause(action.type === "useItem" ? 300 : between(500, 800, this.random))
            }
            const nearestThreat = threats.sort((a, b) => distance(here, a.position) - distance(here, b.position))[0]
            if (nearestThreat?.position && distance(here, nearestThreat.position) > 4) this.#walkToward(nearestThreat.position)
            return this.#pause(600)
          }
          if (errand.fightingSummon) {
            errand.fightingSummon = false
            this.partySay(pick(lines.branchDown, this.random))
          }
          if (this.#maybeLoot()) return this.#pause(750)
          const itemId = errand.branchKind === "bloody" ? consumables.bloodyBranch : consumables.deadBranch
          const branchItem = findItem(this.inventory, itemId)
          if (errand.popped >= errand.maxPops || !branchItem) {
            this.partySay(pick(lines.partyReturn, this.random))
            errand.stage = "back"
            return this.#pause(1200)
          }
          const squad = [this, ...companions]
          if (now - errand.lastPopAt >= 6000 && canPopNextBranch(ctx, mobs, squad, errand.branchKind)) {
            this.partySay(pick(lines.branchPop, this.random).replace("%b", errand.label))
            this.#executeAction({ type: "useItem", index: branchItem.index }, now)
            errand.popped++
            errand.lastPopAt = now
            return this.#pause(2200)
          }
          const support = decideAction(ctx)
          if (support) this.#executeAction(support, now)
          return this.#pause(1000)
        }
        case "disband":
          if (now - errand.stageAt > 4000) return this.#endErrand()
          return this.#pause(1000)
      }
      return this.#pause(800)
    }

    /** Positions of other standing/sitting/vending characters on this map, used to avoid clumping in cities. */
    #occupiedPlayerPositions() {
      const positions = []
      for (const u of this.units.values()) {
        if (u.kind === 0 && u.id !== this.accountId && !u.dead && u.position) positions.push(u.position)
      }
      return positions
    }

    /** Human-like solo routines when not in a party (world-wide towns, fountain buffs, and dungeon/field hunting). */
    async #roamTick(){
      const leader=this.#partyLeader()
      if(!leader || normalizeMapName(leader.map)!==this.map)return this.#partyTick()
      const now=Date.now(),ctx=this.#combatContext(now,this.position)
      const action=decideAction(ctx)
      if(action)this.#executeAction(action,now)
      else if(this.position && !this.sitting)this.#walkRandom(this.position,12)
      return this.#pause(1000)
    }

    async #soloTick() {
      const now = Date.now()
      train(this, now)
      if (this.#serveBuffOrder(now)) return this.#pause(450)
      if (workshopTick(this, now)) return this.#pause(1200)
      if (now >= this.foundingUntil && marketTick(this, now, {
        keep: () => this.#keep(), occupied: () => this.#occupiedPlayerPositions(),
        walk: spot => this.#walkToward(spot), stopped: () => stopping,
      })) return this.#pause(1200)
      if (this.life?.goal === "rest" && !this.errand && !this.dead && !visibleMonsters(this.#combatContext(now,this.position),10).length) {
        if(!this.sitting)this.session.sit(true)
        return this.#pause(3000)
      }
      // Errands come first: a trip to town, or a hunting party (bots/errands.mjs).
      if (this.errand) return this.#errandTick(now)
      if (combatData.equipment && this.position && now > this.enteredMapAt + 2500 && now > this.walkEnd
        && now >= (this.nextUpgradeAt ?? 0) && now >= this.castingUntil
        && await this.#upgradeEquipment(now)) return this.#pause(700)
      if(this.worldExplore && now>=this.worldExplore.until)this.worldExplore=undefined
      if (!this.worldExplore && now >= this.nextErrandAt && !this.dead && this.position && this.grid && this.#startErrand(now)) return this.#pause(300)
      const homeZone = this.worldExplore?.zone ?? this.plan.home ?? (this.plan.role === "hunter" ? { map: places.field.map, ...places.field.home, radius: 28 } : { map: places.town.map, ...places.town.home, radius: 14 })
      const homeAnchor = this.map === homeZone.map ? { x: homeZone.x, y: homeZone.y } : (this.position ?? places.town.home)

      // Away from home (after a respawn at the save point, say): head back on foot, by Kafra or by ship, and fight
      // back on the way when something picks on this bot. Without a known way home it lives where it is.
      if (this.position && !this.dead && this.map !== normalizeMapName(homeZone.map) && now >= this.homeUnreachableUntil) {
        const attacker = [...this.aggroTargets].some(([mob, victim]) => victim === this.accountId && this.units.has(mob))
        if (attacker && now >= this.castingUntil) {
          const action = decideAction(this.#combatContext(now, this.position))
          if (action) {
            this.#executeAction(action, now)
            return this.#pause(action.type === "useItem" ? 350 : 700)
          }
        }
        const survival = decideSurvival({ ...this.#combatContext(now, this.position), traveling: true })
        if (survival && survival.type !== "waitDead" && survival.type !== "respawn") {
          this.#executeAction(survival, now)
          return this.#pause(400)
        }
        if (await this.#followRoute(homeZone.map, now)) return this.#pause(between(600, 900, this.random))
        // Home sits behind a door this character has not opened (a quest-locked dungeon): settle somewhere it can reach.
        const nextHome = this.#reachableHome()
        if (nextHome) {
          this.plan.home = nextHome
          this.route = undefined
          return this.#pause(500)
        }
        this.homeUnreachableUntil = now + 300000
      }
      // A hunter between homes, or a town wanderer who reached a field, still fights there. The old
      // role switch made an unreachable home turn a field bot into a permanent peaceful wanderer.
      const role = this.life?.goal==="help" && this.job.archetype==="support" && townZones.some(zone=>zone.map===this.map) ? "buffer" : routineRole(this.plan.role, this.map)

      if (role === "hunter") {
        // Real tactical Pre-Renewal hunting loop across all 59 fields & dungeons:
        // engages targets/clusters cleanly, loots promptly, sits safely when low SP, and pops Fly Wing
        // when a sector goes dry — just like a real RO player farming a map.
        this.#tickHomunculus(now, homeAnchor)
        const combatCtx = this.#combatContext(now, homeAnchor)
        const nearbyMobs = visibleMonsters(combatCtx, 15)
        if (nearbyMobs.length) this.lastMobSeenAt = now
        if (now >= this.castingUntil) {
          const action = decideAction(combatCtx)
          if (action) {
            this.#executeAction(action, now)
            return this.#pause(action.type === "useItem" ? 350 : between(700, 1150, this.random))
          }
        } else {
          return this.#pause(350)
        }
        if (this.#maybeLoot()) return this.#pause(850)
        // Sit briefly if low on SP between fights, standing right back up if a mob walks close.
        if (this.maxSp > 0 && this.sp / this.maxSp < 0.45 && !this.sitting && !visibleMonsters(combatCtx, 7).length) {
          this.session.sit(true)
          await this.#pause(between(4000, 8000, this.random))
          if (!this.#withParty() && !stopping) this.session.sit(false)
          return
        }
        // Sector dry for 16-22s? Pop a Fly Wing to hop to a fresh active spawn area instead of walking empty halls.
        const dryMs = this.lastMobSeenAt ? now - this.lastMobSeenAt : now - this.enteredMapAt
        const flyWing = findItem(this.inventory, consumables.flyWing)
        if (dryMs > 18000 && now - this.lastFlyWingAt > 25000 && flyWing && !nearbyMobs.length && this.random() < 0.45) {
          this.lastFlyWingAt = now
          this.lastMobSeenAt = now
          if (this.random() < 0.25 && pacerFor(this.map).take(this.plan.name)) this.say(pick(lines.huntFlyWing, this.random))
          this.#executeAction({ type: "useItem", index: flyWing.index }, now)
          return this.#pause(between(1200, 2000, this.random))
        }
        const anchor = this.random() >= 0.45 ? homeAnchor : this.position
        this.#walkRandom(anchor, Math.min(22, homeZone.radius ?? 18))
        this.#chat(0.08)
        return this.#pause(between(1000, 2200, this.random))
      }

      if (this.townTalkHold > now) return this.#pause(Math.min(400, this.townTalkHold - now), { fixed: true }) // Atelier: a bot cast in a Town talk exchange (spec 01) waits here, in its town routine alone, until its hold ends, 12 seconds at most (the performer of the fork's society layer sets the time).
      if (role === "buffer") {
        // Town Priest (Bifrost's pacing): keeps to its own corner of town (Prontera's Priests mostly the Sanctuary),
        // now and then steps to a free spot nearby, and heals and buffs players. A cast stops a walk under way
        // (rAthena's unit_skilluse_id), so a step is finished before the next cast: casting at once left the
        // Priests a cell or two from where they signed in.
        if (this.townGoal && this.position && distance(this.position, this.townGoal) > 2 && now - this.townGoalSince < 90000) {
          this.#walkToward(this.townGoal)
          return this.#pause(between(1500, 2500, this.random))
        }
        this.townGoal = undefined
        // Away from its corner (out of a shop, back from an outing), it walks straight home rather than buffing
        // where it stands: Priests out of Prontera's tool shop stood on the cell by its door.
        const away = !this.position || distance(this.position, homeAnchor) > (homeZone.radius ?? 9) + 3
        if (away || this.random() < 0.15) {
          const occupied = this.#occupiedPlayerPositions()
          this.townGoal = pickUncrowdedCell(this.walkGrid ?? this.grid, homeAnchor, Math.min(9, homeZone.radius ?? 9), occupied, this.random)
          this.townGoalSince = now
          if (this.townGoal) return this.#pause(300)
        }
        const players = [...this.units.values()].filter(u => u.kind === 0 && !u.dead && u.position && distance(u.position, this.position) <= 9)
        const familiar=players.filter(player=>(this.life?.relationships[player.name]?.trust??0)>0)
        const target = players.length && this.random() < 0.85 ? pick(familiar.length&&this.random()<0.7?familiar:players, this.random) : { id: this.accountId, position: this.position }
        // As players expect of a Priest: every common buff that one person lacks, and a Heal for the hurt. Someone
        // who has them all is left alone.
        const hurt = target.maxHp > 0 && target.hp < target.maxHp
        const heal = supportBuffs.filter(buff => hurt && buff.id === "heal" && this.#canGive(buff))
        this.#orderBuffs([...heal, ...this.#forStranger({ buffs: [], common: true })], { askerId: target.id, refresh: false })
        this.#chat(0.12)
        return this.#pause(between(9000, 20000, this.random))
      }

      if (role === "sitter") {
        // Atelier: Bifrost's pacing: a sitter keeps to its home spot (Prontera's are mostly round the fountain), sits a few
        // minutes at a time and only now and then moves to a free cell nearby. Sitting still also costs the server
        // and every client in view almost nothing, which a crowded plaza needs.
        const occupied = this.#occupiedPlayerPositions()
        const radius = homeZone.radius ?? 12
        if (!this.position || distance(this.position, homeAnchor) > radius + 2) {
          this.#walkToward(pickUncrowdedCell(this.walkGrid ?? this.grid, homeAnchor, radius, occupied, this.random) ?? homeAnchor)
          return this.#pause(between(1500, 2500, this.random))
        }
        if (this.random() < 0.35) {
          const spot = pickUncrowdedCell(this.walkGrid ?? this.grid, homeAnchor, radius, occupied, this.random)
          if (spot) this.#walkToward(spot)
          await this.#pause(between(2500, 5500, this.random))
        }
        if (this.#withParty() || stopping) return
        this.#face(homeAnchor) // Atelier: town pacing (a kept patch).
        this.session.sit(true)
        const end = Date.now() + between(2 * 60000, 6 * 60000, this.random)
        while (!stopping && !this.#withParty() && Date.now() < end && !this.session.idle && !this.buffOrders.length) {
          this.#chat(0.25)
          if (this.random() < 0.12) this.session.emote(pick([emotes.smile, emotes.think, emotes.music], this.random))
          await this.#pause(between(8000, 15000, this.random))
        }
        if (!this.#withParty()) this.session.sit(false)
        return this.#pause(1500)
      }

      // Atelier: Wanderer: strolls about its own district, now and then visits another district of its city, and rarely
      // takes a sightseeing trip to a neighboring city (Bifrost's pacing: most strolls stay near home, so a town's
      // plaza keeps its crowd and players find the same faces there).
      if (!this.townGoal || (this.position && distance(this.position, this.townGoal) <= 4)) {
        // Rarely visit another Pre-Renewal city for 6-12 minutes so towns still circulate.
        if (!this.worldExplore && townMapSet.has(this.map) && this.random() < 0.01 && now >= this.cityTourEndsAt) {
          const visitMap = pickNeighborCity(this.map, this.random)
          const visitDistricts = districtsFor(visitMap)
          if (visitDistricts.length && planWorldRoute(travelGraph, this.map, visitMap, { maxCost: 8, visibleWarper: this.#visibleWarper() })) {
            const targetDistrict = pick(visitDistricts, this.random)
            this.worldExplore = {
              zone: { map: visitMap, x: targetDistrict.x, y: targetDistrict.y, radius: targetDistrict.radius ?? 14 },
              until: now + between(6 * 60000, 12 * 60000, this.random),
            }
            this.cityTourEndsAt = this.worldExplore.until + between(10 * 60000, 20 * 60000, this.random)
            this.townGoal = undefined
            return this.#pause(1200)
          }
        }
        const occupied = this.#occupiedPlayerPositions()
        const district = this.random() < 0.15 ? pickCityDistrict(this.map, this.position, { occupiedPositions: occupied, random: this.random }) : undefined // Atelier: town pacing (a kept patch).
        if (district) {
          this.cityDistrict = district
          this.townGoal = pickUncrowdedCell(this.walkGrid ?? this.grid, district, district.radius ?? 12, occupied, this.random) ?? district
          if (this.random() < 0.14 && pacerFor(this.map).take(this.plan.name)) {
            this.say(pick(lines.cityExplore, this.random).replace("%s", district.name))
          }
        } else {
          this.townGoal = pickUncrowdedCell(this.walkGrid ?? this.grid, homeAnchor, homeZone.radius ?? 14, occupied, this.random) ?? homeAnchor
        }
        if (this.map === "prontera" && this.random() < 0.15 && now >= this.nextNpcAttemptAt) {
          const healer = findNamedNpc(this.units.values(), { sprites: [npcSprites.healer], namePattern: /healer/i })
          if (healer && distance(this.position, healer.position) <= 6) {
            this.nextNpcAttemptAt = now + 30000
            this.session.talkToNpc(healer.id)
          }
        }
        this.#chat(0.14)
        if (this.random() < 0.12) this.session.emote(pick([emotes.smile, emotes.music, emotes.nod], this.random))
        // Atelier: A wanderer stands about a while before its next stroll.
        return this.#pause(between(8000, 25000, this.random))
      }
      this.#walkToward(this.townGoal)
      return this.#pause(between(2000, 4000, this.random))
    }

    /** A battleground bot: waits in the lobby queue, and in a match fights the other team with its class AI. */
    async #battleTick() {
      const now = Date.now()
      if (!isBattlegroundMap(this.map)) {
        // The lobby: queue for the battleground the roster sent this bot to, and mill about while waiting.
        if (this.leavingSince && now - this.leavingSince > 15000) {
          // The queue never said it let the bot go; it is free again all the same.
          this.leavingSince = 0
          this.queue = "idle"
          this.assignment = undefined
        }
        const stale = this.queue === "applying" && now - this.queueSince > 12000
        if (this.assignment && !this.leavingSince && (this.queue === "idle" || stale) && now >= this.nextQueueAt) {
          this.queue = "applying"
          this.queueSince = now
          this.session.battlegroundJoin(this.assignment)
          return this.#pause(1500)
        }
        if (this.random() < 0.35) this.#walkRandom(this.plan.home ?? this.position, this.plan.home?.radius ?? 6)
        return this.#pause(between(4000, 9000, this.random))
      }

      // In a match.
      if (!this.position || !this.grid) return this.#pause(500)
      if (now < this.castingUntil) return this.#pause(300)
      const here = this.#livePosition(now) ?? this.position
      // Tierra Gorge and Flavius are over when the winning camp's Vintenar appears by each team's respawn point
      // (enablenpc in tierra01.txt and flavius01.txt): talking to it hands out the badges and leaves the field.
      if (hasObjectives(this.map) && !this.busyDialog) {
        const vintenar = [...this.units.values()].find(unit => unit.kind !== 0 && unit.kind !== 5 && /Vintenar/i.test(unit.name ?? "") && unit.position && distance(here, unit.position) <= 12)
        if (vintenar) {
          await this.#pause(between(1500, 5000, this.random))
          if (!stopping && isBattlegroundMap(this.map)) await this.#talkNpc(vintenar.id)
          return this.#pause(1500)
        }
      }
      const playbook = playbookOf(this.job.name) ?? { line: lineOf(this.job.id), reach: 8, picks: "team", retreatAt: 0.3, buffs: [], moves: [] }
      const team = teamPlanFor(this.map, this.camp)
      this.duty = dutyFor(team, this.map, { name: this.plan.name, group: this.plan.group, line: playbook.line })
      this.line = playbook.line
      const objectives = hasObjectives(this.map)
      const melee = this.job.archetype === "melee" || this.job.archetype === "tank"
      const raider = this.duty === "raid"
      // A defender fights what comes at its post and lets the rest of the field be.
      const post = this.duty === "defend" ? dutyPoint(this.map, this.side, this.duty, this.field) : undefined
      // Where the team is going: the other base in KVM, the duty's point in Tierra Gorge and Flavius.
      const goal = !objectives ? this.enemyBase
        : post ?? (this.duty === "hold" && !this.field.flag ? dutyPoint(this.map, this.side, this.duty, this.field)
          : nearestSighting(sightingsFor(this.map, this.side), here, now) ?? dutyPoint(this.map, this.side, this.duty, this.field))
      // A raider runs past the fight in the middle (Tierra Gorge's only open way between the camps leads by the
      // flag) and turns on an enemy in its way only near the other camp, where its defenders stand.
      const raidReach = raider && goal && distance(here, goal) <= 25 ? raiderReach : 0
      const context = this.#combatContext(now, here)
      const sides = {
        camp: this.camp, camps: this.camps, teamHealth: this.teamHealth, teamPositions: this.teamPositions, side: this.side,
        field: this.field, duty: this.duty, reach: raider ? raidReach : post ? defenderReach : Infinity, around: post,
      }
      const seen = battleView(context, sides)
      if (this.side) noteSightings(sightingsFor(this.map, this.side), seen, now)
      // The team's called target (or the bot's own pick, for a front line or an assassin); with no enemy player in
      // reach, the other camp's object (Tierra Gorge, Flavius).
      const focusId = teamFocus(team, seen, {
        now, picks: this.independentFocus ? "own" : playbook.picks, prey: playbook.prey, melee, dangers: this.dangers, range: raider ? raidReach : 14, previous: this.focus,
      }) ?? objectiveFocus(seen, { map: this.map, side: this.side, state: this.field })
      if (focusId !== this.focus?.id) this.focus = focusId === undefined ? undefined : { id: focusId, until: now + between(3000, 6000, this.random) }
      // The team's shape and this bot's spot in it. A raider has none: it slips past on its own; nor has a defender
      // away from its post, which walks back to it rather than keep step with the main body. Kiting and backing off
      // lean towards its own rows (`rear`), never into the other team.
      // Raiders, defenders and the main body each form up among themselves; a player's duty is unknown, and a
      // player is taken for one of the main body.
      const party = duty => (duty === "raid" || duty === "defend" ? duty : "body")
      const shape = teamShape(seen, playbook.line, { with: member => party(team.duties.get(member.name)) === party(this.duty) })
      const advancing = !shape.enemy && marchIndependently(this.march, { front: shape.front, goal, now, patience: this.marchPatience })
      const spot = raider || advancing || (post && distance(here, post) > defenderReach) ? undefined
        : battleSpot({ line: playbook.line, reach: playbook.reach, front: shape.front, enemy: shape.enemy, goal, self: here, home: this.ownBase, slot: shape.slot, slots: shape.slots })
      const rear = battleSpot({ line: "back", reach: 10, front: shape.front, enemy: shape.enemy, goal, self: here, home: this.ownBase }) ?? this.ownBase
      this.spot = spot
      const view = { ...battleView(context, { ...sides, focus: focusId, spares: playbook.spares }), anchor: spot ?? rear }
      const enemies = [...view.units.values()].filter(unit => unit.player && !unit.dead && unit.position)
      const within = cells => enemies.filter(unit => distance(here, unit.position) <= cells)
      // A cast that lasts longer than this would likely be cut off, so the bot holds it (combat.mjs castWouldBreak).
      view.castWindowMs = castWindowMs(view, { now, lastHitAt: this.lastHitAt })
      view.castTimes = this.castTimes
      const exposed = view.castWindowMs < Infinity
      // Only the spells that hurt hard are stepped out of or kept clear of; Quagmire and the like are walked through.
      const hard = { soft: false }

      // A potion first.
      const survival = decideSurvival(view)
      if (survival) {
        this.#executeAction(survival, now)
        return this.#pause(300)
      }
      // Out of the other team's Storm Gust, Meteor Storm, LoV or Grand Cross BEFORE retreating or waiting on heals
      // so hurt bots never stand inside an active AoE while waiting at their healer.
      if (dangerAt(this.dangers, here, now, 0, hard)) {
        const safe = escapeCell(this.grid, here, this.dangers, now, { towards: rear })
        if (safe) {
          this.#executeAction({ type: "move", x: safe.x, y: safe.y }, now)
          return this.#pause(between(320, 520, this.random))
        }
      }
      // Hurt: back off to the team's healer (a healer to the rear of its team) until healed, then go back in. A
      // fall-back that gets nowhere, or takes longer than 14 seconds, is given up for a while. Once beside the
      // healer, spread off the healer's tile and keep fighting or kiting enemies in reach instead of standing
      // frozen as a punching bag.
      const health = this.maxHp > 0 ? this.hp / this.maxHp : 1
      this.backingOff = !raider && retreating(this.backingOff, health, playbook.retreatAt, this.map)
      const refuge = this.backingOff && now >= this.fallBackAfter ? refugeFor(view, playbook.line, rear) : undefined
      if (refuge) {
        if (!this.fallingBack) this.fallingBack = { at: now, from: here, since: now }
        else if ((now - this.fallingBack.at > 4000 && distance(this.fallingBack.from, here) < 2 && distance(here, refuge) > 2) || now - this.fallingBack.since > 14000) {
          this.fallingBack = undefined
          this.fallBackAfter = now + 15000
        } else if (now - this.fallingBack.at > 4000) this.fallingBack = { ...this.fallingBack, at: now, from: here }
        if (this.fallingBack) {
          if (distance(here, refuge) > 2.5) {
            this.#walkToward(refuge)
            return this.#pause(between(400, 650, this.random))
          }
          // Already near the healer: unstack if sharing a cell, heal if healer, or kite/counterattack threats in reach.
          const spread = unstackCell(this.grid, here, view, this.dangers, now, { towards: rear })
          if (spread) {
            this.#executeAction({ type: "move", x: spread.x, y: spread.y }, now)
            return this.#pause(between(350, 550, this.random))
          }
          const nearThreat = within(playbook.line === "front" ? 2.5 : 4)
          if (playbook.line !== "front" && nearThreat.length) {
            const away = kiteCell(this.grid, here, nearThreat, { anchor: rear, desired: playbook.reach })
            if (away) {
              this.#executeAction({ type: "move", x: away.x, y: away.y }, now)
              return this.#pause(between(350, 550, this.random))
            }
          }
          const defensive = playbook.healsFirst
            ? decideAction(view)
            : (battleMove(view, playbook, { focus: focusId, team, lastMoves: this.lastMoves })
              ?? (nearThreat.length ? decideAction(view) : undefined))
          if (defensive && defensive.type !== "move") {
            this.#executeAction(defensive, now)
            if (defensive.type === "useSkill" || defensive.type === "useSkillAt") this.lastMoves.set(defensive.skill, now)
          }
          return this.#pause(between(450, 750, this.random))
        }
      } else {
        this.fallingBack = undefined
      }
      // After a death or at the start: gather with the respawn wave and put the buffs up before going in, unless
      // an enemy is already on it.
      const tactics = { focus: focusId, team, lastMoves: this.lastMoves }
      if (now < this.regroupUntil && !within(10).length) {
        // Devotion too, on the casters and healers gathering with it: once the enemy is on a Crusader, its
        // three-second cast is cut off.
        const buff = nextBuff(view, playbook, { lastMoves: this.lastMoves })
          ?? battleMove(view, { moves: playbook.moves.filter(move => move.on === "guard") }, tactics)
        if (buff) {
          this.#executeAction(buff, now)
          this.lastMoves.set(buff.skill, now)
          if (buff.guards) team.guarded.set(buff.targetId, now + buff.statusMs)
          return this.#pause(between(600, 900, this.random))
        }
        const wave = [...(view.party?.members.values() ?? [])].filter(member => (member.x || member.y) && !member.dead && distance(here, member) <= 6).length
        if (wave < 2) return this.#pause(between(700, 1100, this.random))
        this.regroupUntil = 0
      }
      // A caster, archer or healer that an enemy reaches steps back towards its rows (a priest first puts down
      // Safety Wall), instead of standing in melee range.
      if (playbook.line !== "front" && within(2.5).length) {
        const wall = battleMove(view, { moves: playbook.moves.filter(move => move.if === "pressed") }, tactics)
        const away = wall ? undefined : kiteCell(this.grid, here, within(4), { anchor: rear, desired: playbook.reach })
        if (wall || away) {
          this.#executeAction(wall ?? { type: "move", x: away.x, y: away.y }, now)
          if (wall) this.lastMoves.set(wall.skill, now)
          return this.#pause(between(400, 650, this.random))
        }
      }

      // A healer's heals and resurrections, then the job's buffs, openers and combos on players, then the class AI.
      const fighting = within(14).length > 0
      const action = (playbook.healsFirst ? decideAction(view) : undefined)
        ?? nextBuff(view, playbook, { fighting, lastMoves: this.lastMoves })
        ?? battleMove(view, playbook, tactics)
        ?? (playbook.healsFirst ? undefined : decideAction(view))
      // The class AI walks after its target; it does not follow it into an enemy's area spell, on its own feet or
      // by the walk the server makes to reach a melee target, and a caster, archer or healer does not walk up to
      // the enemy at all: its row keeps it back.
      const target = action?.targetId !== undefined ? view.units.get(action.targetId) : undefined
      const intoDanger = (action?.type === "move" && dangerAt(this.dangers, action, now, 0, hard))
        || (melee && target?.player && target.position && distance(here, target.position) > 2 && dangerAt(this.dangers, target.position, now, 0, hard))
      // Under attack or in an enemy archer's shot, it steps back towards its rows instead (below).
      const strays = playbook.line !== "front" && (
        (action?.type === "move" && (exposed || enemies.some(unit => distance(action, unit.position) < 4)))
        || (action?.type === "attack" && target?.player && target.position && distance(here, target.position) > (this.job.archetype === "ranged" ? 9 : 2)))
      if (action && !intoDanger && !strays) {
        this.#executeAction(action, now)
        if (action.type === "useSkill" || action.type === "useSkillAt") this.lastMoves.set(action.skill, now)
        if (action.opens) noteOpened(team, action.targetId, now)
        if (action.guards) team.guarded.set(action.targetId, now + action.statusMs)
        if (action.area) noteArea(team, { skill: action.skill, x: action.x, y: action.y, now, castMs: 5000 })
        return this.#pause(action.type === "useItem" ? 300 : between(420, 720, this.random))
      }
      // When fighting, never stay stacked on the exact same tile as a teammate (one Storm Gust or Bowling Bash hits
      // everyone on the cell).
      if (fighting) {
        const spread = unstackCell(this.grid, here, view, this.dangers, now, { towards: playbook.line === "front" ? (target?.position ?? goal) : rear })
        if (spread) {
          this.#executeAction({ type: "move", x: spread.x, y: spread.y }, now)
          return this.#pause(between(350, 580, this.random))
        }
      }
      // When the chosen move or melee target sat inside a hostile AoE, switch to a safe enemy or flank around the
      // hazard instead of pausing motionless in place.
      if (intoDanger) {
        const safeEnemy = nearestEnemy(view, raider ? raiderReach : 16, { dangers: this.dangers, now, avoidDanger: true })
        const flank = safeEnemy?.position ?? flankCell(this.grid, here, target?.position ?? goal, this.dangers, now, { towards: rear })
        if (flank && distance(here, flank) > 1.5) this.#walkToward(flank)
        return this.#pause(between(380, 620, this.random))
      }
      // Nothing to cast or hit from here: take its place. The front row closes in on the nearest enemy, or walks on
      // to the team's goal a few cells to the side so the team does not walk in one file; the other rows take their
      // spot in the formation behind it. In Tierra Gorge and Flavius only an enemy close by turns a bot aside (a
      // raider, only one in its way; a defender, only one at its post): the battle is won at the camp, not by
      // chasing players across the field.
      const enemy = nearestEnemy(view, raider ? raiderReach : objectives ? 18 : 30, { dangers: this.dangers, now, avoidDanger: melee })
        ?? nearestEnemy(view, raider ? raiderReach : objectives ? 18 : 30)
      if (playbook.line !== "front" && (spot || exposed || within(4).length)) {
        // Under attack or in an archer's shot with nothing to cast that a hit would not cut off: actively kite
        // towards its rows and away from the enemy first, even when `spot` is undefined or already nearby.
        const threats = within(12)
        const cell = (exposed || within(4).length) && threats.length
          ? kiteCell(this.grid, here, threats, { anchor: rear, desired: playbook.reach }) ?? openCellNear(this.grid, rear, this.dangers, now)
          : spot ? openCellNear(this.grid, spot, this.dangers, now) : undefined
        if (cell && distance(here, cell) > 1.5) this.#walkToward(cell)
        return this.#pause(between(450, 800, this.random))
      }
      // A front line on the march waits for its casters and healers when they fall more than 10 cells behind, so
      // the team arrives together rather than one tank at a time (8 seconds at most, for a row that is stuck).
      const marching = !enemy && playbook.line === "front" && (this.duty === "attack" || this.duty === "hold")
      if (marching && shape.rows > 10) {
        this.waitingSince ||= now
        if (now - this.waitingSince < this.marchPatience) return this.#pause(between(700, 1100, this.random))
      } else {
        this.waitingSince = 0
      }
      const to = enemy?.position ?? goal
      if (to) {
        const spread = enemy ? to : { x: to.x + this.lane, y: to.y - this.lane }
        const cell = isWalkable(this.grid, spread.x, spread.y) && !dangerAt(this.dangers, spread, now, 0, hard) ? spread : to
        if (distance(here, cell) > 2) this.#walkToward(cell)
        else if (enemy && distance(here, enemy.position) <= 2 && !dangerAt(this.dangers, enemy.position, now, 0, hard)) {
          // Never stand idle within melee range of an enemy: keep pressure up with an attack.
          this.#executeAction({ type: "attack", targetId: enemy.id }, now)
        }
      }
      return this.#pause(between(700, 1200, this.random))
    }

    stop() {
      this.#wake()
      this.session.close()
    }

    async live() {
      await this.#pause(between(1000, 5000, this.random))
      while (!stopping) {
        try {
          if (this.session.idle) {
            await this.#pause(between(12000, 22000, this.random))
            if (!stopping) await this.signIn({ quiet: roster.length > 16 })
            continue
          }
          if(this.worldTrade){
            if(Date.now()-this.worldTrade.at>30000){this.session.tradeCancel();this.worldTrade=undefined}
            else {await this.#pause(500);continue}
          }
          if (telemetry && activeHunt && (this.errand?.kind === "mvp" || this.errand?.kind === "member")) this.#sample(Date.now())
          if (this.plan.role === "battleground") {
            if (this.dead) {
              // Back on the feet at the team's base; KVM has already counted the loss.
              await this.#pause(between(2500, 5000, this.random))
              if (stopping) break
              this.session.respawn()
              await this.until(event => event.type === "changeMap" || event.type === "map" || event.type === "revive", "a respawn", 10000).catch(() => {})
              continue
            }
            await this.#battleTick()
          } else if (this.guildOrder && this.guildId) {
            await this.#guildTick()
          } else if (this.#withParty()) {
            const settings = this.companion?.settings
            const now = Date.now()
            const owner = this.#partyLeader()
            const recovery = settings && companionRecovery(this.#combatContext(now, this.position), {
              settings, owner, besideOwner: Boolean(owner && normalizeMapName(owner.map) === this.map),
              resting: this.worldResting, castingUntil: this.castingUntil,
            })
            if (recovery?.type === "wait") {
              await this.#pause(250)
            } else if (recovery?.type === "rest") {
              this.worldResting = true
              if (!this.sitting) this.session.sit(true)
              await this.#pause(900)
            } else if (recovery) {
              this.worldResting = true
              this.#executeAction(recovery, now)
              await this.#pause(450)
            } else {
              this.worldResting = false
              if (this.sitting && !this.dead && settings && this.partyOrder !== "sit") {
                this.session.sit(false)
                await this.#pause(250)
              } else if (settings?.movement === "roam" && !this.dead) await this.#roamTick()
              else await this.#partyTick()
            }
          } else {
            // Periodically prune timed maps so long 1,000-bot sessions stay flat in memory.
            const loopNow = Date.now()
            if (loopNow - this.lastPruneAt > 60000) {
              this.lastPruneAt = loopNow
              pruneTimedMap(this.lootAttempts, loopNow, v => v?.after ?? 0)
              pruneTimedMap(this.failedResTargets, loopNow, v => v ?? 0)
              pruneTimedMap(this.dangers, loopNow, v => v?.until ?? 0)
            }
            // In a hunting / event party of bots a fallen bot waits for its healer, as in a player's party (#partyTick).
            const inParty = this.errand?.kind === "member" || ["mvp", "biolab", "hocus", "branch"].includes(this.errand?.kind) || (this.errand?.kind === "party" && this.errand.stage === "hunt")
            if (this.dead && !inParty) {
              await this.#pause(4000)
              if (stopping) break
              this.session.respawn()
              await this.until(event => event.type === "changeMap" || event.type === "map", "the save point", 10000).catch(() => {})
              continue
            }
            await this.#soloTick()
          }
        } catch (error) {
          if (!stopping) log(`${this.plan.name}: ${error.message}`)
          await this.#pause(5000)
        }
      }
    }
  }

  // A host that stops during a match takes its battleground bots out of it, which rAthena counts as deserting:
  // ten minutes outside every queue. The bots did not choose to leave, so before they sign in again their two
  // queue penalties are lifted: SC_ENTRY_QUEUE_APPLY_DELAY (704) and SC_ENTRY_QUEUE_NOTIFY_ADMISSION_TIME_OUT
  // (705), declared one after the other in rAthena's status.hpp.
  if (battleground && roster.length) {
    const users = roster.map(plan => quote(plan.username)).join(", ")
    database(`DELETE s FROM sc_data s JOIN login l ON l.account_id = s.account_id WHERE l.userid IN (${users}) AND s.type IN (704, 705);`, root)
  }

  // Battleground bots take turns. Every few seconds each queue is sent the bots it wants (battle.mjs queueWants:
  // one short of a match while it waits for a player, then enough to fill both teams once a match is on), chosen
  // by their part in a team and by who played longest ago (chooseForQueue). A line that waits a long time for a
  // player lets one bot go now and then, so the faces in the queue and the lobby keep changing.
  const rotateAfterMs = 6 * 60000
  const rotatedAt = new Map()
  const fillQueues = () => {
    if (stopping) return
    const now = Date.now()
    const online = bots.filter(bot => bot.map && !bot.session.idle)
    const ours = new Set(online.map(bot => bot.accountId))
    for (const queue of battlegroundQueues) {
      const playing = online.filter(bot => queue.maps.includes(bot.map))
      const lined = online.filter(bot => bot.assignment === queue.name && !queue.maps.includes(bot.map))
      const players = new Set()
      for (const bot of playing) {
        for (const [id, camp] of bot.camps) if (camp && !ours.has(id)) players.add(id)
      }
      const wants = queueWants(queue, { playing: playing.length, lined: lined.length, players: players.size })
      if (wants > 0) {
        const free = online.filter(bot => !isBattlegroundMap(bot.map) && !bot.assignment && bot.queue === "idle"
          && !bot.leavingSince && now >= bot.nextQueueAt)
        const picked = chooseForQueue(free.map(bot => ({ bot, group: bot.plan.group, playedAt: bot.playedAt })), wants)
        for (const { bot } of picked) bot.assignment = queue.name
        continue
      }
      if (playing.length || now - (rotatedAt.get(queue.name) ?? 0) < 90000) continue
      const longest = lined.filter(bot => bot.queue === "waiting" && now - bot.queueSince > rotateAfterMs)
        .sort((a, b) => a.queueSince - b.queueSince)[0]
      if (longest) {
        rotatedAt.set(queue.name, now)
        longest.leavingSince = now
        longest.session.battlegroundLeave(queue.name)
      }
    }
  }
  const queueTimer = battleground ? setInterval(fillQueues, 3000) : undefined

  // Concurrent staggered login waves: smoothly brings up to 1,000 bots online across Rune-Midgarts
  // without overwhelming MariaDB or rAthena's login/char handshake.
  const worldWorker = !battleground ? await createWorldWorker({root,bots,log,onTopology:updateTopology}) : undefined
  if (worldWorker && !customRoster) import("../addons/atelier/server/society/index.mjs").then(society => society.start({ bots, humanMaps, names, root, log, travelGraph, admin: () => ({ llm: llmConfig.enabled, warper: warperConfig }) })).catch(error => { if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== new URL("../addons/atelier/server/society/index.mjs", import.meta.url).href) log(`Town talk did not start: ${error?.message ?? error}`) }) // Atelier: Town talk (spec 01) wraps each bot's say, and Being understood (spec 02) answers questions; it gets his live travel graph and a getter for his AI and Warper settings, which he reassigns every few seconds; off without a world worker or with a custom roster.
  const quiet = roster.length > 16
  const { concurrency, staggerMs, reportEvery } = loginWaveTuning(roster.length)
  let nextIndex = 0
  let failed = 0
  let nextReport = reportEvery

  const worker = async slot => {
    await sleep(slot * staggerMs)
    while (!stopping) {
      const idx = nextIndex++
      if (idx >= roster.length) break
      const plan = roster[idx]
      const bot = new Bot(plan)
      try {
        await bot.signIn({ quiet })
        bots.push(bot)
        population.add(bot)
        bot.live()
        if (quiet && bots.length >= nextReport) {
          log(`${bots.length} / ${roster.length} bots online…`)
          nextReport += reportEvery
        }
      } catch (error) {
        failed++
        if (failed <= 10 || !quiet) log(`${plan.name} could not join: ${error.message}`)
        bot.session.close()
      }
      await sleep(staggerMs)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, roster.length) }, (_, i) => worker(i)))
  const guildTimer = guilds && setInterval(() => {
    try { guilds.tick() } catch (error) { log("Bot guilds: " + error.message) }
  }, 2500)
  const mapsPopulated = new Set(bots.map(b => b.map).filter(Boolean)).size
  log(`${bots.length} of ${roster.length} bots are playing across ${mapsPopulated} map${mapsPopulated === 1 ? "" : "s"}${failed ? ` (${failed} failed)` : ""}.`)

  /**
   * Sends a squad of signed-in bots after the MVPs of `campaign` (bots/mvps.mjs planCampaign): `leader` and
   * `members` are bot names, and the promise resolves with the result of each hunt once the campaign ends.
   */
  const startMvpHunt = async ({ leader: leaderName, members: memberNames, campaign, name = "MVP Hunters" }) => {
    const leader = bots.find(bot => bot.plan.name === leaderName)
    const members = memberNames.map(member => bots.find(bot => bot.plan.name === member)).filter(Boolean)
    if (!leader) throw new Error(`${leaderName} is not signed in.`)
    // A party the characters kept from an earlier run is left first; rAthena keeps parties between sign-ins.
    for (const bot of [leader, ...members]) if (bot.party) bot.session.partyLeave()
    await sleep(1500)
    const now = Date.now()
    leader.route = undefined
    for (const bot of members) {
      bot.errand = { kind: "member", party: name, leader, since: now }
      bot.invitedTo = name
      bot.route = undefined
      if (bot.sitting) bot.session.sit(false)
    }
    trace("squad.formed", "squad", { members: [leader, ...members].map(bot => ({ name: bot.plan.name, job: bot.plan.job, level: levelOf(bot.plan) })) })
    return new Promise(resolve => {
      leader.errand = { kind: "mvp", since: now, stage: "assemble", stageAt: now, name, members, campaign, index: -1, results: [], done: resolve }
    })
  }

  return {
    bots,
    startMvpHunt,
    stop() {
      const flushed = worldWorker?.stop().catch(error => log(error.message))
      stopping = true
      clearInterval(guildTimer)
      clearInterval(queueTimer)
      clearInterval(llmTimer)
      clearInterval(humanMapsTimer)
      for (const bot of bots) bot.stop()
      return flushed
    },
  }
}
