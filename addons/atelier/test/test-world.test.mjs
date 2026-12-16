// The test world (addons/atelier/scripts/test-world.mjs) and the generic changes that let a second world run beside the
// first. The "defaults" tests are the host's guarantee: with no test settings, compose.yml and rathena/start.sh
// give the same project, containers, volume, ports and rAthena config as before, so the host's next start finds
// its own database. A renamed volume would start it with an empty one.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { parse } from "yaml"
import {
  botCount, checkoutOf, configProblems, crowdRefusal, hostPorts, hostWebPort, isLauncherOf, ports, project, samePath, worldEnv,
} from "../scripts/test-world.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const testPorts = { BIFROST_LOGIN_PORT: "16900", BIFROST_CHAR_PORT: "16121", BIFROST_MAP_PORT: "15121" }

// Compose's own interpolation, for the forms compose.yml uses: ${NAME}, ${NAME:-default} and $$.
const interpolate = (value, env) => {
  if (typeof value === "string") return value.replace(/\$\$|\$\{(\w+)(?::-([^}]*))?\}/g, (match, name, fallback) => (match === "$$" ? "$" : env[name] || fallback || ""))
  if (Array.isArray(value)) return value.map(item => interpolate(item, env))
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, interpolate(item, env)]))
  return value
}
const composeFile = env => interpolate(parse(readFileSync(path.join(root, "compose.yml"), "utf8")), env)
// The health check as bash runs it: the character server's port in hex, as /proc/net/tcp shows it.
const asBashRunsIt = command => command.replaceAll("$$", "$").replace(/'\$\(printf %04X (\d+)\)'/g, (_, port) => Number(port).toString(16).toUpperCase().padStart(4, "0"))
const hostHealthCheck = "for port in 6900 6121 5121; do (true </dev/tcp/127.0.0.1/$port); done; grep -q ' 0100007F:17E9 01 ' /proc/net/tcp"

test("defaults: compose.yml keeps the host's project, containers, volume, ports and health check", () => {
  const config = composeFile({})
  assert.equal(config.name, "bifrost")
  assert.deepEqual(Object.keys(config.services).sort(), ["db", "game"])
  for (const service of Object.values(config.services)) {
    // Containers and images keep Compose's <project>-<service> names: bifrost-db-1, bifrost-game-1, bifrost-game.
    assert.equal(service.container_name, undefined)
    assert.equal(service.image, undefined)
  }
  assert.deepEqual(Object.keys(config.volumes), ["database"])
  assert.equal(config.volumes.database?.name, undefined)
  assert.deepEqual(config.services.db.volumes, ["database:/var/lib/mysql"])
  assert.deepEqual(config.services.game.ports, ["127.0.0.1:6900:6900", "127.0.0.1:6121:6121", "127.0.0.1:5121:5121"])
  assert.equal(asBashRunsIt(config.services.game.healthcheck.test[3]), hostHealthCheck)
  // Empty, so rathena/start.sh writes no port of its own and rAthena keeps 6900, 6121 and 5121.
  for (const name of Object.keys(testPorts)) assert.equal(config.services.game.environment[name], "")
})

test("the test world's settings move every game server port, and only those", () => {
  const config = composeFile(testPorts)
  assert.equal(config.name, "bifrost", "the project name comes from COMPOSE_PROJECT_NAME, not the file")
  assert.deepEqual(config.services.game.ports, ["127.0.0.1:16900:16900", "127.0.0.1:16121:16121", "127.0.0.1:15121:15121"])
  assert.equal(asBashRunsIt(config.services.game.healthcheck.test[3]), "for port in 16900 16121 15121; do (true </dev/tcp/127.0.0.1/$port); done; grep -q ' 0100007F:3EF9 01 ' /proc/net/tcp")
  assert.deepEqual(Object.fromEntries(Object.keys(testPorts).map(name => [name, config.services.game.environment[name]])), testPorts)
})

// Compose itself, when it is installed: `config` only reads the file and the environment, and changes nothing.
const hasCompose = spawnSync("docker", ["compose", "version"], { windowsHide: true }).status === 0
const resolved = env => {
  // A checkout's .env (the test world writes one) must not stand in for the defaults: an empty one replaces it.
  const empty = path.join(mkdtempSync(path.join(os.tmpdir(), "bifrost-env-")), "empty.env")
  writeFileSync(empty, "")
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^COMPOSE_|^BIFROST_(LOGIN|CHAR|MAP)_PORT$/.test(name)))
  const result = spawnSync("docker", ["compose", "--env-file", empty, "config", "--format", "json"], { cwd: root, env: { ...clean, ...env }, encoding: "utf8", windowsHide: true })
  rmSync(path.dirname(empty), { recursive: true, force: true })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

test("defaults: Docker Compose resolves the host's own project, volume and ports", { skip: !hasCompose && "Docker Compose is not installed" }, () => {
  const config = resolved({})
  assert.equal(config.name, "bifrost")
  assert.equal(config.volumes.database.name, "bifrost_database")
  assert.deepEqual(config.services.game.ports.map(port => `${port.host_ip}:${port.published}:${port.target}`), ["127.0.0.1:6900:6900", "127.0.0.1:6121:6121", "127.0.0.1:5121:5121"])
  assert.equal(asBashRunsIt(config.services.game.healthcheck.test[3]), hostHealthCheck)
  assert.ok(configProblems(config).length > 0, "the host's own config never passes for the test world's")
})

test("Docker Compose puts the test world in its own project, volume and ports", { skip: !hasCompose && "Docker Compose is not installed" }, () => {
  const env = worldEnv({})
  const config = resolved({ COMPOSE_PROJECT_NAME: env.COMPOSE_PROJECT_NAME, ...testPorts })
  assert.equal(config.name, "bifrost-test")
  assert.equal(config.volumes.database.name, "bifrost-test_database")
  assert.deepEqual(configProblems(config), [])
})

// The port block of rathena/start.sh, run by bash on stand-in config files.
const startScript = readFileSync(path.join(root, "rathena", "start.sh"), "utf8").replaceAll("\r\n", "\n")
const portBlock = (() => {
  const lines = startScript.split("\n")
  const first = lines.findIndex(line => line.startsWith("# Atelier: a second world beside the first runs its servers"))
  const last = lines.findIndex((line, index) => index > first && line === "fi")
  return first < 0 || last < 0 ? undefined : lines.slice(first, last + 1).join("\n")
})()
const bashWorks = spawnSync("bash", ["-s"], { input: "echo ok", encoding: "utf8", windowsHide: true }).stdout?.trim() === "ok"

function runPortBlock(env) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bifrost-start-"))
  try {
    const before = { login: "new_account: yes\n", char: "char_ip: 127.0.0.1\n", map: "map_ip: 127.0.0.1\n" }
    const conf = name => path.join(dir, "conf", "import", `${name}_conf.txt`)
    spawnSync("bash", ["-s"], { cwd: dir, input: "mkdir -p conf/import", windowsHide: true })
    for (const [name, text] of Object.entries(before)) writeFileSync(conf(name), text)
    // The variables are set in the script itself: a bash from WSL would not see this process's environment.
    const setup = ["unset BIFROST_LOGIN_PORT BIFROST_CHAR_PORT BIFROST_MAP_PORT", ...Object.entries(env).map(([name, value]) => `export ${name}='${value}'`)].join("\n")
    const result = spawnSync("bash", ["-euo", "pipefail", "-s"], { cwd: dir, input: `${setup}\n${portBlock}\n`, encoding: "utf8", windowsHide: true })
    const after = Object.fromEntries(Object.keys(before).map(name => [name, readFileSync(conf(name), "utf8")]))
    return { status: result.status, before, after }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("defaults: rathena/start.sh writes no port unless a second world asks for one", { skip: !bashWorks && "bash is not available" }, () => {
  assert.ok(portBlock, "the port block is in rathena/start.sh")
  // Everywhere else the ports are rAthena's own: no config file the script writes names one.
  assert.doesNotMatch(startScript.replace(portBlock, ""), /^(login|char|map)_port:/m)
  const { status, before, after } = runPortBlock({})
  assert.equal(status, 0)
  assert.deepEqual(after, before)
})

test("rathena/start.sh makes rAthena listen on, and tell the client, the test world's ports", { skip: !bashWorks && "bash is not available" }, () => {
  const { status, before, after } = runPortBlock(testPorts)
  assert.equal(status, 0)
  assert.equal(after.login, `${before.login}login_port: 16900\n`)
  assert.equal(after.char, `${before.char}login_port: 16900\nchar_port: 16121\n`)
  assert.equal(after.map, `${before.map}char_port: 16121\nmap_port: 15121\n`)
  for (const bad of ["08", "70000", "6900\nmap_port: 1", "abc"]) {
    const refused = runPortBlock({ ...testPorts, BIFROST_MAP_PORT: bad })
    assert.equal(refused.status, 1, `refuses ${JSON.stringify(bad)}`)
    assert.deepEqual(refused.after, refused.before)
  }
})

test("a second Compose project names its own images and never retags the host's", async () => {
  const before = process.env.COMPOSE_PROJECT_NAME
  process.env.COMPOSE_PROJECT_NAME = project
  try {
    const { localImages, prepareImages, registry } = await import("../../../server/images.mjs?second-world")
    assert.deepEqual({ ...localImages }, { db: "bifrost-test-db", game: "bifrost-test-game" })
    // Neither image is there yet, and the registry has only the first world's names, so the second world builds
    // its own (from Docker's cache when its rathena/ matches).
    const calls = []
    const published = [`${registry}/bifrost-db:abc`, `${registry}/bifrost-game:abc`]
    const docker = args => {
      calls.push(args.join(" "))
      return { status: args[0] !== "pull" || published.includes(args.at(-1)) ? 0 : 1, stdout: "" }
    }
    assert.equal(prepareImages({ source: "abc", docker }), "build")
    assert.ok(calls.every(call => !call.startsWith("tag ")))
    assert.ok(!calls.some(call => /(^| )bifrost-(game|db)$/.test(call)), "the host's bifrost-game and bifrost-db are never named")
  } finally {
    if (before === undefined) delete process.env.COMPOSE_PROJECT_NAME
    else process.env.COMPOSE_PROJECT_NAME = before
  }
  const { localImages } = await import("../../../server/images.mjs")
  assert.deepEqual({ ...localImages }, { db: "bifrost-db", game: "bifrost-game" })
})

test("the page and the bots find the login server by ?login= in their address, 6900 otherwise", async t => {
  const { GameSession } = await import("../../../client/session.mjs")
  const opened = []
  const previous = { WebSocket: globalThis.WebSocket, location: globalThis.location }
  globalThis.WebSocket = class {
    static OPEN = 1
    readyState = 0
    constructor(url) {
      opened.push(url.searchParams.get("to"))
    }
    send() {}
    close() {}
  }
  t.after(() => {
    globalThis.WebSocket = previous.WebSocket
    if (previous.location === undefined) delete globalThis.location
    else globalThis.location = previous.location
  })
  const loginTo = address => {
    globalThis.location = new URL(address)
    const session = new GameSession({ encodeLogin: () => Uint8Array.of(0x64, 0) }, () => {})
    session.connect("invite", "tester", "password")
    session.close()
    return opened.at(-1)
  }
  assert.equal(loginTo("http://127.0.0.1:8099/"), "127.0.0.1:6900")
  assert.equal(loginTo("http://127.0.0.1:18099/?login=16900"), "127.0.0.1:16900")
  for (const junk of ["?login=", "?login=abc", "?login=0", "?login=70000", "?login=1.5", "?other=16900"]) {
    assert.equal(loginTo(`http://127.0.0.1:18099/${junk}`), "127.0.0.1:6900", junk)
  }
})

test("the test world's settings never reach the host's world", () => {
  const env = worldEnv({ PATH: "x", COMPOSE_PROJECT_NAME: "bifrost", BIFROST_URL: "http://127.0.0.1:8099/", BIFROST_TOKEN: "host" })
  assert.equal(env.COMPOSE_PROJECT_NAME, "bifrost-test")
  assert.deepEqual([env.BIFROST_LOGIN_PORT, env.BIFROST_CHAR_PORT, env.BIFROST_MAP_PORT], ["16900", "16121", "15121"])
  assert.equal(env.BIFROST_URL, undefined)
  assert.equal(env.BIFROST_TOKEN, undefined)
  assert.equal(env.PATH, "x")
  assert.ok(Object.values(ports).every(port => !hostPorts.includes(port)))
  assert.equal(new Set(Object.values(ports)).size, Object.values(ports).length)
})

test("the test world's config check refuses anything of the host's", () => {
  const ok = {
    name: "bifrost-test",
    volumes: { database: { name: "bifrost-test_database" } },
    services: {
      db: {},
      game: {
        ports: [16900, 16121, 15121].map(port => ({ host_ip: "127.0.0.1", published: String(port), target: port })),
        environment: { BIFROST_LOGIN_PORT: "16900", BIFROST_CHAR_PORT: "16121", BIFROST_MAP_PORT: "15121" },
      },
    },
  }
  assert.deepEqual(configProblems(ok), [])
  assert.equal(configProblems({ ...ok, name: "bifrost" }).length, 1)
  assert.equal(configProblems({ ...ok, volumes: { database: { name: "bifrost_database" } } }).length, 1)
  const hostPortsBack = structuredClone(ok)
  hostPortsBack.services.game.ports[0] = { host_ip: "127.0.0.1", published: "6900", target: 6900 }
  assert.equal(configProblems(hostPortsBack).length, 2)
  const quietRathena = structuredClone(ok)
  quietRathena.services.game.environment.BIFROST_MAP_PORT = ""
  assert.equal(configProblems(quietRathena).length, 1)
  assert.ok(configProblems(undefined).length >= 3)
})

test("only the test world's own launcher counts as it, never the host's or another checkout's", () => {
  const here = path.join(os.tmpdir(), "worktrees", "talk")
  const launcher = path.join(here, "scripts", "host.mjs")
  assert.ok(isLauncherOf(`"C:\\Program Files\\nodejs\\node.exe" ${launcher} --port 18099`, here))
  assert.ok(isLauncherOf(`node ${launcher.replaceAll("\\", "/").toUpperCase()} --port 18099`, here))
  assert.ok(!isLauncherOf("\"C:\\Program Files\\nodejs\\node.exe\" scripts/host.mjs", here), "the host's npm start")
  assert.ok(!isLauncherOf(`node ${path.join(os.tmpdir(), "worktrees", "other", "scripts", "host.mjs")}`, here))
  assert.ok(!isLauncherOf("", here))
})

test("the test world never starts in the repository's main checkout, where the host's world runs", t => {
  const { main, refusal } = checkoutOf(root)
  assert.ok(main, "git knows the main checkout")
  // Only git's read-only rev-parse runs in the main checkout.
  assert.match(checkoutOf(main).refusal ?? "", /main checkout, where the host's own world runs/)
  if (samePath(root, main)) t.diagnostic("This is the main checkout itself, as in CI: it is refused too.")
  else assert.equal(refusal, undefined, "a git worktree may start it")
  // A folder outside any worktree is refused too, whether or not some repository encloses it.
  assert.ok(checkoutOf(mkdtempSync(path.join(os.tmpdir(), "bifrost-nogit-"))).refusal)
})

test("--bots is a whole number from 0 to 2,000, 20 when not given, and over 1,000 only while the host's world is stopped", () => {
  assert.equal(botCount([]), 20)
  assert.equal(botCount(["--bots", "0"]), 0)
  assert.equal(botCount(["--bots", "1000"]), 1000)
  assert.equal(botCount(["--bots", "2000"]), 2000)
  assert.equal(crowdRefusal(1000, true), undefined)
  assert.equal(crowdRefusal(2000, false), undefined)
  assert.match(crowdRefusal(1001, true) ?? "", /host's world is running/)
  assert.ok(hostPorts.includes(hostWebPort), "the port asked is one of the host's own")
  for (const bad of [["--bots"], ["--bots", "2001"], ["--bots", "-1"], ["--bots", "1.5"], ["--bots", "many"], ["--bots", "--assets"]]) {
    assert.equal(botCount(bad), undefined, bad.join(" "))
  }
})

test("paths compare as the file system does", () => {
  assert.ok(samePath(root, `${root}${path.sep}`))
  assert.ok(samePath(root, path.join(root, "server", "..")))
  if (process.platform === "win32") assert.ok(samePath(root.toUpperCase(), root.toLowerCase()))
  assert.ok(!samePath(root, path.join(root, "server")))
})

test("the second slot has its own project and ports, and a checkout keeps the slot its .env names", async () => {
  const { chooseSlot, slots, hostPorts: host } = await import("../scripts/test-world.mjs")
  const used = [...host, ...Object.values(slots[1].ports)]
  for (const port of Object.values(slots[2].ports)) assert.ok(!used.includes(port), `slot 2's port ${port} is taken by the host or slot 1`)
  assert.notEqual(slots[2].project, slots[1].project)
  const dir = mkdtempSync(path.join(os.tmpdir(), "bifrost-slot-"))
  try {
    assert.equal(chooseSlot([], {}, dir), 1)
    assert.equal(chooseSlot(["start", "--slot", "2"], {}, dir), 2)
    assert.equal(chooseSlot([], { BIFROST_TEST_SLOT: "2" }, dir), 2)
    assert.throws(() => chooseSlot(["--slot", "3"], {}, dir), /slots 1 and 2/)
    writeFileSync(path.join(dir, ".env"), "COMPOSE_PROJECT_NAME=bifrost-test-2\r\n")
    assert.equal(chooseSlot(["status"], {}, dir), 2)
    assert.equal(chooseSlot(["status", "--slot", "1"], {}, dir), 1, "--slot wins; start then refuses, as the .env names the other project")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
