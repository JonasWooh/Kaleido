import { DEFAULT_PLAYBACK_MODE, DEFAULT_PLAYING_LIMIT, validPlaybackLimit, validPlaybackMode, type PlaybackMode } from '../shared/player'

export interface PlaybackLease { owner: string; roomId: number; client: number }
/** Each room owns its stream. A late cleanup cannot release a replacement's lease. */
export class PlaybackCoordinator {
  private leases = new Map<number, PlaybackLease>()
  constructor(private readonly changed: (leases: PlaybackLease[]) => void) {}
  claim(owner: string, roomId: number, client: number): void {
    if (typeof owner !== 'string' || !/^[\w-]{1,100}$/.test(owner) || !Number.isSafeInteger(roomId) || roomId <= 0) throw new Error('无效的播放请求')
    this.leases.set(roomId, { owner, roomId, client }); this.publish()
  }
  release(owner: string, client: number): void {
    for (const [id, lease] of this.leases) if (lease.owner === owner && lease.client === client) { this.leases.delete(id); this.publish(); return }
  }
  releaseClient(client: number): void {
    for (const [id, lease] of this.leases) if (lease.client === client) this.leases.delete(id)
    this.publish()
  }
  stopRoom(roomId: number): void { if (this.leases.delete(roomId)) this.publish() }
  canPlay(roomId: number, owner: string): boolean { return this.leases.get(roomId)?.owner === owner }
  reset(): void { this.leases.clear(); this.publish() }
  private publish(): void { this.changed([...this.leases.values()]) }
}

/** Playback and sound selection are independent; layout changes never select a sound source. */
export class PlaybackPolicy {
  mode: PlaybackMode = DEFAULT_PLAYBACK_MODE
  limit: number | null = DEFAULT_PLAYING_LIMIT
  private playing = new Set<number>()
  private listening = new Set<number>()
  private started = false
  snapshot() { return { mode: this.mode, playing: [...this.playing], listening: [...this.listening] } }
  open(roomId: number): void {
    if (this.playing.has(roomId)) return
    if (this.mode !== 'single' && this.limit !== null && this.playing.size >= this.limit) throw new Error(`已播放 ${this.playing.size} 路，请先暂停其他画面或调高上限`)
    const audible = !this.started || (this.mode === 'single' && this.listening.size > 0)
    if (this.mode === 'single') { this.playing.clear(); this.listening.clear() }
    this.playing.add(roomId)
    if (audible) this.listening.add(roomId)
    this.started = true
  }
  pause(roomId: number): void { this.playing.delete(roomId); this.listening.delete(roomId) }
  muteAll(): void { this.listening.clear() }
  setLimit(limit: number | null): void {
    if (!validPlaybackLimit(limit)) throw new Error('播放上限须为正整数或不限')
    this.limit = limit
  }
  listen(roomId: number): void {
    if (!this.playing.has(roomId)) return
    if (this.listening.delete(roomId)) return
    if (this.mode !== 'multi-mix') this.listening.clear()
    this.listening.add(roomId)
  }
  setMode(mode: PlaybackMode): void {
    if (!validPlaybackMode(mode)) throw new Error('无效的播放模式')
    if (mode === this.mode) return
    this.mode = mode
    const last = [...this.listening].at(-1)
    if (mode !== 'multi-mix') this.listening = new Set(last === undefined ? [] : [last])
    if (mode === 'single') {
      const keep = last ?? [...this.playing].at(-1)
      this.playing = new Set(keep === undefined ? [] : [keep])
    }
  }
  reset(): void { this.playing.clear(); this.listening.clear(); this.started = false }
}
