<div align="center">

<img src="build/icon.png" width="80" alt="Kaleido 图标">

<h1>Kaleido <img src="https://img.shields.io/badge/version-1.3.0-74bb45?style=flat-square" alt="版本 1.3.0"></h1>

<p><strong>在一个窗口里看多个 B 站直播间</strong></p>

<p>弹幕按直播间分栏显示。看联动时，可以同时看几位主播的画面，只听其中一位的声音。</p>

<p><a href="https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.0"><strong>下载 Windows x64 安装包</strong></a> · <a href="https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.0">国内下载</a> · <a href="docs/release-1.3.0.md">查看 1.3.0 更新说明</a></p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#功能">功能</a> ·
  <a href="#快捷键">快捷键</a> ·
  <a href="#隐私与本机数据">隐私</a> ·
  <a href="#开发">开发</a> ·
  <a href="#文档">文档</a>
</p>

</div>

<p align="center">
  <img src="docs/images/overview.jpg" alt="三个直播间并排显示，画面和弹幕各自独立" width="100%">
</p>

Kaleido 是面向观众的非官方桌面客户端，与哔哩哔哩没有隶属关系。B 站调整接口后，部分功能可能失效。

## 快速开始

### 下载使用

**v1.3.0 提供完整安装包和应用内更新。** 已安装 v1.2.0 至 v1.2.11 且能连接 GitHub 的用户，打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。

首次使用或仍在使用 v1.1.0 及更早版本，请从 [GitHub](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.0) 或 [CNB 国内镜像](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.0) 下载以下文件之一。

**旧版无法连接 GitHub 时**，请先退出 Kaleido，从[国内下载页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.0)下载 1.3.0 安装包覆盖安装，或将免安装版完整解压到新目录。以后可直接在应用内使用国内更新源。

| Windows x64 | 下载文件 | 启动方式 |
| --- | --- | --- |
| 安装版 | `Kaleido-1.3.0-win-x64-Setup.exe` | 安装后从快捷方式启动 |
| 免安装版 | `Kaleido-1.3.0-win-x64.zip` | 完整解压后运行 `Kaleido.exe` |

无需手动下载 `.asar.gz` 和 `.json` 文件。

<details>
<summary>更新后，为什么 Windows 仍显示旧版本号？</summary>

Windows 显示安装包的版本号。应用内更新保存在用户数据目录，不会改动安装目录。实际运行的版本号可在「设置 → 关于」查看。

</details>

### 打开直播间

1. 在顶栏输入直播间号或粘贴链接，按 `Enter`。重复这一步可并排打开多个直播间。
2. 点直播间标题右侧的「显示直播画面」开始播放。只看弹幕可以跳过这一步。
3. 需要发弹幕、送礼物或查看 B 站关注列表时，用哔哩哔哩 App 扫码登录。

## 界面预览

<p align="center">
  <img src="docs/images/wall.jpg" alt="监控室采用等分宫格布局，同时播放四个直播间" width="100%">
  <br>
  <sub>按 Alt+W 进入监控室。点画面切换声音，拖动画面调整位置。</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/focus.jpg" alt="深色主题下的聚焦模式，左侧是放大的直播画面，右侧是弹幕">
      <br>
      <sub>聚焦模式 · 放大一个直播间，其他直播间保持连接</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/overlay.jpg" alt="半透明的置顶弹幕窗叠在游戏画面上">
      <br>
      <sub>置顶弹幕窗 · 在游戏或播放器上方看弹幕</sub>
    </td>
  </tr>
</table>

<sub>截图时未登录，部分用户名由 B 站打码。</sub>

## 功能

### 观看直播

- **多栏观看**　拖动分栏边缘调整宽度。多栏放不下时，在底部滚动条或它正上方的空白处滚动鼠标滚轮，即可左右移动。滚到屏幕外的直播间仍会接收弹幕，正在播放的画面也不会暂停。重启后自动恢复上次打开的直播间。
- **[监控室](docs/player.md#监控室)**　可选「等分宫格」「一大多小」或「自由排布」。听着一个直播间的解说，也能在另一个直播间[发弹幕](docs/player.md#在监控室里发弹幕)。
- **[聚焦模式](docs/focus.md)**　双击直播间标题栏的空白处，左侧看画面，右侧看弹幕。按 `Esc` 返回。
- **[置顶弹幕窗](docs/overlay.md)**　把弹幕叠在游戏或播放器上。锁定弹幕窗后，鼠标仍能操作下方窗口。
- **[播放设置](docs/player.md#用法)**　调整清晰度和延迟，或切换到小窗播放、仅听声音。聚焦或全屏时可开启[锐化或动漫超分](docs/player.md#聚焦与全屏画面增强)，也可试用 2 倍补帧。
- **[布局方案](docs/layouts.md)**　保存常看的直播间及其顺序、栏宽和画面开关，下次一键恢复。

### 弹幕与互动

- **看弹幕**　可以按关键词或用户设置屏蔽与高亮，也能合并重复弹幕。醒目留言（SC）置顶显示。点金额展开详情，点卡片外收起。倒计时结束后，留言移入「历史 SC」。
- **发弹幕**　按 `Enter` 发送，`Shift+Enter` 换行。支持常用语和[直播表情](docs/emoticons.md)。可以[预约开播时发送](docs/reservations.md)，也可以用[独轮车](docs/auto-send.md)把长文本分段发出。
- **[开播提醒](docs/community.md)**　已收藏或打开的直播间开播时，Kaleido 会发出提醒。登录后可开启「收藏动态」，查看已收藏且在 B 站关注的主播动态。
- **[礼物提示](docs/gifts-rank-lottery.md)**　默认按金额分开显示他人送出的礼物。小额礼物在左上角短暂显示，达到设定金额的礼物进入弹幕列表。也可按直播间关闭提示。

### 录像与弹幕记录

- **[录像](docs/recording.md)**　点标题栏的摄像机图标，选择画质和分段方式。不开画面也能录，最多同时录制 8 个直播间。
  - 只想录下一场，可以在开播前点「开播后录像」。
  - 想录之后的每一场，开启「开播自动录像」。
  - 退出后再打开，Kaleido 会继续等待开播。应用关闭期间的直播无法补录。
- **[实时回看](docs/recording.md#回看)**　同一场直播累计录满 10 秒后，向左拖动画面上的进度条就能回看。点「回到最新」返回直播。弹幕列表仍显示实时消息。
- **[弹幕记录](docs/reading.md)**　在直播间标题栏开启后，即可保存该直播间的消息。在「工具 → 搜索与统计」查找历史弹幕、查看单场统计或导出 CSV、TXT、JSONL。点「高能时刻」中的时间段，可以直接读到当时的弹幕。

### 礼物与 SC

**付款默认关闭**。首次启用需同意风险说明，授权按 B 站账号分别保存。付费礼物和 SC 直接扣除 B 站电池余额，无需支付密码。可在「设置 → 弹幕与礼物」关闭付款。

- **手动送礼或发 SC**　默认先核对订单，单笔满 ¥100 还要输入金额。可在「设置 → 弹幕与礼物 → 付款功能」分别调整[这两项确认](docs/revenue.md#确认与金额)。背包礼物只消耗库存。按 `Enter` 不会付款。
- **[预约 SC](docs/revenue.md#预约-sc)**　每笔都要在预约时输入金额确认付款。触发后有 10 秒可取消，聚焦模式和监控室也会显示倒计时。请保持主窗口可见。无法确认取消按钮可用时，会取消这笔预约。倒计时结束且复核通过后，**自动提交付款，不再弹窗确认**。退出应用会取消尚未提交的预约。

付款超时不会自动重试。结果显示「待核实」时，请以 B 站账单为准。大航海等特殊购买需前往 B 站办理。详见[付款说明](docs/revenue.md)。

## 快捷键

| 按键 | 操作 |
| --- | --- |
| `Ctrl+L` | 输入直播间号或链接，聚焦时打开直播导航 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 切换到下一个 / 上一个直播间 |
| `Alt+1 … 9` | 跳到第 1–9 个直播间的弹幕输入框 |
| `Alt+F` / `Alt+W` | 切换聚焦模式 / 监控室 |
| `Alt+D` | 打开或关闭收藏动态 |
| `Alt+R` | 重新连接当前直播间 |
| `Ctrl+Shift+1 … 9` | 切换到第 1–9 个布局方案 |
| `Ctrl+Alt+L` | 锁定或解锁置顶弹幕窗（全局） |
| `Ctrl+,` | 打开设置 |

在监控室里，按 `1 … 9` 切换声音，用方向键选择格子。按 `T` 输入弹幕，`Enter` 进入聚焦模式，`F` 全屏。更多操作见「设置 → 快捷键」。

## 隐私与本机数据

Kaleido 不收集遥测数据。直播和互动请求发送给 B 站，画面增强和补帧在本机完成。

- **登录**　登录凭证仅用于访问 B 站，在本机加密保存。系统加密不可用时，本次登录仅在应用运行期间有效。
- **弹幕**　本地记录默认关闭。开启后，消息以可读形式保存在本机。可按直播间设置保留期限或清空记录。屏蔽消息不会删除原始记录。
- **[消费账本](docs/revenue.md#消费账本)**　默认记录通过 Kaleido 提交的付款，与弹幕记录分开保存。仅能查看、导出或清空当前账号的记录。「工具 → 消费账本」中的记账开关与月度提醒线在本机各账号间共用。
- **更新**　默认每天检查一次新版本，不携带 B 站登录凭证。可在「设置 → 关于 → 更新源」选择「自动选择」「国内镜像 CNB」或「GitHub」。自动选择时同时查询两处，优先从较快返回最新版本的一方下载，失败后切换到另一方重试同一版本。自动检查失败后，间隔 24 小时静默重试，同一版本最多提醒一次。只有点「下载并更新」才会下载更新包。升级会保留已保存的开关状态。

<details>
<summary>数据文件、录像位置与设置迁移</summary>

应用数据默认保存在 `%APPDATA%\Kaleido\`。可在「设置 → 记录与缓存」更改弹幕记录目录或清理缓存。录像默认保存在系统「视频」文件夹下的 `Kaleido` 目录，可在「设置 → 直播画面 → 录像」更改。

| 文件 | 内容 |
| --- | --- |
| `session.bin` | 加密的登录信息 |
| `settings.json` | 应用设置 |
| `payment-consent.json` | 各账号的付款授权与确认偏好 |
| `history.sqlite` | 弹幕历史 |
| `ledger.sqlite` | 消费账本 |
| `recorder.json` | 录像设置、自动录像列表和等待开播的直播间 |
| `dynamics.json` | 收藏动态的本机状态 |
| `overlay.json`、`popout.json` | 置顶弹幕窗和小窗的位置与样式 |

[设置搬运](docs/settings-transfer.md)导出的文件不含登录凭证、付款授权和录像设置。旧版 `laplace-chat-local` 目录会在升级后首次启动时自动迁移。

</details>

## 平台与发行状态

- **Windows x64**　当前版本 `1.3.0`，于 2026-12-15 发布。查看[发行记录](docs/release-1.3.0.md)或[历次发布](https://github.com/JonasWooh/Kaleido/releases)。
- **macOS**　由实验分支 [macos-port](https://github.com/JonasWooh/Kaleido/tree/macos-port#平台与发行状态) 单独维护，面向 macOS 13 及以上版本。

Windows 安装程序未使用 Authenticode 签名，系统可能显示「未知发布者」。应用内更新会验证清单签名和更新包的 SHA-256。更新后首次启动失败时，下次启动会自动回退。需要重新安装时，应用会提供发布页链接。

## 开发

### 从源码运行

项目使用 Electron、Vite、React 和 TypeScript。安装 [Bun](https://bun.sh) 和 [Node.js](https://nodejs.org/) 后，在项目根目录运行以下命令。

```powershell
bun install
bun node_modules/electron/install.js   # 仅首次运行时下载 Electron
bun run dev
```

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `bun run test:changed` | 运行类型检查、逻辑测试和改动涉及的集成场景，推送前自动执行 |
| `bun run test` | 仅运行类型检查和逻辑测试 |
| `bun run test:all` | 运行类型检查、逻辑测试和全部后台集成场景 |
| `bun run test:integration -- --suite=chat,player` | 仅运行指定场景 |
| `bun run build` | 编译到 `out/`，不生成安装包 |

悬停、排版和桌面测试见[本地测试](docs/testing.md)。其他命令见 [package.json](package.json)。

### 架构

React 界面通过 `src/preload/` 暴露的 `window.api` 调用主进程。`src/main/` 负责直播间连接、付款、播放、录像和本地存储。两端共享的类型和规则位于 `src/shared/`。各模块的入口见[代码结构](docs/architecture.md)。

### 打包

| 命令 | 产物 |
| --- | --- |
| `bun run package` | Windows x64 安装版、免安装版、解包目录、代码包和签名清单 |
| `bun run package:code` | 用于应用内更新的代码包和签名清单 |
| `bun run package:portable` | 单文件自解压版 |
| `bun run package:internal` | [内部测试版](scripts/package-internal.mjs)，单独输出到 `dist/internal/` |

用 `bun run release unreleased` 查看尚未发布的提交。发布前运行 `bun run release check` 核对底层指纹。指纹变化时，需发布完整安装包，所有用户都要重新安装。签名私钥保存在仓库外。详见[发布流程](AGENTS.md#提交与发布)。

发布机通过 [CNB 官方 CLI](https://docs.cnb.cool/zh/develops/cnb-cli.html) 登录一次（`bun x --bun --package @cnbcool/cnb-cli@1.25.46 cnb login --host cnb.cool`）。`bun run release sums <版本>` 输出的发布命令会在 GitHub 发布成功后执行 `bun run release mirror <版本>`。镜像仅接收已发布并校验过的文件和说明，另存一份原样签名清单为 `latest.json`。同步中断可单独重跑镜像命令。最后用 `bun run release verify <版本>` 分别验证两个来源的检查、下载和启动选择。

## 文档

- [文档导航](docs/index.md) · [功能细则](docs/features.md) · [首次启动引导](docs/onboarding.md)
- [功能路线](docs/roadmap.md) · [启动测量](docs/startup.md) · [性能检查](docs/performance.md)
- [界面文字](docs/ui-text-style.md) · [样式刻度](docs/ui-scale.md) · [底色与描边](docs/ui-surface.md)

## 致谢

- 弹幕连接使用 [@laplace.live/ws](https://github.com/laplace-live/ws)（MIT）。
- 直播播放使用 [mpegts.js](https://github.com/xqq/mpegts.js) 和 [hls.js](https://github.com/video-dev/hls.js)。
- 画面增强使用 [Anime4K](https://github.com/bloc97/Anime4K)、[anime4k-webgpu](https://github.com/Anime4KWebBoost/Anime4K-WebGPU) 和 AMD FidelityFX CAS。
- 界面图标来自 [Lucide](https://lucide.dev)。

风险词典来源和第三方许可见 [third-party/](third-party/)。本仓库目前未附项目许可证。
