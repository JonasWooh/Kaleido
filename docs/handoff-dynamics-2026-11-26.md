# 收藏动态功能交接（2026-11-26）

> 后续：同日已按本交接完成 B1–B7 并通过 `bun run test:all`。下文「尚未完成」中的产品实现部分已过时；当前行为见 [直播工具箱](community.md#收藏动态)，与设计的偏离见[开发文档 B15](dev-monitor-wall-and-dynamics-2026-11-25.md#b15-实施记录与偏离)。仍未验证的是真实账号的新动态提示、接口频率限制、样本外类型与分页。

## 仓库状态

- 项目目录为 `G:\Code_Repo\LaplaceChat`，当前分支 `main`，HEAD 为 `0624242`（`feat: add monitor wall mode`）。本轮从该提交开始，尚未提交本地 B0 探测和文档改动。
- 已完成并推送的监控室 M1 在 `0624242`。此前 `bun run test:all` 通过，包含 349 个逻辑测试及全部后台集成场景。
- 当前本地未提交工作包括 B0 探测脚本、五份脱敏样本、本交接材料，以及 `docs/community.md`、`docs/roadmap.md`、开发设计文档的 B0 证据更新。接手时先看 `git status --short --branch`，保留这些改动。
- 原始探测报告在忽略提交的 `test-results/dynamics-probe/report.json`。临时登录资料 `test-results/dynamics-probe/profile` 已删除。

## 已完成工作

### 监控室 M1

提交 `0624242` 已把监控室模式合入并推送到 `main`。A0 的真实多路测量记录在 `docs/player.md`。4 路和 6 路丢帧率均低于 1%；9 路有一路在主播下播后停止、另一路约 1.10%，因此文档将 9 路记为边界观察。没有发送任何直播间内容。

### 收藏动态 B0

2026-11-26 用隔离的临时登录目录完成六次只读 GET，每次间隔约 3 秒。所有请求均返回 HTTP 200、`code=0`。五个接口都已验证可请求，`feed/space` 额外分别测了无 WBI 和有 WBI 的请求。

- `feed/all` 首屏返回 26 条，实测五类为 AV、图文、转发、文章和直播推荐。
- `feed/all/update` 返回 `update_num=0`。
- `feed/all?host_mid=...` 对首屏一位作者返回 12 条。
- `feed/space` 无 WBI 与有 WBI 均返回 14 条。本次请求不依赖 WBI，但没有据此推断其他账号或时段。
- `/x/relation/relations` 返回 5 个查询 UID 对应的键，报告中的 UID 键已脱敏。没有记录关系项内部字段。
- 五类动态样本位于 `tests/fixtures/dynamics/`。姓名、正文、标题、ID 和图片地址按 B0 规格脱敏。报告没有保存动态原文、原始 UID 或登录凭据。
- 样本结构与原先预期不同。`DRAW` 和 `ARTICLE` 都使用 `major.opus`；`FORWARD` 主条目的 `major` 无内容，原动态位于 `orig.modules.module_dynamic.major.opus`；转发的 `desc` 是富文本对象，其余本次样本为字符串。
- 探测器修复了 Bun bundle 输出路径加载问题，启动器退出后清理临时登录目录。探测源码在 `tests/research/dynamics-probe*.{cjs,ts}`。

接口证据和限制已写入 `docs/community.md`，开发设计文档的 B2、B13、C2 及 `docs/roadmap.md` 也已更新。

## 尚未完成

- 收藏动态的产品实现还没有开始。按 `docs/dev-monitor-wall-and-dynamics-2026-11-25.md` 的 B13 从 B1 开始，先做类型、纯逻辑和样本解析，再做请求网关、存储、轮询、IPC、提醒和只读页面。
- 本次没有测出限流阈值。单次约 3 秒间隔没有触发错误，不能视为频率限制结论。
- `/x/relation/relations` 的每条关系数据字段未记录。要据此显示「未关注」时，先取得字段证据或保持未确认状态。
- 本次首屏以外的动态类型、更多分页和不同账号仍未验证。只按脱敏样本中的真实结构实现已观察到的类型，对未知结构容错。
- 本轮 `bun run test:all` 通过，349 项逻辑测试及全部后台集成场景通过；`bun run typecheck` 通过。探测器实际启动并完成了 B0 请求。不要为此打包生产版。

## 账号与行为边界

用户授权在需要登录时使用其 B 站账号，但明确禁止代发任何内容。登录需要用户本人扫描二维码。后续只执行只读查询，不调用发弹幕、评论、点赞、转发、送礼或其他写入接口。需要再次扫码时，先让用户看到临时二维码窗口并等待本人操作。

## 下一步

1. 阅读根目录 `AGENTS.md`、本文件和开发设计文档的第 0 节及 B 部分，确认未提交文件和脱敏样本都保留。
2. 按 B13 完成 B1 至 B7。实现时以样本和已验证结果为依据，对未验证字段保留边界处理。
3. 按阶段更新功能文档、设置使用说明和路线图，运行 `bun run test:all`。本地体验用 `bun run dev`。
4. 按当前 `AGENTS.md` 的交付要求，在功能彻底完成且检查通过后再提交并推送。进行中的实现不自动推送。

可直接复制给接手 agent 的完整 prompt 见 [handoff-prompt-dynamics-2026-11-26.md](handoff-prompt-dynamics-2026-11-26.md)。
