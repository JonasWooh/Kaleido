import { keyLabel } from './keyLabel'
import { LayoutGrid, Pencil, Save, Trash2 } from '@icons'
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { isCurrentLayout, type LayoutRoom, layoutPlan, MAX_LAYOUT_NAME, type SavedLayout, useLayouts } from './layouts'
import { isPaying } from './paymentGuard'
import { isPlayerOpen, useOpenPlayers } from './playerOpen'
import { errorMessage, toast } from './toasts'
import { DEFAULT_COLUMN_WIDTH, validColumnWidth } from './useColumnWidths'
import { useDismissable } from './dismissStack'
import { ConfirmActions } from './ConfirmActions'
import { POPOVER_EXIT_MS, usePresence } from './usePresence'

export interface LayoutMenuHandle { switchTo(index: number): void }

const summary = (layout: SavedLayout): string => {
  const names = layout.rooms.slice(0, 3).map((room) => room.label).join('、')
  return `${layout.rooms.length} 个直播间 · ${names}${layout.rooms.length > 3 ? ' 等' : ''}`
}

/**
 * Saved sets of rooms. Switching closes rooms outside the set and opens missing ones; open rooms keep their connection.
 * It refuses while a room being closed is paying. A closed room's 独轮车 stops without asking.
 */
export function LayoutMenu({ ref, openRooms, widths, opening, apply }: {
  ref?: Ref<LayoutMenuHandle>
  /** Open rooms in column order. */
  openRooms: LayoutRoom[]
  widths: Record<string, number>
  /** True while rooms are still being opened; switching then would race those joins. */
  opening: boolean
  apply: (layout: SavedLayout) => Promise<{ closed: number[]; failedOpen: LayoutRoom[]; failedClose?: { roomId: number; error: unknown } }>
}) {
  const { layouts, save, overwrite, rename, remove } = useLayouts(validColumnWidth)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string }>()
  const [deleting, setDeleting] = useState<string>()
  /** Overwriting drops what the layout held, as deleting does: both ask in place first. */
  const [overwriting, setOverwriting] = useState<string>()
  const [busy, setBusy] = useState(false)
  const applying = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const openIds = openRooms.map((room) => room.roomId)
  const players = useOpenPlayers()
  const current = layouts.find((layout) => isCurrentLayout(openIds, layout, widths, id => players.has(id), DEFAULT_COLUMN_WIDTH))

  useEffect(() => {
    if (!open) { setEditing(undefined); setDeleting(undefined); setOverwriting(undefined); return }
    const outside = (event: PointerEvent): void => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  // Escape with focus elsewhere: the same step back as inside (leave renaming first, then close).
  useDismissable(open, () => { if (editing) setEditing(undefined); else setOpen(false) }, () => setOpen(false))
  const presence = usePresence(open, POPOVER_EXIT_MS)

  const run = async (layout: SavedLayout): Promise<void> => {
    applying.current = true
    setBusy(true)
    try {
      const { closed, failedOpen, failedClose } = await apply(layout)
      if (failedClose) {
        const label = openRooms.find(room => room.roomId === failedClose.roomId)?.label ?? failedClose.roomId
        const prefix = closed.length ? `已关闭 ${closed.length} 个直播间，切换布局中止` : '切换失败'
        toast(`${prefix}：${label} 无法关闭（${errorMessage(failedClose.error)}）`)
      } else {
        setOpen(false)
        if (failedOpen.length) toast(`布局「${layout.name}」部分完成，无法打开：${failedOpen.map(room => room.label).join('、')}`)
        else toast(`已切换到「${layout.name}」`, 'ok')
      }
    } catch (err) { toast(`切换失败：${errorMessage(err)}`) }
    finally { applying.current = false; setBusy(false) }
  }

  const request = async (layout: SavedLayout): Promise<void> => {
    if (applying.current) return
    if (isCurrentLayout(openIds, layout, widths, isPlayerOpen, DEFAULT_COLUMN_WIDTH)) { toast(`当前已是「${layout.name}」`, 'info'); return }
    if (opening) { toast('还有直播间正在打开，请稍后再切换'); return }
    const plan = layoutPlan(openIds, layout)
    const label = (id: number): string => openRooms.find((room) => room.roomId === id)?.label ?? `直播间 ${id}`
    const paying = plan.close.filter(isPaying)
    if (paying.length) { toast(`${paying.map(label).join('、')} 正在处理付款，请等待结果后再切换`); return }
    await run(layout)
  }

  useImperativeHandle(ref, () => ({
    switchTo: (index) => {
      const layout = layouts[index]
      if (layout) void request(layout)
      else toast(`没有第 ${index + 1} 个布局方案`, 'info')
    },
  }))

  const attempt = (action: () => void, success?: string): void => {
    try { action(); if (success) toast(success, 'ok') } catch (err) { toast(errorMessage(err)) }
  }

  return <div className="layout-center" ref={root} onKeyDown={(event) => {
    if (event.key !== 'Escape' || !open) return
    event.stopPropagation()
    if (editing) setEditing(undefined)
    else setOpen(false)
  }}>
    <button type="button" className="chip layout-chip" aria-expanded={open} aria-label="布局方案" title={`布局方案（${keyLabel('layout')}1…9 切换）`}
      onClick={() => setOpen((value) => !value)}>
      <LayoutGrid size={14} aria-hidden/><span className="layout-chip-label">{current?.name ?? '布局'}</span>
    </button>
    {presence.mounted && <div className="layout-popover" role="dialog" aria-label="布局方案" data-closing={presence.closing || undefined} inert={presence.closing}>
      <div className="reserve-popover-head"><strong>布局方案</strong><span>切换时关闭方案外的房间，打开缺少的房间</span></div>

      {layouts.length ? <ul className="layout-list">
        {layouts.map((layout, index) => {
          const active = layout === current
          return <li key={layout.id} className={`layout-item${active ? ' is-current' : ''}`}>
            {editing?.id === layout.id
              ? <form className="layout-rename" onSubmit={(event) => {
                  event.preventDefault()
                  attempt(() => { rename(layout.id, editing.name); setEditing(undefined) })
                }}>
                <input autoFocus value={editing.name} maxLength={MAX_LAYOUT_NAME} aria-label="方案名称"
                  onChange={(event) => setEditing({ id: layout.id, name: event.target.value })}/>
                <button type="submit">保存</button>
                <button type="button" onClick={() => setEditing(undefined)}>取消</button>
              </form>
              : <button type="button" className="layout-apply" disabled={busy} aria-current={active || undefined} onClick={() => void request(layout)}>
                <span className="layout-name">{layout.name}{active && <small className="layout-badge">当前</small>}</span>
                <small>{summary(layout)}</small>
                {index < 9 && <kbd>{keyLabel('layout')}{index + 1}</kbd>}
              </button>}
            {editing?.id !== layout.id && <div className="layout-tools">
              {deleting === layout.id
                ? <ConfirmActions label={`删除布局「${layout.name}」`} action="确认删除" onCancel={() => setDeleting(undefined)}
                    onConfirm={() => { setDeleting(undefined); attempt(() => remove(layout.id)) }}/>
                : overwriting === layout.id
                ? <ConfirmActions label={`用当前布局覆盖「${layout.name}」`} action="确认覆盖" onCancel={() => setOverwriting(undefined)}
                    onConfirm={() => { setOverwriting(undefined); attempt(() => overwrite(layout.id, openRooms, pick(widths, openIds), openIds.filter(isPlayerOpen)), `已更新「${layout.name}」`) }}/>
                : <>
                  <button type="button" className="icon-btn" aria-label={`用当前布局覆盖「${layout.name}」`} title="用当前打开的房间覆盖"
                    disabled={!openRooms.length || active} onClick={() => { setDeleting(undefined); setOverwriting(layout.id) }}>
                    <Save size={14}/></button>
                  <button type="button" className="icon-btn" aria-label={`重命名「${layout.name}」`} title="重命名"
                    onClick={() => setEditing({ id: layout.id, name: layout.name })}><Pencil size={14}/></button>
                  <button type="button" className="icon-btn" aria-label={`删除「${layout.name}」`} title="删除"
                    onClick={() => { setOverwriting(undefined); setDeleting(layout.id) }}><Trash2 size={14}/></button>
                </>}
            </div>}
          </li>
        })}
      </ul> : <p className="layout-empty">暂无方案，先打开一组直播间再在下方保存。</p>}

      <form className="layout-save" onSubmit={(event) => {
        event.preventDefault()
        attempt(() => { const saved = save(name, openRooms, pick(widths, openIds), openIds.filter(isPlayerOpen)); setName(''); toast(`已保存「${saved.name}」`, 'ok') })
      }}>
        <input value={name} maxLength={MAX_LAYOUT_NAME} placeholder={openRooms.length ? '新方案名称' : '先打开直播间'} aria-label="新方案名称"
          disabled={!openRooms.length} onChange={(event) => setName(event.target.value)}/>
        <button type="submit" className="primary" disabled={!openRooms.length || !name.trim()}>保存当前布局</button>
      </form>
      <p className="hint">仅存本机（含房间、栏宽和画面状态），切换不影响预约 SC。</p>
    </div>}
  </div>
}

function pick(widths: Record<string, number>, ids: readonly number[]): Record<string, number> {
  return Object.fromEntries(ids.filter((id) => widths[id] !== undefined).map((id) => [id, widths[id]]))
}
