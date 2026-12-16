// @ts-check
// The fork's Town talk page (spec 01, "The Town talk page" and "Hooks into the upstream"). The page is a rough
// draft until Bifrost's interface is reworked, so what is tested is what stays: the seams in the upstream's admin
// server, which fail here when a rebase changes them; the data script (talk-data.js), which the reworked page will
// call as it is; and the rules the draft keeps: every value is shown as text, data access is apart from drawing,
// and nothing is taken from the admin page's styles. The seams: `fileMap` in server/admin.mjs is still there to
// extend, `world.admin` is still where the admin server sends /api/world, and each of the three hooks is one
// marked line beside his code.
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { createAdminBackend, startAdmin } from "../../../server/admin.mjs"
import { pages } from "../admin/pages.mjs"
import { pages as populationPages } from "../../population-engine/admin/population-pages.mjs"
import { withTownTalk } from "../admin/talk-actions.mjs"
// @ts-ignore: a browser script with no types of its own; it runs here against a made-up fetch.
import { createTalkData, layerState, pageToken, settingNames, settingsApplied, tokenKey } from "../admin/talk-data.js"
import { settingsDefaults } from "../server/society/settings.mjs"
import { parseSchedule, rathenaSchedule } from "../server/society/siege.mjs"
import { createWorldService } from "../../../server/world/service.mjs"
import { tempRoot } from "./society-fakes.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const read = (/** @type {string[]} */ ...parts) => readFileSync(path.join(root, ...parts), "utf8")
const linesOf = (/** @type {string} */ text) => text.split(/\r?\n/)
/** The one line of a file that carries the hook, with the lines beside it. @param {string} text @param {RegExp} hook */
function hookIn(text, hook) {
  const lines = linesOf(text)
  const found = lines.map((line, index) => ({ line, before: lines[index - 1] ?? "", after: lines[index + 1] ?? "" })).filter(entry => hook.test(entry.line))
  assert.equal(found.length, 1, `one line matches ${hook}`)
  return found[0]
}

test("seam: fileMap is still a literal the admin server looks a page up in, and the fork's line extends it right after", () => {
  const hook = hookIn(read("server", "admin.mjs"), /atelier\/admin\/pages\.mjs/)
  // His literal runs over several lines since v0.11.0 (the costume pages): from its opening line to the line before the hook.
  const lines = linesOf(read("server", "admin.mjs"))
  const opens = lines.findIndex(line => /^\s*const fileMap = \{ "\/": "index\.html"/.test(line))
  const literal = lines.slice(opens, lines.findIndex(line => line === hook.line)).join("\n")
  assert.ok(opens > 0 && literal.length > 0 && literal.split("\n").length <= 6, "his fileMap literal opens a few lines above the hook")
  assert.doesNotThrow(() => JSON.parse(literal.replace(/^\s*const fileMap = /, "")), "and is one closed literal of plain strings, ending on the line before the hook")
  assert.match(hook.before, /\}\s*$/, "his fileMap literal ends on the line before")
  // The Population Engine's own list follows on a marked line of its own, then his lookup.
  const lookup = linesOf(read("server", "admin.mjs")).slice(lines.findIndex(line => line === hook.line) + 1).find(line => !/population-pages\.mjs/.test(line)) ?? ""
  assert.match(hook.after, /population-pages\.mjs.*\/\/ Atelier: /, "the other add-on's list is the next line")
  assert.match(lookup, /^\s*const target = fileMap\[pathname\]\s*$/, "and his lookup comes right after the lists")
  assert.match(hook.line, /^\s*Object\.assign\(fileMap, await import\("\.\.\/addons\/atelier\/admin\/pages\.mjs"\)\.then\(atelier => atelier\.pages, \(\) => \(\{\}\)\)\) \/\/ Atelier: /, "one statement, a dynamic import, and his pages still served if it fails")
  // His server resolves a file from server/admin-ui and takes its type from the ending.
  assert.match(read("server", "admin.mjs"), /const fullPath = path\.join\(uiDir, target\)/)
  assert.deepEqual(Object.keys(pages), ["/talk.html", "/talk-data.js", "/talk-draft.js"])
  // The fork's line is applied after his literal, so a page of his at the same address would be replaced unseen.
  for (const address of Object.keys(pages)) assert.ok(!literal.includes(`"${address}"`), `his fileMap has no ${address} of its own`)
  for (const file of Object.values(pages)) {
    assert.ok(existsSync(path.join(root, "server", "admin-ui", file)), `${file} exists`)
    assert.notEqual(path.dirname(path.join(root, "server", "admin-ui", file)), path.join(root, "server", "admin-ui"), "the pages live in a folder of their own, not among his")
  }
})

test("seam: world.admin is still the admin server's way in, and the hosts wrap it with one marked line each", () => {
  assert.match(read("server", "admin.mjs"), /pathname==="\/api\/world" && world && \["GET","POST"\]\.includes\(request\.method\)\) \{\s*try\{return sendJson\(response,200,await world\.admin\(request\.method,/, "POST /api/world goes to world.admin")
  for (const [file, made] of /** @type {const} */ ([["host.mjs", /^\s*const world = createWorldService\(\{ root, preferences \}\)\s*$/], ["admin.mjs", /^const world = createWorldService\(\{ root, preferences: createPlayerPreferences\(\{ root \}\) \}\)\s*$/]])) {
    const hook = hookIn(read("scripts", file), /atelier\/admin\/talk-actions\.mjs/)
    assert.match(hook.before, made, `${file}: right after his world service is made`)
    assert.match(hook.line, /^\s*await import\("\.\.\/addons\/atelier\/admin\/talk-actions\.mjs"\)\.then\(atelier => atelier\.withTownTalk\(world, \{ root, log: console\.log \}\)\)\.catch\(error => console\.warn\(.*\)\) \/\/ Atelier: /, `${file}: one statement that can't stop the host`)
  }
  // His service still has the two ways in the wrapper tells apart: `admin` for the host, `handle` for players.
  const world = createWorldService({ root: tempRoot(), preferences: /** @type {any} */ ({}) })
  assert.equal(typeof world.admin, "function")
  assert.equal(typeof world.handle, "function")
  const { admin, handle } = world
  /** @type {string[]} */
  const told = []
  withTownTalk(world, { root: tempRoot(), log: message => told.push(message) })
  assert.notEqual(world.admin, admin)
  assert.equal(world.handle, handle, "world.handle, which serves players, is left alone")
  assert.equal(told.length, 1, "the host is told once where the draft page is")
  assert.match(told[0], /talk\.html/)
})

test("three hooks, and one link: his admin page links to the draft only from one marked line, and only when the fork serves it", () => {
  const marked = (/** @type {string} */ text) => linesOf(text).filter(line => /Atelier: the Town talk page/.test(line)).length
  assert.equal(marked(read("scripts", "host.mjs")) + marked(read("scripts", "admin.mjs")) + marked(read("server", "admin.mjs")), 3)
  for (const file of ["index.html", "world.html", "world.js"]) assert.ok(!/talk\.html|Town talk/.test(read("server", "admin-ui", file)), `${file} is as the upstream wrote it`)
  // The host asked for the link (2026-12-12). It asks first whether /talk.html is served, so without the fork his
  // page shows no link to a page that isn't there, and a failed request draws nothing.
  const mentions = linesOf(read("server", "admin-ui", "admin.js")).filter(line => /talk\.html|Town talk/.test(line))
  assert.equal(mentions.length, 1, "one line of admin.js names the page")
  assert.match(mentions[0], /^fetch\("\/talk\.html", \{ method: "HEAD" \}\)\.then\(found => found\.ok && .*\.catch\(\(\) => \{\}\) \/\/ Atelier: a link to the Town talk page/)
})

test("the admin server serves the draft behind his own rules, and answers its actions only with the admin token", async t => {
  const home = tempRoot()
  /** @type {unknown[][]} */
  const his = []
  const world = withTownTalk({ admin: async (/** @type {string} */ method, /** @type {unknown} */ input) => (his.push([method, input]), { his: true }) }, { root: home })
  // His own tests start the admin server this way (server/test/admin.test.mjs); his options carry no types for it.
  const admin = await startAdmin(/** @type {any} */ ({ root: home, token: "page-token", backend: createAdminBackend(/** @type {any} */ ({ root: home, queryDb: () => [] })), world }))
  t.after(() => admin.close())
  const base = `http://127.0.0.1:${admin.port}`
  const types = { "/talk.html": "text/html; charset=utf-8", "/talk-data.js": "text/javascript; charset=utf-8", "/talk-draft.js": "text/javascript; charset=utf-8", "/population.html": "text/html; charset=utf-8", "/population.js": "text/javascript; charset=utf-8" }
  assert.deepEqual(Object.keys(types), [...Object.keys(pages), ...Object.keys(populationPages)])
  for (const [address, type] of Object.entries(types)) {
    const response = await fetch(`${base}${address}`)
    assert.equal(response.status, 200, address)
    assert.equal(response.headers.get("content-type"), type)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.equal(await response.text(), readFileSync(path.join(root, "server", "admin-ui", { ...pages, ...populationPages }[address]), "utf8"))
  }
  assert.equal((await fetch(`${base}/`)).status, 200, "his page is still served")
  assert.equal((await fetch(`${base}/world.html`)).status, 200)
  assert.equal((await fetch(`${base}/talk-actions.mjs`)).status, 404, "only the files the list names")

  // The data script, as the page uses it, against the real admin server.
  const data = createTalkData({ token: "page-token", address: `${base}/api/world` })
  const live = await data.live("prontera")
  assert.equal(layerState(live), "neverRan")
  assert.equal(settingsApplied(live), false)
  assert.deepEqual(live.feed, { map: "prontera", written: false, lines: [] })
  assert.equal((await data.save({ townTalk: true })).settings.townTalk, true)
  await assert.rejects(data.save({ logDays: 0 }), (/** @type {any} */ error) => error.status === 400 && /logDays is a whole number from 1 to 365/.test(error.message))
  assert.deepEqual((await data.strike("sample.plans", true)).struck, ["sample.plans"])
  await assert.rejects(data.strike("no.such.card", true), (/** @type {any} */ error) => error.status === 404)
  assert.equal((await data.content()).cards.find((/** @type {any} */ card) => card.id === "sample.plans").struck, true)
  assert.deepEqual(await data.record("", ""), { files: [], names: {}, records: null })
  assert.deepEqual((await data.record("2026-12-10", "prontera")).records, [])
  await assert.rejects(createTalkData({ token: "wrong", address: `${base}/api/world` }).live(), (/** @type {any} */ error) => error.status === 401, "no token, no answer")
  await assert.rejects(createTalkData({ token: "page-token", address: "http://127.0.0.1:1/api/world" }).live(), (/** @type {any} */ error) => error.status === 0 && /not answering/.test(error.message))
  const tunnelled = await fetch(`${base}/api/world`, { method: "POST", headers: { Authorization: "Bearer page-token", "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" }, body: '{"action":"townTalk.live"}' })
  assert.equal(tunnelled.status, 403, "and never through a tunnel")
  assert.deepEqual(his, [], "none of these reached his function")
})

test("the data script: one POST for each action, plain data back, and the layer's state in one word", async () => {
  /** @type {any[]} */
  const sent = []
  /** @type {any} */
  let reply = { status: 200, body: { saved: { settings: {}, struck: ["a.card"] } } }
  const fetched = async (/** @type {string} */ address, /** @type {any} */ options) => {
    sent.push({ address, ...options, body: JSON.parse(options.body) })
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body }
  }
  const data = createTalkData({ token: "t0ken", fetch: /** @type {any} */ (fetched) })
  await data.live("payon")
  await data.live("")
  await data.content()
  await data.record("2026-12-10", "payon")
  await data.record("", "payon")
  assert.deepEqual(await data.save({ townTalk: true }), reply.body.saved)
  assert.deepEqual(await data.strike("a.card", true), reply.body.saved)
  assert.deepEqual(sent.map(request => request.body), [
    { action: "townTalk.live", map: "payon" }, { action: "townTalk.live" }, { action: "townTalk.content" }, { action: "townTalk.record", day: "2026-12-10", map: "payon" },
    { action: "townTalk.record" }, { action: "townTalk.save", settings: { townTalk: true } }, { action: "townTalk.strike", card: "a.card", struck: true },
  ])
  for (const request of sent) assert.deepEqual([request.address, request.method, request.headers], ["/api/world", "POST", { Authorization: "Bearer t0ken", "Content-Type": "application/json" }])
  reply = { status: 400, body: { error: "logDays is a whole number from 1 to 365" } }
  await assert.rejects(data.save({ logDays: 0 }), (/** @type {any} */ error) => error.status === 400 && error.message === "logDays is a whole number from 1 to 365")
  reply = { status: 500, body: {} }
  await assert.rejects(data.content(), (/** @type {any} */ error) => error.status === 500 && /500/.test(error.message))

  assert.deepEqual(settingNames, Object.keys(settingsDefaults).filter(name => name !== "struck" && name !== "understood"), "the settings the page knows are the ones the layer has, apart from the struck list and Being understood's section, which have their own actions")
  const settings = { ...settingsDefaults, townTalk: true }
  const live = (/** @type {object} */ process, /** @type {object} */ state = {}) => ({ process: { running: true, everRan: true, ...process }, saved: { settings }, state: { mode: "on", settings, content: { good: true }, ...state } })
  assert.equal(layerState(live({ running: false, everRan: false })), "neverRan")
  assert.equal(layerState(live({ running: false })), "stopped")
  assert.equal(layerState(live({})), "on")
  assert.equal(layerState(live({}, { mode: "switchedOff" })), "switchedOff")
  assert.equal(layerState(live({}, { mode: "noLock" })), "noLock")
  assert.equal(layerState(live({}, { mode: "off", settings: settingsDefaults })), "off")
  assert.equal(layerState(live({}, { mode: "off", content: { good: false } })), "refused", "the switch is on, but the lines failed their checks")
  assert.equal(settingsApplied(live({})), true)
  assert.equal(settingsApplied(live({}, { settings: settingsDefaults })), false, "saved, not yet picked up")
  assert.equal(settingsApplied(live({ running: false })), false)

  // The token comes from the address once, and from what the admin page remembered after that.
  const stored = new Map()
  const storage = { getItem: (/** @type {string} */ key) => stored.get(key) ?? null, setItem: (/** @type {string} */ key, /** @type {string} */ value) => void stored.set(key, value) }
  /** @type {unknown[]} */
  const cleaned = []
  const history = { replaceState: (/** @type {unknown[]} */ ...args) => void cleaned.push(args) }
  // Stand-ins for the browser's own objects, with only what the script uses.
  const page = (/** @type {string} */ hash) => /** @type {any} */ ({ location: { hash, pathname: "/talk.html" }, storage, history })
  assert.equal(pageToken(page("")), "")
  assert.equal(pageToken(page("#admin=abc123")), "abc123")
  assert.equal(stored.get(tokenKey), "abc123")
  assert.deepEqual(cleaned, [[null, "", "/talk.html"]], "the token is taken out of the address")
  assert.equal(pageToken(page("")), "abc123")
  assert.match(read("server", "admin-ui", "admin.js"), new RegExp(`const tokenKey = "${tokenKey}"`), "the key is still the admin page's")
})

test("the page shows every value as text: its scripts have no way to turn text into HTML", () => {
  let builders = 0
  for (const name of ["talk-data.js", "talk-draft.js"]) {
    const code = read("addons", "atelier", "admin", name).replace(/^\s*\/\/.*$/gm, "")
    for (const banned of [
      /innerHTML/, /outerHTML/, /insertAdjacentHTML/, /insertAdjacentElement/, /createContextualFragment/, /DOMParser/, /parseFromString/, /setHTML/, /srcdoc/,
      /document\.write/, /\beval\s*\(/, /new\s+Function\b/, /\.html\s*\(/, /javascript:/i, /createElement\(\s*["'`]/,
      /setAttribute\(\s*["'`](on\w+|href|src|style)["'`]/i, /\.(href|src)\s*=[^=]/, /set(Timeout|Interval)\(\s*["'`]/,
    ]) assert.ok(!banned.test(code), `${name} uses ${banned}`)
    // One element builder makes every element. It sets text with textContent and takes attributes by name, so
    // no attribute that loads or runs anything may be passed to it.
    builders += [...code.matchAll(/createElement\(/g)].length
    for (const [, attributes] of code.matchAll(/\bel\(\s*["'`]\w+["'`]\s*,\s*\{([^}]*)\}/g)) {
      for (const [, attribute] of attributes.matchAll(/(?:^|,)\s*["'`]?([\w-]+)["'`]?\s*:/g)) {
        assert.ok(["class", "text", "onclick", "type", "value"].includes(attribute), `${name} sets the attribute ${attribute}`)
      }
    }
    for (const [, tag] of code.matchAll(/\bel\(\s*["'`](\w+)["'`]/g)) assert.ok(!["script", "iframe", "object", "embed", "style", "link", "a", "img", "form"].includes(tag), `${name} makes a ${tag} element`)
  }
  assert.equal(builders, 1, "document.createElement is called in one place")
  assert.match(read("addons", "atelier", "admin", "talk-draft.js"), /const node = document\.createElement\(tag\)[\s\S]*?node\.textContent = String\(value\)/)
})

test("data access is apart from drawing: the data script never touches the document, and the draft never asks the server itself", () => {
  const code = (/** @type {string} */ name) => read("addons", "atelier", "admin", name).replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")
  const data = code("talk-data.js")
  assert.ok(!/\bdocument\b/.test(data), "talk-data.js draws nothing")
  assert.ok(!/^import /m.test(data), "and stands alone")
  const draft = code("talk-draft.js")
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|\/api\//.test(draft), "talk-draft.js asks through talk-data.js only")
  assert.ok(!/sessionStorage|localStorage/.test(draft), "and leaves the token to it")
  assert.deepEqual([...draft.matchAll(/^import .* from "([^"]+)"$/gm)].map(match => match[1]), ["/talk-data.js"])
})

test("the draft says it is a draft, takes nothing from the admin page's styles, and holds every block and element its script looks up", () => {
  const page = read("addons", "atelier", "admin", "talk.html")
  const script = read("addons", "atelier", "admin", "talk-draft.js")
  assert.match(page, /<p class="draft"><strong>Draft\.<\/strong> .*it will be replaced/, "a line at the top says so")
  assert.ok(page.indexOf('class="draft"') < page.indexOf("<h1>"), "before anything else")
  assert.ok(!/admin\.css|<link\b/.test(page), "no stylesheet of his, and none loaded at all")
  assert.deepEqual([...page.matchAll(/<script\b[^>]*>/g)].map(match => match[0]), ['<script type="module" src="/talk-draft.js">'], "one script, loaded from the admin server")
  assert.ok(!/\son[a-z]+\s*=/i.test(page), "no inline handlers")
  assert.deepEqual([...page.matchAll(/(?:href|src)="([^"]+)"/g)].map(match => match[1]), ["/talk-draft.js"], "nothing is loaded from outside the admin server")
  assert.deepEqual([...page.matchAll(/<h2>([^<]+)<\/h2>/g)].map(match => match[1]), ["1. State", "2. Switch and settings", "3. Live feed, by town", "4. What players heard", "5. Lines", "6. Being understood"], "one plainly labelled block for each thing")
  const ids = new Set([...page.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]))
  const asked = new Set([...script.matchAll(/(?:\$|list|numberIn)\("([a-z][\w-]*)"/g)].map(match => match[1]))
  for (const [, group] of script.matchAll(/for \(const id of \[([^\]]+)\]\)/g)) for (const [, id] of group.matchAll(/"([^"]+)"/g)) asked.add(id)
  assert.ok(asked.size >= 30, "the lookups are found")
  for (const id of asked) assert.ok(ids.has(id), `talk.html has no element with the id ${id}`)
})

test("the War of Emperium hint states the schedule the code uses by default, both of rAthena's editions", () => {
  // The hint once called the first edition alone "rAthena's" (the inbox, 2026-12-12; the 1e merge review's D7).
  const page = read("addons", "atelier", "admin", "talk.html")
  const hint = linesOf(page).find(line => line.includes('id="set-siege"'))
  assert.ok(hint, "the schedule's input and its hint")
  const read_ = /** @type {{ windows: { day: number, start: number, end: number }[] }} */ (parseSchedule(rathenaSchedule))
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
  for (const window of read_.windows) assert.match(hint, new RegExp(`${names[window.day]}[^"]*\\b${window.start} to ${window.end}\\b`), `${names[window.day]} ${window.start} to ${window.end}`)
  assert.doesNotMatch(hint, /tuesday 21-23, thursday 21-23, saturday 16-18" \(rAthena's\)/, "the first edition alone isn't called rAthena's")
})

test("the form sends the shortest gap only when matching the writing is chosen, so an emptied box can't block saving a fixed gap", () => {
  // The draft's own readForm, run over stand-in inputs: the page has no build step and no module to import it from.
  const source = read("addons", "atelier", "admin", "talk-draft.js")
  const numberIn = /^const numberIn = .*$/m.exec(source)?.[0]
  const readForm = /^function readForm\(\) \{[\s\S]*?^\}$/m.exec(source)?.[0]
  assert.ok(numberIn && readForm)
  const read_ = (/** @type {Record<string, { value?: string, checked?: boolean }>} */ inputs) => new Function("$", `${numberIn}\n${readForm}\nreturn readForm()`)((/** @type {string} */ id) => ({ value: "", checked: false, ...inputs[id] }))
  const base = { "set-on": { checked: true }, "set-repeat": { value: "60" }, "set-exchanges": { value: "25" }, "set-days": { value: "7" }, "set-megabytes": { value: "200" }, "set-siege": { value: "none" }, "set-siege-zone": { value: "UTC" } }
  const fixed = read_({ ...base, "set-pace-fixed": { checked: true }, "set-gap": { value: "30" }, "set-shortest": { value: "" } })
  assert.equal(fixed.fixedGapSeconds, 30)
  assert.ok(!("shortestGapSeconds" in fixed), "a fixed gap leaves the shortest gap as it was saved")
  const matching = read_({ ...base, "set-pace-match": { checked: true }, "set-shortest": { value: "45" } })
  assert.deepEqual([matching.fixedGapSeconds, matching.shortestGapSeconds], [0, 45])
  // The two shares are percentages on the page and fractions in the file; the visitors box is a plain yes or no.
  const shares = read_({ ...base, "set-asked": { value: "50" }, "set-visitors": { checked: true } })
  assert.deepEqual([shares.exchangeShare, shares.askedShare, shares.castVisitors, matching.castVisitors], [0.25, 0.5, true, false])
  const page = read("addons", "atelier", "admin", "talk.html")
  assert.match(page, /<input id="set-visitors" type="checkbox"> Visitors, and bots resting in a town that isn't theirs, may speak and join conversations there/)
  assert.match(source, /\$\("set-visitors"\)\.checked = settings\.castVisitors === true/, "and the box is filled from what was saved")
})
