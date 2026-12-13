// A host inside the page, for the standalone item previewer: it answers the requests the previewer makes to a
// Bifrost host for game files (/assets/<invite>/...) and English text tables (/locale/<invite>/en/...) from the
// visitor's data.grf and the tables made from it (tables.mjs). So the previewer runs exactly as it does on a host,
// and nothing leaves the browser. Every other request goes to the network as usual.

const missing = () => new Response(null, { status: 404 })

/** Routes the page's fetch() calls for `invite` to `grf` and `tables`. */
export function serveFromGrf({ invite, grf, tables }) {
  const assets = `/assets/${invite}/`
  const locale = `/locale/${invite}/en/`
  const network = globalThis.fetch.bind(globalThis)
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href)
    if (url.pathname.startsWith(assets)) {
      const name = url.pathname.slice(assets.length).split("/").map(decodeURIComponent).join("/")
      const bytes = await grf.read(name).catch(() => undefined)
      return bytes ? new Response(bytes) : missing()
    }
    if (url.pathname.startsWith(locale)) {
      const name = decodeURIComponent(url.pathname.slice(locale.length)).replace(/\.json$/, "")
      // A table the previewer does not use is empty rather than missing, which the game's Locale would refuse.
      const table = tables[name] ?? (name.startsWith("items/") ? undefined : {})
      return table ? Response.json(table) : missing()
    }
    return network(input, init)
  }
}
