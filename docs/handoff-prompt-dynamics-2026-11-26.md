# 交接给下一位 agent 的 prompt

你接手 `G:\Code_Repo\LaplaceChat` 中的 LapChat Nexus。它是基于 Electron、React 和 Bun 的本地 B 站直播观众工具。请只使用 Bun 执行项目命令，不要打包生产版本。

## 先读这些文件

1. 根目录 `AGENTS.md`，以其中当前交付、测试和提交规则为准。
2. `docs/handoff-dynamics-2026-11-26.md`，了解当前提交、本地改动、B0 实测结果和未验证边界。
3. `docs/dev-monitor-wall-and-dynamics-2026-11-25.md` 第 0 节、B 部分和 B13 实施顺序。
4. 需要了解取舍原因时再读 `docs/plan-dynamics-and-monitor-wall-2026-11-25.md`。

## 当前状态

`main` 的 HEAD 是 `0624242`，监控室 M1 已完成并推送。收藏动态的产品代码尚未开始。B0 登录态接口探测已完成，五个接口均成功，脱敏样本在 `tests/fixtures/dynamics/`。请在编辑前运行 `git status --short --branch`，保留已有未提交文件，包括 B0 探测脚本、样本、文档更新和本交接材料，不要重置或覆盖它们。

B0 的细节以交接文档和 `docs/community.md` 的接口证据为准。关系接口只确认了 HTTP 200、`code=0` 和 5 个 UID 键，关系项内部字段没有记录。接口频率限制、本次首屏没有出现的动态类型及其他账号和分页也仍未验证。不要把设计文档中的预期字段当成实测事实。若实现某项行为必须依赖未验证字段，先补充只读证据，再继续该依赖部分。

样本已经显示结构差异。`DYNAMIC_TYPE_DRAW` 和 `DYNAMIC_TYPE_ARTICLE` 都使用 `major.opus`；`DYNAMIC_TYPE_FORWARD` 的主条目 `major` 无内容，原动态在 `orig.modules.module_dynamic.major.opus`。转发条目的 `desc` 是富文本对象。实现解析器前，直接检查 `tests/fixtures/dynamics/` 中已脱敏样本，并以这些结构为依据。

## 任务

继续实现收藏动态监控，按开发文档 B13 从 B1 开始推进到 B7。先完成共享类型与纯逻辑，再完成解析与网关、状态存储和轮询、设置与 IPC、提醒和只读动态页面。跟着现有架构和约定实现，使用 `tests/fixtures/dynamics/` 建立解析测试。对于未知类型或缺失字段采取容错处理，依据文档保留安全边界。

动态功能第一版只覆盖用户已关注的收藏账号。界面说明加到设置 → 使用说明，不新增自动弹出的引导。更新 `docs/community.md`、`docs/roadmap.md` 和设计文档要求的对应文档。严格遵循根目录 `AGENTS.md` 的检查、提交和推送规则。

## 账号边界

用户允许在需要登录时使用其 B 站账号，且明确禁止代发任何内容。需要登录态取证时，由用户本人扫描二维码。只执行 GET 只读查询，不发送弹幕、评论、点赞、转发、礼物或其他内容；不得调用写入接口。没有证据时如实记录未验证状态。

## 完成与检查

本轮基线检查已通过 `bun run test:all`（349 项逻辑测试及全部后台集成场景）和 `bun run typecheck`。实现后仍需重新运行与改动相关的检查，并最终运行 `bun run test:all`。提供可直接执行的本地体验命令 `bun run dev`。不要默认构建或打包。只有功能和检查彻底完成后，才按 `AGENTS.md` 的当前要求提交并推送。若遇到实测结果与设计不符，先停在受影响部分并向用户报告证据，不要静默改成未经验证的设计。
