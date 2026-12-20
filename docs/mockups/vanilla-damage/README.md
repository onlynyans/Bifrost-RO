# Damage, as the original game draws it

## To be decided (work in progress)

- Confirm and tune the letter spacing. Some videos show the digits uncomfortably far apart, much more than remembered; check
  whether those videos are stretched, and take the camera's angle into account (in those, the screen is tilted down).
- Confirm and tune the arc's angle.
- Confirm and tune the attacks (their pace and which hits show).
- Check that the sounds are satisfying.

A specimen page that plays small fights and draws their damage as the original pre-renewal client does, so that it can be held
against footage of the original. It is complete in itself: nothing here imports from the other mockups, only from `client/`.

Open it through the mockups' server: `node docs/mockups/tools/ui-server.mjs`, then `/docs/mockups/vanilla-damage/`. Its Motion
choice (and the "[" and "]" keys) steps through every round; `rounds.html` shows them all at once.

| File | What it is |
|---|---|
| `numbers.mjs` | The install's own pictures (the digits sprite and `msg.spr`), each pixel times the kind's colour, as the game does. Nothing is cleaned or redrawn. |
| `new-arc.mjs` | New Arc: where a number is, its size and how faint it is, as a plain function of the frames since it appeared. |
| `bifrost-today.mjs` | How Bifrost's own client moves its numbers today (`client/render/scene.mjs`), for the page's Motion toggle. Same digits; only the movement differs. |
| `rounds.mjs`, `show.mjs` | Every version of the motion so far, oldest first, and the drawer both pages share. |
| `rounds.html`, `rounds-page.mjs`, `rounds.css` | Every round side by side: a row per round, a column per fight, on one clock. |
| `fight.mjs` | The fights, and what the original shows of each: hits, running totals, healing, Miss, LUCKY!!. |
| `cast.mjs` | The people and monsters, drawn from `.bifrost/specimen-sprites/` (git-ignored), and players' names. |
| `extract-sprites.mjs` | Draws those sprites from the install: `node docs/mockups/vanilla-damage/extract-sprites.mjs <server>`. |
| `page.mjs`, `index.html`, `page.css` | The page: choices, the clock, and the ground photographed by the game's own renderer. |

## Where the values come from

Every value is meant to be read off the original game: its own files in the install (the pictures, `msg.act`'s LUCKY!! animation)
and footage of the original pre-renewal game, named in the code with its timestamps. Nothing is taken from another project's code.
How a hit flies, shrinks and fades, and how a total grows and sits, were measured pixel by pixel in a clean clip of the original
iRO (a Thief's Double Attack, youtube.com/watch?v=xRUaq1N1Uyo at 3:59). `new-arc.mjs` marks OPEN what is not yet measured: which
way a hit drifts for each facing, a critical's star, how long the last total stays, how Miss and a heal rise, and the pace between
the hits of a skill.

Confirmed in footage of the original:

- The pictures, and no commas or minus signs.
- White dealt, red taken, yellow totals, green healing. (A critical's yellow and its star are not yet seen.)
- A hit pops in on the chest at four and a half times its size, shrinks to rest within 0.4 seconds, is thrown up while it drifts
  sideways and up or down the screen by the target's facing (peaking about 46 pixels up drifting down, about 110 drifting up), then falls, fading evenly until it is gone at about 1.4 seconds.
- The running total: yellow, three times its size, over the head, full within a tenth of a second, counting up with each hit.
- Miss over the one missed, small: red when your blow misses, white when something misses you.
- LUCKY!! plays the install's own `msg.act` over the head, at an emote's size, and goes where it is.
- A number's digits touch: they stand one digit picture's width apart (10 pixels), about three quarters of a digit's height,
  measured in the original client itself (a 2025 kRO build, filmed losslessly). Footage had read them a whole digit's height
  apart; the client does not bear that out.
- Every hit drifts to the right of the screen, whichever side the blow comes from (the original client, Bash from eight sides).
- Every hit is the same size, whoever deals or takes it.
