import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { ArchivedRoom, HistoryPage, HistoryQuery, RoomEventBatch } from '@shared/types'
import type { HistoryContext, HistoryExportOptions, HistorySearchQuery, HistorySearchResult, HistorySession } from '@shared/history'
import type { AsyncArchive } from './buffered-archive'

/** SQLite and JSON encoding run off Electron's main thread, including reads and shutdown writes. */
export class ArchiveClient implements AsyncArchive {
  private worker?: Worker
  private sequence = 0
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
  /** `absorb`: databases whose messages the store takes in when it first opens (storage.ts). */
  constructor(private readonly file: string, private readonly workerFile = join(__dirname, 'archive-worker.js'), private readonly absorb: readonly string[] = []) {}
  private rpc<T>(method: string, args: unknown[]): Promise<T> {
    if (!this.worker) {
      const worker = new Worker(this.workerFile, { workerData: { file: this.file, absorb: this.absorb } })
      this.worker = worker
      worker.on('message', (reply) => {
        const request = this.pending.get(reply.id)
        if (!request) return
        this.pending.delete(reply.id)
        if (reply.ok) request.resolve(reply.data)
        else request.reject(new Error(reply.error))
      })
      const fail = (error: Error): void => {
        if (this.worker !== worker) return
        this.worker = undefined
        for (const request of this.pending.values()) request.reject(error)
        this.pending.clear()
      }
      worker.on('error', fail)
      worker.on('exit', (code) => fail(new Error(`本地记录进程已退出 (${code})`)))
    }
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      try { this.worker!.postMessage({ id, method, args }) }
      catch (error) { this.pending.delete(id); reject(error) }
    })
  }
  append(batches: RoomEventBatch[]): Promise<void> { return this.rpc('append', [batches]) }
  boundary(roomId: number): Promise<number> { return this.rpc('boundary', [roomId]) }
  page(roomId: number, query: HistoryQuery): Promise<HistoryPage> { return this.rpc('page', [roomId, query]) }
  clear(roomId: number): Promise<void> { return this.rpc('clear', [roomId]) }
  rooms(): Promise<ArchivedRoom[]> { return this.rpc('rooms', []) }
  remember(roomId: number, name: string): Promise<void> { return this.rpc('remember', [roomId, name]) }
  search(query: HistorySearchQuery): Promise<HistorySearchResult> { return this.rpc('search', [query]) }
  context(roomId: number, seq: number): Promise<HistoryContext> { return this.rpc('context', [roomId, seq]) }
  sessions(roomId: number): Promise<HistorySession[]> { return this.rpc('sessions', [roomId]) }
  exportFile(options: HistoryExportOptions, path: string): Promise<number> { return this.rpc('exportFile', [options, path]) }
  async close(): Promise<void> {
    if (!this.worker) return
    try { await this.rpc('close', []) }
    finally { await this.terminate() }
  }
  /** Stops the worker even if it is unresponsive; outstanding requests are rejected. */
  async terminate(): Promise<void> {
    const worker = this.worker
    if (!worker) return
    this.worker = undefined
    const error = new Error('本地记录进程已关闭')
    for (const request of this.pending.values()) request.reject(error)
    this.pending.clear()
    await worker.terminate()
  }
}
