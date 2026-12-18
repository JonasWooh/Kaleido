import type { AppInfo, AppSettings, UpdateInfo, UpdateSource } from '@shared/types'
import { Copy, ExternalLink, FolderOpen, RefreshCw } from '@icons'
import { useEffect, useState } from 'react'
import logo from './assets/logo.svg'
import { errorMessage, toast } from './toasts'
import { useTransient } from './useTransient'
import { INTERNAL, REPOSITORY } from './repository'
import { markUpdateSeen, onAutomaticUpdate } from './automaticUpdates'
import { createUpdateDownloads } from './updateDownload'

/** Outlives the settings: a download started here finishes, and is told about, with them closed. */
const downloads = createUpdateDownloads(() => window.api.appWindow, (text, tone, action) => toast(text, tone, { duration: 12_000, ...(action ? { action } : {}) }))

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
interface UpdateSettings { auto: boolean; source: UpdateSource; onSettingsChange: (settings: AppSettings) => void }

function UpdateSection({ repository, auto, source, onSettingsChange }: UpdateSettings & { repository: string }) {
  const [saving, setSaving] = useState(false)
  const [update, setUpdate] = useState<UpdateInfo>()
  const [busy, setBusy] = useState(false)
  const [checkFailure, setFailure] = useState<string>()
  const [download, setDownload] = useState(downloads.state)
  useEffect(() => {
    let alive = true
    // What is already known on this machine: the last check's answer (daily or by hand), and a version that is
    // downloaded or could not start. No request is made for opening this page.
    void window.api.appWindow.checkUpdate(repository, 'cached').then(value => {
      if (alive) setUpdate(current => current ?? value)
    }).catch(() => {})
    const off = onAutomaticUpdate(setUpdate)
    return () => { alive = false; off() }
  }, [repository])
  useEffect(() => { if (update?.latest) markUpdateSeen(update.latest) }, [update?.latest])
  useEffect(() => { setDownload(downloads.state()); return downloads.subscribe(setDownload) }, [])
  const result = download.result
  useEffect(() => {
    if (!result) return
    const { staged, failed } = result
    setUpdate(current => current && { ...current, staged, failed })
  }, [result])
  const progress = download.progress, failure = checkFailure ?? download.failure
  const check = async (): Promise<void> => {
    setBusy(true); setFailure(undefined); downloads.clear()
    try { setUpdate(await window.api.appWindow.checkUpdate(repository, true)) } catch (err) { setFailure(errorMessage(err)) } finally { setBusy(false) }
  }
  const save = async (patch: Pick<AppSettings, 'checkUpdates' | 'updateSource'>): Promise<void> => {
    setSaving(true)
    try { onSettingsChange(await window.api.settings.update(patch)) }
    catch (err) { toast(errorMessage(err)) }
    finally { setSaving(false) }
  }
  const startDownload = (tag: string, total: number): void => { setFailure(undefined); void downloads.start(repository, tag, total) }
  const latest = update?.latest, staged = update?.staged, current = update?.current
  // A newer release than the one already waiting replaces it; the same one is just waiting.
  const offer = latest && latest !== staged ? update?.code : undefined
  return <section className="about-update">
    <h3>版本更新</h3>
    <p role="status">{progress
      ? `正在下载 ${download.version ?? latest}：${megabytes(progress.received)} / ${megabytes(progress.total)}`
      : offer ? <>有新版本 <b>{latest}</b>（当前 {current}），可直接更新，约 {megabytes(offer.size)}。</>
      : staged ? <><b>{staged}</b> 已下载，重启后生效（当前 {current}）。</>
      : latest ? <>有新版本 <b>{latest}</b>（当前 {current}），需前往发布页重新安装。</>
      : update?.checkedAt ? `已是最新版本（${new Date(update.checkedAt).toLocaleString('zh-CN', { hour12: false })} 检查）` : '尚未检查。'}</p>
    {progress && <progress className="about-progress" aria-label="下载进度" max={progress.total} value={progress.received}/>}
    {update?.failed && !progress && update.failed !== staged && <p className="about-pending" role="status">{update.failed} 启动失败，已回退到 {current}。请重试或到发布页下载安装包。</p>}
    {failure && <p className="error" role="alert">{failure}</p>}
    <div className="about-actions">
      {progress ? <button type="button" onClick={() => void window.api.appWindow.cancelUpdate().catch(() => {})}>取消下载</button>
        : offer ? <button type="button" className="primary" disabled={busy || saving} onClick={() => startDownload(offer.tag, offer.size)}>下载并更新</button>
        : staged ? <button type="button" className="primary" onClick={() => void window.api.appWindow.relaunch().catch(err => toast(`重启失败：${errorMessage(err)}`))}>立即重启</button> : null}
      <button type="button" disabled={busy || saving || progress !== undefined} onClick={() => void check()}><RefreshCw size={14} aria-hidden className={busy ? 'spin' : undefined}/>{busy ? '正在检查…' : '检查更新'}</button>
      {latest && update?.url && <a className="about-link" href={update.url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden/>查看发布页</a>}
    </div>
    {/* The mirror holds the Windows releases only: a Mac asks GitHub, so there is nothing to choose. */}
    {!onMac() && <label className="revenue-field">更新源
      <select aria-label="更新源" value={source} disabled={busy || saving || progress !== undefined}
        onChange={event => void save({ updateSource: event.target.value as UpdateSource })}>
        <option value="auto">自动选择</option>
        <option value="github">GitHub</option>
        <option value="cnb">国内镜像 CNB</option>
      </select>
    </label>}
    {!onMac() && source === 'auto' && <p className="hint">同时查询 GitHub 和 CNB，下载中断时自动切换。</p>}
    <label className="settings-toggle"><input type="checkbox" aria-label="自动检查新版本" checked={auto} disabled={saving} onChange={event => void save({ checkUpdates: event.target.checked })}/>每天自动检查一次新版本</label>
    <p className="hint">检查时不携带登录凭证，不自动下载更新包。</p>
  </section>
}

export function SettingsAbout(props: UpdateSettings) {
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
        <p>本地运行的 B 站直播观众工具{info ? ` · 版本 ${info.version}` : ''}{INTERNAL ? ' · 内部测试版' : ''}</p>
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
    {REPOSITORY && <UpdateSection key={props.source} repository={REPOSITORY} {...props}/>}
    <section>
      <h3>说明</h3>
      <ul className="about-notes">
        <li>非官方客户端，使用 B 站网页接口，官方调整后部分功能可能失效</li>
        <li>登录信息、弹幕记录和消费账本只保存在本机；消费和订单以 B 站为准</li>
        <li>运行日志保存在数据目录的 logs 文件夹（上限约 2 MB），仅存本机，反馈问题时可附上</li>
        <li>更新需手动确认后才会下载；{mac ? '安装包未公证，首次打开需在系统设置的「隐私与安全性」选「仍要打开」' : '安装包未签名，Windows 可能提示未知发布者'}</li>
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
