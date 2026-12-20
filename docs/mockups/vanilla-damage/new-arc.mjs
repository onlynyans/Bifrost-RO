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
  // CLIENT: it fades evenly from its first frame and is gone about 1.55 seconds in (Bash, three sides alike).
  hit: 64,
  // A total stays over the head until the next one replaces it (FOOT, Sonic Blow 13:18; CLIENT, Sonic Blow, a count every 0.2 s).
  // CLIENT (Sonic Blow with a long tail): the last one stays whole 2.3 seconds, then fades out in a quarter of a second.
  total: 106,
  // CLIENT (Heal on oneself): gone about 1.9 seconds in; FOOT agrees (still faintly there after 1.75 seconds, the heal at 0:50).
  heal: 79,
  // CLIENT (a lucky dodge scene): gone about 1.6 seconds in.
  miss: 66,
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
      // target turned away, all drift right, and so do north and south. Where it starts sideways is OPEN (about over the target).
      x: 2.2 * frames,
      // CLIENT: it appears about 100 pixels over the target's feet whatever the target's size: on a Poring, an Orc Warrior and a
      // Baphomet it peaks at the same height on the screen. It is thrown up at about 10.5 pixels a frame, slowing evenly by 0.39 a frame: highest about 140 pixels up 0.65
      // seconds in, then falling as fast as it rose. A parabola fits every side to within 1 or 2 pixels, and it already holds while
      // the number is still shrinking: the shrink and the flight start together on its first frame.
      y: 100 + 10.5 * frames - 0.195 * frames * frames,
      // CLIENT: about 4 times its picture at first (2.85 times its rest), 0.26 smaller every frame, resting at 1.4 times from about
      // frame 10 (0.25 seconds). A critical's rest is OPEN.
      size: Math.max(4 - 0.26 * frames, 1.4),
      // CLIENT: it fades evenly from its first frame: its black outline darkens the ground less by the same step every frame, in
      // a straight line to nothing at about 1.55 seconds.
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
    // CLIENT (Sonic Blow, two films): over the head, 135 to 170 pixels over the feet. Each count appears at a hit's rest size (1.4
    // times) and grows evenly to 3.2 times within 0.12 seconds (5 frames), then holds; the last rises slowly, 0.63 pixels a frame.
    // The last one stays whole 2.3 seconds (96 frames) and fades out in 10 (CLIENT, Sonic Blow with a long tail).
    return { x: 0, y: 150 + 0.63 * frames, size: Math.min(1.4 + 0.36 * frames, 3.2), seen: Math.max(0, Math.min(1, 1 - (frames - 96) / 10)) }
  }
  // CLIENT (Heal on oneself): over the head, about 95 pixels over the feet, at about 5.25 times its picture (3.75 times its rest),
  // shrinking evenly to rest (1.4 times) in 0.4 seconds, and rising straight up, never sideways, at a steady 1.1 pixels a frame.
  // Its fade is taken as even (OPEN).
  if (blow.way === "heal") return { x: 0, y: 95 + 1.1 * frames, size: Math.max(5.25 - 0.23 * frames, 1.4), seen: Math.max(0, 1 - frames / LASTS.heal) }
  // CLIENT (a lucky dodge scene): small, 0.7 times its picture (msg.spr's 49 by 16 drawn about 35 by 11, half a resting digit), about
  // 90 pixels over the feet, rising straight up at a steady 3.2 pixels a frame, about 200 pixels in all. When a monster missed the
  // player it showed over the monster, not over the player (an Orc Warrior and a Baphomet); this page still draws it over the one
  // missed until the player's own miss is filmed. Its fade is taken as even (OPEN).
  if (blow.way === "miss") return { x: 0, y: 90 + 3.2 * frames, size: 0.7, seen: Math.max(0, 1 - frames / LASTS.miss) }
  // LUCKY!! does not move: the page plays msg.act over the head (numbers.mjs, luckyAt). FOOT: youtube.com/shorts/kbAvub2htK4 from 0:15.
  return { x: 0, y: 0, size: 1, seen: 1 }
}
