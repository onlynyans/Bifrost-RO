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
})

test("the test world's settings move every game server port, and only those", () => {
  const config = composeFile(testPorts)
  assert.equal(config.name, "bifrost", "the project name comes from COMPOSE_PROJECT_NAME, not the file")
  assert.deepEqual(config.services.game.ports, ["127.0.0.1:16900:6900", "127.0.0.1:16121:6121", "127.0.0.1:15121:5121"])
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
  assert.ok(configProblems(config).length > 0, "the host's own config never passes for the test world's")
})

test("Docker Compose puts the test world in its own project, volume and ports", { skip: !hasCompose && "Docker Compose is not installed" }, () => {
  const env = worldEnv({})
  const config = resolved({ COMPOSE_PROJECT_NAME: env.COMPOSE_PROJECT_NAME, ...testPorts })
  assert.equal(config.name, "bifrost-test")
  assert.equal(config.volumes.database.name, "bifrost-test_database")
  assert.deepEqual(configProblems(config), [])
})

test("the test world's images are its own, and what is downloaded for it never becomes the host's", async () => {
  const { localImages, prepareImages, projectImages, registry } = await import("../../../server/images.mjs")
  assert.deepEqual({ ...projectImages(project) }, { db: "bifrost-test-db", game: "bifrost-test-game" })
  assert.deepEqual({ ...localImages }, { db: "bifrost-db", game: "bifrost-game" })
  const calls = []
  const docker = args => {
    calls.push(args.join(" "))
    return { status: 0, stdout: "" }
  }
  const pulled = []
  assert.equal(await prepareImages({ source: "abc", project, docker, pull: async image => { pulled.push(image); return 0 } }), "pulled")
  assert.deepEqual(pulled, [`${registry}/bifrost-db:abc`, `${registry}/bifrost-game:abc`])
  assert.deepEqual(calls.filter(call => call.startsWith("tag ")).map(call => call.split(" ").at(-1)), ["bifrost-test-db", "bifrost-test-game"])
  assert.ok(!calls.some(call => /(^| )bifrost-(game|db)$/.test(call)), "the host's bifrost-game and bifrost-db are never named")
})

test("the test world's bridge routes the client's usual ports to the test world's, and to none of the host's", async () => {
  const { bridgeAllow, publishedGamePorts } = await import("../../../server/launcher.mjs")
  const routes = bridgeAllow(publishedGamePorts(worldEnv({}))).split(",")
  assert.deepEqual(routes, ["127.0.0.1:6900=127.0.0.1:16900", "127.0.0.1:6121=127.0.0.1:16121", "127.0.0.1:5121=127.0.0.1:15121"])
  for (const route of routes) assert.ok(!hostPorts.includes(Number(route.split(":").at(-1))), route)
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
        ports: [[16900, 6900], [16121, 6121], [15121, 5121]].map(([port, target]) => ({ host_ip: "127.0.0.1", published: String(port), target })),
      },
    },
  }
  assert.deepEqual(configProblems(ok), [])
  assert.equal(configProblems({ ...ok, name: "bifrost" }).length, 1)
  assert.equal(configProblems({ ...ok, volumes: { database: { name: "bifrost_database" } } }).length, 1)
  const hostPortsBack = structuredClone(ok)
  hostPortsBack.services.game.ports[0] = { host_ip: "127.0.0.1", published: "6900", target: 6900 }
  assert.equal(configProblems(hostPortsBack).length, 2)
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
