// Standalone launcher (or opener when a host is already running) for the local-only Bifrost Admin Dashboard.
//
//   npm run admin
//   npm run admin -- --port 8100 --no-open
import { createWorldService } from "../server/world/service.mjs"
import { createPlayerPreferences } from "../server/player-preferences.mjs"
import path from "node:path"
import { findRunningAdmin, startAdmin } from "../server/admin.mjs"
import { findFreePort, openBrowser } from "../server/launcher.mjs"

const root = path.resolve(import.meta.dirname, "..")
const args = process.argv.slice(2)
const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

const requested = flag("--port")
if (!requested && !args.includes("--new")) {
  const running = await findRunningAdmin(root)
  if (running) {
    console.log(`Bifrost Admin (running host): ${running}`)
    if (!args.includes("--no-open")) openBrowser(running)
    process.exit(0)
  }
}

const port = requested ? Number(requested) : await findFreePort(8100)
const world = createWorldService({ root, preferences: createPlayerPreferences({ root }) })
await import("../addons/atelier/admin/talk-actions.mjs").then(atelier => atelier.withTownTalk(world, { root, log: console.log })).catch(error => console.warn(`The Town talk page is off: ${error?.message ?? error}`)) // Atelier: the Town talk page's actions (spec 01) wrap world.admin, as scripts/host.mjs does.
const admin = await startAdmin({ world, root, projectDir: root, port, log: console.warn })

console.log(`Bifrost Admin (local-only): ${admin.url}`)
console.log("Press Ctrl+C to stop.")
if (!args.includes("--no-open")) openBrowser(admin.url)

const stop = async () => {
  await admin.close()
  process.exit(0)
}
process.once("SIGINT", stop)
process.once("SIGTERM", stop)
