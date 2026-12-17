import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { isNormalizedDictionary, type MaskResult, type RiskDictionary, type TextPlan, type TextPlanner } from '../shared/textPlan'

interface Request { id: number; message: object; preview: boolean; resolve: (value: any) => void; reject: (error: Error) => void }
/** Lazy worker with one in-flight message and one coalesced draft preview. Sends take priority over queued previews. */
export class RiskPlannerService implements TextPlanner {
  private worker?: Worker
  private sequence = 0
  private current?: Request
  private queue: Request[] = []
  private disposed = false
  /**
   * The dictionary the worker holds, normalized and compiled: a request with the same (frozen) one says so instead of
   * copying it over again. Unset when the worker is new or answered with an error, so the next request carries it.
   */
  private sent?: RiskDictionary
  constructor(private readonly workerFile = join(__dirname, 'risk-worker.js')) {}
  get started(): boolean { return !!this.worker }
  private rpc<T>(message: object, preview = false): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('风险检查已关闭'))
    if (preview) {
      for (const request of this.queue.filter(r => r.preview)) request.reject(new Error('预览已更新'))
      this.queue = this.queue.filter(r => !r.preview)
    }
    if (this.queue.length >= 16) return Promise.reject(new Error('风险检查繁忙，请稍后重试'))
    return new Promise((resolve, reject) => {
      this.queue.push({ id: ++this.sequence, message, preview, resolve, reject })
      this.pump()
    })
  }
  private pump(): void {
    if (this.current || this.disposed || !this.queue.length) return
    if (!this.worker) {
      let worker: Worker
      try { worker = new Worker(this.workerFile); this.worker = worker; worker.unref() }
      catch (error) { this.fail(error as Error); return }
      worker.on('message', reply => {
        if (this.worker !== worker || this.current?.id !== reply.id) return
        const current = this.current!; this.current = undefined
        if (reply.ok) current.resolve(reply.data)
        else { this.sent = undefined; current.reject(new Error(reply.error)) }
        this.pump()
      })
      worker.on('error', error => { if (this.worker === worker) this.fail(error instanceof Error ? error : new Error(String(error))) })
      worker.on('exit', code => { if (this.worker === worker) this.fail(new Error(`风险检查进程退出 (${code})`)) })
    }
    const index = this.queue.findIndex(r => !r.preview)
    this.current = this.queue.splice(index < 0 ? 0 : index, 1)[0]
    // Decided here, not when queued: sends overtake previews, so the order the worker sees is this one.
    const { dictionary, ...rest } = this.current.message as { dictionary?: RiskDictionary }
    const message = dictionary === undefined ? rest : dictionary === this.sent ? { ...rest, sameDictionary: true } : { ...rest, dictionary }
    if (dictionary !== undefined) this.sent = isNormalizedDictionary(dictionary) ? dictionary : undefined
    try { this.worker.postMessage({ id: this.current.id, ...message }) }
    catch (error) { this.fail(error as Error) }
  }
  private fail(error: Error): void {
    const worker = this.worker; this.worker = undefined
    this.sent = undefined
    this.current?.reject(error); this.current = undefined
    for (const request of this.queue) request.reject(error)
    this.queue = []
    void worker?.terminate()
  }
  plan(text: string, limit: number, dictionary: RiskDictionary): Promise<TextPlan> { return this.rpc({ method: 'plan', text, limit, dictionary }) }
  preview(text: string, limit: number, dictionary: RiskDictionary, mode: 'repeat' | 'split'): Promise<TextPlan> { return this.rpc({ method: 'plan', text, limit, dictionary, mode }, true) }
  mask(text: string, dictionary: RiskDictionary): Promise<MaskResult> { return this.rpc({ method: 'mask', text, dictionary }) }
  stats(): Promise<{ builds: number; loaded: boolean }> { return this.rpc({ method: 'stats' }) }
  dispose(): void { this.disposed = true; this.fail(new Error('风险检查已关闭')) }
}
