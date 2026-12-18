// Builds docs/ui-text-review.xlsx: every piece of interface text with where it is, what its control or message does,
// and an empty column for the new wording. The texts come from scripts/ui-text.mjs; the notes on place and function
// were written by reading the code and are kept in scripts/ui-text-notes.json (keyed by the text's file and words, so
// they survive a line moving).
//   bun scripts/ui-text-sheet.mjs [--overwrite]
//   bun scripts/ui-text-sheet.mjs --notes    lists rows without a note and notes whose text is gone, writes nothing
//   bun scripts/ui-text-sheet.mjs --prune    moves the notes of reworded texts and drops the rest of the stale ones
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { deflateRawSync } from 'node:zlib'

const ROOT = join(import.meta.dirname, '..')
const OUT = join(ROOT, 'docs', 'ui-text-review.xlsx')

const scratch = mkdtempSync(join(tmpdir(), 'ui-text-'))
const made = Bun.spawnSync(['bun', join(ROOT, 'scripts', 'ui-text.mjs'), '--json', join(scratch, 'rows.json')], { cwd: ROOT })
if (made.exitCode !== 0) throw new Error(`scripts/ui-text.mjs failed:\n${made.stdout}${made.stderr}`)
const rows = JSON.parse(readFileSync(join(scratch, 'rows.json'), 'utf8'))
rmSync(scratch, { recursive: true, force: true })

// The same words in the same place of a file more than once are told apart by their order.
const NOTES = join(ROOT, 'scripts', 'ui-text-notes.json')
const notes = JSON.parse(readFileSync(NOTES, 'utf8'))
const nth = new Map()
for (const row of rows) {
  const base = `${row.file}\u0001${row.place}\u0001${row.text}`, at = nth.get(base) ?? 0
  nth.set(base, at + 1)
  row.key = `${base}\u0001${at}`
}
// A note is keyed by the words, so rewording a text leaves its note behind. `--prune` moves the notes to the new words
// when a file and place has as many stale notes as rows without a note (a group of list items reworded together), pairing
// them in order, then drops the rest. Each move is printed so a wrong pairing can be put right by hand.
const used = new Set(rows.map(row => row.key))
const staleKeys = () => Object.keys(notes).filter(key => !used.has(key))
const placeOf = key => key.split('\u0001').slice(0, 2).join('\u0001')
if (process.argv.includes('--prune')) {
  const unnoted = new Map()
  for (const row of rows.filter(row => !notes[row.key]).sort((a, b) => a.line - b.line)) {
    const place = `${row.file}\u0001${row.place}`
    unnoted.set(place, [...(unnoted.get(place) ?? []), row])
  }
  const stale = new Map()
  for (const key of staleKeys()) stale.set(placeOf(key), [...(stale.get(placeOf(key)) ?? []), key])
  let moved = 0
  for (const [place, old] of stale) {
    const fresh = unnoted.get(place) ?? []
    if (old.length !== fresh.length) continue
    old.forEach((key, i) => {
      notes[fresh[i].key] = notes[key]
      delete notes[key]
      moved++
      console.log(`  换键  ${fresh[i].file}:${fresh[i].line}  ${key.split('\u0001')[2].slice(0, 30)} → ${fresh[i].text.slice(0, 30)}`)
    })
  }
  const dropped = staleKeys()
  for (const key of dropped) delete notes[key]
  writeFileSync(NOTES, JSON.stringify(notes, null, 1))
  console.log(`scripts/ui-text-notes.json：${moved} 条注释随改写的文字换了键，删除 ${dropped.length} 条找不到文字的注释`)
}
let missing = 0
for (const row of rows) {
  row.note = notes[row.key]
  if (!row.note) missing++
}
const stale = staleKeys()
if (process.argv.includes('--notes') || process.argv.includes('--prune')) {
  console.log(`${rows.length} 行；${missing} 行没有注释，${stale.length} 条注释找不到文字${stale.length ? '（--prune 清理）' : ''}`)
  for (const row of rows.filter(row => !row.note)) console.log(`  缺注释  ${row.file}:${row.line}  ${row.text.slice(0, 40)}`)
  for (const key of stale) console.log(`  过期    ${key.split('\u0001').slice(0, 3).join(' | ').slice(0, 120)}`)
  process.exit(0)
}
// What never reaches the screen goes last, out of the way of what is to be reworded.
const hidden = row => row.note?.kind === '内部用'
rows.sort((a, b) => hidden(a) - hidden(b))

// ---- the workbook ----
const xml = text => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const column = index => String.fromCharCode(65 + index)
const cell = (at, row, value, style) => value === '' || value === undefined
  ? `<c r="${column(at)}${row}" s="${style}"/>`
  : `<c r="${column(at)}${row}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`
const BODY = 0, HEAD = 1, FILL = 2, QUIET = 3, STRONG = 4

const COLUMNS = [
  ['文字', 46, STRONG], ['位置', 26, BODY], ['功能说明', 44, BODY], ['修改后（填这一列）', 46, FILL],
  ['功能区', 20, QUIET], ['类型', 12, QUIET], ['12 月 12 日改写前的原文', 46, QUIET], ['备注', 22, QUIET], ['定位（勿改）', 26, QUIET],
]
const remark = row => [row.indirect ? '代码拿它做比较或当键，改了要连代码一起改' : '', row.over ? `超出字数上限：${row.over}` : ''].filter(Boolean).join('；')
// A line of the HTML page is shown without its tags; a name read out by screen readers is not always a button's.
const shown = row => row.place === '页面' ? row.text.replace(/<[^>]+>/g, '').trim() : row.text
const kind = row => row.note?.kind === '图标按钮名称' ? '控件名称' : row.note?.kind ?? ''
const values = row => [shown(row), row.note?.where ?? '', row.note?.what ?? '', '', row.area.replace(/[：:].*$/, ''), kind(row), row.note?.before ?? '', remark(row), row.id]

function sheet(head, lines, widths, { filter = false, freeze = false } = {}) {
  const body = [head, ...lines].map((line, at) => `<row r="${at + 1}"${at === 0 ? ' ht="26" customHeight="1"' : ''}>${line.map(([value, style], index) => cell(index, at + 1, value, at === 0 ? HEAD : style)).join('')}</row>`).join('')
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetViews><sheetView workbookViewId="0">${freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews>`
    + '<sheetFormatPr defaultRowHeight="16"/>'
    + `<cols>${widths.map((width, at) => `<col min="${at + 1}" max="${at + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`
    + `<sheetData>${body}</sheetData>`
    + (filter ? `<autoFilter ref="A1:${column(head.length - 1)}${lines.length + 1}"/>` : '')
    + '</worksheet>'
}

const data = sheet(COLUMNS.map(([name]) => [name, HEAD]), rows.map(row => values(row).map((value, at) => [value, COLUMNS[at][2]])), COLUMNS.map(([, width]) => width), { filter: true, freeze: true })

const legend = [
  ['怎么用这张表'],
  ['「文字」这张表里每一行是应用里的一段文字，共 ' + rows.length + ' 行，按界面的功能区排列。'],
  ['只填黄色的「修改后（填这一列）」。留空表示这段文字不改。其余各列不用动。'],
  ['文字里的 ${…} 和 {…} 是运行时填进去的内容（数字、名字、另一段文字），改写时原样留着，位置可以挪。[input] 这类方括号是夹在句子里的控件，也留着。'],
  ['夹在文字里的 <b>…</b>、<small>…</small>、<kbd>…</kbd> 是加粗、小字、按键样式，也留着。\\n 表示换行。'],
  ['「类型」是「内部用」的行界面上看不到（代码里的匹配串、记号），不用填，都排在表的最后。「控件名称」是只有图标的按钮、没有可见标签的输入框的名称，给读屏软件念，画面上看不到。'],
  ['想删掉一段文字（让它不再显示），在「修改后」里写：删除。这样的我会逐条看代码能不能删，再和你确认。'],
  ['「12 月 12 日改写前的原文」只在那天改过的行里有内容：那次改写删掉了不少细节，这一列给你对照。写着「↑ 同上」的，和上一行是同一段原文拆出来的。'],
  ['「备注」里写着「代码拿它做比较」的行，改了要连代码一起改，尽量别动。写着「超出字数上限」的，是按 docs/ui-text-style.md 的上限量的，仅供参考。'],
  ['「定位（勿改）」是我把修改写回代码时找这段文字用的。可以随意排序和筛选，只要这一列还在。'],
  ['填完把文件存回原处（docs/ui-text-review.xlsx）告诉我，我按「修改后」逐条改代码、跑测试。'],
  [''],
  ['填写示例（这一行不会被应用）'],
]
const example = [['这个直播间的独轮车还在运行，关闭会停止它', BODY], ['关闭直播间时', BODY], ['关闭直播间时独轮车还在运行，提醒并让用户确认', BODY], ['独轮车运行中，关闭会停止', FILL]]
const guide = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="16"/>'
  + '<cols><col min="1" max="1" width="60" customWidth="1"/><col min="2" max="2" width="26" customWidth="1"/><col min="3" max="3" width="44" customWidth="1"/><col min="4" max="4" width="46" customWidth="1"/></cols><sheetData>'
  + legend.map(([text], at) => `<row r="${at + 1}">${cell(0, at + 1, text, at === 0 || at === legend.length - 1 ? STRONG : BODY)}</row>`).join('')
  + `<row r="${legend.length + 1}">${['文字', '位置', '功能说明', '修改后（填这一列）'].map((name, at) => cell(at, legend.length + 1, name, HEAD)).join('')}</row>`
  + `<row r="${legend.length + 2}">${example.map(([value, style], at) => cell(at, legend.length + 2, value, style)).join('')}</row>`
  + '</sheetData></worksheet>'

const font = extra => `<font>${extra}<name val="Microsoft YaHei"/><family val="2"/></font>`
const edge = '<border><left style="thin"><color rgb="FFD9D9D9"/></left><right style="thin"><color rgb="FFD9D9D9"/></right><top style="thin"><color rgb="FFD9D9D9"/></top><bottom style="thin"><color rgb="FFD9D9D9"/></bottom><diagonal/></border>'
const xf = (fontId, fillId, more = '', middle = false) => `<xf numFmtId="${more ? 49 : 0}" fontId="${fontId}" fillId="${fillId}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${more}><alignment vertical="${middle ? 'center' : 'top'}" wrapText="1"/></xf>`
const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + `<fonts count="3">${font('<sz val="10"/>')}${font('<b/><sz val="10"/>')}${font('<sz val="9"/><color rgb="FF7F7F7F"/>')}</fonts>`
  + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF99"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${edge}</borders>`
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  // The column to fill in is text (@): a new wording that starts with + or = stays what was typed.
  + `<cellXfs count="5">${xf(0, 0)}${xf(1, 2, '', true)}${xf(0, 3, ' applyNumberFormat="1"')}${xf(2, 0)}${xf(1, 0)}</cellXfs>`
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'

const last = `${column(COLUMNS.length - 1)}$${rows.length + 1}`
const parts = {
  '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="说明" sheetId="1" r:id="rId1"/><sheet name="文字" sheetId="2" r:id="rId2"/></sheets>'
    + `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">'文字'!$A$1:$${last}</definedName></definedNames></workbook>`,
  'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  'xl/styles.xml': styles,
  'xl/worksheets/sheet1.xml': guide,
  'xl/worksheets/sheet2.xml': data,
}

// ---- a zip, which is all an .xlsx is ----
function zip(files) {
  const local = [], central = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content, 'utf8'), packed = deflateRawSync(raw), label = Buffer.from(name, 'utf8')
    const crc = Bun.hash.crc32(raw)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8)
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(label.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8); entry.writeUInt16LE(8, 10)
    entry.writeUInt16LE(0, 12); entry.writeUInt16LE(0x21, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(offset, 42)
    local.push(head, label, packed); central.push(entry, label)
    offset += 30 + label.length + packed.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

// The workbook is filled in by hand afterwards: never written over unasked.
if (existsSync(OUT) && !process.argv.includes('--overwrite')) {
  console.log('docs/ui-text-review.xlsx 已存在，里面可能有填好的「修改后」。确认要重新生成并覆盖，加 --overwrite。')
  process.exit(1)
}
writeFileSync(OUT, zip(parts))
console.log(`${rows.length} 行 → docs/ui-text-review.xlsx${missing ? `；${missing} 行没有位置和功能说明` : ''}${stale.length ? `；${stale.length} 条注释找不到文字（--prune 清理）` : ''}`)
if (missing) for (const row of rows.filter(row => !row.note).slice(0, 20)) console.log(`  ${row.file}:${row.line}  ${row.text.slice(0, 40)}`)
