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
// - CLIENT: the original client itself (kRO, 2025-06-04 build), windowed at 1024x768 at its default zoom against a local rAthena,
//   filmed losslessly at 60 frames a second and measured frame by frame: Bash from eight sides, Sonic Blow, Heal, damage taken, a
//   lucky dodge. Its lengths are the screen's own pixels, which is what 1x means here, so no ruler is assumed. Where CLIENT and
//   the CLIP disagree, CLIENT wins; it is a newer build than the 2000s game, and nothing older could be checked this way.
// - OPEN: not yet measured. The value stands until footage shows it.
//
// One size for everyone: a hit is drawn the same whoever deals or takes it (FOOT, every video).

/** Frames of 24 milliseconds: the page's clock counts in them. The values below are fitted to the CLIP's time at that pace. */
export const FRAME = 24
/** How many frames each lasts. LUCKY!! lasts as long as msg.act plays it; the page sets it. */
export const LASTS = {
  // CLIENT: still faintly seen 1.25 seconds in, gone by 1.3 (Bash, every side).
  hit: 54,
  // A total stays over the head until the next one replaces it (FOOT, Sonic Blow 13:18: 16086, then 24129, then 32172); how long
  // the last one stays is OPEN.
  total: 120,
  // Still faintly there after 1.75 seconds (FOOT, the heal at 0:50).
  heal: 120,
  // OPEN.
  miss: 80,
  lucky: 28,
}

const fade = (from, perFrame, frames) => Math.max(0, Math.min(1, (from - perFrame * frames) / 255))

/**
 * A blow `frames` frames in: `x` and `y` from the feet in the art's pixels (y up), `size` times its picture, `seen` from 0 to 1, and
 * for a critical its star, { size, seen, up } with `up` in the star's own pixels.
 */
export function poseOf(blow, frames, facing = 4) {
  if (blow.way === "hit") {
    const pose = {
      // CLIENT: it always drifts to the right of the screen, at an even 2.2 pixels a frame (2.0 to 2.3 in every fit), whichever
      // side the target stands on and whichever way it faces: Bash from the west, north-west, south-west and north-east, and with the
      // target turned away, all drift right. Where it starts sideways is OPEN (about over the target).
      x: 2.2 * frames,
      // CLIENT: it appears over an Orc Warrior's head, about 100 pixels over the feet (OPEN: whether that follows the target's
      // height), and is thrown up at about 10.5 pixels a frame, slowing evenly by 0.39 a frame: highest about 140 pixels up 0.65
      // seconds in, then falling as fast as it rose. A parabola fits every side to within 1 or 2 pixels.
      y: 100 + 10.5 * frames - 0.195 * frames * frames,
      // CLIENT: about 4 times its picture at first (2.85 times its rest), 0.26 smaller every frame, resting at 1.4 times from about
      // frame 10 (0.25 seconds). A critical's rest is OPEN.
      size: Math.max(4 - 0.26 * frames, 1.4),
      // OPEN: how it fades. CLIENT shows it whole at first and faint by 1.25 seconds; an even fade is assumed.
      seen: Math.max(0, 1 - frames / LASTS.hit),
    }
    // OPEN: the red star behind a critical, its colour, size and fade.
    if (blow.critical) {
      const size = Math.max(3 - 0.144 * frames, 1)
      pose.star = { size, seen: fade(255, 3.45, frames), up: 3 * size }
    }
    return pose
  }
  if (blow.way === "total") {
    // CLIENT (Sonic Blow): over the head, about 165 pixels over the feet, counting up with each hit at its rest size (1.4 times);
    // after the last hit it swells to about 3.4 times and rises slowly, 0.65 pixels a frame. Each count also pops briefly larger,
    // which this page does not draw yet. OPEN: how long it stays once the hits end, and its fade.
    return { x: 0, y: 165 + 0.65 * frames, size: Math.min(0.5 + 0.65 * frames, 3.4), seen: fade(250, 8, Math.max(0, frames - 90)) }
  }
  // FOOT (the heal at 0:50) and CLIENT (Heal on oneself): large over the head, then shrinking and rising straight up, never
  // sideways. OPEN: its pace.
  if (blow.way === "heal") return { x: 0, y: 54 + 0.8 * frames, size: Math.max(5 - 0.24 * frames, 1), seen: fade(250, 2, frames) }
  // FOOT (Battle Sage 0:59) and CLIENT (a lucky dodge scene): over the one missed, small, rising straight up, fast and high. OPEN:
  // its pace and fade.
  if (blow.way === "miss") return { x: 0, y: 54 + 2.4 * frames, size: 0.5, seen: fade(250, 3, frames) }
  // LUCKY!! does not move: the page plays msg.act over the head (numbers.mjs, luckyAt). FOOT: youtube.com/shorts/kbAvub2htK4 from 0:15.
  return { x: 0, y: 0, size: 1, seen: 1 }
}
