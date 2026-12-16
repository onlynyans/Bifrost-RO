// @ts-check
// Being understood (spec 02, phase 2a): the matcher on text alone. Normalising, the leading address read on the raw
// text, shorthand, "?" as a word of its own, "ar" only after the address is known, entities before bot names, a
// name out of hearing blocking a "you" question, the game-word list from the install's tables and
// propernouns.yaml, each intent and its form, blocking words, several entities with "to" and "from", one intent or
// nothing, polarity, and who "you" is in public and party chat. The install's names are the synthetic tables in
// data/understand-install, never a host's .bifrost.
import assert from "node:assert/strict"
import test from "node:test"
import { buildMatcher } from "../scripts/understand-harness.mjs"
import { lexiconFrom } from "../server/society/understand/content.mjs"
import { gameWords, installNames, readInstallTables } from "../server/society/understand/install.mjs"
import { createMatcher, youIs } from "../server/society/understand/match.mjs"
import { applyShorthand, compileShorthand, leadingAddress, stripPrefix, words } from "../server/society/understand/normalize.mjs"
import { installFixture } from "../scripts/understand-harness.mjs"

const roster = ["Mira", "Galen", "Juno", "Sage", "Odin", "Flora", "Miles", "Reed", "Cecil", "Aria"]
const { matcher, unit } = await buildMatcher({ roster })
const whisper = (/** @type {string} */ text, smith = false) => matcher.understand(text, { channel: "whisper", self: "Mira", hearing: ["Mira"], smith })
const near = ["Mira", "Galen", "Juno", "Miles"]
const say = (/** @type {string} */ text) => matcher.understand(`Tester : ${text}`, { channel: "public", hearing: near })
/** @param {import("../server/society/understand/match.mjs").Reading} reading */
const intent = reading => (reading.understood ? reading.intent : "none")
/**
 * The reading, which must be understood.
 * @param {import("../server/society/understand/match.mjs").Reading} reading
 * @returns {import("../server/society/understand/match.mjs").Understood}
 */
const got = reading => {
  if (!reading.understood) throw new assert.AssertionError({ message: `not understood: ${reading.reason}` })
  return reading
}

test("normalising: case, plain ASCII, runs of a letter, punctuation, and a ? as a word of its own", () => {
  assert.deepEqual(words("Where's the KAFRA???"), ["wheres", "the", "kafra", "?"])
  // A run of four or more is kept at three, so the shorthand can tell it from a word's own double letter ("reed").
  assert.deepEqual(words("pleeeeease bless me!!"), ["pleeease", "bless", "me"])
  assert.deepEqual(words("reed"), ["reed"])
  assert.deepEqual(words("blessing ?"), words("blessing?"))
  assert.deepEqual(words("is that +10?"), ["is", "that", "+10", "?"])
  assert.deepEqual(words("bless+agi"), ["bless", "agi"])
  assert.deepEqual(words("café time"), ["caf", "time"])
})

test("the prefix of public and party packets is stripped, with the speaker's own name", () => {
  assert.deepEqual(stripPrefix("Kafra : where is the kafra"), { speaker: "Kafra", body: "where is the kafra" })
  assert.deepEqual(stripPrefix("bless pls"), { speaker: undefined, body: "bless pls" })
  // A player named Kafra asking where the Kafra is still asks about the Kafra (spec 02, edge cases).
  assert.equal(intent(say("where is the kafra")), "where")
  assert.equal(matcher.understand("Kafra : where is the kafra", { channel: "public", hearing: near }).understood, true)
})

test("the leading address is read on the raw text, before normalising takes the comma away", () => {
  const names = new Map(roster.map(name => [name.toLowerCase(), name]))
  // "@Juno" is not an address: the game client sends a public line starting with "@" as a GM command.
  assert.equal(leadingAddress("@Juno what level are you", names), undefined)
  assert.deepEqual(leadingAddress("Juno, what level are you", names), { to: "Juno", rest: "what level are you" })
  assert.deepEqual(leadingAddress("galen: party?", names), { to: "Galen", rest: "party?" })
  // A bare first word is not the spec's leading form (his parseCommand takes it; the spec does not).
  assert.equal(leadingAddress("Juno what level", names), undefined)
  assert.equal(leadingAddress("Galeno, hi there", names), undefined)
  const reading = say("Juno, what level are you")
  assert.ok(reading.understood && reading.intent === "level" && reading.addressedTo === "Juno" && !reading.crowd)
})

test("shorthand maps what players type to one word, phrases first", () => {
  const shorthand = compileShorthand(unit.tables?.words.shorthand ?? {})
  const read = (/** @type {string} */ text) => applyShorthand(words(text), shorthand).map(token => token.word).join(" ")
  assert.equal(read("wat lvl r u"), "what level are you")
  assert.equal(read("where is the tool shop"), "where is the tooldealer")
  assert.equal(read("pls"), "please")
  assert.equal(read("wyd"), "what you doing")
  assert.equal(intent(whisper("agiii pls")), "buff")
  assert.equal(intent(whisper("pleeeeease bless me")), "buff")
  assert.equal(intent(say("what level are you Reed")), "none", "Reed stays a name out of hearing, not a stretched word")
})

test('"ar" is Adrenaline Rush only beside a buff word, when addressed, or whispered to a smith', () => {
  assert.equal(intent(whisper("ar pls")), "none")
  const smith = whisper("can i get AR", true)
  assert.ok(smith.understood && smith.intent === "buff" && smith.buffs.includes("adrenalineRush"))
  const beside = got(whisper("bless and ar please"))
  assert.ok(beside.understood && beside.buffs.includes("adrenalineRush") && beside.buffs.includes("blessing"))
  const addressed = say("Galen, ar please")
  assert.ok(addressed.understood && addressed.buffs.includes("adrenalineRush"))
  assert.equal(intent(say("ar you serious")), "none")
})

test("entities come before bot names: a town named like a bot is the town", () => {
  const juno = say("which way to juno")
  assert.ok(juno.understood && juno.intent === "where" && juno.place === "town:yuno" && juno.addressedTo === undefined)
  const temple = say("where is odin temple")
  assert.ok(temple.understood && temple.place === "dungeon:odintemple")
})

test("only bots in hearing are addressed, and a name not in hearing blocks a question about you", () => {
  const addressed = say("what level are you galen")
  assert.ok(addressed.understood && addressed.addressedTo === "Galen")
  assert.equal(intent(say("what level is Reed")), "none")
  assert.equal(intent(say("Reed what level are you")), "none")
  assert.equal(intent(whisper("what level is reed")), "none")
  // A place question about the crowd is not a "you" question, so a name elsewhere in it doesn't block it.
  assert.equal(intent(say("i heard from Reed the kafra moved, where is the kafra")), "where")
})

test("the game-word list comes from the install's names and propernouns.yaml, and a game word is never an address mid-message", async () => {
  const words = gameWords(await readInstallTables(installFixture), unit.tables?.properNouns)
  for (const word of ["flora", "orc warrior", "moonlight", "cecil", "kyrie", "knight", "prontera", "zweihander", "odin", "freyja"]) assert.ok(words.has(word), word)
  assert.ok(!words.has("hat") && !words.has("galen"))
  // Flora is a monster: a bot named Flora in hearing is never addressed by "flora" in the middle of a message. The
  // same matcher without the game-word list does address it, so the list is what decides.
  const context = /** @type {const} */ ({ channel: "public", hearing: ["Flora"] })
  const withList = got(matcher.understand("Tester : what level are you flora", context))
  assert.equal(withList.addressedTo, undefined)
  const bare = createMatcher(lexiconFrom(/** @type {import("../server/society/understand/content.mjs").Tables} */ (unit.tables), installNames(await readInstallTables(installFixture)).map), { roster })
  assert.equal(got(bare.understand("Tester : what level are you flora", context)).addressedTo, "Flora")
})

test("each intent and its form", () => {
  const cases = {
    "bless pls": "buff", "agi?": "buff", "can someone buff me": "buff", "kyrie me please": "buff", "bless agi": "buff",
    "do you have kyrie?": "hasBuff", "kyrie anyone?": "hasBuff", "anyone have assumptio": "hasBuff",
    "party?": "party", "wanna party": "party", "join me": "party", "pt pls": "party", "can I invite you": "party", "want to hunt together?": "party",
    "where is the kafra": "where", "wheres the tool shop": "where", "where can i buy pots": "where", "where do I change job to wizard": "where",
    "where can i get buffed": "where", "how do I get to orc dungeon": "where", "which way to geffen": "where", "where's the warper": "where",
    "what lvl are you": "level", "ur level?": "level", "what job are you": "level", "are you trans?": "level",
    "what are you using": "gear", "what weapon is that": "gear", "what cards do you have": "gear", "is that +10?": "gear", "check gear": "gear",
    "where are you going": "going", "wyd": "going", "what are you up to": "going", "where r u": "going",
    "are you a bot": "bot", "r u a bot": "bot", "bot?": "bot", "are you real": "bot", "are you human": "bot",
  }
  for (const [text, want] of Object.entries(cases)) assert.equal(intent(whisper(text)), want, text)
})

test("party takes a question or a request; follow me is party with follow", () => {
  const follow = whisper("follow me")
  assert.ok(follow.understood && follow.intent === "party" && follow.follow)
  const plain = whisper("wanna party")
  assert.ok(plain.understood && !plain.follow)
})

test("near misses fail their form or hit a blocked word", () => {
  for (const text of ["thanks for the heal", "agi or vit?", "is blessing worth maxing", "what job should i pick", "what level do i need for orc dungeon",
    "I love your hat", "I left the party", "where do you hunt", "dont buff me", "where were you yesterday", "nice gear", "lfp", "i have kyrie if u need"]) {
    assert.equal(intent(whisper(text)), "none", text)
  }
})

test("polarity: are you a bot is a yes question, are you human a no one", () => {
  const bot = whisper("are you a bot")
  const human = whisper("are you human")
  assert.ok(bot.understood && bot.ask === "bot")
  assert.ok(human.understood && human.ask === "human")
})

test("buffs and places are read as their ids", () => {
  const buffs = got(whisper("Mira can I get blessing and agi"))
  assert.equal(buffs.intent, "buff")
  assert.deepEqual([...buffs.buffs].sort(), ["agility", "blessing"])
  const job = whisper("where do I change job to wizard")
  assert.ok(job.understood && job.place === "job:wizard")
  const helper = whisper("where can i get buffed")
  assert.ok(helper.understood && helper.place === "healer")
})

test('several places: one after "from" is where the route starts; any other pair is not understood', () => {
  const route = whisper("how do i get to geffen from prontera")
  assert.ok(route.understood && route.place === "town:geffen" && route.from === "town:prontera")
  const route2 = whisper("how do i get from payon to orc dungeon")
  assert.ok(route2.understood && route2.place === "dungeon:orc" && route2.from === "town:payon")
  assert.equal(intent(whisper("where is the kafra or the tool dealer")), "none")
  assert.equal(intent(whisper("orc dungeon or byalan, where should i go")), "none")
})

test("an entity of another kind blocks an intent, and two intents in one message is not understood", () => {
  assert.equal(intent(whisper("where can i get blessing")), "none")
  assert.equal(intent(whisper("bless pls then party?")), "none")
  const both = whisper("what lvl are you and where are you going")
  assert.ok(!both.understood && both.reason === "two intents")
})

test("a long message is understood only when it is addressed", () => {
  const long = "hey everyone sorry to bother you all but could somebody please tell me where is the kafra"
  assert.equal(intent(say(long)), "none")
  assert.equal(intent(say(`Galen, ${long}`)), "where")
  assert.equal(intent(whisper(long)), "where")
})

test("text in another script is not understood", () => {
  assert.equal(intent(whisper("where is the kafra 。")), "none")
})

test("who 'you' is: the bot whispered; the bot addressed; one bot and no player near in public; one bot and one player in a party", () => {
  const level = got(whisper("what level are you"))
  assert.equal(youIs(level, { channel: "whisper", self: "Mira" }), "Mira")
  const crowd = got(say("what level are you"))
  assert.ok(crowd.crowd)
  assert.equal(youIs(crowd, { channel: "public", near: { bots: ["Galen"], players: 0 } }), "Galen")
  assert.equal(youIs(crowd, { channel: "public", near: { bots: ["Galen", "Juno"], players: 0 } }), undefined)
  assert.equal(youIs(crowd, { channel: "public", near: { bots: ["Galen"], players: 1 } }), undefined)
  const party = got(matcher.understand("Tester : what level are you", { channel: "party", hearing: ["Galen"] }))
  assert.equal(youIs(party, { channel: "party", party: { bots: ["Galen"], players: 0 } }), "Galen")
  assert.equal(youIs(party, { channel: "party", party: { bots: ["Galen"], players: 1 } }), undefined)
  // Places and buffs may be put to the crowd: they are not "you" questions.
  const where = say("where is the kafra")
  assert.ok(where.understood && !where.you)
})

test("a whisper's text is the player's own: a colon in it is not a packet's prefix", () => {
  assert.equal(intent(whisper("no : bless me")), "none")
  assert.equal(intent(whisper("lol : bless me pls")), "buff")
  assert.equal(intent(whisper("where is the kafra : )")), "where")
  // In public the prefix is the speaker's name, and goes.
  assert.equal(intent(say("bless me pls")), "buff")
})

test("a bare game-word name at the start is a word, not an address (spec 02, step 2)", () => {
  const sageNear = (/** @type {string} */ text) => matcher.understand(`Tester : ${text}`, { channel: "public", hearing: ["Sage", "Odin", "Juno"] })
  assert.equal(intent(sageNear("juno where kafra")), "none", "Juno the town and a Kafra are two places")
  const odin = got(sageNear("odin what level are you"))
  assert.ok(odin.intent === "level" && odin.addressedTo === undefined && odin.crowd)
  const sage = got(sageNear("sage job change where"))
  assert.ok(sage.intent === "where" && sage.place === "job:sage")
  assert.equal(got(sageNear("Sage, what level are you")).addressedTo, "Sage")
})

test("buff requests: an offer, stat talk, learning, a buff for someone else and a complaint are not requests", () => {
  for (const text of [
    "want me to buff you", "let me bless you", "want some agi?", "need agi? i can give", "i can bless you if you want",
    "anyone need agi?", "anyone need blessing", "anyone need a heal?", "who wants agi",
    "need more agi", "need 99 agi", "need agi 90", "agi 99 build",
    "i want to learn blessing", "can you teach me heal",
    "pls bless Aria", "bless aria pls", "bless Mira pls", "heal the tank pls", "kyrie on tank pls", "buff us pls",
    "kyrie saved me", "why you buff me", "thanks for the heal", "ty for the bless",
  ]) assert.equal(intent(say(text)), "none", text)
  for (const text of ["bless pls ty", "heal me up", "can you heal", "kyrie on me pls", "need agi", "agi pls"]) assert.equal(intent(whisper(text)), "buff", text)
})

test("the one-intent rule counts an intent its own block words stop: two things asked is not understood", () => {
  // Neither question is taken alone: the level question's own block word "party" no longer hides it.
  assert.equal(intent(whisper("party? also what level are you")), "none")
  assert.equal(intent(whisper("party? also what are you using")), "none")
  const both = whisper("what are you using and where is the kafra")
  assert.ok(!both.understood && both.reason === "two intents")
  assert.equal(intent(whisper("bless pls, where is the kafra")), "none")
  assert.equal(intent(whisper("where do i pay")), "none", "no alias pay for Payon")
})

test("are you a bot asks; you are a bot says; naming both a bot and a person gets a neutral answer", () => {
  assert.equal(intent(whisper("you are a bot")), "none")
  assert.equal(intent(whisper("this bot is dumb")), "none")
  assert.equal(got(whisper("are you real or a bot")).ask, "either")
  assert.equal(got(whisper("are you a bot")).ask, "bot")
})

test("review 7: who hears a public line is asked only when the line names a bot", () => {
  const never = () => {
    throw new Error("the hearing list was asked for")
  }
  assert.equal(matcher.understand("Tester : nice weather today", { channel: "public", hearing: never }).understood, false)
  assert.equal(matcher.understand("Tester : where is the kafra", { channel: "public", hearing: never }).understood, true)
  let asked = 0
  const reading = matcher.understand("Tester : Juno, what level are you", { channel: "public", hearing: () => (asked++, near) })
  assert.ok(reading.understood && reading.addressedTo === "Juno")
  assert.equal(asked, 1)
})
