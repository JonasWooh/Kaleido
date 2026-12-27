# Kaleido 1.3.11

2026-12-24 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.11) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.11) · [上一版 1.3.10](release-1.3.10.md)

**下拉框文字和箭头之间留出了更多空间。播放器变窄时，仍能从「更多」调整延迟和清晰度。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.11/Kaleido-1.3.11-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.11/Kaleido-1.3.11-win-x64-Setup.exe) | 117.76 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.11/Kaleido-1.3.11-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.11/Kaleido-1.3.11-win-x64.zip) | 148.30 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.10**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.11 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.10 以来的变化

### 播放器

- 调整「低延迟」和清晰度等下拉框的左右留白，箭头与边框之间留出间距。字号和高度保持原样。
- 播放栏根据按钮和最长选项的实际宽度安排控件。空间不足时先收起缓冲秒数，再依次把延迟模式、清晰度移入「更多」。拉宽后，选项回到播放栏，保留之前的选择。
- 窄窗和置顶小窗里的播放按钮保留点击区域。回看时仍可直接回到直播。
- 聚焦模式的音量按钮旁新增收听开关。窗口较窄时保留耳机图标，点击即可收听或静音。

### 表单与筛选

- 统一录像、设置、监控室、消费账本和记录工具等位置的下拉箭头间距。
- 主播名、直播场次和分区等长选项用省略号收尾，鼠标悬停可查看完整文字。粉丝牌列表选择直播间时，房间号排在名字前面，方便区分同名主播。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.10 相同。
- 更新保存在数据目录的 `updates/1.3.11/` 下。实际运行版本见「设置 → 关于」。

- 应用内更新包 `Kaleido-1.3.11-code.asar.gz` 共 2,432,945 字节。
- 签名清单 `Kaleido-1.3.11-update.json` 共 418 字节。

## SHA-256

~~~text
f61ee94051d653cc7cd18fc853a2daf16f760e79f33b5a438c77ed6678a706ec  Kaleido-1.3.11-code.asar.gz
07b4863145e6bac452935c2f125da53fa8808ee774b90a79d7ee7f12c0dffad4  Kaleido-1.3.11-update.json
2babaffb3951fb427807f6bf1903cd3185d771ce9d3385e1c6c91887c3210283  Kaleido-1.3.11-win-x64.zip
c5b71795460790c40dd29eecc05d18a08cee3b225e6eefd955c0b38e48e85117  Kaleido-1.3.11-win-x64-Setup.exe
~~~

## 检查与边界

- 在原生 Windows x64 普通用户会话执行 `bun run release check`，579.01 秒通过类型检查、1,198 项逻辑测试和全部 26 组后台集成测试。四种配色下检查主界面 2,384 个、动态 88 个和播放器 304 个悬停状态。使用模拟直播和隔离数据。
- 首次 SSH 服务会话启用了还原文件特权，导致临时目录的拒写测试失效。其 1024×768 桌面还会裁小测试窗口，造成列表分块和悬停检查失败。上版 1.3.10 可复现同样的分块测量结果。切回普通用户会话后原断言通过。版本提交上又独立复测了历史、排版和悬停。
- 另用 Mac 运行 Windows 分支时，先后遇到回看连接数与监控室控件淡出失败，原因未确定。Windows 原生全量检查通过。模拟回到最新时，独立连接延迟 1.5 秒且录像继续的场景画面连续。未在真实直播中进行长时间验证。
- 版本提交 `3b3ac0f` 通过版本与变更检查。在干净的 Windows 工作区运行 `bun run package`。安装版 123,483,395 字节，免安装版 155,499,959 字节。在 Windows 和 Mac 分别执行 `bun run release sums 1.3.11`，两份校验清单一致，ZIP 内归档与签名清单匹配。
- `bun run release smoke` 通过。临时配置下窗口创建后 716 毫秒页面就绪，两个后台进程可用，退出时保存设置。未运行安装向导、可见桌面测试或真实显卡上的画面增强测试。后台无 WebGPU，只验证了保留原画的行为。
- GitHub 标签 `v1.3.11` 指向 `3b3ac0f`，仍为 Latest。CNB 已回读全部附件及最新版本的 `latest.json`，国内下载页提交为 `e469c4b`。
- Windows 的完整发布后核验进程两次意外退出，原因未确定。用同一份 Windows 代码和构建产物在 Mac 执行 `bun run release verify 1.3.11` 通过。GitHub 和 CNB 各四份产物与校验清单一致。模拟 1.3.10 下载更新分别耗时 0.27 秒和 3.08 秒，签名及两层 SHA-256 均通过，启动器选中 1.3.11（归档 8,144,561 字节）。
- 在 Windows 原生环境另用隔离目录直接运行本版的更新检查、下载安装和启动版本选择模块。两个来源均能下载 2,432,945 字节的签名更新，启动器都选择 1.3.11。不同指纹只提供发布页，同版不重复提示。未实际更新用户的 Windows 安装。
