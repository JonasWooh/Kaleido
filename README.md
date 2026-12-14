<div align="center">

<img src="build/icon.png" width="112" alt="Kaleido 图标：粉色圆角方框里三块白色屏幕彼此转开 60°，重叠处更白，中心实白，像一朵万花筒的花">

<h1>Kaleido</h1>

<p><strong>把多个哔哩哔哩直播间放进一个窗口：并排看弹幕、看画面、发弹幕，数据只留在本机。</strong></p>

<p>
  <img src="https://img.shields.io/badge/version-1.2.7-74bb45?style=flat-square" alt="版本 1.2.7">
  <img src="https://img.shields.io/badge/platform-Windows%20x64-0078d4?style=flat-square" alt="Windows x64">
  <img src="https://img.shields.io/badge/macOS-实验分支-8e8e93?style=flat-square&logo=apple&logoColor=white" alt="macOS 实验分支">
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

Kaleido 是一个给**观众**用的本地直播工具（Electron + Vite + React + TypeScript）。它同时连接多个直播间，把弹幕、礼物、醒目留言（SC）和直播画面排在一个窗口里，并提供发送、预约、录像、记录和搜索。

<table>
  <tr>
    <td width="33%" valign="top">
      <strong>多房间是核心场景</strong><br>
      每个直播间一栏，屏幕外的房间继续接收消息和播放；监控室把所有画面铺成一面墙。
    </td>
    <td width="33%" valign="top">
      <strong>付费动作永远要你确认</strong><br>
      付款功能默认关闭，按账号单独开启；每一笔赠送和 SC 都先核对金额，再由你点下确认。
    </td>
    <td width="33%" valign="top">
      <strong>数据只在本机</strong><br>
      登录信息加密保存，没有遥测，不向 B 站以外的地址发送业务数据。
    </td>
  </tr>
</table>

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
| SC 置顶栏 | 展示中的 SC 固定在弹幕上方，按 B 站服务器时间显示剩余时间，结束后移入「历史 SC」 |
| [直播画面](docs/player.md) | 栏内播放直播与轮播；多画面单声音或多声音，可选清晰度、延迟模式、仅听声音和小窗 |
| 监控室 | 把已打开房间的画面铺成画面墙：等分宫格、一大多小或自由排布；开播的房间自动播放，拖动格子即可换位，每个格子能直接发弹幕 |
| [聚焦模式](docs/focus.md) | 一个直播间占满窗口，画面在左、弹幕在右；其他房间保持连接，进出不重新加载 |
| [置顶弹幕窗](docs/overlay.md) | 透明、始终在最上层的弹幕小窗，可盖在游戏或播放器上；锁定后鼠标穿透 |
| [画面增强](docs/player.md#聚焦与全屏画面增强) | 聚焦或全屏时可选轻量增强（CAS 锐化）或动漫超分（Anime4K），各有弱、中、强三档；按住「对比」看原画；使用本机 WebGPU，显卡跟不上时自动降档 |
| 补帧 ×2（实验） | 聚焦或全屏时用本机显卡在每两帧之间补一帧，30 帧按 60 帧显示；可与超分同开，补帧开不了时超分单独继续；默认关闭 |
| [礼物、排行与抽奖](docs/gifts-rank-lottery.md) | 礼物提示不占弹幕列表，每个直播间可以单独收起别人送的礼物；查看在线榜和贡献榜；天选时刻和红包显示倒计时图标 |

### 互动

| 功能 | 说明 |
| --- | --- |
| 发送弹幕 | 按账号长度上限校验，同一直播间至少间隔 1.5 秒；回车发送，Shift+回车换行 |
| [直播表情](docs/emoticons.md) | 通用、房间、主播充电和账号装扮表情，带最近使用和未解锁条件 |
| 弹幕右键菜单 | 复制、+1、高亮、屏蔽；点击昵称打开用户卡片 |
| [直播列表与开播提醒](docs/community.md) | 本机收藏和 B 站关注列表；收藏及已打开的房间开播时提醒 |
| [收藏动态](docs/community.md) | 默认关闭，需登录；`Alt+D`（Mac 为 `⇧⌘D`）打开，浏览收藏主播的动态，看大图、点赞、看评论和发评论（可用 UP 的充电表情） |
| 粉丝牌 | 查看、佩戴或摘下已有粉丝牌 |
| [独轮车](docs/auto-send.md) | 重复发送文字或表情，或把长文本拆段发完；每次手动开始，失败或被屏蔽即暂停 |
| [预约弹幕](docs/reservations.md) | 在开播、改标题、主播发弹幕或指定时间发送一条弹幕 |

### 礼物与 SC

| 功能 | 说明 |
| --- | --- |
| 赠送礼物 | 电池礼物和背包礼物；有几款可选的礼物可以选「款式」，每款按自己的价格和上限核对；核对页列出收件主播、单价、合计和余额变化 |
| 发送 SC | 实时读取价格档位、字数和展示时长，留言直接写在按档位配色的预览卡里 |
| [预约 SC](docs/revenue.md#预约-sc) | 触发后复核直播状态、档位、资格和余额，倒计时 10 秒（可取消）才付款 |
| [消费账本](docs/revenue.md#消费账本) | 本应用发出的每笔付款自动记到本机，可筛选、导出 CSV、设置月度提醒线 |

> [!IMPORTANT]
> 付款功能默认关闭，每个账号第一次使用前要勾选风险说明才能开启，换账号需要重新开启。付款确认默认聚焦「取消」，回车不会付款；合计达到 ¥100 时还需手动输入金额。同一时间只处理一笔，超时不重试。大航海等特殊购买不在客户端内处理，点击后在浏览器打开 B 站直播间。详见 [发送功能说明](docs/revenue.md)。

### 录像、记录与搜索

| 功能 | 说明 |
| --- | --- |
| [录像](docs/recording.md) | 把直播流原样存成视频文件，不重新编码，不打开画面也能录；开始前在小面板里选这一次的画质和分段，并提示是否开播和剩余空间；还没开播时点了会等到开播再录下一场；「开播自动录像」在同一个面板里随时开关，最多同时 8 路 |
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

1. 在 [Releases 的 v1.2.0](https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.0) 下载安装包（之后的 1.2.1 至 1.2.7 只有应用内更新用的文件，装好 1.2.0 后在 设置 → 关于 里更新到最新的）：
   - **免安装版** `Kaleido-<版本>-win-x64.zip`：完整解压一次，之后直接运行其中的 `Kaleido.exe`。
   - **安装版** `Kaleido-<版本>-win-x64-Setup.exe`：安装到当前用户，从快捷方式启动。
2. 在顶栏输入直播间号或链接，添加直播间。
3. 需要发弹幕、送礼物或看关注列表时，再用哔哩哔哩 App 扫码登录。

之后的更新在 设置 → 关于 →「检查更新」里看：只改了应用自身代码的版本可以点「下载并更新」（几 MB，下次启动生效，启动不了会自动退回）；改动了底层组件的版本会提示到这里重新下载安装。这个功能从 1.2.0 开始有，从 1.1.0 或更早的版本升级需要手动安装一次。

Mac 版还没有发布过安装包，目前要从这个分支的源码运行，或自己打测试包，见「平台与发行状态」。

> [!NOTE]
> `v1.1.0` 是 Releases 上第一个以 Kaleido 为名的版本。更早的 `v0.2.5` 那时还叫 Laplace Chat Nexus（文件名 `LaplaceChatNexus-…`），0.2.6 改名 LapChat Nexus，1.0.0 起叫 Kaleido（0.2.6 和 1.0.0 没有发布）。从旧版升级后，第一次启动会把旧数据自动搬到新目录；安装版会和旧版各占一个安装项，旧版需要手动卸载一次，卸载不删数据。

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

在监控室里：`1 … 9` 切换声音，方向键移动选择，`Enter` 进入聚焦，`F` 全屏，`Shift+方向键` 和相邻格子换位（一大多小里换到大画面），`T` 或 `Alt+1 … 9`（Mac 为 `⌥⌘1…9`）在格子里发弹幕。完整列表也在「设置 → 快捷键」里。

## 隐私与本机数据

- 登录 Cookie 用 Electron `safeStorage` 加密后保存在本机，不会上传给开发者或第三方。
- 应用没有遥测；主进程和界面都不向 B 站以外的业务地址发送数据。「设置 → 关于」里的检查更新只向 GitHub 查询版本；每天自动检查默认关闭，打开后才会自己去查。检查不会下载任何东西，更新只在你点「下载并更新」后从这个项目的 GitHub 发布下载，校验签名后才使用。
- 本地历史记录默认关闭，由你决定是否保存，可按房间清空。
- 直播画面由主进程通过自定义协议 `kaleido-stream://` 转发，画面增强和补帧在本机完成，不上传画面。

数据目录由 Electron 的 `app.getPath('userData')` 决定，「设置 → 关于」可以打开实际目录，数据不会打进应用包。默认路径如下，旧版的 `laplace-chat-local` 会在升级后第一次启动时整体搬过来。

- Windows 为 `%APPDATA%\Kaleido`。
- macOS 为 `~/Library/Application Support/Kaleido`。登录加密使用当前用户的钥匙串，条目名随应用名变为「Kaleido Safe Storage」，所以从更名前的 Mac 版本升级后需要重新扫码登录一次，其余数据不受影响。开发版首次访问钥匙串时可能显示系统授权。跨系统复制 `session.bin` 后需要重新登录。

弹幕记录可以在 设置 → 记录与缓存 里改放到别的文件夹，缓存也在那里查看和清理：

| 文件 | 内容 |
| --- | --- |
| `session.bin` | 登录信息（加密） |
| `settings.json` | 应用设置 |
| `payment-consent.json` | 哪些账号开启了付款功能，与设置分开保存，不随设置导出 |
| `history.sqlite` | 本地历史记录，可读的消息数据 |
| `ledger.sqlite` | 消费账本，只记录本应用发出的付款 |
| `recorder.json` | 录像设置、开播自动录像的房间和正在等待开播的房间，不随设置导出 |
| `dynamics.json` | 收藏动态的本机状态 |
| `overlay.json`、`popout.json` | 置顶弹幕窗和小窗的位置与样式 |

录像文件默认保存在系统「视频」文件夹下的 `Kaleido` 目录，可以在 设置 → 直播画面 → 录像 里更换。

## 开发

### 常用命令

| 命令 | 作用 |
| --- | --- |
| `bun run dev` | 开发模式 |
| `bun run test` | 日常检查：类型检查 + 逻辑测试，不启动窗口 |
| `bun run test:changed` | 日常检查加上改动的文件对应的集成场景（样式改动量悬停，组件改动量悬停和排版）；push 前由钩子自动运行 |
| `bun run test:all` | 完整回归：上述检查 + 全部后台集成场景 |
| `bun run test:integration -- --suite=chat,player` | 只跑指定的集成场景，可加 `--repeat=20` 复测 |
| `bun run test:desktop` | 桌面专项：会显示窗口、最小化恢复并进入全屏 |
| `bun run test:text` | 文本语料检查（`tests/text-corpus.ts`） |
| `bun run typecheck` | 只做类型检查 |
| `bun run build` | 编译到 `out/`，不生成应用包 |
| `bun run package` | 编译并生成 Windows x64 的 ZIP 和 Setup，输出到 `dist/` |
| `bun run release unreleased` | 已推送、还没发布的提交；`check`、`sums <版本>`、`verify <版本>` 是发布前后的核对（`scripts/release.mts`） |
| `bun run release unreleased --mac` | 同一组命令加 `--mac` 就是 Mac 的发布线（`mac-v<版本>`、`dist/mac/`）；这个分支上只用带 `--mac` 的 |
| `bun run package:mac` | 只能在 macOS 上：生成 DMG 和 ZIP 测试包，输出到 `dist/` |
| `bun run package:code:mac` | Mac 的代码包和给 Mac 签名的清单，输出到 `dist/mac/`；需要签名私钥，不限系统 |
| `bun run icons:mac` | 重新生成 `build/icon.icns` |
| `bun run icons` | 按 `build/logo/logo.cjs` 重新生成图标（`build/icon.svg/png/ico` 与界面里的 `assets/logo.svg`） |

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
    V["流代理 · 录像<br/>kaleido-stream://"]
  end
  R <--> B <--> M
```

主进程负责网络、文件、数据库、付款、录像和原生窗口；界面只通过 preload 暴露的 `window.api` 调用，不直接访问这些资源。

```
src/
├─ main/           主进程：B 站接口、房间连接、付款、存储、播放与原生窗口
│  ├─ bili/        登录、请求签名、房间、礼物与 SC、事件解析
│  └─ recorder/    录像：保存直播流、分段与开播自动录像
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
| `Kaleido-<版本>-win-x64.zip` | 免安装版，完整解压一次后运行 `Kaleido.exe` |
| `Kaleido-<版本>-win-x64-Setup.exe` | 安装版，安装到当前用户 |
| `win-unpacked/` | 解包目录，可直接运行，需保留同目录的其他文件 |
| `Kaleido-<版本>-code.asar.gz`、`Kaleido-<版本>-update.json` | 应用内更新用的代码包和签名清单，和上面两个包一起传到同一个发布里 |

只改了应用自身代码的版本，可以只执行 `bun run package:code` 生成后两个文件；已安装的版本会在「检查更新」里直接下载它。这样的发布里没有安装包，发布说明要写明新用户去哪个版本下载安装。改了 Electron 版本、启动入口、图标或安装程序设置的版本必须用 `bun run package` 发完整包，旧版本会提示重新下载安装（两者由脚本算出的「底层指纹」自动区分，见 [roadmap](docs/roadmap.md) 的「应用内增量更新」）。清单用 `bun run update:key` 生成的私钥签名，私钥在仓库之外，丢失或泄露的后果见同一节。

推送不等于发布：已安装的 Windows 版只从 GitHub Releases 的最新发布取更新，Mac 版只看 `mac-v` 标签的发布。上面两段说的是 Windows，从 `main` 发布；这个分支上不执行 `bun run package` 和 `bun run package:code`。发布一个版本的完整步骤（判断能否只发代码包、版本提交、上传、发布后核对）见 [AGENTS.md](AGENTS.md) 的「提交与发布」和「macOS 分支」。

在 macOS 上运行 `bun run package:mac` 会为 Apple Silicon（`arm64`）和 Intel（`x64`）各生成一份 `dist/Kaleido-<版本>-mac-<架构>.dmg` 和 `.zip`。可用 `bun run package:mac --arm64` 或 `bun run package:mac --x64` 只构建一种架构。

双击 DMG 后可将应用拖到「应用程序」。ZIP 先完整解压。测试包使用本地 ad-hoc 签名和 Hardened Runtime。若 Gatekeeper 拦截来源已确认的测试包，尝试打开一次，再到「系统设置 → 隐私与安全性」对该应用选择「仍要打开」。

Mac 版从这个分支单独发布，不并回 `main`：标签是 `mac-v<版本>`，不占 GitHub 的「最新发布」。Mac 上的「检查更新」只看这些发布，Windows 只看最新发布，两边互不影响。只改了应用自身代码的 Mac 版本同样在应用内下载更新：`bun run package:code:mac` 在 `dist/mac/` 生成代码包和给 Mac 签名的清单 `Kaleido-<版本>-update-mac.json`，在保管私钥的电脑上执行，不限系统。发布步骤见 [AGENTS.md](AGENTS.md) 的「macOS 分支」，做法和取舍见 [Mac 发布线](docs/dev-macos-release-line-2026-12-13.md)。Mac 的图标用 `bun run icons:mac` 生成。

包内只有编译输出和运行依赖，不包含源码、测试结果或本机登录信息。单文件自解压版启动较慢，默认不生成；需要时执行 `bun run package:portable`。

<details>
<summary>内部测试版（<code>bun run package:internal</code>）</summary>

<br>

发给测试人员的内部测试版产物在 `dist/internal/`，文件名带 `internal`，不会覆盖 `dist/` 里的正式包。它和正式包是同一个应用，区别只有：设置 → 关于 里没有「项目主页」链接、版本后标注「内部测试版」，包里也没有打包工具按 git 远端生成的更新信息文件。脚本（[package-internal.mjs](scripts/package-internal.mjs)）打完包会扫描产物，发现仓库地址或所有者名就报错退出。`dist/` 不进仓库，内部测试版只留在本机。

</details>

### 平台与发行状态

- 当前版本 `1.2.7`（2026-12-13），只通过应用内更新发布，没有安装包，代码包发布在 [GitHub Releases](https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.7)，见 [1.2.7 发行记录](docs/release-1.2.7.md)；之前的 [1.2.6](docs/release-1.2.6.md) 和 [1.2.5](docs/release-1.2.5.md)（都在同一天早些时候）、[1.2.4](docs/release-1.2.4.md)（2026-12-11）、[1.2.3](docs/release-1.2.3.md)（2026-12-09）和 [1.2.2](docs/release-1.2.2.md)（2026-12-08）同样只有代码包，同一天早些时候的 [1.2.1](docs/release-1.2.1.md) 是第一个只通过应用内更新发布的版本；安装包用 `1.2.0`（2026-12-07，第一个可以在应用内更新的版本），它的 Windows x64 ZIP 和 Setup 发布在 [GitHub Releases](https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.0)，见 [1.2.0 发行记录](docs/release-1.2.0.md)。再上一个版本 [1.1.0](docs/release-1.1.0.md) 的 Windows x64 ZIP 和 Setup 发布在 [GitHub Releases](https://github.com/JonasWooh/Kaleido/releases/tag/v1.1.0)；[1.0.0](docs/release-1.0.0.md) 只在本机生成，没有发布。在 设置 → 关于 打开「每天自动检查一次新版本」后，应用每天检查一次 Releases 并提示新版本；这个开关在 1.1.0 里默认开启，之后的版本默认关闭。
- `main` 只配置并验收了 Windows x64。Mac 移植在 [`macos-port`](https://github.com/JonasWooh/Kaleido/tree/macos-port) 分支（本分支），单独发布：已合入 `main` 的 1.2.7，支持源码开发、本地 Electron 检查和 macOS 13 及以上的测试包（ad-hoc 签名、未公证）。Mac 还没有发布过版本；发布方式见 [Mac 发布线](docs/dev-macos-release-line-2026-12-13.md)。合入 1.2.4 时的范围、Mac 上的不同做法和验证结果见 [macOS 同步记录](docs/dev-macos-sync-2026-12-12.md)，移植本身见 [macOS 移植记录](docs/dev-macos-port-2026-11-27.md)。
- 未配置代码签名（Authenticode）。设置 → 关于 可以检查是否有新版本（向 GitHub 查询，自动检查默认关闭）：只改了应用自身代码的版本可在应用内下载并更新，更新包有自己的签名校验；其余版本需要自己下载安装。应用不会自己下载或安装任何东西。
- 应用名称为 Kaleido（2026-11-29 由 LapChat Nexus 更名），安装标识 `local.kaleido.desktop`，数据目录 `%APPDATA%\Kaleido`（macOS 为 `~/Library/Application Support/Kaleido`）。旧版的数据会自动迁移，旧版导出的设置文件照常可以导入；取舍见 [功能路线](docs/roadmap.md) 的「更名 Kaleido 与新图标」。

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
- 直播播放：[mpegts.js](https://github.com/xqq/mpegts.js)、[hls.js](https://github.com/video-dev/hls.js)
- 画面增强：[Anime4K](https://github.com/bloc97/Anime4K)、[anime4k-webgpu](https://github.com/Anime4KWebBoost/Anime4K-WebGPU)、AMD FidelityFX CAS
- 图标：[Lucide](https://lucide.dev)
- 风险词典来源及各项许可见 [third-party/](third-party/)

本仓库目前没有附带许可证文件。
