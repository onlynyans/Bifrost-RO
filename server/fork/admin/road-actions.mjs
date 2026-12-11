// @ts-check
// Bifrost fork, living world (spec 07, "The admin actions"): the record of events' two data actions, with no page.
// The upstream's admin server sends every POST to /api/world to `world.admin`, behind the admin token;
// `withRoadTalk` wraps that function as Town talk's actions do (talk-actions.mjs, which calls it), so a POST whose
// action begins with "roadTalk." is answered here and every other call goes on as it came.
// - `roadTalk.events` reads the day files directly, read-only, so it works whether or not the bot process runs;
//   today's records may be up to 5 seconds late.
// - `roadTalk.forget` leaves a request file for the bot process, the one writer of the society folder, which applies
//   it at its next 5-second tick, or at its next start, and writes the result beside it.
// Bad input is refused with a reason; nothing here reaches into bots or writes a record.
import { randomBytes } from "node:crypto"
import { dayOf, forgetRequests, readEvents, requestForget } from "../society/eventlog.mjs"

export const prefix = "roadTalk."
/** How many records one call returns by default, and at most. */
export const defaultLimit = 200
export const mostLimit = 2000

const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const mapPattern = /^[a-z0-9_@-]{1,40}$/i
/** A bot's username or a player's key ("<account id>/<name>"). */
const personPattern = /^(?:[a-z0-9]{1,23}|\d{1,10}\/[^\n]{1,24})$/i
const idPattern = /^[a-z0-9-]{1,40}$/

/** @param {string} message @param {number} [status] */
const refuse = (message, status = 400) => Object.assign(new Error(message), { status })
const isMap = (/** @type {unknown} */ value) => value !== null && typeof value === "object" && !Array.isArray(value)

/**
 * The actions for one checkout.
 * @param {string} root
 * @param {{ now?: () => number }} [options]
 */
export function createRoadActions(root, { now = Date.now } = {}) {
  /** @type {Record<string, (input: Record<string, any>) => Promise<unknown>>} */
  const actions = {
    async events(input) {
      const day = input.day ?? dayOf(now())
      if (typeof day !== "string" || !dayPattern.test(day)) throw refuse("day is a UTC day, YYYY-MM-DD")
      const folder = input.folder ?? "both"
      if (!["players", "bots", "both"].includes(folder)) throw refuse("folder is players, bots or both")
      for (const [field, pattern] of /** @type {const} */ ([["kind", /^[a-z]{1,20}$/i], ["map", mapPattern], ["person", personPattern], ["after", idPattern]])) {
        if (input[field] !== undefined && (typeof input[field] !== "string" || !pattern.test(input[field]))) throw refuse(`${field} is not one the record could hold`)
      }
      const limit = input.limit ?? defaultLimit
      if (!Number.isInteger(limit) || limit < 1 || limit > mostLimit) throw refuse(`limit is a whole number from 1 to ${mostLimit}`)
      const found = await readEvents(root, { day, folders: folder === "both" ? ["players", "bots"] : [folder], kind: input.kind, map: input.map, person: input.person, limit, after: input.after })
      return { version: 1, ...found, forgetting: (await forgetRequests(root)).filter(request => request.state !== "done") }
    },
    async forget(input) {
      const player = input.player
      if (typeof player !== "string" || !/^\d{1,10}\/[^\n]{1,24}$/.test(player)) throw refuse("player is a player's key: their account id and name, as 2000001/Name")
      const id = `${now().toString(36)}-${randomBytes(3).toString("hex")}`
      await requestForget(root, player, id)
      return { version: 1, id, state: "queued" }
    },
    async forgetting() {
      return { version: 1, requests: await forgetRequests(root) }
    },
  }
  return {
    /** @param {Record<string, any>} input  the request's JSON; its `action` begins with `prefix` */
    async run(input) {
      const name = String(input.action).slice(prefix.length)
      if (!Object.hasOwn(actions, name)) throw refuse(`unknown Road talk action ${name}`)
      try {
        return await actions[name](input)
      } catch (error) {
        if (Number.isInteger(/** @type {any} */ (error)?.status)) throw error
        throw refuse(`The record of events could not do that: ${error instanceof Error ? error.message : error}`, 500)
      }
    },
  }
}

/**
 * Wraps `world.admin` so the record's actions are answered here.
 * @param {{ admin: (method: string, input?: any) => Promise<any> }} world
 * @param {{ root: string, now?: () => number }} options
 */
export function withRoadTalk(world, { root, now }) {
  const before = world.admin
  if (typeof before !== "function") throw new Error("world.admin is no longer the admin's way in")
  const actions = createRoadActions(root, { now })
  world.admin = (method, input) => {
    const ours = method === "POST" && isMap(input) && typeof input.action === "string" && input.action.startsWith(prefix)
    return ours ? actions.run(input) : before.call(world, method, input)
  }
  return world
}
