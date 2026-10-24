# LAPLACE Chat Local

本地运行的哔哩哔哩直播弹幕工具（Electron + Vite + React + TypeScript）。弹幕连接使用 MIT 协议的 [@laplace.live/ws](https://github.com/laplace-live/ws)。

## 当前功能
- 扫码登录（Cookie 用 Electron `safeStorage` 加密保存在本机）
- 同时打开多个直播间，实时显示弹幕、礼物、醒目留言、大航海和系统消息
- 断线自动重连（每次重连都会重新获取弹幕服务器凭证），上次打开的直播间会在启动时恢复
- 登录后可在每个直播间手动发送弹幕（按账号的长度上限校验，同一直播间至少间隔 1.5 秒）

## 运行
需要 [Bun](https://bun.sh)。

```bash
bun install
bun node_modules/electron/install.js   # 首次：下载 Electron 二进制
bun run dev                            # 开发模式
bun run build                          # 构建到 out/
bun run typecheck
```

## 结构
```
src/main/          主进程：B 站接口、登录、直播间连接
  bili/http.ts       请求封装（UA / Referer / Cookie）
  bili/cookies.ts    Cookie 存储（加密落盘）
  bili/wbi.ts        wbi 签名
  bili/auth.ts       扫码登录、登录状态、退出
  bili/room.ts       房间信息、弹幕服务器凭证
  bili/parse.ts      原始事件 → 统一事件格式
  rooms.ts           多直播间连接管理与批量推送
src/preload/       通过 contextBridge 暴露 window.api
src/renderer/      React 界面
src/shared/        主进程与界面共享的类型、IPC 通道名
```

登录信息保存在 `%APPDATA%\laplace-chat-local\session.bin`。
