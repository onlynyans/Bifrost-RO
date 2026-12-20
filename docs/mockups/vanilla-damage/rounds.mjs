// Every version of the damage motion this folder has had, oldest first, so they can be held side by side while calibrating. Each
// round is the motion as it stood at that step: its own spacing, sizes, path, fade and lengths. Only rounds measured from the
// original game and its install are kept.
//
// A round gives `blows(fight)` (what is shown and when) and `pose(blow, frames, facing)`: `x` and `y` in pixels of the art from the
// feet (y up), or from the top of the head where `fromTop` is set, `size`, `seen`, and a critical's `star`. Rounds also say how far
// apart their digits stand (`pitch`) and how LUCKY!! is drawn (`lucky`: a word "rising", or "act" for msg.act in place).
import { blowsToday, poseToday } from "./bifrost-today.mjs"
import { blowsOf } from "./fight.mjs"
import { poseOf } from "./new-arc.mjs"

const fade = (from, perFrame, frames) => Math.max(0, Math.min(1, (from - perFrame * frames) / 255))
const FOOTAGE_LASTS = { hit: 57, total: 120, heal: 120, miss: 80, lucky: 28 }
// The footage rounds' pace: two hits 0.192 s apart (the iRO clip), more hits at Bifrost's own client's pace.
const footagePace = shown => (shown === 2 ? 192 : Math.min(130, Math.max(70, Math.floor(420 / shown))))

// The motion as footage of the original gave it (the iRO clip, youtube.com/watch?v=xRUaq1N1Uyo 3:59, with the rest size taken as
// 1.2): a hit drifts sideways and up or down the screen by facing, the total sits 131 over the feet. `split` is round 2's change,
// the up-or-down drift by facing; round 1 climbs the same whichever way it goes.
function footagePose(split) {
  const AWAY = [[1, -1], [1, -1], [1, 1], [1, 1], [-1, 1], [-1, 1], [-1, -1], [-1, -1]]
  return (blow, frames, facing = 4) => {
    if (blow.way === "total") return { x: 0, y: 131 + 0.28 * frames, size: Math.min(0.5 + 0.65 * frames, 3), seen: fade(250, 8, Math.max(0, frames - 90)) }
    if (blow.way !== "hit") return poseOf(blow, frames, facing)
    const [right, up] = AWAY[facing] ?? AWAY[4]
    const pose = {
      x: right * (11 + 2 * frames),
      y: split ? 43 + up * 1.2 * frames + 5.6 * frames - 0.105 * frames * frames : 43 + 4.4 * frames - 0.105 * frames * frames,
      size: Math.max(4.5 - 0.21 * frames, blow.critical ? 1.3 : 1.2),
      seen: Math.max(0, 0.98 - 0.0171 * frames),
    }
    if (blow.critical) { const size = Math.max(3 - 0.144 * frames, 1); pose.star = { size, seen: fade(255, 3.45, frames), up: 3 * size } }
    return pose
  }
}

/** The rounds, oldest first after today's. `says` names it; `changed` says what that round changed. */
export const ROUNDS = [
  { key: "today", says: "Bifrost today", changed: "How Bifrost's own client moves numbers now: from over the head, rising 62 screen pixels in 1.1 s.", today: true, pitch: 8 },
  { key: "clip", says: "1. Measured in the iRO clip", changed: "Digits 13 apart; hits start on the chest at 4.5 times, climb about 46 pixels, fade by 1.4 s; two hits 0.192 s apart; the total sits 131 over the feet; LUCKY!! plays msg.act.", pitch: 13, lucky: "act",
    blows: fight => blowsOf(fight, { lasts: FOOTAGE_LASTS, pace: footagePace }), pose: footagePose(false) },
  { key: "facing", says: "2. The climb by facing", changed: "The up-or-down drift split from the throw: about 46 pixels high drifting down, about 110 drifting up.", pitch: 13, lucky: "act",
    blows: fight => blowsOf(fight, { lasts: FOOTAGE_LASTS, pace: footagePace }), pose: footagePose(true) },
  { key: "client", says: "3. Measured in the client", changed: "Filmed in the original client: digits touching (10 apart); hits pop at 4 times over the head, rest at 1.4, always drift right, peak 140 up at 0.65 s, fade evenly to nothing by 1.55 s, drift right or left by the target's facing; each count of the total grows to 3.2; Miss is small (0.7), over the one who swung, rising straight up. Now.", pitch: 10, lucky: "act",
    blows: fight => blowsOf(fight), pose: poseOf },
]
ROUNDS.forEach(round => { if (round.today) Object.assign(round, { lucky: "word", blows: blowsToday, poseToday }) })
export const NEWEST = "client"
