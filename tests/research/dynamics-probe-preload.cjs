const { contextBridge, ipcRenderer } = require('electron')

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args).then(result => {
  if (!result.ok) throw new Error(result.error)
  return result.data
})

contextBridge.exposeInMainWorld('api', {
  auth: {
    startQr: () => invoke('auth:start-qr'),
    cancelQr: key => invoke('auth:cancel-qr', key),
    pollQr: key => invoke('auth:poll-qr', key),
  },
})

contextBridge.exposeInMainWorld('dynamicsProbe', {
  run: () => invoke('dynamics-probe:run'),
  qr: value => invoke('dynamics-probe:qr', value),
  onProgress: listener => ipcRenderer.on('dynamics-probe:progress', (_event, state) => listener(state)),
})
