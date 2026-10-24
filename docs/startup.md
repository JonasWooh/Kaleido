# 启动速度与 0.1.1 交付

## 结论与改动

旧 `portable` 单文件 EXE 是自解压启动器，每次运行先在临时目录展开完整 Electron 程序，再执行应用，退出后清理。此前本机隔离测试中，进入同一段测试脚本，portable 需要 5.67–6.59 秒，已展开 EXE 需要 0.077–0.111 秒；这是应用逻辑执行前的差异。

0.1.1 默认交付 ZIP 目录版和当前用户安装版。ZIP 只需完整解压一次，Setup 只在安装／更新时解压。两者日常启动都直接执行已展开的应用。旧式 portable 保留为显式可选命令，文件名加入 `-Portable`，避免混淆。

同时做了以下优化：

- 窗口创建与 Cookie 读取／解密并行。注册的 IPC 统一等待同一个会话就绪 Promise，避免恢复房间、登录状态或付款请求读取未加载的 Cookie。
- 主进程、预加载和界面脚本都启用生产压缩。
- `qrcode` 动态导入，仅在打开扫码登录时加载。
- 空房间列表不读取远程装饰配置；添加／恢复房间后仍加载原有官方徽章、气泡和图标。
- 已被打包到主进程／界面的库归入构建依赖，减少应用包内重复的 `node_modules`。主进程产物的外部依赖只应包含 Electron 和 Node 内置模块；打包后继续运行完整 UI 与启动检查。

这次最新功能的优化前入口脚本为 721,141 字节；优化后约 262 KB，二维码另拆约 23 KB。主题、消息样式、礼物标签页和付款流程均保留。

## 使用

```powershell
bun run package
```

生成 `dist/LaplaceChat-0.1.1-win-x64.zip` 与 `dist/LaplaceChat-0.1.1-win-x64-Setup.exe`。保留整个解压目录；不要单独移动 `LaplaceChat.exe`，也不要从 ZIP 查看器里每次临时打开它。

应用内部名称和用户数据路径保持不变：`%APPDATA%\laplace-chat-local`。应用包不带本机登录信息。

## 验证与测量边界

- `bun run test` 检查消息解析、装饰配置、金额和付款请求协议。
- `bun run test:ui` 检查最新界面及主题、礼物／SC 确认、延迟装饰读取和动态二维码模块。
- `bun run test:startup` 运行真实主进程，在临时用户目录人为挂起会话文件读取：窗口及 React 必须先加载，登录 IPC 必须保持等待，解除挂起后才返回登录状态。结果保存在 `test-results/startup-smoke.json`。
- 设置 `LAPLACE_UI_APP_ROOT` 为打包后 `resources/app.asar` 路径，可将同一组检查应用于包内资源。

测试使用隔离目录和拦截外部网络，不读取用户登录凭据，不发送真实弹幕、礼物或订单。启动测试是本机探针，不代表重启后的冷启动、杀毒扫描及真实直播间连接耗时；不能把隐藏窗口的 DOM 加载时间称为完整可见首帧时间。

原有 `archive.ts` 与 `settings.ts` 未完成草稿仍阻断全量类型检查。保留草稿；单独检查其余应用源文件，并明确报告这个现有问题。

## 依据

- [electron-builder portable 启动脚本](https://github.com/electron-userland/electron-builder/blob/master/packages/app-builder-lib/templates/nsis/portable.nsi)
- [Electron 性能指南](https://www.electronjs.org/docs/latest/tutorial/performance)
- [electron-vite 配置](https://electron-vite.org/config/)
