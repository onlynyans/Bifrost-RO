// @ts-check
// Social pacing, human-like event dialogue, and natural party / whisper command parsing.
import { itemLinkText } from "../../client/item-links.mjs"
import { asksForSongs, readBuffRequest } from "./buffs.mjs"

export const lines = {
  wanderer: [
    "Anyone up for the Orc Dungeon later?",
    "Looking for a party, I can help clear.",
    "Which way is Geffen from here?",
    "Has anyone seen a Poring Card drop lately?",
    "Heading to Payon after this, anyone coming?",
    "The fountain is busy today.",
    "Good luck with your refines, everyone!",
    "Anyone putting together an Endless Tower party? Invite me!",
    "Just topped off my pots, ready to head out.",
  ],
  sitter: [
    "Selling Red Potions, cheap. Ask me!",
    "Buying Jellopy, three Zeny each.",
    "Resting for a moment, too many Porings out there.",
    "Selling a spare Katana, make me an offer.",
    "Anyone need Fly Wings? I have plenty.",
    "Taking a quick SP break before the next run.",
    "Invite me if you need another body for ET!",
  ],
  buffer: [
    "Free Blessing and Increase AGI by the fountain!",
    "Stand still for a second and I will bless you.",
    "Need a heal? Come over here.",
    "Stay safe out there, adventurers!",
    "Got Blue Gems stocked if anyone is running Endless Tower.",
  ],
  hunter: [
    "So many Porings today.",
    "Another Jellopy. Still no card.",
    "Anyone else hunting down here?",
    "Lunatics are cute until they bite.",
    "Warming up my aim before an MVP run.",
  ],
  greetings: ["Hi, %s!", "Hello, %s!", "Good to see you, %s!", "Hey %s, nice to see you."],
  partyJoin: [
    "Count me in! Ready whenever you are.",
    "On my way! Just say the word for Endless Tower or hunting.",
    "Joined! Tell me 'follow', 'stay', 'buff', 'go', or 'et' anytime.",
    "Got your invite, let's do this!",
  ],
  guildJoin: [
    "For the guild! Party me to follow, or give me a siege order in guild chat.",
    "Proud to wear the emblem. Call me for the War of Emperium!",
    "Joined the guild. Guild chat 'siege prtg_cas01' sends me to Kriemhild.",
  ],
  partyLeave: [
    "Good run everyone, see you in Prontera!",
    "Heading back to town for a breather. gg!",
  ],
  // A bot setting out on an MVP hunt of its own: %m is the MVP, %s its map, %n who it asks along.
  mvpRecruit: [
    "Going after %m on %s! %n, with me?",
    "%m should be up on %s. %n, let's hunt it!",
    "MVP hunt: %m on %s. %n, gear up!",
  ],
  mvpSpotted: [
    "Careful, MVP ahead! Tightening formation.",
    "Boss spotted! Buffs up and focus fire!",
    "Watch out, MVP incoming!",
  ],
  mvpDown: [
    "MVP down! Nice work team!",
    "gg! Clean boss kill!",
    "We got it! Check the drops!",
  ],
  resurrecting: [
    "Hang in there %s, res incoming!",
    "Bringing you back up, %s!",
    "Got you %s, stay behind the tank!",
  ],
  floorClear: [
    "Floor clear! Heading to the portal.",
    "All clear, moving up!",
    "Nice and clean. Next floor!",
  ],
  enteringTower: [
    "Heading into Endless Tower now!",
    "Right behind you, entering the tower!",
  ],
  lowSp: [
    "Running low on SP, drinking a Blue Pot.",
    "SP getting low, give me a second.",
  ],
  lowHp: [
    "Whoa, that hit hard!",
    "Popping a pot, careful!",
  ],
  cooldownBlocked: [
    "My Endless Tower cooldown is still active, I can't enter yet!",
  ],
  // Errands (bots/errands.mjs), said in public as a player says what they are up to.
  errandShop: [
    "Off to the Tool Dealer, back in a bit.",
    "Need to restock potions.",
    "Time to sell all this loot.",
    "Running low on wings, quick shop trip.",
  ],
  errandStorage: [
    "Dropping my cards off at the Kafra.",
    "Kafra run, brb.",
    "Bag's a mess, storing a few things.",
  ],
  errandSave: [
    "Saving my respawn point here.",
    "I'll make this town home, saving with the Kafra.",
  ],
  backToTown: [
    "Bag's full, heading back to town.",
    "Almost out of potions, going to restock.",
    "Heading to town to sell the loot.",
  ],
  partyRecruit: [
    "Putting a party together for %s! %n, coming?",
    "Party heading to %s, who's in? %n?",
    "Anyone up for %s? %n, let's go!",
  ],
  partyAccept: ["Count me in!", "Sure, I'm in.", "On my way!", "Let's do it!"],
  partyOff: ["Everyone here? Off to %s, stay close!", "Let's go, %s isn't far.", "Follow me to %s!"],
  partyHunt: ["Pull them to me!", "Nice, this spot is good.", "Watch your HP, everyone."],
  partyReturn: ["Bags are getting heavy, back to town!", "Good run, let's head back.", "That's enough for now, back to town."],
  partyThanks: ["Thanks for the party, see you around!", "gg everyone, that was fun!", "Good hunt, thanks all!"],
  // Quests (bots/quests.mjs): %s is the quest giver's name, %m the monster.
  questOff: [
    "Off to see %s, they need a hand.",
    "%s has work for me, back later.",
    "Heading out for %s's hunting job.",
  ],
  questTaken: ["Alright %s, leave the %m to me.", "On it!", "Consider it done."],
  questHunt: ["%m down. Still a way to go.", "More %m over here.", "Counting every %m..."],
  questDone: ["That's the last %m, back to %s!", "Done hunting, time to see %s."],
  questThanks: ["Pleasure doing business, %s.", "Easy EXP!", "Thanks, %s. Same again?"],
  // Autonomous Bio Lab 3 (lhz_dun03) pro expeditions, Hocus Pocus parties, Bloody/Dead Branch sessions & city life.
  biolabRecruit: [
    "Forming a Bio Lab 3 party! %n, stock Blue Gems and Immaterial Arrows!",
    "Bio Lab 3 run starting — %n, check your Safety Wall, Pneuma, and Assumptio!",
    "Heading down to Somatology Lab F3! %n, stay tight on the camp!",
  ],
  biolabCamp: [
    "Holding camp here! Safety Wall on melee, Pneuma on Cecil — never overlap!",
    "Bragi and Assumptio up! Pull one at a time to the tank.",
    "Watch out for Kathryne casts — Spell Breaker ready, Snipers on Immaterial Arrows!",
    "Rotating to the next hall, stay behind the tank!",
  ],
  biolabReturn: [
    "Clean Bio Lab 3 run, everyone! Heading back to Lighthalzen to restock.",
    "Great discipline down there! Teleporting back to town.",
  ],
  hocusRecruit: [
    "Organizing a Hocus Pocus party at %s! %n, grab Yellow Gems and Bragi!",
    "Hocus Pocus MVP hunt heading to %s! %n, with me?",
    "Rolling Abracadabra on %s — %n, ready for whatever spawns?",
  ],
  hocusStart: [
    "Bragi and Assumptio up! Starting Hocus Pocus rolls now!",
    "Everyone ready? Rolling Abracadabra — stay sharp for a boss!",
  ],
  hocusBoss: [
    "Hocus Pocus rolled an MVP! Holding casts — focus fire!",
    "Boss summon! Tank grab aggro, Priests keep Safety Wall up!",
  ],
  branchRecruit: [
    "Organizing a %b party at %s! %n, buff up and come along!",
    "Popping %b on %s! %n, one at a time — ready?",
    "%b session forming for %s! %n, join up!",
  ],
  branchPop: [
    "Everyone buffed? Popping one %b now — stand ready!",
    "Snapping a %b! Tank front, Priests ready!",
  ],
  branchDown: [
    "Clean kill! Recover HP/SP before the next branch!",
    "Nice work team! Looting up, then we pop the next one.",
  ],
  cityExplore: [
    "Nice walk over by %s today.",
    "Checking out the shops around %s.",
    "Much quieter over here at %s than the main square.",
    "Taking the scenic route past %s.",
  ],
  huntFlyWing: [
    "Quiet around here, winging to a fresher spot.",
    "No spawns on this side — Fly Wing time.",
  ],
  huntRareDrop: [
    "Whoa, nice drop! Grabbing that right away!",
    "Loot! Let me scoop that up!",
  ],
  helpReply: "Party commands: follow, stay, sit, stand, aggressive/push, passive/defensive, buff (or a buff's name), heal, res, go/portal, et/tower, reset, status, leave.",
}

/**
 * Keeps the bots from talking over each other: one public line every `gap` milliseconds across all bots, and
 * one every `own` milliseconds per bot.
 */
export class ChatPacer {
  #last = -Infinity
  #byBot = new Map()
  constructor({ gap = 9000, own = 60000 } = {}) {
    this.gap = gap
    this.own = own
  }

  take(bot, now = Date.now()) {
    if (now - this.#last < this.gap || now - (this.#byBot.get(bot) ?? -Infinity) < this.own) return false
    this.#last = now
    this.#byBot.set(bot, now)
    return true
  }
}

/** The first of `names` that stands in a line as a word of its own. */
export function nameIn(text, names) {
  const words = new Set(text.toLowerCase().split(/[^a-z0-9_]+/))
  return names.find(name => words.has(name.toLowerCase()))
}

/**
 * Parses a natural party chat line or whisper from a player into a structured bot command.
 * Supports addressing a specific bot (`"Galen buff"` or `"@Galen stay"`) or the whole squad (`"go"`, `"follow"`).
 * Returns `{ action, targetBot?, raw }` or `undefined` when the message is ordinary conversation.
 */
export function parseCommand(text, knownNames = []) {
  if (!text) return undefined
  // Party chat packets arrive formatted as "PlayerName : message text".
  const stripped = text.includes(" : ") ? text.slice(text.indexOf(" : ") + 3).trim() : text.trim()
  if (!stripped) return undefined

  let body = stripped
  let targetBot
  const lowerNames = new Map(knownNames.map(name => [name.toLowerCase(), name]))
  const address = /^@?([a-z0-9_]+)[:,]?\s+(.+)$/i.exec(body)
  if (address && lowerNames.has(address[1].toLowerCase())) {
    targetBot = lowerNames.get(address[1].toLowerCase())
    body = address[2].trim()
  }

  const msg = body.toLowerCase()
  const match = pattern => pattern.test(msg)

  if (match(/^(?:follow|come|regroup|with me|on me|stack)\b/)) return { action: "follow", targetBot, raw: body }
  if (match(/^sit\b/)) return { action: "sit", targetBot, raw: body }
  if (match(/^(?:stand|get up)\b/)) return { action: "stand", targetBot, raw: body }
  if (match(/^(?:stay|hold|wait|stop|brb)\b/)) return { action: "stay", targetBot, raw: body }
  if (match(/^(?:go|portal|next|up|warp|enter|advance)\b/)) return { action: "portal", targetBot, raw: body }
  if (match(/^(?:et|endless|tower)\b/)) return { action: "tower", targetBot, raw: body }
  if (match(/^(?:heal|heals|hp|sanc|sanctuary)\b/)) return { action: "heal", targetBot, raw: body }
  if (match(/^(?:res|rez|revive|resurrect)\b/)) return { action: "res", targetBot, raw: body }
  if (match(/^(?:sp|soul|exhale|mana)\b/)) return { action: "sp", targetBot, raw: body }
  if (match(/^(?:push|attack|kill|clear|aggro|aggressive|mvp|all in|burst)\b/)) return { action: "aggressive", targetBot, raw: body }
  if (match(/^(?:defensive|passive|safe|careful|back)\b/)) return { action: "defensive", targetBot, raw: body }
  if (match(/^(?:reset|respawn|town|bwing|abort|wipe)\b/)) return { action: "reset", targetBot, raw: body }
  if (match(/^(?:leave|dismiss|bye|disband)\b/)) return { action: "leave", targetBot, raw: body }
  if (match(/^(?:status|report|ready|check)\b/)) return { action: "status", targetBot, raw: body }
  if (match(/^(?:help|commands|\?)$/)) return { action: "help", targetBot, raw: body }
  // Asked for in a player's own words ("Hi Galen! buffs please"), so the name can stand anywhere (buffs.mjs).
  if (readBuffRequest(body, knownNames)) return { action: "buff", targetBot: targetBot ?? nameIn(body, knownNames), raw: body }
  return undefined
}

/** The orders the companion window may send a hired bot (world/service.mjs accepts only these), each a party command. */
export const companionOrders = ["follow", "stay", "aggressive", "defensive", "buff", "heal", "res", "sp", "portal", "tower", "reset"]

/**
 * The command a companion window order gives `botName`: the same as its word typed in party chat. The button once
 * sent the bare action, and when the buff command came to read the words of a request (buffs.mjs), it had none to
 * read and failed. Undefined for an order that is not a party command.
 */
export function companionCommand(order, botName) {
  const command = companionOrders.includes(order) ? parseCommand(order, [botName]) : undefined
  return command && command.action === order ? { ...command, targetBot: botName } : undefined
}

/** Picks a human-like reply when someone talks directly to a bot in public or whisper chat. */
export function socialReply(text, botName, jobName, random = Math.random) {
  const msg = (text.includes(" : ") ? text.slice(text.indexOf(" : ") + 3) : text).trim().toLowerCase()
  if (/\b(?:party|et|tower|mvp|boss|hunt|join)\b/.test(msg)) {
    return `Send me a party invite and I'm in! (${botName} the ${jobName})`
  }
  // A bot that can help has cast by now (bots.mjs `#onBuffRequest`), so nothing is promised here.
  const request = readBuffRequest(msg, [botName])
  if (request) {
    const songs = asksForSongs(request)
    if ((songs ? /bard|clown|dancer|gypsy/i : /priest/i).test(jobName)) return "I can't right now, sorry."
    return songs ? `You'll want a Bard or a Dancer for that, I'm a ${jobName}!` : "You'll want one of our Priests for that, I'm a " + jobName + "!"
  }
  if (/\b(?:thanks|thx|ty)\b/.test(msg)) {
    const replies = ["No problem!", "Anytime!", "Glad to help!"]
    return replies[Math.floor(random() * replies.length)]
  }
  if (/\b(?:hi|hello|hey|yo|sup|greetings)\b/.test(msg)) {
    const replies = ["Hey there!", "Hi! Need a hand with anything?", "Hello! Good to see you around."]
    return replies[Math.floor(random() * replies.length)]
  }
  return undefined
}

/**
 * Replaces the item links in a player's chat message with the item names, so the bots' optional AI chat doesn't get
 * the raw link code. `items` is the bots' item table by id.
 */
export function readableChat(text, items) {
  return itemLinkText(text, { item: id => items?.get(id) ?? { name: "an item" } })
}
