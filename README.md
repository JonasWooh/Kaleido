<div align="center">

<img src="build/icon.png" width="96" alt="Kaleido 图标">

# Kaleido

在一个窗口里同时看多个 B 站直播间

[**下载 Windows 版**](https://github.com/JonasWooh/Kaleido/releases/tag/v1.5.1) · [国内镜像](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.5.1) · [更新记录](https://github.com/JonasWooh/Kaleido/releases)

<img src="https://img.shields.io/badge/version-1.5.1-e5497d?style=flat-square" alt="版本 1.5.1">

</div>

<p align="center">
  <img src="docs/images/overview.jpg" alt="三个直播间并排，画面和弹幕各占一栏" width="100%">
</p>

<p align="center"><sub>第三方客户端，与哔哩哔哩官方无关。B 站接口调整后，部分功能可能受影响。</sub></p>

## 下载与安装

当前版本 `1.5.1`，支持 Windows x64。[查看本次更新](https://github.com/JonasWooh/Kaleido/releases/tag/v1.5.1) · [国内更新说明](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.5.1)

| 版本 | GitHub | 国内镜像 | 使用方式 |
| --- | --- | --- | --- |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.5.1/Kaleido-1.5.1-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.5.1/Kaleido-1.5.1-win-x64-Setup.exe) | 运行安装程序，从快捷方式打开 |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.5.1/Kaleido-1.5.1-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.5.1/Kaleido-1.5.1-win-x64.zip) | 完整解压后运行 `Kaleido.exe` |

- 已安装 `1.2.0` 或更新版本，可在「设置 → 关于」依次点「检查更新」「下载并更新」「立即重启」。
- `1.1.0` 及更早版本需手动升级。`1.2.11` 及更早版本只能从 GitHub 检查更新，无法连接时也可手动升级。先退出 Kaleido，再用上表的安装版覆盖安装，或将 ZIP 完整解压到新目录。
- 安装包暂未做代码签名，Windows 可能会提示「未知发布者」。应用内更新会校验签名和文件完整性，更新后启动失败时自动退回上一版。
- macOS 版本（需 macOS 13 及以上）在 [macos-port](https://github.com/JonasWooh/Kaleido/tree/macos-port) 分支（本分支）开发和发布，处于实验阶段。下载和现状见下面的「[Mac 版](#mac-版)」。

<details>
<summary>应用内更新后，Windows 里显示的版本号没变？</summary>

Windows「已安装的应用」和 `Kaleido.exe` 的文件属性里显示的是安装包的版本，应用内更新不会改动它们。实际版本以软件内「设置 → 关于」为准。

</details>

## 快速上手

1. 在顶部输入直播间号或链接，按 `Enter` 打开；继续输入，可以并排加入更多直播间。
2. 需要看画面时，点直播间标题栏右侧的「显示直播画面」；只想刷弹幕的话，保持关闭即可。
3. 如需发弹幕、送礼物或查看 B 站关注列表，用哔哩哔哩 App 扫码登录。

找不到入口时，在「设置」右上角搜索功能名，例如「睡眠定时」或「保存刚才一分钟」。[查看新版入口图](docs/images/feature-entry-1.5.1.png)

## 功能

### 多房间观看

<p align="center">
  <img src="docs/images/wall.jpg" alt="监控室的等分宫格，四个直播间同时播放" width="100%">
  <br>
  <sub>监控室：点击画面切换声音，拖拽画面调整位置</sub>
</p>

- **多栏并排**：拖动栏间边缘调整宽度，在底部滚动条上滚动滚轮可左右移动。滚到屏幕外的直播间继续接收弹幕、播放画面；下次打开会自动恢复上次的直播间。
- **监控室**（`Alt+W`）：有「等分宫格」「一大多小」「自由排布」三种布局。听着一个直播间的解说，也能在另一格里发弹幕。
- **聚焦模式**：双击标题栏空白处进入，左侧放大画面、右侧看弹幕，按 `Esc` 返回。
- **置顶弹幕窗**：把半透明弹幕叠在游戏或播放器上，锁定后鼠标穿透，不影响操作下层窗口。
- **布局方案**：把当前的直播间组合、顺序、栏宽和画面开关存成方案，用 `Ctrl+Shift+1…9` 一键切换。
- **画质与播放**：切换清晰度、调整延迟、弹出小窗或「仅听声音」；聚焦或全屏时，还可开启锐化、动漫超分和 2 倍补帧（实验）。

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/focus.jpg" alt="深色主题的聚焦模式，左边放大的画面，右边弹幕">
      <br>
      <sub>聚焦模式</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/images/overlay.jpg" alt="半透明的置顶弹幕窗叠在游戏画面上">
      <br>
      <sub>置顶弹幕窗</sub>
    </td>
  </tr>
</table>

### 弹幕与互动

- 支持按关键词或用户屏蔽、高亮，并合并重复弹幕。
- SC 置顶显示，点金额展开详情；倒计时结束后移入「历史 SC」，关闭软件后清空。
- `Enter` 发送、`Shift+Enter` 换行，支持常用语和直播表情。
- **预约弹幕**：可定时发送，或在主播开播、改标题、发言时自动发出。
- **独轮车**：按设定间隔重复发送文字或表情，也能把长文本拆成多条依次发出。
- **开播提醒**：收藏或已打开的直播间开播时提醒。登录后开启「收藏动态」，可查看已收藏且在 B 站关注的主播的动态。
- **礼物提示**：小额礼物在左上角短暂飘过，达到设定金额的才进入弹幕列表；可按直播间关闭。

### 录像与回看

- 点房间标题栏的「录像」，选好画质和分段方式后点「开始录像」。不开画面也能录，最多同时录 8 个直播间。
- 只想留下最近一段，在播放画面的房间点「回看」并选择保留时长。再点「回看」可保存最近一分钟。录像和片段都能在「工具 → 本地录像」里找到。
- 「开播后录像」只录下一场，「开播自动录像」会录下之后的每一场。重开软件后继续等待开播，软件关闭期间不会录制。
- **实时回看**：同一场直播累计录满 10 秒后，向左拖动画面上的进度条，或点播放键旁的「↺10」后退 10 秒，就能回看，点「回到最新」返回直播。回看时弹幕列表仍显示实时消息。
- 点标题栏的「存弹幕」后，可在「工具 → 搜索与统计」检索历史弹幕、查看单场统计，或导出为 CSV、TXT、JSONL；点「高能时刻」里的时间段，能直接读到当时的弹幕。

### 送礼与 SC

> 付款功能默认关闭，每个 B 站账号首次开启前都需同意风险说明。付费礼物和 SC 直接扣除电池余额，**无需支付密码**；不用时可在「设置 → 弹幕与礼物」关闭。

- **手动送礼 / 发 SC**：默认提交前先核对订单，单笔满 ¥100 还需再输一次金额确认（两项确认可在「设置 → 弹幕与礼物 → 付款功能」调整）。按 `Enter` 不会付款；送背包礼物只扣库存。
- **预约 SC**：预约时需输入金额确认。触发后有 10 秒可以取消，聚焦模式和监控室里也显示倒计时；倒计时结束且复核通过后，**自动付款，不再二次确认**。请保持主窗口可见，无法确认取消按钮可用时，这笔预约会被取消。退出软件会取消未提交的预约。
- 付款超时不会自动重试；状态显示「待核实」时，请以 B 站账单为准。
- 开通大航海需前往 B 站。
- 「工具 → 消费账本」默认记录经由 Kaleido 支付的每一笔，与弹幕记录分开保存，只显示当前账号的记录；可关闭记录或导出 CSV。记账开关和月度提醒线由本机各账号共用。

## 快捷键

| Windows | macOS | 操作 |
| --- | --- | --- |
| `Ctrl+F` | `⌘F` | 查找当前房间的弹幕和 SC |
| `Ctrl+Shift+T` | `⇧⌘T` | 重开刚关闭的直播间 |
| `Ctrl+L` | `⌘L` | 输入直播间号或链接；聚焦模式下打开直播导航 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | `⌃Tab` / `⌃⇧Tab` | 切换到下一个 / 上一个直播间 |
| `Alt+1…9` | `⌥⌘1…9` | 跳到第 1–9 个直播间的弹幕输入框 |
| `Alt+F` / `Alt+W` | `⌥⌘F` / `⌥⌘W` | 切换聚焦模式 / 监控室 |
| `Alt+D` | `⇧⌘D` | 打开或关闭收藏动态 |
| `Alt+R` | `⌥⌘R` | 重连当前直播间 |
| `Ctrl+Shift+1…9` | `⌃⇧1…9` | 切换第 1–9 个布局方案 |
| `Ctrl+Alt+L` | `⌥⌘L` | 锁定或解锁置顶弹幕窗（全局生效） |
| `Ctrl+,` | `⌘,` | 打开设置 |

监控室内快捷操作：`1…9` 切换声音，方向键选格子，`T` 发弹幕，`Enter` 进入聚焦，`F` 全屏。完整列表见「设置 → 快捷键」。

## 隐私与本地数据

- 不收集使用数据。直播与互动只直连 B 站，画面增强和补帧全部在本机完成。
- 登录信息经系统加密后存在本机；系统加密不可用时，退出软件即自动登出。
- 弹幕记录默认关闭；开启后以明文保存在本地，屏蔽的消息也会记下。可按直播间单独设置保留期限或清空。
- 默认每 6 小时检查一次更新，可在「设置 → 关于」关闭或指定更新源。检查失败或自动选择时仅一个源响应，15 分钟后重试。请求不附带 B 站登录信息，点击「下载并更新」才会下载。
- 有新版时，主窗口会同时显示当前版本和可用版本。点「查看更新」进入「关于」，点「明天提醒」可将本次提醒推迟 24 小时。设置图标和「关于」仍保留圆点。窗口在后台时，首次发现新版还会发送静音系统通知。

<details>
<summary>本地数据存放在哪</summary>

应用数据默认保存在 `%APPDATA%\Kaleido\`（macOS 为 `~/Library/Application Support/Kaleido/`），弹幕记录目录可在「设置 → 记录与缓存」修改。录像保存在系统「视频」目录（macOS 为「影片」）下的 `Kaleido` 文件夹，可在「设置 → 直播画面 → 录像」修改。

| 文件 | 用途 |
| --- | --- |
| `session.bin` | 加密后的登录信息 |
| `settings.json` | 应用设置 |
| `payment-consent.json` | 各账号的付款授权与确认偏好 |
| `history.sqlite` | 弹幕记录 |
| `ledger.sqlite` | 消费账本 |
| `recorder.json` | 录像设置、自动录像列表和等待开播的直播间 |
| `dynamics.json` | 收藏动态的本机状态 |
| `overlay.json`、`popout.json` | 置顶弹幕窗和小窗的位置与样式 |

通过「设置 → 设置搬运」导出的文件不包含登录信息、付款授权和录像设置。

</details>

## Mac 版

Mac 版在这个分支单独开发和发布，不并回 `main`。Mac 当前版本 `1.5.1`，需 macOS 13 及以上。[查看本次更新](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.5.1)

已安装 Mac 1.3.4 至 1.5.0 正式版的用户，在「设置 → 关于」点「检查更新」「下载并更新」「立即重启」。首次安装请先下载下表的 [Mac 1.4.3 安装包](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.4.3)，打开后按同样步骤更新到 1.5.1。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-arm64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-arm64.zip) |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-x64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.4.3/Kaleido-1.4.3-mac-x64.zip) |

安装包是 ad-hoc 签名、未公证，首次打开要到「系统设置 → 隐私与安全性」选「仍要打开」。也可以从源码运行（见下一节）。

- **切换音频设备**　默认让直播继续播放。需要使用系统暂停键时，可在「设置 → 直播画面」开启「直播响应系统暂停键」。摘下耳机时声音可能切到扬声器。
- **代码基于 `main` 的 `1.4.3`**，已同步 Windows 1.5.1 的功能入口和设置搜索。详见 [Mac 1.5.1 发行记录](docs/release-mac-1.5.1.md)。Mac 版通过 GitHub 检查更新。Windows 专用的电源节流选项和国内镜像仅用于 Windows 版。
- **Mac 上的不同做法**：菜单栏和系统快捷键、录像时不让 Mac 睡眠、按 macOS 图标网格画的图标，以及针对 Apple 芯片和 macOS 做的性能调整，见 [Mac 性能记录](docs/dev-macos-performance-2026-12-18.md) 和 [macOS 同步记录](docs/dev-macos-sync-2026-12-12.md)。
- **更新**：Mac 的发布用 `mac-v<版本>` 标签，不占 GitHub 的「最新发布」；装过一次 DMG 之后在「设置 → 关于」里更新。做法见 [Mac 发布线](docs/dev-macos-release-line-2026-12-13.md)。
- **登录**：登录信息用当前用户的钥匙串加密。从更名前的版本（LapChat Nexus）升级后要重新扫码登录一次，其余数据会自动搬过来。

## 从源码运行

只需安装 [Bun](https://bun.sh)：

```sh
bun install
bun node_modules/electron/install.js   # 首次运行需下载 Electron
bun run dev
```

测试、打包和发布见[开发说明](docs/development.md)。开发计划见[路线图](docs/roadmap.md)，功能说明和历史记录见[文档导航](docs/index.md)。

## 致谢

- 弹幕连接：[@laplace.live/ws](https://github.com/laplace-live/ws)（MIT）
- 直播播放：[mpegts.js](https://github.com/xqq/mpegts.js)、[hls.js](https://github.com/video-dev/hls.js)
- 画面增强：[Anime4K](https://github.com/bloc97/Anime4K)、[anime4k-webgpu](https://github.com/Anime4KWebBoost/Anime4K-WebGPU)、AMD FidelityFX CAS
- 图标：[Lucide](https://lucide.dev)

风险词典来源和第三方许可见 [third-party/](third-party/)。

## 许可

Copyright © 2026 JonasWooh

以 [GNU GPL v3](LICENSE)（GPL-3.0-only）发布：可以自由使用、修改和再分发；分发修改后的版本时，须同样以 GPL-3.0 公开完整源码。第三方组件沿用各自的许可，见上方「致谢」和 [third-party/](third-party/)。
