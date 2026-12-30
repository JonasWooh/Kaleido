import type { HistoryExportProgress } from '../shared/history'

export const EXPORT_CANCELLED = 'HISTORY_EXPORT_CANCELLED'
const WRITING = 0, CANCELLED = 1, COMMITTING = 2

/**
 * Shared only by the main process and its archive worker. Exactly one of
 * cancel and commit can succeed, even between the last write and rename.
 * A renderer can only request cancellation of the current job by ID.
 */
export class ExportGate {
  constructor(readonly state = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))) {}

  cancel(): boolean {
    return Atomics.compareExchange(this.state, 0, WRITING, CANCELLED) === WRITING
  }

  check(): void {
    if (Atomics.load(this.state, 0) === CANCELLED) throw Object.assign(new Error('已取消导出'), { code: EXPORT_CANCELLED })
  }

  commit(): void {
    const before = Atomics.compareExchange(this.state, 0, WRITING, COMMITTING)
    if (before === CANCELLED) this.check()
    if (before === COMMITTING) throw new Error('导出已提交')
  }
}

export interface ExportControl {
  gate: ExportGate
  progress: (value: HistoryExportProgress) => void
}
