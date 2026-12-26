// Requests the details of the players in view from the server: the party, the guild and the position under a name.
//
// A player's arrival packet carries only the name and the guild's number. rAthena sends the rest (0x0a30, clif_name in
// src/map/clif.cpp) when a client requests it, or when it changes. The answer is dropped with the player who
// leaves the view, so it is requested again for someone who comes back.

/** Milliseconds between two requests, so a full town is not requested all at once. */
export const requestEvery = 50

/**
 * `request(id)` sends the request. `ready()` says whether to go on sending, and `inView(id)` whether the player is
 * still there.
 */
export function createPlayerNames({ request, ready, inView, timers = globalThis }) {
  const requested = new Set()
  const queue = []
  let timer

  function stop() {
    timers.clearInterval(timer)
    timer = undefined
  }

  function next() {
    if (!queue.length || !ready()) return stop()
    const id = queue.shift()
    if (inView(id)) request(id)
  }

  return {
    /** A player came into view: requested once until they leave it. */
    seen(id) {
      if (requested.has(id)) return
      requested.add(id)
      queue.push(id)
      timer ??= timers.setInterval(next, requestEvery)
    },

    /** A player left the view. */
    gone(id) {
      requested.delete(id)
      const at = queue.indexOf(id)
      if (at >= 0) queue.splice(at, 1)
    },

    /** Another map, a warp within one, or out of the game: nothing has been requested. */
    clear() {
      requested.clear()
      queue.length = 0
      stop()
    },
  }
}
