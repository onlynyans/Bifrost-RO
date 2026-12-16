// @ts-check
// Atelier: the Town talk page's files (spec 01), for the upstream's admin server (server/admin.mjs). That server
// sends only the files its `fileMap` names, each resolved from server/admin-ui; one marked line there adds these, so
// the pages stay in this folder. His admin page links to the page from one marked line (server/admin-ui/admin.js),
// shown only when it is served. This file must hold nothing but the list: the admin server loads it on a request
// for a page, and anything that failed here would cost the host a page of his.
import path from "node:path"

// Each file is named by where it is from server/admin-ui, worked out from this file's own place.
const ui = path.resolve(import.meta.dirname, "../../../server/admin-ui")
const from = (/** @type {string} */ name) => path.relative(ui, path.join(import.meta.dirname, name)).split(path.sep).join("/")

/** The address of each file, and where it is from server/admin-ui. */
export const pages = Object.freeze({
  "/talk.html": from("talk.html"),
  "/talk-data.js": from("talk-data.js"),
  "/talk-draft.js": from("talk-draft.js"),
})
