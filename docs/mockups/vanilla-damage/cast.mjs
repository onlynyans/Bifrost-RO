// The stand-in for the game: who stands where and what they are doing at a moment of the clock, with players' names under their feet.
// Nothing here is part of the damage itself.
//
// The pictures are the host's own game art, drawn from the install into .bifrost/specimen-sprites/ (git-ignored) by
// extract-sprites.mjs beside this file, and never copied here. Without them the names still stand and the page says so.
const FOLDER = "/.bifrost/specimen-sprites/"
const FLINCH = 300
// How far into a swing the weapon reaches its target: the sixth of the eight pictures of a thrust. Read off the pictures.
const LANDS = 5 / 8
const FACINGS = { 3: "sw", 5: "se" }

export const manifest = await fetch(`${FOLDER}manifest.json`).then(answer => (answer.ok ? answer.json() : undefined)).catch(() => undefined)

const lengthOf = (look, pose, facing) => { const strip = manifest?.figures[look]?.poses[pose]?.[facing]?.strip; return strip ? strip.frames * strip.interval : 600 }

// Somebody's own blow plays their swing once, so that the weapon lands when the number appears.
function actingAt({ id, look, casts }, facing, events, at) {
  let before = -Infinity
  for (const [time, event] of events) {
    if (event.source !== id || event.source === event.target || event.type === "recovery") continue
    const pose = event.type === "attack" && !casts ? "attack" : "cast", long = lengthOf(look, pose, facing), takes = Math.min(long, Math.max(160, time - before)), start = time - takes * LANDS
    before = time
    if (at >= start && at < start + takes) return { pose, since: (at - start) * long / takes }
  }
  return undefined
}

function momentOf({ cast, events }, at) {
  return cast.map(person => {
    const facing = FACINGS[person.facing] ?? "s"
    let pose = person.pose ?? "stand", since = at
    const doing = actingAt(person, facing, events, at)
    if (doing) ({ pose, since } = doing)
    else for (const [time, event] of events) if (event.type === "attack" && event.target === person.id && event.damage > 0 && time <= at && at < time + FLINCH) { pose = "hurt"; since = at - time }
    return { ...person, facingName: facing, pose, since }
  })
}

/** Draws a fight at a moment on `place`. `art` is how many CSS pixels one pixel of the game's art takes. */
/** `down` is where the fight stands on the stage, as a share of its height: lower leaves room for numbers that climb. */
export function createCast(place, { down = 0.5 } = {}) {
  const figures = document.createElement("div"), names = document.createElement("div")
  figures.className = "cast-figures"
  names.className = "cast-names"
  place.prepend(figures, names)
  const drawn = new Map()
  let bodies = new Map()
  const whole = value => Math.round(value * devicePixelRatio) / devicePixelRatio

  function nodesOf(person) {
    if (!drawn.has(person.id)) {
      const figure = document.createElement("i"), name = document.createElement("span")
      figure.className = "cast-figure"
      name.className = "cast-name"
      name.textContent = person.player ? person.name : ""
      figures.append(figure)
      names.append(name)
      drawn.set(person.id, { figure, name })
    }
    return drawn.get(person.id)
  }

  return {
    draw(fight, at, art) {
      const middle = { x: place.clientWidth / 2, y: place.clientHeight * down }
      bodies = new Map()
      for (const person of momentOf(fight, at)) {
        const { figure, name } = nodesOf(person)
        const poses = manifest?.figures[person.look]?.poses
        const still = (poses?.[person.pose] ?? poses?.stand)?.[person.facingName] ?? poses?.stand.s
        const x = whole(middle.x + person.x * art), foot = whole(middle.y + person.y * art)
        if (still) {
          const { file, width, height, feet, frames = 1, interval = 100 } = still.strip ?? still
          const turn = Math.floor(person.since / interval)
          const step = person.pose === "attack" || person.pose === "hurt" ? Math.min(frames - 1, turn) : turn % frames
          Object.assign(figure.style, { left: `${whole(x - feet[0] * art)}px`, top: `${whole(foot - feet[1] * art)}px`, width: `${width * art}px`, height: `${height * art}px`,
            backgroundImage: `url("${FOLDER}${file}")`, backgroundSize: `${width * art * frames}px ${height * art}px`, backgroundPositionX: `${-step * width * art}px`, zIndex: Math.round(foot) })
        }
        name.style.transform = `translate(${whole(x - name.offsetWidth / 2)}px, ${whole(foot + 4 * art)}px)`
        bodies.set(person.id, { x, foot, top: foot - ((poses?.stand.s ?? poses?.stand[person.facingName])?.feet[1] ?? 80) * art, facing: person.facing })
      }
    },
    bodyOf: id => bodies.get(id),
    clear() { drawn.clear(); figures.replaceChildren(); names.replaceChildren(); bodies = new Map() },
  }
}
