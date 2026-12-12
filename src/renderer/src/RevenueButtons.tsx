import type { RevenueSource } from '@shared/types'
import { Gift, LockKeyhole, Zap } from '@icons'

const LOCKED_TITLE = '付款功能未启用，点击了解并启用'

/**
 * 赠送礼物 and 发送 SC, under a column and in focus mode. While the account has not switched payments on they are
 * grey with a lock, yet still clickable: the click asks with the risk confirmation (paymentLock.tsx).
 */
export function RevenueButtons({ uid, locked, active, onIntent, onOpen }: {
  uid: number
  locked: boolean
  /** The panel open in this room, if any. */
  active?: RevenueSource
  onIntent: (source: RevenueSource) => void
  onOpen: (source: RevenueSource, trigger: HTMLElement) => void
}) {
  return <>
    <button type="button" className="action-gift" data-locked={locked || undefined} aria-haspopup={locked ? 'dialog' : undefined}
      aria-expanded={active !== undefined && active !== 'superchat'} disabled={!uid} title={!uid ? '登录后可赠送礼物' : locked ? LOCKED_TITLE : undefined}
      onPointerEnter={() => onIntent('gold')} onFocus={() => onIntent('gold')} onClick={event => onOpen('gold', event.currentTarget)}>
      {locked ? <LockKeyhole size={14} aria-hidden/> : <Gift size={14} aria-hidden/>}赠送礼物
    </button>
    <button type="button" className="action-sc" data-locked={locked || undefined} aria-haspopup={locked ? 'dialog' : undefined}
      aria-expanded={active === 'superchat'} disabled={!uid} title={!uid ? '登录后可发送 SC' : locked ? LOCKED_TITLE : undefined}
      onPointerEnter={() => onIntent('superchat')} onFocus={() => onIntent('superchat')} onClick={event => onOpen('superchat', event.currentTarget)}>
      {locked ? <LockKeyhole size={14} aria-hidden/> : <Zap size={14} aria-hidden/>}发送 SC
    </button>
  </>
}
