// @ts-check
// Atelier: the Population Engine add-on against a running game server (addons/population-engine/qa.md, L1 to L8).
// Opt-in: it runs only when BIFROST_POPULATION_LIVE is set, to the test world's checkout or to "slot2" for the folder
// slot 2's game container was started from, and only after addons/population-engine/scripts/population-live.mjs has proven that world
// is the second test-world slot (project bifrost-test-2, ports 26900, 26121, 25121 and 28099). Without the variable
// every test skips, so `npm test` and CI pass over it. Modelled on client/test/rathena.test.mjs: one administrator
// character, made fresh, plays through slot 2's own bridge with the client's session code, and its rights are taken
// back at the end. It changes nothing in the world but its own character, party and a few zeny and items.
//
//   BIFROST_POPULATION_LIVE=slot2 node --test addons/population-engine/test/population-live.test.mjs
import assert from "node:assert/strict"
import test from "node:test"
import { classifyLog, idColumnsQuery, isShell, parsePopulateStats, parsePopulateStatus, parseWho, shellRowsQuery, shellRowsVerdict, slot2, tsvRows } from "../scripts/population-qa.mjs"
import { command, docker, enterSlot2, onlineCharacters, shellCountInDatabase, slot2AccountGroup, slot2Sql, slot2World, suffix } from "../scripts/population-live.mjs"

const live = process.env.BIFROST_POPULATION_LIVE
const skip = live ? false : "set BIFROST_POPULATION_LIVE=slot2 (or the test world's checkout) with slot 2 running and BIFROST_POPULATION=on"
const wait = (/** @type {number} */ ms) => new Promise(resolve => setTimeout(resolve, ms))

test("Population Engine, live in slot 2: shells are seen, named, whispered, refused, traded with, bought from and counted", { skip, timeout: 600000 }, async t => {
  const world = slot2World({ dir: live === "slot2" || live === "1" ? undefined : live })
  t.after(() => { delete /** @type {any} */ (globalThis).location })
  const logFrom = new Date().toISOString()
  const name = `PeQa${suffix()}`
  const me = await enterSlot2(world, name, { group: 99 })
  t.after(() => {
    me.close()
    slot2AccountGroup(name, 0)
  })
  const self = me.map.accountId

  await t.test("L1: the engine runs and has shells", async () => {
    const status = parsePopulateStatus(await command(me, name, "@populate status", lines => parsePopulateStatus(lines) !== undefined))
    assert.equal(status, "running")
    const stats = parsePopulateStats(await command(me, name, "@populate stats", lines => lines.some(line => /Est\. heap/.test(line))))
    assert.ok((stats.active ?? 0) > 0, `@populate stats shows ${stats.active} active shells`)
    assert.equal(stats.errors, 0, "the engine counts no spawn errors")
    t.diagnostic(`@populate stats: ${JSON.stringify(stats)}`)
  })

  // Shells in sight are player units (kind 0 in ZC_NOTIFY_*ENTRY, BL_PC) with ids in the reserved range. A new
  // character starts in Prontera, where the Pre-Renewal preset puts town shells and vendors; when none is in sight,
  // the test jumps to one that @who3 places in a town, away from the shop avenue (vendors sit and cannot trade).
  /** @type {any} */
  let shell
  await t.test("L2: shells appear as player units with reserved ids and answer name requests", async () => {
    shell = await me.until(event => event.type === "entity" && event.kind === 0 && isShell(event.id), "a shell in sight", 0, 20000).catch(() => undefined)
    if (!shell) {
      const who = parseWho(await command(me, name, "@who3", lines => lines.some(line => /players? found|No player found/i.test(line))))
      const avenue = (/** @type {any} */ player) => player.map === "prontera" && player.x >= 140 && player.x <= 172 && player.y >= 65 && player.y <= 170
      const town = who.players.find(player => isShell(player.accountId) && player.map && !/_fild|_dun|_sew|_in|new_1-/.test(player.map) && !avenue(player))
      if (!town) throw new Error("@who3 lists no player in a town to jump to.")
      const mark = me.count()
      await command(me, name, `@jumpto ${town.name}`, () => me.events.slice(mark).some(event => event.type === "changeMap" || event.type === "map" || (event.type === "entity" && isShell(event.id))))
      shell = await me.until(event => event.type === "entity" && event.kind === 0 && isShell(event.id), "a shell in sight after the jump", mark, 20000)
    }
    // Bifrost's install.sh leaves out the mod's Companion Recruiter (Prontera 158,183, beside where a new character
    // stands) and its Arena NPC.
    assert.ok(!me.events.some(event => event.type === "entity" && /Companion Recruiter|Population Arena/.test(event.name ?? "")), "the mod's NPCs are not loaded")
    const mark = me.count()
    me.session.askName(shell.id)
    const named = await me.until(event => event.type === "name" && event.id === shell.id, "the shell's name", mark)
    assert.ok(named.name, "the shell has a name")
    shell = { ...shell, name: named.name }
    t.diagnostic(`shell ${shell.id} "${shell.name}", job ${shell.job}`)
  })

  await t.test("L3: a whisper to a shell is delivered and answered; asking it to party points at the Companion Recruiter", async () => {
    let mark = me.count()
    const sent = Date.now()
    me.session.whisper(shell.name, "hello there")
    const result = await me.until(event => event.type === "whisperResult", "the server's word on the whisper", mark)
    assert.equal(result.result, 0, "the server delivered the whisper (0), as to anyone online")
    // The reply shares the shell's chat cooldown (doc/population_engine.txt 5.5), so it may take a few seconds.
    const reply = await me.until(event => event.type === "whisper" && event.from === shell.name, "the shell's whispered reply", mark, 20000)
    assert.ok(reply.text.length > 0)
    t.diagnostic(`whisper reply after ${Date.now() - sent} ms: "${reply.text}"`)
    mark = me.count()
    me.session.whisper(shell.name, "want to party?")
    const hint = await me.until(event => event.type === "whisper" && event.from === shell.name && /Companion Recruiter/.test(event.text), "the Companion Recruiter hint", mark, 20000)
    assert.match(hint.text, /Prontera/)
  })

  await t.test("L4: a party invitation to a shell is refused and the party never lists it", async () => {
    // A Novice needs Basic Skill 7 to make a party (rAthena's party_create checks it), so the test learns it first.
    await command(me, name, "@allskill", () => me.events.some(event => event.type === "skills"), { attempts: 3 })
    let mark = me.count()
    me.session.partyCreate(`PeQa${suffix()}`)
    const created = await me.until(event => event.type === "partyCreated", "the new party", mark)
    assert.equal(created.result, 0)
    mark = me.count()
    me.session.partyInvite(shell.name)
    // rAthena's party_invite answers a member it cannot ask with a reply code (clif_party_invite_reply): never 2, the
    // code for "accepted".
    const answer = await me.until(event => event.type === "partyInviteResult", "the answer to the invitation", mark, 10000)
    assert.notEqual(answer.result, 2, `the invitation was refused (reply ${answer.result})`)
    await wait(3000)
    const listed = me.events.slice(mark).some(event => (event.type === "party" && event.members?.some((/** @type {any} */ member) => isShell(member.accountId)))
      || (event.type === "partyMember" && isShell(event.member?.accountId)))
    assert.equal(listed, false, "no shell joined the party")
    mark = me.count()
    me.session.partyLeave()
    await me.until(event => event.type === "partyLeave" && event.accountId === self, "leaving the test party", mark).catch(() => undefined)
  })

  await t.test("L5: a trade request to a shell goes unanswered, can be cancelled, and the server keeps serving", async () => {
    // A shell has no client to show the request to (its fd is 0, rAthena's dead-session vacuum), so the requester
    // waits. The test asks from beside the shell, cancels, then checks the server still answers this character.
    let mark = me.count()
    await command(me, name, `@jumpto ${shell.name}`, () => me.events.slice(mark).some(event => event.type === "changeMap" || event.type === "map" || event.type === "selfWalk" || (event.type === "entity" && event.id === shell.id)), { attempts: 3 })
    await wait(1000)
    mark = me.count()
    me.session.tradeRequest(shell.id)
    await wait(8000)
    const replies = me.events.slice(mark).filter(event => event.type === "tradeReply")
    assert.ok(!replies.some(reply => reply.result === 3), "a shell never accepts a trade")
    t.diagnostic(`trade replies: ${JSON.stringify(replies.map(reply => reply.result))} (none means the request hung, as expected)`)
    me.session.tradeCancel()
    await wait(1500)
    mark = me.count()
    me.session.userCount()
    const users = await me.until(event => event.type === "userCount", "the online count after the cancel", mark, 10000)
    assert.ok(users.count > 0)
    // A second request must not find this character still stuck in the first trade.
    mark = me.count()
    me.session.tradeRequest(shell.id)
    await wait(4000)
    me.session.tradeCancel()
    const second = me.events.slice(mark).filter(event => event.type === "tradeReply").map(event => event.result)
    t.diagnostic(`second trade replies: ${JSON.stringify(second)}`)
    assert.ok(slot2World({ dir: world.dir }).game.running, "the game container is still running")
  })

  await t.test("L6: a shell's vending shop opens and sells an item for zeny", async () => {
    // Vendor shells open shops when the server has population_engine_vending_enable (doc/population_engine.txt 5.3).
    // Bifrost's tuner puts them on Prontera's south avenue (x 146 to 166, y 70 to 165; rathena/addons/population-engine).
    let mark = me.count()
    await command(me, name, "@warp prontera 156 120", () => me.events.slice(mark).some(event => event.type === "changeMap" || event.type === "map"), { attempts: 3 })
    await command(me, name, "@zeny 1000000", lines => lines.length > 0 || me.events.slice(mark).some(event => event.type === "parameter"), { attempts: 3 })
    const sign = await me.until(event => event.type === "vendingSign" && isShell(event.owner), "a shell's shop sign", mark, 30000)
    t.diagnostic(`shop "${sign.title}" of ${sign.owner}`)
    mark = me.count()
    me.session.vendingBrowse(sign.owner)
    const list = await me.until(event => event.type === "vendingList" && event.owner === sign.owner, "the shop's goods", mark)
    assert.ok(list.items.length > 0, "the shop has goods")
    const cheapest = [...list.items].sort((a, b) => a.price - b.price)[0]
    assert.ok(cheapest.price <= 1000000, `the cheapest item costs ${cheapest.price}`)
    mark = me.count()
    me.session.vendingBuy(sign.owner, list.shopId, [{ index: cheapest.index, amount: 1 }])
    const outcome = await me.until(event => (event.type === "itemAdded" && event.item?.id === cheapest.id) || event.type === "vendingBuyFailed", "the purchase", mark)
    assert.equal(outcome.type, "itemAdded", `the purchase went through (${JSON.stringify(outcome)})`)
  })

  await t.test("L7: @who counts shells; the admin page's online count does not", async () => {
    const who = parseWho(await command(me, name, "@who", lines => lines.some(line => /players? found|No player found/i.test(line)), { waitMs: 4000 }))
    const shells = shellCountInDatabase() ?? 0
    const online = onlineCharacters()
    t.diagnostic(`@who ${who.count}, shells ${shells}, characters online ${online}`)
    assert.ok((who.count ?? 0) >= shells, "@who lists at least every shell")
    // Bots sign in and out while this runs, so the comparison allows a margin.
    assert.ok(Math.abs((who.count ?? 0) - shells - online) <= Math.max(5, online * 0.2), "@who is shells plus the characters the database marks online")
  })

  await t.test("L8: no shell left rows in the game's tables, and the log shows no crash", () => {
    const columns = tsvRows(slot2Sql(idColumnsQuery)).map(([table, column]) => ({ table, column }))
    assert.ok(columns.length > 10, "the schema scan found the id columns")
    const verdict = shellRowsVerdict(tsvRows(slot2Sql(shellRowsQuery(columns))))
    t.diagnostic(`shell ids in log tables: ${JSON.stringify(verdict.logs)}`)
    assert.deepEqual(verdict.pollution, [], "no game table holds a shell's id")
    const logs = docker(["logs", "--since", logFrom, slot2.game])
    // rAthena writes to both streams; docker logs gives them back separately.
    const log = classifyLog(`${logs.stdout}\n${logs.stderr}`)
    assert.deepEqual(log.crashes, [], "the game server logged no crash while the test ran")
    t.diagnostic(`log since start: ${log.lines} lines, ${log.errors.length} kinds of error: ${JSON.stringify(log.errors.slice(0, 5))}`)
  })
})
