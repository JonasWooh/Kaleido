import { Component, type ErrorInfo, type FunctionComponent, lazy, type ReactNode, Suspense, useState } from 'react'

/** A rejected React.lazy stays rejected. Use a fresh one after a failed load, while keeping already loaded views
 * synchronous (opening another column or the navigation should not show a loading placeholder again). */
export function lazySection<P extends object>(load: () => Promise<{ default: FunctionComponent<P> }>) {
  let loaded: FunctionComponent<P> | undefined
  return function Section({ pending, ...props }: P & { pending: ReactNode }) {
    const [View] = useState<FunctionComponent<P>>(() => loaded ?? lazy(async () => {
      const module = await load()
      loaded = module.default
      return module
    }))
    return <Suspense fallback={pending}><View {...props as P}/></Suspense>
  }
}

/**
 * Only the failed section unmounts. Retrying mounts it from scratch without leaving the room or reopening its siblings.
 */
export class ErrorBoundary extends Component<{ where: string; fallback: ReactNode | ((retry: () => void) => ReactNode); children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[${this.props.where}] render failed`, error, info.componentStack)
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    const { fallback } = this.props
    return typeof fallback === 'function' ? fallback(() => this.setState({ failed: false })) : fallback
  }
}
