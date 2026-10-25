import { parentPort, workerData } from 'node:worker_threads'
import { ArchiveStore } from './archive'

const store = new ArchiveStore(workerData.file)
parentPort!.on('message', ({ id, method, args }) => {
  try {
    let data: unknown
    switch (method) {
      case 'append': data = store.append(args[0]); break
      case 'boundary': data = store.boundary(args[0]); break
      case 'page': data = store.page(args[0], args[1]); break
      case 'clear': data = store.clear(args[0]); break
      case 'rooms': data = store.rooms(); break
      case 'remember': data = store.remember(args[0], args[1]); break
      case 'close': data = store.close(); break
      default: throw new Error('无效的历史操作')
    }
    parentPort!.postMessage({ id, ok: true, data })
  } catch (error) { parentPort!.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) }) }
})
