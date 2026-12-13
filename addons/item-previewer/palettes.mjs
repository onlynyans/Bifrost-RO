// How many dye palettes the install has for a hairstyle or a job's body, for the previewer's hair colour and clothes
// colour lists. The host's tables do not list palette files, so the previewer asks for them in turn (colour 1, 2,
// 3 ...) until one is missing, a few at a time; each answer is kept, so a list is counted once. An install with
// extra palettes (brought in from another client) shows them all, and one with fewer shows no empty colours.

const most = 64
const batch = 8

/** A counter for `assets`: count(key, pathFor) resolves to the highest colour number with a file, from 1 up. */
export function paletteCounter(assets) {
  const counts = new Map()
  return (key, pathFor) => {
    if (!counts.has(key)) {
      counts.set(key, (async () => {
        for (let from = 1; from <= most; from += batch) {
          const numbers = Array.from({ length: Math.min(batch, most - from + 1) }, (_, index) => from + index)
          const found = await Promise.all(numbers.map(number => {
            const path = pathFor(number)
            return path ? assets.bytes(path).then(bytes => Boolean(bytes?.length)).catch(() => false) : false
          }))
          const gap = found.indexOf(false)
          if (gap !== -1) return from - 1 + gap
        }
        return most
      })())
    }
    return counts.get(key)
  }
}
