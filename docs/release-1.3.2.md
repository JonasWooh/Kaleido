# Kaleido 1.3.2

2026-12-15 从 `main` 上的版本提交 `ca65bc2` 发布 Windows x64 正式版，提供 [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.2) 和 [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.2)。上一版为 [1.3.1](release-1.3.1.md)。

**Kaleido 1.3.2 让录像时的「回到最新」不再等待加载，并以 GPL-3.0 开源。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.2/Kaleido-1.3.2-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.2/Kaleido-1.3.2-win-x64-Setup.exe) | 117.74 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.2/Kaleido-1.3.2-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.2/Kaleido-1.3.2-win-x64.zip) | 148.29 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。两种方式都直接打开 1.3.2。
- **已安装 1.2.0 至 1.3.1**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已经更新到 1.3.2 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用上表的安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.1 以来的变化

### 录像和回到最新

- 录像进行时点「回到最新」，直接用录像连接里已有的最近几秒起播，不再重新查地址、连服务器。本地测试中约 30 毫秒出画面，原来约 1.5 秒。
- 起播后，画面会在一个关键帧处换回自己的连接，前后帧连续。之后停止录像不影响画面。
- 只在这个房间的画面打开时，才在内存里保留这几秒。录像本身和录下的文件不受影响。
- 「更多 → 播放诊断」的近期状态会显示「从录像连接起播」「已换到自己的连接」「继续用录像连接」。

### 开源

- 源码以 [GPL-3.0](https://github.com/JonasWooh/Kaleido/blob/main/LICENSE) 发布：可以自由使用、修改和再分发；分发修改后的版本时，须同样公开完整源码。安装包内附 `LICENSE`。
- 源码地址：<https://github.com/JonasWooh/Kaleido>

## 产物与运行

- 安装版 `Kaleido-1.3.2-win-x64-Setup.exe`（123,454,424 字节）按当前 Windows 用户安装。安装程序未使用 Windows 发布者签名，系统可能显示「未知发布者」。
- 免安装版 `Kaleido-1.3.2-win-x64.zip`（155,493,068 字节）需完整解压。
- 应用内更新使用 `Kaleido-1.3.2-code.asar.gz`（2.31 MiB，2,426,111 字节）和签名清单 `Kaleido-1.3.2-update.json`（416 字节）。两份完整包与应用内更新包含同一份程序。
- 底层指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.1 相同。`LICENSE` 加在 `build.files` 里，不计入指纹。
- 更新保存在数据目录的 `updates/1.3.2/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。

## SHA-256

~~~text
dd893397ac6af72eca4b597f2fa624ceded12e083af936e75835cfb2a8ca5648  Kaleido-1.3.2-code.asar.gz
21872a9edbbe5438d2ac27fe8fcd563f42fdd0c03a36df6642e12da9dfcff53f  Kaleido-1.3.2-update.json
06b5295bb5bf53ae43789c681c0338bba66fbbee26fdaba0ccb64d48710c28fb  Kaleido-1.3.2-win-x64.zip
e612e31d8a996a276d83ebb91aaff4fcd61b2b8c21ca837724fd77df5cf4e2b7  Kaleido-1.3.2-win-x64-Setup.exe
~~~

## 检查与边界

- 用户先用 `bun run dev` 试过回到最新（开着录像往回拖再点回到最新），确认明显变快后同意发布。
- 在 `11112bf` 上运行 `bun run release check` 通过：工作区干净、已推送，全量检查用时 461.69 秒，包含类型检查、896 项逻辑测试和 25 组后台集成场景（新增 `shiftlive`：点回到最新 37 ms 出画面，不经录像 1653 ms；2505 ms 后换到自己的连接，帧号连续；自己的连接晚 3 秒、0.5 秒后停录像时，画面停 1.8 秒后接上，不重连、不重复）。付款使用模拟账号和订单，没有实际赠送或扣款。
- 版本提交只更新 `package.json`、README 和发行记录，`bun run release version` 通过。签名私钥在仓库外，与 `src/main/update-key.ts` 的公钥配对（只核对，未打印）。
- `bun run package` 生成四份产物，`bun run release sums 1.3.2` 核对签名清单、指纹和更新包一致。打包后的 `app.asar` 里有 `LICENSE`，与仓库中的逐字节相同，第三方许可文本也都在。
- GitHub 标签 `v1.3.2` 指向 `ca65bc2`。`bun run release mirror 1.3.2` 把五个文件和 `latest.json` 同步到 CNB 并逐个校验。CNB 国内下载页提交为 `9d54ac3`，改为 1.3.2 直链，并在源码链接旁注明 GPL-3.0。
- `bun run release verify 1.3.2` 通过。两个来源的四份产物均与校验文件一致。模拟 1.3.1 从 GitHub 和 CNB 分别下载更新用时 0.34 秒和 2.70 秒，签名及压缩前后两层 SHA-256 校验均通过，启动器选中 1.3.2（归档 8,171,286 字节）。不同指纹只收到发布页，1.3.2 不再提示本版更新。
- 真实直播间只读测试（不登录，4 个房间）：起播的第一个关键帧 1–4 毫秒发出，原来查地址加连接要 0.32–0.75 秒；逐帧和录像连接比对，没有缺失或重复。
- 未运行 Windows 安装向导，也没有启动打包后的程序（避免在桌面上弹窗），没有改动日常安装或真实账号。测试环境没有可用的 WebGPU 显卡，超分和补帧只验证了不可用时回退到原画。
