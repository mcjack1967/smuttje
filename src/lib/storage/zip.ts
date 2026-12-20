export interface ZipEntry {
  path: string
  data: Uint8Array
  date?: Date
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f)
  const day = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f)
  return { time, day }
}

/**
 * Builds a standard PKZIP archive (method 0 / store, UTF-8 names) with zero external dependencies.
 */
export function createZip(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder()
  const now = new Date()

  interface Prepared {
    nameBytes: Uint8Array
    data: Uint8Array
    crc: number
    time: number
    day: number
    offset: number
  }

  const prepared: Prepared[] = []
  let offset = 0
  for (const entry of entries) {
    const normalized = entry.path.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!normalized) continue
    const nameBytes = enc.encode(normalized)
    const { time, day } = dosDateTime(entry.date ?? now)
    prepared.push({
      nameBytes,
      data: entry.data,
      crc: crc32(entry.data),
      time,
      day,
      offset,
    })
    offset += 30 + nameBytes.length + entry.data.length
  }

  const centralStart = offset
  let centralSize = 0
  for (const p of prepared) centralSize += 46 + p.nameBytes.length

  const totalSize = centralStart + centralSize + 22
  const out = new Uint8Array(totalSize)
  const view = new DataView(out.buffer)

  // Local file headers + file data
  for (const p of prepared) {
    let pos = p.offset
    view.setUint32(pos, 0x04034b50, true); pos += 4 // local file header signature
    view.setUint16(pos, 20, true); pos += 2         // version needed (2.0)
    view.setUint16(pos, 0x0800, true); pos += 2     // UTF-8 filename flag
    view.setUint16(pos, 0, true); pos += 2          // compression: store
    view.setUint16(pos, p.time, true); pos += 2
    view.setUint16(pos, p.day, true); pos += 2
    view.setUint32(pos, p.crc, true); pos += 4
    view.setUint32(pos, p.data.length, true); pos += 4
    view.setUint32(pos, p.data.length, true); pos += 4
    view.setUint16(pos, p.nameBytes.length, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2          // extra field length
    out.set(p.nameBytes, pos); pos += p.nameBytes.length
    out.set(p.data, pos)
  }

  // Central directory headers
  let pos = centralStart
  for (const p of prepared) {
    view.setUint32(pos, 0x02014b50, true); pos += 4 // central directory signature
    view.setUint16(pos, 20, true); pos += 2         // version made by
    view.setUint16(pos, 20, true); pos += 2         // version needed
    view.setUint16(pos, 0x0800, true); pos += 2     // UTF-8 filename flag
    view.setUint16(pos, 0, true); pos += 2          // compression: store
    view.setUint16(pos, p.time, true); pos += 2
    view.setUint16(pos, p.day, true); pos += 2
    view.setUint32(pos, p.crc, true); pos += 4
    view.setUint32(pos, p.data.length, true); pos += 4
    view.setUint32(pos, p.data.length, true); pos += 4
    view.setUint16(pos, p.nameBytes.length, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2          // extra length
    view.setUint16(pos, 0, true); pos += 2          // comment length
    view.setUint16(pos, 0, true); pos += 2          // disk number start
    view.setUint16(pos, 0, true); pos += 2          // internal file attributes
    view.setUint32(pos, 0, true); pos += 4          // external file attributes
    view.setUint32(pos, p.offset, true); pos += 4   // relative offset of local header
    out.set(p.nameBytes, pos); pos += p.nameBytes.length
  }

  // End of central directory record
  view.setUint32(pos, 0x06054b50, true); pos += 4
  view.setUint16(pos, 0, true); pos += 2
  view.setUint16(pos, 0, true); pos += 2
  view.setUint16(pos, prepared.length, true); pos += 2
  view.setUint16(pos, prepared.length, true); pos += 2
  view.setUint32(pos, centralSize, true); pos += 4
  view.setUint32(pos, centralStart, true); pos += 4
  view.setUint16(pos, 0, true)

  return out
}
