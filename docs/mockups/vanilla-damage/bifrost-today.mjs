// How Bifrost's own client moves damage numbers today, to hold beside New Arc. Only the movement and timing are copied from
// client/render/scene.mjs (#float, the floaters in #updateTags and the multi-hit split in the attack handling); the numbers are still
// drawn in the game's own digits, so the two can be compared on movement alone.
//
// Today every number rises from over the head for 1.1 seconds, quickly and then slowly, 62 pixels of the screen in all, while it
// drifts up to 17 pixels to one side at random. It starts 1.45 times its size and is its own size after the first eighth. It stays
// whole for two thirds of its time and fades over the last third. Several hits are shown 70 to 130 milliseconds apart, and the total
// comes once, after the last hit, a little higher.
import { FRAME } from "./new-arc.mjs"

const LENGTH = 1100

/** The fight's events as Bifrost's client shows them today: each with `start`, `way`, `on`, `value`, `colour` and `ends`. */
export function blowsToday({ cast, events }) {
  const player = new Set(cast.filter(each => each.player).map(each => each.id))
  const blows = []
  for (const [time, event] of events) {
    const on = event.target
    if (event.type === "recovery" || event.type === "skillEffect") {
      if (event.amount > 0) blows.push({ start: time, way: "heal", on, value: event.amount, colour: event.stat === "sp" ? "spirit" : "healed" })
      continue
    }
    if (event.type !== "attack") continue
    if (!(event.damage > 0)) { blows.push({ start: time, way: event.lucky ? "lucky" : "miss", on, colour: player.has(on) ? "missedYou" : "missedThem" }); continue }
    const colour = event.critical ? "critical" : player.has(on) ? "taken" : "dealt"
    const hits = Math.min(event.hits || 1, 10)
    if (hits < 2) { blows.push({ start: time, way: "hit", on, value: event.damage, colour, critical: event.critical }); continue }
    const spacing = Math.min(130, Math.max(70, Math.floor(420 / hits)))
    const each = Math.max(1, Math.floor(event.damage / event.hits))
    for (let index = 0; index < hits; index++) blows.push({ start: time + index * spacing, way: "hit", on, value: each, colour, critical: event.critical })
    blows.push({ start: time + hits * spacing + 40, way: "total", on, value: event.damage, colour: "total" })
  }
  blows.sort((a, b) => a.start - b.start)
  // Today's drift is random; here it is drawn from the blow's own place in the fight, so it is the same every time it plays.
  blows.forEach((blow, index) => { blow.ends = blow.start + LENGTH; blow.drift = ((index * 7919) % 100 / 100 - 0.5) * 34 })
  return blows
}

/**
 * A blow `frames` frames in, as today: `rise` and `drift` in pixels of the screen from just over the head (`over`: how far over it
 * starts, in pixels of the art), `size` times its picture and `seen`.
 */
export function poseToday(blow, frames) {
  const age = Math.min(1, (frames * FRAME) / LENGTH)
  return {
    over: blow.way === "total" ? 15 : 4,
    rise: 62 * (1 - (1 - age) ** 2),
    drift: blow.way === "total" ? 0 : blow.drift * age,
    size: age < 0.12 ? 1.45 - (age / 0.12) * 0.45 : 1,
    seen: age < 0.66 ? 1 : Math.max(0, 1 - (age - 0.66) / 0.34),
  }
}
