import type { ConnState } from '@shared/types'

/** A room's connection to B 站 as the column header and the overlay name it. */
export const CONN_TEXT: Record<ConnState, string> = {
  connecting: '连接中',
  connected: '已连接',
  reconnecting: '重连中',
  closed: '已断开',
}
