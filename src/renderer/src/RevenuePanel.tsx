import { lazy, Suspense, useId, useImperativeHandle, useMemo, useRef, useState, type Ref, type RefObject } from 'react'
import type { RevenueSource, RoomInfo } from '@shared/types'
import { FloatingPanel } from './FloatingPanel'
import type { ModalHandle } from './Modal'
import type { CachedCatalog, RevenueCatalogCache } from './revenueCatalog'

const loadContent = () => import('./RevenueDialog').then(module => ({ default: module.RevenueDialog }))
const Content = lazy(loadContent)
export const preloadRevenuePanel = () => { void loadContent().catch(() => {}) }
export interface RevenuePanelHandle { canClose(): boolean; close(): void }
export interface RevenueFrame {
  modal: RefObject<ModalHandle | null>
  canClose: RefObject<() => boolean>
  setTitle: (title: string) => void
  onSourceChange: (source: RevenueSource) => void
}

/** The shell exists before the optional content chunk or any network data arrives. */
export function RevenuePanel(props: { ref?: Ref<RevenuePanelHandle>; room: RoomInfo; uid: number; profile?: { uname: string; face?: string }; initialSource: RevenueSource; initialRead: Promise<CachedCatalog | undefined>; cache: RevenueCatalogCache; onSourceChange: (source: RevenueSource) => void; onClose: () => void }) {
  const titleId = useId()
  const modal = useRef<ModalHandle>(null), canClose = useRef(() => true)
  const [title, setTitle] = useState(props.initialSource === 'superchat' ? '发送醒目留言 SC' : '赠送礼物')
  const frame = useMemo(() => ({ modal, canClose, setTitle, onSourceChange: props.onSourceChange }), [props.onSourceChange])
  useImperativeHandle(props.ref, () => ({ canClose: () => canClose.current(), close: () => { if (canClose.current()) modal.current?.close() } }), [])
  return <FloatingPanel ref={modal} className="revenue-modal" titleId={titleId} storageKey="laplace.revenuePanel.position"
    title={title} subtitle={<span className="revenue-target">{props.room.anchorName || `主播 UID ${props.room.anchorUid}`} · 房间 {props.room.roomId}</span>}
    canClose={() => canClose.current()} onClose={props.onClose}>
    <Suspense fallback={<p className="revenue-loading" role="status">正在准备面板…</p>}><Content {...props} frame={frame}/></Suspense>
  </FloatingPanel>
}
