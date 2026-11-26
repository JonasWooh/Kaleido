import { type ComponentProps, lazy, useState } from 'react'

type Module = typeof import('./MonitorWall')
let loaded: Module['MonitorWall'] | undefined
let loading: Promise<Module> | undefined

/** Fetches the wall's code once; hovering the 监控室 button starts it early. */
export function loadMonitorWall(): Promise<Module> {
  return loading ??= import('./MonitorWall').then(module => { loaded = module.MonitorWall; return module }, error => { loading = undefined; throw error })
}
const Lazy = lazy(() => loadMonitorWall().then(module => ({ default: module.MonitorWall })))

/**
 * The monitor wall, in its own chunk. `React.lazy` alone shows its fallback once even for code already in memory and
 * then holds the wall back for a few hundred milliseconds; the transition into the wall (wallMorph.ts) captures the new
 * layout right after the state change, so code that has been loaded renders directly. Chosen once per mount.
 */
export function MonitorWallView(props: ComponentProps<Module['MonitorWall']>) {
  const [Ready] = useState(() => loaded)
  return Ready ? <Ready {...props}/> : <Lazy {...props}/>
}
