import { spawn } from 'node:child_process'
import { join } from 'node:path'

/**
 * Windows 11 may run an app that has neither the foreground window nor sound at a lower quality of service: on a CPU
 * with performance and efficiency cores its threads move to the efficiency cores at lower clocks. With every picture
 * muted and another window in front, the page drew about a third fewer frames on 2026-11-27
 * (docs/ui-frame-rate-2026-11-27.md). On 2026-12-01 the same computer showed no difference with or without this
 * (docs/low-frames-2026-12-01.md), so it is a setting, off by default, for whoever does see the slowdown.
 *
 * A process can opt out for as long as it lives (`SetProcessInformation`, `ProcessPowerThrottling`, nothing
 * system-wide), but Electron has no call for it and Node no way to reach kernel32. So the system's own PowerShell is
 * run once for the processes that have appeared, sets the state, reads it back and exits; nothing stays running.
 *
 * Failing is harmless: the app then runs as Windows would have run it anyway.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Kaleido -Name Speed -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct State { public uint Version; public uint ControlMask; public uint StateMask; }
[DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetProcessInformation(IntPtr process, int kind, ref State state, uint size);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetProcessInformation(IntPtr process, int kind, ref State state, uint size);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
'@
foreach ($id in ([Console]::In.ReadLine() -split ',')) {
  $handle = [Kaleido.Speed]::OpenProcess(0x1200, $false, [uint32]$id)
  if ($handle -eq [IntPtr]::Zero) { Write-Output "$id closed"; continue }
  # Version 1, execution speed controlled by the process and not throttled.
  $state = New-Object Kaleido.Speed+State
  $state.Version = 1; $state.ControlMask = 1; $state.StateMask = 0
  $set = [Kaleido.Speed]::SetProcessInformation($handle, 4, [ref]$state, 12)
  $read = New-Object Kaleido.Speed+State
  $read.Version = 1
  $got = [Kaleido.Speed]::GetProcessInformation($handle, 4, [ref]$read, 12)
  [void][Kaleido.Speed]::CloseHandle($handle)
  if ($set -and $got -and $read.ControlMask -eq 1 -and $read.StateMask -eq 0) { Write-Output "$id ok" } else { Write-Output "$id refused" }
}
`

export interface FullSpeedDeps {
  /** Process ids of the app as they are now (`app.getAppMetrics()`). */
  pids: () => number[]
  platform?: NodeJS.Platform
  /** Runs the script with the ids on its input and resolves with what it printed; replaced in tests. */
  run?: (script: string, input: string) => Promise<string>
  log?: (message: string) => void
}

/** Runs the script for these process ids and resolves with its lines: `<pid> ok`, `<pid> refused` or `<pid> closed`. */
export const setFullSpeed = (pids: readonly number[]): Promise<string> => runPowerShell(SCRIPT, pids.join(','))

/**
 * The script goes in as readable text (`-Command`), not encoded and without `-ExecutionPolicy Bypass`: a command is not
 * a script file, so the policy never applied to it, and a hidden, encoded, policy-bypassing PowerShell is what security
 * software looks for. Its input stream stays free for the process ids.
 */
export const powerShellArgs = (script: string): string[] => ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', script]

function runPowerShell(script: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const child = spawn(exe, powerShellArgs(script), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let output = ''
    const timer = setTimeout(() => child.kill(), 30_000)
    child.stdout.on('data', chunk => { output += String(chunk) })
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('close', code => { clearTimeout(timer); if (code === 0) resolve(output); else reject(new Error(`exit ${code}`)) })
    child.stdin.on('error', () => {})
    child.stdin.end(input + '\n')
  })
}

/**
 * Keeps the app's processes at full speed while it is not the foreground app. `refresh()` handles the processes that
 * have appeared since the last call (a window's page, the GPU process), one PowerShell run at a time and at most one
 * more queued behind it. Does nothing outside Windows or while switched off.
 */
export function createFullSpeed(deps: FullSpeedDeps) {
  const platform = deps.platform ?? process.platform, run = deps.run ?? runPowerShell
  const handled = new Set<number>()
  let enabled = false, running = false, again = false
  const refresh = (): void => {
    if (!enabled || platform !== 'win32') return
    if (running) { again = true; return }
    const fresh = deps.pids().filter(pid => Number.isSafeInteger(pid) && pid > 0 && !handled.has(pid))
    if (!fresh.length) return
    running = true
    // Marked before the run: a process that could not be handled is not asked about again and again.
    for (const pid of fresh) handled.add(pid)
    void run(SCRIPT, fresh.join(',')).then(output => {
      const refused = output.split(/\r?\n/).filter(line => / refused$/.test(line))
      if (refused.length) deps.log?.(`[full-speed] 未能设置：${refused.join('、')}`)
    }, error => {
      deps.log?.(`[full-speed] 未能运行：${error instanceof Error ? error.message : String(error)}`)
    }).finally(() => {
      running = false
      if (again) { again = false; refresh() }
    })
  }
  return {
    refresh,
    /** Switching on handles the current processes; switching off leaves those already handled as they are until the app restarts. */
    setEnabled(on: boolean): void {
      if (enabled === on) return
      enabled = on
      if (on) refresh()
    },
    get enabled() { return enabled },
  }
}
