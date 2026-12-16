// The previewer's saved outfits and favourite pieces, kept in this browser (localStorage), so they stay between
// visits without an account; each site (a host's page, the standalone page) keeps its own. Bifrost's own; the
// original game has no such wardrobe. Without storage (a private window that refuses it) nothing is kept, and the
// page works as before.

const key = "bifrost.previewer.wardrobe"
// What an outfit keeps: the look, not the view (facing, action, zoom).
export const outfitParts = ["sex", "job", "hair", "hairColor", "clothesColor", "headTop", "headMid", "headBottom", "robe", "weapon", "shield"]

function read(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? "null")
    return {
      outfits: Array.isArray(saved?.outfits) ? saved.outfits.filter(outfit => outfit && typeof outfit.name === "string" && outfit.look) : [],
      favourites: Array.isArray(saved?.favourites) ? saved.favourites.filter(entry => typeof entry === "string") : [],
    }
  } catch {
    return { outfits: [], favourites: [] }
  }
}

/** The wardrobe in `storage` (localStorage by default), with the changes it allows; each change is saved at once. */
export function openWardrobe(storage = globalThis.localStorage) {
  const data = read(storage)
  const favourites = new Set(data.favourites)
  const save = () => {
    try {
      storage?.setItem(key, JSON.stringify({ outfits: data.outfits, favourites: [...favourites] }))
    } catch {
      // Storage full or refused: the change lasts until the page closes.
    }
  }
  const favouriteKey = (slot, value) => `${slot}:${value}`
  return {
    outfits: () => data.outfits,
    saveOutfit(name, state) {
      const look = Object.fromEntries(outfitParts.map(part => [part, state[part]]))
      data.outfits.unshift({ name: name.trim(), look, saved: new Date().toISOString() })
      save()
    },
    deleteOutfit(index) {
      data.outfits.splice(index, 1)
      save()
    },
    isFavourite: (slot, value) => favourites.has(favouriteKey(slot, value)),
    toggleFavourite(slot, value) {
      const entry = favouriteKey(slot, value)
      if (favourites.has(entry)) favourites.delete(entry)
      else favourites.add(entry)
      save()
      return favourites.has(entry)
    },
  }
}
