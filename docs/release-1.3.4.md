# Kaleido 1.3.4

2026-12-18 从 `main` 上的版本提交 `d9b168d` 发布 Windows x64 正式版，提供 [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.4) 和 [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.4)。上一版为 [1.3.3](release-1.3.3.md)。

**Kaleido 1.3.4 删除旧版画面，直播画面只剩在主界面里这一种。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.4/Kaleido-1.3.4-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.4/Kaleido-1.3.4-win-x64-Setup.exe) | 117.75 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.4/Kaleido-1.3.4-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.4/Kaleido-1.3.4-win-x64.zip) | 148.28 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。两种方式都直接打开 1.3.4。
- **已安装 1.2.0 至 1.3.3**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已经更新到 1.3.4 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用上表的安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.3 以来的变化

### 旧版画面删除

- 设置 → 直播画面里的「使用旧版画面」去掉了。2026-11-27 起默认的画面方式（画面画在主界面里，小窗是镜像）成为唯一的方式。
- 之前选了旧版画面的，升级后直接用新版画面，不弹提示。
- 界面代码少了约 150 KB，置顶弹幕窗页面从 349 KB 降到 336 KB。房间切换条折叠时不再每帧空跑一次布局。

### 修正

- 打开小窗或置顶窗画面时，控制台不再每次报一条内容安全策略错误。
- 界面刷新时，刷新前的页面迟到的请求不再占掉一个播放名额。
- 点了「小窗播放」后、小窗出现前就关掉房间，小窗不会再打开。

### 审查收尾

[分模块审查](audit-2026-12-17-modules.md) 1.3.3 留下的 5 条：旧版画面已删（见上）；视频经主进程转发实测后不改（8 路 8 Mb/s 加一路录像时，两层转发合计不到一个核的 0.6%）；签名私钥加密定为不做；更新状态文件写盘和 Electron fuses 会让所有安装重装，留到下次升级 Electron 时一起做。

## 产物与运行

- 安装版 `Kaleido-1.3.4-win-x64-Setup.exe`（123,469,534 字节）按当前 Windows 用户安装。安装程序未使用 Windows 发布者签名，系统可能显示「未知发布者」。
- 免安装版 `Kaleido-1.3.4-win-x64.zip`（155,483,730 字节）需完整解压。
- 应用内更新使用 `Kaleido-1.3.4-code.asar.gz`（2.30 MiB，2,415,129 字节）和签名清单 `Kaleido-1.3.4-update.json`（416 字节）。两份完整包与应用内更新包含同一份程序。
- 底层指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.3 相同。
- 更新保存在数据目录的 `updates/1.3.4/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。

## SHA-256

~~~text
c08918a0e0bd2fb941565800e383494434a0fdcedff04b81b693f7f35bfa5ace  Kaleido-1.3.4-code.asar.gz
d8fa4817b8d7becaa1a85b9d1ef5e5b71034ff83048545070c1231d42decbda8  Kaleido-1.3.4-update.json
dd63b1be0bbaab13899075954233944b59ecccfbeb29e50665c02b15d6ac1e4f  Kaleido-1.3.4-win-x64.zip
35f3eaafa5ef73a98c92125bc14bd8f462a18319bba04917372dcf3636ed8283  Kaleido-1.3.4-win-x64-Setup.exe
~~~

## 检查与边界

- 在 `29df18b` 上运行 `bun run release check` 通过：工作区干净、已推送，全量检查用时 490.68 秒，包含类型检查、1153 项逻辑测试和全部后台集成场景。底层指纹 `1fbf3672e33a8194` 与 1.3.3 相同。付款使用模拟账号和订单，没有实际赠送或扣款。
- 前两次 `release check` 各在一处测试的时间判断上失败，都是测试比产品要求严，产品代码没有改：
  - `shifthls`：按进度条「9 秒前」后，请求的位置比按下前的录像末端早 7.46 秒，容差 1.5 秒。进度条按墙钟把增长中录像的末端往后推，最多 2.5 秒（`shift-scale.ts` 的 `AHEAD_MS`）。断言改为不早于按下前的末端、不晚于最新末端加外推上限，两边各留 1.5 秒（`4a73a0a`）。
  - `rooms`：置顶窗背景透明度拉到 90% 后，读像素早于带新背景的那一帧。改为 3 秒内反复读（`29df18b`）。
  - 两个场景各单独连跑 3 次都通过。
- 版本提交只更新 `package.json`、README 和发行记录，`bun run release version` 通过。签名私钥在仓库外，与 `src/main/update-key.ts` 的公钥配对（打包时只核对，未打印）。
- `bun run package` 生成四份产物并写下打包记录（提交 `d9b168d`、工作区干净）。打包结束后一秒，另一个会话开始在主检出里改 `MessageActions.tsx`、`messages.css` 等文件，这些改动不在 1.3.4 里。因此 `bun run release sums 1.3.4` 在固定于 `d9b168d` 的干净临时工作树里运行：四份产物来自同一次打包，从 ZIP 取出的 `app.asar` 与清单一致。源码映射存在 `dist/Kaleido-1.3.4-sourcemaps/`，没有打进包，也没有上传。
- `bun run release smoke` 通过：用同版本 Electron 和临时数据目录启动打包后的 `app.asar`，窗口创建后 407 ms 页面就绪，内容安全策略下没有报错，两个后台进程可用，退出时保存了设置和窗口位置。控制台仍有一条 Electron 提示：`console-message` 事件的旧参数写法将来会移除（来自页面诊断日志），不影响运行。
- GitHub 标签 `v1.3.4` 指向 `d9b168d`。`bun run release mirror 1.3.4` 把五个文件和 `latest.json` 同步到 CNB 并逐个校验。CNB 国内下载页提交为 `81691b4`，改为 1.3.4 直链（用 CNB 命令行工具自带的凭据助手推送，没有改动 git 设置）。
- `bun run release verify 1.3.4` 通过。两个来源的四份产物均与校验文件一致。模拟 1.3.3 从 GitHub 和 CNB 分别下载更新用时 0.41 秒和 2.78 秒，签名及压缩前后两层 SHA-256 校验均通过，启动器选中 1.3.4（归档 8,092,486 字节）。不同指纹只收到发布页，1.3.4 不再提示本版更新。
- 未运行 Windows 安装向导，没有改动日常安装或真实账号。`bun run test:desktop`（会显示窗口）没有运行；小窗和置顶窗画面没有在真实直播下人工看过，多显示器和不同缩放比例没有测；存着旧版画面开关的安装升级后的样子只在场景里模拟过。测试环境没有可用的 WebGPU 显卡，超分和补帧只验证了不可用时回退到原画。
