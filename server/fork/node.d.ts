// Bifrost fork: what the fork's type check (server/fork/tsconfig.json) needs to know of Node. The project carries
// no @types/node, and the upstream's own type check covers no file that imports a Node module, so the modules the
// fork's files import are declared here without their types: what comes from them is `any`, and the check covers
// the fork's own logic. Add a line when a fork file imports another Node module.
declare module "node:assert/strict"
declare module "node:child_process"
declare module "node:crypto"
declare module "node:fs"
declare module "node:fs/promises"
declare module "node:module"
declare module "node:net"
declare module "node:os"
declare module "node:path"
declare module "node:perf_hooks"
declare module "node:test"
declare module "node:url"
declare module "node:util"

declare const process: any
declare const Buffer: any

declare namespace NodeJS {
  interface ErrnoException extends Error {
    code?: string
  }
}

interface ImportMeta {
  dirname: string
  filename: string
}
