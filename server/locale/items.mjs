// Items: rAthena's item_db (db/pre-re/item_db_*.yml) gives the authoritative English names and numbers;
// the English client table (iteminfo.lua or iteminfo.lub) adds the written descriptions; icon paths are
// verified against the installed client data.
import { clientLine, listOf, plainText, readDatabase, titleCase } from "./util.mjs"
import { decoders, loadLua } from "../lua/index.mjs"
import { itemTranslations } from "./item-translations.mjs"
const fork = await import(new URL("../fork/upstream.mjs", import.meta.url).href).then(module => module.hooks, error => { if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== new URL("../fork/upstream.mjs", import.meta.url).href) console.warn(`Bifrost fork: off (${error?.message ?? error})`) }) // Bifrost fork: a translation only fills a line the installed table left untranslated (server/fork/upstream.mjs); without it, his rule.

const typeNames = {
  healing: "Healing Item", usable: "Usable Item", delayconsume: "Delayed Usable Item", etc: "Miscellaneous",
  weapon: "Weapon", armor: "Armor", card: "Card", petegg: "Pet Egg", petarmor: "Pet Armor", ammo: "Ammunition",
  shadowgear: "Shadow Gear", cash: "Cash Item",
}

const weaponTypes = {
  "1hsword": "One-handed Sword", "2hsword": "Two-handed Sword", dagger: "Dagger", katar: "Katar", "1haxe": "One-handed Axe",
  "2haxe": "Two-handed Axe", huuma: "Fuuma Shuriken", mace: "Mace", "1hspear": "One-handed Spear", "2hspear": "Two-handed Spear",
  "2hstaff": "Two-handed Staff", book: "Book", staff: "Staff", bow: "Bow", knuckle: "Knuckle", musical: "Musical Instrument",
  whip: "Whip", revolver: "Revolver", rifle: "Rifle", shotgun: "Shotgun", gatling: "Gatling Gun", grenade: "Grenade Launcher",
  fist: "Bare Fist",
}

// The client's weapon kinds (WEAPONTYPE_* in weapontable.lub), by rAthena's SubType.
const weaponViews = {
  dagger: 1, "1hsword": 2, "2hsword": 3, "1hspear": 4, "2hspear": 5, "1haxe": 6, "2haxe": 7, mace: 8, "2hmace": 9, staff: 10,
  bow: 11, knuckle: 12, musical: 13, whip: 14, book: 15, katar: 16, revolver: 17, rifle: 18, gatling: 19, shotgun: 20,
  grenade: 21, huuma: 22, "2hstaff": 23,
}

const ammoTypes = {
  arrow: "Arrow", dagger: "Throwing Dagger", bullet: "Bullet", grenade: "Grenade", shuriken: "Shuriken", kunai: "Kunai",
  throwweapon: "Throwing Weapon", cannonball: "Cannon Ball",
}

const cardSubTypes = { enchant: "Enchant" }

const locationNames = {
  head_top: "Upper Headgear", head_mid: "Middle Headgear", head_low: "Lower Headgear", armor: "Armor",
  right_hand: "Right Hand", left_hand: "Left Hand", both_hand: "Both Hands", garment: "Garment", shoes: "Footgear",
  right_accessory: "Right Accessory", left_accessory: "Left Accessory", both_accessory: "Accessory", ammo: "Ammunition",
  costume_head_top: "Costume Upper Headgear", costume_head_mid: "Costume Middle Headgear", costume_head_low: "Costume Lower Headgear",
  costume_garment: "Costume Garment", shadow_armor: "Shadow Armor", shadow_weapon: "Shadow Weapon", shadow_shield: "Shadow Shield",
  shadow_shoes: "Shadow Shoes", shadow_right_accessory: "Shadow Right Accessory", shadow_left_accessory: "Shadow Left Accessory",
}

const jobLabel = key => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/Bard Dancer/, "Bard/Dancer").replace(/Kagerou Oboro/, "Kagerou/Oboro")

// Custom Bifrost items (defined in db/import/item_db.yml) reuse verified client icons and carry
// plain English descriptions because they are not in the upstream Korean iteminfo tables.
const customItems = new Map([
  [32001, {
    iconFromId: 12215,
    description: [
      "A mystical scroll that steadies your focus while chanting spells.",
      "Prevents spell casting from being interrupted by attacks for 5 minutes.",
      "The effect disappears upon death.",
      "",
      "Type: Magic scroll",
      "Duration: 5 minutes (clears on death)",
      "Weight: 1",
    ],
  }],
])

export async function loadItemDatabase(rathenaDir) {
  const files = ["item_db_usable.yml", "item_db_equip.yml", "item_db_etc.yml", "import/item_db.yml"]
  const entries = []
  for (const file of files) entries.push(...(await readDatabase(rathenaDir, file)))
  // Later files win, as they do in rAthena when ids repeat.
  const byId = new Map()
  for (const entry of entries) byId.set(entry.Id, entry)
  return [...byId.values()].sort((a, b) => a.Id - b.Id)
}

/** The identifier-to-name lookup other builders use (skill item costs, quest rewards). */
export function itemNameIndex(entries) {
  const names = new Map()
  for (const entry of entries) {
    names.set(entry.AegisName, plainText(String(entry.Name)).trim())
    names.set(entry.Id, plainText(String(entry.Name)).trim())
  }
  return names
}

/** Cleans an iteminfo description line. Separators become empty lines; Korean leftovers are dropped (null). */
export function cleanItemLine(raw) {
  const line = clientLine(raw)
  if (line === null) return null
  // A line that the client table lost to a missing font ("?? ??? 5% ??.") holds no words at all.
  if (/^[?%0-9 .,:()+-]+$/.test(line) && (line.match(/[?]/g) ?? []).length >= 2) return null
  return /^_{5,}$/.test(line.trim()) ? "" : line
}

// Words that stay lowercase inside a title.
const smallWords = new Set("of the and in on for to with a an or at by from vs de la le du des del as is it its".split(" "))

/**
 * Item names in the rAthena database are mostly title case, but a few hundred event and quest items are
 * written as sentences ("Sealing bandage", "First aid Box"). Capitalise their words so the whole table reads
 * the same way. Names that are already title case, and words such as "of", are left alone.
 */
export function titleCaseName(name) {
  const words = name.split(" ")
  const lowerContent = word => /^[a-z]{3,}$/.test(word) && !smallWords.has(word)
  if (!words.some(lowerContent)) return name
  return words.map((word, index) => {
    if (/^[a-z]/.test(word) && (index === 0 || !smallWords.has(word))) return word[0].toUpperCase() + word.slice(1)
    return word
  }).join(" ")
}

function tidyLines(lines) {
  const out = []
  for (const line of lines) {
    if (line === "" && (out.length === 0 || out[out.length - 1] === "")) continue
    out.push(line)
  }
  while (out.length && out[out.length - 1] === "") out.pop()
  return out
}

/** Reads the English item table (plain .lua or compiled .lub) into Map(id -> { description, resource }). */
export function readItemInfo(bytes) {
  const globals = loadLua(bytes, { decode: raw => Buffer.from(raw).toString("latin1") })
  const table = globals.get("tbl")
  const result = new Map()
  // The English table still carries untranslated Korean and Japanese for a few items. item-translations.mjs
  // supplies English for them; `dropped` lists any line that has no translation so the build can refuse it.
  const dropped = { lines: 0, items: 0, ids: [] }
  result.dropped = dropped
  if (!table) return result
  for (const [id, entry] of table.entries()) {
    if (typeof id !== "number" || !entry?.get) continue
    const lines = []
    const description = entry.get("identifiedDescriptionName")
    if (description?.entries) {
      let missing = 0
      for (let n = 1; description.get(n) !== null; n++) {
        const translation = fork?.items ? fork.keptTranslation(itemTranslations, id, n - 1, cleanItemLine(description.get(n))) : itemTranslations.get(id)?.get(n - 1) // Bifrost fork: undefined from the fork keeps the installed line (fork/locale/items.mjs).
        if (translation !== undefined) {
          if (translation !== null) lines.push(plainText(translation))
          continue
        }
        const line = cleanItemLine(description.get(n))
        if (line === null) missing++
        else lines.push(line)
      }
      if (missing) {
        dropped.lines += missing
        dropped.items++
        dropped.ids.push(id)
      }
    }
    const resource = entry.get("identifiedResourceName")
    result.set(id, {
      description: tidyLines(lines),
      resource: typeof resource === "string" && resource ? nameVariants(Buffer.from(resource, "latin1")) : null,
      server: entry.get("Server"),
    })
  }
  return result
}

/**
 * Spellings of a Korean file name: the correct one and the one Node's euc-kr decoder gives (which is how
 * server/grf.mjs spells file names that use rare Hangul). The second differs only rarely.
 */
export function nameVariants(bytes) {
  const variants = [decoders.cp949(bytes).trim()]
  const legacy = decoders.eucKr(bytes).trim()
  if (legacy !== variants[0]) variants.push(legacy)
  return variants
}

/** Reads `id#name#` tables (idnum2itemresnametable.txt and friends) into Map(id -> [file name spellings]). */
export function readIdTable(bytes) {
  const map = new Map()
  for (const line of bytes.toString("latin1").split(/\r?\n/)) {
    const match = /^(\d+)#([^#]*)#/.exec(line)
    if (match && match[2].trim()) map.set(Number(match[1]), nameVariants(Buffer.from(match[2], "latin1")))
  }
  return map
}

function healText(script) {
  if (!script) return null
  const amount = text => {
    const rand = /^rand\((\d+),(\d+)\)$/.exec(text)
    if (rand) return rand[1] === rand[2] ? rand[1] : `${rand[1]}-${rand[2]}`
    return /^\d+$/.test(text) ? text : null
  }
  const heal = /itemheal\s+(rand\(\s*\d+\s*,\s*\d+\s*\)|\d+)\s*,\s*(rand\(\s*\d+\s*,\s*\d+\s*\)|\d+)/.exec(script)
  if (!heal) return null
  const hp = amount(heal[1].replace(/\s+/g, ""))
  const sp = amount(heal[2].replace(/\s+/g, ""))
  const parts = []
  if (hp && hp !== "0") parts.push(`${hp} HP`)
  if (sp && sp !== "0") parts.push(`${sp} SP`)
  return parts.length ? `Restores ${parts.join(" and ")}.` : null
}

function generatedDescription(entry, info) {
  const lines = []
  const type = (entry.Type ?? "Etc").toLowerCase()
  if (type === "weapon") lines.push(`Type: ${weaponTypes[(entry.SubType ?? "").toLowerCase()] ?? "Weapon"}`)
  else if (type === "armor" || type === "shadowgear") lines.push(`Type: ${typeNames[type]}`)
  else if (type === "ammo") lines.push(`Type: ${ammoTypes[(entry.SubType ?? "").toLowerCase()] ?? "Ammunition"}`)
  else lines.push(`Type: ${typeNames[type] ?? titleCase(type)}`)
  const heal = healText(entry.Script)
  if (heal) lines.push(heal)
  if (entry.Attack) lines.push(`Attack: ${entry.Attack}`)
  if (entry.MagicAttack) lines.push(`Magic Attack: ${entry.MagicAttack}`)
  if (entry.Defense) lines.push(`Defense: ${entry.Defense}`)
  if (entry.Range) lines.push(`Range: ${entry.Range}`)
  if (info.locations.length) lines.push(`Equips on: ${listOf(info.locations)}`)
  lines.push(`Weight: ${info.weight}`)
  if (info.slots) lines.push(`Slots: ${info.slots}`)
  if (info.weaponLevel) lines.push(`Weapon Level: ${info.weaponLevel}`)
  if (info.armorLevel > 1) lines.push(`Armor Level: ${info.armorLevel}`)
  if (info.requiredLevel) lines.push(`Required Level: ${info.requiredLevel}`)
  if (entry.Gender && entry.Gender !== "Both") lines.push(`Gender: ${entry.Gender}`)
  if (entry.Jobs) {
    const jobs = Object.keys(entry.Jobs).filter(key => entry.Jobs[key] && key !== "All").map(jobLabel)
    if (entry.Jobs.All && jobs.length === 0) lines.push("Jobs: All")
    else if (jobs.length) lines.push(`Jobs: ${listOf(jobs)}`)
  }
  if (entry.Refineable) lines.push("Can be refined.")
  return lines
}

/**
 * Builds item records.
 * @param {object} input
 * @param {object[]} input.entries rAthena item entries
 * @param {Map<number, {description: string[], resource: string|null}>} input.itemInfo English client table
 * @param {Map<number, string>} input.resources idnum2itemresnametable
 * @param {Map<number, string>} input.cardArt num2cardillustnametable
 * @param {{hasAsset: (path: string) => boolean}} input.catalog
 */
export function buildItems({ entries, itemInfo, resources, cardArt, catalog, log }) {
  const items = new Map()
  const stats = { described: 0, generated: 0, icons: 0, collections: 0, noResource: 0 }
  for (const entry of entries) {
    const type = (entry.Type ?? "Etc").toLowerCase()
    const sell = entry.Sell ?? (entry.Buy !== undefined ? Math.floor(entry.Buy / 2) : 0)
    const buy = entry.Buy ?? (entry.Sell !== undefined ? entry.Sell * 2 : 0)
    const locations = Object.keys(entry.Locations ?? {})
      .filter(key => entry.Locations[key])
      .map(key => locationNames[key.toLowerCase()] ?? titleCase(key))
    // A shield is the left hand slot of an armor entry; weapons keep their hand names.
    const normalized = type === "armor" ? locations.map(name => (name === "Left Hand" ? "Shield" : name)) : locations
    const info = {
      locations: normalized,
      weight: Number(((entry.Weight ?? 0) / 10).toFixed(1)),
      slots: entry.Slots ?? 0,
      weaponLevel: type === "weapon" ? entry.WeaponLevel ?? 1 : 0,
      armorLevel: type === "armor" ? entry.ArmorLevel ?? 1 : 0,
      requiredLevel: entry.EquipLevelMin ?? 0,
    }
    const custom = customItems.get(entry.Id)
    const client = itemInfo.get(entry.Id)
    let description
    if (custom?.description?.length) {
      description = custom.description
      stats.described++
    } else if (client && client.description.length && client.description.some(Boolean)) {
      description = client.description
      stats.described++
    } else {
      description = generatedDescription(entry, info)
      stats.generated++
    }

    // The resource name decides the icon; the client's id table beats the English table because it is
    // what the Korean client itself uses. Custom Bifrost items explicitly pick their own icon source so
    // an unrelated Renewal/private-server entry at the same id never overrides it.
    const variants = (custom?.iconFromId ? (resources.get(custom.iconFromId) ?? itemInfo.get(custom.iconFromId)?.resource) : null)
      ?? resources.get(entry.Id) ?? client?.resource ?? null
    let resource = variants?.[0] ?? null
    let icon = null
    let collection = null
    let sprite = null
    if (variants) {
      for (const variant of variants) {
        const lower = variant.toLowerCase()
        const iconPath = `유저인터페이스/item/${lower}.bmp`
        const collectionPath = `유저인터페이스/collection/${lower}.bmp`
        const spritePath = `아이템/${lower}`
        const found = [catalog.hasAsset(`data/texture/${iconPath}`), catalog.hasAsset(`data/texture/${collectionPath}`), catalog.hasAsset(`data/sprite/${spritePath}.spr`)]
        if (!found.some(Boolean)) continue
        resource = variant
        if (found[0]) icon = iconPath
        if (found[1]) collection = collectionPath
        if (found[2]) sprite = spritePath
        break
      }
      if (icon) stats.icons++
      if (collection) stats.collections++
    } else {
      stats.noResource++
    }

    const record = {
      id: entry.Id,
      aegis: entry.AegisName,
      name: titleCaseName(plainText(String(entry.Name)).trim()),
      category: type,
      type: typeNames[type] ?? titleCase(type),
      subType: subTypeName(entry, type),
      locations: normalized,
      weight: info.weight,
      atk: entry.Attack ?? 0,
      matk: entry.MagicAttack ?? 0,
      def: entry.Defense ?? 0,
      range: entry.Range ?? 0,
      slots: info.slots,
      weaponLevel: info.weaponLevel,
      requiredLevel: info.requiredLevel,
      price: buy,
      sell,
      description: tidyLines(description.map(line => plainText(line))),
      icon,
      collection,
      sprite,
      resource,
    }
    if (type === "armor") record.armorLevel = info.armorLevel
    // The sprite a worn weapon or shield is drawn with. The map server names them by item id; a weapon
    // without its own View is drawn as the plain weapon of its kind.
    const view = entry.View ?? (type === "weapon" ? weaponViews[(entry.SubType ?? "").toLowerCase()] : undefined)
    if (view && (type === "weapon" || type === "armor")) record.view = view
    if (type === "card") {
      const art = (cardArt.get(entry.Id) ?? []).find(variant => catalog.hasAsset(`data/texture/유저인터페이스/cardbmp/${variant.toLowerCase()}.bmp`))
      if (art) record.illustration = `유저인터페이스/cardbmp/${art.toLowerCase()}.bmp`
    }
    items.set(entry.Id, record)
  }
  log?.(`Items: ${items.size} (${stats.described} English client descriptions, ${stats.generated} generated, ${stats.icons} icons, ${stats.collections} collection images, ${stats.noResource} without a resource name)`)
  return { items, stats }
}

function subTypeName(entry, type) {
  const sub = (entry.SubType ?? "").toLowerCase()
  if (!sub || sub === "0") return null
  if (type === "weapon") return weaponTypes[sub] ?? titleCase(entry.SubType)
  if (type === "ammo") return ammoTypes[sub] ?? titleCase(entry.SubType)
  if (type === "card") return cardSubTypes[sub] ?? titleCase(entry.SubType)
  return titleCase(entry.SubType)
}
