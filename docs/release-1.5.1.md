# Kaleido 1.5.1

2026-12-30 · Windows x64 · [GitHub 发布页](https://github.com/JonasWooh/Kaleido/releases/tag/v1.5.1) · [CNB 国内发布页](https://cnb.cool/JonasWooh/Kaleido/-/releases/tag/v1.5.1) · [上一版 1.5.0](release-1.5.0.md)

**忘了功能在哪，可以直接搜。** 打开「设置」，在右上角输入「睡眠定时」「保存刚才一分钟」或「换一路」。搜索结果会告诉你从哪里打开，选中后可查看操作说明。

## 1.5.1 的变化

- **顶栏**　「直播列表」「播放」「监控室」「工具」「设置」保留文字。宽窗口里「播放」显示为「播放模式」。
- **播放**　点「睡眠定时」选择到时静音或停止播放。只有一路画面时，「延迟校准」仍会显示，并提示需要同时播放两路直播画面。
- **工具**　把重要消息、最近提醒放在一起。本地录像、弹幕搜索和保存开关放在「录像与弹幕」一组。点「静音与快捷键」可直接进入对应设置。
- **回看和录像**　在直播间点「回看」并选择保留时长。缓存满 10 秒后可拖动进度条，再点「回看」可保存最近一分钟。想录整场就点旁边的「录像」，选好画质后点「开始录像」。
- **我的收藏**　点「置顶与排序」调整顺序。点主播旁的「提醒」单独设置开播和动态提醒。
- **小窗口**　默认房间宽度随窗口调整，「回看」和「录像」保持并排。手动调整的列宽仍会保留。
- **监控室**　退出时按原有列宽恢复房间，避免切换过程中短暂多出一列。

![播放、工具、回看与设置搜索的入口](images/feature-entry-1.5.1.png)

**直接下载 Windows x64 版**

| 文件 | GitHub | 国内镜像 | 大小 |
| --- | --- | --- | ---: |
| 安装版 | [下载 EXE](https://github.com/JonasWooh/Kaleido/releases/download/v1.5.1/Kaleido-1.5.1-win-x64-Setup.exe) | [下载 EXE](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.5.1/Kaleido-1.5.1-win-x64-Setup.exe) | 117.82 MiB |
| 免安装版 | [下载 ZIP](https://github.com/JonasWooh/Kaleido/releases/download/v1.5.1/Kaleido-1.5.1-win-x64.zip) | [下载 ZIP](https://cnb.cool/JonasWooh/Kaleido/-/releases/download/v1.5.1/Kaleido-1.5.1-win-x64.zip) | 148.36 MiB |

- **首次使用**　运行安装程序，或把 ZIP 完整解压后运行 `Kaleido.exe`。
- **从 1.2.0 至 1.5.0 升级**　打开「设置 → 关于」，依次点「检查更新」「下载并更新」「立即重启」。
- **手动升级**　退出 Kaleido 后覆盖安装，或把 ZIP 解压到新目录。1.1.0 及更早版本需要手动升级。

安装程序没有 Windows 发布者签名，系统可能提示「未知发布者」。应用内更新会校验签名和文件完整性。

## 发布记录

本版从 Windows `main` 发布，运行时指纹 `1fbf3672e33a8194` 与 1.5.0 相同。

[发布标签 v1.5.1](https://github.com/JonasWooh/Kaleido/releases/tag/v1.5.1) 指向 `270c111`。应用内更新包为 2.39 MiB（2,502,991 字节），签名清单为 416 字节。三个包中的程序归档相同，共 8,366,791 字节，SHA-256 为 `75ef41cdd8343fba6c8cff5073ef19645ea03d980951e3c438d07954bf54e050`。

## SHA-256

~~~text
6cb89c46d25e5a39e8f9550c3d5dbeae46f6585d37d6870eb6987b24e0a67b17  Kaleido-1.5.1-code.asar.gz
d85f6d839bed8522c0a7db1e7adfd3ed22c3b90d940dc6406aaa718a380779ff  Kaleido-1.5.1-update.json
692f963faf0c9cc624afc65e01c95e887c51214b1def0fcc41daec268009f329  Kaleido-1.5.1-win-x64.zip
6e06b859a1024dd893746dc2177b672d55e8f14e9e3764570fc49f67d73559d8  Kaleido-1.5.1-win-x64-Setup.exe
~~~

## 检查与边界

- 在 Apple 芯片 Mac 上，Windows 分支的 `b1db27b` 通过 `bun run release check`，包括类型检查、1,293 项逻辑测试和 42 组后台场景，跳过 4 项 Windows 专用测试。版本提交只更新版本号、文档和入口图。
- Windows 实机通过 1,297 项逻辑测试。场景分批运行，改动相关的 14 组先通过。其余场景有一轮在完成 10 组后于 `payment` 中断（退出码 58），重跑从 `payment` 开始的 18 组全部通过。按场景名核对，覆盖全部 42 组。
- Windows 实机生成安装版、免安装版和应用内更新包，打包记录、清单签名和离屏启动检查通过。安装版与 ZIP 的 x64 主程序一致，ZIP 完整性检查通过。程序归档包含许可证和录像检索进程。源码映射仅留在发布机。
- GitHub 最新发布为 `v1.5.1`，五个附件均与本地一致。Windows 发布机用 `bun run release mirror 1.5.1` 回读并核对六个镜像文件。[国内下载页](https://cnb.cool/JonasWooh/Kaleido) 已更新至 `5e47a1a`，重新拉取后内容一致。
- `bun run release verify 1.5.1` 通过。GitHub 和 CNB 的四个发行文件均符合校验清单，CNB 的 `latest.json` 与签名清单一致。1.5.0 同指纹安装可直接更新，不同指纹只显示发布页，1.5.1 不重复提示。两个来源的签名、压缩包和归档的 SHA-256 及启动版本选择均通过。复查 Mac 更新仍指向 `mac-v1.5.1`。
- 在 Windows 上用已验签的 1.5.0 启动入口、本机 Electron 和独立资料目录，分别从 GitHub 与 CNB 下载并加载 1.5.1。两次的页面加载、两个后台进程和退出保存均正常，活动版本为 1.5.1，试运行标记已清除。
- 未运行安装向导或更新用户实际安装的客户端，未运行前台桌面测试或长时间直播测试。
