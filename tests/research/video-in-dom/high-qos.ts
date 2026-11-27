// Keeps an experiment's processes at full speed on Windows while its window is not in front (see video-in-dom.cjs).
// Windows treats a process without the foreground window, and without sound, as background work and may run it at
// low quality of service (efficiency cores and lower clocks on a hybrid CPU). Reads lines of comma-separated process
// ids on stdin and opts each new one out of that, for as long as the process lives; nothing system-wide changes.
// Exits when its input closes.
import { dlopen, FFIType, ptr } from 'bun:ffi'

const { symbols: kernel32 } = dlopen('kernel32.dll', {
  OpenProcess: { args: [FFIType.u32, FFIType.bool, FFIType.u32], returns: FFIType.ptr },
  SetProcessInformation: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.bool },
  CloseHandle: { args: [FFIType.ptr], returns: FFIType.bool },
  GetLastError: { args: [], returns: FFIType.u32 },
})
const PROCESS_SET_INFORMATION = 0x0200
const PROCESS_POWER_THROTTLING = 4
// PROCESS_POWER_THROTTLING_STATE { Version = 1, ControlMask = EXECUTION_SPEED, StateMask = 0 }: never throttled.
const state = new Uint32Array([1, 1, 0])

const handled = new Set<number>()
function keepFast(pid: number): string {
  const handle = kernel32.OpenProcess(PROCESS_SET_INFORMATION, false, pid)
  if (!handle) return `cannot open (error ${kernel32.GetLastError()})`
  const ok = kernel32.SetProcessInformation(handle, PROCESS_POWER_THROTTLING, ptr(state), state.byteLength)
  const error = ok ? 0 : kernel32.GetLastError()
  kernel32.CloseHandle(handle)
  return ok ? 'ok' : `refused (error ${error})`
}

const decoder = new TextDecoder()
let pending = ''
for await (const chunk of Bun.stdin.stream()) {
  pending += decoder.decode(chunk)
  const lines = pending.split('\n')
  pending = lines.pop() ?? ''
  for (const line of lines) {
    for (const pid of line.split(',').map(Number)) {
      if (!Number.isSafeInteger(pid) || pid <= 0 || handled.has(pid)) continue
      handled.add(pid)
      const result = keepFast(pid)
      console.error(`[high-qos] ${pid} ${result}`)
    }
  }
}
