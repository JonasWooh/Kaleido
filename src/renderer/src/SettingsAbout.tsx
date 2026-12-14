import type { AppInfo, UpdateInfo, UpdateProgress } from '@shared/types'
import { Copy, ExternalLink, FolderOpen, RefreshCw } from '@icons'
import { useEffect, useState } from 'react'
import logo from './assets/logo.svg'
import { errorMessage, toast } from './toasts'
import { useTransient } from './useTransient'
import { INTERNAL, REPOSITORY } from './repository'

const THIRD_PARTY: [string, string, string][] = [
  ['Electron', 'MIT', 'https://www.electronjs.org/'],
  ['React', 'MIT', 'https://react.dev/'],
  ['@laplace.live/ws', 'MIT', 'https://github.com/laplace-live/ws'],
  ['mpegts.js', 'Apache-2.0', 'https://github.com/xqq/mpegts.js'],
  ['hls.js', 'Apache-2.0', 'https://github.com/video-dev/hls.js'],
  ['Anime4K WebGPU', 'MIT', 'https://github.com/Anime4KWebBoost/Anime4K-WebGPU'],
  ['AMD FidelityFX CAS', 'MIT', 'https://github.com/GPUOpen-Effects/FidelityFX-CAS'],
  ['Lucide', 'ISC', 'https://lucide.dev/'],
  ['node-qrcode', 'MIT', 'https://github.com/soldair/node-qrcode'],
  ['houbb/sensitive-word-data', 'Apache-2.0', 'https://github.com/houbb/sensitive-word-data'],
  ['konsheng/Sensitive-lexicon', 'MIT', 'https://github.com/konsheng/Sensitive-lexicon'],
]

const megabytes = (bytes: number): string => `${(bytes / 1048576).toFixed(1)} MB`
/** A Mac's packages are made and signed differently, which is what its note below says. */
const onMac = (): boolean => window.api.platform === 'darwin'

/**
 * Whether a newer version is published, and the way to it. Nothing is downloaded unless the user presses the button:
 * a release that only changed the app's own code is fetched here (a few megabytes, checked, used from the next start);
 * any other is a link to the release page. Absent from an internal build, which has no address to ask about.
 */
function UpdateSection({ repository }: { repository: string }) {
  const [auto, setAuto] = useState<boolean>()
  const [update, setUpdate] = useState<UpdateInfo>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [progress, setProgress] = useState<UpdateProgress>()
  useEffect(() => {
    let alive = true
    void window.api.settings.get().then(settings => { if (alive) setAuto(settings.checkUpdates === true) }).catch(() => {})
    // What is already known on this machine: the daily check's last answer if that is switched on, and a version that
    // is downloaded or could not start. No request is made for opening this page.
    void window.api.appWindow.checkUpdate(repository).then(value => { if (alive && (value.attemptedAt || value.checkedAt || value.staged || value.failed)) setUpdate(value) }).catch(() => {})
    return () => { alive = false }
  }, [repository])
  useEffect(() => window.api.appWindow.onUpdateProgress(setProgress), [])
  const check = async (): Promise<void> => {
    setBusy(true); setFailure(undefined)
    try { setUpdate(await window.api.appWindow.checkUpdate(repository, true)) } catch (err) { setFailure(errorMessage(err)) } finally { setBusy(false) }
  }
  const toggle = async (on: boolean): Promise<void> => {
    setAuto(on)
    try { await window.api.settings.update({ checkUpdates: on }) } catch (err) { setAuto(!on); toast(errorMessage(err)) }
  }
  const download = async (tag: string, total: number): Promise<void> => {
    setFailure(undefined); setProgress({ received: 0, total })
    try {
      const { staged, failed } = await window.api.appWindow.downloadUpdate(repository, tag)
      setUpdate(current => current && { ...current, staged, failed })
    } catch (err) { if (errorMessage(err) !== '已取消下载') setFailure(errorMessage(err)) } finally { setProgress(undefined) }
  }
  const latest = update?.latest, staged = update?.staged, current = update?.current
  // A newer release than the one already waiting replaces it; the same one is just waiting.
  const offer = latest && latest !== staged ? update?.code : undefined
  return <section className="about-update">
    <h3>版本更新</h3>
    <p role="status">{progress && latest
      ? `正在下载 ${latest}：${megabytes(progress.received)} / ${megabytes(progress.total)}`
      : offer ? <>有新版本 <b>{latest}</b>（当前 {current}），可直接更新，约 {megabytes(offer.size)}。</>
      : staged ? <><b>{staged}</b> 已下载，重启后生效（当前 {current}）。</>
      : latest ? <>有新版本 <b>{latest}</b>（当前 {current}），需前往发布页重新安装。</>
      : update?.checkedAt ? `已是最新版本（${new Date(update.checkedAt).toLocaleString('zh-CN', { hour12: false })} 检查）` : '还没有检查过。'}</p>
    {progress && <progress className="about-progress" aria-label="下载进度" max={progress.total} value={progress.received}/>}
    {update?.failed && !progress && update.failed !== staged && <p className="about-pending" role="status">{update.failed} 启动失败，已回退到 {current}。请重试或到发布页下载安装包。</p>}
    {update?.attemptedAt && <p role="status">最近一次检查失败。{update.checkedAt ? '上方显示上次成功检查的结果。' : '请检查网络后重试。'}</p>}
    {failure && <p className="error" role="alert">{failure}</p>}
    <div className="about-actions">
      {progress ? <button type="button" onClick={() => void window.api.appWindow.cancelUpdate().catch(() => {})}>取消下载</button>
        : offer ? <button type="button" className="primary" onClick={() => void download(offer.tag, offer.size)}>下载并更新</button>
        : staged ? <button type="button" className="primary" onClick={() => void window.api.appWindow.relaunch().catch(err => toast(`重启失败：${errorMessage(err)}`))}>立即重启</button> : null}
      <button type="button" disabled={busy || progress !== undefined} onClick={() => void check()}><RefreshCw size={14} aria-hidden className={busy ? 'spin' : undefined}/>{busy ? '正在检查…' : '检查更新'}</button>
      {latest && update?.url && <a className="about-link" href={update.url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden/>查看发布页</a>}
    </div>
    <label className="settings-toggle"><input type="checkbox" aria-label="自动检查新版本" checked={auto ?? false} disabled={auto === undefined} onChange={event => void toggle(event.target.checked)}/>每天自动检查一次新版本</label>
    <p className="hint">仅向 GitHub 查询最新版本号，不上传任何个人或设备信息，也不自动下载。</p>
  </section>
}

export function SettingsAbout() {
  const mac = onMac()
  const [info, setInfo] = useState<AppInfo>()
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useTransient<'已复制' | '复制失败'>(1500)
  useEffect(() => { window.api.appWindow.info().then(setInfo).catch(err => setError(errorMessage(err))) }, [])
  const details = info ? [`Kaleido ${info.version}${INTERNAL ? '（内部测试版）' : ''}`, `Electron ${info.electron}`, `Chromium ${info.chrome}`, `Node.js ${info.node}`, `系统 ${info.system}`].join('\n') : ''
  return <div className="settings-about">
    <header className="about-head">
      <img className="about-mark" src={logo} alt="" draggable={false}/>
      <div>
        <h3>Kaleido</h3>
        <p>本地运行的哔哩哔哩直播观众工具{info ? ` · 版本 ${info.version}` : ''}{INTERNAL ? ' · 内部测试版' : ''}</p>
      </div>
    </header>
    {error && <p className="error" role="alert">{error}</p>}
    {info && <dl className="about-facts">
      <div><dt>Electron</dt><dd>{info.electron}</dd></div>
      <div><dt>Chromium</dt><dd>{info.chrome}</dd></div>
      <div><dt>Node.js</dt><dd>{info.node}</dd></div>
      <div><dt>系统</dt><dd>{info.system}</dd></div>
      <div><dt>数据目录</dt><dd className="about-path" title={info.dataPath}>{info.dataPath}</dd></div>
    </dl>}
    <div className="about-actions">
      <button type="button" disabled={!info} onClick={() => void window.api.clipboard.copy(details).then(() => setCopied('已复制')).catch(() => setCopied('复制失败', true))}><Copy size={14} aria-hidden/>{copied ?? '复制版本信息'}</button>
      <button type="button" disabled={!info} onClick={() => void window.api.appWindow.openDataFolder().catch(err => toast(`打开数据目录失败：${errorMessage(err)}`))}><FolderOpen size={14} aria-hidden/>打开数据目录</button>
      {REPOSITORY && <a className="about-link" href={REPOSITORY} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden/>项目主页</a>}
    </div>
    {REPOSITORY && <UpdateSection repository={REPOSITORY}/>}
    <section>
      <h3>说明</h3>
      <ul className="about-notes">
        <li>非官方客户端，使用 B 站网页接口，官方调整后部分功能可能失效。</li>
        <li>登录信息、弹幕记录和消费账本只保存在本机。消费和订单以 B 站为准。</li>
        <li>运行日志保存在数据目录的 logs 文件夹（上限约 2 MB），仅存本机，反馈问题时可附上。</li>
        <li>更新需手动确认后才会下载。{mac ? '安装包未公证，首次打开需在「系统设置 → 隐私与安全性」选「仍要打开」。' : '安装包未签名，Windows 可能提示未知发布者。'}</li>
      </ul>
    </section>
    <section>
      <h3>开源组件</h3>
      <ul className="about-licenses">
        {THIRD_PARTY.map(([name, license, url]) => <li key={name}><a href={url} target="_blank" rel="noreferrer">{name}</a><span>{license}</span></li>)}
      </ul>
    </section>
  </div>
}
