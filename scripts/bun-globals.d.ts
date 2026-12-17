// The part of Bun's API the release scripts use. @types/bun is not a dependency yet; with it, this file goes.
declare const Bun: {
  spawnSync(cmd: string[], options?: {
    cwd?: string; env?: Record<string, string | undefined>
    stdin?: 'pipe' | 'inherit' | 'ignore'; stdout?: 'pipe' | 'inherit' | 'ignore'; stderr?: 'pipe' | 'inherit' | 'ignore'
    windowsHide?: boolean; timeout?: number
  }): { exitCode: number | null; success: boolean; stdout: Buffer; stderr: Buffer }
}

interface ImportMeta {
  /** Bun and Node 20.11+: the folder of this module. */
  readonly dirname: string
  readonly main: boolean
}