// @ts-check
// Atelier: runs Node as if the fork's folders were deleted, for the removal test
// (addons/atelier/test/removal.test.mjs). Load it before anything else:
//
//   node --import ./addons/atelier/scripts/without-addons.mjs scripts/host.mjs --help
//   BIFROST_WITHOUT_ATELIER=broken node --import ./addons/atelier/scripts/without-addons.mjs ...
//
// "gone" (the default) makes every import of addons/atelier/server/ and addons/atelier/scripts/ fail as a missing file does; "broken"
// makes only the fork's entry throw while it loads; "inner" keeps the entry and hides every other file of the fork.
// This file itself is in addons/atelier/scripts/, which is fine: it is loaded before the hook is in place, and it goes when
// the fork goes.
import * as module from "node:module"
import { resolveWithout } from "./without-addons-hooks.mjs"

const mode = process.env.BIFROST_WITHOUT_ATELIER || "gone"
// module.registerHooks (Node 22.15 and later) runs the hook in this thread; module.register is the older way.
if (module.registerHooks) module.registerHooks({ resolve: resolveWithout(mode) })
else module.register("./without-addons-hooks.mjs", import.meta.url, { data: { mode } })
