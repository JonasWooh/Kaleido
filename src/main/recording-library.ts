import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { RecordingDetails, RecordingItem, RecordingPage, RecordingQuery, RecordingScan } from '../shared/recordingLibrary'
import type { IndexedFile } from './recorder/media'
import type { TransportIndex } from './recorder/transport-index'

type Show = Pick<RecordingItem, 'id' | 'roomId' | 'name' | 'title' | 'kind' | 'startedAt'>
interface Saved { bytes: number; ms: number; index?: TransportIndex }

export type RecordingChange =
  | { type: 'open'; show: Show; number: number; path: string; at: number; gap: boolean; saved?: Saved }
  | { type: 'closed'; showId: string; number: number; saved: Saved }
  | { type: 'finish'; showId: string; error?: string }

export type LibraryRequest = RecordingChange
  | { type: 'list'; query: RecordingQuery }
  | { type: 'details'; id: string; after: number }
  | { type: 'file'; id: string; playlist: boolean }
  | { type: 'find'; folder: string }
  | { type: 'close' }

/** No database or worker until the first file or query. No request on a
 * progress tick. A catalog error must never stop a recording. */
export class RecordingLibrary {
  private readonly run = randomUUID()
  private worker?: Worker
  private sequence = 0
  revision = 0
  private readonly pending = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>()
  private idle?: ReturnType<typeof setTimeout>
  private closing = false
  private search?: Promise<RecordingScan>
  private issue?: string

  constructor(private readonly path: string, private readonly script = join(__dirname, 'recordings-worker.js')) {}

  private launch(): Worker {
    const worker = new Worker(this.script, { workerData: { file: this.path, run: this.run } })
    this.worker = worker
    worker.on('message', ({ id, error, result }) => {
      const request = this.pending.get(id)
      if (!request) return
      this.pending.delete(id)
      if (error) request.reject(new Error(error))
      else request.resolve(result)
      if (!this.pending.size && !this.closing) this.idle = setTimeout(() => {
        if (this.worker === worker) {
          this.worker = undefined
          worker.postMessage({ request: { type: 'close' } })
        }
      }, 60_000).unref()
    })
    const failed = () => {
      if (this.worker !== worker) return
      this.worker = undefined
      for (const request of this.pending.values()) request.reject(new Error('无法读取本地录像列表'))
      this.pending.clear()
    }
    worker.on('error', failed)
    worker.on('exit', failed)
    return worker
  }
  private async ask<T>(request: LibraryRequest): Promise<T> {
    if (this.closing && request.type !== 'close') throw Error('录像列表已关闭')
    clearTimeout(this.idle)
    const worker = this.worker ?? this.launch(), id = ++this.sequence
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      try { worker.postMessage({ id, request }) }
      catch (error) { this.pending.delete(id); reject(error) }
    })
  }

  record(change: RecordingChange): void {
    this.revision++
    void this.ask(change).catch(() => { this.issue = '部分录像未能登记，请在录像文件夹中查找' })
  }
  async list(query: RecordingQuery): Promise<RecordingPage> {
    const page = await this.ask<RecordingPage>({ type: 'list', query })
    return this.issue ? { ...page, issue: this.issue } : page
  }
  details(id: string, after: number): Promise<RecordingDetails> { return this.ask({ type: 'details', id, after }) }
  file(id: string, playlist = false): Promise<IndexedFile | undefined> { return this.ask({ type: 'file', id, playlist }) }
  find(folder: string): Promise<RecordingScan> {
    return this.search ??= this.ask<RecordingScan>({ type: 'find', folder }).finally(() => { this.search = undefined })
  }

  async close(): Promise<void> {
    if (this.closing) return
    this.closing = true
    clearTimeout(this.idle)
    if (this.worker) await this.ask({ type: 'close' })
  }
}
