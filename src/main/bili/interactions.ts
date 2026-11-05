import type { InteractionNotice } from '@shared/community'

// Fields follow the live page's generated InteractWord/UserInfo/Base protobuf decoders.
// Decode only the public display fields. Unknown fields (including encrypted identity data) are skipped.
export type Fields = Map<number, bigint | Uint8Array>
export type FieldEntry = [number, bigint | Uint8Array]
/** Every field in wire order, so repeated fields such as a gift list stay separate. */
export function protoEntries(bytes: Uint8Array): FieldEntry[] {
  let offset = 0, count = 0
  const result: FieldEntry[] = []
  const varint = (): bigint => {
    let value = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (offset >= bytes.length) throw Error('truncated protobuf')
      const byte = bytes[offset++]
      value |= BigInt(byte & 127) << shift
      if (!(byte & 128)) return value
    }
    throw Error('oversized protobuf integer')
  }
  while (offset < bytes.length) {
    if (++count > 256) throw Error('too many protobuf fields')
    const tag = Number(varint())
    if (!Number.isSafeInteger(tag) || tag > 0xffffffff) throw Error('invalid protobuf tag')
    const number = tag >>> 3, wire = tag & 7
    if (!number) throw Error('invalid protobuf tag')
    if (wire === 0) result.push([number, varint()])
    else if (wire === 2) {
      const length = Number(varint())
      if (!Number.isSafeInteger(length) || length < 0 || offset + length > bytes.length) throw Error('invalid protobuf length')
      result.push([number, bytes.subarray(offset, offset + length)]); offset += length
    } else if (wire === 1 || wire === 5) {
      offset += wire === 1 ? 8 : 4
      if (offset > bytes.length) throw Error('truncated protobuf field')
    } else throw Error('unsupported protobuf wire')
  }
  return result
}
export const fields = (bytes: Uint8Array): Fields => new Map(protoEntries(bytes))
export const numeric = (value: unknown): number => {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : 0
}
export const string = (value: unknown): string => value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : typeof value === 'string' ? value : ''
export const nested = (value: unknown): Fields => value instanceof Uint8Array ? fields(value) : new Map()

function decode(encoded: string) {
  if (encoded.length > 65_536 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw Error('invalid interaction packet')
  const packet = fields(Buffer.from(encoded, 'base64'))
  const user = nested(packet.get(22)), base = nested(user.get(2)), anon = nested(user.get(9))
  return { uid: numeric(user.get(1)) || numeric(packet.get(1)), uname: string(base.get(1)) || string(packet.get(2)),
    msg_type: numeric(packet.get(5)), timestamp: numeric(packet.get(7)), privilege_type: numeric(packet.get(16)),
    is_mystery: packet.get(21) === 1n || base.get(4) === 1n || anon.get(5) === 1n }
}

export function parseInteraction(roomId: number, cmd: string, input: any, now = Date.now()): InteractionNotice | undefined {
  try {
    const data = cmd === 'INTERACT_WORD_V2' && typeof input?.pb === 'string' ? decode(input.pb) : input
    if (!data || typeof data !== 'object') return undefined
    const entry = cmd === 'ENTRY_EFFECT' || cmd === 'ENTRY_EFFECT_MUST_RECEIVE'
    const action = entry || Number(data.msg_type) === 1 ? 'enter' : Number(data.msg_type) === 2 ? 'follow' : undefined
    if (!action) return undefined
    const base = data.uinfo?.base
    const mystery = Boolean(data.is_mystery || base?.is_mystery || data.uinfo?.anon?.masked)
    const uid = mystery ? 0 : numeric(data.uinfo?.uid) || numeric(data.uid)
    const extracted = /<%([^<>%]+)%>/.exec(String(data.copy_writing_v2 ?? data.copy_writing ?? ''))?.[1]
    const name = (mystery ? '神秘观众' : String(base?.name ?? data.uname ?? extracted ?? '')).replace(/[\u0000-\u001f<>]/g, '').slice(0, 80)
    if (!name) return undefined
    const timestamp = numeric(data.timestamp)
    const ts = timestamp ? timestamp < 1e12 ? timestamp * 1000 : timestamp : now
    const guard = Number(data.privilege_type ?? data.uinfo?.guard?.level)
    return { id: `${roomId}:${action}:${uid || name}:${Math.floor(ts / 1000)}`, roomId, ts, uid, name, action,
      guardLevel: [1, 2, 3].includes(guard) ? guard : 0 }
  } catch { return undefined }
}
