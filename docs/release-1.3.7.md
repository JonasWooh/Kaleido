# Kaleido 1.3.7

2026-12-20 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.7) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.7) · [上一版 1.3.6](release-1.3.6.md)

**Kaleido 1.3.7 修正了预约 SC 在退出确认期间仍可能付款的问题。往上翻弹幕时，聚焦预览也能停在正在读的位置。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.7/Kaleido-1.3.7-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.7/Kaleido-1.3.7-win-x64-Setup.exe) | 117.76 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.7/Kaleido-1.3.7-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.7/Kaleido-1.3.7-win-x64.zip) | 148.29 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.6**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.7 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.6 以来的变化

### 预约 SC 与直播间

- 打开退出确认框就暂停预约 SC 倒计时。即使当时正在读取付款信息，取消退出后也会重新倒数 10 秒。
- 把文件拖进窗口时，被拦下的跳转不再取消预约、退出全屏或中断小窗和置顶窗的画面。
- 只有平台明确返回房间不存在时才提示「没有找到直播间」。
- 佩戴粉丝牌失败后，可以从通知里重试。

### 弹幕与画面

- 回到最新弹幕后再向上翻，列表不再突然跳动。用触控板上翻聚焦预览时，新消息不再把列表拉回底部。
- 「复制」和「+1」按钮沿用所在行的底色。等待「+1」发送时，菜单里的同一操作也会暂时停用。
- 关闭消息时间后不再多留一行空白。高亮的 SC 卡片外圈加上金色描边。
- 栏内抽奖倒计时放在「本场排行」一行，放不下的合并显示为「+N」。小窗里的倒计时避开标题栏，监控室里优先显示播放控件。
- 单画面模式下，点击原房间的播放按钮不再挤掉后来播放的房间。

### 动态、评论与界面

- 评论草稿按账号保存。发送过程中继续输入的文字会保留，刷新第一页时也能看到刚发出的回复。
- 查看新动态时，只有列表顶部已经在眼前才省略新动态提示。
- 窗口变窄时，「登录状态未确认」收成图标。窗口宽度达到 700 像素时，通知会避开已打开的抽屉。
- 改善对比度主题下选中项的辨识度，保留账本卡片在鼠标悬停时的状态颜色。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.6 相同。
- 更新保存在数据目录的 `updates/1.3.7/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。
- 应用内更新包 Kaleido-1.3.7-code.asar.gz 共 2428124 字节。
- 签名清单 Kaleido-1.3.7-update.json 共 416 字节。

## SHA-256

~~~text
de8add3ef7b3e92eaeceb9213602a499d6359792bb828a30d39628d1e1b32fed  Kaleido-1.3.7-code.asar.gz
551a5c3ae1d558db18a7a4626048f248502a462f2f1be6c0f48a108c4ab7807a  Kaleido-1.3.7-update.json
c688f89058cc7a521a6855f7f9d0125af4c4441066df1240f6a816f5f1782295  Kaleido-1.3.7-win-x64.zip
35ee795fb7abf1333f877af762882eb8b5a18ba40dc7ce2c94debff5a3b97c95  Kaleido-1.3.7-win-x64-Setup.exe
~~~

## 检查与边界

- 首轮全量检查发现聚焦预览在上滑和新消息同时到达时可能不显示「回到最新」。`b79bf1f` 增加原行位置判断，覆盖连续换行消息与轻触未滚动两种情况。`bun run test:changed` 通过，重跑 `bun run release check` 全量通过，耗时 536.39 秒，包含类型检查、1197 项逻辑测试和 26 组后台集成场景。
- 版本提交 `8a65c43` 通过 `bun run release version`，工作区干净时运行 `bun run package`，安装版 123,479,885 字节，免安装版 155,495,825 字节。`bun run release sums 1.3.7` 确认四份产物来自同一次打包，签名清单验证通过。
- `bun run release smoke` 通过。临时配置下，窗口创建后 324 ms 页面就绪，两个后台进程正常，退出时保存设置。Electron 提示 console-message 旧参数将来会移除。
- GitHub 标签 `v1.3.7` 指向 `8a65c43`，CNB 镜像同步并验证全部附件及 latest.json，国内下载页提交 `3317aad`。
- `bun run release verify 1.3.7` 通过。两源四份产物均匹配校验文件。模拟 1.3.6 从 GitHub、CNB 下载应用内更新分别耗时 0.26 秒、2.73 秒，签名和压缩前后两层 SHA-256 均通过，启动器选择 1.3.7（归档 8,128,815 字节）。不同指纹只收到发布页，当前版本不重复提示。
- 未操作日常安装、运行安装向导或进行真实付款。未运行可见桌面测试，未人工核对多屏与不同缩放组合。无可用 WebGPU 显卡，超分和补帧仅验证回退原画。模拟直播连接延迟 3 秒且录制提前中断时，回到直播的画面停留约 1.93 秒后恢复。
