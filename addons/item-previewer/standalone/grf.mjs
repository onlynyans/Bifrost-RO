// Reads a GRF archive the visitor picks in the browser (a File), for the standalone item previewer. It is the
// host's reader (server/grf.mjs) for versions 0x200 and 0x300, ported to read slices of the File instead of a file
// on disk and to inflate with the browser's DecompressionStream, so a multi-gigabyte data.grf is never loaded whole.
// The 2002 clients' 0x1xx archives are left out. It reuses the host's DES, CP949 and LZMA code as it is.
import { decodeFull, decodeHeader } from "../../../server/grf-des.mjs"
import { decodeCp949 } from "../../../server/lua/cp949.mjs"
import { decompress } from "../../../server/vendor/js-lzma.mjs"
import { Bytes } from "./bytes.mjs"

const headerSize = 46
const entryLimit = 96 * 1024 * 1024
const tableLimit = 512 * 1024 * 1024
const signatures = ["Master of Magic", "Event Horizon"]
const isFile = 0x01
const encryptMixed = 0x02
const encryptHeader = 0x04
const isProtected = 0x80

export const normalizeName = name => name.replaceAll("\\", "/").toLowerCase()

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))
  return new Bytes(await new Response(stream).arrayBuffer())
}

function unpackLzma(bytes, expected) {
  // GRF's LZMA variant stores a zero marker, five decoder property bytes and a raw LZMA stream.
  if (bytes.length < 11) throw new Error("Invalid LZMA entry size.")
  const dictionarySize = bytes.readUInt32LE(2)
  if (bytes[1] >= 225 || dictionarySize > entryLimit || bytes[6] !== 0) throw new Error("Invalid LZMA decoder properties.")
  let inputOffset = 1
  let outputOffset = 0
  const output = new Bytes(expected)
  decompress(
    { size: 5, readByte: () => bytes[inputOffset++] },
    {
      readByte() {
        if (inputOffset >= bytes.length) throw new Error("LZMA stream is truncated.")
        return bytes[inputOffset++]
      },
    },
    {
      writeByte(byte) {
        if (outputOffset >= expected) throw new Error("GRF entry is larger than declared.")
        output[outputOffset++] = byte
      },
    },
    expected,
  )
  if (outputOffset !== expected) throw new Error("GRF entry is smaller than declared.")
  return output
}

const looksLikeZlib = bytes => bytes.length > 2 && (bytes[0] & 0x0f) === 8 && ((bytes[0] << 8) | bytes[1]) % 31 === 0

async function unpack(bytes, size) {
  // GRF Editor stores some entries as they are, with equal packed and real sizes (iRO ships PNGs that way);
  // a zlib stream that happens to be exactly as long as its output is still inflated.
  if (bytes.length === size) {
    if (looksLikeZlib(bytes)) {
      const inflated = await inflate(bytes).catch(() => undefined)
      if (inflated?.length === size) return inflated
    }
    return bytes
  }
  return bytes[0] === 0 ? unpackLzma(bytes, size) : inflate(bytes)
}

function parseHeader(header) {
  const signature = header.toString("latin1", 0, 15).split("\0")[0]
  if (!signatures.includes(signature)) throw new Error("This is not a GRF archive.")
  const version = header.readUInt32LE(42)
  const v2 = layout => ({
    layout,
    version,
    tableOffset: headerSize + header.readUInt32LE(30),
    count: header.readUInt32LE(38) - header.readUInt32LE(34) - 7,
  })
  if (version === 0x200) return v2("v2")
  if (version === 0x300) {
    const high = header.readUInt32LE(34)
    // GRF Editor's check: a real 64-bit offset's high word is tiny, so a larger one is a 0x200 seed and the
    // archive is 0x200 laid out under a 0x300 tag.
    if (high >> 8 !== 0) return v2("v2")
    return { layout: "v3", version, tableOffset: headerSize + header.readUInt32LE(30) + high * 2 ** 32, count: header.readUInt32LE(38) }
  }
  throw new Error(`GRF version 0x${version.toString(16)} is not one this page reads (0x200 and 0x300 are).`)
}

function* rows(table, count, fieldSize) {
  let start = 0
  for (let i = 0; i < count; i++) {
    const end = table.indexOf(0, start)
    const fields = end + 1
    if (end === -1 || fields + fieldSize > table.length) throw new Error("GRF file table is truncated.")
    yield [start, end, fields]
    start = fields + fieldSize
  }
}

// Repacked archives sometimes store names as UTF-8; an archive whose non-ASCII names all decode as UTF-8 is read
// as UTF-8, as the host does.
const strictUtf8 = new TextDecoder("utf-8", { fatal: true })
const utf8 = new TextDecoder("utf-8")
function nameDecoder(table, count, fieldSize) {
  let sampled = 0
  let invalid = 0
  for (const [start, end] of rows(table, count, fieldSize)) {
    const name = table.subarray(start, end)
    if (!name.some(byte => byte > 0x7f)) continue
    try {
      strictUtf8.decode(name)
    } catch {
      invalid++
    }
    if (++sampled >= 200) break
  }
  return sampled && invalid * 100 < sampled ? bytes => utf8.decode(bytes) : decodeCp949
}

/** Opens `file` (a File or Blob holding a GRF archive): { names(), has(name), read(name) }. */
export async function openGrf(file) {
  const readAt = async (offset, length) => {
    if (offset < 0 || length < 0 || offset + length > file.size) throw new Error("GRF entry points outside the archive.")
    return new Bytes(await file.slice(offset, offset + length).arrayBuffer())
  }
  const { layout, tableOffset, count } = parseHeader(await readAt(0, headerSize))
  if (count < 0) throw new Error("Invalid GRF file count.")
  // 0x300 puts four more bytes before the table sizes (the length of kRO's key block, which is not read).
  const tableHeaderSize = layout === "v3" ? 12 : 8
  const tableHeader = await readAt(tableOffset, tableHeaderSize)
  const tablePacked = tableHeader.readUInt32LE(tableHeaderSize - 8)
  const tableUnpacked = tableHeader.readUInt32LE(tableHeaderSize - 4)
  if (tableUnpacked > tableLimit) throw new Error("GRF file table is too large.")
  const table = await inflate(await readAt(tableOffset + tableHeaderSize, tablePacked))
  if (table.length !== tableUnpacked) throw new Error("GRF file table has an unexpected size.")
  const fieldSize = layout === "v3" ? 21 : 17
  const decode = nameDecoder(table, count, fieldSize)
  const entries = new Map()
  for (const [start, end, fields] of rows(table, count, fieldSize)) {
    const packed = table.readUInt32LE(fields)
    const size = table.readUInt32LE(fields + 8)
    let type = table[fields + 12]
    // GRF Editor marks an entry it stored uncompressed with type 0, which otherwise means a folder.
    if (type === 0 && size > 0 && packed === size) type = isFile
    // kRO's protected entries are encrypted with keys from its client; they are left out, as the host does.
    if (!(type & isFile) || type & isProtected) continue
    entries.set(normalizeName(decode(table.subarray(start, end))), {
      packed,
      aligned: table.readUInt32LE(fields + 4),
      size,
      type,
      offset: headerSize + (layout === "v3" ? Number(table.readBigUInt64LE(fields + 13)) : table.readUInt32LE(fields + 13)),
    })
  }
  return {
    count: entries.size,
    names: () => entries.keys(),
    has: name => entries.has(normalizeName(name)),
    async read(name) {
      const entry = entries.get(normalizeName(name))
      if (!entry) return undefined
      if (entry.size === 0) return new Bytes(0)
      if (entry.size > entryLimit) throw new Error(`${name} is larger than the supported entry size.`)
      const encrypted = entry.type & (encryptMixed | encryptHeader)
      if (encrypted && entry.aligned < entry.packed) throw new Error(`${name} has an invalid encrypted length.`)
      // DES works on whole 8-byte blocks, so an encrypted entry is read up to its aligned length.
      let bytes = await readAt(entry.offset, encrypted ? Math.min(entry.aligned, Math.ceil(entry.packed / 8) * 8) : entry.packed)
      if (entry.type & encryptMixed) decodeFull(bytes, entry.packed)
      else if (entry.type & encryptHeader) decodeHeader(bytes)
      bytes = await unpack(bytes.subarray(0, entry.packed), entry.size)
      if (bytes.length !== entry.size) throw new Error(`${name} has an unexpected unpacked size.`)
      return bytes
    },
  }
}
