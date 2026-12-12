// Lists every piece of Chinese text the source can put in front of the user: string literals, template strings and JSX
// text (comments are not text). Writes docs/ui-text.md, grouped by the part of the app and by file.
//   bun scripts/ui-text.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, basename } from 'node:path'
import { parse } from '@babel/parser'

// UI_TEXT_ROOT: another checkout of the source (an older commit, to compare wording with).
const ROOT = process.env.UI_TEXT_ROOT ?? join(import.meta.dirname, '..')
const OUT = join(ROOT, 'docs', 'ui-text.md')
const CJK = /[㐀-鿿]/
const INLINE_TAGS = new Set(['b', 'strong', 'em', 'i', 'span', 'a', 'code', 'kbd', 'small', 'mark', 'u', 'br', 'wbr', 'sub', 'sup'])
const MATCH_CALLS = new Set(['includes', 'startsWith', 'endsWith', 'indexOf', 'match', 'test', 'search', 'split', 'replace', 'replaceAll'])
const SKIP_KEYS = new Set(['loc', 'leadingComments', 'trailingComments', 'innerComments', 'extra', 'errors', 'comments', 'tokens'])

/** Renderer files by the part of the app the user would name. First match wins; main and shared are parts of their own. */
const AREAS = [
  ['首次引导、登录与应用外壳', /^(App|OnboardingTour|onboarding|LoginDialog|FollowEgg|toasts|shortcuts|EntryHint|main|mount|errorText|Modal|PopMenu|FloatingPanel|AudienceChip|UserCardDialog|ImageViewer|index)\./],
  ['设置', /^(Settings\w*|PaymentSetting|RecorderSettings|StorageUsage|RiskDictionaryEditor|preferencesTransfer)\./],
  ['直播画面与播放器', /^(Player\w*|LivePlayer|Playback\w*|playback\w*|Enhancement\w*|enhancement\w*|frameInterpolation|interpolationPolicy|videoEnhancement|ListenButton|PictureDanmaku|DomPlayers|RoomPlayer|roomPlayerLoader|player\w*|streamRetry|roundPlayback)\./],
  ['录像', /^(RecordVideoButton|recorder)\./],
  ['置顶弹幕窗与小窗', /^(Overlay\w*|overlay\w*|Popout\w*|popout\w*)\./],
  ['监控室、聚焦与布局', /^(MonitorWall|wall\w*|Focus\w*|LayoutMenu|layouts|RoomStrip)\./],
  ['打开直播间与直播列表', /^(JoinForm|LiveDirectory|LiveDiscovery|useLiveMonitor|useRooms|favorites|roomMenu)\./],
  ['动态与评论', /^(Dynamic\w*|useDynamics|Reply\w*|reply\w*|Community\w*)\./],
  ['礼物、SC、预约与账本', /^(Revenue\w*|revenue\w*|Ledger\w*|useLedger|ScReservation\w*|scReservations|Reservation\w*|DanmakuReservation|SuperChat\w*|superChats|Gift\w*|gift\w*|payment\w*|Lottery\w*|SessionRank\w*)\./],
  ['独轮车（自动发送）', /^(AutoSend\w*)\./],
  ['本地记录', /^(History\w*|historyMarks)\./],
  ['弹幕栏与输入区', /^(Room\w*|room\w*|Chat\w*|Message\w*|Danmaku\w*|Emoticon\w*|Badges|quickPhrases|sentHistory|sendCooldown|sendEcho|highlightAlerts|compactCount|useRoomTimeline|usePlayerTransfer)\./],
]

function areaOf(path) {
  if (path.startsWith('src/main/')) return '主进程：接口报错、系统对话框与后台任务'
  if (path.startsWith('src/shared/')) return '共用：默认值、校验与名称'
  if (path.endsWith('.css')) return '样式表里的文字'
  const name = basename(path)
  for (const [area, pattern] of AREAS) if (pattern.test(name)) return area
  return '其他界面'
}

function filesUnder(dir) {
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { if (entry.name !== 'risk-data') found.push(...filesUnder(full)) } // the downloaded word lists
    else if (/\.(ts|tsx|css|html)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) found.push(full)
  }
  return found
}

const squash = text => text.replace(/\s+/g, ' ').trim()

const missed = []

function fromScript(source, isTsx, path) {
  const ast = parse(source, { sourceType: 'module', errorRecovery: true, plugins: isTsx ? ['typescript', 'jsx'] : ['typescript'] })
  const rows = [], consumed = new Set(), covered = new Set()
  const src = node => source.slice(node.start, node.end)
  const cover = node => { for (let line = node.loc.start.line; line <= node.loc.end.line; line++) covered.add(line) }
  const tagName = el => el.type === 'JSXFragment' ? '' : src(el.openingElement.name)

  /** One line for an element's direct children: text as it is, short expressions as written, block children as a mark. */
  function renderChildren(el) {
    let out = ''
    for (const child of el.children) {
      if (child.type === 'JSXText') { out += child.value.replace(/\s+/g, ' '); consumed.add(child); cover(child) }
      else if (child.type === 'JSXExpressionContainer') {
        if (child.expression.type === 'JSXEmptyExpression') continue
        const text = squash(src(child))
        if (text.length <= 140) { out += text; consumed.add(child); cover(child) } else out += '{…}'
      } else if (child.type === 'JSXElement' && INLINE_TAGS.has(tagName(child))) {
        const name = tagName(child)
        out += child.children.length ? `<${name}>${renderChildren(child)}</${name}>` : `<${name}/>`
      } else if (child.type === 'JSXElement') {
        // An icon or another component with nothing inside says nothing; a field or a block with its own row leaves a mark.
        const name = tagName(child)
        if (child.children.length || /^[a-z]/.test(name)) out += `[${name}]`
      } else out += '[…]'
    }
    return out
  }

  const keyName = prop => prop.key.type === 'Identifier' ? prop.key.name : prop.key.type === 'StringLiteral' ? prop.key.value : squash(src(prop.key))

  function where(node, parents) {
    let child = node
    for (let i = parents.length - 1; i >= 0; i--) {
      const p = parents[i]
      switch (p.type) {
        case 'JSXAttribute': return { place: `属性 ${src(p.name)}` }
        case 'JSXElement': return { place: `<${tagName(p)}>` }
        case 'JSXFragment': return { place: '<>' }
        case 'ObjectProperty':
          if (p.key === child && !p.computed) return { place: '对象的键', indirect: true }
          if (p.value === child) return { place: keyName(p) }
          break
        case 'CallExpression': case 'OptionalCallExpression': case 'NewExpression':
          if (p.arguments.includes(child)) {
            const callee = p.callee
            const method = (callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') && callee.property.type === 'Identifier' ? callee.property.name : ''
            if (MATCH_CALLS.has(method)) return { place: `.${method}() 比较`, indirect: true }
            const text = squash(src(callee))
            return { place: `${p.type === 'NewExpression' ? 'new ' : ''}${text.length > 44 ? `…${text.slice(-40)}` : text}()` }
          }
          break
        case 'BinaryExpression':
          if (['==', '===', '!=', '!=='].includes(p.operator)) return { place: '比较', indirect: true }
          break
        case 'SwitchCase': if (p.test === child) return { place: 'case 比较', indirect: true }; break
        case 'TSLiteralType': case 'TSEnumMember': return { place: '类型', indirect: true }
        case 'VariableDeclarator': return { place: p.id.type === 'Identifier' ? p.id.name : squash(src(p.id)).slice(0, 40) }
        case 'AssignmentExpression': if (p.right === child) return { place: squash(src(p.left)).slice(0, 40) }; break
        case 'AssignmentPattern': return { place: `${squash(src(p.left)).slice(0, 30)} 的默认值` }
        case 'ClassProperty': return { place: keyName(p) }
        case 'ReturnStatement': return { place: '返回值' }
        case 'ThrowStatement': return { place: '抛出' }
        case 'ArrowFunctionExpression': if (p.body === child) return { place: '返回值' }; break
      }
      child = p
    }
    return { place: '' }
  }

  function owner(parents) {
    for (let i = 0; i < parents.length; i++) {
      const p = parents[i]
      if ((p.type === 'FunctionDeclaration' || p.type === 'ClassDeclaration') && p.id) return p.id.name
      if (p.type === 'VariableDeclarator' && p.id.type === 'Identifier') return p.id.name
    }
    return ''
  }

  function add(node, parents, text, kind) {
    const { place, indirect } = kind === 'jsx' ? { place: node.type === 'JSXFragment' ? '<>' : `<${tagName(node)}>` } : where(node, parents)
    const top = owner(parents)
    if (kind !== 'jsx') cover(node)
    rows.push({ line: node.loc.start.line, place: [top, place].filter((part, at, all) => part && all.indexOf(part) === at).join(' › '), text, indirect: !!indirect })
  }

  function visit(node, parents) {
    if (consumed.has(node)) return
    switch (node.type) {
      case 'ImportDeclaration': return
      case 'JSXElement': case 'JSXFragment':
        if (node.children.some(child => child.type === 'JSXText' && !consumed.has(child) && CJK.test(child.value))) add(node, parents, squash(renderChildren(node)), 'jsx')
        break
      case 'JSXText':
        if (CJK.test(node.value)) add(node, parents, squash(node.value))
        return
      case 'StringLiteral':
        if (CJK.test(node.value)) add(node, parents, node.value)
        return
      case 'TemplateLiteral':
        if (node.quasis.some(quasi => CJK.test(quasi.value.raw))) { add(node, parents, src(node).slice(1, -1)); return }
        break
      case 'RegExpLiteral':
        if (CJK.test(node.pattern)) { cover(node); rows.push({ line: node.loc.start.line, place: [owner(parents), '正则比较'].filter(Boolean).join(' › '), text: src(node), indirect: true }) }
        return
      case 'ArrayExpression': {
        // A word list (risk words, function words) is data, not wording: one row, not hundreds.
        const items = node.elements
        if (items.length >= 12 && items.every(item => item?.type === 'StringLiteral' && item.value.length <= 8) && items.some(item => CJK.test(item.value))) {
          const { place } = where(node, parents)
          cover(node)
          rows.push({ line: node.loc.start.line, place: [owner(parents), place].filter((part, at, all) => part && all.indexOf(part) === at).join(' › '), text: `（词表，${items.length} 项）${items.slice(0, 10).map(item => item.value).join('、')}…`, indirect: true })
          return
        }
        break
      }
    }
    parents.push(node)
    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key)) continue
      const value = node[key]
      if (Array.isArray(value)) { for (const item of value) if (item && typeof item.type === 'string') visit(item, parents) }
      else if (value && typeof value.type === 'string') visit(value, parents)
    }
    parents.pop()
  }
  visit(ast.program, [])
  // Every line with Chinese outside a comment must have ended up in a row; one that did not is a gap in this script.
  let bare = source
  for (const comment of ast.comments) bare = bare.slice(0, comment.start) + source.slice(comment.start, comment.end).replace(/[^\n]/g, ' ') + bare.slice(comment.end)
  bare.split('\n').forEach((line, at) => { if (CJK.test(line) && !covered.has(at + 1)) missed.push(`${path}:${at + 1}: ${line.trim().slice(0, 160)}`) })
  return rows.sort((a, b) => a.line - b.line)
}

/** Blank out comments but keep every line break, so line numbers still point at the file. */
const blank = (source, pattern) => source.replace(pattern, match => match.replace(/[^\n]/g, ' '))

function fromCss(source) {
  const rows = []
  blank(source, /\/\*[\s\S]*?\*\//g).split('\n').forEach((line, at) => {
    if (!CJK.test(line)) return
    const shown = /content\s*:/.test(line)
    rows.push({ line: at + 1, place: shown ? 'content（直接显示）' : '选择器（按界面文字找元素）', text: squash(line), indirect: !shown })
  })
  return rows
}

function fromHtml(source) {
  const rows = []
  blank(source, /<!--[\s\S]*?-->/g).split('\n').forEach((line, at) => { if (CJK.test(line)) rows.push({ line: at + 1, place: '页面', text: squash(line), indirect: false }) })
  return rows
}

const files = filesUnder(join(ROOT, 'src')).map(full => {
  const path = relative(ROOT, full).replaceAll('\\', '/')
  const source = readFileSync(full, 'utf8')
  const rows = path.endsWith('.css') ? fromCss(source) : path.endsWith('.html') ? fromHtml(source) : fromScript(source, path.endsWith('.tsx'), path)
  return { path, rows }
}).filter(file => file.rows.length)

const order = [...AREAS.map(([area]) => area), '其他界面', '样式表里的文字', '共用：默认值、校验与名称', '主进程：接口报错、系统对话框与后台任务']
const byArea = new Map(order.map(area => [area, []]))
for (const file of files) byArea.get(areaOf(file.path)).push(file)

const code = text => {
  const body = text.replace(/\r?\n/g, ' ⏎ ').replaceAll('|', '\\|')
  const fence = body.includes('`') ? '``' : '`'
  return `${fence}${fence.length > 1 ? ' ' : ''}${body}${fence.length > 1 ? ' ' : ''}${fence}`
}
const count = list => list.reduce((sum, file) => sum + file.rows.length, 0)
const total = count(files), indirect = files.reduce((sum, file) => sum + file.rows.filter(row => row.indirect).length, 0)

/** The limits of docs/ui-text-style.md, by where a text appears. First match wins; a text of no listed kind has none. */
const LIMITS = [
  ['首次引导每步', 40, /TOUR_STEPS › body$/],
  ['使用说明每条', 24, /ROOM_GUIDE › points$/],
  ['悬停提示', 16, /属性 title$/],
  ['提示条', 20, /(toast|setNotice|setHint)\(\)$/],
  ['报错', 30, /Error\(\)$|抛出$/],
  ['设置和面板里的说明', 30, /<(p|small)>$/],
  ['按钮、菜单项', 8, /<(button|option)>$|› label$/],
]
/** What the user reads: a filled-in value counts as two characters, a control or an icon in the middle as none. */
function readLength(text) {
  let shown = '', depth = 0
  for (const char of text.replaceAll('${', '{')) {
    if (char === '{') { if (!depth) shown += '□□'; depth++ }
    else if (char === '}') depth = Math.max(0, depth - 1)
    else if (!depth) shown += char
  }
  return [...shown.replace(/\[[a-z]+\]|<\/?[a-z]+\/?>/g, '')].length
}
const tally = LIMITS.map(([name, limit]) => ({ name, limit, all: 0, over: 0 }))
for (const file of files) for (const row of file.rows) {
  if (row.indirect) continue
  const kind = LIMITS.findIndex(([, , pattern]) => pattern.test(row.place))
  if (kind < 0) continue
  const length = readLength(row.text)
  tally[kind].all++
  if (length > LIMITS[kind][1]) { tally[kind].over++; row.over = `${length} / ${LIMITS[kind][1]}` }
}

const out = [
  '# 界面文字清单',
  '',
  `由 \`bun scripts/ui-text.mjs\` 从 \`src/\` 生成，改完文字后重新运行即可更新。共 ${total} 条，来自 ${files.length} 个文件；其中 ${indirect} 条标了 ⚙，是代码拿来比较、当键或当词表用的，不是直接写给用户看的句子。`,
  '',
  '读法：',
  '',
  '- 「位置」是这段文字在代码里的用途：`属性 title` 是鼠标悬停提示，`属性 aria-label` 是图标按钮的名称（读屏和悬停时出现），`属性 placeholder` 是输入框里的灰字，`<button>` `<p>` 这类是标签里的正文，`new Error()` 和「抛出」是报错，其余是变量或字段的名字。',
  '- 文字里的 `${…}` 和 `{…}` 是运行时填进去的内容（数字、名字、另一段文字），改写时要留着。`[input]` `[select]` `[button]` 这类方括号是夹在这句话里的控件或另一块内容，它自己的文字另有一行。`⏎` 是换行。',
  '- 只收含中文的文字。纯英文或纯符号的（如 `SC`、`Esc`、`×`）不在这里。',
  '- 注释、测试和 `docs/` 里的文档不在这里。',
  '',
  '## 超出字数上限的',
  '',
  '上限见 [ui-text-style.md](ui-text-style.md)。下面各表「超出」一栏写着「实际字数 / 上限」的就是这些；付款、隐私和删了找不回的说明可以超。字数是估的：填进去的内容按两个字算。',
  '',
  '| 位置 | 上限 | 共 | 超出 |',
  '| --- | ---: | ---: | ---: |',
  ...tally.map(kind => `| ${kind.name} | ${kind.limit} | ${kind.all} | ${kind.over} |`),
  '',
  '## 目录',
  '',
  ...order.filter(area => byArea.get(area).length).map(area => `- ${area}：${count(byArea.get(area))} 条，${byArea.get(area).length} 个文件`),
  '',
]
for (const area of order) {
  const list = byArea.get(area).sort((a, b) => a.path.localeCompare(b.path))
  if (!list.length) continue
  out.push(`## ${area}`, '')
  for (const file of list) {
    out.push(`### [${file.path.replace(/^src\/(renderer\/src\/)?/, '')}](../${file.path})（${file.rows.length}）`, '', '| 行 | 位置 | 文字 | 超出 |', '| ---: | --- | --- | ---: |')
    for (const row of file.rows) out.push(`| ${row.line} | ${row.indirect ? '⚙ ' : ''}${row.place ? code(row.place) : ''} | ${code(row.text)} | ${row.over ?? ''} |`)
    out.push('')
  }
}
writeFileSync(OUT, out.join('\n'))
// `--json <file>`: the same rows as data, for the sheet the wording is reviewed in (scripts/ui-text-sheet.mjs).
const json = process.argv.indexOf('--json')
if (json > 0) {
  const rows = []
  for (const area of order) for (const file of byArea.get(area)) {
    const seen = new Map()
    for (const row of file.rows) {
      const nth = (seen.get(row.line) ?? 0) + 1
      seen.set(row.line, nth)
      rows.push({ id: `${file.path.replace(/^src\/(renderer\/src\/)?/, '')}#${row.line}.${nth}`, area, file: file.path, line: row.line, place: row.place, text: row.text, indirect: row.indirect, over: row.over ?? '' })
    }
  }
  writeFileSync(process.argv[json + 1], JSON.stringify(rows, null, 1))
}
console.log(`${total} 条（⚙ ${indirect}），${files.length} 个文件 → ${relative(ROOT, OUT)}`)
if (missed.length) { console.log(`没有收进清单的中文行 ${missed.length} 处：`); for (const line of missed) console.log(`  ${line}`); process.exitCode = 1 }
console.log('超出字数上限：' + tally.map(kind => `${kind.name} ${kind.over}/${kind.all}`).join('，'))
for (const area of order) if (byArea.get(area).length) console.log(`  ${String(count(byArea.get(area))).padStart(5)}  ${area}`)
