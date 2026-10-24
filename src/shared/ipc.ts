export const IPC = {
  authStatus: 'auth:status',
  authStartQr: 'auth:start-qr',
  authPollQr: 'auth:poll-qr',
  authLogout: 'auth:logout',
  roomJoin: 'room:join',
  roomLeave: 'room:leave',
  roomSendConfig: 'room:send-config',
  roomSendDanmaku: 'room:send-danmaku',
  roomEvents: 'room:events',
  roomStatus: 'room:status',
} as const
