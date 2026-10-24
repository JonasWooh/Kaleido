import { IPC } from '@shared/ipc'
import type { BiliApi, IpcResult, RoomEventBatch, RoomStatus } from '@shared/types'
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<T>
  if (!result.ok) throw new Error(result.error)
  return result.data
}

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: BiliApi = {
  auth: {
    status: () => invoke(IPC.authStatus),
    startQr: () => invoke(IPC.authStartQr),
    pollQr: (key) => invoke(IPC.authPollQr, key),
    logout: () => invoke(IPC.authLogout),
  },
  rooms: {
    join: (input) => invoke(IPC.roomJoin, input),
    leave: (roomId) => invoke(IPC.roomLeave, roomId),
    refresh: (roomId) => invoke(IPC.roomRefresh, roomId),
    sendConfig: (roomId) => invoke(IPC.roomSendConfig, roomId),
    sendDanmaku: (roomId, text) => invoke(IPC.roomSendDanmaku, roomId, text),
    onEvents: (listener) => subscribe<RoomEventBatch[]>(IPC.roomEvents, listener),
    onStatus: (listener) => subscribe<RoomStatus>(IPC.roomStatus, listener),
  },
  assets: {
    get: () => invoke(IPC.assetsGet),
  },
  revenue: {
    catalog: (roomId, source) => invoke(IPC.revenueCatalog, roomId, source),
    prepare: (request) => invoke(IPC.revenuePrepare, request),
    confirm: (quoteId, amountText) => invoke(IPC.revenueConfirm, quoteId, amountText),
    cancel: (quoteId) => invoke(IPC.revenueCancel, quoteId),
  },
}

contextBridge.exposeInMainWorld('api', api)
