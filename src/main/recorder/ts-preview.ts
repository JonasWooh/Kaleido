import { MAX_FRAME, MAX_METADATA, previewCodec, type Picture, type ReadBytes } from './preview'

// ISO/IEC 13818-1. HLS transport segments carry one program. Only AVC over
// transport stream is selected by the live source. Unsupported layouts stay time-only.
const PACKET = 188
const word = (bytes: Uint8Array, i: number): number => (bytes[i] << 8) | bytes[i + 1]

/** A PAT or PMT section may wrap across packets. section_length is at most 1021. */
class Section {
  private readonly bytes = new Uint8Array(1024)
  private used = 0
  private previous = -1

  push(payload: Uint8Array, first: boolean, counter: number): Uint8Array | undefined {
    if (first) {
      this.used = 0
      payload = payload.subarray(1 + payload[0])
    } else if (!this.used || ((this.previous + 1) & 15) !== counter) {
      this.used = 0
      return
    }
    this.previous = counter
    const count = Math.min(this.bytes.length - this.used, payload.length)
    this.bytes.set(payload.subarray(0, count), this.used)
    this.used += count
    if (this.used < 3) return
    const length = 3 + (word(this.bytes, 1) & 0xfff)
    if (this.used < length) return
    this.used = 0
    if (length < 12 || (this.bytes[1] & 0xf0) !== 0xb0 || !(this.bytes[5] & 1)) return
    return this.bytes.subarray(0, length - 4) // exclude CRC
  }
}

function program(table: Uint8Array): { number: number; pid: number } | undefined {
  if (table[0] !== 0) return
  for (let at = 8; at + 4 <= table.length; at += 4) {
    const number = word(table, at)
    if (number) return { number, pid: word(table, at + 2) & 0x1fff }
  }
}

function avcPid(table: Uint8Array, number: number): number | undefined {
  if (table[0] !== 2 || table.length < 12 || word(table, 3) !== number) return
  let at = 12 + (word(table, 10) & 0xfff)
  while (at + 5 <= table.length) {
    const next = at + 5 + (word(table, at + 3) & 0xfff)
    if (next > table.length) return
    if (table[at] === 0x1b) return word(table, at + 1) & 0x1fff
    at = next
  }
}

/** WebCodecs takes Annex B directly, with the parameter sets inside the chunk.
 * Require an independently decodable first picture, including all its slices. */
function accessUnit(pes: Uint8Array): Picture | undefined {
  if (pes.length < 9 || word(pes, 0) !== 0 || pes[2] !== 1 || (pes[3] & 0xf0) !== 0xe0 || (pes[6] & 0xf0) !== 0x80) return
  const length = word(pes, 4)
  if (length && length + 6 !== pes.length) return
  const data = pes.subarray(9 + pes[8])
  let codec: string | undefined, pps = false, idr = false
  for (let i = 0; i + 3 < data.length; ++i) {
    if (data[i] || data[i + 1] || data[i + 2] !== 1) continue
    const type = data[i + 3] & 31
    if (data[i + 3] & 0x80) return
    if (idr && type !== 5) return { codec: codec!, data: data.slice(0, i && !data[i - 1] ? i - 1 : i) }
    if (type === 7) codec = previewCodec('avc', data.subarray(i + 3, i + 7))
    if (type === 8) pps = true
    if (type >= 1 && type <= 4) return
    if (type === 5) {
      if (!codec || !pps || i + 4 >= data.length) return
      idr = true
    }
    i += 3
  }
  return idr && codec ? { codec, data: data.slice() } : undefined
}

/** Read through the first video PES only. Its length may be zero in the
 * header, in which case the next payload-unit start delimits it. */
export async function transportPicture(length: number, read: ReadBytes): Promise<Picture | undefined> {
  if (!length || length % PACKET) return
  const pat = new Section(), pmt = new Section()
  let service: ReturnType<typeof program>, video: number | undefined, counter: number | undefined
  // One view per page. Compact payloads into the same owned read buffer, so
  // even a large IDR does not keep thousands of packet views alive.
  const pieces: Uint8Array[] = []
  let total = 0, complete = false
  for (let at = 0; !complete && at < length;) {
    const size = Math.min(length - at, PACKET * 256)
    if (at + size > MAX_FRAME + MAX_METADATA) return
    const page = await read(at, size)
    at += size
    let written = 0
    for (let p = 0; p < size; p += PACKET) {
      if (page[p] !== 0x47) return
      const pid = word(page, p + 1) & 0x1fff
      if (pid !== 0 && pid !== service?.pid && pid !== video) continue
      const first = !!(page[p + 1] & 0x40), flags = page[p + 3]
      if ((page[p + 1] & 0x80) || (flags & 0xc0) || !(flags & 0x30)) return
      if (!(flags & 0x10)) continue
      const start = p + 4 + (flags & 0x20 ? 1 + page[p + 4] : 0)
      if (start >= p + PACKET) return
      const payload = page.subarray(start, p + PACKET)
      if (pid === 0) {
        const table = pat.push(payload, first, flags & 15)
        if (table) service = program(table)
      } else if (service && pid === service.pid) {
        const table = pmt.push(payload, first, flags & 15)
        if (table) {
          const id = avcPid(table, service.number)
          if (id === undefined || (video !== undefined && video !== id)) return
          video = id
        }
      } else if (pid === video) {
        if (counter !== undefined && ((counter + 1) & 15) !== (flags & 15)) return
        counter = flags & 15
        if (first && total) { complete = true; break }
        if (!first && !total) return
        total += payload.length
        if (total > MAX_FRAME) return
        page.copyWithin(written, start, p + PACKET)
        written += payload.length
      }
    }
    if (written) pieces.push(page.subarray(0, written))
  }
  if (!total) return
  if (pieces.length === 1) return accessUnit(pieces[0])
  const pes = new Uint8Array(total)
  let at = 0
  for (const piece of pieces) { pes.set(piece, at); at += piece.length }
  return accessUnit(pes)
}
