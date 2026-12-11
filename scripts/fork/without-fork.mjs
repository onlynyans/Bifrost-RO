// @ts-check
// Bifrost fork: runs Node as if the fork's folders were deleted, for the removal test
// (server/fork/test/fork-removal.test.mjs). Load it before anything else:
//
//   node --import ./scripts/fork/without-fork.mjs scripts/host.mjs --help
//   BIFROST_WITHOUT_FORK=broken node --import ./scripts/fork/without-fork.mjs ...
//
// "gone" (the default) makes every import of server/fork/ and scripts/fork/ fail as a missing file does; "broken"
// makes only the fork's entry throw while it loads; "inner" keeps the entry and hides every other file of the fork.
// This file itself is in scripts/fork/, which is fine: it is loaded before the hook is in place, and it goes when
// the fork goes.
import * as module from "node:module"
import { resolveWithout } from "./without-fork-hooks.mjs"

const mode = process.env.BIFROST_WITHOUT_FORK || "gone"
// module.registerHooks (Node 22.15 and later) runs the hook in this thread; module.register is the older way.
if (module.registerHooks) module.registerHooks({ resolve: resolveWithout(mode) })
else module.register("./without-fork-hooks.mjs", import.meta.url, { data: { mode } })
