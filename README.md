# LAPLACE Chat Local

本地运行的哔哩哔哩直播弹幕工具（Electron + Vite + React + TypeScript）。弹幕连接使用 MIT 协议的 [@laplace.live/ws](https://github.com/laplace-live/ws)。

## 当前功能
- 扫码登录（Cookie 用 Electron `safeStorage` 加密保存在本机）
- 同时打开多个直播间，实时显示弹幕、礼物、醒目留言、大航海和系统消息
- 断线自动重连（每次重连都会重新获取弹幕服务器凭证），上次打开的直播间会在启动时恢复
- 登录后可在每个直播间手动发送弹幕（按账号的长度上限校验，同一直播间至少间隔 1.5 秒）
- 手动赠送房间内的普通电池礼物、背包礼物；选择数量及服务器提供的预设数量，校验单次上限和库存
- 手动发送醒目留言 SC，动态读取价格档位、字数限制和展示时长；未开播时保留入口并提示由服务器判定
- 赠送前展示收件主播、单价、合计、余额变化及本次启动以来的已确认支出；合计达到 ¥100 时还需输入金额
- 付款确认默认聚焦“取消”，回车不付款；同一时间只处理一笔赠送，超时不重试，赠送后刷新余额和背包

大航海、抽奖和其他特殊购买不走普通礼物发送流程。面板中的大航海礼物会标明开通效果并禁用直送，请到 B 站操作。详见 [发送功能说明](docs/revenue.md)。

## 运行
需要 [Bun](https://bun.sh)。

```bash
bun install
bun node_modules/electron/install.js   # 首次：下载 Electron 二进制
bun run dev                            # 开发模式
bun run build                          # 构建到 out/
bun run package                        # 编译并生成 Windows x64 免安装 EXE，输出到 dist/
bun run typecheck
bun run test                           # 模拟 API 的付款逻辑与请求封装测试
bun run test:ui                        # 构建并运行隐藏 Electron 窗口的离线 UI 检查
```

## 打包交付

本项目每次更新后，都重新执行 `bun run package` 生成可运行应用。`build` 只编译代码；`package` 会先编译，再把 Electron 运行时一起打包。

- 免安装文件：`dist/LaplaceChat-<版本>-win-x64.exe`，双击运行。
- 解包目录：`dist/win-unpacked/LaplaceChat.exe`，也可直接运行，但必须保留同目录的其他文件。
- 包内仅包含编译输出与运行依赖，不包含源码草稿、测试截图或本机登录信息。
- 应用内部名称保持 `laplace-chat-local`，登录信息仍使用原来的本机数据目录。
- 当前是本地免安装包，未配置代码签名或自动更新。

## 结构
```
src/main/          主进程：B 站接口、登录、直播间连接
  bili/http.ts       请求封装（UA / Referer / Cookie）
  bili/cookies.ts    Cookie 存储（加密落盘）
  bili/wbi.ts        wbi 签名
  bili/auth.ts       扫码登录、登录状态、退出
  bili/room.ts       房间信息、弹幕服务器凭证
  bili/revenue-api.ts 礼物、背包、余额和 SC 接口及响应解析
  bili/revenue.ts     单次确认、金额校验、串行赠送和结果管理
  bili/parse.ts      原始事件 → 统一事件格式
  rooms.ts           多直播间连接管理与批量推送
src/preload/       通过 contextBridge 暴露 window.api
src/renderer/      React 界面
src/shared/        主进程与界面共享的类型、IPC 通道名
```

登录信息保存在 `%APPDATA%\laplace-chat-local\session.bin`。

当前工作区另有未完成的 `src/main/archive.ts`、`src/main/settings.ts` 草稿，全量 `typecheck` 会受其影响；发送功能没有接入或修改这些草稿。UI 测试使用独立的临时用户目录、模拟 IPC 并拦截所有 HTTP(S) 请求，截图生成在忽略提交的 `test-results/`。
