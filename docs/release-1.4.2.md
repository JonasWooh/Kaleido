# Kaleido 1.4.2

2026-12-29 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.4.2) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.4.2) · [上一版 1.4.1](release-1.4.1.md)

**修复「进入直播间」等按钮悬停时图标和文字贴着圆角边缘的问题。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.2/Kaleido-1.4.2-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.2/Kaleido-1.4.2-win-x64-Setup.exe) | 117.77 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.4.2/Kaleido-1.4.2-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.4.2/Kaleido-1.4.2-win-x64.zip) | 148.31 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.4.1 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

## 自 1.4.1 以来的变化

- 调整动态卡片「进入直播间」和「展开／收起」的高亮范围，保留图标和文字两侧的留白。旁边的「在 B 站打开」位置不变。
- 修复直播间榜单中的可点击昵称、通知中的「撤销」「重试」等按钮高亮贴边的问题。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.4.1 相同。应用内更新保存在数据目录的 `updates/1.4.2/` 下，实际运行版本见「设置 → 关于」。

- 应用内更新包 `Kaleido-1.4.2-code.asar.gz` 共 2,444,991 字节。
- 签名清单 `Kaleido-1.4.2-update.json` 共 416 字节。

## SHA-256

~~~text
ff4816e8c56a29d7049e9c541f268373b6985906b7f93e45d1c51b6dc55ee8a1  Kaleido-1.4.2-code.asar.gz
104d83a2fd89d084b8af3264e2b87daafda6aea80bb052a105bda5676e6538d2  Kaleido-1.4.2-update.json
44023de07910d98da8f427d965ed981f9718532f0470a757337073978323f564  Kaleido-1.4.2-win-x64.zip
7b881d8bb544bf74e220a2596a2f2cb4e58a21060454b90dc183a4d6620f2e71  Kaleido-1.4.2-win-x64-Setup.exe
~~~

## 检查与边界

- Windows 在 `5a865fb` 执行 `bun run release check`。类型检查和 1,212 项逻辑测试通过，26 组后台场景分段通过。首次排版检查 45 秒超时，同一提交、同一时限下用 13.77 秒复测通过，未确定首次超时的原因。
- 第二轮默认顺序通过前 22 组。回看检查两次在读取预览尺寸时得到空值。测试已等到有效画面，又跨进程重新读取，录像推进到下一个关键帧时画布可能暂时隐藏。`5db8009` 仅改测试，直接核对等待返回的画面，保留尺寸、亮度、位置、解码和后续帧变化断言。`bun run test:changed` 的 `shift` 通过（58.96 秒），另跑 `shiftlive`、`shifthls` 和 `seek` 通过。逐项核对三份报告覆盖全部 26 组，复核运行时指纹未变。
- 四种配色共检查 2,788 个悬停状态。临时离屏检查由 Node 等待子进程，测试把输出写入文件。断开终端输出后，故意失败的用例返回非零状态并留下异常记录，正常用例成功退出。测试工具的修改不影响客户端。
- 在版本提交 `0bdf1fb` 执行 `bun run package`、`bun run release sums 1.4.2` 和 `bun run release smoke`。完整包构建记录、ZIP 内的程序归档、页面加载、两个后台进程和退出保存均通过。用成品归档的样式在离屏样本中检查深浅主题和 100%、125%、150% 三档缩放，「进入直播间」两侧各留 6 CSS 像素，高度 26 CSS 像素。
- 后台环境没有可用的 WebGPU，只验证画面增强不可用时能回退。未实际运行安装向导、测试长时间真实直播或前台桌面交互。
- GitHub 标签 [v1.4.2](https://github.com/JonasWooh/Kaleido/tree/v1.4.2) 指向 `0bdf1fb`，Mac 版发布后仍为 Latest。`bun run release mirror 1.4.2` 同步并回读全部镜像文件，国内下载页更新至 `f82d9dd`。
- `bun run release verify 1.4.2` 通过。GitHub 和 CNB 各四份文件符合校验清单，签名和压缩前后两层 SHA-256 相符。解压后归档 8,178,626 字节，SHA-256 为 `42c242d241d8b861f929468c8d65e0618697d9a824ab506abc2e34e06fb418b2`。1.4.1 可在应用内更新，其他运行时只看到发布页，1.4.2 不重复提示。
- 在本机使用 Electron、1.4.1 已验签的程序归档与独立资料目录模拟已安装版本。分别从 GitHub 和 CNB 下载并启动 1.4.2。两个来源均加载新版页面，两个后台进程和退出保存正常，试运行状态已清除，未覆盖实际安装和用户资料。
