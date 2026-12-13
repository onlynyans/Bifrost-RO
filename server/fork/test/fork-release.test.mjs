// @ts-check
// Bifrost fork: the release/ files (release/README.md) stay complete. Each names its feature's marker text and lists
// the files the feature adds and changes; every listed file exists, and every file of the repository that holds the
// marker is listed, so a new hook or file of a feature cannot land without its release file saying so.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

const root = path.resolve(import.meta.dirname, "../../..")
const releaseDir = path.join(root, "release")

/**
 * The bullets' paths under one `## heading` of a release file.
 * @param {string} text
 * @param {string} heading
 */
function listed(text, heading) {
  const section = text.split(/^## /m).find(part => part.startsWith(`${heading}\n`) || part.startsWith(`${heading}\r\n`))
  return section ? [...section.matchAll(/^- `([^`]+)`/gm)].map(match => match[1]) : undefined
}

/** The repository's text files as git sees them: tracked, plus new ones it does not ignore. */
function repositoryFiles() {
  const run = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout.split("\0").filter(Boolean).filter(file => existsSync(path.join(root, file)))
}

const features = readdirSync(releaseDir).filter(name => name.endsWith(".md") && name !== "README.md")

test("release/ has a file for each feature, each with a marker and both lists", () => {
  assert.ok(features.length >= 1)
  for (const name of features) {
    const text = readFileSync(path.join(releaseDir, name), "utf8")
    assert.match(text, /^Marker: `[^`]+`/m, `${name} names its marker`)
    assert.ok(listed(text, "Added"), `${name} has an Added section`)
    assert.ok(listed(text, "Changed"), `${name} has a Changed section`)
  }
})

test("every file a release file lists exists, and no file is listed twice", () => {
  for (const name of features) {
    const text = readFileSync(path.join(releaseDir, name), "utf8")
    const files = [...(listed(text, "Added") ?? []), ...(listed(text, "Changed") ?? [])]
    assert.equal(new Set(files).size, files.length, `${name} lists a file twice`)
    for (const file of files) assert.ok(existsSync(path.join(root, file)), `${name} lists ${file}, which does not exist`)
  }
})

test("every file that holds a feature's marker is listed in its release file", () => {
  const files = repositoryFiles()
  for (const name of features) {
    const text = readFileSync(path.join(releaseDir, name), "utf8")
    const marker = /^Marker: `([^`]+)`/m.exec(text)?.[1] ?? ""
    const all = new Set([...(listed(text, "Added") ?? []), ...(listed(text, "Changed") ?? [])])
    const missing = files.filter(file => !all.has(file) && readFileSync(path.join(root, file), "latin1").includes(marker))
    assert.deepEqual(missing, [], `release/${name} does not list these files that mention "${marker}": add them under Added or Changed`)
  }
})
