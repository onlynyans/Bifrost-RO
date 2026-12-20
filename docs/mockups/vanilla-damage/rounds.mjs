// Every version of the damage motion this folder has had, oldest first, so they can be held side by side while calibrating. Each
// round is the motion as it stood at that step: its own spacing, sizes, path, fade and lengths. Only rounds measured from the
// original game and its install are kept.
//
// A round gives `blows(fight)` (what is shown and when) and `pose(blow, frames, facing)`: `x` and `y` in pixels of the art from the
// feet (y up), or from the top of the head where `fromTop` is set, `size`, `seen`, and a critical's `star`. Rounds also say how far
// apart their digits stand (`pitch`) and how LUCKY!! is drawn (`lucky`: a word "rising", or "act" for msg.act in place).
import { blowsToday, poseToday } from "./bifrost-today.mjs"
import { blowsOf } from "./fight.mjs"
import { LASTS, poseOf } from "./new-arc.mjs"

// The first round measured in the iRO clip, before the up-or-down drift was split out: hits drift sideways by facing but climb the
// same whichever way they go. Everything else is as new-arc.mjs has it.
function clipPose(blow, frames, facing) {
  if (blow.way !== "hit") return poseOf(blow, frames, facing)
  const right = [1, 1, 1, 1, -1, -1, -1, -1][facing] ?? -1
  const now = poseOf(blow, frames, facing)
  return { ...now, x: right * (11 + 2 * frames), y: 43 + 4.4 * frames - 0.105 * frames * frames }
}

/** The rounds, oldest first after today's. `says` names it; `changed` says what that round changed. */
export const ROUNDS = [
  { key: "today", says: "Bifrost today", changed: "How Bifrost's own client moves numbers now: from over the head, rising 62 screen pixels in 1.1 s.", today: true, pitch: 8 },
  { key: "clip", says: "1. Measured in the iRO clip", changed: "Digits 13 apart; hits start on the chest at 4.5 times, climb about 46 pixels, fade by 1.4 s; two hits 0.192 s apart; the total sits 131 over the feet; LUCKY!! plays msg.act.", pitch: 13, lucky: "act",
    blows: fight => blowsOf(fight, { lasts: LASTS }), pose: clipPose },
  { key: "facing", says: "2. The climb by facing", changed: "The up-or-down drift split from the throw: about 46 pixels high drifting down, about 110 drifting up. Now.", pitch: 13, lucky: "act",
    blows: fight => blowsOf(fight), pose: poseOf },
]
ROUNDS.forEach(round => { if (round.today) Object.assign(round, { lucky: "word", blows: blowsToday, poseToday }) })
export const NEWEST = "facing"
