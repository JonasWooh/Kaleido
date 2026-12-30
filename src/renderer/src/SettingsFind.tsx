import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { SettingsSection } from './SettingsDialog'
import { roomGuide } from './onboarding'
import { onMac } from './mediaKeys'

// Only the chosen section is mounted. Use its actual heading as the scroll target, plus familiar search terms.
type Entry = [section: SettingsSection, heading: string, terms: string | readonly string[]]
const entries: Entry[] = [
  ['appearance', '主题', '深色 浅色 暗色 夜间 跟随系统'],
  ['appearance', '浅色配色', '颜色 配色方案'],
  ['appearance', '我的气泡', '自己的弹幕 背景 颜色'],
  ['chat', '发送历史', '发过的内容 历史条数'],
  ['chat', '阅读', '弹幕字号 字体大小 紧凑 消息时间 时间戳'],
  ['chat', '弹幕', '合并重复弹幕 表情 进场和关注提示'],
  ['chat', '礼物', '礼物显示方式 金额 免费 停留时间 飘屏'],
  ['chat', '付款功能', '允许赠送礼物 送礼 确认订单 核对订单 大额付款 输入金额 SC'],
  ['filters', '屏蔽', '屏蔽抽奖弹幕 屏蔽关键词 过滤 黑名单 用户 UID'],
  ['filters', '高亮', '提醒 关键词 用户 提及 @ UID'],
  ['player', '启动', '重启后恢复打开的画面 播放模式 同时播放上限'],
  ['player', '监控室', '一大多小 静音小格 起播 节省流量 画质 清晰度 超清 带宽'],
  ['player', '录像', '录制 录播 录屏 目录 保存位置 文件夹 画质 分段 自动录像'],
  ['reminders', '开播提醒', '开播通知 轮询 间隔 提醒位置'],
  ['reminders', '动态提醒', '收藏 关注 通知 轮询 间隔 视频 图文'],
  ['reminders', '抽奖', '抽奖图标 弹窗 天选'],
  ['storage', '磁盘占用', '存储 空间 清理'],
  ['storage', '本地记录', '弹幕记录 保存收到的消息 间隔 保留天数 删除 历史记录'],
  ['storage', '实时消息缓存', '内存 实时缓存条数 消息上限'],
  ['transfer', '', '导入 导出 备份 迁移'],
  ['guide', '', '引导 帮助 教程'],
  ['shortcuts', '', '键盘 热键 查找弹幕 重新打开 全局静音与恢复 全部静音 恢复收听'],
  ['about', '', '版本 更新 下载源 检查更新 许可证'],
]
if (onMac()) entries.push(['player', '音频设备', '耳机 音频输出 系统暂停键'])
if (/Windows/.test(navigator.userAgent)) entries.push(['player', '流畅度', '后台 不在前台时保持全速 掉帧'])

// Keep the descriptions in the same place as the guide. Actual settings
// come first, followed by the matching instructions for in-room actions.
for (const topic of roomGuide(window.api.platform)) entries.push(['guide', topic.title, topic.points])

export function SettingsFind({ sections, label, select, busy }: {
  sections: { id: SettingsSection; label: string }[]; label: string; select: (id: SettingsSection) => void; busy: boolean
}) {
  const [text, setText] = useState(''), [index, setIndex] = useState(0)
  const pending = useRef<Entry>(undefined), input = useRef<HTMLInputElement>(null), list = useId()
  const terms = text.trim().toLowerCase().split(/\s+/)
  const matches = text.trim() ? entries.filter(([id, title, keywords]) => {
    const words = (typeof keywords === 'string'
      ? sections.find(s => s.id === id)!.label + ' ' + title + ' ' + keywords
      : title + ' ' + keywords.join(' ')).toLowerCase()
    return terms.every(term => words.includes(term))
  }) : []
  const choose = (entry: Entry) => {
    pending.current = entry
    select(entry[0]); setText(''); setIndex(0)
  }
  useLayoutEffect(() => {
    if (text) {
      document.getElementById(list + index)?.scrollIntoView({ block: 'nearest' })
      return
    }
    const entry = pending.current, panel = input.current?.closest('.settings-content')
    if (!entry || !panel) return
    pending.current = undefined
    const target = [...panel.querySelectorAll<HTMLElement>('h4, .guide-list dt')].find(h => h.textContent === entry[1]) ?? panel.querySelector<HTMLElement>('.settings-title')
    if (!target) return
    target.tabIndex = -1; target.focus({ preventScroll: true })
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (entry[1]) target.scrollIntoView({ block: 'start', behavior: reduced ? 'instant' : 'smooth' })
    else panel.querySelector('.settings-body')?.scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' })
    if (!reduced) target.animate([{ color: 'var(--accent)' }, { color: 'var(--accent)', offset: 0.6 }, {}], { duration: 900 })
  }, [text, index, list, label])
  return <div className="settings-heading">
    <h3 className="settings-title">{label}</h3>
    <input ref={input} disabled={busy} role="combobox" aria-label="查找设置" aria-description="也可输入功能名查找操作方法" placeholder="搜索设置或功能" aria-expanded={!!text.trim()}
      aria-controls={text.trim() ? list : undefined} aria-activedescendant={matches[index] ? list + index : undefined}
      value={text} onChange={e => { setText(e.target.value); setIndex(0) }} onBlur={() => { setText(''); setIndex(0) }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || !text) return
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setText(''); setIndex(0) }
        if (!matches.length) return
        if (e.key === 'Enter') { e.preventDefault(); choose(matches[index]) }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault(); setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
        }
      }}/>
    {text.trim() && <div className="settings-matches" id={list} role="listbox" aria-label="设置搜索结果" onMouseDown={e => e.preventDefault()}>
      {matches.map((entry, i) => {
        const name = sections.find(s => s.id === entry[0])!.label
        const points = entry[2]
        const example = typeof points !== 'string' && points.find(point => terms.some(term => point.toLowerCase().includes(term)))
        return <button type="button" tabIndex={-1} role="option" key={entry[0] + entry[1]} id={list + i} aria-selected={i === index} onClick={() => choose(entry)}>
          <span>{entry[1] || name}{example && <small>{example}</small>}</span>{entry[1] && <small>{name}</small>}
        </button>
      })}
      {!matches.length && <p role="status">没有找到相关设置或功能</p>}
    </div>}
  </div>
}
