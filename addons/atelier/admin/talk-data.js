// Atelier (spec 01, "The Town talk page"): the data side of the Town talk page. It calls the
// Town talk admin actions (addons/atelier/admin/talk-actions.mjs: POST /api/world, action "townTalk.<name>", behind
// the admin token) and gives back plain data, with two small readings of it that any page needs: the layer's
// state in one word, and whether the bots use the saved settings. It draws nothing and never touches the
// document, so it outlives the draft page (talk-draft.js) when Bifrost's interface is reworked: the new page
// imports this file as it is. A server test runs it against a made-up fetch.

/** Where the admin page keeps the token for this tab (server/admin-ui/admin.js). */
export const tokenKey = "bifrost-admin-token"

/**
 * The Town talk settings, by the names the settings file uses (addons/atelier/server/society/settings.mjs). Being
 * understood's section of the same file (`understood`) has a block and an action of its own.
 */
export const settingNames = Object.freeze(["townTalk", "fixedGapSeconds", "shortestGapSeconds", "noRepeatMinutes", "exchangeShare", "askedShare", "castVisitors", "playUnreviewed", "logDays", "logMegabytes", "siegeSchedule", "siegeTimeZone"])

/**
 * The admin token of this tab: from the address (#admin=...), which is then cleaned and remembered for the tab as
 * the admin page does, or from what the admin page remembered.
 */
export function pageToken({ location = globalThis.location, storage = globalThis.sessionStorage, history = globalThis.history } = {}) {
  const found = new URLSearchParams(location.hash.replace(/^#/, "")).get("admin")
  if (!found) return storage.getItem(tokenKey) ?? ""
  storage.setItem(tokenKey, found)
  history.replaceState(null, "", location.pathname)
  return found
}

/**
 * The Town talk actions as functions that return plain data. A refusal is thrown as an Error with the server's
 * reason as its message and the reply's `status`; a request that never reached the server has `status` 0.
 * @param {{ token: string, fetch?: typeof fetch, address?: string }} options
 */
export function createTalkData({ token, fetch = globalThis.fetch.bind(globalThis), address = "/api/world" }) {
  const ask = (action, input = {}) => send(`townTalk.${action}`, input)
  async function send(action, input = {}) {
    let response
    try {
      response = await fetch(address, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, action }),
      })
    } catch {
      throw Object.assign(new Error("The admin server is not answering."), { status: 0 })
    }
    const value = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(new Error(value.error ?? `The request failed (${response.status}).`), { status: response.status })
    return value
  }
  return {
    /** The layer's state, the saved settings, the maps with their line counts and, when `map` is named, that map's live feed. */
    live: map => ask("live", map ? { map } : {}),
    /** The cards with their lines, what was refused and why, what is not checked yet, and his lines not yet tagged. */
    content: () => ask("content"),
    /** The days and towns the record holds; with both named, that day's records for that town. */
    record: (day, map) => ask("record", day && map ? { day, map } : {}),
    /** Saves the settings named; gives back what the file holds now. One bad value refuses the whole save. */
    save: settings => ask("save", { settings }).then(reply => reply.saved),
    /** Strikes a card (`struck` true) or takes the strike back; gives back what the file holds now. */
    strike: (card, struck) => ask("strike", { card, struck }).then(reply => reply.saved),
    /** Saves the Being understood settings named (spec 02); gives back its section of the file as it is now. */
    saveUnderstood: settings => send("understood.save", { settings }).then(reply => reply.saved),
    /** Saves the Being noticed settings named (spec 02, phase 2f); gives back its section of the file as it is now. */
    saveNoticed: settings => send("noticed.save", { settings }).then(reply => reply.saved),
  }
}

/**
 * The layer's state in one word, from a `live` answer:
 * - "neverRan": Town talk has not run on this host;
 * - "stopped": the bot process is not running;
 * - "switchedOff": it switched itself off after repeated errors (`live.state.switchedOff` says why);
 * - "noLock": another bot process holds its files;
 * - "on": Town talk plays;
 * - "refused": the switch is on, but the content failed its checks, so nothing plays;
 * - "off": the switch is off.
 */
export function layerState(live) {
  if (!live.process.everRan) return "neverRan"
  if (!live.process.running) return "stopped"
  const mode = live.state.mode
  if (mode === "switchedOff" || mode === "noLock" || mode === "on") return mode
  return live.state.settings?.townTalk && !live.state.content?.good ? "refused" : "off"
}

/** Whether the running bots use the settings the file holds, from a `live` answer; false while they are not running. */
export function settingsApplied(live) {
  return live.process.running && settingNames.every(name => live.saved.settings[name] === live.state.settings?.[name])
}
