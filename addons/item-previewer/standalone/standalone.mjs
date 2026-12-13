// The standalone item previewer's start: the visitor picks their own data.grf, the page opens it in the browser,
// makes the tables the previewer needs (tables.mjs) and answers the previewer's requests from them (host.mjs), then
// starts the same previewer a Bifrost host serves (../preview.mjs). The file is read where it is and never uploaded.
// A look in the address (after "#") is kept, so a shared link opens that look once the GRF is picked.
import { text } from "../strings.mjs"
import { el } from "../../../ui/dom.mjs"
import { installBuffer } from "./bytes.mjs"
import { openGrf } from "./grf.mjs"
import { serveFromGrf } from "./host.mjs"
import { grfTables } from "./tables.mjs"

// The previewer wants an invite in the address, as on a host; this one only names the page's own host.mjs.
const invite = "0".repeat(32)
const words = text.standalone
const picker = document.getElementById("picker")
const status = el("p", { class: "preview-status", role: "status" })
const input = el("input", { type: "file", accept: ".grf", "aria-label": words.pick })

async function begin(file) {
  input.disabled = true
  status.textContent = words.reading
  try {
    installBuffer()
    const shipped = name => fetch(new URL(`data/${name}.json`, import.meta.url)).then(response => {
      if (!response.ok) throw new Error(words.tablesMissing)
      return response.json()
    })
    const [grf, items, jobs, manifest] = await Promise.all([openGrf(file), shipped("items"), shipped("jobs"), shipped("manifest")])
    if (!grf.has("data/idnum2itemresnametable.txt")) throw new Error(words.notData)
    const tables = await grfTables(grf, { items, jobs, generatedAt: manifest.generatedAt })
    serveFromGrf({ invite, grf, tables })
    const look = new URLSearchParams(location.hash.slice(1))
    look.set("invite", invite)
    history.replaceState(null, "", `#${look}`)
    picker.hidden = true
    document.getElementById("preview").hidden = false
    await import("../preview.mjs")
  } catch (error) {
    status.textContent = error.message
    input.disabled = false
  }
}

input.addEventListener("change", () => input.files[0] && begin(input.files[0]))
picker.append(
  el("h1", { textContent: text.title }),
  el("p", { textContent: words.intro }),
  el("p", { class: "preview-note", textContent: words.privacy }),
  el("label", { class: "btn preview-pick" }, el("span", { textContent: words.pick }), input),
  status,
)
