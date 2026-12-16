// What the item previewer lists, read straight from the host's English text tables (/locale/<invite>/en/, built
// by server/locale/build.mjs): every item of every chunk, every headgear and garment look the install can draw,
// every hairstyle and every job. The game's Locale (client/i18n.mjs) loads items a chunk at a time as the map server names them;
// the previewer needs them all at once, so it reads the same files itself. The browser has most of them already
// from Locale.load, at the same addresses.

// `locale` is the game's Locale for the same invite: its item details are filled in too, so the look drawing
// (client/render/look.mjs) finds a weapon's or shield's look by its item id.
export async function loadCatalogue(invite, locale) {
  const base = `/locale/${invite}/en/`
  // The manifest says when the tables were built; that goes into each address, as Locale.load does, so tables
  // built since the browser last kept them are fetched anew.
  const manifest = await fetch(`${base}manifest.json`, { cache: "no-store" }).then(response => (response.ok ? response.json() : undefined)).catch(() => undefined)
  const built = manifest?.generatedAt ? `?v=${encodeURIComponent(manifest.generatedAt)}` : ""
  const table = name => fetch(`${base}${name}.json${built}`).then(response => {
    if (!response.ok) throw new Error(`The English text table ${name} is missing. Ask your host to rebuild it with npm run locale.`)
    return response.json()
  })
  const [index, appearance, jobs] = await Promise.all([table("items/index"), table("appearance"), table("jobs")])
  const chunks = await Promise.all(Object.keys(index.chunks ?? {}).map(chunk => table(`items/${chunk}`).catch(() => ({}))))
  const items = chunks.flatMap(chunk => Object.entries(chunk).map(([id, item]) => ({ ...item, id: Number(id) })))
  await locale.prepareItems(items.map(item => item.id))
  const equipment = appearance?.equipment ?? {}
  return {
    items,
    looks: { accessories: equipment.accessories ?? {}, robes: equipment.robes ?? {} },
    jobs: Object.values(jobs ?? {}),
    // The hairstyle numbers the install has head sprites for, by race and sex ({ human: { male: [1, 2 ...] } }).
    hairStyles: appearance?.hairStyles ?? {},
  }
}
