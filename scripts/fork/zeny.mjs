// @ts-check
// Bifrost fork: the switch for refilling every bot's zeny to 5,000,000 at each start of the bot process
// (server/fork/zeny.mjs), in the checkout it runs from. It takes effect when the bots next start.
//
//   node scripts/fork/zeny.mjs on | off | status
import path from "node:path"
import { fileURLToPath } from "node:url"
import { readSwitch, writeSwitch } from "../../server/fork/zeny.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const [command = "status"] = process.argv.slice(2)

if (command === "on" || command === "off") {
  writeSwitch(root, command === "on")
  console.log(`The zeny refill is ${command}. The bots pick this up when they next start.`)
} else if (command === "status") {
  console.log(`The zeny refill is ${readSwitch(root) ? "on" : "off"}.`)
} else {
  console.error("Use: node scripts/fork/zeny.mjs on | off | status")
  process.exitCode = 1
}
