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
  private silenced = new Set<number>()
  private soundRevision = 0
  private solo?: number
  get soloRoom() { return this.solo }
  get canRestoreSound() { return this.silenced.size > 0 }
  isSelected(roomId: number) { return this.listening.has(roomId) }
  forgetRestore(): void { this.soundRevision++; this.silenced.clear() }
  private clearTemporary() { this.forgetRestore(); this.solo = undefined }
  private started = false
  snapshot() { return { mode: this.mode, playing: [...this.playing], listening: this.solo === undefined ? [...this.listening] : [this.solo] } }
  open(roomId: number): void {
    if (this.playing.has(roomId)) return
    if (this.mode !== 'single' && this.limit !== null && this.playing.size >= this.limit) throw new Error(`已播放 ${this.playing.size} 路，请先暂停其他画面或调高上限`)
    const audible = !this.started || (this.mode === 'single' && this.listening.size > 0)
    if (this.mode === 'single') { this.playing.clear(); this.listening.clear(); this.clearTemporary() }
    this.playing.add(roomId)
    if (audible) this.listening.add(roomId)
    this.started = true
  }
  pause(roomId: number): void {
    this.playing.delete(roomId); this.listening.delete(roomId); this.silenced.delete(roomId)
    if (this.solo === roomId) this.solo = undefined
  }
  /** One admission change. A waiting room earlier in screen order must never see a free place. */
  replace(from: number, to: number): () => boolean {
    if (this.mode === 'single' || this.limit !== this.playing.size || !this.playing.has(from) || this.playing.has(to))
      throw new Error('播放状态已变化，请重新选择')
    const heard = this.listening.has(from), silenced = this.silenced.has(from), sound = this.soundRevision
    this.pause(from)
    this.playing.add(to)
    return () => {
      if (this.mode === 'single' || !this.playing.has(to) || this.playing.has(from) ||
          (this.limit !== null && this.playing.size > this.limit)) return false
      this.pause(to)
      this.playing.add(from)
      // Do not undo a mute, manual sound selection or mode switch made while the new stream was connecting.
      if (sound === this.soundRevision) {
        if (heard) this.listening.add(from)
        if (silenced) this.silenced.add(from)
      }
      return true
    }
  }
  // Only the effective output changes during a hold. A late release cannot undo another selection.
  soloListen(roomId: number, active: boolean): void {
    if (active && this.playing.has(roomId)) this.solo = roomId
    if (!active && this.solo === roomId) this.solo = undefined
  }
  muteAll(): void {
    this.soundRevision++
    this.solo = undefined
    if (this.listening.size) this.silenced = new Set(this.listening)
    this.listening.clear()
  }
  restoreSound(): void {
    if (!this.canRestoreSound) return
    this.listening = new Set(this.silenced)
    this.clearTemporary()
  }
  setLimit(limit: number | null): void {
    if (!validPlaybackLimit(limit)) throw new Error('播放上限须为正整数或不限')
    this.limit = limit
  }
  listen(roomId: number): void {
    if (!this.playing.has(roomId)) return
    this.clearTemporary()
    if (this.listening.delete(roomId)) return
    if (this.mode !== 'multi-mix') this.listening.clear()
    this.listening.add(roomId)
  }
  setMode(mode: PlaybackMode): void {
    if (!validPlaybackMode(mode)) throw new Error('无效的播放模式')
    if (mode === this.mode) return
    this.clearTemporary()
    this.mode = mode
    const last = [...this.listening].at(-1)
    if (mode !== 'multi-mix') this.listening = new Set(last === undefined ? [] : [last])
    if (mode === 'single') {
      const keep = last ?? [...this.playing].at(-1)
      this.playing = new Set(keep === undefined ? [] : [keep])
    }
  }
  reset(): void { this.playing.clear(); this.listening.clear(); this.clearTemporary(); this.started = false }
}
