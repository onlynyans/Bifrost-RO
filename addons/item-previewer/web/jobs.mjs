// The item previewer's job picker: the tabs by kind ("Show jobs by: Stage"), and the lines by first class ("Show
// jobs by: Class", plus an "Other" tab), each drawn as a tree. Bifrost's own; the original game has no such picker.
import { el } from "../../ui/dom.mjs"

// The job picker's tabs, in order. Ids follow rAthena's e_job; names come from the host's job table.
export const jobTabOrder = ["novice", "first", "second", "transcendent", "expanded", "baby", "third", "later", "mounts"]
const outfitJobs = new Set([22, 26, 27, 28, 29, 30])
const expandedJobs = new Set([24, 25, 4046, 4047, 4049, 4211, 4212, 4215, 4218])
export function jobTab({ id, name }) {
  if (outfitJobs.has(id) || /Mounted|Dragon|Gryphon|Warg|Mado|Union/.test(name)) return "mounts"
  if (/^(Baby|Super Baby)/.test(name)) return "baby"
  if ([0, 23, 4001, 4190].includes(id)) return "novice"
  if (id >= 1 && id <= 6) return "first"
  if (id >= 7 && id <= 20) return "second"
  if (id >= 4002 && id <= 4021) return "transcendent"
  if (expandedJobs.has(id)) return "expanded"
  if (id >= 4054 && id <= 4079) return "third"
  return "later"
}
// The job lines for "Show jobs by: Class": each line is a tree drawn left to right, from a first class through
// every job it branches into. `parents` (job-lines.json, made by tools/job-lines.mjs from the client's own
// inheritance table) gives the job each job comes from. A mounted job is not in that table, so it is kept on its
// job's node, found one of two ways: rAthena names a class mount after its job with a number ("Knight2" is a mounted
// Knight), and a costume mount's body sprite is its job's sprite name with the animal in front ("Peco" + Swordman's
// sprite) or "_riding" after it, or else its name ("Sheep Acolyte (Mounted)" is Acolyte's). Baby and High in the
// name pick between jobs that share a sprite.
export const otherLine = "other"

export function jobLines(jobs, parents) {
  const parentOf = job => parents[job?.id]
  const byId = new Map(jobs.map(job => [job.id, job]))
  const byKey = new Map(jobs.filter(job => job.key).map(job => [job.key, job]))
  // A job's body sprite name without its sex mark (the last "_" part of the file name).
  const stemOf = job => (job?.bodySprite?.male ?? job?.bodySprite?.female ?? "").split("/").pop().replace(/_[^_]+$/, "")
  const isCostumeMount = job => /\((?:[^)]*, )?(?:Mounted|Riding)\)/.test(job?.name ?? "") && !(job?.key && /\d$/.test(job.key))
  const unmounted = jobs.filter(job => !isCostumeMount(job) && !(job.key && /\d$/.test(job.key)) && stemOf(job))
  const flag = (job, word) => new RegExp(`\\b${word}\\b`).test(job.name)
  // When the sprite names do not match, the mount's name says its job: "Sheep Acolyte (Baby, Mounted)" is Baby
  // Acolyte's, "Rune Knight (Second Form, Mounted)" is Rune Knight's. The animal is the first word, if any.
  const unmountedByName = new Map(unmounted.map(job => [job.name.toLowerCase(), job]))
  const byName = mount => {
    const plain = mount.name.replace(/\s*\(.*\)\s*$/, "")
    // Baby and High here come from the brackets only, so "Sheep High Priest" is High Priest's, not a High job's.
    const marks = /\(([^)]*)\)/.exec(mount.name)?.[1] ?? ""
    const baby = /\bBaby\b/.test(marks)
    const high = /\bHigh\b/.test(marks)
    for (const core of [plain, plain.split(" ").slice(1).join(" ")].filter(Boolean)) {
      // rAthena calls a baby Novice "Baby" and a baby Super Novice "Super Baby".
      const names = baby ? [`baby ${core}`, core.replace(/\bNovice$/, "Baby")] : high ? [`${core} high`, `high ${core}`] : [core]
      const found = names.map(name => unmountedByName.get(name.toLowerCase())).find(Boolean)
      if (found) return found
      // A short name ("Star", "Champ") is the start of the job's name; of several, the earliest job.
      const starts = unmounted.filter(job => job.name.toLowerCase().replace(/^baby /, "").startsWith(core.toLowerCase()) && /\bBaby\b/.test(job.name) === baby && !/\bHigh$/.test(job.name))
      if (starts.length) return starts.sort((a, b) => a.id - b.id)[0]
    }
    return undefined
  }
  const costumeBase = new Map()
  for (const mount of jobs.filter(isCostumeMount)) {
    const stem = stemOf(mount)
    const fits = unmounted.filter(job => stem === `${stemOf(job)}_riding` || (stem.endsWith(stemOf(job)) && stem !== stemOf(job)))
    const longest = Math.max(0, ...fits.map(job => stemOf(job).length))
    const score = job => (flag(job, "Baby") === flag(mount, "Baby") ? 2 : 0) + (flag(job, "High") === flag(mount, "High") ? 1 : 0)
    const best = fits.filter(job => stemOf(job).length === longest).sort((a, b) => score(b) - score(a) || a.id - b.id)[0]
    costumeBase.set(mount.id, best ?? byName(mount) ?? null)
  }
  const baseOf = job => (job?.key && /\d$/.test(job.key) ? byKey.get(job.key.replace(/\d+$/, "")) : costumeBase.get(job?.id) ?? undefined)
  const isMount = job => Boolean(job?.key && /\d$/.test(job.key)) || isCostumeMount(job)
  const mounts = new Map()
  const children = new Map()
  const add = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value)
  for (const job of jobs) {
    const base = baseOf(job)
    if (base) add(mounts, base.id, job.id)
    else if (!isMount(job) && byId.has(parentOf(job))) add(children, parentOf(job), job)
  }
  // "Baby" anywhere in the name: Baby Knight, Super Baby, Expanded Super Baby.
  const isBaby = job => /\bBaby\b/.test(job?.name ?? "")
  // The client files a baby job under its grown-up job (Baby Knight under Knight), so babies are left out of the
  // main tree and get a tree of their own that follows it: Baby Swordman, Baby Knight, Baby Rune Knight.
  const kids = id => (children.get(id) ?? []).filter(job => !isBaby(job)).sort((a, b) => a.id - b.id)
  const babyOf = id => (children.get(id) ?? []).find(isBaby)
  // A line starts at Novice, at each job that comes from Novice and leads on (the first classes, Super Novice,
  // Taekwon, Gunslinger, Ninja), and at a job with no parent that leads on (Summoner).
  const isRoot = job => !isMount(job) && !isBaby(job) && (job.id === 0 || ((parentOf(job) === 0 || !byId.has(parentOf(job))) && (children.get(job.id) ?? []).length > 0))
  // A node is a job, its mounted versions, and the jobs it leads to.
  const node = job => ({ id: job.id, mounts: mounts.get(job.id) ?? [], children: kids(job.id).filter(child => !isRoot(child)).map(node) })
  // The baby tree follows the main tree as far as each job has a baby version.
  const baby = tree => {
    const job = babyOf(tree.id)
    return job && { id: job.id, mounts: mounts.get(job.id) ?? [], children: tree.children.map(baby).filter(Boolean) }
  }
  const lines = new Map()
  for (const root of jobs.filter(isRoot)) {
    const tree = node(root)
    lines.set(root.id, [tree, baby(tree)].filter(Boolean))
  }
  // Every job no tree holds (the wedding and festival outfits, a mount whose job could not be found) goes in a tab
  // of its own, "other", as a plain list.
  const placed = new Set()
  const collect = tree => { placed.add(tree.id); tree.mounts.forEach(id => placed.add(id)); tree.children.forEach(collect) }
  for (const trees of lines.values()) trees.forEach(collect)
  const others = jobs.filter(job => !placed.has(job.id)).map(job => job.id)
  if (others.length) lines.set(otherLine, [{ list: others }])
  // The line a job is in: its own, or the one its job (for a mount) or nearest parent starts; "other" for the rest.
  const lineOf = id => {
    if (!placed.has(id)) return others.length ? otherLine : 0
    let job = byId.get(id)
    job = baseOf(job) ?? job
    for (let steps = 0; job && steps < 16; steps++, job = byId.get(parentOf(job))) if (lines.has(job.id)) return job.id
    return 0
  }
  return { lines, lineOf, isMount }
}

// Draws one job tree (jobLines) as a grid, left to right: each job once, in the middle of the rows its branches take,
// with lines joining it to the jobs it leads to. `swatch` makes a job's picture; `showMounts` adds its mounted
// versions beside it.
export function treeGrid(tree, swatch, { showMounts = true } = {}) {
  const grid = el("div", { class: "preview-tree" })
  const span = node => (node.children.length ? node.children.reduce((sum, child) => sum + span(child), 0) : 1)
  // `depth` is the column; `lane` is the row among the branches.
  const cell = (depth, lane, lanes) => ({ gridColumn: String(depth), gridRow: `${lane} / span ${lanes}` })
  const place = (node, depth, lane) => {
    const lanes = span(node)
    grid.append(el("div", { class: "preview-tree-node", style: cell(depth * 2 + 1, lane, lanes) },
      ...[node.id, ...(showMounts ? node.mounts : [])].map(swatch)))
    if (!node.children.length) return
    // A short line out of the job, at its middle, then one line to each job it leads to.
    grid.append(el("div", { class: "preview-tree-stub", "aria-hidden": "true", style: cell(depth * 2 + 2, lane, lanes) }))
    let at = lane
    node.children.forEach((child, index) => {
      const childLanes = span(child)
      const last = node.children.length - 1
      const kind = !last ? "only" : index === 0 ? "first" : index === last ? "last" : "middle"
      grid.append(el("div", { class: `preview-tree-link ${kind}`, "aria-hidden": "true", style: cell(depth * 2 + 2, at, childLanes) }))
      place(child, depth + 1, at)
      at += childLanes
    })
  }
  place(tree, 0, 1)
  return grid
}
