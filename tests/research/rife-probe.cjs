// Can a neural frame-interpolation model (RIFE, as an ONNX file) run fast enough in this app's own browser engine on
// this computer's graphics card? The model is not part of the app: it is a file downloaded for this test only, at
// test-results/interpolation/model/rife49.onnx (see docs/player.md for where it is from). Runs in a window that is
// never shown; nothing is read from or sent to the network.
// Needs two things that are not in the repository: the inference library (bun add -d onnxruntime-web; take it out
// again afterwards) and the model file. --look only loads the model and prints what it takes.
//   $env:RIFE_FEEDS='{"img0":{"dims":[1,3,"H","W"]},"img1":{"dims":[1,3,"H","W"]},"timestep":{"dims":[1],"fill":0.5}}'
//   bun tests/research/rife-probe.cjs [--look]
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const root = resolve(__dirname, '../..'), out = join(root, 'test-results/interpolation'), ortDir = join(root, 'node_modules/onnxruntime-web/dist')
if (!process.versions.electron) {
  const result = spawnSync(require('electron'), ['--mute-audio', __filename, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', windowsHide: true })
  process.exit(result.status ?? 1)
} else {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync, writeFileSync, mkdtempSync, existsSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-rife-')))
  app.setPath('userData', profile); app.setPath('sessionData', profile)
  const INSPECT = process.argv.includes('--look')
  const page = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><script type="module">
import * as ort from './ort/ort.webgpu.mjs'
ort.env.wasm.wasmPaths = location.origin + '/ort/'; ort.env.wasm.numThreads = 1
const wait = ms => new Promise(done => setTimeout(done, ms))
let session
window.load = async () => {
  const began = performance.now()
  session = await ort.InferenceSession.create('./model/rife49.onnx', { executionProviders: ['webgpu'], graphOptimizationLevel: 'all', preferredOutputLocation: 'gpu-buffer' })
  return { loadMs: Math.round(performance.now() - began), inputs: session.inputNames, outputs: session.outputNames, inputMetadata: session.inputMetadata ?? null, outputMetadata: session.outputMetadata ?? null }
}
// The model's own time for one pair at a size: both frames already on the graphics card, the result left there.
window.time = async ({ width, height, runs, feeds }) => {
  const device = ort.env.webgpu.device
  const made = []
  const tensor = (dims, fill) => { const count = dims.reduce((a, b) => a * b, 1), data = new Float32Array(count); for (let i = 0; i < count; i++) data[i] = fill === undefined ? ((i * 2654435761) >>> 8 & 255) / 255 : fill
    const buffer = device.createBuffer({ size: Math.ceil(count * 4 / 4) * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(buffer, 0, data); made.push(buffer)
    return ort.Tensor.fromGpuBuffer(buffer, { dataType: 'float32', dims }) }
  const input = {}
  for (const [name, spec] of Object.entries(feeds)) input[name] = tensor(spec.dims.map(d => d === 'H' ? height : d === 'W' ? width : d), spec.fill)
  const times = []; let shape
  try {
    for (let i = 0; i < runs + 3; i++) {
      const began = performance.now()
      const result = await session.run(input)
      await device.queue.onSubmittedWorkDone()
      const took = performance.now() - began
      const first = result[session.outputNames[0]]; shape = first.dims; for (const value of Object.values(result)) value.dispose?.()
      if (i >= 3) times.push(took)
    }
  } catch (error) { return { width, height, error: String(error?.message ?? error).slice(0, 500) } }
  finally { for (const buffer of made) buffer.destroy() }
  times.sort((a, b) => a - b)
  return { width, height, output: shape, medianMs: +times[times.length >> 1].toFixed(1), bestMs: +times[0].toFixed(1), worstMs: +times[times.length - 1].toFixed(1) }
}
window.ready = true
</script>`
  const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' }
  app.whenReady().then(async () => {
    if (!existsSync(join(out, 'model/rife49.onnx'))) throw Error('the model file is not there: test-results/interpolation/model/rife49.onnx')
    const server = createServer((request, response) => {
      const path = request.url.split('?')[0]
      const file = path.startsWith('/ort/') ? join(ortDir, path.slice(5).replace(/[^\w.-]/g, '')) : path.startsWith('/model/') ? join(out, 'model', path.slice(7).replace(/[^\w.-]/g, '')) : undefined
      if (!file) { response.setHeader('content-type', 'text/html'); response.end(page); return }
      try { response.setHeader('content-type', types[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream'); response.end(readFileSync(file)) } catch { response.statusCode = 404; response.end() }
    })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    const win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true } })
    const problems = []
    win.webContents.on('console-message', (_event, level, message) => { if (level >= 2 && !/Security Warning|powerPreference/.test(String(message))) problems.push(String(message).slice(0, 400)) })
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`)
    for (let i = 0; i < 100 && !(await win.webContents.executeJavaScript('window.ready === true', true)); i++) await new Promise(done => setTimeout(done, 100))
    const call = (code, seconds = 120) => Promise.race([win.webContents.executeJavaScript(code, true), new Promise((_, reject) => setTimeout(() => reject(Error(`no answer to ${code.slice(0, 60)}; page said: ${problems.slice(-3).join(' / ')}`)), seconds * 1000))])
    const loaded = await call('window.load()')
    console.log(JSON.stringify(loaded, null, 1))
    const report = { at: new Date().toISOString(), ort: require(join(root, 'node_modules/onnxruntime-web/package.json')).version, loaded, sizes: [], problems }
    if (!INSPECT) {
      const feeds = JSON.parse(process.env.RIFE_FEEDS ?? 'null')
      if (!feeds) throw Error('set RIFE_FEEDS to the inputs the model takes, as printed above')
      for (const [name, width, height] of [['360p', 640, 352], ['540p', 960, 544], ['720p', 1280, 736], ['1080p', 1920, 1088]]) {
        const result = await call(`window.time(${JSON.stringify({ width, height, runs: 12, feeds })})`, 300)
        report.sizes.push({ name, ...result })
        console.log(`${name} ${width}x${height} | ${result.error ? `失败：${result.error}` : `中位 ${result.medianMs} ms（最快 ${result.bestMs}，最慢 ${result.worstMs}）| 输出 ${result.output?.join('x')}`}`)
      }
    }
    writeFileSync(join(out, 'rife-report.json'), JSON.stringify(report, null, 2))
    if (problems.length) console.log('page problems:', problems.slice(0, 6))
    server.close()
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
