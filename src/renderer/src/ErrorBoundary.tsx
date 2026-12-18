import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * Keeps a failure while drawing one part of the window (the monitor wall, a focus stage) to that part: without it React
 * unmounts the whole window, and the room columns, unsent input and the 独轮车 go with it. The part shows `fallback` in
 * its place until it is left; mounted again, it starts afresh.
 */
export class ErrorBoundary extends Component<{ where: string; fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[${this.props.where}] render failed`, error, info.componentStack)
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
