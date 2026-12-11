// @ts-check
// Bifrost fork, more bot classes (phase A): the switch for Whitesmith, Stalker, Clown and Gypsy bots, in the checkout
// it runs from. It writes .bifrost/world/classes/settings.json; the bot process reads it when it next starts (the
// host's next start, or the bots' restart), lays the classes over the roster and sets the chosen bots up again.
// Switching off sets them up as their parent class again (server/fork/classes/index.mjs). The status lists the
// choice the fork keeps; what each character was last set up as is its class in the game database.
//
//   node scripts/fork/classes.mjs on | off | status
import path from "node:path"
import { fileURLToPath } from "node:url"
import { readRecord, readSwitch, writeSwitch } from "../../server/fork/classes/index.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const [command = "status"] = process.argv.slice(2)

if (command === "on" || command === "off") {
  writeSwitch(root, command === "on")
  console.log(`More classes are ${command}. The bots pick this up when they next start.`)
} else if (command === "status") {
  console.log(`More classes are ${readSwitch(root) ? "on" : "off"}.`)
  for (const battleground of [false, true]) {
    const record = readRecord(root, battleground)
    if (!record) {
      console.log(`The ${battleground ? "battleground" : "world"} record cannot be read.`)
      continue
    }
    for (const [name, entry] of Object.entries(record.bots)) {
      console.log(`  ${name}: plays as ${entry?.playsAs}${battleground ? " (battleground)" : ""}`)
    }
  }
} else {
  console.error("Use: node scripts/fork/classes.mjs on | off | status")
  process.exitCode = 1
}
