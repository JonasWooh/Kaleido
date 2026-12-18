import type { QrPollState, UserInfo } from '@shared/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, type ModalHandle } from './Modal'

const POLL_INTERVAL_MS = 1500
/** Polls in a row that got no answer before the dialog stops and says so; a lost poll keeps the code, and its scan. */
const UNREACHABLE_LIMIT = 3
type ShownState = Exclude<QrPollState, 'unreachable'> | 'loading'

const STATE_TEXT: Record<ShownState, string> = {
  loading: '正在获取二维码…',
  waiting: '请使用 B 站手机客户端扫码',
  scanned: '已扫码，请在手机上确认登录',
  expired: '二维码已过期',
  success: '登录成功',
}

interface Props {
  onClose: () => void
  onSuccess: (user: UserInfo) => void
}

export function LoginDialog({ onClose, onSuccess }: Props) {
  const [qrImage, setQrImage] = useState<string>()
  const [state, setState] = useState<ShownState>('loading')
  const [error, setError] = useState<string>()
  // Bumped on refresh so a stale poll loop from the previous QR code stops.
  const generation = useRef(0)
  const modal = useRef<ModalHandle>(null)

  const key = useRef<string>(undefined)
  const cancel = useCallback(() => {
    generation.current++
    if (key.current) void window.api.auth.cancelQr(key.current).catch(() => {})
    key.current = undefined
    return true
  }, [])
  const start = useCallback(async () => {
    cancel()
    const gen = ++generation.current
    setState('loading')
    setError(undefined)
    setQrImage(undefined)
    try {
      const [ticket, { default: QRCode }] = await Promise.all([window.api.auth.startQr(), import('qrcode')])
      if (gen !== generation.current) { void window.api.auth.cancelQr(ticket.key).catch(() => {}); return }
      key.current = ticket.key
      const image = await QRCode.toDataURL(ticket.url, { width: 220, margin: 1 })
      if (gen !== generation.current) return
      setQrImage(image)
      setState('waiting')

      let unreachable = 0
      while (gen === generation.current) {
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
        if (gen !== generation.current) return
        const result = await window.api.auth.pollQr(ticket.key)
        if (gen !== generation.current) return
        if (result.state === 'unreachable') {
          if (++unreachable < UNREACHABLE_LIMIT) continue
          throw new Error(result.message ?? '网络连接失败')
        }
        unreachable = 0
        setState(result.state)
        if (result.state === 'expired') return
        if (result.state === 'success' && result.user) {
          key.current = undefined
          const user = result.user
          // Let the dialog leave with its exit transition before the account switches.
          if (modal.current) modal.current.close(() => onSuccess(user))
          else onSuccess(user)
          return
        }
      }
    } catch (err) {
      if (gen === generation.current) setError(err instanceof Error ? err.message : String(err))
    }
  }, [onSuccess, cancel])

  useEffect(() => {
    void start()
    return () => { cancel() }
  }, [start, cancel])

  return (
    <Modal ref={modal} className="modal" label="扫码登录" canClose={cancel} onClose={onClose}>
        <h2>扫码登录 B 站</h2>
        <div className="qr-box">
          {qrImage ? (
            <img src={qrImage} alt="登录二维码" className={state === 'expired' ? 'qr-expired' : ''} />
          ) : (
            <div className="qr-placeholder" />
          )}
        </div>
        <p className={`qr-state ${error ? 'error' : ''}`}>{error ?? STATE_TEXT[state]}</p>
        <p className="hint">登录信息加密保存在本机。</p>
        <div className="modal-actions">
          {(state === 'expired' || error) && (
            <button type="button" className="primary" onClick={() => void start()}>
              刷新二维码
            </button>
          )}
          <button type="button" onClick={() => { cancel(); modal.current?.close() }}>
            取消
          </button>
        </div>
    </Modal>
  )
}
