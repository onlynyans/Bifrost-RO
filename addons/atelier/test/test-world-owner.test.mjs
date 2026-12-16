// The test world's owner mode (addons/atelier/scripts/test-world.mjs start --owner): the guard's decisions, each refusal
// included, the bridge stand-in's arguments, the Compose override and its check, the clean-checkout check, the record
// of the host's world, and the guard itself in a Node process, all without Docker. The subprocess tests only ask the
// guard about Docker calls that would merely read, so nothing could change even if one got through.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { parse } from "yaml"
import {
  OwnerRefusal, bridgeContainer, bridgeDecision, checkoutProblems, composeFileValue, containerBridgeArgs, dockerDecision, envFileText,
  forceComposeEnv, foreignName, goVersionOf, hostWorldChanges, listeningLine, ownerConfigProblems, ownerEnv, ownerFiles, ownerImages,
  ownerPorts, ownerProject, ownerVolume, overrideText, readHostWorld, refusalStatus, rosterNotReady, shellDecision, standInArgs,
} from "../scripts/owner-mode.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const checkout = path.join(os.tmpdir(), "bifrost-owner-checkout")
const composeFile = composeFileValue(checkout)
const env = forceComposeEnv({}, composeFile)
const decide = (/** @type {string[]} */ args, environment = env) => dockerDecision(args, environment, { composeFile, checkout })
const refused = (/** @type {string[]} */ args, environment = env) => assert.throws(() => decide(args, environment), OwnerRefusal, args.join(" "))
const id = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
const hisBridge = ownerFiles(checkout).bridge
const hisBridgeArgs = ["-listen", "127.0.0.1:18099", "-token", "secret", "-max-sessions", "64", "-web-upstream", "127.0.0.1:52345"]

test("guard: his own Docker calls pass, his image names renamed to owner mode's", () => {
  assert.deepEqual(decide(["compose", "up", "-d", "--wait", "--wait-timeout", "180"]), ["compose", "up", "-d", "--wait", "--wait-timeout", "180"])
  assert.deepEqual(decide(["compose", "--progress", "quiet", "build"]), ["compose", "--progress", "quiet", "build"])
  assert.deepEqual(decide(["compose", "--project-name", ownerProject, "run", "--rm", "-T", "--name", bridgeContainer, "bridge"]).at(-1), "bridge")
  assert.deepEqual(decide(["image", "inspect", "bifrost-game"]), ["image", "inspect", ownerImages.game])
  assert.deepEqual(decide(["image", "inspect", "--format", '{{ index .Config.Labels "io.bifrost.source" }}', "bifrost-db"]).at(-1), ownerImages.db)
  assert.deepEqual(decide(["pull", "--quiet", "ghcr.io/lemonmantis5571/bifrost-game:9ec43380a7665926"]).at(-1), "ghcr.io/lemonmantis5571/bifrost-game:9ec43380a7665926")
  assert.deepEqual(decide(["tag", "ghcr.io/lemonmantis5571/bifrost-game:9ec43380a7665926", "bifrost-game"]), ["tag", "ghcr.io/lemonmantis5571/bifrost-game:9ec43380a7665926", ownerImages.game])
  assert.deepEqual(decide(["inspect", "--format", "{{.Image}}", id]).at(-1), id)
  assert.deepEqual(decide(["cp", `${id}:/rathena/db`, "C:\\Users\\someone\\owner\\.bifrost\\rathena"]).length, 3)
  assert.deepEqual(decide(["rm", "-f", bridgeContainer]), ["rm", "-f", bridgeContainer])
  for (const read of [["info"], ["--version"], ["version"], ["compose", "version"]]) assert.deepEqual(decide(read), read)
})

test("guard refuses: a Compose project other than bifrost-test, or none", () => {
  refused(["compose", "-p", "bifrost", "down"])
  refused(["compose", "--project-name", "other", "down"])
  refused(["compose", "--project-name=other", "ps"])
  refused(["compose", "down"], { ...env, COMPOSE_PROJECT_NAME: "bifrost" })
  refused(["compose", "ps"], { ...env, COMPOSE_PROJECT_NAME: undefined })
})

test("guard refuses: Compose files or settings other than owner mode's", () => {
  refused(["compose", "-f", "compose.yml", "up"])
  refused(["compose", "--file=compose.yml", "up"])
  refused(["compose", "--project-directory", ".", "up"])
  refused(["compose", "--env-file", ".env", "up"])
  refused(["compose", "up"], { ...env, COMPOSE_FILE: path.join(checkout, "compose.yml") })
  refused(["compose", "up"], { ...env, COMPOSE_PROJECT_DIRECTORY: checkout })
  refused(["compose"])
})

test("guard refuses: the host's and the fork test world's images, containers and volumes, after renaming", () => {
  refused(["image", "inspect", "bifrost-test-game"])
  refused(["tag", "ghcr.io/lemonmantis5571/bifrost-db:abc", "bifrost-test-db"])
  refused(["tag", "ghcr.io/lemonmantis5571/bifrost-db:abc", "something-else"])
  refused(["inspect", "bifrost-game-1"])
  refused(["inspect", "bifrost-db-1"])
  refused(["compose", "run", "--name", "bifrost-game-1", "game"])
  refused(["compose", "--project-name", ownerProject, "exec", "bifrost_database"])
  refused(["cp", "bifrost-game-1:/rathena", "."])
  refused(["pull", "bifrost-game"])
  for (const name of ["bifrost-game", "bifrost-db"]) assert.equal(foreignName(name), true)
  for (const name of ["bifrost-test-game", "bifrost-test-db", "bifrost-test_database", "bifrost_database", "bifrost-game-1", "bifrost"]) assert.equal(foreignName(name), true, name)
  for (const name of [ownerImages.game, ownerImages.db, ownerImages.bridge, bridgeContainer, ownerVolume, "bifrost-test-game-1", ownerProject]) assert.equal(foreignName(name), false, name)
})

test("guard refuses: Docker commands his code is not known to run, and what it cannot tell", () => {
  refused([])
  refused(["-H", "tcp://elsewhere:2375", "ps"])
  refused(["--context", "other", "compose", "up"])
  refused(["system", "prune", "-af"])
  refused(["volume", "rm", ownerVolume])
  refused(["rm", "-f", "bifrost-test-game-1"])
  refused(["rmi", ownerImages.game])
  refused(["stop", id])
  refused(["image", "inspect"])
  refused(["cp", `${id}:/rathena`, "other-container:/tmp"])
  assert.throws(() => shellDecision("docker compose down"), OwnerRefusal)
  assert.throws(() => shellDecision("C:\\owner\\host\\bin\\bifrost-host.exe -listen 127.0.0.1:8099"), OwnerRefusal)
  assert.doesNotThrow(() => shellDecision("git status"))
})

test("guard: his launcher's one bridge spawn goes to the stand-in; any other run of a bridge is refused", () => {
  assert.equal(bridgeDecision("spawn", "node", [], { checkout }), undefined)
  assert.equal(bridgeDecision("spawn", hisBridge, hisBridgeArgs, { checkout }), true)
  for (const kind of /** @type {const} */ (["spawnSync", "execFile", "execFileSync"])) {
    assert.throws(() => bridgeDecision(kind, hisBridge, hisBridgeArgs, { checkout }), OwnerRefusal, kind)
  }
  assert.throws(() => bridgeDecision("spawn", path.join(os.tmpdir(), "elsewhere", "bifrost-host.exe"), hisBridgeArgs, { checkout }), OwnerRefusal)
  assert.throws(() => bridgeDecision("spawn", hisBridge, [...hisBridgeArgs, "-allow", "127.0.0.1:6900"], { checkout }), OwnerRefusal)
  assert.throws(() => bridgeDecision("spawn", hisBridge, ["-listen", "0.0.0.0:18099", "-token", "t", "-web-upstream", "127.0.0.1:1"], { checkout }), OwnerRefusal)
})

test("stand-in: his bridge's arguments, as the container runs them, and its listening line told at 18099", () => {
  const parsed = standInArgs(hisBridgeArgs)
  assert.deepEqual(parsed, { listenPort: 18099, webPort: 52345, token: "secret", maxSessions: "64", origin: undefined })
  assert.deepEqual(containerBridgeArgs(parsed), ["-listen", `0.0.0.0:${ownerPorts.bridge}`, "-token", "secret", "-max-sessions", "64", "-web-upstream", "127.0.0.1:52345"])
  assert.deepEqual(containerBridgeArgs(standInArgs([...hisBridgeArgs, "-origin", "play.example.com"])).slice(-2), ["-origin", "play.example.com"])
  assert.equal(listeningLine(`listening 0.0.0.0:${ownerPorts.bridge} token abc123`, 18099), "listening 127.0.0.1:18099 token abc123")
  assert.equal(listeningLine("time=… level=INFO msg=\"session open\"", 18099), undefined)
  assert.throws(() => standInArgs(["-listen", "127.0.0.1:18099"]), OwnerRefusal)
  assert.throws(() => standInArgs([...hisBridgeArgs, "-token"]), OwnerRefusal)
  assert.throws(() => standInArgs(["-listen", "127.0.0.1:18099", "-token", "t", "-web-upstream", "host.docker.internal:1"]), OwnerRefusal)
})

// Compose's own interpolation, for what the override uses: $$ is a literal $.
const asCompose = (/** @type {any} */ value) => JSON.parse(JSON.stringify(value).replaceAll("$$", "$"))

test("override: owner images, only the bridge published, his bridge in the game server's network, its own volume", () => {
  assert.equal(goVersionOf("module x\n\ngo 1.24\n"), "1.24")
  assert.equal(goVersionOf("module x\ngo 1.25.3\n"), "1.25")
  assert.throws(() => goVersionOf("module x\n"), OwnerRefusal)
  const override = asCompose(parse(overrideText({ goVersion: "1.24" }), { customTags: [{ tag: "!override", collection: "seq", resolve: value => value }] }))
  assert.equal(override.name, ownerProject)
  assert.equal(override.services.db.image, ownerImages.db)
  assert.equal(override.services.game.image, ownerImages.game)
  assert.deepEqual(override.services.game.ports, [`127.0.0.1:${ownerPorts.bridge}:${ownerPorts.bridge}`])
  assert.equal(override.services.bridge.network_mode, "service:game")
  assert.deepEqual(override.services.bridge.profiles, ["owner"])
  assert.equal(override.services.bridge.build.context, "./host")
  const dockerfile = override.services.bridge.build.dockerfile_inline
  assert.match(dockerfile, /^FROM golang:1\.24-alpine AS build$/m)
  assert.match(dockerfile, /socat TCP-LISTEN:\$\{OWNER_WEB_PORT\},bind=127\.0\.0\.1,fork,reuseaddr TCP:host\.docker\.internal:\$\{OWNER_WEB_PORT\} & exec bifrost-host \\"\$@\\"/)
  assert.equal(override.volumes.database.name, ownerVolume)
})

const goodConfig = () => ({
  name: ownerProject,
  volumes: { database: { name: ownerVolume } },
  services: {
    db: { image: ownerImages.db },
    game: { image: ownerImages.game, ports: [{ host_ip: "127.0.0.1", published: String(ownerPorts.bridge), target: ownerPorts.bridge }] },
    bridge: { image: ownerImages.bridge, network_mode: "service:game" },
  },
})

test("config check: what docker compose config says owner mode would be", () => {
  assert.deepEqual(ownerConfigProblems(goodConfig()), [])
  const broken = (/** @type {(config: any) => void} */ change) => {
    const config = goodConfig()
    change(config)
    return ownerConfigProblems(config)
  }
  assert.equal(broken(config => (config.name = "bifrost")).length, 1)
  // A wrong database volume is also a volume outside the project, except the fork test world's, which is inside it.
  assert.equal(broken(config => (config.volumes.database.name = "bifrost_database")).length, 2)
  assert.equal(broken(config => (config.volumes.database.name = "bifrost-test_database")).length, 1)
  assert.equal(broken(config => (config.services.game.image = "bifrost-game")).length, 1)
  assert.equal(broken(config => (config.services.bridge.network_mode = "bridge")).length, 2, "not the game server's network, and a network mode not allowed")
  assert.equal(broken(config => config.services.game.ports.push({ host_ip: "127.0.0.1", published: "6900", target: 6900 })).length, 1)
  assert.equal(broken(config => (config.services.db.ports = [{ host_ip: "127.0.0.1", published: "3306", target: 3306 }])).length, 1)
  assert.equal(broken(config => delete config.services.bridge).length, 1)
  assert.equal(ownerConfigProblems(undefined).length, 3)
})

test("clean checkout: no fork folders, no fork text, no commit of mine, no changes, not the main checkout", () => {
  const clean = { isMain: false, forkFolders: [], markedFiles: [], forkCommits: 0, changed: [] }
  assert.deepEqual(checkoutProblems(clean), [])
  assert.equal(checkoutProblems({ ...clean, isMain: true }).length, 1)
  assert.equal(checkoutProblems({ ...clean, forkFolders: ["addons/atelier/server"] }).length, 1)
  assert.equal(checkoutProblems({ ...clean, markedFiles: ["compose.yml"] }).length, 1)
  assert.equal(checkoutProblems({ ...clean, forkCommits: 3 }).length, 1)
  assert.equal(checkoutProblems({ ...clean, forkCommits: undefined }).length, 1, "no telling is a refusal")
  assert.equal(checkoutProblems({ ...clean, changed: ["client/session.mjs"] }).length, 1)
  assert.deepEqual(checkoutProblems({ ...clean, gitRefusal: "not a git checkout" }), ["not a git checkout"])
})

test("his .env names owner mode's Compose settings, and a different value there is refused", () => {
  const values = { COMPOSE_PROJECT_NAME: ownerProject, COMPOSE_FILE: composeFile }
  const written = envFileText("", values)
  assert.match(written, new RegExp(`^COMPOSE_PROJECT_NAME=${ownerProject}$`, "m"))
  assert.ok(written.includes(`\nCOMPOSE_FILE=${composeFile}\n`))
  assert.equal(envFileText(written, values), written)
  assert.ok(envFileText("OTHER=1", values).startsWith("OTHER=1\n# "))
  assert.throws(() => envFileText("COMPOSE_PROJECT_NAME=bifrost\n", values), OwnerRefusal)
})

test("his roster is set to sign in afresh, and nothing else in it changes", () => {
  const roster = [{ username: "a", password: "x", ready: true, role: "farm" }, { username: "b", ready: false }]
  assert.deepEqual(JSON.parse(rosterNotReady(JSON.stringify(roster)) ?? "null"), [{ username: "a", password: "x", ready: false, role: "farm" }, { username: "b", ready: false }])
  assert.equal(rosterNotReady("{}"), undefined)
  assert.equal(rosterNotReady("not json"), undefined)
})

test("the host's world: recorded by reads, and every change named", () => {
  const answers = new Map([
    ["ps", "c1\tbifrost-game-1\trunning\nc2\tbifrost-db-1\trunning\n"],
    ["image inspect --format {{.Id}} bifrost-game", "sha256:game"],
    ["image inspect --format {{.Id}} bifrost-db", "sha256:db"],
    ["volume ls --format {{.Name}}", "bifrost_database\nbifrost-test_database\nother\n"],
    ["volume inspect --format {{.CreatedAt}} bifrost_database", "2026-12-01T00:00:00Z"],
  ])
  const asked = []
  const docker = (/** @type {string[]} */ args) => {
    asked.push(args.join(" "))
    const answer = args[0] === "ps" ? answers.get("ps") : answers.get(args.join(" "))
    return answer === undefined ? { status: 1, stdout: "" } : { status: 0, stdout: answer }
  }
  const before = readHostWorld(docker)
  assert.deepEqual(before.containers, { "bifrost-game-1": "c1 running", "bifrost-db-1": "c2 running" })
  assert.deepEqual(before.images, { "bifrost-game": "sha256:game", "bifrost-db": "sha256:db", "bifrost-test-game": "absent", "bifrost-test-db": "absent" })
  assert.deepEqual(before.volumes, { bifrost_database: "2026-12-01T00:00:00Z" })
  assert.ok(asked.every(line => /^(ps|image inspect|volume ls|volume inspect) /.test(line)), "only reads")
  assert.deepEqual(hostWorldChanges(before, before), [])
  const after = structuredClone(before)
  after.containers["bifrost-game-1"] = "c1 exited"
  delete after.containers["bifrost-db-1"]
  after.images["bifrost-game"] = "sha256:other"
  after.volumes.bifrost_database = "2026-12-12T00:00:00Z"
  after.volumes.bifrost_extra = "2026-12-12T00:00:00Z"
  const changes = hostWorldChanges(before, after)
  assert.equal(changes.length, 5)
  assert.ok(changes.some(line => line === "container bifrost-game-1 changed: c1 running -> c1 exited"))
  assert.ok(changes.some(line => line.startsWith("container bifrost-db-1 is gone")))
  assert.ok(changes.some(line => line === "image bifrost-game changed: sha256:game -> sha256:other"))
  assert.throws(() => readHostWorld(() => ({ status: 1, stdout: "" })), OwnerRefusal, "a world it cannot read is a refusal")
})

test("owner mode's environment: the test project and files, the guard in every Node process, other worlds' settings dropped", () => {
  const made = ownerEnv({ NODE_OPTIONS: "--max-old-space-size=4096", BIFROST_URL: "http://127.0.0.1:8099/", BIFROST_TOKEN: "t", BIFROST_LOGIN_PORT: "16900", PATH: "p" }, { checkout, guardUrl: "file:///guard.mjs" })
  assert.equal(made.COMPOSE_PROJECT_NAME, ownerProject)
  assert.equal(made.COMPOSE_FILE, [path.join(checkout, "compose.yml"), ownerFiles(checkout).override].join(path.delimiter))
  assert.equal(made.COMPOSE_PATH_SEPARATOR, path.delimiter)
  assert.equal(made.BIFROST_OWNER_CHECKOUT, checkout)
  assert.equal(made.NODE_OPTIONS, "--max-old-space-size=4096 --import=file:///guard.mjs")
  for (const name of ["BIFROST_URL", "BIFROST_TOKEN", "BIFROST_LOGIN_PORT"]) assert.equal(made[name], undefined, name)
  assert.equal(made.PATH, "p")
})

// The guard in a real Node process. Every Docker call asked here would only read if it ran.
const guardUrl = pathToFileURL(path.join(root, "addons", "atelier", "scripts", "owner-guard.mjs")).href
function underGuard(/** @type {string} */ code, /** @type {string | undefined} */ dir) {
  const environment = { ...process.env, BIFROST_OWNER_CHECKOUT: dir }
  if (!dir) delete environment.BIFROST_OWNER_CHECKOUT
  return spawnSync(process.execPath, ["--import", guardUrl, "--input-type=module", "-e", code], { encoding: "utf8", env: environment, windowsHide: true })
}
function fakeCheckout() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bifrost-owner-guard-"))
  mkdirSync(path.join(dir, "scripts"), { recursive: true })
  writeFileSync(path.join(dir, "scripts", "host.mjs"), "")
  return dir
}

test("guard process: a refused Docker call stops the process with status 70 and is logged; named imports are wrapped too", () => {
  const dir = fakeCheckout()
  try {
    const named = underGuard(`import { spawnSync } from "node:child_process"; spawnSync("docker", ["image", "inspect", "bifrost-test-game"]); console.log("still running")`, dir)
    assert.equal(named.status, refusalStatus, named.stderr)
    assert.doesNotMatch(named.stdout, /still running/)
    assert.match(named.stderr, /\[owner guard\] Refused, and stopping .*bifrost-test-game/)
    const project = underGuard(`import cp from "node:child_process"; cp.execFileSync("docker", ["compose", "--project-name", "bifrost", "version"])`, dir)
    assert.equal(project.status, refusalStatus, project.stderr)
    const shell = underGuard(`import { execSync } from "node:child_process"; execSync("docker ps")`, dir)
    assert.equal(shell.status, refusalStatus, shell.stderr)
    const bridge = underGuard(`import { spawnSync } from "node:child_process"; spawnSync(${JSON.stringify(ownerFiles(dir).bridge)}, ["-version"])`, dir)
    assert.equal(bridge.status, refusalStatus, bridge.stderr)
    const log = readFileSync(ownerFiles(dir).refusals, "utf8")
    assert.equal(log.trim().split("\n").length, 4)
    const allowed = underGuard(`import { spawnSync } from "node:child_process"; const r = spawnSync(process.execPath, ["-e", "console.log(process.env.BIFROST_OWNER_CHECKOUT ? 'ok' : 'no')"], { encoding: "utf8" }); console.log(r.stdout.trim())`, dir)
    assert.equal(allowed.status, 0, allowed.stderr)
    assert.equal(allowed.stdout.trim(), "ok")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("guard process: it refuses to load without the owner's checkout, or in a checkout holding the fork", () => {
  const missing = underGuard("console.log('ran')", undefined)
  assert.equal(missing.status, refusalStatus)
  assert.doesNotMatch(missing.stdout, /ran/)
  const dir = fakeCheckout()
  try {
    mkdirSync(path.join(dir, "addons", "atelier", "server"), { recursive: true })
    writeFileSync(path.join(dir, "addons", "atelier", "server", "upstream.mjs"), "")
    const forked = underGuard("console.log('ran')", dir)
    assert.equal(forked.status, refusalStatus)
    assert.match(forked.stderr, /not his clean code/)
    assert.ok(existsSync(ownerFiles(dir).refusals))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  // A checkout of mine from before the folder move is not his clean code either.
  const old = fakeCheckout()
  try {
    mkdirSync(path.join(old, "server", "fork"), { recursive: true })
    writeFileSync(path.join(old, "server", "fork", "upstream.mjs"), "")
    const forked = underGuard("console.log('ran')", old)
    assert.equal(forked.status, refusalStatus)
    assert.match(forked.stderr, /holds Atelier's server\/fork, so it is not his clean code/)
    // Nor is one that holds any add-on at all, even one with only a page in it.
    rmSync(path.join(old, "server", "fork"), { recursive: true, force: true })
    mkdirSync(path.join(old, "addons", "zoom-slider", "web"), { recursive: true })
    const withAddon = underGuard("console.log('ran')", old)
    assert.equal(withAddon.status, refusalStatus)
    assert.match(withAddon.stderr, /holds Atelier's addons, so it is not his clean code/)
  } finally {
    rmSync(old, { recursive: true, force: true })
  }
})
