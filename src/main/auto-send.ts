import { autoSendChunks, autoSendDelay, normalizeAutoSendRequest, type AutoSendAction, type AutoSendRequest, type AutoSendState } from '../shared/autoSend'
import type { RoomSendConfig, SendDanmakuResult } from '../shared/types'

interface Task {
  request: AutoSendRequest
  chunks: string[]
  uid: number
  state: AutoSendState
  timer?: ReturnType<typeof setTimeout>
}
class Cancelled extends Error {}

/** Text-only scheduler. All writes pass through the same sender as manual text, +1 and stickers. */
export class AutoSendService {
  private tasks = new Map<number, Task>()
  private starting = new Map<number, symbol>()
  private generation = 0
  private revision = 0
  private disposed = false

  constructor(private readonly deps: {
    uid: () => number
    hasRoom: (roomId: number) => boolean
    config: (roomId: number) => Promise<RoomSendConfig>
    availableIn: (roomId: number) => number
    send: (roomId: number, text: string, beforePost: () => void) => Promise<SendDanmakuResult>
    publish: (state: AutoSendState) => void
    now?: () => number
    random?: () => number
    setTimer?: (run: () => void, ms: number) => ReturnType<typeof setTimeout>
    clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
  }) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }
  private clear(task: Task): void {
    if (task.timer !== undefined) (this.deps.clearTimer ?? clearTimeout)(task.timer)
    task.timer = undefined
    task.state.nextAt = undefined
  }
  private publish(task: Task): AutoSendState {
    task.state.revision = ++this.revision
    const state = { ...task.state }
    this.deps.publish(state)
    return state
  }
  state(roomId: number): AutoSendState | null { const task = this.tasks.get(roomId); return task ? { ...task.state } : null }

  private check(task: Task): void {
    if (this.disposed || this.tasks.get(task.request.roomId) !== task || task.state.phase !== 'running') throw new Cancelled()
    if (!this.deps.hasRoom(task.request.roomId) || this.deps.uid() !== task.uid) throw new Error('直播间已关闭或登录账号已变化')
  }

  async start(value: AutoSendRequest): Promise<AutoSendState> {
    const request = normalizeAutoSendRequest(value), roomId = request.roomId
    const prior = this.tasks.get(roomId)
    if (this.disposed || this.starting.has(roomId) || prior?.state.sending || prior?.state.phase === 'running' || prior?.state.phase === 'paused') throw new Error('该房间已有任务，请先停止')
    const generation = this.generation, uid = this.deps.uid()
    if (!uid || !this.deps.hasRoom(roomId)) throw new Error('请先登录并打开直播间')
    const attempt = Symbol()
    this.starting.set(roomId, attempt)
    try {
      const config = await this.deps.config(roomId)
      if (this.disposed || generation !== this.generation || this.starting.get(roomId) !== attempt || uid !== this.deps.uid() || !this.deps.hasRoom(roomId)) throw new Error('登录状态或直播间已变化，未开始发送')
      if (!config.canSend) throw new Error(config.reason || '当前不能发送弹幕')
      const chunks = autoSendChunks(request, config.maxLength)
      if (!chunks.length) throw new Error('没有可发送的内容')
      const task: Task = { request, chunks, uid, state: { roomId, revision: 0, mode: request.mode, phase: 'running',
        sentCount: 0, totalCount: request.mode === 'split' ? chunks.length : request.repeatCount || null,
        chunkCount: chunks.length, nextIndex: 0, nextText: chunks[0], sending: false } }
      this.tasks.set(roomId, task)
      this.schedule(task, this.deps.availableIn(roomId))
      return this.state(roomId)!
    } finally { if (this.starting.get(roomId) === attempt) this.starting.delete(roomId) }
  }

  private schedule(task: Task, delay: number): void {
    this.clear(task)
    task.state.nextAt = this.now() + Math.max(0, delay)
    task.timer = (this.deps.setTimer ?? setTimeout)(() => { task.timer = undefined; void this.tick(task) }, Math.max(0, delay))
    this.publish(task)
  }

  private async tick(task: Task): Promise<void> {
    try {
      this.check(task)
      const wait = this.deps.availableIn(task.request.roomId)
      if (wait > 0) { this.schedule(task, wait); return }
      task.state.sending = true
      task.state.nextAt = undefined
      this.publish(task)
      const result = await this.deps.send(task.request.roomId, task.state.nextText, () => this.check(task))
      // A POST already submitted when pause/stop was clicked can still succeed. Count it exactly once.
      task.state.sentCount++
      task.state.nextIndex = task.request.mode === 'split' ? task.state.sentCount : 0
      task.state.nextText = task.chunks[task.state.nextIndex] ?? ''
      if (task.state.totalCount !== null && task.state.sentCount >= task.state.totalCount) {
        if (task.state.phase !== 'stopped') task.state.phase = 'completed'
        task.state.nextText = ''
      }
      if (result.warning && task.state.phase !== 'stopped') {
        task.state.phase = 'paused'
        task.state.retryCurrent = false
        task.state.error = `${result.warning}，已暂停，请核实后再继续。`
      }
    } catch (error) {
      if (!(error instanceof Cancelled) && task.state.phase !== 'stopped') {
        task.state.phase = 'paused'
        task.state.retryCurrent = true
        task.state.error = `${error instanceof Error ? error.message : String(error)}。已暂停，未自动重试；本条可能已经送达，继续会重新发送当前条。`
      }
    } finally {
      task.state.sending = false
      if (this.tasks.get(task.request.roomId) === task) {
        if (task.state.phase === 'running' && task.timer === undefined) this.schedule(task, autoSendDelay(task.request, this.deps.random))
        else this.publish(task)
      }
    }
  }

  async control(roomId: number, action: AutoSendAction): Promise<AutoSendState> {
    const task = this.tasks.get(roomId)
    if (!task) throw new Error('该房间没有发送任务')
    if (!['pause', 'resume', 'stop'].includes(action)) throw new Error('无效的操作')
    if (action === 'resume') {
      if (task.state.phase !== 'paused' || task.state.sending) throw new Error('请等待当前发送结束后再继续')
      const generation = this.generation
      const config = await this.deps.config(roomId)
      if (this.disposed || generation !== this.generation || this.tasks.get(roomId) !== task || task.state.phase !== 'paused') throw new Error('任务已变化')
      if (task.uid !== this.deps.uid() || !this.deps.hasRoom(roomId)) throw new Error('登录账号或直播间已变化，请重新创建任务')
      if (!config.canSend || [...task.state.nextText].length > config.maxLength) throw new Error('发送权限或字数上限已变化，请重新创建任务')
      if (task.state.totalCount !== null && task.state.sentCount >= task.state.totalCount) {
        task.state.phase = 'completed'
        task.state.error = undefined
        return this.publish(task)
      }
      task.state.phase = 'running'; task.state.error = undefined; task.state.retryCurrent = false
      this.schedule(task, Math.max(autoSendDelay(task.request, this.deps.random), this.deps.availableIn(roomId)))
    } else {
      if (action === 'pause' && task.state.phase !== 'running') return this.state(roomId)!
      this.clear(task)
      task.state.phase = action === 'stop' ? 'stopped' : 'paused'
      if (action === 'stop') { task.state.error = undefined; task.state.retryCurrent = false }
      this.publish(task)
    }
    return this.state(roomId)!
  }

  leave(roomId: number): void {
    this.starting.delete(roomId)
    const task = this.tasks.get(roomId)
    if (task) { this.clear(task); task.state.phase = 'stopped'; this.publish(task); this.tasks.delete(roomId) }
  }
  reset(): void { this.generation++; this.starting.clear(); for (const roomId of this.tasks.keys()) this.leave(roomId) }
  dispose(): void { this.disposed = true; this.reset() }
}
