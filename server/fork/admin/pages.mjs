// @ts-check
// Bifrost fork: the pages the fork adds to the upstream's admin server (server/admin.mjs). That server sends only
// the files its `fileMap` names, each resolved from server/admin-ui; one marked line there adds these, so the
// fork's pages stay in the fork's own folder. Today that is the draft Town talk page (spec 01), which his admin page
// links to from one marked line (server/admin-ui/admin.js) only when the fork serves it. It must hold nothing but the
// list: the admin server loads it on a request for a page, and anything that failed here would cost the host a page
// of his.

/** The address of each file, and where it is from server/admin-ui. */
export const pages = Object.freeze({
  "/talk.html": "../fork/admin/talk.html",
  "/talk-data.js": "../fork/admin/talk-data.js",
  "/talk-draft.js": "../fork/admin/talk-draft.js",
})
