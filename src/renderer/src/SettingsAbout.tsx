import type { AppInfo } from '@shared/types'
import { Copy, ExternalLink, FolderOpen } from '@icons'
import { useEffect, useState } from 'react'
import logo from './assets/logo.svg'
import { errorMessage, toast } from './toasts'
import { useTransient } from './useTransient'

/** An internal test build (`bun run package:internal`) is handed to testers before the project is public: it carries no link to the repository. */
const INTERNAL = typeof __INTERNAL_BUILD__ !== 'undefined' && __INTERNAL_BUILD__ === true
// Written so that the address is not in an internal build's files at all; scripts/package-internal.mjs checks that.
const REPOSITORY = INTERNAL ? undefined : 'https://github.com/JonasWooh/Kaleido'
/** Name, license and project page of what the app ships with. */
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

export function SettingsAbout() {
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
    <section>
      <h3>说明</h3>
      <ul className="about-notes">
        <li>非官方工具，与哔哩哔哩无关。使用网页内部接口，B 站调整后部分功能可能失效。</li>
        <li>登录信息、弹幕记录和消费账本只保存在本机。消费和订单以 B 站为准。</li>
        <li>运行中的警告和错误记在数据目录的 logs 文件夹里（最多约 2 MB），不会上传；反馈问题时可以附上。</li>
        <li>暂不支持自动更新；安装包未签名，Windows 可能提示未知发布者。</li>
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
