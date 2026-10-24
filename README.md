# LAPLACE Chat Local

本地运行的哔哩哔哩直播弹幕工具（Electron + Vite + React + TypeScript）。弹幕连接使用 MIT 协议的 [@laplace.live/ws](https://github.com/laplace-live/ws)。

## 当前功能
- 扫码登录（Cookie 用 Electron `safeStorage` 加密保存在本机）
- 同时打开多个直播间，实时显示弹幕、礼物、醒目留言、大航海和系统消息
- 断线自动重连（每次重连都会重新获取弹幕服务器凭证），上次打开的直播间会在启动时恢复
- 登录后可在每个直播间手动发送弹幕（按账号的长度上限校验，同一直播间至少间隔 1.5 秒）
- 弹幕样式还原网页：官方荣耀等级勋章、粉丝牌配色与大航海图标、舰长／提督／总督专属气泡框（深浅色主题分别使用官方的两套素材）、榜 1–3 标识、行内表情、礼物图标与 SC 官方配色。素材从 B 站公开配置接口（`content/get?key=wealth`、`query_resource?module=medal_icon`）读取并缓存，取不到时退回文字样式
- 醒目留言置顶栏：展示中的 SC 固定在弹幕上方，金额大的在前、同金额新的在前；每张卡片常显发送时间，并显示剩余展示时间与进度条。进入直播间时会带上房间里已在展示的 SC。展示时间结束或被删除的 SC 移入「历史 SC」折叠栏（仅保存本次运行），置顶栏可折叠为金额小标签
- 深色／浅色／跟随系统三种主题，消息入场、弹窗、直播状态等动效（尊重系统的“减少动态效果”设置）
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
bun run package                        # 编译并生成 Windows x64 ZIP 目录版和 Setup 安装版
bun run package:portable               # 可选：旧式单文件自解压版，启动较慢
bun run typecheck
bun run test                           # 模拟 API 的付款逻辑与请求封装测试
bun run test:ui                        # 构建并运行隐藏 Electron 窗口的离线 UI 检查
bun run test:startup                   # 验证窗口不等待会话加载，IPC 则等待登录信息就绪
```

## 开发测试与按需打包

日常修改后默认不编译生产版本、不生成应用包，而是提供本地测试命令。依赖已安装时，在 PowerShell 中运行：

```powershell
Set-Location 'G:\Code_Repo\LaplaceChat'
bun run dev
```

需要自动测试时运行 `bun run test`；其他检查按改动范围选择。只有明确要求保留一份编译打包版本时，才执行 `bun run package`。`build` 只编译代码；`package` 会先编译，再把 Electron 运行时一起打包。按需打包时提供以下产物：

- 推荐免安装版：`dist/LaplaceChat-<版本>-win-x64.zip`，先完整解压一次，再运行其中的 `LaplaceChat.exe`。以后直接运行解压后的程序，不要每次从压缩包里双击 EXE。
- 安装版：`dist/LaplaceChat-<版本>-win-x64-Setup.exe`，安装到当前用户后从快捷方式启动。只在安装／更新时解压，不会每次启动解压。
- 解包目录：`dist/win-unpacked/LaplaceChat.exe`，也可直接运行，但必须保留同目录的其他文件。
- 包内仅包含编译输出与运行依赖，不包含源码草稿、测试截图或本机登录信息。
- 应用内部名称保持 `laplace-chat-local`，登录信息仍使用原来的本机数据目录。
- 默认不再交付每次运行都自解压的单文件 portable；需要时可执行 `bun run package:portable`，文件名带 `-Portable.exe`。
- 当前未配置代码签名或自动更新。

### 启动优化（0.1.1）

改用一次解压的 ZIP／安装版，避开旧 portable 每次启动约 6 秒的自解压开销。窗口创建不再等待本地 Cookie 读取／解密，但所有主进程 IPC 都等待会话加载完成，保持登录状态正确。生产脚本启用压缩，二维码库只在打开扫码登录时加载；没有房间时不请求装饰素材。所有运行代码已打包进 `out/`，相关库作为构建依赖管理，避免在应用包中重复携带整套图标库和已打包依赖。详见 [启动检查与测量](docs/startup.md)。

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
