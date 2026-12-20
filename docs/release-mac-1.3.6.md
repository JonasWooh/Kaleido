# Kaleido 1.3.6（Mac）

2026-12-20 从 `macos-port` 上的版本提交 `bb99690` 发布，见 [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.6)。标签 `mac-v1.3.6`，不占 GitHub 的「最新发布」。代码基于 `main` 的 [1.3.6](release-1.3.6.md)，另含 `main` 上 1.3.6 之后、还没有随 Windows 发布的提交（到 `17fdccf`）。上一个 Mac 版为 [1.3.5](release-mac-1.3.5.md)。

**Kaleido 1.3.6 修好触控板上弹幕列表的两处滚动问题，并去掉打开「动态」时可能让整个窗口闪烁的背景模糊。**

**直接下载 Mac 版**

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.6/Kaleido-1.3.6-mac-arm64.dmg)（116.20 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.6/Kaleido-1.3.6-mac-arm64.zip)（112.52 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.6/Kaleido-1.3.6-mac-x64.dmg)（123.28 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.6/Kaleido-1.3.6-mac-x64.zip)（119.58 MiB） |

- **已安装 Mac 版 1.3.4 或 1.3.5**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **首次使用**　打开 DMG，把 Kaleido 拖进「应用程序」；或解压 ZIP 后运行 `Kaleido.app`。需要 macOS 13 及以上。两种方式都直接打开 1.3.6。
- **首次打开**　安装包是 ad-hoc 签名、未公证，要到「系统设置 → 隐私与安全性」选「仍要打开」。

## 自 Mac 版 1.3.5 以来的变化

### 只在 Mac 上的修正

- 打开「直播列表」「动态」「粉丝牌」抽屉时，背后的界面只变暗、不再虚化。原来的背景模糊让整个窗口在抽屉打开期间改由应用自己逐帧重画；有用户反馈整个应用的内容会闪烁一阵，打开「动态」时最常见。去掉后在开发模式下没有再出现，观察时间不长。
- 用窗口的绿色按钮进入系统全屏后，重新加载界面（`⌘R`，或界面崩溃后重新加载）不再被退出全屏。聚焦和监控室的「窗口全屏」按钮打开的全屏仍然会退出。

### 滚动（两个平台相同，Windows 尚未发布）

- 弹幕列表往下滚回最新之后再往上滚，不再跳一下停在一个固定的位置。触控板上最容易遇到。
- 聚焦模式直播导航里的弹幕预览，在消息不断的房间里用触控板慢慢往上滑，不再被新消息拉回底部。

### 其余（两个平台相同）

- Windows [1.3.6](release-1.3.6.md) 的全部修正：双击不再直接确认永久删除，登录文件被占用时不再被当成没登录，以及一批浅色配色下看不清的文字和按钮。
- 弹幕行上「复制」和「+1」的底板取所在行的颜色，浅色气泡上不再压着一块深色底板。
- 1.3.6 之后的一批修正：动态查询被回「未登录」时先复查登录再决定；评论草稿按账号保存，发送途中输入的字保留；画面在小窗或别处时，栏里的占位保持画面高度；+1 等待期间菜单项置灰；对比度主题下看得出选中项。

和 Windows 版的其余不同、Mac 上的做法和性能调整没有变，见 [1.3.4 的记录](release-mac-1.3.4.md)。

## 产物与运行

- Apple 芯片：`Kaleido-1.3.6-mac-arm64.dmg`（121,844,384 字节）和 `Kaleido-1.3.6-mac-arm64.zip`（117,990,076 字节）。
- Intel：`Kaleido-1.3.6-mac-x64.dmg`（129,269,101 字节）和 `Kaleido-1.3.6-mac-x64.zip`（125,385,249 字节）。
- 应用内更新使用 `Kaleido-1.3.6-code.asar.gz`（2.31 MiB，2,426,978 字节）和签名清单 `Kaleido-1.3.6-update-mac.json`（416 字节）。四份完整包与应用内更新包含同一份程序。
- Mac 的底层指纹为 `77ec3cb26e3761e3`，与 Mac 版 1.3.4、1.3.5 相同。指纹没有变，只发代码包也够；这次在 Mac 上发布，四份完整包一起打了，新用户直接装到 1.3.6。
- 更新保存在数据目录的 `updates/1.3.6/` 下，不改「应用程序」里的应用。实际运行版本见「设置 → 关于」。

## SHA-256

~~~text
292342b3b8804f8ffbf5f18594521fbc3b6e47377ac30026dc830e19462ea6cf  Kaleido-1.3.6-code.asar.gz
74d9cf7c3666ed44a2ca2d0e4a1380685aa3e553ce765e350d7b44411361c4ef  Kaleido-1.3.6-update-mac.json
9daac0aede59ccb7d6999645ee39f4558e1d2d90a291adacabd57db51b79a9b8  Kaleido-1.3.6-mac-arm64.dmg
40d9fed6e49316edf24596bca90572ed39a19c927413554d7aa0e4b739c366a9  Kaleido-1.3.6-mac-arm64.zip
c1d8c8c47c81bf7b6ae1ea4bc77934efa44401b5d4ca4bda7c7a68b1d1fa7d91  Kaleido-1.3.6-mac-x64.dmg
997c473970486c2d10b33f4f163fa23a918be6c7e1bea0b005e108dce51c6d30  Kaleido-1.3.6-mac-x64.zip
~~~

## 检查与边界

- `bun run release check --mac` 在合并提交 `5c5d62a`（版本提交之前的最后一个提交，版本提交只改 README 和发行记录）上通过，在 Mac 上运行：工作区干净、已推送；`bun run test:all` 的类型检查、1184 项逻辑测试和全部 26 个后台集成场景通过，合计 486.62 秒。付款使用模拟账号和订单。Mac 指纹 `77ec3cb26e3761e3`，和 `mac-v1.3.5` 相同。
- 这之前的几次运行里，`player` 场景一直在「画面在动」处失败。原因是检查本身：刚开始播放的画面会在第一帧上停一小会儿，隔 300 毫秒读两次都落在这一帧里；画面之后一直在动。检查改为读到变化为止（`17fdccf`），之后在这台 Mac 上单独跑 7 次通过 6 次，另一次卡在后面调整画面高度的一步，只出现过这一回，原因没有查。
- 检查前把一个未跟踪的文件 `src/main/bili/image.ts` 临时挪出了工作区：它和 `5c08f58` 删除前的版本逐字节相同，没有任何代码引用它，不进构建。
- 闪烁本身没有在测试窗口里复现：能测到的是抽屉打开期间每一帧都由 Chromium 重画整个窗口，去掉模糊后不再如此。「背景模糊是闪烁的原因」是按触发条件做的推断。
- 重新加载时保留系统全屏只有单元测试，没有在真实的系统全屏里试过。两处滚动修正在测试窗口里用模拟的精确滚轮验证，真实触控板上只有用户在开发模式下短时间试用。
- `main` 上的这几个提交没有在 Windows 上跑过完整检查：在这台 Mac 上 `main` 的 `risk-planner` 两项和 `fit` 场景本来就过不了。
- `bun run test:desktop`（会显示窗口）没有运行。
- `bun run release version --mac` 通过。签名私钥在仓库外，和 `src/main/update-key.ts` 的公钥配对（打包时只核对，未打印）。
- `bun run package:code:mac` 和 `bun run package:mac` 在版本提交 `bb99690` 上运行，之前先 `bun install --frozen-lockfile`。两个架构的应用都通过 `codesign --verify --deep --strict`，版本为 1.3.6；两个架构包里的 `app.asar` 和代码包解开后的档案逐字节相同（SHA-256 `cab60ea5…`）。
- `bun run release smoke --mac` 通过两次，一次用代码包，一次用完整包里的 `app.asar`。
- `bun run release sums 1.3.6 --mac`：四份完整包都在 `dist/mac/`。按它给出的命令发布，带 `--latest=false`，标签 `mac-v1.3.6` 指向 `bb99690`。
- `bun run release verify 1.3.6 --mac` 通过：`releases/latest` 仍是 Windows 的 `v1.3.6`，Windows 版看到的也是它；上传的六个文件与校验文件和 `dist/mac/` 一致。指纹相同的 1.3.5 得到「可在应用内更新」（2,426,978 字节），指纹不同的只得到发布页，已是 1.3.6 的查不到新版本。按 1.3.5 下载用时 0.28 秒，签名和两层 SHA-256 通过，启动时选中 1.3.6（档案 8,120,010 字节）。
- **装好的 Mac 版在应用内实际更新到这一版，还没有人做过**：上面是用应用里同一份检查和下载代码在命令行里跑的。也没有从 DMG 安装。
- 版本提交和这次记录推送时 `main` 的 `17fdccf`（`player` 场景的检查修正）还没有推到远端的 `main`：从这台 Mac 推 `main` 过不了 pre-push 钩子，它已经随合并在 `macos-port` 上。
