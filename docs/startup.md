# 启动速度与 0.1.1 交付

> 本文保留 0.1.1 的性能测量与交付历史；当前功能、平台和产物命名见 [README](../README.md)，当前自动检查见 [本地测试](testing.md)。旧测量数字不代表当前版本的启动承诺。

## 当前开发模式日志

开发模式的 `[startup] +Nms` 是从进程启动累计计算的阶段时间，不是错误，也不需要把各行相加。主窗口在轻量页面可用后显示，完整界面与内容首帧分别记录；界面准备完成不表示所有恢复房间的网络请求已经结束。实现位于 `src/main/startup.ts` 与界面启动入口。

`[room] getInfoByRoom failed, falling back to room_init` 表示获取房间资料失败后尝试较旧的备用接口。`UND_ERR_CONNECT_TIMEOUT` 说明连接超时，不等于已确认风控或程序崩溃；该行也不能证明备用请求成功。备用结果是基本房间身份与直播状态；打开房间和「刷新」时主播名和标题再由不签名的批量查房（`getRoomBaseInfo`，最多等 4 秒）补上，它也失败时仍然缺少，付款和预约的查房不补；打开时已置顶的 SC 由界面在 30～45 秒后再读一次（2026-12-17 起）。日志里打印的错误带 `cause`，原始的 `fetch failed`、超时或 HTTP 状态和接口路径在那里。根因需结合网络、代理、后续结果和具体房间调查。

## 结论与改动

旧 `portable` 单文件 EXE 是自解压启动器，每次运行先在临时目录展开完整 Electron 程序，再执行应用，退出后清理。此前本机隔离测试中，进入同一段测试脚本，portable 需要 5.67–6.59 秒，已展开 EXE 需要 0.077–0.111 秒；这是应用逻辑执行前的差异。

0.1.1 默认交付 ZIP 目录版和当前用户安装版。ZIP 只需完整解压一次，Setup 只在安装／更新时解压。两者日常启动都直接执行已展开的应用。旧式 portable 保留为显式可选命令，文件名加入 `-Portable`，避免混淆。

同时做了以下优化：

- 窗口创建与 Cookie 读取／解密并行。注册的 IPC 统一等待同一个会话就绪 Promise，避免恢复房间、登录状态或付款请求读取未加载的 Cookie。
- 主进程、预加载和界面脚本都启用生产压缩。
- `qrcode` 动态导入，仅在打开扫码登录时加载。
- 画面放在页面里时（默认），画面宿主 `DomPlayers` 在主进程答复画面方式后就开始加载，和 App 模块并行，不再等 App 加载完；测试探针 `playerProbe` 只在 `__PLAYER_PROBE__` 测试构建里加载（2026-12-17）。省下的是一轮本地动态导入，没有单独量。
- 空房间列表不读取远程装饰配置；添加／恢复房间后仍加载原有官方徽章、气泡和图标。
- 已被打包到主进程／界面的库归入构建依赖，减少应用包内重复的 `node_modules`。主进程产物的外部依赖只应包含 Electron 和 Node 内置模块；打包后继续运行完整 UI 与启动检查。

这次最新功能的优化前入口脚本为 721,141 字节；优化后约 262 KB，二维码另拆约 23 KB。主题、消息样式、礼物标签页和付款流程均保留。

最近已记录的本地打包版本见 [0.2.6 发行记录](release-0.2.6.md)，功能状态见 [功能路线](roadmap.md)。以下文件名保留为 0.1.1 历史记录。

## 0.1.1 历史交付说明

```powershell
bun run package
```

生成 `dist/LaplaceChat-0.1.1-win-x64.zip` 与 `dist/LaplaceChat-0.1.1-win-x64-Setup.exe`。保留整个解压目录；不要单独移动 `LaplaceChat.exe`，也不要从 ZIP 查看器里每次临时打开它。

应用包不带本机登录信息。实际数据目录由 `app.getPath('userData')` 决定，默认是 Windows 的 `%APPDATA%\Kaleido` 或 macOS 的 `~/Library/Application Support/Kaleido`（更名前的 `laplace-chat-local` 在首次启动时整体改名过来）。

## 验证与测量边界

- `bun run test` 先做类型检查，再检查消息解析、装饰配置、金额和付款请求协议。
- `bun run test:integration`：共用一个 Electron／Vite 的后台集成检查，不构建生产资源；不作为开发启动计时基准。
- 原启动故障注入探针已精简移除。启动阶段耗时用 `bun run dev` 在实际桌面环境观察。

测试使用隔离目录和拦截外部网络，不读取用户登录凭据，不发送真实弹幕、礼物或订单。启动测试是本机探针，不代表重启后的冷启动、杀毒扫描及真实直播间连接耗时；不能把隐藏窗口的 DOM 加载时间称为完整可见首帧时间。


## 依据

- [electron-builder portable 启动脚本](https://github.com/electron-userland/electron-builder/blob/master/packages/app-builder-lib/templates/nsis/portable.nsi)
- [Electron 性能指南](https://www.electronjs.org/docs/latest/tutorial/performance)
- [electron-vite 配置](https://electron-vite.org/config/)

最新按入口／按需加载、开发缓存与测量结果见 [后续优化记录](runtime-optimization-2026-10-31.md)。旧启动探针仍只作为历史记录。
