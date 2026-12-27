# Kaleido 1.3.12（Mac）

2026-12-27 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.12) · [上一版 Mac 1.3.11](release-mac-1.3.11.md)

**选中主播后，「加载更早的动态」会接着读这位主播的历史。大图两侧的箭头按下时也会留在原位。**

**已安装 Mac 1.3.4、1.3.5、1.3.6、1.3.9、1.3.10 或 1.3.11**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。更新包约 2.32 MiB，无需重新安装。

## 下载 Mac 版

需要 macOS 13 或更高版本。可在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-arm64.dmg)（116.20 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-arm64.zip)（112.53 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-x64.dmg)（123.27 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.12/Kaleido-1.3.12-mac-x64.zip)（119.58 MiB） |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 1.3.11 以来的变化

### 加载更早的动态

- 全部主播和每位主播分别记录翻页位置。切换到另一位主播或返回全部时，可以从各自上次读到的地方继续。
- 「又加载了几条」只统计当前列表能看到的新增动态。只看视频时，新读到的文字会留给「图文」和「全部」查看。切换筛选会清除上次加载的提示。
- 当前筛选下暂时没有卡片时，只要还有下一页就能继续加载。每次最多读取 5 页，本机仍保留最近 300 条。

### 查看大图

- 修复动态和评论大图左右箭头按下时向下跳动、松开后没有翻页的问题。整个圆形按钮保持原位，按下时只有内部箭头缩小。仍可按 ← 和 → 翻图。

## 应用内更新

本版基于 `main` 的 [Windows 1.3.12](release-1.3.12.md)。运行时指纹为 `77ec3cb26e3761e3`，与 Mac 1.3.11 相同。应用内更新保留原安装包，实际运行版本以「设置 → 关于」为准。

- 应用内更新包 `Kaleido-1.3.12-code.asar.gz` 共 2,435,578 字节。
- 签名清单 `Kaleido-1.3.12-update-mac.json` 共 418 字节。

## SHA-256

~~~text
3b81687acc27e9ecddb798f2116d9a601c18a1349ad4c12d90c65f06d3fcd5c3  Kaleido-1.3.12-code.asar.gz
a024904dd226eb3ba4291979a40adce6692c74d9ca0acf19407d482b9bc12d96  Kaleido-1.3.12-update-mac.json
a517e80ee6123905381a4237171a3be49bc17361cab876c668a86faf9b04a78a  Kaleido-1.3.12-mac-arm64.dmg
b721301a85df2a543cb03fffcf3f9dd5b8ccd2ef67dea4c0462d63073c340554  Kaleido-1.3.12-mac-arm64.zip
e85d7a2f6e0fff7d20c02ff5e567d5946b5891c14dd3bb4bd8e6c68d57638304  Kaleido-1.3.12-mac-x64.dmg
c196131dd9395e77de7073fa5a10f4a754a939671c369f53c7e7e6dbdfeba118  Kaleido-1.3.12-mac-x64.zip
~~~

## 检查与边界

- 在 Apple 芯片 Mac 上运行发布检查和 `bun run test:all`。类型检查、1,212 项逻辑测试和 26 组后台集成测试通过。全量测试所用源码树与 `7c98cbf` 逐字节相同，版本提交 `a2d7e33` 只更新了版本号和文档。已按 macOS 分支基线核对变更。
- 在独立目录用模拟动态接口接入实际的主进程、跨进程通信和列表。两轮测试中，单看主播时卡片从 2 条增至 4 条，只看视频时从 1 条增至 2 条，新增提示与卡片一致。两个箭头在 60 次按下和松开之间均未移动，每次切换一张。
- 两份 DMG 校验及只读挂载通过。DMG 和 ZIP 中共四份应用均通过严格签名、架构、版本号及最低系统版本检查，程序归档与更新包解压得到的 8,147,779 字节逐字节一致。更新包和两份 ZIP 的归档均在本机 Electron 上通过启动检查。
- B 站的匿名请求返回 `-352`，未验证真实登录账号的分页。未在 Intel 真机上运行，未实际安装 DMG，也未测试长时间真实直播和前台桌面交互。
- GitHub 标签 `mac-v1.3.12` 指向 `a2d7e33`，Windows 版 `v1.3.12` 仍为 Latest。`bun run release verify 1.3.12 --mac` 回下载核实六份产物、签名及压缩前后两层 SHA-256。不同运行时只提供发布页，已升级用户不会再收到同一版本。
- 另外在本机 Electron 和独立数据目录中，通过 1.3.11 的 Apple 芯片版程序归档模拟已安装应用。使用本地产物和 GitHub 正式地址各完成一次检查、下载和重新启动。两次均确认从旧入口加载 1.3.12，试运行状态已清除，更新文件与本地发行归档完全一致。未操作「应用程序」中的实际安装。
- 同一组位置和时长在上一版的 Mac 源码上点击 30 次，切换 17 次，按钮最多下移 24 像素。新旧版本对照都使用 Electron 注入的鼠标事件，数字仅表示这些测试点的结果。
