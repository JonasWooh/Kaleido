import { expect, spyOn, test } from 'bun:test'
import { ErrorBoundary } from '../src/renderer/src/ErrorBoundary'

// The monitor wall and the focus stage are wrapped in it (App.tsx, RoomColumn.tsx): a failure while drawing them used
// to unmount the whole window.
test('a failure inside shows the fallback in its place and is logged', () => {
  const boundary = new ErrorBoundary({ where: 'monitor-wall', fallback: '监控室出错', children: 'wall' })
  expect(boundary.render()).toBe('wall')
  boundary.state = ErrorBoundary.getDerivedStateFromError()
  expect(boundary.render()).toBe('监控室出错')
  const logged = spyOn(console, 'error').mockImplementation(() => {})
  try {
    boundary.componentDidCatch(new Error('boom'), { componentStack: '\n    at MonitorWall' })
    expect(logged).toHaveBeenCalledTimes(1)
    expect(String(logged.mock.calls[0][0])).toContain('monitor-wall')
  } finally { logged.mockRestore() }
})
