// Builds the English locale data the Bifrost client reads: clear, correct English for every piece of
// built-in game text, drawn from rAthena's databases and from the English parts of the installed client.
//
//   node server/locale/build.mjs --assets <game dir> --rathena <dir with db/pre-re and conf> --out <dir>
//
// Without --rathena the data is copied out of the running game container (see rathena-data.mjs). All files
// are UTF-8 JSON. Every string is ASCII English, except the fields named in audit.mjs (`resourceKeys`),
// which hold paths of Korean-named files inside the game data. The build fails if `findNonEnglish` finds
// anything else.
//
// Output files (schemas):
//   manifest.json      { version, generatedAt, inputs, counts, coverage, files }  (written last; absent means the build failed)
//                      `inputs` is the digest localeIsCurrent() compares to decide whether a rebuild is needed.
//   skills.json        { "<skill id>": { id, aegis, name, maxLevel, kind: "passive"|"offensive"|"supportive",
//                          target: "passive"|"attack"|"ground"|"self"|"support"|"trap", description: string[],
//                          icon: "유저인터페이스/item/<aegis>.bmp" | null } }       icon is relative to data/texture/
//                      description is the English client text when the client has some, then generated lines
//                      (Max Level, Range, SP Cost, Cast Time, Requires ...). "" separates the two parts.
//   skilltree.json     { "<job id>": { id, key, name, skills: [{ id, aegis, maxLevel, requires: [{id, aegis, level}],
//                          baseLevel?, jobLevel?, inheritedFrom?: <rAthena job key>, slot?: <client tree slot> }] } }
//                      Inheritance is already applied: every list holds all skills the job can learn.
//   items/index.json   { version, chunkSize: 1000, count, chunks: { "<n>": itemCount } }
//   items/<n>.json     { "<item id>": { id, aegis, name, category, type, subType, locations: string[], weight, atk, matk,
//                          def, range, slots, weaponLevel, requiredLevel, price, sell, description: string[],
//                          icon, collection, sprite, resource, armorLevel?, illustration? } }
//                      n = floor(id / 1000). icon / collection are relative to data/texture/ ("유저인터페이스/item/…bmp"),
//                      sprite is relative to data/sprite/ without extension, resource is the bare file name stem.
//                      Any of icon/collection/sprite is null when the client has no such file.
//   messages.json      { table: string[], server: {"<id>": text} }  English client messages indexed by msgstringtable id;
//                      `server` has the ids that rAthena sends and that take priority (see server-messages.mjs)
//   rathena.json       { map: {"<n>": text}, char: {...}, login: {...}, web: {...} }  rAthena server messages
//   jobs.json          { "<job id>": { id, name, key, race: "human"|"doram", bodySprite: {male, female},
//                          headFolder: {male, female}, equipmentSprite: {male: {weapon, shield, robe}, female} } }
//                      paths relative to data/sprite/ without extension; null if absent
//   appearance.json    { hairStyles: { human|doram: { male: number[], female: number[] } },
//                        equipment: { weapons, weaponBase, shields, numberedShield, accessories, accessoryFolder, robes, robeFolder,
//                                     garmentLayers?: { sizes, borrows, under },  garment over or under the body (garment-layers.mjs)
//                                     layerPriority?: { defaults, items } } }  how far in front each headgear is drawn (layer-priority.mjs)
//                      the sprite names behind the view ids the server sends for what a character wears (equipment.mjs)
//   entities.json      { "<view id>": { kind: "player"|"npc"|"monster"|"homunculus"|"mercenary", sprite, name?, spriteFemale?,
//                      level?, hp? } }  a monster's level and full health come from the server's database
//                      sprite is relative to data/sprite/ without extension (null when the client lacks the file)
//   maps.json          { "<map name>": "English display name" }
//   quests.json        { "<quest id>": { title, summary: string[], objectives: [{type, name, count, text, ...}], brief?, timeLimit? } }
//   sound.json         { music: { "<map name>": "bgm/<n>.mp3" }, title: "bgm/01.mp3" | null }  the track each map plays
//                      (music.mjs), only tracks the installation has; paths as the web server serves them
//   skillfx.json       { "<skill id>": { sound?, hit?, target?, self?, ground?, floor?, cast?, element? } }  the effect
//                      and sound files the game has for a skill, found by name (skillfx.mjs); effects are relative to
//                      data/texture/effect/ and sounds to data/wav/, both without extension
//   server.json        { storages: number }  how many storages an account has on this server (1: only the Kafra's)
//   warps.json         { "<map name>": [[x, y, "<map it leads to>"], ...] }  every map's warp portals, from the game
//                      server's warp scripts (warps.mjs); empty for a server whose scripts were not copied
//   worldmap.json      { image, fields: [{ map, box: [x1, y1, x2, y2], levels }], dungeons: [{ box, levels, maps: [{ map,
//                      levels }] }] }  where each map lies on the World Map picture (worldmap.mjs); absent when the
//                      install lacks the client's worldviewdata tables
//   leveling.json      { monsters: { "<id>": { name, level, hp, baseExp, jobExp, element, elementLevel, race, size,
//                      aggressive } }, spots: [{ map, kind, monsters: [[id, count]], route: [{ by, to }]] }  where to
//                      level, from the server's Pre-Renewal spawn scripts and mob_db (leveling.mjs); empty when the
//                      spawn scripts were not copied
//   status.json        { "<EFST id>": { id, key, name, description: string[], skill?, icon? } }  icon is the status's
//                      picture relative to data/texture/ ("effect/<name>.tga"), for the statuses the client shows one for
import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { LuaTable, SymbolTable, decoders, loadLua, toJS } from "../lua/index.mjs"
import { auditFiles, findNonEnglish, scrubNonEnglish } from "./audit.mjs"
import { buildEquipment } from "./equipment.mjs"
import { loadLeveling } from "./leveling.mjs"
import { buildAppearance, buildEntities, buildJobs, readEntityNames } from "./jobs.mjs"
import { buildItems, itemNameIndex, loadItemDatabase, readIdTable, readItemInfo, readItemNames } from "./items.mjs"
import { buildMaps, readInstanceNames, readMapInfo } from "./maps.mjs"
import { readMessageTable, readServerMessages } from "./messages.mjs"
import { buildSound } from "./music.mjs"
import { buildSkillEffects } from "./skillfx.mjs"
import { buildQuests, readQuestInfo, untranslated } from "./quests.mjs"
import { sentMessageIds, serverMessages as sentMessages } from "./server-messages.mjs"
import { buildSkillTreeJson, buildSkills, parseSkillDescriptions, resolveSkillTree, skillDisplayName } from "./skills.mjs"
import { attachClassicIcons, attachStatusIcons, buildStatus, readKoreanSkillNames, readStatusIcons, readStatusIds } from "./status.mjs"
import { fetchRathenaData } from "./rathena-data.mjs"
import { plainText, readDatabase } from "./util.mjs"
import { buildWarps } from "./warps.mjs"
import { readGarmentLayers } from "./garment-layers.mjs"
import { readLayerPriority } from "./layer-priority.mjs"
import { buildWorldMap } from "./worldmap.mjs"
const patches = await import(new URL("../../addons/look-patches/server/locale.mjs", import.meta.url).href).catch(error => { if (error?.code === "ERR_MODULE_NOT_FOUND" && error.url === new URL("../../addons/look-patches/server/locale.mjs", import.meta.url).href) return undefined; throw error }) // Atelier: the look patches add to the tables only through this (addons/look-patches/server/locale.mjs); without their folder, his tables. A fault in them stops the build, as any broken import does.

export const localeVersion = 17

const localeCodeDirs = [path.dirname(fileURLToPath(import.meta.url)), path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "lua")]
await import(new URL("../../addons/atelier/server/upstream.mjs", import.meta.url).href).then(module => module.hooks?.localeDir && localeCodeDirs.push(module.hooks.localeDir), error => { if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== new URL("../../addons/atelier/server/upstream.mjs", import.meta.url).href) console.warn(`Atelier: off (${error?.message ?? error})`) }) // Atelier: its item text (addons/atelier/server/locale/) is fingerprinted too, so a change to it, or removing the fork, builds the English tables again.

async function describeFile(file) {
  try {
    const info = await stat(file)
    return `${file}:${info.size}:${Math.trunc(info.mtimeMs)}`
  } catch {
    return `${file}:missing`
  }
}

/**
 * A short digest of everything the locale is built from: the rAthena copy (its image marker, or the
 * database files' sizes and dates), the client archives and the loose files that are read, DATA.INI, and
 * the builder's own source. It only looks at file sizes and dates, so it is cheap.
 */
export async function inputFingerprint({ assets, rathenaDir }) {
  const parts = [`locale-${localeVersion}`]
  for (const directory of localeCodeDirs) {
    for (const name of (await readdir(directory)).filter(entry => entry.endsWith(".mjs")).sort()) parts.push(await describeFile(path.join(directory, name)))
  }
  const marker = await readFile(path.join(rathenaDir, ".image"), "utf8").catch(() => null)
  if (marker !== null) parts.push(`image:${marker.trim()}`)
  else {
    for (const name of ["skill_db.yml", "skill_tree.yml", "item_db_usable.yml", "item_db_equip.yml", "item_db_etc.yml", "mob_db.yml", "quest_db.yml", "status.yml"]) {
      parts.push(await describeFile(path.join(rathenaDir, "db", "pre-re", name)))
    }
    parts.push(await describeFile(path.join(rathenaDir, "db", "import", "item_db.yml")))
  }
  for (const archive of assets.archives ?? []) parts.push(await describeFile(archive.path))
  parts.push(...(await patches?.patchFingerprint(assets) ?? [])) // Atelier: a new look patch builds the tables again.
  if (assets.root) {
    const top = await readdir(assets.root).catch(() => [])
    const find = (directory, name) => directory.find(entry => entry.toLowerCase() === name)
    const ini = find(top, "data.ini")
    if (ini) parts.push(await describeFile(path.join(assets.root, ini)))
    // English tables live in SystemEN (patch packs) or System (official English clients such as iRO).
    for (const folderName of ["systemen", "system"]) {
      const folder = find(top, folderName)
      if (!folder) continue
      const names = await readdir(path.join(assets.root, folder)).catch(() => [])
      for (const wanted of ["mapinfo_true.lub", "mapinfo.lub", "ongoingquests.lub", "ongoingquestinfolist_true.lub", "iteminfo.lua", "iteminfo.lub"]) {
        const entry = find(names, wanted)
        if (entry) parts.push(await describeFile(path.join(assets.root, folder, entry)))
      }
      const nested = find(names, "luafiles514")
      if (nested) {
        const inner = await readdir(path.join(assets.root, folder, nested)).catch(() => [])
        const entry = find(inner, "iteminfo.lua")
        if (entry) parts.push(await describeFile(path.join(assets.root, folder, nested, entry)))
      }
    }
  }
  return createHash("sha256").update(parts.join("\n")).digest("hex")
}

/**
 * True when `outDir` holds a finished locale (manifest.json present, same version, every listed file there)
 * that was built from the same inputs. Cheap: nothing is rebuilt and no archive is read.
 */
export async function localeIsCurrent({ assets, rathenaDir, outDir }) {
  try {
    const manifest = JSON.parse(await readFile(path.join(outDir, "manifest.json"), "utf8"))
    if (manifest.version !== localeVersion || typeof manifest.inputs !== "string" || !Array.isArray(manifest.files)) return false
    if (manifest.inputs !== (await inputFingerprint({ assets, rathenaDir }))) return false
    for (const file of manifest.files) await stat(path.join(outDir, file))
    return true
  } catch {
    return false
  }
}
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
export const defaultOutDir = path.join(repoRoot, ".bifrost", "locale", "en")

const itemChunkSize = 1000

// "1 item", "9 items": the count a player reads in a build warning.
const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`

export class LocaleBuildError extends Error {
  constructor(message, offenders = []) {
    super(message)
    this.name = "LocaleBuildError"
    this.offenders = offenders
  }
}

async function tryRead(assets, name) {
  try {
    return await assets.read(name)
  } catch {
    return undefined
  }
}

// Where an install keeps its English item and quest tables, the first one found wins: an English data folder
// (systemen/) first, then the client's own system/ folder, which is English in iRO's client.
// server/test/untranslated.test.mjs reads the same files.
export const itemInfoFiles = ["systemen/luafiles514/iteminfo.lua", "systemen/iteminfo.lua", "system/iteminfo.lub", "system/iteminfo_pro.lub"]
export const questInfoFiles = ["systemen/ongoingquests.lub", "systemen/ongoingquestinfolist_true.lub", "system/ongoingquestinfolist_true_en.lub", "system/ongoingquestinfolist_true.lub", "system/ongoingquests.lub"]

async function readFirst(assets, names) {
  for (const name of names) {
    const bytes = await tryRead(assets, name)
    if (bytes) return { name, bytes }
  }
  return undefined
}

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(value))
}

/** Skill tree grid positions (job id -> aegis -> slot) from the client's SkillTreeView script. */
async function readTreeSlots(assets) {
  const prefix = "data/luafiles514/lua files/"
  const identity = await tryRead(assets, `${prefix}datainfo/jobidentity.lub`)
  const view = await tryRead(assets, `${prefix}skillinfoz/skilltreeview.lub`)
  const slots = new Map()
  if (!identity || !view) return slots
  const globals = new LuaTable()
  loadLua(identity, { globals, decode: decoders.cp949 })
  globals.set("JOBID", globals.get("JTtbl"))
  loadLua(view, { globals, decode: decoders.cp949, onMissingGlobal: name => (name === "SKID" ? new SymbolTable() : undefined) })
  const table = toJS(globals.get("SKILL_TREEVIEW_FOR_JOB")) ?? {}
  for (const [jobId, entries] of Object.entries(table)) {
    if (typeof entries !== "object" || !entries) continue
    const bySkill = new Map()
    for (const [slot, aegis] of Object.entries(entries)) if (typeof aegis === "string") bySkill.set(aegis, Number(slot))
    slots.set(Number(jobId), bySkill)
  }
  return slots
}

/**
 * Builds the locale into `outDir` and resolves to the manifest.
 * @param {object} options
 * @param {{ read(name: string): Promise<Buffer|undefined>, names(): Iterable<string> }} options.assets  an opened game install (server/assets.mjs)
 * @param {string} options.rathenaDir  folder with db/pre-re/*.yml and conf/ (see rathena-data.mjs)
 * @param {string} options.outDir  where to write the JSON files
 * @param {(message: string) => void} [options.log]
 * @param {(message: string, detail: string) => void} [options.warn] text the install lacks, which the build worked
 *   around (an item, quest or message without English, text taken out): `message` is the one line a player reads,
 *   `detail` the ids and the file to change, which the host keeps for the developer in .bifrost/error.log
 */
export async function buildLocale({ assets, rathenaDir, outDir, log = () => {}, warn = (message, detail) => log(`${message}\n${detail}`), requiredMessageIds = sentMessageIds }) {
  if (!assets || !rathenaDir || !outDir) throw new Error("buildLocale needs assets, rathenaDir and outDir.")
  await mkdir(outDir, { recursive: true })
  // A manifest from an earlier run must not vouch for a build that has not finished.
  await rm(path.join(outDir, "manifest.json"), { force: true })
  const inputs = await inputFingerprint({ assets, rathenaDir })

  const known = new Set(assets.names())
  const catalog = { hasAsset: name => known.has(name.toLowerCase()) }
  log(`Client data: ${known.size} files`)

  // --- rAthena databases -----------------------------------------------------------------------
  const [skillDb, skillTreeDb, itemEntries, mobDb, questDb, statusDb] = await Promise.all([
    readDatabase(rathenaDir, "skill_db.yml"),
    readDatabase(rathenaDir, "skill_tree.yml"),
    loadItemDatabase(rathenaDir),
    readDatabase(rathenaDir, "mob_db.yml"),
    readDatabase(rathenaDir, "quest_db.yml"),
    readDatabase(rathenaDir, "status.yml"),
  ])
  if (!skillDb.length || !itemEntries.length) {
    throw new LocaleBuildError(`No rAthena data found under ${rathenaDir}; expected db/pre-re/skill_db.yml and item_db_*.yml.`)
  }
  const itemNames = itemNameIndex(itemEntries)
  const mobById = new Map()
  const mobByAegis = new Map()
  for (const mob of mobDb) {
    const name = plainText(String(mob.Name ?? mob.AegisName)).trim()
    mobById.set(mob.Id, name)
    mobByAegis.set(mob.AegisName, name)
  }

  // --- items -----------------------------------------------------------------------------------
  const itemInfoFile = await readFirst(assets, itemInfoFiles)
  // An English table also describes items that only Renewal or other servers have (iRO's holds hundreds);
  // those never reach a player here, so only the items in the server's database are checked.
  const itemInfo = itemInfoFile ? readItemInfo(itemInfoFile.bytes, { known: new Set(itemEntries.map(entry => entry.Id)) }) : new Map()
  if (itemInfo.dropped?.lines) {
    // Players' English tables differ, so one with a few untranslated lines must not stop a start: those items get
    // the description generated from the server's data (readItemInfo), never one with lines missing.
    // server/test/untranslated.test.mjs still fails on them when BIFROST_GAME_ASSETS points at the install.
    // The player reads only the first line; the ids and the file to change are for the developer (error.log). A
    // player once took "add them to item-translations.mjs" as a step of their own and edited Bifrost's code.
    warn(
      `${plural(itemInfo.dropped.items, "item")} in your install's English item table ${itemInfo.dropped.items === 1 ? "is" : "are"} not fully translated, so ${itemInfo.dropped.items === 1 ? "it uses a description" : "they use descriptions"} made from the game server's data. Nothing to do.`,
      `Untranslated lines: ${itemInfo.dropped.lines}. Item ids: ${itemInfo.dropped.ids.join(", ")}. To use the install's own text, add them to server/locale/item-translations.mjs.`,
    )
  }
  if (!itemInfoFile) log("No English iteminfo found; every item description will be generated.")
  const resourceBytes = await tryRead(assets, "data/idnum2itemresnametable.txt")
  const cardArtBytes = await tryRead(assets, "data/num2cardillustnametable.txt")
  // The client's own item names: where they are English (iRO's), they show the ids it gave to items of its own.
  const itemNamesBytes = await tryRead(assets, "data/idnum2itemdisplaynametable.txt")
  const { items, replaced: otherItems } = buildItems({
    entries: patches?.withPatchItems(itemEntries, assets) ?? itemEntries, // Atelier: the look patches' costume items.
    itemInfo,
    names: itemNamesBytes ? readItemNames(itemNamesBytes) : new Map(),
    resources: (table => patches?.withPatchIcons(table, assets) ?? table)(resourceBytes ? readIdTable(resourceBytes) : new Map()), // Atelier: the look patches' item icons.
    cardArt: cardArtBytes ? readIdTable(cardArtBytes) : new Map(),
    catalog,
    log,
  })

  // --- skills ----------------------------------------------------------------------------------
  const idByAegis = new Map(skillDb.map(entry => [entry.Name, entry.Id]))
  const nameByAegis = new Map(skillDb.map(entry => [entry.Name, skillDisplayName(entry)]))
  const descriptionBytes = await tryRead(assets, "data/skilldesctable.txt")
  const descriptions = descriptionBytes ? parseSkillDescriptions(decoders.cp949(descriptionBytes)) : new Map()
  const skillTree = resolveSkillTree(skillTreeDb, idByAegis, nameByAegis)
  const { skills, byAegis } = await buildSkills({
    database: skillDb,
    skillTree,
    descriptions,
    itemNames,
    assets: catalog,
    log,
  })
  const slots = await readTreeSlots(assets)
  const skillTreeJson = buildSkillTreeJson(skillTree, { slots })

  // --- messages --------------------------------------------------------------------------------
  let messageBytes = await tryRead(assets, "data/msgstringtable_.txt")
  let messageTable = messageBytes ? readMessageTable(messageBytes) : []
  if (!messageTable.length) {
    // Official English clients (such as iRO) ship an English data/msgstringtable.txt without the trailing underscore.
    const fallback = await tryRead(assets, "data/msgstringtable.txt")
    if (fallback) {
      const candidate = readMessageTable(fallback)
      if (!findNonEnglish(candidate).length) messageTable = candidate
    }
  }
  if (!messageTable.length) log("The English client message table (data/msgstringtable_.txt) is missing.")
  // Every number the game server can send must read as English, whichever table it comes from.
  const lacking = requiredMessageIds.filter(id => !sentMessages.has(id) && !messageTable[id]?.trim())
  if (lacking.length) {
    // The client says plainly that it has no English for such a message (Locale.message in client/i18n.mjs), so a
    // table without them must not stop a start.
    warn(
      `${plural(lacking.length, "message")} the game server can send ${lacking.length === 1 ? "has" : "have"} no English text in your install; the game says so if one comes. Nothing to do.`,
      `The game server can send messages ${lacking.join(", ")}, but the English tables have no text for them. Add them to server/locale/server-messages.mjs.`,
    )
  }
  const serverMessages = {}
  for (const [key, file] of [["map", "map_msg.conf"], ["char", "char_msg.conf"], ["login", "login_msg.conf"], ["web", "web_msg.conf"]]) {
    const text = await readFile(path.join(rathenaDir, "conf", "msg_conf", file), "utf8").catch(() => "")
    serverMessages[key] = readServerMessages(text)
  }

  // --- jobs and entities -----------------------------------------------------------------------
  const { jobs } = buildJobs({ catalog, log })
  const entityNames = await readEntityNames({ read: name => tryRead(assets, name) })
  const mobFacts = new Map(mobDb.map(mob => [mob.Id, { level: Number(mob.Level) || 0, hp: Number(mob.Hp) || 0 }]))
  const { entities } = buildEntities({ jobs, entityNames, mobs: mobById, facts: mobFacts, catalog, log })
  const appearance = buildAppearance({ names: known })
  appearance.equipment = (equipment => patches?.addPatchLooks(equipment, assets, catalog, known) ?? equipment)(await buildEquipment({ read: name => tryRead(assets, name), catalog, names: known, log })) // Atelier: the look patches' headgear and garment looks.
  // Whether each garment is drawn over or under the body, frame by frame, from the client's own scripts.
  const garmentLayers = await readGarmentLayers({ read: name => tryRead(assets, name), robes: Object.keys(appearance.equipment.robes), jobs: Object.keys(jobs), sprites: Object.fromEntries(Object.values(jobs).map(job => [job.id, job.bodySprite?.male ?? job.bodySprite?.female])), log })
  if (garmentLayers) appearance.equipment.garmentLayers = garmentLayers
  // How far in front each headgear look is drawn, from the client's own priority table.
  const layerPriority = await readLayerPriority({ read: name => tryRead(assets, name), log })
  if (layerPriority) appearance.equipment.layerPriority = layerPriority
  const backfilled = await patches?.addPatchLayers(layerPriority, assets, name => tryRead(assets, name)) // Atelier: the look patches' layer order.
  if (backfilled) log(`Layer priority: ${backfilled} looks the client's table leaves out take their order from the look patches.`)

  // --- maps ------------------------------------------------------------------------------------
  const mapNames = new Set()
  const mapIndex = await readFile(path.join(rathenaDir, "db", "map_index.txt"), "utf8").catch(() => "")
  for (const line of mapIndex.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_@-]+)(\s+\d+)?\s*$/.exec(line)
    if (match) mapNames.add(match[1])
  }
  const mapsConf = await readFile(path.join(rathenaDir, "conf", "maps_athena.conf"), "utf8").catch(() => "")
  for (const match of mapsConf.matchAll(/^map:\s*([A-Za-z0-9_@-]+)/gm)) mapNames.add(match[1])
  const mapInfoFile = await readFirst(assets, ["systemen/mapinfo_true.lub", "systemen/mapinfo_sak.lub", "system/mapinfo_true.lub", "system/mapinfo.lub"])
  const { maps, generated: generatedMaps } = buildMaps({ names: mapNames, clientNames: mapInfoFile ? readMapInfo(mapInfoFile.bytes) : new Map(), instanceNames: readInstanceNames(await readDatabase(rathenaDir, "instance_db.yml")), log })

  const worldMap = await buildWorldMap({ read: name => tryRead(assets, name), known: new Set(Object.keys(maps)), log })
  const sound = await buildSound({ read: name => tryRead(assets, name), catalog, log })
  const skillEffects = buildSkillEffects({ skillDb, names: known })
  // How the Compose game server was set up; another rAthena has no such note and one storage.
  const setup = JSON.parse(await readFile(path.join(rathenaDir, "conf", "bifrost.json"), "utf8").catch(() => "{}"))
  const server = { storages: Number.isInteger(setup.storages) && setup.storages >= 1 ? setup.storages : 1 }
  const warps = await buildWarps({ rathenaDir })
  const leveling = await loadLeveling({ rathenaDir, mobDb, names: mobById, warps })

  // --- quests ----------------------------------------------------------------------------------
  const questInfoFile = await readFirst(assets, questInfoFiles)
  // As with items, only the quests in the server's database can reach a player, so only they are checked.
  const clientQuests = questInfoFile ? readQuestInfo(questInfoFile.bytes, { known: new Set(questDb.map(entry => entry.Id)) }) : new Map()
  if (untranslated.length) {
    // As with items: such a quest shows the server's own quest data instead of client text with lines missing,
    // and the start goes on.
    const ids = [...new Set(untranslated.map(line => line.id))]
    for (const id of ids) clientQuests.delete(id)
    warn(
      `${plural(ids.length, "quest")} in your install's English quest table ${ids.length === 1 ? "is" : "are"} not fully translated, so ${ids.length === 1 ? "it uses" : "they use"} the game server's quest data. Nothing to do.`,
      `Quest ids: ${ids.join(", ")}. To use the install's own text, add them to server/locale/quest-translations.mjs.`,
    )
  }
  const { quests, withClientText: questsWithText, withTargets } = buildQuests({ entries: questDb, clientQuests, mobNames: mobByAegis, itemNames, log })

  // --- status effects --------------------------------------------------------------------------
  const efst = await tryRead(assets, "data/luafiles514/lua files/stateicon/efstids.lub")
  const stateIcons = await tryRead(assets, "data/luafiles514/lua files/stateicon/stateiconinfo.lub")
  let status = {}
  if (efst) {
    const { ids, english } = readStatusIds({ efstBytes: efst, iconBytes: stateIcons })
    status = buildStatus({ ids, english, database: statusDb, skillsByAegis: byAegis, log }).status
    const iconTable = await tryRead(assets, "data/luafiles514/lua files/stateicon/stateiconimginfo.lub")
    if (iconTable) attachStatusIcons(status, readStatusIcons({ efstBytes: efst, imageBytes: iconTable }), catalog)
    // The classic statuses are not in that table; their pictures are named after their skills.
    const skillIds = await tryRead(assets, "data/luafiles514/lua files/skillinfoz/skillid.lub")
    const skillInfo = await tryRead(assets, "data/luafiles514/lua files/skillinfoz/skillinfolist.lub")
    if (skillIds && skillInfo) {
      const pictures = [...known].filter(name => name.startsWith("data/texture/effect/") && name.endsWith(".tga") && !name.slice(20).includes("/"))
      attachClassicIcons({
        status, statusDb, skillDb, koreanNames: readKoreanSkillNames({ skillIdBytes: skillIds, skillInfoBytes: skillInfo }),
        files: pictures.map(name => name.slice(20, -4)),
      })
    }
  } else {
    log("The client has no EFST id table; status.json will be empty.")
  }

  // --- write and audit -------------------------------------------------------------------------
  const files = []
  const write = async (relative, value) => {
    await writeJson(path.join(outDir, relative), value)
    files.push(relative)
  }

  await write("skills.json", skills)
  await write("skilltree.json", skillTreeJson)
  await write("messages.json", { table: messageTable, server: Object.fromEntries(sentMessages) })
  await write("rathena.json", serverMessages)
  await write("jobs.json", jobs)
  await write("appearance.json", appearance)
  await write("entities.json", entities)
  await write("maps.json", maps)
  await write("sound.json", sound)
  await write("server.json", server)
  await write("skillfx.json", skillEffects)
  await write("warps.json", warps)
  if (worldMap) await write("worldmap.json", worldMap)
  await write("leveling.json", leveling)
  await write("quests.json", quests)
  await write("status.json", status)

  await rm(path.join(outDir, "items"), { recursive: true, force: true })
  const chunks = new Map()
  for (const item of items.values()) {
    const key = Math.floor(item.id / itemChunkSize)
    if (!chunks.has(key)) chunks.set(key, {})
    chunks.get(key)[String(item.id)] = item
  }
  const chunkCounts = {}
  for (const key of [...chunks.keys()].sort((a, b) => a - b)) {
    await write(`items/${key}.json`, chunks.get(key))
    chunkCounts[String(key)] = Object.keys(chunks.get(key)).length
  }
  await write("items/index.json", { version: localeVersion, chunkSize: itemChunkSize, count: items.size, chunks: chunkCounts })

  let { offenders } = await auditFiles([outDir], { ascii: true })
  if (offenders.length) {
    // A player's install can hold text no earlier check caught. Showing it would print garbage, and stopping would
    // leave them with no game, so the foreign part is taken out (scrubNonEnglish) and the start goes on; only what
    // that cannot fix, such as a foreign key, still stops the build.
    const sample = offenders.slice(0, 10).map(o => `${path.relative(outDir, o.file)}: ${o.path} ${JSON.stringify(o.sample)}`)
    for (const file of new Set(offenders.map(o => o.file))) {
      const data = JSON.parse(await readFile(file, "utf8"))
      if (scrubNonEnglish(data, { ascii: true }).length) await writeFile(file, JSON.stringify(data))
    }
    warn(
      `${plural(offenders.length, "piece")} of text in your install ${offenders.length === 1 ? "was" : "were"} not English and ${offenders.length === 1 ? "was" : "were"} left out. Nothing to do.`,
      `${offenders.length} strings in the English tables held text that is not English, which was taken out:\n${sample.join("\n")}`,
    )
    ;({ offenders } = await auditFiles([outDir], { ascii: true }))
  }
  if (offenders.length) {
    const shown = offenders.slice(0, 20).map(o => `${path.relative(outDir, o.file)}: ${o.path} [${o.reason}] ${JSON.stringify(o.sample)}`)
    throw new LocaleBuildError(`Locale audit failed with ${offenders.length} offenders:\n${shown.join("\n")}`, offenders)
  }

  const count = value => Object.keys(value).length
  const manifest = {
    version: localeVersion,
    generatedAt: new Date().toISOString(),
    inputs,
    counts: {
      skills: count(skills),
      skillTreeJobs: count(skillTreeJson),
      items: items.size,
      itemChunks: chunks.size,
      messages: messageTable.length,
      jobs: count(jobs),
      entities: count(entities),
      maps: count(maps),
      music: count(sound.music),
      skillEffects: count(skillEffects),
      warpMaps: count(warps),
      worldMapFields: worldMap?.fields.length ?? 0,
      levelingSpots: leveling.spots.length,
      quests: count(quests),
      status: count(status),
    },
    coverage: {
      skillsWithClientText: [...byAegis.values()].filter(skill => descriptions.has(skill.aegis.toUpperCase())).length,
      skillsWithIcon: Object.values(skills).filter(skill => skill.icon).length,
      itemsWithClientText: items.size && [...items.values()].filter(item => !otherItems.has(item.id) && itemInfo.get(item.id)?.description?.some(Boolean)).length,
      itemsWithIcon: [...items.values()].filter(item => item.icon).length,
      entitiesWithSprite: Object.values(entities).filter(entity => entity.sprite).length,
      mapsFromClient: count(maps) - generatedMaps,
      questsWithClientText: questsWithText,
      questsWithObjectives: withTargets,
    },
    files: files.sort(),
  }
  await writeJson(path.join(outDir, "manifest.json"), manifest)
  log(`Locale written to ${outDir}`)
  return manifest
}

function parseArgs(argv) {
  const options = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument ${arg}`)
    const [key, inline] = arg.slice(2).split("=")
    options[key] = inline ?? argv[++i]
  }
  return options
}

async function main(argv) {
  const options = parseArgs(argv)
  if (options.help) {
    console.log("Usage: node server/locale/build.mjs --assets <game dir> [--rathena <dir>] [--out <dir>]")
    return 0
  }
  const assetsDir = options.assets ?? process.env.BIFROST_GAME_ASSETS
  if (!assetsDir) {
    console.error("Missing --assets <game dir> (or set BIFROST_GAME_ASSETS).")
    return 2
  }
  const outDir = path.resolve(options.out ?? defaultOutDir)
  const log = message => console.log(message)
  const rathenaDir = options.rathena
    ? path.resolve(options.rathena)
    : await fetchRathenaData({ cacheDir: path.join(repoRoot, ".bifrost", "rathena"), projectDir: repoRoot, log })
  const { openAssets } = await import("../assets.mjs")
  // The same patches the host reads (scripts/host.mjs), so a standalone build matches the host's.
  const host = await import(new URL("../../addons/look-patches/server/index.mjs", import.meta.url).href).catch(error => { if (error?.code === "ERR_MODULE_NOT_FOUND" && error.url === new URL("../../addons/look-patches/server/index.mjs", import.meta.url).href) return undefined; throw error }) // Atelier: the look patches; without their folder, his assets as they are.
  const assets = await openAssets(path.resolve(assetsDir), { log }).then(async opened => host ? host.withPatches(opened, (await host.listPatches(repoRoot)).map(patch => patch.folder)) : opened)
  try {
    const manifest = await buildLocale({ assets, rathenaDir, outDir, log })
    console.log(JSON.stringify(manifest.counts))
    return 0
  } finally {
    await assets.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof LocaleBuildError ? error.message : error)
    process.exitCode = 1
  }
}
