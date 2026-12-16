// Atelier: the look patches' way in for the launcher and a standalone text build (server/host-session.mjs,
// server/locale/build.mjs main): the few functions they call, in one module, so each of them reaches the look
// patches through one marked import that fails open. The text build's own additions come from locale.mjs.
export { withPatches } from "./assets.mjs"
export { listPatches } from "./make.mjs"
export { syncServerItems, takenItemIds, writeServerItems } from "./server.mjs"
