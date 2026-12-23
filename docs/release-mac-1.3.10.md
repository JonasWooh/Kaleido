# Kaleido 1.3.10（Mac）

2026-12-23 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.10) · [上一版 Mac 1.3.9](release-mac-1.3.9.md)

**聚焦模式现在可以拖动调整弹幕栏和输入框，音量旁也能直接切换收听。Mac 版还修正了停留在设置页时可能引起窗口闪烁的整窗重绘问题。**

**已安装 Mac 1.3.4、1.3.5、1.3.6 或 1.3.9**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。无需重新安装。

## 下载 Mac 版

需要 macOS 13 或更高版本。可在苹果菜单的「关于本机」查看芯片或处理器。

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.10/Kaleido-1.3.10-mac-arm64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.10/Kaleido-1.3.10-mac-arm64.zip) |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.10/Kaleido-1.3.10-mac-x64.dmg) | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.10/Kaleido-1.3.10-mac-x64.zip) |

打开 DMG，把 Kaleido 拖进「应用程序」，或解压 ZIP 后打开 `Kaleido.app`。应用采用 ad-hoc 签名，未经 Apple 公证。首次打开时，macOS 可能要求在「系统设置 → 隐私与安全性」中确认「仍要打开」。

## 自 Mac 1.3.9 以来的变化

### 设置与看图

- 在直播播放期间打开设置，背景仍会变暗，去掉了会让整个窗口持续重绘的模糊效果。扫码登录、付款解锁和「独轮车」共用同一层遮罩，一起修正。
- 打开动态或评论中的大图时，也保留暗色遮罩并去掉背景模糊。图片的缩放、拖动和翻页操作不变。

### 聚焦模式

- 左右拖动画面与弹幕之间的分隔线可调整弹幕栏宽度。上下拖动输入区上边缘可调整输入框高度。双击分隔线可单独恢复默认值。
- 各直播间共用聚焦布局。缩小窗口时，栏宽和输入框高度会随可用空间调整。放大后恢复原先的选择。翻阅弹幕时调整栏宽，尽量让正在读的消息留在原位。
- 输入框默认高度为 96 像素。高度低于 88 像素时，输入框和发送按钮排成一行。
- 音量旁增加「收听」开关。窄窗下保留耳机图标，点击即可收听或静音。

## 应用内更新

本版合入了 `main` 的 [Windows 1.3.10](release-1.3.10.md) 和后续的[聚焦收听开关](https://github.com/JonasWooh/Kaleido/commit/8892ab123e4c01c11d84bd312996aae7d1ff7299)，同步到 `a50c5f8`。Mac 运行指纹为 `77ec3cb26e3761e3`，与 Mac 1.3.9 相同。应用内更新保留原有安装包，运行版本以「设置 → 关于」为准。

## 设置页排查记录

Mac 1.3.9 的公共对话框在 `.modal-dialog::backdrop` 上做 6 像素的背景模糊，图片查看器在 `.image-viewer-backdrop` 上做 10 像素的背景模糊。Mac 样式已去掉顶栏、进场提示和社区抽屉的同类效果。这次把剩下两处也纳入 `styles/mac.css`，共用样式和 Windows 外观保持原样。

在 Mac 上用全透明、不接收输入和焦点的窗口播放四路本地 720p 视频，每个房间每秒新增 5 条模拟弹幕。等打开动画结束后，每次记录 3 秒合成事件。在下面的测试中，整窗重绘指每帧只剩一个候选图层，同时记录到整个窗口的绘制通道。保留多个图层时，局部内容仍可单独重绘。

| 场景 | 1.3.9 整窗重绘帧数 / 总帧数 | 修正后 |
| --- | ---: | ---: |
| 聚焦模式，设置停在「外观」 | 90 / 90 | 0 / 90 |
| 同一窗口，停留 15 秒后再测 | 90 / 90 | 0 / 90 |
| 切到「弹幕与礼物」 | 90 / 90 | 0 / 89 |
| 关闭设置 | 0 / 89 | 0 / 90 |
| 单独叠加图片查看器遮罩 | 90 / 90 | 0 / 90 |

- 在多栏模式依次打开全部 10 个设置分类，修正后 899 帧均保留多个图层。随后保持「外观」页打开，按开、关、关、开、关切换背景模糊。开启时 179 帧全部整窗重绘，关闭时 269 帧均保持分层。暗色遮罩的颜色和透明度一直相同。
- 在实际设置窗口和从评论打开的图片查看器上增加了回归测试。两条检查在旧样式上分别读到 `blur(6px)` 和 `blur(10px)`，修正后都读到 `none`。
- 聚焦模式停留期间，修正前后各截取设置面板内部 30 次，均与各自首帧逐像素相同。截图只能读到应用画出的内容。测试确认了持续整窗重绘的触发条件和修正效果，未直接记录到屏幕上的偶发闪烁。

## 发布文件

| 文件 | 大小 | 字节数 |
| --- | ---: | ---: |
| `Kaleido-1.3.10-code.asar.gz` | 2.32 MiB | 2,433,930 |
| `Kaleido-1.3.10-update-mac.json` | 418 B | 418 |
| `Kaleido-1.3.10-mac-arm64.dmg` | 116.21 MiB | 121,853,800 |
| `Kaleido-1.3.10-mac-arm64.zip` | 112.53 MiB | 117,995,937 |
| `Kaleido-1.3.10-mac-x64.dmg` | 123.26 MiB | 129,250,458 |
| `Kaleido-1.3.10-mac-x64.zip` | 119.58 MiB | 125,391,120 |

[下载 SHA-256 校验清单](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.10/SHA256SUMS-1.3.10.txt)

~~~text
6da355b49cd2a013d659d1c73fe1fe85f76f43900112c9821e24e43f2a303ebd  Kaleido-1.3.10-code.asar.gz
2715280747c610a5e11b3208695b40d99cc1917cdda7771b5e1bd2c1dbe6ed94  Kaleido-1.3.10-update-mac.json
0c1b5928c1ab2f4cb58d9ee34ae7e4d070205aa87df2ec574c4f0d7deb559490  Kaleido-1.3.10-mac-arm64.dmg
f27333461598d6c0780a1ae24fffa8c7a72798cb47f741f9dd4d1d1515784aeb  Kaleido-1.3.10-mac-arm64.zip
d26384d20210968e24a66118183a996b32a1d497534aef5280555f44aefa484e  Kaleido-1.3.10-mac-x64.dmg
e16d1fd37acca6a39cc415229959b30e4cb7ab5b19291633a9671777695c007e  Kaleido-1.3.10-mac-x64.zip
~~~

## 发布验证

- `mac-v1.3.10` 指向 [`bf12a53`](https://github.com/JonasWooh/Kaleido/commit/bf12a53a1b1a1a2b5c10834bb00bdba3c7aa59b6)。版本号随 Windows 1.3.10 合入，版本提交只更新了 Mac 下载链接和本记录。Windows 最新发布仍为 `v1.3.10`。两端同步的 [`a50c5f8`](https://github.com/JonasWooh/Kaleido/commit/a50c5f80793d6d768142cf5127fd5be61dbb8b8b) 补齐了独立运行多路视频实验需要的回看模块。Windows 分支在 Mac 上通过类型检查和 1,194 项逻辑测试。
- Apple 芯片 Mac 上，合并和修正后的 [`3a5b9db`](https://github.com/JonasWooh/Kaleido/commit/3a5b9db282eaf4638d928c05610cfa065ed4c2f5) 通过 9 组变更检查。`bun run release check --mac` 用时 533.34 秒的全量测试通过，含类型检查、1,204 项逻辑测试和 26 个后台集成场景。另有 4 项 Windows 专属测试跳过。使用本地模拟直播、账号和订单。后台环境未提供 WebGPU，超分和补帧仅验证了不可用时能继续显示原画。
- 在版本提交上重新安装锁定依赖，复核运行指纹后构建签名更新包以及两种架构的 DMG 和 ZIP。两个 DMG 均通过磁盘映像校验并只读挂载。四份完整包均通过严格签名、架构、版本和最低系统版本检查。四份 `app.asar` 均与更新包解压所得的 8,142,316 字节逐字节相同，SHA-256 为 `2e19d7b1dad0557a1e43cbe692deef709f2cfed86ed6dc8778d360dfaafa17a6`。更新包和两份 ZIP 中的归档分别通过 `bun run release smoke --mac`。
- 从上一版 Apple 芯片 ZIP 取出 1.3.9 的程序归档，在隐藏 Electron 和独立数据目录内模拟已安装环境。本地测试用发布清单和签名包响应更新请求。在「设置 → 关于」点击「检查更新」「下载并更新」，再启动同一旧版入口，确认 1.3.10 运行且试运行标记已清除，更新文件与发行归档一致。升级前后分别打开全部 10 个设置分类，遮罩从 `blur(6px)` 变为 `none`。
- 正式发布到 GitHub 后，`bun run release verify 1.3.10 --mac` 回下载校验通过。六份产物与本地和 SHA-256 清单一致。以同指纹的 1.3.9 检查时可直接更新，下载耗时 0.27 秒，签名、压缩前后的 SHA-256 和启动版本选择均正确。不同指纹只收到发布页链接，1.3.10 不重复提示更新。
- 隔离运行的 1.3.9 在发布前后直接请求 GitHub 标签列表时均连接超时，未完成旧版应用在线下载的端到端验证。独立运行的 Electron 网络请求也出现超时，同机 Bun 和 Node 请求成功，原因未确定。未操作「应用程序」里的实际安装，未运行前台桌面测试或 Intel 真机试用。
