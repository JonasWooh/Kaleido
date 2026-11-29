// Writes every logo asset from logo.cjs: build/icon.svg, build/icon.png (512), build/icon.ico (16–256) and the
// in-app copy src/renderer/src/assets/logo.svg. Rasterises in a hidden offscreen Electron window: nothing is
// shown on screen and focus is never taken. Run with `bun run icons`.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')
const { full, small } = require('./logo.cjs')

const root = path.resolve(__dirname, '../..')
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const uri = s => 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64')

app.disableHardwareAcceleration()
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

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { offscreen: true } })
  await win.loadURL('about:blank')
  /** PNG bytes and raw, non-premultiplied RGBA of the mark drawn at `size`. */
  const raster = async size => {
    const source = (size <= 24 ? small : full)(size)
    const { png, rgba } = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image(); img.src = ${JSON.stringify(uri(source))}; await img.decode()
      const c = document.createElement('canvas'); c.width = c.height = ${size}
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, ${size}, ${size})
      const px = g.getImageData(0, 0, ${size}, ${size}).data; let bin = ''
      for (let i = 0; i < px.length; i += 8192) bin += String.fromCharCode(...px.subarray(i, i + 8192))
      return { png: c.toDataURL('image/png'), rgba: btoa(bin) }
    })()`)
    return { png: Buffer.from(png.split(',')[1], 'base64'), rgba: Buffer.from(rgba, 'base64') }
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
