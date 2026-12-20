// Draws a fight's damage on a stage, in one round's motion (rounds.mjs): the numbers, words and LUCKY!!, each a canvas of the game's
// own pictures, placed in whole pixels of the screen. Both the specimen and the rounds page use it.
import { FRAME } from "./new-arc.mjs"
import { COLOURS, luckyAt, numberPicture, wordPicture } from "./numbers.mjs"

const canvasNamed = (canvas, className, index) => { canvas.className = className; if (index !== undefined) canvas.dataset.index = index; return canvas }

/** `layer` holds the numbers; `art()` is how many CSS pixels one pixel of the art takes. */
export function createShow(layer, pictures, art) {
  const shown = new Map()
  let round

  function nodeOf(blow) {
    if (!shown.has(blow)) {
      const node = document.createElement("div")
      node.className = "number"
      // Today's client draws no star behind a critical.
      if (blow.critical && blow.way === "hit" && !round.today) node.append(canvasNamed(wordPicture(pictures, "star", COLOURS.star), "star"))
      if (blow.way === "lucky" && round.lucky === "act") node.append(...[4, 5].map(index => canvasNamed(wordPicture(pictures, index), "layer", index)))
      else if (blow.way === "lucky") {
        // The bubble behind the word, both moved as one.
        if (round.lucky === "rising") node.append(canvasNamed(wordPicture(pictures, "bubble"), "star"))
        node.append(canvasNamed(wordPicture(pictures, "lucky"), "face"))
      } else {
        const colour = COLOURS[blow.colour]
        node.append(canvasNamed(blow.way === "miss" ? wordPicture(pictures, "miss", colour) : numberPicture(pictures, blow.value, colour, round.pitch), "face"))
      }
      layer.append(node)
      shown.set(blow, node)
    }
    return shown.get(blow)
  }

  // A picture centred on a point of the screen at a size, in whole pixels of the screen.
  function put(canvas, x, y, size) {
    const wide = canvas.width * art() * size, high = canvas.height * art() * size
    const whole = value => Math.round(value * devicePixelRatio) / devicePixelRatio
    Object.assign(canvas.style, { width: `${wide}px`, height: `${high}px`, transform: `translate(${whole(x - wide / 2)}px, ${whole(y - high / 2)}px)` })
  }

  function clear() { for (const node of shown.values()) node.remove(); shown.clear() }

  return {
    clear,
    /** Starts afresh in a round. */
    use(next) { clear(); round = next },
    draw(blows, at, bodyOf) {
      for (const blow of blows) {
        if (!(blow.start <= at && at < blow.ends)) { shown.get(blow)?.remove(); shown.delete(blow); continue }
        const body = bodyOf(blow.on)
        if (!body) continue
        const frames = (at - blow.start) / FRAME, node = nodeOf(blow)
        if (round.today) {
          // From just over the head, rising in pixels of the screen and drifting a little to one side.
          const pose = round.poseToday(blow, frames), face = node.querySelector(".face")
          put(face, body.x + pose.drift, body.top - pose.over * art() - pose.rise - face.height * art() * pose.size / 2, pose.size)
          face.style.opacity = pose.seen
          continue
        }
        if (blow.way === "lucky" && round.lucky === "act") {
          // msg.act's layers over the head, where its offsets put them.
          const layers = luckyAt(pictures, at - blow.start) ?? []
          for (const canvas of node.querySelectorAll(".layer")) {
            const each = layers.find(one => one.index === Number(canvas.dataset.index))
            canvas.hidden = !each
            if (each) { put(canvas, body.x + each.x * art(), body.top + each.y * art(), each.scale); canvas.style.opacity = each.seen }
          }
          continue
        }
        const pose = round.pose(blow, frames, body.facing)
        const x = body.x + pose.x * art(), y = (pose.fromTop ? body.top : body.foot) - pose.y * art()
        const face = node.querySelector(".face"), star = node.querySelector(".star")
        put(face, x, y, blow.way === "lucky" ? round.luckySize ?? pose.size : pose.size)
        face.style.opacity = pose.seen
        if (star) {
          const { size, seen, up } = pose.star ?? { size: blow.way === "lucky" ? round.luckySize ?? pose.size : pose.size, seen: pose.seen, up: 0 }
          put(star, x, y - up * art(), size)
          star.style.opacity = seen
        }
      }
    },
  }
}
