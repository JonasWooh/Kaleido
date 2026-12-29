# 文档导航与当前状态

查看候选功能和开发进度用[开发看板](board.md)，查验证计划和取舍用[开发路线图](roadmap.md)。查已发布功能用下表，追溯设计和调查结论看[历史记录](#历史记录)。

## 当前使用与开发

| 内容 | 入口 |
| --- | --- |
| 概览、下载与安装、快捷键、隐私与本地数据 | [README](../README.md) |
| 从源码运行、常用命令、打包与发布 | [开发说明](development.md) |
| 每项功能的完整行为：数值、默认值和边界情况 | [功能细则](features.md) |
| 每个功能由哪些文件负责、它们怎样协作 | [代码分区与工作逻辑](architecture.md) |
| 检查命令、场景、重复运行与报告 | [本地测试](testing.md) |
| 开合输入区、房间切换、定位光圈与交互 | [交互与动效](interaction.md) |
| 直播、轮播、聚焦与小窗 | [直播画面](player.md)、[聚焦模式](focus.md) |
| 把直播间的画面存成视频文件、开播自动录像 | [录像](recording.md) |
| 透明浮窗、即时清屏、拖动画面与保存 | [置顶弹幕窗](overlay.md) |
| 收藏、关注、收藏动态、用户资料、粉丝牌与提醒 | [直播工具箱](community.md) |
| 礼物提示、贡献排行与抽奖提示 | [礼物、排行与抽奖](gifts-rank-lottery.md) |
| 手动发送表情 | [直播表情](emoticons.md) |
| 自动发送、词典与条件动作 | [独轮车](auto-send.md) |
| 赠送、SC、账本与确认流程 | [发送功能](revenue.md) |
| 弹幕/SC 预约与触发规则 | [预约任务](reservations.md) |
| 本地历史、屏蔽、高亮、合并、统计与导出 | [阅读与本地记录](reading.md) |
| 房间顺序、栏宽和画面预设 | [布局方案](layouts.md) |
| 本地文件导入导出及其排除项 | [设置搬运](settings-transfer.md) |
| 首次启动与内置说明页 | [引导说明](onboarding.md) |
| 界面文字怎么写 | [界面文字写法](ui-text-style.md)；全部文字的清单用 `bun scripts/ui-text.mjs` 生成 |
| 间距、圆角、字号和图标尺寸只用哪几档 | [界面刻度](ui-scale.md) |
| 底色怎么分层，哪里可以有描边、渐变和阴影 | [界面底色与描边](ui-surface.md) |
| 设计技能怎么用，哪些交互值得调整 | [界面设计审查](ui-design-review.md) |

## 历史记录

这里保留旧版本的测试环境、数字和当时的取舍。查看审查结论时先读修复与复测，再回到原始问题。旧分期、检查清单和交接记录均已归档。

| 查什么 | 从哪里开始 |
| --- | --- |
| 版本变化和验证结果 | [Windows 1.3.12](release-1.3.12.md)及同目录下的 `release-<版本>.md`。Mac 在 [macos-port](https://github.com/JonasWooh/Kaleido/tree/macos-port#mac-版) 单独发布和验证。 |
| 功能当初为什么这样做 | [设计与实施档案](roadmap-history.md)收录截至 2026-12-20 的工程记录。以后的行为说明见上表。 |
| 12 月审查与修复 | [四阶段复测](audit-1.3.0-fixes.md)及[原报告](audit-1.3.0-four-stages.md) · [12 月 15 日复查](audit-2026-12-15.md) · [回看复查](review-timeshift-2026-12-15.md) · [分模块修复进度](audit-2026-12-17-modules.md#7-修复进度2026-12-17) · [前端三轮复核](audit-2026-12-18-fixes-and-frontend.md#3-已处理和没做的) |
| 监控室与收藏动态 | [实施记录与设计偏离](dev-monitor-wall-and-dynamics-2026-11-25.md) · [最初方案](plan-dynamics-and-monitor-wall-2026-11-25.md) · [动态接口探测](community.md#收藏动态监控的接口探测)。旧[交接记录](https://github.com/JonasWooh/Kaleido/blob/1190676ba3df8447339845caa95daddb63a71cb7/docs/handoff-dynamics-2026-11-26.md)仅保留在 Git 历史中。 |
| 播放器迁移 | [实施与实验](dev-video-in-dom-2026-11-27.md) · [原型方案](plan-video-in-dom-2026-11-26.md) · [开发前核查](review-video-in-dom-2026-11-26.md) · [原生视图移除](roadmap-history.md#删除旧版画面原生视图-2026-12-18) |
| 帧率与性能 | [低帧调查](low-frames-2026-12-01.md) · [界面帧率](ui-frame-rate-2026-11-27.md) · [分项实验](performance-review-2026-11-24.md) · [压力运行](stress-run-2026-11-20.md) · [线路方案](local-stream-optimization-plan.md) · [接入验证](local-adoption-validation.md) |
| 早期交互与运行 | [11 月 20 日复测](client-review-2026-11-20.md#九实施与复测) · [11 月 17 日复测](client-revision-plan-2026-11-17.md#实施与复测) · [网页调研](live-web-candidates.md) · [界面与 SC](ui-review-2026-11-05.md) · [增强与轮播](video-enhancement-validation-2026-11-06.md) |
| 启动与后台 | [启动测量](startup.md) · [高弹幕量](performance.md) · [10 月审查](audit-2026-10-31.md) · [运行修复](automation-and-runtime.md) · [播放与后台优化](runtime-optimization-2026-10-31.md) |
| 昵称偶发缺失 | [已知样本与假设](nickname-anomaly.md) · [按需诊断](identity-diagnostics.md)。根因未确认，等待自然样本。 |

macOS 的开发、测试构建、播放器实验及剩余实机检查见 [macOS 移植记录](dev-macos-port-2026-11-27.md)；合入 `main` 1.2.4 的范围和 Mac 上的不同做法（录像时保持唤醒、图标、菜单）见 [macOS 同步记录](dev-macos-sync-2026-12-12.md)。Mac 不并回 `main`，单独发布和更新：做法、合入 1.2.7 的情况和第一次发布的步骤见 [Mac 发布线](dev-macos-release-line-2026-12-13.md)，它取代了同步记录里关于更新清单和「并回 `main` 前在 Windows 复测」的部分。合入 1.3.3 时的处理、Mac 专项性能优化（视频走系统图层、主窗口被盖住时进入不可见状态）及其测量见 [Mac 专项性能优化](dev-macos-performance-2026-12-18.md)。Mac 的安装和现状见 [README 的「Mac 版」](../README.md#mac-版)。
