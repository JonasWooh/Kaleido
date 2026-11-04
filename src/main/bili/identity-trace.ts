import type { ChatEvent } from '@shared/types'

// Opt-in, bounded diagnostics for our own incoming echoes. Never log whole packets or authentication data.
export function createIdentityTrace(enabled = process.env.LAPLACE_TRACE_SELF_DANMAKU === '1',
  write: (record: unknown) => void = record => console.info('[danmaku-identity]', JSON.stringify(record))) {
  let remaining = 40
  const scalar = (value: unknown) => typeof value === 'string' ? value.slice(0, 200)
    : typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ? value : null
  return (roomId: number, raw: any, selfUid: number, event?: ChatEvent): void => {
    if (!enabled || !remaining || !selfUid || event?.kind !== 'danmaku') return
    const info = raw?.info
    if (!Array.isArray(info)) return
    const meta = Array.isArray(info[0]) ? info[0] : []
    const legacy = Array.isArray(info[2]) ? info[2] : []
    const user = meta[15]?.user
    if (Number(legacy[0]) !== selfUid && Number(user?.uid) !== selfUid) return
    remaining--
    write({
      receivedAt: new Date().toISOString(), roomId, command: scalar(raw.cmd),
      messageTime: scalar(meta[4]), text: scalar(info[1]), dmV2Present: Boolean(raw.dm_v2),
      legacy: { uid: scalar(legacy[0]), name: scalar(legacy[1]) },
      modern: { present: Boolean(user), uid: scalar(user?.uid), name: scalar(user?.base?.name) },
      anonymity: { user: scalar(user?.is_mystery), base: scalar(user?.base?.is_mystery), masked: scalar(user?.anon?.masked) },
      bubble: { legacyId: scalar(meta[10]), id: scalar(meta[17]), color: scalar(meta[11]) },
      parsed: { uid: event.uid, name: event.uname },
    })
  }
}
