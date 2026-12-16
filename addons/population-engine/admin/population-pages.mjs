// @ts-check
// Atelier: the Population Engine tuner's page files (population-actions.mjs), for the upstream's admin server
// (server/admin.mjs), which sends only the files its `fileMap` names, each resolved from server/admin-ui; one marked
// line there adds these. It is a list of its own, apart from the Town talk page's (pages.mjs), so either can be
// taken away without the other. It must hold nothing but the list: the admin server loads it on a request for a page.
import path from "node:path"

// Each file is named by where it is from server/admin-ui, worked out from this file's own place.
const ui = path.resolve(import.meta.dirname, "../../../server/admin-ui")
const from = (/** @type {string} */ name) => path.relative(ui, path.join(import.meta.dirname, name)).split(path.sep).join("/")

/** The address of each file, and where it is from server/admin-ui. */
export const pages = Object.freeze({
  "/population.html": from("population.html"),
  "/population.js": from("population.js"),
})
