import { autoSendChunks, autoSendDelay, autoSendMaxLength, MAX_BLOCKED_STREAK, normalizeAutoSendRequest, type AutoSendAction, type AutoSendRequest, type AutoSendState } from '../shared/autoSend'
import { UnconfirmedSendError } from '../shared/danmaku'
import type { EmoticonCatalog, LiveEmoticon, RoomSendConfig, SendDanmakuResult } from '../shared/types'
import type { ChatEvent, RoomInfo } from '../shared/types'
import { DEFAULT_RISK_DICTIONARY, loadRiskLexicons, maskRiskWords, planText, type RiskDictionary, type TextPlanner, type TextPlan } from '../shared/textPlan'

interface Task {
  request: AutoSendRequest
  chunks: string[]
  uid: number
  state: AutoSendState
  timer?: ReturnType<typeof setTimeout>
  armedAt: number
  baseline?: RoomInfo
  reactionToken?: symbol
  reactionTimer?: ReturnType<typeof setTimeout>
  reactionSending?: boolean
  dictionaryChanged?: boolean
  blockedStreak: number
}
class Cancelled extends Error {}

/** All writes pass through the same sender as manual text, +1 and stickers. */
export class AutoSendService {
  private tasks = new Map<number, Task>()
  private starting = new Map<number, symbol>()
  private generation = 0
  private revision = 0
  private disposed = false
  private dictionaryRevision = 0

  constructor(private readonly deps: {
    uid: () => number
    hasRoom: (roomId: number) => boolean
    room?: (roomId: number) => RoomInfo | undefined
    dictionary?: () => RiskDictionary
    planner?: TextPlanner
    config: (roomId: number) => Promise<RoomSendConfig>
    availableIn: (roomId: number) => number
    send: (roomId: number, text: string, beforePost: () => void, customMaxLength?: number) => Promise<SendDanmakuResult>
    emoticons: (roomId: number) => Promise<EmoticonCatalog>
    sendEmoticon: (roomId: number, id: string, beforePost: () => void) => Promise<SendDanmakuResult>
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
    task.state.replySending = task.reactionSending === true
    task.state.preview = task.dictionaryChanged ? [] : task.chunks.slice(task.state.nextIndex, task.state.nextIndex + 12)
    task.state.revision = ++this.revision
    const state = { ...task.state }
    this.deps.publish(state)
    return state
  }
  state(roomId: number): AutoSendState | null { const task = this.tasks.get(roomId); return task ? { ...task.state } : null }
  list(): AutoSendState[] { return [...this.tasks.values()].map(task => ({ ...task.state })) }

  private check(task: Task): void {
    if (this.disposed || this.tasks.get(task.request.roomId) !== task || task.state.phase !== 'running') throw new Cancelled()
    if (!this.deps.hasRoom(task.request.roomId) || this.deps.uid() !== task.uid) throw new Error('直播间已关闭或登录账号已变化')
  }

  async start(value: AutoSendRequest): Promise<AutoSendState> {
    const request = normalizeAutoSendRequest(value), roomId = request.roomId
    const prior = this.tasks.get(roomId)
    if (this.disposed || this.starting.has(roomId) || prior?.state.sending || prior?.reactionSending || prior?.state.phase === 'running' || prior?.state.phase === 'paused') throw new Error('该房间已有任务，请先停止')
    if (prior) this.cancelReaction(prior)
    const generation = this.generation, uid = this.deps.uid()
    if (!uid || !this.deps.hasRoom(roomId)) throw new Error('请先登录并打开直播间')
    const attempt = Symbol()
    this.starting.set(roomId, attempt)
    try {
      const config = await this.deps.config(roomId)
      if (this.disposed || generation !== this.generation || this.starting.get(roomId) !== attempt || uid !== this.deps.uid() || !this.deps.hasRoom(roomId)) throw new Error('登录状态或直播间已变化，未开始发送')
      if (!config.canSend) throw new Error(config.reason || '当前不能发送弹幕')
      const maxLength = autoSendMaxLength(request, config.maxLength), dictionary = this.dictionary(), dictionaryRevision = this.dictionaryRevision
      const plan = request.mode === 'split' ? await this.plan(request.text, maxLength, dictionary) : undefined
      const repeated = request.mode === 'repeat' ? await this.mask(request.text, dictionary) : undefined
      const emoticon = request.mode === 'emoticon' ? await this.emoticon(roomId, request.emoticonId!) : undefined
      const chunks = emoticon ? [emoticon.name] : plan?.chunks ?? autoSendChunks({ ...request, text: repeated!.text }, config.maxLength)
      if (emoticon?.kind === 'inline' && [...emoticon.text!].length > maxLength) throw new Error('表情文字超过账号字数上限')
      for (const rule of request.rules ?? []) if (rule.reply && [...(await this.mask(rule.reply, dictionary)).text].length > maxLength) throw new Error('条件回复超过本次字数上限')
      if (this.disposed || generation !== this.generation || this.starting.get(roomId) !== attempt || uid !== this.deps.uid() || !this.deps.hasRoom(roomId) || dictionaryRevision !== this.dictionaryRevision) throw new Error('账号、直播间或词典已变化，未开始发送')
      if (!chunks.length) throw new Error('所有句子都超出字数上限且无法拆分，请调高上限或修改内容')
      const task: Task = { request, chunks, uid, blockedStreak: 0, armedAt: this.now(), baseline: this.deps.room?.(roomId) ? { ...this.deps.room(roomId)! } : undefined, state: { roomId, revision: 0, mode: request.mode, emoticon, phase: 'running', replacements: plan?.replacements ?? repeated?.count, skippedCount: plan?.skippedCount ?? 0, skipped: plan?.skipped ?? [],
        sentCount: 0, totalCount: request.mode === 'split' ? chunks.length : request.repeatCount || null,
        chunkCount: chunks.length, maxLength: autoSendMaxLength(request, config.maxLength), nextIndex: 0, nextText: chunks[0], sending: false } }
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
      const sentence = task.state.nextText
      let result: SendDanmakuResult
      if (task.request.mode === 'emoticon') {
        if (task.state.emoticon!.kind === 'standalone') {
          result = await this.deps.sendEmoticon(task.request.roomId, task.request.emoticonId!, () => this.check(task))
        } else {
          const emoticon = await this.emoticon(task.request.roomId, task.request.emoticonId!)
          this.check(task)
          result = await this.deps.send(task.request.roomId, emoticon.text!, () => this.check(task))
        }
      } else {
        const outgoing = (await this.mask(task.state.nextText, this.dictionary())).text
        this.check(task)
        if ([...outgoing].length > task.state.maxLength) throw new Error('词典替换后超过字数上限，请重新规划')
        result = await this.deps.send(task.request.roomId, outgoing, () => this.check(task), task.request.customMaxLength)
      }
      // A POST already submitted when pause/stop was clicked can still succeed. Count it exactly once.
      task.state.sentCount++
      task.state.nextIndex = task.request.mode === 'split' ? task.state.sentCount : 0
      task.state.nextText = task.chunks[task.state.nextIndex] ?? ''
      if (task.state.totalCount !== null && task.state.sentCount >= task.state.totalCount) {
        if (task.state.phase === 'running') task.state.phase = 'completed'
        task.state.nextText = ''
      }
      if (!result.warning) task.blockedStreak = 0
      else if (task.request.skipBlocked && task.state.phase !== 'stopped') {
        task.blockedStreak++
        task.state.blockedCount = (task.state.blockedCount ?? 0) + 1
        task.state.blocked = [...(task.state.blocked ?? []), sentence].slice(0, 12)
        if (task.blockedStreak >= MAX_BLOCKED_STREAK && task.state.phase === 'running') {
          task.state.phase = 'paused'
          task.state.retryCurrent = false
          task.state.error = `连续 ${task.blockedStreak} 句被屏蔽，已暂停（可能是账号或房间受限）`
        }
      } else if (task.state.phase !== 'stopped') {
        task.state.phase = 'paused'
        task.state.retryCurrent = false
        task.state.error = `${result.warning}，已暂停，请核实后再继续。`
      }
    } catch (error) {
      if (!(error instanceof Cancelled) && task.state.phase !== 'stopped') {
        task.state.phase = 'paused'
        task.state.retryCurrent = true
        // Only a request that reached B 站 without an answer may have gone out; a refusal or a failure before it did not.
        // The sender's own "未发送弹幕" (account changed, room closed) is said once, by the prefix.
        task.state.error = error instanceof UnconfirmedSendError ? '本条可能已送达，任务已暂停（继续会重发）'
          : `未发送：${(error instanceof Error ? error.message : String(error)).replace(/，?未发送弹幕$/, '')}，任务已暂停`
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
      if (task.state.phase !== 'paused' || task.state.sending || task.reactionSending) throw new Error('请等待当前发送结束后再继续')
      const generation = this.generation
      const config = await this.deps.config(roomId)
      if (task.request.mode === 'emoticon') task.state.emoticon = await this.emoticon(roomId, task.request.emoticonId!)
      if (this.disposed || generation !== this.generation || this.tasks.get(roomId) !== task || task.state.phase !== 'paused') throw new Error('任务已变化')
      if (task.uid !== this.deps.uid() || !this.deps.hasRoom(roomId)) throw new Error('登录账号或直播间已变化，请重新创建任务')
      const maxLength = autoSendMaxLength(task.request, config.maxLength)
      if (task.dictionaryChanged) {
        await this.refreshPlan(task, maxLength)
        if (this.disposed || generation !== this.generation || this.tasks.get(roomId) !== task || task.state.phase !== 'paused' || task.uid !== this.deps.uid() || !this.deps.hasRoom(roomId)) throw new Error('任务已变化')
        task.dictionaryChanged = false
      }
      if (!config.canSend || (task.request.mode !== 'emoticon' && [...task.state.nextText].length > maxLength)) throw new Error('发送权限或字数上限已变化，请重新创建任务')
      task.state.maxLength = maxLength
      if (task.state.totalCount !== null && task.state.sentCount >= task.state.totalCount) {
        task.state.phase = 'completed'
        task.state.error = undefined
        return this.publish(task)
      }
      task.armedAt = this.now()
      task.blockedStreak = 0
      task.state.phase = 'running'; task.state.error = undefined; task.state.reason = undefined; task.state.retryCurrent = false
      this.cancelReaction(task)
      task.baseline = this.deps.room?.(roomId) ? { ...this.deps.room(roomId)! } : undefined
      this.schedule(task, Math.max(autoSendDelay(task.request, this.deps.random), this.deps.availableIn(roomId)))
    } else {
      if (action === 'pause' && task.state.phase !== 'running') return this.state(roomId)!
      this.clear(task)
      this.cancelReaction(task)
      task.state.phase = action === 'stop' ? 'stopped' : 'paused'
      if (action === 'stop') { task.state.error = undefined; task.state.reason = undefined; task.state.retryCurrent = false }
      this.publish(task)
    }
    return this.state(roomId)!
  }

  leave(roomId: number): void {
    this.starting.delete(roomId)
    const task = this.tasks.get(roomId)
    if (task) { this.clear(task); this.cancelReaction(task); task.state.phase = 'stopped'; this.publish(task); this.tasks.delete(roomId) }
  }
  private dictionary(): RiskDictionary { return this.deps.dictionary?.() ?? DEFAULT_RISK_DICTIONARY }
  private async emoticon(roomId: number, id: string): Promise<LiveEmoticon> {
    const catalog = await this.deps.emoticons(roomId)
    const value = catalog.packs.flatMap(pack => pack.emoticons).find(item => item.id === id)
    if (!value || !value.allowed) throw new Error(value?.unlockText || '该表情已不可用，请重新选择')
    return value
  }
  private async plan(text: string, limit: number, dictionary: RiskDictionary): Promise<TextPlan> {
    if (this.deps.planner) return this.deps.planner.plan(text, limit, dictionary)
    await loadRiskLexicons(dictionary)
    return planText(text, limit, dictionary)
  }
  private async mask(text: string, dictionary: RiskDictionary): Promise<{ text: string; count: number }> {
    if (this.deps.planner) return this.deps.planner.mask(text, dictionary)
    await loadRiskLexicons(dictionary)
    return maskRiskWords(text, dictionary)
  }
  private async refreshPlan(task: Task, maxLength: number): Promise<void> {
    const dictionary = this.dictionary()
    const revision = this.dictionaryRevision
    const plan = task.request.mode === 'split' ? await this.plan(task.chunks.slice(task.state.nextIndex).join('\n'), maxLength, dictionary) : undefined
    const remaining = plan?.chunks ?? [(await this.mask(task.chunks[0], dictionary)).text]
    if (revision !== this.dictionaryRevision || this.tasks.get(task.request.roomId) !== task || task.state.phase !== 'paused') throw new Error('任务或词典已变化，请重新继续')
    task.state.skippedCount = (task.state.skippedCount ?? 0) + (plan?.skippedCount ?? 0)
    task.state.skipped = [...(task.state.skipped ?? []), ...(plan?.skipped ?? [])].slice(0, 12)
    task.state.replacements = (task.state.replacements ?? 0) + (plan?.replacements ?? 0)
    task.chunks = task.request.mode === 'repeat' ? remaining : [...task.chunks.slice(0, task.state.nextIndex), ...remaining]
    if (task.request.mode === 'split') task.state.totalCount = task.chunks.length
    task.state.chunkCount = task.chunks.length
    task.state.nextText = task.chunks[task.state.nextIndex] ?? ''
  }
  dictionaryUpdated(): void {
    this.dictionaryRevision++
    for (const task of this.tasks.values()) {
      this.cancelReaction(task)
      if (task.request.mode === 'emoticon') { this.publish(task); continue }
      if (task.state.phase !== 'running' && task.state.phase !== 'paused') { this.publish(task); continue }
      this.clear(task); task.dictionaryChanged = true
      task.state.phase = 'paused'; task.state.error = '词典已更新，任务已暂停，继续时将重新过滤剩余内容'
      task.state.preview = []
      this.publish(task)
    }
  }
  private cancelReaction(task: Task): void {
    task.reactionToken = undefined
    if (task.reactionTimer !== undefined) (this.deps.clearTimer ?? clearTimeout)(task.reactionTimer)
    task.reactionTimer = undefined
    if (task.state.reaction === '等待回复') task.state.reaction = '回复已取消'
  }
  observeEvent(event: ChatEvent, receivedAt = this.now()): void {
    const task = this.tasks.get(event.roomId)
    if (event.kind === 'danmaku' && task?.baseline?.anchorUid && event.uid === task.baseline.anchorUid && receivedAt >= task.armedAt && event.ts >= Math.floor(task.armedAt / 1000) * 1000 && event.ts >= this.now() - 30_000 && event.ts <= this.now() + 10_000) this.trigger(task, 'anchor')
  }
  observeStatus(roomId: number, liveStatus?: number, title?: string, trigger = true): void {
    const task = this.tasks.get(roomId)
    if (!task?.baseline) return
    const baseline = task.baseline
    if (trigger && !baseline.titleUnavailable && title !== undefined && title !== baseline.title) this.trigger(task, 'title')
    if (trigger && liveStatus === 1 && baseline.liveStatus !== 1) this.trigger(task, 'live')
    if (title !== undefined) { baseline.title = title; baseline.titleUnavailable = false }
    if (liveStatus === 0 || liveStatus === 1 || liveStatus === 2) baseline.liveStatus = liveStatus
  }
  private trigger(task: Task, when: 'anchor' | 'title' | 'live'): void {
    const rule = task.request.rules?.find(rule => rule.when === when)
    if (!rule || task.state.phase !== 'running') return
    this.clear(task)
    task.state.phase = rule.action === 'stop' ? 'stopped' : 'paused'
    task.state.reason = `${{ anchor: '主播发送弹幕', title: '标题改变', live: '主播开播' }[when]}，已${rule.action === 'stop' ? '停止' : '暂停'}`
    if (rule.reply) {
      const token = Symbol(); task.reactionToken = token; task.state.reaction = '等待回复'
      const check = () => {
        if (this.disposed || this.tasks.get(task.request.roomId) !== task || task.reactionToken !== token || task.uid !== this.deps.uid() || !this.deps.hasRoom(task.request.roomId)) throw new Cancelled()
      }
      const run = async () => {
        try {
          check()
          const wait = this.deps.availableIn(task.request.roomId)
          if (task.state.sending || wait > 0) { task.reactionTimer = (this.deps.setTimer ?? setTimeout)(() => void run(), Math.max(wait, 100)); return }
          const text = (await this.mask(rule.reply!, this.dictionary())).text
          check()
          if ([...text].length > task.state.maxLength) throw new Error('回复超过字数上限')
          task.reactionSending = true; task.state.reaction = '正在回复'; this.publish(task)
          const result = await this.deps.send(task.request.roomId, text, check, task.request.customMaxLength)
          task.state.reaction = result.warning ? `回复已提交：${result.warning}` : '已回复一次'
        } catch (error) {
          task.state.reaction = error instanceof Cancelled ? '回复已取消' : error instanceof UnconfirmedSendError ? '回复可能已送达，未重试'
            : `回复失败，未重试：${error instanceof Error ? error.message : String(error)}`
        }
        finally { task.reactionSending = false; if (this.tasks.get(task.request.roomId) === task) this.publish(task) }
      }
      task.reactionTimer = (this.deps.setTimer ?? setTimeout)(() => void run(), 0)
    }
    this.publish(task)
  }
  reset(): void { this.generation++; this.starting.clear(); for (const roomId of this.tasks.keys()) this.leave(roomId) }
  dispose(): void { this.disposed = true; this.reset() }
}
