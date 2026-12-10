// The game server's Docker images. A fingerprint of rathena/ names them, so a host can download the images
// CI built from that exact source (.github/workflows/images.yml) instead of compiling rAthena, which takes
// 5 to 10 minutes on a first start. A host whose rathena/ differs, or who cannot download, builds as before.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"

export const registry = "ghcr.io/lemonmantis5571"
// Compose names a built image <project>-<service>; compose.yml fixes the project name to bifrost.
// Bifrost fork: unless COMPOSE_PROJECT_NAME names another, as a second world beside the first does (Compose ranks
// that variable above `name:`). Its images must never be retagged over the first world's; the registry has none
// under its names, so it builds its own, from Docker's cache when its rathena/ matches.
const project = (process.env.COMPOSE_PROJECT_NAME || "bifrost").toLowerCase()
export const localImages = Object.freeze({ db: `${project}-db`, game: `${project}-game` })
export const sourceLabel = "io.bifrost.source"

// A short hash of every file Docker builds from. Line endings are folded, so a Windows checkout (CRLF) names
// the same images as a Linux one; the Dockerfile strips carriage returns from what it copies anyway. `include`
// picks the files that count by their path below `dir` (the bridge counts only its Go sources, bridge.mjs).
export async function sourceFingerprint(dir, { include = () => true } = {}) {
  const files = []
  async function walk(sub) {
    for (const entry of await readdir(path.join(dir, sub), { withFileTypes: true })) {
      const rel = sub ? `${sub}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(rel)
      else if (entry.isFile() && include(rel)) files.push(rel)
    }
  }
  await walk("")
  files.sort()
  const hash = createHash("sha256")
  for (const rel of files) {
    const text = (await readFile(path.join(dir, rel))).toString("latin1").replaceAll("\r\n", "\n")
    hash.update(`${rel}\0${text.length}\0`)
    hash.update(text, "latin1")
  }
  return hash.digest("hex").slice(0, 16)
}

const dockerRun = args => spawnSync("docker", args, { encoding: "utf8", windowsHide: true })

// Makes sure bifrost-db and bifrost-game match the source. Returns "current" when they already do, "pulled"
// when they were downloaded, or "build" when Compose has to build them from source.
export function prepareImages({ source, docker = dockerRun, log = () => {} }) {
  const labelOf = image => {
    const result = docker(["image", "inspect", "--format", `{{ index .Config.Labels "${sourceLabel}" }}`, image])
    return result.status === 0 ? result.stdout.trim() : ""
  }
  const names = Object.values(localImages)
  if (names.every(image => labelOf(image) === source)) return "current"
  log("Downloading the prebuilt game server…")
  for (const image of names) {
    if (docker(["pull", "--quiet", `${registry}/${image}:${source}`]).status !== 0) {
      log("No prebuilt game server for this version of rathena/; building it here instead.")
      return "build"
    }
  }
  for (const image of names) {
    if (docker(["tag", `${registry}/${image}:${source}`, image]).status !== 0) return "build"
  }
  return "pulled"
}
