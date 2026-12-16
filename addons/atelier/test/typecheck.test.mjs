// The fork's own type check (addons/atelier/scripts/typecheck.mjs): the upstream's tsconfig.json doesn't cover the fork's
// files, so this test runs the compiler over them with addons/atelier/tsconfig.json, and `npm test` and CI include it.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { typecheck } from "../scripts/typecheck.mjs"

const root = path.resolve(import.meta.dirname, "../../..")

test("the fork's files pass the type check", () => {
  const result = typecheck()
  assert.ok(result.ok, `node addons/atelier/scripts/typecheck.mjs fails:\n${result.output}`)
})

test("the fork's type check takes the upstream's options and adds only its own list of files", () => {
  const config = JSON.parse(readFileSync(path.join(root, "addons", "atelier", "tsconfig.json"), "utf8"))
  assert.equal(config.extends, "../../tsconfig.json")
  assert.equal(config.compilerOptions, undefined, "the options stay his")
  // The fork's tests live in addons/atelier/test, so "./**/*.mjs" covers them.
  for (const folder of ["./**/*.mjs", "../../scripts/fork/*.mjs"]) assert.ok(config.include.includes(folder), folder)
  // Only files that open with // @ts-check are checked, so every module of the living world must.
  const society = path.join(root, "addons", "atelier", "server", "society")
  for (const name of readdirSync(society).filter(file => file.endsWith(".mjs"))) {
    assert.ok(readFileSync(path.join(society, name), "utf8").startsWith("// @ts-check"), `${name} opens with // @ts-check`)
  }
})
