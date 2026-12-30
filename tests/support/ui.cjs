const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const assert = require('node:assert/strict')
const cover = require('./cover.cjs')
exports.until = async (check, label, timeout = 8000) => {
  const end = performance.now() + timeout
  while (performance.now() < end) {
    const value = await check()
    if (value) return value
    await delay(20)
  }
  throw Error('Timeout: ' + label)
}
exports.page = contents => {
  const evaluate = async code => {
    try { return await contents.executeJavaScript(code) }
    catch (error) { throw new Error(`Renderer evaluation failed: ${code}`, { cause: error }) }
  }
  // Each state a scenario reaches (a wait that came true) is looked at for controls that cannot be pressed where they are
  // drawn (tests/support/cover.cjs), in the same renderer task as the wait's answer; before an action, the element it
  // presses. What it finds fails the scenario at its end (trapErrors), after the scenario's own checks have run. Only with
  // KALEIDO_COVER=on (or =report, which lists instead of failing); see cover.cjs for why it is not on by default yet.
  const look = cover.enabled() ? cover.code({ see: true }) : 'null', lookAt = cover.enabled() ? cover.code({ see: true }, 'el') : 'null'
  const seen = (result, state) => { cover.record(contents, result?.cover, state) }
  // Read readiness and act in the same renderer task. Never retry an action after it happened.
  const act = (find, action, label, state) => exports.until(() => evaluate(`(()=>{
    const el=${find};if(!el || el.matches(':disabled') || el.closest('[inert],[hidden]') || !el.getClientRects().length || getComputedStyle(el).visibility==='hidden')return false;
    const cover=${lookAt};${action};return {cover}
  })()`), label).then(result => seen(result, state))
  const frames = () => evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
  const ui = {
    evaluate,
    wait: expression => exports.until(() => evaluate(`(()=>{if(!Boolean(${expression}))return false;return {cover:${look}}})()`), expression).then(result => seen(result, `after waiting for ${expression}`)),
    click: selector => act(`document.querySelector(${JSON.stringify(selector)})`, 'el.click()', `click ready: ${selector}`, `before clicking ${selector}`),
    fill: (selector, value, kind = 'HTMLInputElement') => act(`document.querySelector(${JSON.stringify(selector)})`, `Object.getOwnPropertyDescriptor(${kind}.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))`, `fill ready: ${selector}`, `before filling ${selector}`),
    // The pointer comes over an element: a message row then gets its copy and +1 buttons (MessageActions.tsx).
    hover: selector => act(`document.querySelector(${JSON.stringify(selector)})`, `el.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))`, `hover ready: ${selector}`, `before hovering ${selector}`),
    button: (scope, text) => act(`[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b=>b.textContent.trim()===${JSON.stringify(text)})`, 'el.click()', `button ready: ${scope} / ${text}`, `before pressing ${scope} / ${text}`),
    frames,
    settled: async (selector = '.room-slot') => {
      await ui.wait(`[...document.querySelectorAll(${JSON.stringify(selector)})].every(el=>!el.getAnimations({subtree:true}).some(a=>a.playState==='running' && a.effect?.getTiming().iterations!==Infinity))`)
      await frames()
    },
    pointerClick: async selector => {
      await ui.settled(selector)
      // DOM geometry is in CSS pixels. Electron accepts device-independent window coordinates.
      const zoom = contents.getZoomFactor()
      const point = await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();
        window.__testClick=false;window.__testClickListener=e=>{window.__testClick=el.contains(e.target)};
        document.addEventListener('click',window.__testClickListener,{capture:true,once:true});
        return {x:Math.round((r.x+r.width/2)*${zoom}),y:Math.round((r.y+r.height/2)*${zoom})}})()`)
      try {
        for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) contents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
        await ui.wait('window.__testClick===true')
      } finally { await evaluate("document.removeEventListener('click',window.__testClickListener,true);delete window.__testClickListener;delete window.__testClick;void 0") }
    },
    // Pixel assertions need a compositor copy; routine tests do not write decorative PNGs.
    capture: async (rect, state = 'when the page was photographed') => {
      await frames()
      await cover.scan(ui, contents, state, { see: true })
      for (let attempt = 1; ; attempt++) {
        try {
          const result = await contents.capturePage(rect)
          assert(!result.isEmpty(), 'capturePage returned an empty image')
          return result
        } catch (error) {
          if (error.message !== 'UnknownVizError' || attempt === 5) throw error
          console.log(`capturePage retry ${attempt}/4 after UnknownVizError`)
          await delay(50)
        }
      }
    },
  }
  return ui
}
exports.trapErrors = (contents, allow = () => false) => {
  const errors = []
  contents.on('console-message', event => { if (event.level === 'error' && !allow(event.message)) errors.push(event.message) })
  contents.on('render-process-gone', (_event, details) => errors.push(`Renderer exited: ${details.reason}`))
  return () => { assert.deepEqual(errors, []); cover.assertClear(contents) }
}
exports.devServer = async (root, overrides) => {
  const { createServer } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
  const { rendererIcons } = await import('../../scripts/renderer-icons.mts')
  const server = await createServer({ configFile: false, root: join(root, 'src/renderer'),
    cacheDir: join(root, 'test-results/ui/vite-cache'), plugins: [overrides, react(), rendererIcons(join(root, 'src/renderer/src/icons.ts'), join(root, 'test-results/ui/vite-cache'))],
    resolve: { alias: { '@shared': join(root, 'src/shared'), '@icons': join(root, 'src/renderer/src/icons.ts') } },
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', '@icons', 'qrcode', 'mpegts.js', 'hls.js/dist/hls.light.min.js', 'anime4k-webgpu'] },
    server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  return server
}
