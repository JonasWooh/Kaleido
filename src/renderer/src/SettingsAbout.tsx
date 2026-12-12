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
/** A Mac reads the manifest a release publishes for Macs (update-check.ts), and its packages are made and signed differently. */
const onMac = (): boolean => window.api.platform === 'darwin'

/**
 * Whether a newer version is published, and the way to it. Nothing is downloaded unless the user presses the button:
 * a release that only changed the app's own code is fetched here (a few megabytes, checked, used from the next start);
 * any other is a link to the release page. Absent from an internal build, which has no address to ask about.
 */
function UpdateSection({ repository }: { repository: string }) {
  const mac = onMac()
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
      : offer ? <>有新版本 <b>{latest}</b>（当前 {current}）。可以直接在这里更新，下载约 {megabytes(offer.size)}。</>
      : staged ? <><b>{staged}</b> 已下载，重启后生效（当前 {current}）。</>
      : latest ? <>有新版本 <b>{latest}</b>（当前 {current}）。{mac ? '这个版本不能在这台 Mac 上直接更新：它的发布里没有给 Mac 的更新清单，或者改动了底层组件。Mac 版需要用新的源码重新构建。' : '这个版本需要重新下载安装。'}</>
      : update?.checkedAt ? `已是最新版本（${new Date(update.checkedAt).toLocaleString('zh-CN', { hour12: false })} 检查）` : '还没有检查过。'}</p>
    {progress && <progress className="about-progress" aria-label="下载进度" max={progress.total} value={progress.received}/>}
    {update?.failed && !progress && update.failed !== staged && <p className="about-pending" role="status">{update.failed} 没能启动，已自动回到 {current}。可以重新下载再试一次，或到发布页下载完整安装包。</p>}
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
    <p className="hint">默认关闭，关闭时只在你点「检查更新」时查询。检查时向 GitHub 查询这个项目最新发布的版本，不带登录信息，也不带任何能认出你或这台电脑的内容。检查不会下载任何东西：只改了应用自身代码的版本，可以点「下载并更新」在这里更新，校验签名后在下次启动时生效，启动不了会自动退回原来的版本；改动了底层组件的版本，需要到发布页重新下载安装。{mac && 'Mac 只接受发布里专门给 Mac 签名的更新清单，只为 Windows 发布的版本在这里只显示链接。'}</p>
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
        <li>非官方工具，与哔哩哔哩无关。使用网页内部接口，B 站调整后部分功能可能失效。</li>
        <li>登录信息、弹幕记录和消费账本只保存在本机。消费和订单以 B 站为准。</li>
        <li>运行中的警告和错误记在数据目录的 logs 文件夹里（最多约 2 MB），不会上传；反馈问题时可以附上。</li>
        <li>不会自己下载或安装更新，新版本要你点了才下载（见上面的「版本更新」）；{mac ? 'Mac 测试包是本机临时签名，没有经过 Apple 公证，第一次打开可能要到「系统设置 → 隐私与安全性」里选「仍要打开」。' : '安装包未签名，Windows 可能提示未知发布者。'}</li>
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
