// Quests world bots take, as players do between levels: walk to a quest NPC, take a hunting quest so it shows in
// the Quest Log, hunt its monster while the server counts the kills, come back for the reward and take it again.
// The NPCs are the game's own: the iRO repeatable hunting quests in rAthena's npc/pre-re/quests/collection (loaded
// by rathena/Dockerfile) and Myu's Favor in npc/quests/newgears/2008_headgears.txt, the one quest in the old world
// whose Quest Log counts kills for any level. This module only decides, so the choices can be tested without a
// server; server/bots.mjs walks the bots there, talks to the NPCs and hunts. The errand itself is Bifrost's own.

// The first menus of the iRO NPCs' offer, whatever each one words it ("Sure:No", "What things?:Ignore.", ...).
const greetings = ["Sure", "What things[?]", "What kind of favor[?]", "Sure, I don't mind"]
const menu = options => new RegExp(`^(${options.join("|")})$`)

/**
 * An iRO hunting quest NPC (npc/pre-re/quests/collection/quest_<file>.txt at the pinned commit). It gives quests
 * for 50, 100 or 150 of its monster to Base Levels `levels` (inclusive) and takes `item` (its "Gather Items"
 * offer) for EXP as well. `hunts` are where its monster lives, the NPC's own field unless said otherwise; each is a
 * spot in the open on the server's map cache, joined to the NPC's place.
 */
const collection = ({ npc, map, x, y, levels, quests, mob, monster, item, hunts, offer }) => ({
  npc, map, x, y, levels, quests, mob, monster, item, hunts,
  take: count => menu([...greetings, offer ?? `Hunt ${monster}`, `${count} .+`]),
  gather: menu([...greetings, "Gather Items", "I have .+"]),
  turnIn: undefined,
})

// Three later NPCs of the same set ask for 50 of one monster only, with "Sure", then "Sure" again (Mantis
// Researcher, Dragon Hunter) or the monster's name (Deadman, who also turns away Disguise hunters above 90).
const single = ({ npc, map, x, y, levels, quest, mob, monster, hunts, pick = "Sure" }) => ({
  npc, map, x, y, levels, quests: { 50: quest }, mob, monster, hunts,
  take: () => menu(["Sure", pick]),
  turnIn: undefined,
})

export const questGivers = Object.freeze([
  collection({ npc: "Langry", map: "gef_fild07", x: 321, y: 193, levels: [2, 20], quests: { 50: 60107, 100: 60108, 150: 60109 }, mob: 1007, monster: "Fabres", item: { id: 914, count: 25 }, hunts: [{ map: "gef_fild07", x: 160, y: 189 }] }),
  collection({ npc: "Halgus", map: "gef_fild04", x: 191, y: 54, levels: [2, 20], quests: { 50: 60110, 100: 60111, 150: 60112 }, mob: 1008, monster: "Pupa", offer: "Get rid of Pupa", item: { id: 915, count: 25 }, hunts: [{ map: "gef_fild04", x: 189, y: 212 }] }),
  collection({ npc: "Gregor", map: "moc_fild02", x: 74, y: 329, levels: [10, 30], quests: { 50: 60101, 100: 60102, 150: 60103 }, mob: 1019, monster: "Peco Pecos", item: { id: 925, count: 25 }, hunts: [{ map: "moc_fild02", x: 178, y: 189 }] }),
  collection({ npc: "Laertes", map: "prt_fild04", x: 356, y: 148, levels: [15, 44], quests: { 50: 60122, 100: 60123, 150: 60124 }, mob: 1018, monster: "Creamys", item: { id: 924, count: 25 }, hunts: [{ map: "prt_fild04", x: 215, y: 104 }] }),
  collection({ npc: "Nutters", map: "mjolnir_01", x: 293, y: 20, levels: [18, 59], quests: { 50: 60113, 100: 60114, 150: 60115 }, mob: 1104, monster: "Cocos", item: { id: 1026, count: 25 }, hunts: [{ map: "mjolnir_01", x: 193, y: 207 }] }),
  collection({ npc: "Yullo", map: "mjolnir_01", x: 296, y: 29, levels: [24, 60], quests: { 50: 60116, 100: 60117, 150: 60118 }, mob: 1103, monster: "Caramels", item: { id: 1027, count: 25 }, hunts: [{ map: "mjolnir_01", x: 193, y: 207 }] }),
  collection({ npc: "Shone", map: "moc_fild17", x: 208, y: 346, levels: [25, 60], quests: { 50: 60104, 100: 60105, 150: 60106 }, mob: 1127, monster: "Hodes", item: { id: 1055, count: 25 }, hunts: [{ map: "moc_fild17", x: 202, y: 257 }] }),
  collection({ npc: "Private Jeremy", map: "moc_fild11", x: 57, y: 138, levels: [25, 60], quests: { 50: 60140, 100: 60141, 150: 60142 }, mob: 1040, monster: "Golems", item: { id: 953, count: 25 }, hunts: [{ map: "moc_fild11", x: 196, y: 205 }] }),
  collection({ npc: "Lemly", map: "moc_fild17", x: 66, y: 273, levels: [30, 65], quests: { 50: 60134, 100: 60135, 150: 60136 }, mob: 1119, monster: "Frilldora", item: { id: 1012, count: 25 }, hunts: [{ map: "moc_fild17", x: 202, y: 257 }] }),
  collection({ npc: "Li", map: "pay_fild10", x: 108, y: 357, levels: [35, 70], quests: { 50: 60128, 100: 60129, 150: 60130 }, mob: 1110, monster: "Dokebis", item: { id: 1021, count: 50 }, hunts: [{ map: "pay_fild10", x: 177, y: 201 }] }),
  // Leaf Cats live in the field past Lella's, which the server's warps do not lead to: on hers only three come
  // back an hour, so a bot finds no way to hunt them (a hunt it cannot reach is never chosen).
  collection({ npc: "Lella", map: "ayo_fild01", x: 44, y: 241, levels: [36, 65], quests: { 50: 60143, 100: 60144, 150: 60145 }, mob: 1586, monster: "Leaf Cats", item: { id: 7198, count: 50 }, hunts: [{ map: "ayo_fild02", x: 187, y: 150 }] }),
  collection({ npc: "Cuir", map: "cmd_fild01", x: 362, y: 256, levels: [45, 80], quests: { 50: 60119, 100: 60120, 150: 60121 }, mob: 1271, monster: "Alligators", item: { id: 7003, count: 20 }, hunts: [{ map: "cmd_fild01", x: 206, y: 189 }] }),
  collection({ npc: "Local Villager", map: "ein_fild01", x: 43, y: 249, levels: [60, 74], quests: { 50: 60125, 100: 60126, 150: 60127 }, mob: 1378, monster: "Demon Pungus", item: { id: 7119, count: 50 }, hunts: [{ map: "ein_fild01", x: 154, y: 223 }] }),
  collection({ npc: "Lilla", map: "um_fild01", x: 34, y: 281, levels: [60, 85], quests: { 50: 60131, 100: 60132, 150: 60133 }, mob: 1493, monster: "Dryads", item: { id: 7100, count: 50 }, hunts: [{ map: "um_fild01", x: 194, y: 213 }] }),
  collection({ npc: "Vegetable Farmer", map: "ein_fild06", x: 82, y: 171, levels: [70, 84], quests: { 50: 60137, 100: 60138, 150: 60139 }, mob: 1372, monster: "Goats", item: { id: 7106, count: 50 }, hunts: [{ map: "ein_fild06", x: 162, y: 199 }] }),
  single({ npc: "Mantis Researcher", map: "lou_fild01", x: 240, y: 354, levels: [35, 70], quest: 60179, mob: 1139, monster: "Mantis", hunts: [{ map: "lou_fild01", x: 220, y: 233 }] }),
  single({ npc: "Dragon Hunter", map: "lou_dun02", x: 161, y: 264, levels: [50, 90], quest: 60182, mob: 1514, monster: "Zhu Po Long", hunts: [{ map: "lou_dun02", x: 145, y: 159 }] }),
  single({ npc: "Deadman", map: "nif_fild01", x: 332, y: 327, levels: [60, 90], quest: 60173, mob: 1506, monster: "Disguise", pick: "Disguise", hunts: [{ map: "nif_fild01", x: 195, y: 226 }] }),
  single({ npc: "Deadman", map: "nif_fild01", x: 332, y: 327, levels: [91, 98], quest: 60176, mob: 1505, monster: "Loli Ruri", pick: "Loli Ruri", hunts: [{ map: "nif_fild02", x: 142, y: 208 }] }),
  // Myu's Favor: a thousand Kobold Archers for the Wild Roses of gef_fild05, and not one Wild Rose (quest 7055
  // counts that, and it ends the favor). A first visit tells the whole story, the next ones ask again; one menu
  // pattern answers every question of hers. The archers live on Geffen's and Comodo's fields, not hers.
  {
    npc: "Myu", map: "gef_fild05", x: 80, y: 149, levels: [1, 99], quests: { 1000: 7054 }, fail: 7055, mob: 1282,
    monster: "Kobold Archers", spare: [1261],
    hunts: [{ map: "gef_fild12", x: 187, y: 166 }, { map: "cmd_fild08", x: 195, y: 205 }],
    take: () => menu(["Meow[.][.][?]", "What should I do[?]", "Meow again[?]!", "What do you mean by 1,000 warnings[.][.][.][?]", "That's easy", "Sure[.]"]),
    turnIn: menu(["This is it[?]"]),
  },
])

/** The giver of quest `id` (one of its counts, or Myu's fail mark), if a bot takes it. */
export function giverOf(id) {
  return questGivers.find(giver => Object.values(giver.quests).includes(id) || giver.fail === id)
}

/** The givers that offer a quest to Base Level `level`. */
export const giversFor = level => questGivers.filter(giver => level >= giver.levels[0] && level <= giver.levels[1])

/** Whether a Quest Log entry ({ objectives: [{ count, max }] }) has every kill it asks for. */
export function questDone(entry) {
  const objectives = entry?.objectives ?? []
  return objectives.length > 0 && objectives.every(objective => objective.max > 0 && objective.count >= objective.max)
}

/** The quest a bot is on, from its Quest Log (Map id -> entry): { giver, id }, or undefined. */
export function openQuest(log) {
  for (const id of log.keys()) {
    const giver = giverOf(id)
    if (giver && Object.values(giver.quests).includes(id)) return { giver, id }
  }
  return undefined
}

/** Whether the favor of `giver` is spoiled: its fail mark counts a kill (a Wild Rose for Myu). */
export const questFailed = (giver, log) => Boolean(giver.fail) && questDone(log.get(giver.fail))

/** The monsters a bot on these quests must not kill (Myu's Wild Roses), from its Quest Log. */
export function sparedMonsters(log) {
  const spared = new Set()
  for (const id of log.keys()) for (const mob of giverOf(id)?.spare ?? []) spared.add(mob)
  return spared
}

/** What a bot keeps from the Tool Dealer: the items the givers of its open quests take for EXP. */
export function questItems(log) {
  const keep = new Set()
  for (const id of log.keys()) {
    const item = giverOf(id)?.item
    if (item) keep.add(item.id)
  }
  return keep
}

/** Where to hunt for `giver`: the first of its hunts `reach(map)` says a bot can get to from the giver's field. */
export const huntFor = (giver, reach) => giver.hunts.find(spot => spot.map === giver.map || reach(giver.map, spot.map))

/** How many to hunt: 50 most often, 100 often, 150 now and then; the one count a giver has, if it has one. */
export function pickCount(giver, random = Math.random) {
  const counts = Object.keys(giver.quests).map(Number).sort((a, b) => a - b)
  if (counts.length === 1) return counts[0]
  const roll = random()
  return roll < 0.5 ? counts[0] : roll < 0.85 ? counts[1] : counts[2]
}

/**
 * The quest a bot goes for, or undefined. A quest already in its Quest Log comes first, so a hunt broken off for
 * town or for the night is taken up again. Otherwise one of the nearest givers for its `level` that `cost(map)`
 * (the trip's cost from where it stands, undefined for no way there) reaches within `maxCost`, with a hunt it can
 * reach (`reach(from, to)`); `cost(map, giver)` may also turn a giver down (undefined). Myu's thousand archers
 * are long work, and she gives to every level: a bot takes hers only when nothing else fits it, and not while
 * `full(giver)` says enough bots are on her already (Bifrost's own limit: otherwise, with a thousand bots, more than
 * 150 stood on her one hunting spot). A quest of hers left open waits too. Returns { giver, id, count, resume }.
 */
export function chooseQuest({ level, log, cost, reach, random = Math.random, maxCost = 6, full = () => false }) {
  const open = openQuest(log)
  if (open && !(open.giver.fail && full(open.giver))) {
    return { ...open, count: Number(Object.keys(open.giver.quests).find(count => open.giver.quests[count] === open.id)), resume: true }
  }
  if (open) return undefined
  const offers = giversFor(level)
    .map(giver => ({ giver, cost: cost(giver.map, giver) }))
    .filter(offer => offer.cost !== undefined && offer.cost <= maxCost && huntFor(offer.giver, reach))
    .sort((a, b) => a.cost - b.cost)
  const others = offers.filter(offer => !offer.giver.fail)
  const pool = others.length ? others.slice(0, 3) : offers.filter(offer => offer.giver.fail && !full(offer.giver))
  if (!pool.length) return undefined
  const { giver } = pool[Math.floor(random() * pool.length)]
  const count = pickCount(giver, random)
  return { giver, id: giver.quests[count], count, resume: false }
}

/**
 * Brings a bot's Quest Log (Map id -> { objectives: [{ hunt, mob, count, max }] }) up to date with a quest event
 * from client/map-events.mjs, as client/state.mjs does for a player. Returns the ids of quests whose last kill
 * this event counted.
 */
export function applyQuestEvent(log, event) {
  switch (event.type) {
    case "quests":
      if (event.replace) log.clear()
      for (const quest of event.quests) log.set(quest.id, { ...log.get(quest.id), ...quest, objectives: quest.objectives.map(objective => ({ ...objective })) })
      return []
    case "questHunts": {
      // A hunt is named by quest id * 1000 + its place in the quest (rAthena clif_quest_update_objective).
      const done = []
      for (const hunt of event.hunts) {
        const id = hunt.quest ?? Math.floor(hunt.hunt / 1000)
        const entry = log.get(id)
        const objective = entry?.objectives?.find(item => item.hunt === hunt.hunt)
        if (!objective) continue
        const before = questDone(entry)
        objective.count = hunt.count
        if (hunt.max) objective.max = hunt.max
        if (!before && questDone(entry)) done.push(id)
      }
      return done
    }
    case "questRemoved":
      log.delete(event.id)
      return []
    default:
      return []
  }
}
