// Compare export contention with the same local fixture on each checkout.
const { spawnSync } = require('node:child_process')
if (!process.versions.electron) {
  const path = require('node:path')
  const cwd = path.resolve(__dirname, '../..')
  const steps = [
    ['bun', ['tests/build-integration.ts', ...['archive', 'archive-client', 'archive-worker', 'buffered-archive'].map(name => 'src/main/' + name + '.ts')]],
    [require('electron'), ['--mute-audio', __filename]],
  ]
  for (const [command, args] of steps) {
    const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
} else {
  const { app } = require('electron')
  const { join } = require('node:path')
  const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { DatabaseSync } = require('node:sqlite')
  const root = join(__dirname, '../..')
  const dir = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-export-bench-')))
  const file = join(dir, 'archive.sqlite')
  const built = join(root, 'test-results/integration/main')
  const { ArchiveStore } = require(join(built, 'archive.js'))
  const { ArchiveClient } = require(join(built, 'archive-client.js'))
  const { BufferedArchive } = require(join(built, 'buffered-archive.js'))
  app.setPath('userData', dir)
  const ROWS = 300000, TRIALS = 8
  const stats = values => ({ p95: +[...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1].toFixed(1), ms: values.map(n=>+n.toFixed(1)) })
  const event = (id, roomId) => ({ kind:'danmaku', roomId, id:String(id), text:'相同负载：本地历史消息用于导出争用基准，每个房间按接收序号排序。', uid: 1, uname:'模拟观众', ts:id })
  app.whenReady().then(async () => {
    const store = new ArchiveStore(file)
    store.boundary(1); store.close()
    const db = new DatabaseSync(file)
    db.exec('BEGIN')
    const stmt = db.prepare('INSERT INTO events(room,id,payload) VALUES(?,?,?)')
    for (let i=0; i<ROWS; i++) stmt.run(1,i,JSON.stringify(event(i,1)))
    db.exec('COMMIT'); db.close()
    const client = new ArchiveClient(file, join(built,'archive-worker.js'))
    const buffer = new BufferedArchive(client)
    try {
      const before = await buffer.boundary(1)
      const elapsed = async action => { const started = performance.now(); await action(); return performance.now()-started }
      const samples = []
      for(let i=0; i<TRIALS; i++) {
        const path = join(dir,'export.csv')
        let completion
        const exported = elapsed(async () => {
          completion = await client.exportFile({roomId:1,format:'csv',kinds:['danmaku'],includeUid:true},path)
        })
        await new Promise(resolve=>setTimeout(resolve,20))
        buffer.enqueue([{roomId:2, events:Array.from({length:1000},(_,j)=>event(i*1000+j,2))}])
        const write = elapsed(()=>buffer.sync())
        const page = elapsed(()=>buffer.page(1,{before}))
        const rooms = elapsed(()=>buffer.rooms())
        const [writeMs,pageMs,roomsMs,exportMs] = await Promise.all([write,page,rooms,exported])
        if(completion!==ROWS) throw Error('export row mismatch')
        samples.push({writeMs,pageMs,roomsMs,exportMs})
      }
      const results = Object.fromEntries(Object.keys(samples[0]).map(key=>[key,stats(samples.map(s=>s[key]))]))
      mkdirSync(join(root,'test-results/review-20261117'),{recursive:true})
      const output=join(root,'test-results/review-20261117',`archive-benchmark.json`)
      writeFileSync(output, JSON.stringify({ rows: ROWS, trials: TRIALS, results },null,2))
      console.log(JSON.stringify(results))
    } finally { await buffer.close() }
  }).then(()=>app.exit(0), error=>{console.error(error);app.exit(1)})
  app.on('quit',()=>rmSync(dir,{recursive:true,force:true}))
}
