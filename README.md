<div align="center">

<img src="build/icon.png" width="112" alt="LapChat Nexus 图标">

<h1>LapChat Nexus</h1>

<p><strong>把多个哔哩哔哩直播间放进一个窗口：并排看弹幕、看画面、发弹幕，数据只留在本机。</strong></p>

<p>
  <img src="https://img.shields.io/badge/version-0.2.6-74bb45?style=flat-square" alt="版本 0.2.6">
  <img src="https://img.shields.io/badge/platform-Windows%20x64-0078d4?style=flat-square" alt="Windows x64">
  <img src="https://img.shields.io/badge/Electron-45-47848f?style=flat-square&logo=electron&logoColor=white" alt="Electron 45">
  <img src="https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-7-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7">
  <img src="https://img.shields.io/badge/runtime-Bun-f472b6?style=flat-square&logo=bun&logoColor=white" alt="Bun">
</p>

<p>
  <a href="#界面预览">预览</a> ·
  <a href="#功能">功能</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#快捷键">快捷键</a> ·
  <a href="#隐私与本机数据">隐私</a> ·
  <a href="#开发">开发</a> ·
  <a href="#文档">文档</a>
</p>

</div>

---

LapChat Nexus 是一个给**观众**用的本地直播工具（Electron + Vite + React + TypeScript）。它同时连接多个直播间，把弹幕、礼物、醒目留言（SC）和直播画面排在一个窗口里，并提供发送、预约、记录和搜索。

- **多房间是核心场景**：每个直播间一栏，屏幕外的房间继续接收消息和播放。
- **付费动作永远要你确认**：赠送和 SC 都先核对金额，再由你点下确认。
- **数据只在本机**：登录信息加密保存，没有遥测，不向 B 站以外的地址发送业务数据。

> [!NOTE]
> 这是非官方的个人项目，与哔哩哔哩没有隶属关系。它依赖网页直播间的公开与内部接口，这些接口不是稳定协议，可能随 B 站调整而失效。

## 界面预览

<p align="center">
  <img src="docs/images/overview.jpg" alt="三个直播间并排：两栏同时播放画面，一栏只看弹幕" width="100%">
  <br>
  <sub>多房间并排：每个直播间一栏，画面可以按栏打开或收起</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/focus.jpg" alt="深色主题下的聚焦模式：画面在左，弹幕在右">
      <br>
      <sub>聚焦模式（深色主题）：画面在左，弹幕在右</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/overlay.jpg" alt="透明的置顶弹幕窗叠在直播画面上">
      <br>
      <sub>置顶弹幕窗：透明、始终置顶，可盖在任意窗口上</sub>
    </td>
  </tr>
</table>

<sub>截图在未登录状态下截取，所以部分用户名被 B 站打码。</sub>

## 功能

下面是概览。每项功能的数值、默认值和边界情况见 [功能细则](docs/features.md)。

### 观看

| 功能 | 说明 |
| --- | --- |
| 多房间并排 | 同时打开多个直播间，各占一栏；栏宽可拖动，断线自动重连，下次启动恢复上次的房间 |
| 网页同款样式 | 荣耀等级、粉丝牌、大航海气泡框、行内表情、礼物图标和 SC 官方配色，深浅色各一套 |
| SC 置顶栏 | 展示中的 SC 固定在弹幕上方并显示剩余时间，结束后移入「历史 SC」 |
| [直播画面](docs/player.md) | 栏内播放直播与轮播；多画面单声音或多声音，可选清晰度、延迟模式、仅听声音和小窗 |
| [聚焦模式](docs/focus.md) | 一个直播间占满窗口，画面在左、弹幕在右；其他房间保持连接，进出不重新加载 |
| [置顶弹幕窗](docs/overlay.md) | 透明、始终在最上层的弹幕小窗，可盖在游戏或播放器上；锁定后鼠标穿透 |
| [画面增强](docs/player.md#聚焦与全屏画面增强) | 聚焦或全屏时可选轻量增强（CAS 锐化）或动漫超分（Anime4K），使用本机 WebGPU |
| [礼物、排行与抽奖](docs/gifts-rank-lottery.md) | 礼物提示不占弹幕列表；查看在线榜和贡献榜；天选时刻和红包显示倒计时图标 |

### 互动

| 功能 | 说明 |
| --- | --- |
| 发送弹幕 | 按账号长度上限校验，同一直播间至少间隔 1.5 秒；回车发送，Shift+回车换行 |
| [直播表情](docs/emoticons.md) | 通用、房间和账号装扮表情，带最近使用和未解锁条件 |
| 弹幕右键菜单 | 复制、+1、高亮、屏蔽；点击昵称打开用户卡片 |
| [直播列表与开播提醒](docs/community.md) | 本机收藏和 B 站关注列表；收藏及已打开的房间开播时提醒 |
| 粉丝牌 | 查看、佩戴或摘下已有粉丝牌 |
| [独轮车](docs/auto-send.md) | 重复发送文字或表情，或把长文本拆段发完；每次手动开始，失败或被屏蔽即暂停 |
| [预约弹幕](docs/reservations.md) | 在开播、改标题、主播发弹幕或指定时间发送一条弹幕 |

### 礼物与 SC

| 功能 | 说明 |
| --- | --- |
| 赠送礼物 | 电池礼物和背包礼物；核对页列出收件主播、单价、合计和余额变化 |
| 发送 SC | 实时读取价格档位、字数和展示时长，留言直接写在按档位配色的预览卡里 |
| [预约 SC](docs/revenue.md#预约-sc) | 触发后复核直播状态、档位、资格和余额，倒计时 10 秒（可取消）才付款 |
| [消费账本](docs/revenue.md#消费账本) | 本应用发出的每笔付款自动记到本机，可筛选、导出 CSV、设置月度提醒线 |

> [!IMPORTANT]
> 付款确认默认聚焦「取消」，回车不会付款；合计达到 ¥100 时还需手动输入金额。同一时间只处理一笔，超时不重试。大航海等特殊购买不在客户端内处理，点击后在浏览器打开 B 站直播间。详见 [发送功能说明](docs/revenue.md)。

### 记录与搜索

| 功能 | 说明 |
| --- | --- |
| [本地历史记录](docs/reading.md) | 默认关闭；开启后保存到本机 SQLite，重启后上滚继续翻阅 |
| 搜索与统计 | 全文搜索（中文 1 个字起）、单场统计，导出 CSV／TXT／JSONL |
| 屏蔽与高亮 | 按关键词或用户 UID 设置，作用于实时和历史显示，不删除原始记录 |
| 合并重复弹幕 | 可选；短时间内的重复弹幕和表情合并为「原文 × 数量」 |

### 界面与效率

| 功能 | 说明 |
| --- | --- |
| 主题 | 深色、浅色或跟随系统；浅色可选粉白、嫩绿、丁香紫 |
| [布局方案](docs/layouts.md) | 把打开的房间、顺序、栏宽和画面存成方案，一键切换 |
| [设置搬运](docs/settings-transfer.md) | 分组导出和导入本地 JSON，导入前自动备份；不包含登录凭证 |
| [防误操作](docs/interaction.md) | 有预约或付款进行中时，关窗口和刷新会先确认；只允许一个实例 |
| [首次启动引导](docs/onboarding.md) | 只在第一次打开时出现，之后可在「设置 → 使用说明」重看 |

## 快速开始

### 下载使用

1. 在 [Releases](https://github.com/JonasWooh/LaplaceChatNexus/releases) 下载对应版本：
   - **免安装版** `LapChatNexus-<版本>-win-x64.zip`：完整解压一次，之后直接运行其中的 `LapChat Nexus.exe`。
   - **安装版** `LapChatNexus-<版本>-win-x64-Setup.exe`：安装到当前用户，从快捷方式启动。
2. 在顶栏输入直播间号或链接，添加直播间。
3. 需要发弹幕、送礼物或看关注列表时，再用哔哩哔哩 App 扫码登录。

### 从源码运行

需要 [Bun](https://bun.sh)，在项目目录执行：

```sh
bun --version
bun install --frozen-lockfile
bun node_modules/electron/install.js   # 如果安装依赖时没有下载 Electron 二进制
bun run dev
```

## 快捷键

| Windows | macOS | 作用 |
| --- | --- | --- |
| `Ctrl+L` | `⌘L` | 定位到房间号输入框，聚焦时打开左侧直播导航 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | `⌃Tab` / `⌃⇧Tab` | 切换到下一个／上一个直播间 |
| `Alt+1…9` | `⌥⌘1…9` | 定位并展开第 1–9 个直播间的弹幕输入框 |
| `↑` / `↓` | `↑` / `↓` | 在弹幕输入框调出发过的内容 |
| `Alt+F` | `⌥⌘F` | 聚焦当前直播间，再按一次或按 Esc 退出 |
| `Alt+W` | `⌥⌘W` | 进入或退出监控室 |
| `Alt+R` | `⌥⌘R` | 重新连接当前直播间 |
| `Alt+D` | `⇧⌘D` | 打开或关闭收藏动态 |
| `Ctrl+Shift+1…9` | `⌃⇧1…9` | 切换布局方案 |
| `Ctrl+Alt+L` | `⌥⌘L` | 锁定或解锁置顶弹幕窗（全局） |
| `Ctrl+,` | `⌘,` | 打开设置 |
| `Ctrl+R` | `⌘R` | 重新加载界面 |
| `Esc` | `Esc` | 关闭最上层的面板、对话框或表情框 |

完整列表也在「设置 → 快捷键」里。

## 隐私与本机数据

- 登录 Cookie 用 Electron `safeStorage` 加密后保存在本机，不会上传给开发者或第三方。
- 应用没有遥测；主进程和界面都不向 B 站以外的业务地址发送数据。
- 本地历史记录默认关闭，由你决定是否保存，可按房间清空。
- 直播画面由主进程通过自定义协议 `laplace-stream://` 转发，画面增强在本机完成，不上传画面。

数据目录由 Electron 的 `app.getPath('userData')` 决定。「设置 → 关于」可以打开实际目录。默认路径如下。

- Windows 为 `%APPDATA%\laplace-chat-local`。
- macOS 为 `~/Library/Application Support/laplace-chat-local`。登录加密使用当前用户的钥匙串，开发版首次访问时可能显示系统授权。跨系统复制 `session.bin` 后需要重新登录。

| 文件 | 内容 |
| --- | --- |
| `session.bin` | 登录信息（加密） |
| `settings.json` | 应用设置 |
| `history.sqlite` | 本地历史记录，可读的消息数据 |
| `ledger.sqlite` | 消费账本，只记录本应用发出的付款 |
| `overlay.json`、`popout.json` | 置顶弹幕窗和小窗的位置与样式 |

## 开发

### 常用命令

| 命令 | 作用 |
| --- | --- |
| `bun run dev` | 开发模式 |
| `bun run test` | 日常检查：类型检查 + 逻辑测试，不启动窗口 |
| `bun run test:all` | 完整回归：上述检查 + 全部后台集成场景 |
| `bun run test:integration -- --suite=chat,player` | 只跑指定的集成场景，可加 `--repeat=20` 复测 |
| `bun run test:desktop` | 桌面专项：会显示窗口、最小化恢复并进入全屏 |
| `bun run typecheck` | 只做类型检查 |
| `bun run build` | 编译到 `out/`，不生成应用包 |
| `bun run package` | 编译并生成 Windows x64 的 ZIP 和 Setup，输出到 `dist/` |

日常修改后用 `bun run dev` 体验、`bun run test` 检查，不需要编译生产版本。场景范围、报告位置和专项测试见 [本地测试](docs/testing.md)。

### 架构

```mermaid
flowchart TB
  subgraph R["渲染层 · React（同一份代码按地址 hash 分成四种页面）"]
    direction TB
    A["主界面"]
    P["播放器宿主<br/>#player"]
    O["置顶弹幕窗<br/>#overlay"]
    W["小窗<br/>#popout"]
  end
  B["preload · window.api"]
  subgraph M["主进程"]
    direction TB
    N["B 站接口<br/>登录 · 房间连接"]
    Y["发送 · 付款<br/>预约 · 独轮车"]
    S["SQLite<br/>历史 · 账本"]
    V["流代理<br/>laplace-stream://"]
  end
  R <--> B <--> M
```

主进程负责网络、文件、数据库、付款和原生窗口；界面只通过 preload 暴露的 `window.api` 调用，不直接访问这些资源。

```
src/
├─ main/           主进程：B 站接口、房间连接、付款、存储、播放与原生窗口
│  └─ bili/        登录、请求签名、房间、礼物与 SC、事件解析
├─ preload/        通过 contextBridge 暴露 window.api
├─ renderer/src/   React 界面：主界面、播放器宿主、置顶弹幕窗、小窗
└─ shared/         主进程与界面共享的类型、规则和 IPC 通道名
tests/             逻辑测试与后台集成场景
docs/              功能说明、设计取舍与发行记录
third-party/       随包分发的第三方资源及其许可
```

每个功能由哪些文件负责、它们怎样协作，见 [代码分区与工作逻辑](docs/architecture.md)。

### 打包

`bun run package` 先编译，再把 Electron 运行时一起打包，在 `dist/` 生成：

| 产物 | 用法 |
| --- | --- |
| `LapChatNexus-<版本>-win-x64.zip` | 免安装版，完整解压一次后运行 `LapChat Nexus.exe` |
| `LapChatNexus-<版本>-win-x64-Setup.exe` | 安装版，安装到当前用户 |
| `win-unpacked/` | 解包目录，可直接运行，需保留同目录的其他文件 |

在 macOS 上运行 `bun run package:mac` 会为 Apple Silicon（`arm64`）和 Intel（`x64`）各生成一份 `dist/LapChatNexus-<版本>-mac-<架构>.dmg` 和 `.zip`。可用 `bun run package:mac --arm64` 或 `bun run package:mac --x64` 只构建一种架构。

双击 DMG 后可将应用拖到「应用程序」。ZIP 先完整解压。测试包使用本地 ad-hoc 签名和 Hardened Runtime。若 Gatekeeper 拦截来源已确认的测试包，尝试打开一次，再到「系统设置 → 隐私与安全性」对该应用选择「仍要打开」。

包内只有编译输出和运行依赖，不包含源码、测试结果或本机登录信息。单文件自解压版启动较慢，默认不生成；需要时执行 `bun run package:portable`。

### 平台与发行状态

- 当前版本 `0.2.6`，已在本机生成 Windows x64 的 ZIP 和 Setup，见 [0.2.6 发行记录](docs/release-0.2.6.md)。GitHub Releases 上最新的是 `v0.2.5`。
- Mac 移植支持源码开发、本地 Electron 检查和 macOS 13 及以上的测试包。具体硬件与验证范围见 [macOS 移植记录](docs/dev-macos-port-2026-11-27.md)。
- Mac 测试包未使用 Developer ID 签名或公证。自动更新未配置。
- 应用名称为 LapChat Nexus（2026-11-05 由 Laplace Chat Nexus 更名）。为兼容旧版本，安装标识和数据目录 `laplace-chat-local` 保持不变。

## 文档

| 想了解 | 入口 |
| --- | --- |
| 全部文档的分类和当前状态 | [文档导航](docs/index.md) |
| 每项功能的完整行为 | [功能细则](docs/features.md) |
| 功能为什么做、做到哪、明确不做什么 | [功能路线](docs/roadmap.md) |
| 代码结构与模块协作 | [代码分区与工作逻辑](docs/architecture.md) |
| 检查命令、场景与报告 | [本地测试](docs/testing.md) |
| 启动与高弹幕量下的性能 | [启动测量](docs/startup.md)、[性能检查](docs/performance.md) |

## 致谢

- 弹幕连接：[@laplace.live/ws](https://github.com/laplace-live/ws)（MIT）
- 直播播放：[mpegts.js](https://github.com/xqq/mpegts.js)
- 画面增强：[Anime4K](https://github.com/bloc97/Anime4K)、[anime4k-webgpu](https://github.com/Anime4KWebBoost/Anime4K-WebGPU)、AMD FidelityFX CAS
- 图标：[Lucide](https://lucide.dev)
- 风险词典来源及各项许可见 [third-party/](third-party/)

本仓库目前没有附带许可证文件。
