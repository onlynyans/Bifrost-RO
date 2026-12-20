// New Arc: where a damage number is, how large and how faint, a number of frames after it appears, as the original game shows it.
// Everything is a plain function of the time, so the page can stop, step and go back. Lengths are in pixels of the game's art on
// screen (one pixel at 1x), with y pointing up from the feet.
//
// Where each value comes from:
// - CLIP: the original iRO, a Thief's Double Attack on a monster (youtube.com/watch?v=xRUaq1N1Uyo, 3:59.0 to 4:00.3), read pixel by
//   pixel at 1080p, both hits followed from first frame to last. The ruler is the digits themselves: 1.48 video pixels to one of
//   the art's, taking a resting hit as 1.2 times its picture (that rest size is the one assumption).
// - FOOT: footage of the original pre-renewal game. A Battle Sage (youtube.com/watch?v=im4skWN-7cw, 0:59 to 1:01), an Assassin's
//   Sonic Blow on an MVP (youtube.com/watch?v=gBANnClJYmY, 13:18 to 13:20), a heal (youtube.com/shorts/lxBwQydC7DE,
//   0:50), an iRO Chaos Mastersmith (youtube.com/shorts/gHZRg8xfL_I).
// - OPEN: not yet measured. The value stands until footage shows it.
//
// One size for everyone: a hit is drawn the same whoever deals or takes it (FOOT, every video).

/** Frames of 24 milliseconds: the page's clock counts in them. The values below are fitted to the CLIP's time at that pace. */
export const FRAME = 24
/** How many frames each lasts. LUCKY!! lasts as long as msg.act plays it; the page sets it. */
export const LASTS = {
  // CLIP: a third seen by frame 37 and fading evenly, so gone by frame 57.
  hit: 57,
  // A total stays over the head until the next one replaces it (FOOT, Sonic Blow 13:18: 16086, then 24129, then 32172); how long
  // the last one stays is OPEN.
  total: 120,
  // Still faintly there after 1.75 seconds (FOOT, the heal at 0:50).
  heal: 120,
  // OPEN.
  miss: 80,
  lucky: 28,
}

// A hit drifts along the ground away from the one hit, by the way they face: sideways, and up or down the screen. Server directions,
// 0 north and round to the left; [right, up]. CLIP: in two fights the hits went left, in one drifting down the screen and in the
// other up, so their climbs differed by half. Which way goes with which facing is OPEN.
const AWAY = [[1, -1], [1, -1], [1, 1], [1, 1], [-1, 1], [-1, 1], [-1, -1], [-1, -1]]

const fade = (from, perFrame, frames) => Math.max(0, Math.min(1, (from - perFrame * frames) / 255))

/**
 * A blow `frames` frames in: `x` and `y` from the feet in the art's pixels (y up), `size` times its picture, `seen` from 0 to 1, and
 * for a critical its star, { size, seen, up } with `up` in the star's own pixels.
 */
export function poseOf(blow, frames, facing = 4) {
  if (blow.way === "hit") {
    const [right, up] = AWAY[facing] ?? AWAY[4]
    const pose = {
      // CLIP: it starts on the chest, about 43 pixels over the feet, and drifts sideways at an even 2 pixels a frame. Where it
      // starts sideways is OPEN.
      x: right * (11 + 2 * frames),
      // CLIP: thrown up at 5.6 pixels a frame and slowing evenly, while drifting 1.2 pixels a frame up or down the screen. Drifting
      // down, it is highest 46 pixels up half a second in (3:59); drifting up, it climbs twice as fast (10:41) and peaks near 110.
      y: 43 + up * 1.2 * frames + 5.6 * frames - 0.105 * frames * frames,
      // CLIP: four and a half times its picture at first, 0.21 smaller every frame, resting from frame 16 on. A critical's rest is OPEN.
      size: Math.max(4.5 - 0.21 * frames, blow.critical ? 1.3 : 1.2),
      // CLIP: it fades evenly from its first frame.
      seen: Math.max(0, 0.98 - 0.0171 * frames),
    }
    // OPEN: the red star behind a critical, its colour, size and fade.
    if (blow.critical) {
      const size = Math.max(3 - 0.144 * frames, 1)
      pose.star = { size, seen: fade(255, 3.45, frames), up: 3 * size }
    }
    return pose
  }
  if (blow.way === "total") {
    // CLIP: over the head, about 131 pixels over the feet, three times its picture, full within a tenth of a second of starting small,
    // and rising slowly, 0.28 pixels a frame. It counts up with each hit (FOOT, Sonic Blow 13:18: 16086, then 24129, then 32172).
    // OPEN: how long it stays once the hits end, and its fade.
    return { x: 0, y: 131 + 0.28 * frames, size: Math.min(0.5 + 0.65 * frames, 3), seen: fade(250, 8, Math.max(0, frames - 90)) }
  }
  // FOOT (the heal at 0:50): large on the chest, then shrinking and rising slowly. OPEN: its pace.
  if (blow.way === "heal") return { x: 0, y: 54 + 0.8 * frames, size: Math.max(5 - 0.24 * frames, 1), seen: fade(250, 2, frames) }
  // FOOT (Battle Sage 0:59): over the one missed, small. OPEN: its rise and fade.
  if (blow.way === "miss") return { x: 0, y: 54 + 2.4 * frames, size: 0.5, seen: fade(250, 3, frames) }
  // LUCKY!! does not move: the page plays msg.act over the head (numbers.mjs, luckyAt). FOOT: youtube.com/shorts/kbAvub2htK4 from 0:15.
  return { x: 0, y: 0, size: 1, seen: 1 }
}
