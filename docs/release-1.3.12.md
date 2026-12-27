# Kaleido 1.3.12

2026-12-27 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.12) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.12) · [上一版 1.3.11](release-1.3.11.md)

**选中主播后，「加载更早的动态」会接着读这位主播的历史。大图两侧的箭头按下时也会留在原位。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.12/Kaleido-1.3.12-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.12/Kaleido-1.3.12-win-x64-Setup.exe) | 117.76 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.12/Kaleido-1.3.12-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.12/Kaleido-1.3.12-win-x64.zip) | 148.30 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.3.11 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

## 自 1.3.11 以来的变化

### 加载更早的动态

- 全部主播和每位主播分别记录翻页位置。切换到另一位主播或返回全部时，可以从各自上次读到的地方继续。
- 「又加载了几条」只统计当前列表能看到的新增动态。只看视频时，新读到的文字会留给「图文」和「全部」查看。切换筛选会清除上次加载的提示。
- 当前筛选下暂时没有卡片时，只要还有下一页就能继续加载。每次最多读取 5 页，本机仍保留最近 300 条。

### 查看大图

- 修复动态和评论大图左右箭头按下时向下跳动、松开后没有翻页的问题。整个圆形按钮保持原位，按下时只有内部箭头缩小。仍可按 ← 和 → 翻图。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.3.11 相同。应用内更新保存在数据目录的 `updates/1.3.12/` 下，实际运行版本见「设置 → 关于」。

- 应用内更新包 `Kaleido-1.3.12-code.asar.gz` 共 2,433,438 字节。
- 签名清单 `Kaleido-1.3.12-update.json` 共 418 字节。

## SHA-256

~~~text
32f5ed7d9fb099a821f758946d23cd994c9b09fdacd0c923a75d5441d3c256e0  Kaleido-1.3.12-code.asar.gz
b86d711ca78c17ff67d70a6fa590ecd3a6999e9d6fad9aa9ac9d319be547b441  Kaleido-1.3.12-update.json
542d7d734072690819c4092e0739cbc27444e96ce26884d3745bc241ff1fbbe8  Kaleido-1.3.12-win-x64.zip
2ae7329a267302ab22ff245913bdda19875a3735b8504b30d6cea80cd1a0c753  Kaleido-1.3.12-win-x64-Setup.exe
~~~

## 检查与边界

- 在 Windows 普通用户会话运行 `bun run test:all`。类型检查、1,206 项逻辑测试和 26 组后台集成测试通过。全量测试所用源码树与 `da5b712` 逐字节相同，版本提交 `41cc4d6` 只更新了版本号和文档。
- 动态测试覆盖单独查看主播、类型筛选、去重、切换筛选时旧请求返回、没有匹配卡片时继续加载，以及按下和松开大图左右箭头。分页测试使用模拟接口，未验证真实登录账号的分页。
- 在干净的 Windows 工作区构建完整包并运行 `bun run release smoke`。页面加载、两个后台进程及退出保存均通过。在 Windows 和 Mac 分别核对归档、签名和散列，生成的校验清单一致。未运行实际安装向导，未测试长时间真实直播或前台桌面交互。
- 用独立测试副本对比 Windows 1.3.11 和 1.3.12。选中主播后，旧版提示新增 1 条而卡片保持 2 条，新版新增 2 条并显示 4 条。按两个方向、5 个位置和 3 种按压时长共点击 30 次，旧版切换 22 次，按钮最多下移 24 像素，新版切换 30 次，按钮没有位移。新旧版附加检查都曾因控制台进程中断而退出，重跑后完成。
- GitHub 标签 `v1.3.12` 指向 `41cc4d6`，仍为 Latest。Windows 桌面会话里的两次镜像命令被中断，镜像当时仍为草稿。随后在非桌面会话中用 GitHub 公开的发布元数据和原构建文件调用项目的 `verifiedFiles` 和 `mirrorRelease`，补齐原草稿、回读校验并发布。国内下载页已更新到 `6e2a4c8`。
- 在 Mac 上对 Windows 分支执行 `bun run release verify 1.3.12` 通过。GitHub 与 CNB 的四份产物均与校验清单、签名和两层 SHA-256 一致。模拟 1.3.11 下载更新，两个来源的启动器都选择了 1.3.12。不同运行时只收到发布页，已升级用户不会再收到同一版本。
- 另在 Windows 非桌面会话中使用独立数据目录运行更新检查、下载安装和启动版本选择模块。两个来源均能从 1.3.11 升级至 1.3.12，没有改动用户的实际安装。
