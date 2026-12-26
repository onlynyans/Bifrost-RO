// When the party and guild under a name are requested (player-names.mjs): once for each player in view, and again when they
// come back.
import assert from "node:assert/strict"
import test from "node:test"
import { createPlayerNames } from "../player-names.mjs"

// A clock the test turns by hand: tick() runs the interval once, when there is one.
function setup() {
  let run
  const sent = []
  const view = new Set()
  const world = { ready: true, sent, view, tick: () => run?.(), running: () => Boolean(run) }
  world.names = createPlayerNames({
    request: id => sent.push(id),
    ready: () => world.ready,
    inView: id => view.has(id),
    timers: { setInterval: fn => { run = fn; return 1 }, clearInterval: () => { run = undefined } },
  })
  world.arrive = id => { view.add(id); world.names.seen(id) }
  world.leave = id => { view.delete(id); world.names.gone(id) }
  return world
}

test("a player in view is requested once, however often they are seen", () => {
  const world = setup()
  for (let n = 0; n < 3; n++) world.arrive(7)
  for (let n = 0; n < 3; n++) world.tick()
  world.arrive(7)
  world.tick()
  assert.deepEqual(world.sent, [7])
})

test("a player who leaves the view and comes back is requested again, so their guild shows again", () => {
  const world = setup()
  world.arrive(7)
  world.tick()
  world.leave(7)
  world.arrive(7)
  world.tick()
  assert.deepEqual(world.sent, [7, 7])
})

test("someone who comes and goes before their turn is requested once", () => {
  const world = setup()
  for (let n = 0; n < 4; n++) { world.arrive(7); world.leave(7) }
  world.arrive(7)
  for (let n = 0; n < 4; n++) world.tick()
  assert.deepEqual(world.sent, [7])
  assert.equal(world.running(), false)
})

test("players are requested one at a time, and one who has left is not", () => {
  const world = setup()
  for (const id of [1, 2, 3]) world.arrive(id)
  world.view.delete(2)
  world.tick()
  assert.deepEqual(world.sent, [1])
  world.tick()
  world.tick()
  assert.deepEqual(world.sent, [1, 3])
})

test("another map, or a warp within one, requests everyone again", () => {
  const world = setup()
  world.arrive(1)
  world.tick()
  world.names.clear()
  assert.equal(world.running(), false)
  world.arrive(1)
  world.tick()
  assert.deepEqual(world.sent, [1, 1])
})
