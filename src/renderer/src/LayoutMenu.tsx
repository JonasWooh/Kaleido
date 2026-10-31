import { LayoutGrid, Pencil, Save, Trash2 } from 'lucide-react'
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { isCurrentLayout, type LayoutRoom, layoutPlan, MAX_LAYOUT_NAME, type SavedLayout, useLayouts } from './layouts'
import { isPaying } from './paymentGuard'
import { errorMessage, toast } from './toasts'
import { validColumnWidth } from './useColumnWidths'

export interface LayoutMenuHandle { switchTo(index: number): void }

interface PendingSwitch { layout: SavedLayout; closing: string[]; sending: string[] }

const summary = (layout: SavedLayout): string => {
  const names = layout.rooms.slice(0, 3).map((room) => room.label).join('、')
  return `${layout.rooms.length} 个直播间 · ${names}${layout.rooms.length > 3 ? ' 等' : ''}`
}

/**
 * Saved sets of rooms. Switching closes rooms outside the set and opens missing ones; open rooms keep their connection.
 * It refuses while a room being closed is paying, and asks first when one runs 独轮车 (closing a room stops it).
 */
export function LayoutMenu({ ref, openRooms, widths, opening, apply }: {
  ref?: Ref<LayoutMenuHandle>
  /** Open rooms in column order. */
  openRooms: LayoutRoom[]
  widths: Record<string, number>
  /** True while rooms are still being opened; switching then would race those joins. */
  opening: boolean
  apply: (layout: SavedLayout) => Promise<LayoutRoom[]>
}) {
  const { layouts, save, overwrite, rename, remove } = useLayouts(validColumnWidth)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string }>()
  const [deleting, setDeleting] = useState<string>()
  const [pending, setPending] = useState<PendingSwitch>()
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const openIds = openRooms.map((room) => room.roomId)
  const current = layouts.find((layout) => isCurrentLayout(openIds, layout))

  useEffect(() => {
    if (!open) { setPending(undefined); setEditing(undefined); setDeleting(undefined); return }
    const outside = (event: PointerEvent): void => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  const run = async (layout: SavedLayout): Promise<void> => {
    setBusy(true)
    try {
      const failed = await apply(layout)
      setPending(undefined)
      setOpen(false)
      if (failed.length) toast(`已切换到「${layout.name}」，但这些直播间没能打开：${failed.map((room) => room.label).join('、')}`)
      else toast(`已切换到「${layout.name}」`, 'ok')
    } catch (err) { toast(`切换失败：${errorMessage(err)}`) }
    finally { setBusy(false) }
  }

  const request = async (layout: SavedLayout): Promise<void> => {
    if (busy) return
    if (isCurrentLayout(openIds, layout)) { toast(`当前已是「${layout.name}」`, 'info'); return }
    if (opening) { toast('还有直播间正在打开，请稍后再切换'); return }
    const plan = layoutPlan(openIds, layout)
    const label = (id: number): string => openRooms.find((room) => room.roomId === id)?.label ?? `直播间 ${id}`
    const paying = plan.close.filter(isPaying)
    if (paying.length) { toast(`${paying.map(label).join('、')} 有付款正在提交，等结果出来后再切换`); return }
    setBusy(true)
    let sending: number[]
    try {
      const states = await Promise.all(plan.close.map((id) => window.api.autoSend.state(id).catch(() => null)))
      sending = plan.close.filter((_, i) => states[i]?.phase === 'running' || states[i]?.phase === 'paused')
    } finally { setBusy(false) }
    if (sending.length) {
      // Shown inside the menu, so a shortcut opens it too.
      setOpen(true)
      setPending({ layout, closing: plan.close.map(label), sending: sending.map(label) })
      return
    }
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
    <button type="button" className="chip layout-chip" aria-expanded={open} aria-label="布局方案" title="布局方案（Ctrl+Shift+1…9 切换）"
      onClick={() => setOpen((value) => !value)}>
      <LayoutGrid size={13} aria-hidden/><span className="layout-chip-label">{current?.name ?? '布局'}</span>
    </button>
    {open && <div className="layout-popover" role="dialog" aria-label="布局方案">
      <div className="reserve-popover-head"><strong>布局方案</strong><span>切换时关闭方案外的房间，打开缺少的房间</span></div>

      {pending && <div className="layout-confirm" role="alert">
        <p>切换到「{pending.layout.name}」会关闭 {pending.closing.join('、')}。
          其中 <b>{pending.sending.join('、')}</b> 的独轮车正在运行，关闭后会停止。</p>
        <div>
          <button type="button" onClick={() => setPending(undefined)}>取消</button>
          <button type="button" className="primary" disabled={busy} onClick={() => void run(pending.layout)}>继续切换</button>
        </div>
      </div>}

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
                {index < 9 && <kbd>Ctrl+Shift+{index + 1}</kbd>}
              </button>}
            {editing?.id !== layout.id && <div className="layout-tools">
              {deleting === layout.id
                ? <>
                  <button type="button" onClick={() => setDeleting(undefined)}>取消</button>
                  <button type="button" className="payment-danger" onClick={() => { remove(layout.id); setDeleting(undefined) }}>确认删除</button>
                </>
                : <>
                  <button type="button" className="icon-btn" aria-label={`用当前布局覆盖「${layout.name}」`} title="用当前打开的房间覆盖"
                    disabled={!openRooms.length || active} onClick={() => attempt(() => overwrite(layout.id, openRooms, pick(widths, openIds)), `已更新「${layout.name}」`)}>
                    <Save size={14}/></button>
                  <button type="button" className="icon-btn" aria-label={`重命名「${layout.name}」`} title="重命名"
                    onClick={() => setEditing({ id: layout.id, name: layout.name })}><Pencil size={14}/></button>
                  <button type="button" className="icon-btn" aria-label={`删除「${layout.name}」`} title="删除"
                    onClick={() => setDeleting(layout.id)}><Trash2 size={14}/></button>
                </>}
            </div>}
          </li>
        })}
      </ul> : <p className="layout-empty">还没有方案。先打开一组直播间，再在下面保存。</p>}

      <form className="layout-save" onSubmit={(event) => {
        event.preventDefault()
        attempt(() => { const saved = save(name, openRooms, pick(widths, openIds)); setName(''); toast(`已保存「${saved.name}」`, 'ok') })
      }}>
        <input value={name} maxLength={MAX_LAYOUT_NAME} placeholder={openRooms.length ? '新方案名称' : '先打开直播间'} aria-label="新方案名称"
          disabled={!openRooms.length} onChange={(event) => setName(event.target.value)}/>
        <button type="submit" className="primary" disabled={!openRooms.length || !name.trim()}>保存当前布局</button>
      </form>
      <p className="hint">只保存房间和栏宽，在本机。正在进行的预约 SC 不受切换影响。</p>
    </div>}
  </div>
}

function pick(widths: Record<string, number>, ids: readonly number[]): Record<string, number> {
  return Object.fromEntries(ids.filter((id) => widths[id] !== undefined).map((id) => [id, widths[id]]))
}
