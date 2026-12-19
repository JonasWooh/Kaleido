# Kaleido 1.3.5

2026-12-18 从 `main` 上的版本提交 `03f2003` 发布 Windows x64 正式版，提供 [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.5) 和 [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.5)。上一版为 [1.3.4](release-1.3.4.md)。

**Kaleido 1.3.5 修好自己的弹幕上看不清的悬停按钮。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.5/Kaleido-1.3.5-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.5/Kaleido-1.3.5-win-x64-Setup.exe) | 117.75 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.5/Kaleido-1.3.5-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.5/Kaleido-1.3.5-win-x64.zip) | 148.28 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。两种方式都直接打开 1.3.5。
- **已安装 1.2.0 至 1.3.4**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已经更新到 1.3.5 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用上表的安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.4 以来的变化

### 修正

- 给自己的弹幕设了浅色气泡时，鼠标停在自己的弹幕上，复制图标不再和底板混在一起看不见。
- 自己的弹幕没有 +1，悬停时的底板不再空出半块。
- 聚焦模式的弹幕预览里，自己的弹幕悬停时显示的时间同样不再跟气泡的文字色。

## 产物与运行

- 安装版 `Kaleido-1.3.5-win-x64-Setup.exe`（123,469,744 字节）按当前 Windows 用户安装。安装程序未使用 Windows 发布者签名，系统可能显示「未知发布者」。
- 免安装版 `Kaleido-1.3.5-win-x64.zip`（155,483,783 字节）需完整解压。
- 应用内更新使用 `Kaleido-1.3.5-code.asar.gz`（2.30 MiB，2,415,205 字节）和签名清单 `Kaleido-1.3.5-update.json`（416 字节）。两份完整包与应用内更新包含同一份程序。
- 底层指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.4 相同。
- 更新保存在数据目录的 `updates/1.3.5/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。

## SHA-256

~~~text
e8f7d706ca9781453a1ed34993c5b7b39614c763421bdfdf7feb3abace803e24  Kaleido-1.3.5-code.asar.gz
689b32d798a770c93fdef581675675004c1d8b2f9257f87eb5269d6b8fd2911b  Kaleido-1.3.5-update.json
b8aedc4aed7a4fb743a985da984dadc7356fc0540a123cd1a3a3c37c6a872726  Kaleido-1.3.5-win-x64.zip
d4f91229ab9efd7e31576e04c6dea0962a08e34060bf59b894aa13119c8eb2d2  Kaleido-1.3.5-win-x64-Setup.exe
~~~

## 检查与边界

- 在 `6fd564f` 上运行 `bun run release check` 通过：工作区干净、已推送，全量检查用时 503.86 秒，包含类型检查、1153 项逻辑测试和全部后台集成场景。底层指纹 `1fbf3672e33a8194` 与 1.3.4 相同。付款使用模拟账号和订单，没有实际赠送或扣款。全量检查期间，同一台机器上还在跑代码审核的后台代理，没有场景因此失败。
- 版本提交只更新 `package.json`、README 和发行记录，`bun run release version` 通过。签名私钥在仓库外，与 `src/main/update-key.ts` 的公钥配对（打包时只核对，未打印）。
- `bun run package` 生成四份产物并写下打包记录（提交 `03f2003`、工作区干净）。`bun run release sums 1.3.5` 通过：四份产物来自同一次打包，从 ZIP 取出的 `app.asar` 与清单一致。源码映射存在 `dist/Kaleido-1.3.5-sourcemaps/`，没有打进包，也没有上传。
- `bun run release smoke` 通过：用同版本 Electron 和临时数据目录启动打包后的 `app.asar`，窗口创建后 1260 ms 页面就绪（1.3.4 是 407 ms；这次机器上同时在跑审核代理），内容安全策略下没有报错，两个后台进程可用，退出时保存了设置。控制台仍有一条 Electron 提示：`console-message` 事件的旧参数写法将来会移除，不影响运行。
- GitHub 标签 `v1.3.5` 指向 `03f2003`。`bun run release mirror 1.3.5` 把五个文件和 `latest.json` 同步到 CNB 并逐个校验。CNB 国内下载页提交为 `a76ed58`，改为 1.3.5 直链（用 CNB 命令行工具自带的凭据助手推送，没有改动 git 设置）。GitHub 发布在版本提交推送后约 2 分钟完成（20:18 推送，20:20 发布）。CNB 国内下载页和下面的验证是数小时后才做的（发布中途会话用量用尽），这期间下载页仍指向 1.3.4。
- `bun run release verify 1.3.5` 通过。两个来源的四份产物均与校验文件一致。模拟 1.3.4 从 GitHub 和 CNB 分别下载更新用时 0.27 秒和 2.75 秒，签名及压缩前后两层 SHA-256 校验均通过，启动器选中 1.3.5（归档 8,092,513 字节）。不同指纹只收到发布页，1.3.5 不再提示本版更新。
- 悬停按钮的修正由 `tests/integration/chat.cjs` 核对：底板两端贴着按钮，自己的弹幕底板比带 +1 的窄，设了浅色自定义气泡后复制按钮的颜色不变。没有在真实窗口里看过；聚焦模式预览里的时间只改了样式，没有断言。
- 未运行 Windows 安装向导，没有改动日常安装或真实账号。`bun run test:desktop`（会显示窗口）没有运行；多显示器和不同缩放比例没有测。测试环境没有可用的 WebGPU 显卡，超分和补帧只验证了不可用时回退到原画。
