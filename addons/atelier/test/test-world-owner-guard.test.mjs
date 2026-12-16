// The test world's owner mode: what the guard runs in place of each call of his (owner-mode.mjs spawnPlan), the
// gaps the review of 2026-12-12 found closed (Compose v1, shells, `compose run` flags, executables from his
// checkout, fork()), the bridge spawn going to the stand-in, the check that the containerised bridge is the one
// serving, the stricter Compose config check, and the guard reaching grandchildren through NODE_OPTIONS. The
// subprocess tests run only Node; no Docker call is made.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import {
  OwnerRefusal, bridgeContainer, bridgeDecision, composeFileValue, dockerDecision, fileName, forceComposeEnv, inside, ownerConfigProblems,
  ownerFiles, ownerImages, ownerPorts, ownerProject, ownerVolume, resolveIn, servingProblems, spawnPlan,
} from "../scripts/owner-mode.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const checkout = path.join(os.tmpdir(), "bifrost-owner-checkout")
const composeFile = composeFileValue(checkout)
const guardUrl = pathToFileURL(path.join(root, "addons", "atelier", "scripts", "owner-guard.mjs")).href
const standIn = path.join(root, "addons", "atelier", "scripts", "owner-bridge.mjs")
const execPath = process.platform === "win32" ? "C:\\Program Files\\nodejs\\node.exe" : "/usr/bin/node"
const context = { checkout, composeFile, standIn, guardUrl, execPath, env: { PATH: "p" } }
const plan = (/** @type {any} */ kind, /** @type {string} */ command, /** @type {string[]} */ args = [], /** @type {any} */ options = undefined) => spawnPlan(kind, command, args, options, context)
const refused = (/** @type {any} */ kind, /** @type {string} */ command, /** @type {string[]} */ args = [], /** @type {any} */ options = undefined) => assert.throws(() => plan(kind, command, args, options), OwnerRefusal, `${command} ${args.join(" ")}`)
const compose = (/** @type {string[]} */ args) => dockerDecision(["compose", ...args], forceComposeEnv({}, composeFile), { composeFile, checkout })
const composeRefused = (/** @type {string[]} */ args) => assert.throws(() => compose(args), OwnerRefusal, args.join(" "))
const hisBridgeArgs = ["-listen", "127.0.0.1:18099", "-token", "secret", "-max-sessions", "64", "-web-upstream", "127.0.0.1:52345"]

test("spawn plan: his launcher's bridge spawn becomes the stand-in, run by Node with the guard", () => {
  const run = plan("spawn", ownerFiles(checkout).bridge, hisBridgeArgs, { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] })
  assert.equal(run.command, execPath)
  assert.deepEqual(run.args, [standIn, ...hisBridgeArgs])
  assert.equal(run.options.cwd, checkout)
  assert.ok(run.options.env.NODE_OPTIONS.split(" ").includes(`--import=${guardUrl}`))
  assert.equal(run.options.env.BIFROST_OWNER_CHECKOUT, checkout)
})

test("spawn plan: Docker runs with owner mode's project and files, whatever environment he passed", () => {
  const run = plan("spawnSync", "docker", ["compose", "up", "-d"], { env: { COMPOSE_PROJECT_NAME: "bifrost", PATH: "x" } })
  assert.equal(run.options.env.COMPOSE_PROJECT_NAME, ownerProject)
  assert.equal(run.options.env.COMPOSE_FILE, composeFile)
  assert.deepEqual(plan("spawnSync", "docker", ["image", "inspect", "bifrost-game"]).args, ["image", "inspect", ownerImages.game])
})

test("spawn plan: every Node process gets the guard, even with an environment that leaves NODE_OPTIONS out", () => {
  for (const [kind, command] of /** @type {const} */ ([["spawn", execPath], ["spawn", "node"], ["execFile", "node.exe"], ["fork", path.join(checkout, "scripts", "bots.mjs")]])) {
    const run = plan(kind, command, [], { env: { PATH: "only" } })
    assert.ok(run.options.env.NODE_OPTIONS.includes(`--import=${guardUrl}`), `${kind} ${command}`)
    assert.equal(run.options.env.BIFROST_OWNER_CHECKOUT, checkout)
    assert.equal(run.options.env.PATH, "only")
  }
  const twice = plan("spawn", execPath, [], { env: { NODE_OPTIONS: `--import=${guardUrl}` } })
  assert.equal(twice.options.env.NODE_OPTIONS, `--import=${guardUrl}`, "added once")
})

test("spawn plan refuses: Compose v1, and shells whose words mention Docker, Compose or the bridge", () => {
  refused("spawnSync", "docker-compose", ["up"])
  refused("spawn", "C:\\tools\\docker-compose.exe", ["ps"])
  for (const shell of ["cmd", "cmd.exe", "powershell", "powershell.exe", "pwsh", "wsl", "bash", "sh"]) {
    refused("spawnSync", shell, ["/c", "docker compose down"])
    refused("spawnSync", shell, ["-c", "compose down"])
    refused("spawnSync", shell, ["-Command", "& bifrost-host.exe"])
  }
  assert.doesNotThrow(() => plan("spawnSync", "cmd.exe", ["/c", "start", "http://127.0.0.1:18099/"]))
  refused("spawn", "docker", ["ps"], { shell: true })
  refused("exec", "C:\\owner\\host\\bin\\bifrost-host.exe", ["-version"], { shell: true })
})

test("spawn plan refuses: any executable from his checkout that is not Node, so a renamed bridge cannot run", () => {
  refused("spawn", path.join(checkout, "host", "bin", "renamed.exe"), hisBridgeArgs)
  refused("spawn", "./host/bin/renamed.exe", hisBridgeArgs, { cwd: checkout })
  refused("spawnSync", path.join(checkout, ".bifrost", "tool.exe"), [], { cwd: pathToFileURL(checkout) })
  refused("spawnSync", path.join(os.tmpdir(), "elsewhere", "bifrost-host.exe"), ["-version"])
  assert.doesNotThrow(() => plan("spawnSync", "git", ["status"], { cwd: checkout }))
  assert.doesNotThrow(() => plan("spawnSync", path.join(os.tmpdir(), "tools", "ffmpeg.exe"), []))
})

test("compose run refuses ports, other networks, mounts of the host's volumes or folders outside his checkout", () => {
  composeRefused(["run", "-p", "6900:6900", "game"])
  composeRefused(["run", "--publish", "127.0.0.1:6900:6900", "game"])
  composeRefused(["run", "--publish=6900:6900", "game"])
  composeRefused(["run", "--service-ports", "game"])
  composeRefused(["run", "--network", "host", "bridge"])
  composeRefused(["run", "--net", "host", "bridge"])
  composeRefused(["run", "--mount", "type=bind,src=C:\\,dst=/c", "bridge"])
  composeRefused(["run", "-v", "bifrost_database:/var/lib/mysql", "db"])
  composeRefused(["run", "--volume", "bifrost-test_database:/var/lib/mysql", "db"])
  composeRefused(["run", "-v", `${path.join(os.tmpdir(), "outside")}:/x`, "game"])
  composeRefused(["run", "--volume=C:\\Mine\\Code\\Github\\bifrost-ro:/x", "game"])
  composeRefused(["run", "-v", "../elsewhere:/x", "game"])
  composeRefused(["cp", "game:/rathena", "."])
  composeRefused(["rm", "-f"])
  assert.doesNotThrow(() => compose(["run", "-v", `${path.join(checkout, ".bifrost")}:/x`, "game"]))
  assert.doesNotThrow(() => compose(["run", "-v", `${ownerVolume}:/x`, "game"]))
  assert.doesNotThrow(() => compose(["--project-name", ownerProject, "run", "--rm", "-T", "--no-deps", "--name", bridgeContainer, "-e", "OWNER_WEB_PORT=5", "bridge", "-listen", `0.0.0.0:${ownerPorts.bridge}`, "-p", "x"]), "the bridge's own flags after the service are its own")
  assert.doesNotThrow(() => compose(["down", "-v"]), "down -v only removes the project's own volumes")
})

test("serving check: the bridge container running, his host.json at the stand-in's address, the stand-in alive", () => {
  const good = { containerRunning: true, hostUrl: `http://127.0.0.1:${ownerPorts.web}/`, standIn: { pid: 12, alive: true, isStandIn: true } }
  assert.deepEqual(servingProblems(good), [])
  assert.equal(servingProblems({ ...good, containerRunning: false }).length, 1)
  assert.equal(servingProblems({ ...good, hostUrl: "http://127.0.0.1:8099/" }).length, 1)
  assert.equal(servingProblems({ ...good, hostUrl: undefined }).length, 1)
  assert.equal(servingProblems({ ...good, standIn: { pid: 12, alive: false, isStandIn: true } }).length, 1)
  assert.equal(servingProblems({ ...good, standIn: { pid: 12, alive: true, isStandIn: false } }).length, 1, "a reused process id is not the stand-in")
  assert.equal(servingProblems({ ...good, standIn: { alive: false, isStandIn: false } }).length, 1)
})

const goodConfig = () => ({
  name: ownerProject,
  networks: { default: { name: `${ownerProject}_default` } },
  volumes: { database: { name: ownerVolume } },
  services: {
    db: { image: ownerImages.db, networks: { default: null }, volumes: [{ type: "volume", source: "database", target: "/var/lib/mysql" }] },
    game: {
      image: ownerImages.game, networks: { default: null },
      ports: [{ host_ip: "127.0.0.1", published: String(ownerPorts.bridge), target: ownerPorts.bridge }],
      volumes: [{ type: "bind", source: path.join(checkout, ".bifrost", "world", "runtime"), target: "/bifrost-world", read_only: true }],
    },
    bridge: { image: ownerImages.bridge, network_mode: "service:game" },
  },
})

test("config check refuses: fixed container names, host networks, networks and volumes not the project's, folders outside his checkout", () => {
  assert.deepEqual(ownerConfigProblems(goodConfig(), checkout), [])
  const broken = (/** @type {(config: any) => void} */ change) => {
    const config = goodConfig()
    change(config)
    return ownerConfigProblems(config, checkout)
  }
  assert.equal(broken(config => (config.services.game.container_name = "bifrost-game-1")).length, 1)
  assert.equal(broken(config => (config.services.game.network_mode = "host")).length, 1)
  assert.equal(broken(config => (config.services.db.network_mode = "service:game")).length, 1)
  assert.equal(broken(config => (config.services.bridge.network_mode = "host")).length, 2, "and it no longer shares the game server's network")
  assert.equal(broken(config => (config.services.game.networks = { default: null, bifrost_default: null })).length, 1)
  assert.equal(broken(config => (config.networks.default = { name: "bifrost_default" })).length, 1)
  assert.equal(broken(config => (config.networks.default = { name: `${ownerProject}_default`, external: true })).length, 1)
  assert.equal(broken(config => (config.volumes.extra = { name: "bifrost_database", external: true })).length, 1)
  assert.equal(broken(config => (config.volumes.extra = { name: "elsewhere" })).length, 1)
  assert.equal(broken(config => config.services.game.volumes.push({ type: "bind", source: path.join(os.tmpdir(), "outside"), target: "/x" })).length, 1)
  assert.equal(broken(config => config.services.db.volumes.push({ type: "volume", source: "bifrost_database", target: "/x" })).length, 1)
  assert.equal(ownerConfigProblems(goodConfig()).length, 1, "with no checkout to compare, a bind mount is refused")
})

// The fork's CI runs on Linux and the host on Windows: every path check gives the same answer under both
// platforms' rules, so the Linux answers are tested here on Windows too, and the other way round.
test("path checks: Windows paths by Windows' rules on every platform, Linux paths by Linux's, the same answer on both", () => {
  const linux = "/home/runner/work/checkout"
  for (const platformPath of [path.posix, path.win32]) {
    const name = platformPath === path.posix ? "Linux rules" : "Windows rules"
    assert.equal(inside("C:\\Mine\\Code\\Github\\bifrost-ro", linux, platformPath), false, `${name}: a drive path is never inside a Linux folder`)
    assert.equal(inside("\\\\server\\share\\x", linux, platformPath), false, `${name}: nor is a network path`)
    assert.equal(inside("C:\\owner\\.bifrost\\runtime", "C:\\owner", platformPath), true, `${name}: a drive path inside a drive folder`)
    assert.equal(inside("c:\\OWNER\\x", "C:\\owner", platformPath), true, `${name}: Windows paths fold case`)
    assert.equal(inside("C:\\owner-other\\x", "C:\\owner", platformPath), false, `${name}: a sibling folder is outside`)
    assert.equal(inside("D:\\owner\\x", "C:\\owner", platformPath), false, `${name}: another drive is outside`)
    assert.equal(inside("./host/bin", "C:\\owner", platformPath), true, `${name}: relative to a drive folder`)
    assert.equal(inside("..\\elsewhere", "C:\\owner", platformPath), false, `${name}: climbing out of a drive folder`)
    assert.equal(inside("C:\\owner", "C:\\owner", platformPath), false, `${name}: the folder itself is not inside it`)
    assert.equal(resolveIn("C:\\owner", "host\\bin\\x.exe", platformPath), "C:\\owner\\host\\bin\\x.exe", name)
    assert.equal(fileName("C:\\owner\\host\\bin\\bifrost-host.exe"), "bifrost-host.exe")
    assert.equal(fileName("/home/runner/work/checkout/host/bin/bifrost-host"), "bifrost-host")
  }
  assert.equal(inside(`${linux}/.bifrost`, linux, path.posix), true, "Linux rules: inside")
  assert.equal(inside("/home/runner/work/Checkout/x", linux, path.posix), false, "Linux rules: Linux paths keep their case")
  assert.equal(inside("../elsewhere", linux, path.posix), false, "Linux rules: climbing out")
})

test("path checks: a Windows-style bridge, docker-compose or program in a Windows checkout is caught by name and place on every platform", () => {
  const windows = "C:\\owner"
  const winContext = { ...context, checkout: windows }
  assert.throws(() => bridgeDecision("spawnSync", "C:\\owner\\host\\bin\\bifrost-host.exe", ["-version"], { checkout: windows }), OwnerRefusal)
  assert.throws(() => bridgeDecision("spawn", "C:\\elsewhere\\bifrost-host.exe", hisBridgeArgs, { checkout: windows }), OwnerRefusal)
  assert.throws(() => spawnPlan("spawn", "C:\\tools\\docker-compose.exe", ["ps"], { cwd: "C:\\tools" }, winContext), /Compose v1/)
  assert.throws(() => spawnPlan("spawn", "C:\\owner\\host\\bin\\renamed.exe", [], undefined, winContext), /executable from his checkout/)
  assert.throws(() => spawnPlan("spawn", ".\\host\\bin\\renamed.exe", [], { cwd: windows }, winContext), /executable from his checkout/)
  assert.doesNotThrow(() => spawnPlan("spawn", "C:\\tools\\ffmpeg.exe", [], undefined, winContext))
  assert.throws(() => dockerDecision(["compose", "run", "--volume=C:\\Mine\\Code\\Github\\bifrost-ro:/x", "game"], forceComposeEnv({}, composeFileValue(windows)), { composeFile: composeFileValue(windows), checkout: windows }), OwnerRefusal)
  assert.doesNotThrow(() => dockerDecision(["compose", "run", "-v", "C:\\owner\\.bifrost:/x", "game"], forceComposeEnv({}, composeFileValue(windows)), { composeFile: composeFileValue(windows), checkout: windows }))
})

// The guard in real Node processes; only Node runs.
function fakeCheckout() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bifrost-owner-guard-"))
  mkdirSync(path.join(dir, "scripts"), { recursive: true })
  writeFileSync(path.join(dir, "scripts", "host.mjs"), "")
  return dir
}
const loaded = 'String(globalThis[Symbol.for("bifrost.owner-guard")] !== undefined)'

test("guard process: through NODE_OPTIONS it loads in a child, and the child's own children get it even with a bare environment", () => {
  const dir = fakeCheckout()
  try {
    const grandchild = `const r = (await import("node:child_process")).spawnSync(process.execPath, ["-e", "console.log(${loaded.replaceAll('"', '\\"')})"], { encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } }); console.log("child " + ${loaded} + " grandchild " + r.stdout.trim())`
    const env = { ...process.env, NODE_OPTIONS: `--import=${guardUrl}`, BIFROST_OWNER_CHECKOUT: dir }
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", grandchild], { encoding: "utf8", env, windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), "child true grandchild true")
    const child = path.join(dir, "child.mjs")
    writeFileSync(child, `process.send(${loaded}); process.disconnect()\n`)
    const forked = `const { fork } = await import("node:child_process"); const child = fork(${JSON.stringify(child)}, [], { execArgv: [], env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } }); child.on("message", value => console.log("fork " + value))`
    const viaFork = spawnSync(process.execPath, ["--input-type=module", "-e", forked], { encoding: "utf8", env, windowsHide: true })
    assert.equal(viaFork.status, 0, viaFork.stderr)
    assert.equal(viaFork.stdout.trim(), "fork true")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("guard process: a refused call in a grandchild stops it with status 70", () => {
  const dir = fakeCheckout()
  try {
    const code = `const r = (await import("node:child_process")).spawnSync(process.execPath, ["--input-type=module", "-e", "import { spawnSync } from 'node:child_process'; spawnSync('docker-compose', ['version'])"], { encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } }); console.log(r.status)`
    const env = { ...process.env, NODE_OPTIONS: `--import=${guardUrl}`, BIFROST_OWNER_CHECKOUT: dir }
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env, windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), "70")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
