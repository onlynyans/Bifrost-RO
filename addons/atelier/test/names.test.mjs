// The fork's own bot names (addons/atelier/server/names.mjs): names read as a woman's or a man's, a bot's sex follows its
// name, Bards and Dancers get names that fit their job, and saved bots are brought in line once.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { botNames, planBattlegroundRoster, planRoster, quote } from "../../../server/bots/builds.mjs"
import { fitIdentities, fittingName, identityStatements, nameSex, sexedNames } from "../server/names.mjs"

test("a bot's name reads as its sex: written names by list, syllable names by their ending", () => {
  assert.equal(nameSex("Octavia"), "F")
  assert.equal(nameSex("Omar"), "M")
  assert.equal(nameSex("Lyra2"), "F")
  for (const either of ["Kaelin", "Rowan", "Wren", "Quinn", "Sage", "Robin"]) assert.equal(nameSex(either), undefined, either)
  assert.equal(nameSex("Selira"), "F")
  assert.equal(nameSex("Kalric"), "M")
  assert.equal(nameSex("Torel"), undefined)
  // Every listed name is one the roster really hands out (four letters or more), so no entry is a typo or dead.
  const roster = new Set(botNames.map(name => name.toLowerCase()))
  assert.deepEqual(sexedNames.filter(name => !roster.has(name)), [])
  // No name is in both lists.
  assert.equal(new Set(sexedNames).size, sexedNames.length)
  // Most names read as one sex; the rest (Rowan, Quinn, Torel...) suit either and leave the bot's sex to chance.
  const reads = botNames.filter(name => nameSex(name)).length
  assert.ok(reads > botNames.length * 0.6, `${reads} of ${botNames.length} names read as a sex`)
})

test("every new bot's sex fits its name, and Bards and Dancers get names that fit their job", () => {
  const roster = planRoster(1000)
  assert.equal(new Set(roster.map(bot => bot.name.toLowerCase())).size, roster.length, "names stay unique")
  for (const bot of roster) {
    const reads = nameSex(bot.name)
    if (reads) assert.equal(bot.sex, reads, `${bot.name} (${bot.job})`)
    if (bot.job === "Bard") assert.equal(bot.sex, "M")
    if (bot.job === "Dancer") assert.equal(bot.sex, "F")
    assert.equal(bot.identity, undefined)
  }
  // Only Bards and Dancers move off their place in the name list; the first twelve are as they always were.
  assert.deepEqual(roster.slice(0, 12).map(bot => bot.name), botNames.slice(0, 12))
})

test("a saved bot's sex follows its name, and a Bard or Dancer whose name does not fit is renamed, once", () => {
  const fresh = planRoster(40)
  const knight = fresh.findIndex(bot => bot.job === "Knight" && nameSex(bot.name))
  const dancer = fresh.findIndex(bot => bot.job === "Dancer")
  const saved = fresh.map(bot => ({ ...bot, ready: true }))
  const wrong = saved[knight].sex === "M" ? "F" : "M"
  saved[knight] = { ...saved[knight], sex: wrong }
  saved[dancer] = { ...saved[dancer], name: "Omar", username: "botomar" }

  const roster = planRoster(40, saved)
  assert.equal(roster[knight].sex, nameSex(roster[knight].name))
  assert.deepEqual(roster[knight].identity, { name: saved[knight].name, sex: wrong })
  assert.equal(roster[knight].name, saved[knight].name)
  // The Dancer keeps her account (and the memories kept under it) and gets a woman's or either name nobody has.
  assert.equal(roster[dancer].username, "botomar")
  assert.equal(roster[dancer].sex, "F")
  assert.notEqual(nameSex(roster[dancer].name), "M")
  assert.deepEqual(roster[dancer].identity, { name: "Omar", sex: "F" })
  assert.equal(new Set(roster.map(bot => bot.name.toLowerCase())).size, roster.length)
  // Untouched bots are kept exactly as saved.
  for (const [index, bot] of roster.entries()) if (index !== knight && index !== dancer) assert.equal(bot.identity, undefined)

  // Planning again before the host has written the change keeps the same change instead of renaming again.
  const again = planRoster(40, roster)
  assert.deepEqual(again[dancer], roster[dancer])
  // Once written (the host drops `identity`), the bots fit and nothing changes any more.
  const written = roster.map(({ identity, ...bot }) => bot)
  assert.ok(planRoster(40, written).every(bot => bot.identity === undefined))
})

test("a full saved roster renames its Bards and Dancers to names that read as their sex, not to leftovers", () => {
  // 500 bots use every written name, so renames come from syllable names with the sex's ending.
  const saved = planRoster(500).map(bot => ({ ...bot, ready: true }))
  const bards = saved.map((bot, index) => [bot, index]).filter(([bot]) => bot.job === "Bard" || bot.job === "Dancer").slice(0, 4)
  for (const [bot, index] of bards) saved[index] = { ...bot, name: bot.job === "Bard" ? `Lyra${index}` : `Omar${index}` }
  const roster = planRoster(500, saved)
  for (const [bot, index] of bards) {
    const renamed = roster[index]
    assert.equal(nameSex(renamed.name), bot.job === "Bard" ? "M" : "F", renamed.name)
    assert.doesNotMatch(renamed.name, /[aeiouy](ira|ia)$|rric$|[0-9]$/i, renamed.name)
  }
  assert.equal(new Set(roster.map(bot => bot.name.toLowerCase())).size, roster.length)

  // A free written name that reads as the sex comes first; with every listed name taken, a syllable name with the
  // sex's ending that no later bot will be given; nothing that reads as the other sex or as either.
  const all = new Set(botNames.map(name => name.toLowerCase()))
  assert.equal(fittingName("M", new Set([...all].filter(name => name !== "omar"))), "Omar")
  for (const sex of ["F", "M"]) {
    const made = fittingName(sex, all)
    assert.equal(nameSex(made), sex, made)
    assert.ok(!all.has(made.toLowerCase()), made)
    assert.doesNotMatch(made, /[aeiouy](ira|ia)$|rric$/i, made)
  }
})

test("the identity SQL changes the account's and the character's sex and name, found by account", () => {
  const sql = identityStatements({ username: "botomar", name: "O'Lyra", sex: "F" }, quote)
  assert.match(sql, /UPDATE login SET sex='F' WHERE userid='botomar';/)
  assert.match(sql, /UPDATE `char` SET name='O''Lyra', sex='F' WHERE account_id=\(SELECT account_id FROM login WHERE userid='botomar'\) AND char_num=0;/)
})

test("battleground Bards and Dancers get names that fit, and saved ones are renamed to fit", () => {
  const roster = planBattlegroundRoster(48)
  for (const bot of roster) {
    if (bot.job === "Bard") assert.notEqual(nameSex(bot.name), "F", bot.name)
    if (bot.job === "Dancer") assert.notEqual(nameSex(bot.name), "M", bot.name)
    if (nameSex(bot.name)) assert.equal(bot.sex, nameSex(bot.name), bot.name)
  }
  const dancer = roster.findIndex(bot => bot.job === "Dancer")
  const saved = roster.map(bot => ({ ...bot, ready: true }))
  saved[dancer] = { ...saved[dancer], name: "Kalric" }
  const replanned = planBattlegroundRoster(48, saved)
  const again = replanned.find(bot => bot.username === saved[dancer].username)
  assert.notEqual(nameSex(again.name), "M")
  assert.equal(again.identity?.name, "Kalric")
})

test("fitted names and sexes are written for bots whose account exists and whose character is let go, and kept for the others", async () => {
  // A stand-in for his database(): the bot logins, who is online, who owns which character name, and what is written.
  const sent = []
  let onlineChecks = 0
  const database = statement => {
    if (statement.startsWith("SELECT LOWER(userid) FROM login")) return [["botmade"], ["botbusy"]]
    if (statement.startsWith("SELECT COUNT(*)")) return [[String(++onlineChecks < 3 ? 2 : 1)]]
    if (statement.startsWith("SELECT LOWER(l.userid)")) return [["botbusy"]]
    if (statement.startsWith("SELECT LOWER(c.name)")) return [["lyra", "botother"], ["kalric", "botmade"]]
    sent.push(statement)
    return []
  }
  const roster = [
    { username: "botmade", name: "Lyra", sex: "F", identity: { name: "Kalric", sex: "M" } },
    { username: "botbusy", name: "Mira", sex: "F", identity: { name: "Mira", sex: "M" } },
    { username: "botnew", name: "Nell", sex: "F", identity: { name: "Nell", sex: "M" } },
    { username: "botplain", name: "Odo", sex: "M" },
  ]
  const names = new Set(["Kalric", "Mira", "Nell", "Odo"])
  const said = []
  let waited = 0
  const changed = await fitIdentities(roster, { root: "root", log: text => said.push(text), names, database, quote, wait: async () => { waited++ } })
  assert.equal(changed, true, "the host saves the roster again")
  assert.equal(waited, 60, "it waits a second at a time while the game server holds a character, and a minute at most for one that never goes")
  assert.equal(roster[0].name, "Lyra2", "a name another account's character holds gets a number")
  assert.equal(roster[0].identity, undefined)
  assert.deepEqual([...names].sort(), ["Lyra2", "Mira", "Nell", "Odo"], "his set of bot names follows the rename")
  assert.deepEqual(roster[1].identity, { name: "Mira", sex: "M" }, "a bot still online keeps its change for the next start")
  assert.equal(roster[2].identity, undefined, "a bot with no account yet is simply made that way")
  assert.equal(sent.length, 1)
  assert.equal(sent[0], identityStatements(roster[0], quote), "one write, for the bot that was ready")
  assert.match(said[0], /^Matched 1 bot\(s\) to the sex their name reads as, renaming 1 Bard\(s\) and Dancer\(s\) to fit their job; 1 still online will change at the next start\.$/)
  assert.equal(await fitIdentities([{ username: "botplain", name: "Odo", sex: "M" }], { root: "root", log() {}, names, database() { throw new Error("no question is asked when nothing is pending") }, quote }), false)
})

test("seam: the identities hook is one marked line right before his provisioning, and passes only what his runBots still declares", () => {
  const lines = readFileSync(new URL("../../../server/bots.mjs", import.meta.url), "utf8").split(/\r?\n/)
  const at = lines.findIndex(line => line.includes("hooks.fitIdentities("))
  assert.ok(at > 0 && lines.filter(line => line.includes("fitIdentities")).length === 1, "one line names it")
  assert.equal(lines[at].split(" // Atelier: ")[0], '  if (await import("../addons/atelier/server/upstream.mjs").then(atelier => atelier.hooks.fitIdentities(roster, { root, log, names, database, quote }), () => false)) await save()')
  // His provisioning (bots/provision.mjs since v0.11.0) writes characters next, so the fitted names are in the roster before it reads it.
  assert.match(lines[at + 1], /^  await provisionRoster\(\{ roster, .*\}\)$/, "his provisionRoster call is the next line")
  // A name the hook passes that his file no longer has would throw inside the hook's then(), past its fail-open: the bots would not start.
  const source = lines.join("\n")
  const body = source.slice(source.indexOf("export async function runBots({"))
  assert.match(body, /\n  url, token, count, root, log = console\.log,/, "root and log are runBots' own parameters")
  for (const declared of ["const roster = ", "const names = new Set(", "const save = "]) assert.ok(body.indexOf(declared) > 0 && body.indexOf(declared) < body.indexOf("hooks.fitIdentities("), `declared before the hook: ${declared}`)
  assert.match(source, /^import \{ database, provisionRoster \} from "\.\/bots\/provision\.mjs"$/m, "his database()")
  assert.match(source, /\n  planRoster, quote, roles, /, "his quote() is still imported from bots/builds.mjs")
})
