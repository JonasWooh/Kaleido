# Kaleido 1.3.8

2026-12-20 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.3.8) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.3.8) · [上一版 1.3.7](release-1.3.7.md)

**Kaleido 1.3.8 统一了弹幕快捷按钮的圆角，鼠标移到大表情上时，「复制」和「+1」不再挡住表情。**

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.8/Kaleido-1.3.8-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.8/Kaleido-1.3.8-win-x64-Setup.exe) | 117.76 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.3.8/Kaleido-1.3.8-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.3.8/Kaleido-1.3.8-win-x64.zip) | 148.29 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **已安装 1.2.0 至 1.3.7**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。已更新到 1.3.8 的用户无需重复下载。
- **手动升级**　退出 Kaleido，用安装版覆盖安装，或把 ZIP 解压到新目录。使用 1.1.0 及更早版本，或旧版无法连接 GitHub 时，可用此方式升级。

## 自 1.3.7 以来的变化

### 弹幕快捷操作

- 普通弹幕和图片气泡里的快捷按钮统一使用 8 像素圆角，底色仍跟随弹幕气泡。
- 大表情旁预留快捷按钮的位置。空间不足时，按钮和时间一起换行，鼠标移入时表情保持原位。
- 聚焦预览里的大表情也会为复制按钮留出位置。

## 产物与运行

- 安装版按当前 Windows 用户安装。安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。
- 运行时指纹为 `1fbf3672e33a8194`，与 1.2.0 至 1.3.7 相同。
- 更新保存在数据目录的 `updates/1.3.8/` 下。Windows 可能仍显示原安装包的版本号，实际运行版本见「设置 → 关于」。
- 应用内更新包 Kaleido-1.3.8-code.asar.gz 共 2428291 字节。
- 签名清单 Kaleido-1.3.8-update.json 共 416 字节。

## SHA-256

~~~text
30660a16f7369d402cc49cefc38842cdaef4d6c08a4492211cdcb5cbfd7879f4  Kaleido-1.3.8-code.asar.gz
972e710166034dd9dbf3ad293cf46e9191be6813c6e2412be562a312953da466  Kaleido-1.3.8-update.json
38b672b76e57f25653b24fb53a455ec3bfbf490db86311667c7225437f5a95c0  Kaleido-1.3.8-win-x64.zip
4caf9efe9f3f707541176028833d8ff495d3d6bf30f5bd00d64a925d0793f49a  Kaleido-1.3.8-win-x64-Setup.exe
~~~

## 检查与边界

- 在 `14e2d27` 上运行 `bun run release check`，全量检查 535.09 秒通过，包含类型检查、1197 项逻辑测试和 26 组后台集成场景。表情布局使用 56 像素占位和真实按钮，在 5 种宽度下分别开关时间，核对悬停前后的位置与行高。图片气泡核对了按钮圆角和底色。
- 版本提交 `2da5e94` 通过 `bun run release version` 和 `bun run test:changed`。工作区干净时由 `bun run package` 生成安装版（123,479,772 字节）、免安装版（155,495,690 字节）、更新包与签名清单。`bun run release sums 1.3.8` 确认四份产物来自同一次打包，清单签名有效。
- `bun run release smoke` 通过。临时配置下，窗口创建后 1291 ms 页面就绪，两个后台进程可用，退出时保存设置。Electron 仍提示 console-message 旧参数将来会移除。
- GitHub 标签 `v1.3.8` 对应 `2da5e94`。CNB 同步并验证全部附件及 latest.json，国内下载页提交 `8a4fff3`。
- `bun run release verify 1.3.8` 通过。两源四份产物均匹配校验文件。模拟 1.3.7 从 GitHub、CNB 下载应用内更新分别耗时 0.27 秒、2.70 秒，签名和压缩前后两层 SHA-256 均通过，启动器选择 1.3.8（归档 8,129,681 字节）。不同指纹只收到发布页，当前版本不重复提示。
- 未用原截图中的真实表情人工复验，未运行可见桌面测试或安装向导，未改动日常安装。无可用 WebGPU 显卡，超分和补帧仅验证回退原画。模拟直播连接延迟 3 秒且录制提前中断时，回到直播的画面停留约 1.86 秒后恢复。
