# Kaleido 1.3.10

2026-12-22 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.10) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.10) · [上一版 1.3.9](release-1.3.9.md)

**Kaleido 1.3.10 支持在聚焦模式下拖动分隔线，调整弹幕栏宽度和输入框高度。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.10/Kaleido-1.3.10-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.10/Kaleido-1.3.10-win-x64-Setup.exe) | 117.76 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.10/Kaleido-1.3.10-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.10/Kaleido-1.3.10-win-x64.zip) | 148.29 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.9**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.10 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.9 以来的变化

### 聚焦模式

- 左右拖动画面与弹幕之间的分隔线，调整弹幕栏宽度。上下拖动输入区上边缘，调整输入框高度。双击任一分隔线，单独恢复该项默认值。
- 输入框默认从 40 像素增高到 96 像素。上方写弹幕，下方选表情、看字数和发送。拖到低于 88 像素时，自动切回单行布局。
- 调整高度时，靠近 64、96、144 和 192 像素会轻微吸附。用 Tab 选中分隔线后，也可按方向键微调，按 Home 恢复默认。
- 所有直播间共用聚焦布局。缩小窗口时自动限制尺寸，放大后恢复之前的选择。普通模式的栏宽和输入框保持原样。

### 弹幕阅读

- 翻阅历史时调整弹幕栏宽度，尽量让正在看的消息留在原位。
- 减少密集弹幕后第一次向上滚动时跳过多行的情况。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.9 相同。
- 更新保存在数据目录的 `updates/1.3.10/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。
- 应用内更新包 Kaleido-1.3.10-code.asar.gz 共 2431331 字节。
- 签名清单 Kaleido-1.3.10-update.json 共 418 字节。

## SHA-256

~~~text
bfee76987a14dc95885ac34cefe60db43eb511ebed8a491d49f4542edf4664b5  Kaleido-1.3.10-code.asar.gz
f0589a209adf33393aac2ddde060c1f0b7f1846ad84132aa7a868a9dd25cd538  Kaleido-1.3.10-update.json
984c013504bbf313866293673adfd81d201b3c4ce67878ca8683a89a8a72191b  Kaleido-1.3.10-win-x64.zip
3259cfc871959bae05dc85e4ada1d57513f50f5e9c7157dfc99f68542e019182  Kaleido-1.3.10-win-x64-Setup.exe
~~~

## 检查与边界

- `bun run release check` 全量通过，耗时 545.68 秒，覆盖类型检查、1,198 项逻辑测试和 26 组后台集成场景。四套配色下检查了主界面 2,384 个、动态 88 个和播放器 284 个悬停状态。
- 交互测试覆盖鼠标拖动、输入区收起与展开、输入焦点和草稿、窗口变窄后恢复宽度、聚焦切房和双击重置。关闭浏览器原生滚动锚定后，调宽弹幕栏仍保持首条可见消息的位置。密集消息后首次上滚 18 像素的回归用例通过。
- 版本提交 `0b019fa` 通过 `bun run release version` 和 `bun run test:changed`。在干净工作区执行 `bun run package`，生成安装版 123,482,321 字节、免安装版 155,498,239 字节。`bun run release sums 1.3.10` 确认四份产物来自同一次打包，更新清单签名有效。
- `bun run release smoke` 通过。临时配置下窗口创建后 728 ms 页面就绪，两个后台进程可用，退出时保存设置。Electron 提示 console-message 旧参数将来会移除。
- 仅发布 Windows x64。没有运行安装向导、可见桌面测试或真实直播长时间测试，未验证 macOS。测试环境没有可用的 WebGPU 显卡，超分与补帧只验证回退原画。模拟直播连接延迟 3 秒且录制提前中断时，回到直播的画面停留约 1.95 秒后恢复。
- GitHub 标签 `v1.3.10` 对应 `0b019fa`。CNB 已核验所有附件与 latest.json，国内下载页提交为 `3e0899b`。
- `bun run release verify 1.3.10` 通过。两源各四份产物均与 SHA256SUMS 一致。模拟 1.3.9 从 GitHub 和 CNB 下载更新分别耗时 0.25 秒、2.75 秒，签名和压缩前后两层 SHA-256 均通过，启动器选择 1.3.10（归档 8,139,698 字节）。不同指纹只收到发布页，当前版本不重复提示。
