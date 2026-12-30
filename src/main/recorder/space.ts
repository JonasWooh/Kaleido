import { stat, statfs } from 'node:fs/promises'
import { dirname } from 'node:path'
import { MIN_RECORD_FREE_BYTES, SPACE_URGENT_MS, SPACE_WARNING_MS, type RecordingSpace } from '../../shared/recorder'

/** The OS identifies the volume. Different paths (including links) can share
 * it. The recording subdirectory may itself be on another mount. */
export interface DiskSpace { freeBytes?: number; device?: bigint }

export type Capacity = Map<bigint, Promise<number>>

async function available(at: string): Promise<number> {
  const stats = await statfs(at, { bigint: true })
  return Number(stats.bavail * stats.bsize)
}

export async function diskSpace(root: string, writing?: string, capacity?: Capacity): Promise<DiskSpace | undefined> {
  if (writing) {
    // A missing device ID must not disable the low-space stop. Never
    // attribute an unplugged writer to the parent of a mount point.
    const device = await stat(writing, { bigint: true }).then(info => info.dev, () => undefined)
    let free = device === undefined ? undefined : capacity?.get(device)
    if (!free) {
      free = available(writing)
      if (device !== undefined) capacity?.set(device, free)
    }
    // Even when the capacity read fails, a known device lets other
    // volumes continue estimating independently.
    if (device !== undefined) return { device, freeBytes: await free.catch(() => undefined) }
    return { freeBytes: await free }
  }
  // Before the first write the destination directory may not exist yet.
  let at = root
  for (;;) {
    try { return { freeBytes: await available(at) } }
    catch (error) {
      const parent = dirname(at)
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || at === parent) return
      at = parent
    }
  }
}

const WINDOW_MS = 60_000
type Part = { readonly written: number; readonly closed: boolean }

/** One continuous recording in one directory. Read the recorder's confirmed
 * offsets, including the tail of a part that is closing in the background.
 * A split costs one extra reference until the next sample, not a file read. */
export class WriteRate {
  private readonly parts = new Set<Part>()
  private closedBytes = 0
  private readonly samples: { at: number; bytes: number }[] = []
  private device?: bigint

  constructor(readonly directory: string) {}

  track(part: Part): void { this.parts.add(part) }

  private written(): number {
    let bytes = this.closedBytes
    for (const part of this.parts) {
      bytes += part.written
      if (part.closed) { this.closedBytes += part.written; this.parts.delete(part) }
    }
    return bytes
  }

  /** The first completed batch includes the header and often a burst from
   * before the connection. Start the clock after that batch, not at login. */
  noteWrite(at: number): void {
    if (!this.samples.length) this.samples.push({ at, bytes: this.written() })
  }

  sample(at: number, device: bigint | undefined): number | undefined {
    const bytes = this.written(), last = this.samples.at(-1)
    if (device === undefined || (this.device !== undefined && device !== this.device) || (last && at < last.at)) this.samples.length = 0
    this.device = device
    if (device === undefined || !bytes) return
    while (this.samples.length && at - this.samples[0].at > WINDOW_MS) this.samples.shift()
    if (this.samples.at(-1)?.at === at) this.samples.pop()
    this.samples.push({ at, bytes })
    const first = this.samples[0]
    if (at > first.at && bytes > first.bytes) return (bytes - first.bytes) * 1000 / (at - first.at)
  }
}

interface Reading { roomId: number; disk?: DiskSpace; rate?: number }
interface Alarm { notice: number; level: number; rooms: number[]; safeSince?: number }

/** A fresh reading for each volume, at most once per recorder tick. No
 * estimate until every writer contributing to it has a measured rate. */
export class SpaceEstimates {
  private readonly alarms = new Map<bigint, Alarm>()
  private serial = 0
  current: RecordingSpace[] = []

  invalidate(room: number, finished = false): void {
    this.current = this.current.filter(s => !s.rooms.includes(room))
    if (!finished) return
    for (const [device, alarm] of this.alarms) {
      alarm.rooms = alarm.rooms.filter(id => id !== room)
      if (!alarm.rooms.length) this.alarms.delete(device)
    }
  }

  update(rows: Reading[], now: number): void {
    const groups = new Map<bigint, RecordingSpace>()
    const next: RecordingSpace[] = []
    for (const { roomId, disk, rate } of rows) {
      if (!disk || disk.device === undefined) {
        next.push({ rooms: [roomId], freeBytes: disk?.freeBytes, unavailable: true })
        continue
      }
      const { device, freeBytes } = disk
      const group = groups.get(device)
      if (!group) {
        const entry = { rooms: [roomId], freeBytes, rate }
        groups.set(device, entry)
        next.push(entry)
      } else {
        group.rooms.push(roomId)
        if (freeBytes !== undefined) group.freeBytes = Math.min(group.freeBytes ?? freeBytes, freeBytes)
        group.rate = group.rate && rate ? group.rate + rate : undefined
      }
    }
    // A reconnect or failed read cannot rearm a warning. A confirmed move
    // to a new volume retires the old one once its last writer has moved.
    for (const [device, alarm] of this.alarms) {
      if (groups.has(device)) continue
      delete alarm.safeSince
      alarm.rooms = alarm.rooms.filter(id => !rows.some(row => row.roomId === id && row.disk?.device !== undefined))
      if (!alarm.rooms.length) this.alarms.delete(device)
    }
    // An unidentified writer could be on any volume. Omitting its rate
    // would promise more time than is actually available.
    const unidentified = rows.some(row => row.disk?.device === undefined)
    for (const [device, group] of groups) {
      const alarm = this.alarms.get(device)
      if (alarm) alarm.rooms = group.rooms
      if (unidentified) { group.unavailable = true; delete group.rate }
      if (!group.rate || group.freeBytes === undefined) {
        if (alarm) delete alarm.safeSince
        continue
      }
      const bytes = Math.max(0, group.freeBytes - MIN_RECORD_FREE_BYTES)
      const ms = bytes / group.rate * 1000
      group.remainingMs = ms
      const level = ms <= SPACE_URGENT_MS ? 2 : ms <= SPACE_WARNING_MS ? 1 : 0
      if (level > (alarm?.level ?? 0)) {
        group.warning = ++this.serial
        this.alarms.set(device, { notice: group.warning, level, rooms: group.rooms })
      } else if (alarm) {
        // Rearm after a full measurement window outside the warning band.
        if (level) { group.warning = alarm.notice; delete alarm.safeSince }
        else if (now - (alarm.safeSince ??= now) >= WINDOW_MS) this.alarms.delete(device)
      }
    }
    this.current = next
  }
}
