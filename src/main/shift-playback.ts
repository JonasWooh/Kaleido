import type { PlayerUiState } from '../shared/player'
import { answerShift, locateShift, nextShift, shiftLength, type ShiftAsk, type ShiftSource } from './recorder/shift'

interface Reading {
  owner: string
  tape: string
  startMs: number
  target: number
  lastPart?: number
}

/** The recording, seek and decoder lease must still agree when a delayed request reaches the protocol. */
export class ShiftPlayback {
  private readonly reading = new Map<number, Reading>()
  constructor(private readonly deps: {
    source: (roomId: number, tape: string) => ShiftSource | undefined
    active: (roomId: number, owner: string) => boolean
    state: (roomId: number) => PlayerUiState['shift']
  }) {}

  retain(): void {
    for (const [id, read] of this.reading) if (!this.deps.active(id, read.owner)) this.reading.delete(id)
  }

  private lookup(roomId: number, owner: string, tape: string): ShiftSource | undefined {
    if (typeof tape !== 'string' || !tape || !this.deps.active(roomId, owner)) return
    const source = this.deps.source(roomId, tape)
    return source?.tape === tape ? source : undefined
  }

  prepare(roomId: number, owner: string, at: number, tape: string): { startMs: number; hls?: boolean } {
    const source = Number.isFinite(at) && at >= 0 ? this.lookup(roomId, owner, tape) : undefined
    const start = source && locateShift(source.parts, at)
    if (!source || !start) throw new Error('这场直播没有可回看的录像')
    const target = Math.max(start.ms, Math.min(at, shiftLength(source.parts) ?? start.ms))
    this.reading.set(roomId, { owner, tape, startMs: start.ms, target })
    return { startMs: start.ms, ...(source.parts[start.index].kind === 'flv' ? {} : { hls: true }) }
  }

  next(roomId: number, owner: string, tape: string, startMs: number): number | undefined {
    const read = this.reading.get(roomId)
    const source = this.lookup(roomId, owner, tape)
    if (!source || !read || owner !== read.owner || tape !== read.tape || startMs !== read.startMs) throw new Error('回看已结束')
    return nextShift(source, startMs, read.lastPart)
  }

  answer(ask: ShiftAsk, signal: AbortSignal): Response | Promise<Response> {
    const { roomId, owner, tape } = ask
    const read = this.reading.get(roomId)
    if (!read || read.owner !== owner || read.tape !== tape || (ask.what !== 'piece' && read.startMs !== ask.t))
      return answerShift(ask, undefined, signal)
    return answerShift(ask, this.lookup(roomId, owner, tape), signal, {
      // Until the decoder lands, it needs bytes through the exact target, possibly well beyond its keyframe.
      // A stalled or sleeping decoder never advances the window simply because wall time passed.
      position: () => {
        const state = this.deps.state(roomId)
        return state?.tape === tape && state.startMs === read.startMs && !state.jump && Number.isFinite(state.at)
          ? Math.max(read.target, state.at) : read.target
      },
      onEnd: index => { read.lastPart = index },
    })
  }
}
