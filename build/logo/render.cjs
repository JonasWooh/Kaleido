// Writes every logo asset from logo.cjs: build/icon.svg, build/icon.png (512), build/icon.ico (16–256) and the
// in-app copy src/renderer/src/assets/logo.svg. Rasterises in a hidden offscreen Electron window: nothing is
// shown on screen and focus is never taken. Run with `bun run icons`.
//
// `bun run icons:mac` (this script with --icns) writes build/icon.icns, the Mac app's icon, and nothing else: the other
// files are left as they are, because build/icon.ico is part of the Windows runtime id (scripts/runtime-id.mts) and a
// run on another machine may rasterise it a little differently. After retuning the mark in logo.cjs, run both.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')
const { full, small } = require('./logo.cjs')

const root = path.resolve(__dirname, '../..')
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
// An .icns holds one PNG per size the system asks for, each under its own four-letter type: 16 to 512 points at 1× and 2×.
const ICNS_ENTRIES = [['icp4', 16], ['icp5', 32], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512], ['ic10', 1024]]
// macOS icons do not fill their canvas: the system's own are a rounded square 824 wide on a 1024 canvas, and an icon
// drawn edge to edge looks a size too large beside them in the Dock and in Finder. The mark's plate is 488 wide on its
// 512 artboard, so it is drawn at this scale around the centre and the rest stays transparent.
const MAC_SCALE = (824 / 1024) / (488 / 512)
const onlyIcns = process.argv.includes('--icns')
const uri = s => 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64')

app.disableHardwareAcceleration()
// No Dock icon for a script that shows nothing.
app.dock?.hide()
app.commandLine.appendSwitch('force-device-scale-factor', '1')

/** 32-bit bottom-up DIB with an AND mask, the classic ICO entry. NSIS and older shells expect these below 256 px. */
function dib(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size)
  out.writeUInt32LE(40, 0); out.writeInt32LE(size, 4); out.writeInt32LE(size * 2, 8)
  out.writeUInt16LE(1, 12); out.writeUInt16LE(32, 14); out.writeUInt32LE(size * size * 4 + maskRow * size, 20)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const src = (y * size + x) * 4, dst = 40 + ((size - 1 - y) * size + x) * 4
    out[dst] = rgba[src + 2]; out[dst + 1] = rgba[src + 1]; out[dst + 2] = rgba[src]; out[dst + 3] = rgba[src + 3]
    if (rgba[src + 3] === 0) out[40 + size * size * 4 + (size - 1 - y) * maskRow + (x >> 3)] |= 0x80 >> (x & 7)
  }
  return out
}

/** ICO with a DIB per size below 256 and a PNG for 256. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i
    header.writeUInt8(size >= 256 ? 0 : size, at); header.writeUInt8(size >= 256 ? 0 : size, at + 1)
    header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(data.length, at + 8); header.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...images.map(p => p.data)])
}

/** ICNS: a magic, the file's length, then each picture as type, length (header included) and PNG bytes; all big-endian. */
function icns(images) {
  const parts = images.map(({ type, data }) => {
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii'); head.writeUInt32BE(8 + data.length, 4)
    return Buffer.concat([head, data])
  })
  const header = Buffer.alloc(8)
  header.write('icns', 0, 'ascii'); header.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0), 4)
  return Buffer.concat([header, ...parts])
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { offscreen: true } })
  await win.loadURL('about:blank')
  /** PNG bytes and raw, non-premultiplied RGBA of the mark drawn at `size`. */
  const raster = async (size, scale = 1) => {
    const source = (size <= 24 ? small : full)(size)
    const drawn = size * scale, inset = (size - drawn) / 2
    const { png, rgba } = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image(); img.src = ${JSON.stringify(uri(source))}; await img.decode()
      const c = document.createElement('canvas'); c.width = c.height = ${size}
      const g = c.getContext('2d'); g.drawImage(img, ${inset}, ${inset}, ${drawn}, ${drawn})
      const px = g.getImageData(0, 0, ${size}, ${size}).data; let bin = ''
      for (let i = 0; i < px.length; i += 8192) bin += String.fromCharCode(...px.subarray(i, i + 8192))
      return { png: c.toDataURL('image/png'), rgba: btoa(bin) }
    })()`)
    return { png: Buffer.from(png.split(',')[1], 'base64'), rgba: Buffer.from(rgba, 'base64') }
  }
  if (onlyIcns) {
    const pictures = []
    for (const [type, size] of ICNS_ENTRIES) pictures.push({ type, data: (await raster(size, MAC_SCALE)).png })
    fs.writeFileSync(path.join(root, 'build/icon.icns'), icns(pictures))
    console.log('icon.icns (' + [...new Set(ICNS_ENTRIES.map(([, size]) => size))].join(', ') + ') written')
    app.quit()
    return
  }
  const images = []
  for (const size of ICO_SIZES) {
    const { png, rgba } = await raster(size)
    images.push({ size, data: size >= 256 ? png : dib(size, rgba) })
  }
  fs.writeFileSync(path.join(root, 'build/icon.ico'), ico(images))
  fs.writeFileSync(path.join(root, 'build/icon.png'), (await raster(512)).png)
  fs.writeFileSync(path.join(root, 'build/icon.svg'), full())
  fs.writeFileSync(path.join(root, 'src/renderer/src/assets/logo.svg'), full())
  console.log('icon.svg, icon.png, icon.ico (' + ICO_SIZES.join(', ') + ') and assets/logo.svg written')
  app.quit()
}).catch(err => { console.error(err); app.exit(1) })
