// Lists every piece of Chinese text the source can put in front of the user (collected by scripts/ui-text-rows.mjs).
// Writes docs/ui-text.md, grouped by the part of the app and by file; the file is generated on demand and not kept in git.
//   bun scripts/ui-text.mjs [--json <file>]
import { writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { AREAS, areaOf, collect, LIMITS } from './ui-text-rows.mjs'

// UI_TEXT_ROOT: another checkout of the source (an older commit, to compare wording with).
const ROOT = process.env.UI_TEXT_ROOT ?? join(import.meta.dirname, '..')
const OUT = join(ROOT, 'docs', 'ui-text.md')
const { files, missed } = collect(ROOT)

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

const tally = LIMITS.map(([name, limit]) => ({ name, limit, all: files.reduce((sum, file) => sum + file.rows.filter(row => row.kind === name).length, 0), over: files.reduce((sum, file) => sum + file.rows.filter(row => row.kind === name && row.over).length, 0) }))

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
