// @ts-check
// Bifrost fork's own step in the upstream's roster planning (bots/builds.mjs `planRoster`): the saved bots it keeps
// are brought in line with the fork's town layout and names before homes are dealt. Called through one line there.
import { botNameFor, fitIdentity, fittingName } from "./names.mjs"
import { roleFor } from "./towns.mjs"

/**
 * The most world bots a host may run with the fork: 2,000 (the upstream's is 1,000). The names reach 2,100
 * (names.mjs), and the town layout's roles lean toward hunting past the first 1,000 (towns.mjs `roleFor`).
 */
export const maxBots = 2000

/**
 * Adjusts the saved bots `planRoster` keeps (`kept`, in place) and returns the names now spoken for:
 * - a bot from an older home layout takes the role the fork's layout deals it (towns.mjs `roleFor`), and so a new
 *   home after this;
 * - a bot whose sex does not fit its name is brought in line (names.mjs `fitIdentity`), a Bard or Dancer renamed.
 * The returned set holds every kept bot's name and the name inside its account (a renamed bot keeps its old
 * account), so a new bot's `bot<name>` account never collides with one already made (names.mjs `newBotName`).
 * @param {any[]} kept
 * @param {{ homeLayout: number, jobOf: (name: string) => { sex?: string, buffer?: boolean } | undefined, saved?: any[] }} upstream
 */
export function fitSavedBots(kept, { homeLayout, jobOf, saved = kept }) {
  const taken = new Set([...kept, ...saved].flatMap(bot => [bot.name.toLowerCase(), bot.username.toLowerCase().replace(/^bot/, "")]))
  kept.forEach((bot, index) => {
    // An apprentice of his v0.11.0 (bots/careers.mjs) hunts on a training field whatever the layout: it keeps its role.
    const role = bot.layout === homeLayout || bot.role === "battleground" || bot.career ? bot.role : roleFor(index, jobOf(bot.job))
    kept[index] = fitIdentity({ ...bot, role }, {
      fixed: jobOf(bot.job)?.sex,
      taken,
      rename: sex => fittingName(sex, taken) ?? botNameFor(index, { sex, taken }),
    })
  })
  return taken
}
