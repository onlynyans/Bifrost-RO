// @ts-check
// Bifrost fork: the type check for the fork's own files. The upstream's tsconfig.json lists the files it checks one
// by one and names none of the fork's, so `npm run typecheck` passes over them. This runs the same compiler with
// the fork's own list (server/fork/tsconfig.json: everything under server/fork, scripts/fork and the fork's server
// tests), which checks every file that opens with // @ts-check. A server test runs it too
// (server/test/fork-typecheck.test.mjs), so `npm test` and CI cover it without a line in package.json.
//
//   node scripts/fork/typecheck.mjs
import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

/** Runs the check; `ok` is whether no file has an error, and `output` what the compiler said. */
export function typecheck() {
  const compiler = path.join(root, "node_modules", "typescript", "bin", "tsc")
  const run = spawnSync(process.execPath, [compiler, "--noEmit", "-p", path.join("server", "fork", "tsconfig.json")], { cwd: root, encoding: "utf8", windowsHide: true })
  return { ok: run.status === 0, output: `${run.stdout ?? ""}${run.stderr ?? ""}${run.error ? run.error.message : ""}`.trim() }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = typecheck()
  console.log(result.ok ? "The fork's files pass the type check." : result.output)
  process.exitCode = result.ok ? 0 : 1
}
