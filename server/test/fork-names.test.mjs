// The fork's own bot names (server/fork/names.mjs): names read as a woman's or a man's, a bot's sex follows its
// name, Bards and Dancers get names that fit their job, and saved bots are brought in line once.
import assert from "node:assert/strict"
import { test } from "node:test"
import { botNames, planBattlegroundRoster, planRoster, quote } from "../bots/builds.mjs"
import { fittingName, identityStatements, nameSex, sexedNames } from "../fork/names.mjs"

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
