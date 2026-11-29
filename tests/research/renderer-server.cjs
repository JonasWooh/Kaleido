// A renderer-only optimized test build. Does not touch out/, dist/, an installed client or its data.
const { join, resolve, sep } = require('node:path')
const { readFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
module.exports = async (root, { liveWindowAb = false, outputDir, sources = [] } = {}) => {
  const { build } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
  const { rendererIcons } = await import('../../scripts/renderer-icons.mts')
  const baseline = !liveWindowAb && !outputDir && process.env.KALEIDO_RESEARCH_BASELINE === '1'
  const output = outputDir ?? (liveWindowAb ? join(root, 'test-results/live-window/renderer')
    : join(root,'test-results/player-research',baseline?'renderer-before':'renderer-after'))
  const overrides = new Map(sources.map(([file, source]) => [join(root, file).replaceAll('\\', '/'), source]))
  if(baseline) {
    for(const file of ['MessageRows.tsx','RoomStrip.tsx','ChatItem.tsx'])overrides.set(join(root,'src/renderer/src',file).replaceAll('\\','/'),execFileSync('git',['show',`HEAD:src/renderer/src/${file}`],{cwd:root,encoding:'utf8'}))
    const file=join(root,'src/renderer/src/RoomColumn.tsx')
    overrides.set(file.replaceAll('\\','/'),readFileSync(file,'utf8').replace("import { useColumnVisibility } from './useColumnVisibility'",'').replace('  const onScreen = useColumnVisibility(slotRef)','').replace('inactive || !onScreen','inactive'))
  }
  if (liveWindowAb) {
    const file = join(root, 'src/shared/messageMemory.ts')
    const source = readFileSync(file, 'utf8')
    const override = source.replace(/export const LIVE_RENDER_LIMIT = \d+/, 'export const LIVE_RENDER_LIMIT = Number(new URLSearchParams(location.search).get("liveRows"))')
    if (source === override) throw Error('Could not override the live window in the test build')
    overrides.set(file.replaceAll('\\', '/'), override)
  }
  await build({configFile:false,root:join(root,'src/renderer'),logLevel:'warn',
    resolve:{alias:{'@shared':join(root,'src/shared'),'@icons':join(root,'src/renderer/src/icons.ts')}},
    plugins:[{name:'research-baseline',enforce:'pre',load:id=>overrides.get(id)},react(),rendererIcons(join(root,'src/renderer/src/icons.ts'),join(root,'test-results/player-research/icon-cache'))],
    build:{outDir:output,emptyOutDir:true,minify:true}})
  const server=require('node:http').createServer((request,response)=>{
    const name=decodeURIComponent(new URL(request.url,'http://localhost').pathname),file=resolve(output,'.'+(name==='/'?'/index.html':name))
    if(!file.startsWith(output+sep)){response.writeHead(404);response.end();return}
    try{response.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'application/octet-stream');response.end(readFileSync(file))}catch{response.writeHead(404);response.end()}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return {resolvedUrls:{local:[`http://127.0.0.1:${server.address().port}/`]},close:async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}}
}
