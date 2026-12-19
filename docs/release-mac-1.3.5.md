# Kaleido 1.3.5（Mac）

2026-12-19 从 `macos-port` 上的版本提交 `ffbd629` 发布，见 [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/mac-v1.3.5)。标签 `mac-v1.3.5`，不占 GitHub 的「最新发布」。代码基于 `main` 的 [1.3.5](release-1.3.5.md)。上一个 Mac 版为 [1.3.4](release-mac-1.3.4.md)。

**Kaleido 1.3.5 修好自己的弹幕上看不清的悬停按钮。这是第一个可以在应用内更新到的 Mac 版。**

**直接下载 Mac 版**

| 芯片 | DMG | ZIP |
| --- | --- | --- |
| Apple 芯片 | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.5/Kaleido-1.3.5-mac-arm64.dmg)（116.19 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.5/Kaleido-1.3.5-mac-arm64.zip)（112.52 MiB） |
| Intel | [下载 DMG](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.5/Kaleido-1.3.5-mac-x64.dmg)（123.25 MiB） | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/mac-v1.3.5/Kaleido-1.3.5-mac-x64.zip)（119.57 MiB） |

- **已安装 Mac 版 1.3.4**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **首次使用**　打开 DMG，把 Kaleido 拖进「应用程序」；或解压 ZIP 后运行 `Kaleido.app`。需要 macOS 13 及以上。两种方式都直接打开 1.3.5。
- **首次打开**　安装包是 ad-hoc 签名、未公证，要到「系统设置 → 隐私与安全性」选「仍要打开」。

## 自 Mac 版 1.3.4 以来的变化

和 Windows 1.3.5 相同，这次合并没有 Mac 专有的改动。

### 修正

- 给自己的弹幕设了浅色气泡时，鼠标停在自己的弹幕上，复制图标不再和底板混在一起看不见。
- 自己的弹幕没有 +1，悬停时的底板不再空出半块。
- 聚焦模式的弹幕预览里，自己的弹幕悬停时显示的时间同样不再跟气泡的文字色。

和 Windows 版的不同、Mac 上的做法和性能调整没有变，见 [1.3.4 的记录](release-mac-1.3.4.md)。

## 产物与运行

- Apple 芯片：`Kaleido-1.3.5-mac-arm64.dmg`（121,831,027 字节）和 `Kaleido-1.3.5-mac-arm64.zip`（117,981,239 字节）。
- Intel：`Kaleido-1.3.5-mac-x64.dmg`（129,236,513 字节）和 `Kaleido-1.3.5-mac-x64.zip`（125,376,413 字节）。
- 应用内更新使用 `Kaleido-1.3.5-code.asar.gz`（2.31 MiB，2,417,865 字节）和签名清单 `Kaleido-1.3.5-update-mac.json`（416 字节）。四份完整包与应用内更新包含同一份程序。
- Mac 的底层指纹为 `77ec3cb26e3761e3`，与 Mac 版 1.3.4 相同。指纹没有变，只发代码包也够；这次在 Mac 上发布，四份完整包一起打了，新用户直接装到 1.3.5。
- 更新保存在数据目录的 `updates/1.3.5/` 下，不改「应用程序」里的应用。实际运行版本见「设置 → 关于」。

## SHA-256

~~~text
ff3036ecc6402974097a7ea59c14cc4b1e971b56de4e556a72fcfe85c3857340  Kaleido-1.3.5-code.asar.gz
4323dbaefad575abc764b4485674869b65d6f70b92202d3fc8e4e928f5fc8564  Kaleido-1.3.5-update-mac.json
90a978d5eefaf8081e30d129a00f4697369b23150f47012221b65870351f25dd  Kaleido-1.3.5-mac-arm64.dmg
0419840bde950bceee0612c33bf18d39e7707b7e6cb5cf4ea62d47c91f3131fd  Kaleido-1.3.5-mac-arm64.zip
7574b3e46c1c7271b8eff0c93490f6129f197f5fad01886da354e1acac108282  Kaleido-1.3.5-mac-x64.dmg
30d8c3612a721da494c07106e096dfd04993677e48ece2b9a1e75f996e998f85  Kaleido-1.3.5-mac-x64.zip
~~~

## 检查与边界

- `bun run test:all` 在合并提交 `e971e9f`（版本提交之前的最后一个代码提交，版本提交只改 README 和发行记录）上通过，在 Mac 上运行：类型检查、1159 项逻辑测试和全部 26 个后台集成场景，合计 459.75 秒。付款使用模拟账号和订单。
- 这之前的一次运行里，`history` 在「第 2 页保持阅读位置」处失败一次：正在读的那一行从 247 像素落到 1541.75 像素，之后的场景没有跑到。单独连跑 6 次都通过，再跑全量也通过。这项检查和它测的代码这次合并都没有改，原因没有查到；当时电脑在使用中。
- 和 1.3.4 一样，测试用的 Electron 不使用真实的音频输出设备（`--disable-audio-output`），原因见 [1.3.4 的记录](release-mac-1.3.4.md)。
- 合并 `main` 有一处冲突，`docs/roadmap.md` 末尾两边各加了一节，都保留。启动入口和打包设置没有变，Mac 指纹仍是 `77ec3cb26e3761e3`；新样式没有加背景模糊，测试里没有写死的按键名。
- `bun run release check --mac --no-tests` 在合并提交上通过：工作区干净、已推送，指纹和 `mac-v1.3.4` 相同。`bun run release version --mac` 通过。签名私钥在仓库外，和 `src/main/update-key.ts` 的公钥配对（打包时只核对，未打印）。
- `bun run package:mac` 和 `bun run package:code:mac` 在版本提交 `ffbd629` 上运行，之前先 `bun install --frozen-lockfile`。两个架构的应用都通过 `codesign --verify --deep --strict`，版本为 1.3.5；两个架构包里的 `app.asar` 和代码包解开后的档案逐字节相同（SHA-256 `a3b85c66…`）。
- `bun run release smoke --mac` 通过两次，一次用完整包里的 `app.asar`，一次用代码包。
- `bun run release sums 1.3.5 --mac`：四份完整包都在 `dist/mac/`。按它给出的命令发布，带 `--latest=false`，标签 `mac-v1.3.5` 指向 `ffbd629`。
- `bun run release verify 1.3.5 --mac` 通过：`releases/latest` 仍是 Windows 的 `v1.3.5`，Windows 版看到的也是它；上传的六个文件与校验文件和 `dist/mac/` 一致。指纹相同的 1.3.4 得到「可在应用内更新」（2,417,865 字节），指纹不同的只得到发布页，已是 1.3.5 的查不到新版本。按 1.3.4 下载用时 0.28 秒，签名和两层 SHA-256 通过，启动时选中 1.3.5（档案 8,094,907 字节）。
- **装好的 Mac 版 1.3.4 在应用内实际更新到这一版，还没有人做过**：上面是用应用里同一份检查和下载代码在命令行里跑的。也没有从 DMG 安装。
- `bun run test:desktop`（会显示窗口）没有运行。浅色自定义气泡下的悬停按钮没有在真实窗口里看过。
