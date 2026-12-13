// The few parts of Node's Buffer that the host's Lua reader (server/lua) and look-table builder
// (server/locale/equipment.mjs) use, for the standalone previewer, which runs them in the browser on the visitor's
// data.grf. Installing it as globalThis.Buffer lets those modules run unchanged; nothing else on the page uses it.

const utf8 = new TextDecoder("utf-8")

export class Bytes extends Uint8Array {
  // subarray() and slice() make a Bytes too, through Uint8Array's species.
  #view
  get #data() {
    return (this.#view ??= new DataView(this.buffer, this.byteOffset, this.byteLength))
  }

  readUInt32LE(at = 0) { return this.#data.getUint32(at, true) }
  readInt32LE(at = 0) { return this.#data.getInt32(at, true) }
  readUInt16LE(at = 0) { return this.#data.getUint16(at, true) }
  readBigUInt64LE(at = 0) { return this.#data.getBigUint64(at, true) }
  readBigInt64LE(at = 0) { return this.#data.getBigInt64(at, true) }
  readDoubleLE(at = 0) { return this.#data.getFloat64(at, true) }

  toString(encoding = "utf8", start = 0, end = this.length) {
    const part = this.subarray(start, end)
    if (encoding === "latin1" || encoding === "binary") return latin1Text(part)
    return utf8.decode(part)
  }
}

// TextDecoder's "latin1" is windows-1252, which changes 0x80-0x9f; Node's latin1 keeps every byte as its own code
// point, and the Lua reader relies on that to carry raw bytes in strings.
function latin1Text(bytes) {
  let text = ""
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return text
}

export const bytesOf = value => new Bytes(value.buffer, value.byteOffset, value.byteLength)

export const BufferShim = {
  from(value, encodingOrOffset, length) {
    if (typeof value === "string") {
      if (encodingOrOffset === "latin1" || encodingOrOffset === "binary") return Bytes.from(value, char => char.charCodeAt(0) & 0xff)
      return bytesOf(new TextEncoder().encode(value))
    }
    if (value instanceof ArrayBuffer) return new Bytes(value, encodingOrOffset ?? 0, length ?? value.byteLength - (encodingOrOffset ?? 0))
    return Bytes.from(value)
  },
  alloc: size => new Bytes(size),
  of: (...values) => Bytes.from(values),
  concat(list) {
    const out = new Bytes(list.reduce((sum, part) => sum + part.length, 0))
    let at = 0
    for (const part of list) {
      out.set(part, at)
      at += part.length
    }
    return out
  },
  isBuffer: value => value instanceof Bytes,
}

/** Makes Buffer available to the host's modules, unless the page already has one. */
export function installBuffer() {
  globalThis.Buffer ??= BufferShim
}
