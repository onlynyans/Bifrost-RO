// The test world's owner mode, its commands (addons/atelier/scripts/owner-world.mjs): owner-checkout refusing the main
// checkout, fork worktrees and folders holding fork code before any git command changes anything; a failed start
// still comparing the host's world; stop's part taking owner mode down with its own project and files; and the
// comparison's messages. Git commands that would change something are handed to a stand-in that runs nothing, and
// Docker is faked: nothing here changes a checkout or a container.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { bridgeContainer, ownerFiles, ownerProject } from "../scripts/owner-mode.mjs"
import { compareHostWorld, endFailedStart, ownerCheckout, ownerStop, placeRefusal } from "../scripts/owner-world.mjs"
import { checkoutOf } from "../scripts/test-world.mjs"

const root = path.resolve(import.meta.dirname, "../../..")
const read = (/** @type {string} */ dir, /** @type {string[]} */ ...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }).stdout.trim()
const where = (/** @type {string} */ dir) => ({ head: read(dir, "rev-parse", "HEAD"), branch: read(dir, "symbolic-ref", "-q", "HEAD") })

test("owner-checkout refuses the main checkout and a fork worktree as --place before any git command, and leaves both as they were", async () => {
  const main = checkoutOf(root).main ?? root
  const before = { main: where(main), here: where(root) }
  /** @type {string[][]} */
  const ran = []
  const run = (/** @type {string[]} */ args) => {
    ran.push(args)
    return 1
  }
  await assert.rejects(ownerCheckout(["--place", main], { run }), /main checkout/)
  await assert.rejects(ownerCheckout(["--place", root], { run }), /main checkout|fork worktree|fork's folders/)
  const nested = path.join(main, "owner-checkout-test-never-made")
  await assert.rejects(ownerCheckout(["--place", nested], { run }), /main checkout/)
  assert.deepEqual(ran, [], "no git command that changes anything ran, the fetch included")
  assert.equal(existsSync(nested), false)
  assert.deepEqual({ main: where(main), here: where(root) }, before)
})

// A small repository of its own: his code on refs/remotes/origin/main, the fork's branch mine with addons/atelier/server.
function repository() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bifrost-owner-repo-"))
  const repo = path.join(dir, "repo")
  mkdirSync(repo)
  const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) => {
    const result = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" })
    assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`)
  }
  git(repo, "init", "-q", "-b", "main")
  writeFileSync(path.join(repo, "compose.yml"), "name: bifrost\n")
  git(repo, "add", ".")
  git(repo, "commit", "-q", "-m", "his code")
  git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
  git(repo, "checkout", "-q", "-b", "mine")
  mkdirSync(path.join(repo, "addons", "atelier", "server"), { recursive: true })
  writeFileSync(path.join(repo, "addons", "atelier", "server", "upstream.mjs"), "// Atelier: hooks\n")
  git(repo, "add", ".")
  git(repo, "commit", "-q", "-m", "the fork")
  git(repo, "checkout", "-q", "main")
  const clean = path.join(dir, "clean")
  const onBranch = path.join(dir, "on-branch")
  const forked = path.join(dir, "forked")
  git(repo, "worktree", "add", "-q", "--detach", clean, "refs/remotes/origin/main")
  git(repo, "worktree", "add", "-q", onBranch, "mine")
  git(repo, "worktree", "add", "-q", "--detach", forked, "mine")
  return { dir, repo, clean, onBranch, forked }
}

test("owner-checkout's place check: only a detached, clean worktree of this repository may be moved to his code", () => {
  const { dir, repo, clean, onBranch, forked } = repository()
  try {
    assert.equal(placeRefusal(clean, repo), undefined)
    assert.match(placeRefusal(repo, repo) ?? "", /main checkout/)
    assert.match(placeRefusal(onBranch, repo) ?? "", /on the branch mine, so it is a fork worktree/)
    assert.match(placeRefusal(forked, repo) ?? "", /fork's folders addons\/atelier\/server/)
    assert.match(placeRefusal(forked, repo) ?? "", /1 commit\(s\) of the fork's branch mine/)
    const other = mkdtempSync(path.join(os.tmpdir(), "bifrost-owner-other-"))
    assert.match(placeRefusal(other, repo) ?? "", /not a worktree of this repository/)
    rmSync(other, { recursive: true, force: true })
    writeFileSync(path.join(clean, "stray.txt"), "a change of its own\n")
    assert.match(placeRefusal(clean, repo) ?? "", /changes of its own/)
  } finally {
    spawnSync("git", ["worktree", "prune"], { cwd: repo })
    rmSync(dir, { recursive: true, force: true })
  }
})

const world = (/** @type {string} */ state) => ({ containers: { "bifrost-game-1": `c1 ${state}` }, images: { "bifrost-game": "sha256:a" }, volumes: { bifrost_database: "2026-12-10" } })

test("a failed start stops owner mode without stop's own comparison, then compares the host's world from memory", async () => {
  /** @type {string[]} */
  const told = []
  /** @type {any[]} */
  const stops = []
  const changes = await endFailedStart(world("running"), { stopWorld: async options => stops.push(options), read: () => world("exited"), tell: text => told.push(text) })
  assert.deepEqual(stops, [{ compare: false }])
  assert.deepEqual(changes, ["container bifrost-game-1 changed: c1 running -> c1 exited"])
  assert.match(told.join("\n"), /NOT as it was before owner mode started/)
  told.length = 0
  assert.deepEqual(await endFailedStart(world("running"), { stopWorld: async () => {}, read: () => world("running"), tell: text => told.push(text) }), [])
  assert.match(told.join("\n"), /is as it was before owner mode started/)
})

test("a failed start compares the host's world even when the stop itself fails, and still reports the stop's failure", async () => {
  /** @type {string[]} */
  const told = []
  await assert.rejects(
    endFailedStart(world("running"), { stopWorld: async () => { throw new Error("Still there: bifrost-test-game-1.") }, read: () => world("running"), tell: text => told.push(text) }),
    /Still there/,
  )
  assert.match(told.join("\n"), /is as it was before owner mode started/)
  told.length = 0
  await endFailedStart(world("running"), { stopWorld: async () => {}, read: () => { throw new Error("Docker did not answer") }, tell: text => told.push(text) })
  assert.match(told.join("\n"), /could not be read after the failed start/)
})

test("stop's part for owner mode: down with --project-name bifrost-test, owner mode's files, from his checkout; then the bridge container", () => {
  const checkout = mkdtempSync(path.join(os.tmpdir(), "bifrost-owner-stop-"))
  try {
    const override = ownerFiles(checkout).override
    mkdirSync(path.dirname(override), { recursive: true })
    writeFileSync(override, "name: bifrost-test\n")
    /** @type {{ args: string[], options: any }[]} */
    const ran = []
    const run = (/** @type {string[]} */ args, /** @type {any} */ options = {}) => {
      ran.push({ args, options })
      return /** @type {any} */ ({ status: 0, stdout: "", stderr: "" })
    }
    ownerStop(checkout, { override }, { run, list: () => [{ name: "bifrost-test-game-1" }, { name: bridgeContainer }] })
    assert.deepEqual(ran.map(call => call.args), [["compose", "--project-name", ownerProject, "down", "--remove-orphans"], ["rm", "-f", bridgeContainer]])
    assert.equal(ran[0].options.cwd, checkout)
    assert.equal(ran[0].options.env.COMPOSE_PROJECT_NAME, ownerProject)
    assert.equal(ran[0].options.env.COMPOSE_FILE, [path.join(checkout, "compose.yml"), override].join(path.delimiter))
    ran.length = 0
    ownerStop(checkout, { override }, { run, list: () => [] })
    assert.deepEqual(ran, [], "nothing to take down")
    assert.throws(() => ownerStop(checkout, { override }, { run: () => /** @type {any} */ ({ status: 1 }), list: () => [{ name: "bifrost-test-db-1" }] }), /down failed/)
  } finally {
    rmSync(checkout, { recursive: true, force: true })
  }
})

test("the host's world compared with the start's record: nothing without a record, a check when unchanged, each change when not", () => {
  /** @type {string[]} */
  const told = []
  const tell = (/** @type {string} */ text) => told.push(text)
  assert.deepEqual(compareHostWorld(undefined, { read: () => world("running"), tell }), [])
  assert.deepEqual(told, [])
  assert.deepEqual(compareHostWorld({ hostSnapshot: world("running") }, { read: () => world("running"), tell }), [])
  assert.match(told.pop() ?? "", /^Checked: the host's world/)
  assert.equal(compareHostWorld({ hostSnapshot: world("running") }, { read: () => world("exited"), tell }).length, 1)
  const message = told.pop() ?? ""
  assert.match(message, /container bifrost-game-1 changed: c1 running -> c1 exited/)
  assert.match(message, /A change the host made in its own world meanwhile/)
})
