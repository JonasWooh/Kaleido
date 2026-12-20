# Kaleido 1.3.9

2026-12-20 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.9) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.9) · [上一版 1.3.8](release-1.3.8.md)

**Kaleido 1.3.9 可以在原弹幕的「+1」按钮上查看发送进度和结果，也可以直接按住画面拖动播放器小窗。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.9/Kaleido-1.3.9-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.9/Kaleido-1.3.9-win-x64-Setup.exe) | 117.76 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.9/Kaleido-1.3.9-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.9/Kaleido-1.3.9-win-x64.zip) | 148.29 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.8**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.9 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.8 以来的变化

### 弹幕与表情

- 点击「+1」后，原按钮会显示等待、成功或异常图标。把鼠标停在按钮上可以查看具体提示。
- 复制弹幕时，结果提示保持单行。复制大表情时改用通知显示结果，表情和时间保持原位。
- 修复相邻的彩色气泡和图片气泡之间偶尔出现双倍间距的问题。
- 聚焦模式下，一批新消息到达后，从最新一条向上翻阅时不再突然跳过多行。

### 播放器小窗

- 按住画面就能拖动小窗。轻微移动不会打断双击全屏，拖动播放控件也不会带着窗口移动。
- Windows 显示缩放为 125% 或 150% 时，连续拖动画面不会让小窗越变越大。
- 小窗缩到最小时，仍能打开「更多」菜单和选择清晰度。

### 窄窗排版

- 删除本地记录时，房间列表里的日期和时间可以换行。
- 直播表情面板的宽度会随窗口收窄。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.8 相同。
- 更新保存在数据目录的 `updates/1.3.9/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。
- 应用内更新包 Kaleido-1.3.9-code.asar.gz 共 2430078 字节。
- 签名清单 Kaleido-1.3.9-update.json 共 416 字节。

## SHA-256

~~~text
2d443386f202a1b2cce8fd0d03b7976506fcc9b26ac34221731ae4c22c2fd3b6  Kaleido-1.3.9-code.asar.gz
0deb2dd0a1f48d97d95d87f57449f23a82ac7f53df26d0edc446eab37da4a5df  Kaleido-1.3.9-update.json
07ebcce957059dc409c3781a8669c377ddf83fd9e497c1d499c9422630886596  Kaleido-1.3.9-win-x64.zip
e52d0b0421f23363af70fbd5c9b8462702a52ff18f5a391c91d3a9706aa0a2e8  Kaleido-1.3.9-win-x64-Setup.exe
~~~

## 检查与边界

- 首轮悬停测试在聚焦栏淡入到 61% 时测量，粉色主题有 5 个图标未达到静止时的对比度要求。`5e54ce7` 改为等待真实工具栏加载并完全显示后测量，未调整对比度标准。`bun run test:changed` 通过，重跑 `bun run release check` 全量通过，耗时 544.67 秒，覆盖类型检查、1198 项逻辑测试和 26 组后台集成场景。
- 聊天场景检查「+1」等待、成功和异常反馈，以及复制大表情时的位置。历史记录场景对比普通和紧凑密度下气泡跨组与组内的间距。悬停检查覆盖主界面 2388 个状态、动态 88 个状态和播放器 284 个状态。
- Windows 隐藏窗口额外验证 100%、125%、150%、175%、200% 缩放下三种小窗尺寸。连续移动 60 步，再往返 10 次，回到原位的尺寸与初始尺寸相同，保存的尺寸未累积变大。不同位置读回的尺寸相对初始值最多相差 2 个逻辑像素。
- 版本提交 `e7b3b95` 通过 `bun run release version` 和 `bun run test:changed`。工作区干净时运行 `bun run package`，安装版 123,481,217 字节，免安装版 155,496,970 字节。`bun run release sums 1.3.9` 确认四份产物来自同一次打包，清单签名有效。
- `bun run release smoke` 通过。临时配置下窗口创建后 1244 ms 页面就绪，两个后台进程可用，退出时保存设置。Electron 提示 console-message 旧参数将来会移除。
- GitHub 标签 `v1.3.9` 对应 `e7b3b95`。CNB 同步并验证全部附件及 latest.json，国内下载页提交 `1eea7a6`。
- `bun run release verify 1.3.9` 通过。两源四份产物均匹配校验文件。模拟 1.3.8 从 GitHub、CNB 下载更新分别耗时 0.25 秒、3.25 秒，签名和压缩前后两层 SHA-256 均通过，启动器选择 1.3.9（归档 8,134,555 字节）。不同指纹只收到发布页，当前版本不重复提示。
- 仅发布 Windows x64。未运行安装向导或可见桌面测试，未实际跨屏拖动、真实付款或验证 macOS。测试环境没有可用的 WebGPU 显卡，超分和补帧仅验证回退原画。模拟直播连接延迟 3 秒且录制提前中断时，回到直播的画面停留约 1.87 秒后恢复。
