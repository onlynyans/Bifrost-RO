// What the page plays: small fights told as the game's own events at moments of a clock, and what the original shows of each.
//
// The events are the ones client/map-events.mjs makes: attack { source, target, damage, hits, critical, lucky, skill },
// skillEffect { source, target, amount } for healing, recovery { target, stat, amount } for a potion. The amounts are made up and
// each is one the server can send. How many hits a skill is shown as is rAthena's pre-renewal skill_db.yml at the pinned commit
// (Sonic Blow 8, Double Attack 2); the server sends one amount and the number of hits to show it as (clif.cpp, clif_damage).
// Ivo, Kael and Una are the host's own characters.
import { FRAME, LASTS } from "./new-arc.mjs"

const ME = 1, FOE = 10
const you = { id: ME, name: "Ivo", look: "ivo", player: true, x: -62, y: 60, facing: 5, pose: "ready" }
const boss = { id: FOE, name: "Baphomet", look: "baphomet", x: 52, y: 40, facing: 3 }
const orc = { id: FOE, name: "Orc Warrior", look: "orc-warrior", x: 48, y: 44, facing: 3 }
const kael = { id: 2, name: "Kael", look: "kael", player: true, x: -104, y: 168, facing: 5, pose: "ready", casts: true }
const una = { id: 3, name: "Una", look: "una", player: true, x: 70, y: 172, facing: 5, pose: "ready" }

const hit = (source, target, damage, more = {}) => ({ type: "attack", source, target, damage, hits: 1, ...more })
const deal = (damage, more) => hit(ME, FOE, damage, more)
const take = (damage, more) => hit(FOE, ME, damage, more)
const heal = (source, target, amount) => ({ type: "skillEffect", source, target, skill: 28, amount })
const potion = (amount, stat = "hp") => ({ type: "recovery", source: ME, target: ME, stat, amount })
const run = (from, step, makes) => makes.map((event, index) => [from + index * step, event])

const ring = [["Orc Warrior", "orc-warrior", 96, 24], ["Poring", "poring", 66, 118], ["Spore", "spore", -86, 128], ["Hornet", "hornet", -118, 22], ["Poring", "poring", 8, -58]]
  .map(([name, look, x, y], index) => ({ id: 20 + index, name, look, x, y, facing: x > 0 ? 3 : 5 }))

// A fight with everything in it, written out by a fixed rule so that it is the same every time.
const busy = (() => {
  const events = []
  const roll = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(41)
  for (let at = 400; at < 11000; at += 400) {
    if ((at > 3500 && at < 4700) || (at > 7300 && at < 8300)) continue
    const luck = roll()
    events.push([at, deal(luck < 0.12 ? 0 : Math.round(780 + roll() * 260) * (luck > 0.84 ? 2 : 1), { critical: luck > 0.84 })])
  }
  events.push([3700, deal(12480, { hits: 8, skill: 136 })])
  for (const [index, id] of [FOE, 21, 22].entries()) events.push([7500, hit(ME, id, [3120, 4205, 3980][index], { skill: 7 })])
  for (let at = 700; at < 11000; at += 1300) events.push([at, take(at === 5900 ? 2310 : Math.round(420 + roll() * 380))])
  for (let at = 1000; at < 11000; at += 900) events.push([at, hit(21, ME, roll() < 0.4 ? 0 : Math.round(90 + roll() * 60))])
  for (let at = 600; at < 11000; at += 700) events.push([at, hit(3, FOE, Math.round(520 + roll() * 200))])
  for (const at of [2600, 6500, 9800]) events.push([at, heal(2, ME, 1284)])
  events.push([6200, potion(325)], [9100, potion(40, "sp")], [5000, hit(FOE, 3, 911)], [5600, heal(2, 3, 1284)])
  return events.sort(([a], [b]) => a - b)
})()

export const CASES = {
  hit: { says: "Hit", length: 2600, cast: [you, boss], events: [[500, deal(842)]] },
  critical: { says: "Critical", length: 3000, cast: [you, boss], events: [[500, deal(1764, { critical: true })]] },
  miss: { says: "Miss and Lucky", length: 3600, cast: [you, boss], events: [[500, deal(0)], [1900, take(0, { lucky: true })]] },
  taken: { says: "Damage taken", length: 3800, cast: [you, boss], events: [[500, take(486)], [1500, take(2310)]] },
  healing: { says: "Healing", length: 4200, cast: [you, boss, kael], events: [[400, take(1120)], [900, heal(2, ME, 1284)], [1700, potion(325)], [2300, potion(40, "sp")]] },
  two: { says: "Two hits", length: 3000, cast: [you, orc], events: [[500, deal(1684, { hits: 2 })]] },
  eight: { says: "Eight hits", length: 4000, cast: [you, boss], events: [[500, deal(12480, { hits: 8, skill: 136 })]] },
  // Cold Bolt at level 10 is ten hits (skill_db.yml); cast again and again it leaves a long, even trail, as a Battle Sage's bolts do in
  // official footage (youtube.com/watch?v=im4skWN-7cw at 1:01).
  bolts: { says: "Bolts", length: 6400, cast: [{ ...you, casts: true }, boss], events: run(500, 1300, [7440, 6950, 7440, 7120].map(damage => deal(damage, { hits: 10, skill: 14 }))) },
  others: { says: "Other people", length: 3600, cast: [you, boss, una], events: [[300, hit(3, FOE, 611)], [650, deal(842)], [1000, hit(3, FOE, 587)], [1350, deal(877)], [1700, hit(3, FOE, 4960, { hits: 8, skill: 136 })], [2050, hit(FOE, 3, 733)]] },
  area: { says: "Area skill", length: 3000, cast: [{ ...you, x: -8, y: 46 }, ...ring], events: ring.map(({ id }, index) => [500, hit(ME, id, [2140, 3980, 3215, 0, 4102][index], { skill: 7 })]) },
  fast: { says: "Fast run", length: 4600, cast: [you, boss], events: run(400, 190, [842, 877, 0, 815, 1764, 861, 838, 890, 0, 854, 1702, 829, 866, 847, 871].map((damage, index) => deal(damage, { critical: index === 4 || index === 10 }))) },
  busy: { says: "Busy fight", length: 11800, cast: [you, { ...boss, x: 46, y: 30 }, { ...orc, id: 21, x: -150, y: 4, facing: 5 }, { ...ring[1], id: 22, x: 0, y: 128, facing: 3 }, { ...kael, x: -120, y: 176 }, { ...una, x: 120, y: 150 }], events: busy },
}

// How far apart the hits of one blow are shown. Two hits stand 8 frames apart (0.192 seconds) whatever the attacker's speed: the
// original iRO, a Thief's Double Attacks across a whole levelling video (youtube.com/watch?v=xRUaq1N1Uyo at 3:59, 5:03, 10:41, 15:05
// and 17:59), all 0.2 seconds apart while the swings themselves came faster. The original client agrees: a Thief's Double Attacks
// on an Orc Warrior pop in 167 to 216 ms apart, about 195 on average (a 2025 kRO build, filmed at 60 frames a second), and Sonic
// Blow's counts come every 0.2 seconds. Bolts and other many-hit skills are OPEN; until they are measured they keep
// Bifrost's own client's pace (client/render/scene.mjs), and at most ten.
const MOST_HITS = 10
export const paceOf = shown => (shown === 2 ? 192 : Math.min(130, Math.max(70, Math.floor(420 / shown))))

/**
 * Everything the original shows of a fight, each with `start` in milliseconds, `way` (hit, total, heal, miss, lucky), `on` (whose
 * feet it stands at), and `ends`. A running total ends when the next one over the same head begins.
 */
export function blowsOf({ cast, events }, { lasts = LASTS, pace = paceOf, missColours = true } = {}) {
  const player = new Set(cast.filter(each => each.player).map(each => each.id))
  const blows = []
  for (const [time, event] of events) {
    const on = event.target
    if (event.type === "recovery" || event.type === "skillEffect") {
      if (event.amount > 0) blows.push({ start: time, way: "heal", on, value: event.amount, colour: event.stat === "sp" ? "spirit" : "healed" })
      continue
    }
    if (event.type !== "attack") continue
    // A Miss shows over the one who swung, not the one missed (the original client: the player's misses over the player, an Orc
    // Warrior's and a Baphomet's over them); LUCKY!! shows over the one who dodged.
    if (!(event.damage > 0)) {
      const over = event.lucky ? on : event.source ?? on
      blows.push({ start: time, way: event.lucky ? "lucky" : "miss", on: over, colour: missColours && !player.has(on) ? "missedThem" : "missedYou" })
      continue
    }
    // White on a monster, red on a player, yellow for a critical on anyone (footage named in new-arc.mjs and numbers.mjs).
    const colour = event.critical ? "critical" : player.has(on) ? "taken" : "dealt"
    const shown = Math.min(event.hits || 1, MOST_HITS)
    if (shown < 2) { blows.push({ start: time, way: "hit", on, value: event.damage, colour, critical: event.critical }); continue }
    const each = Math.max(1, Math.floor(event.damage / event.hits))
    for (let index = 0; index < shown; index++) {
      const start = time + index * pace(shown)
      blows.push({ start, way: "hit", on, value: each, colour, critical: event.critical })
      // Each hit puts up the total so far, and the last puts up the whole amount.
      blows.push({ start, way: "total", on, value: index + 1 === shown ? event.damage : each * (index + 1), colour: "total" })
    }
  }
  blows.sort((a, b) => a.start - b.start)
  for (const blow of blows) blow.ends = blow.start + lasts[blow.way] * FRAME
  for (const blow of blows.filter(each => each.way === "total")) {
    const next = blows.find(each => each.way === "total" && each.on === blow.on && each.start > blow.start)
    if (next) blow.ends = Math.min(blow.ends, next.start)
  }
  return blows
}
