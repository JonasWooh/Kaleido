const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const assert = require('node:assert/strict')
exports.until = async (check, label) => {
  const end = performance.now() + 8000
  while (performance.now() < end) {
    if (await check()) return
    await delay(20)
  }
  throw Error('Timeout: ' + label)
}
exports.page = contents => {
  const evaluate = async code => {
    try { return await contents.executeJavaScript(code) }
    catch (error) { throw new Error(`Renderer evaluation failed: ${code}`, { cause: error }) }
  }
  return {
    evaluate,
    wait: expression => exports.until(() => evaluate(`Boolean(${expression})`), expression),
    click: selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`),
    fill: (selector, value, kind = 'HTMLInputElement') => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(${kind}.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()`),
    button: (scope, text) => evaluate(`[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`),
  }
}
exports.trapErrors = contents => {
  const errors = []
  contents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
  contents.on('render-process-gone', (_event, details) => errors.push(`Renderer exited: ${details.reason}`))
  return () => assert.deepEqual(errors, [])
}
exports.devServer = async root => {
  const { createServer } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
  const { rendererIcons } = await import('../../scripts/renderer-icons.mts')
  const server = await createServer({ configFile: false, root: join(root, 'src/renderer'),
    cacheDir: join(root, 'test-results/ui/vite-cache'), plugins: [react(), rendererIcons(join(root, 'src/renderer/src/icons.ts'), join(root, 'test-results/ui/vite-cache'))],
    resolve: { alias: { '@shared': join(root, 'src/shared'), '@icons': join(root, 'src/renderer/src/icons.ts') } },
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', '@icons', 'qrcode', 'mpegts.js', 'anime4k-webgpu'] },
    server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  return server
}
