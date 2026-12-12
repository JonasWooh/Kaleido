# 弹幕昵称诊断

用于调查某条消息同时在本软件和主播弹幕姬中缺失昵称的现象。尚未确认存在可控制的匿名发送功能；昵称为空但 UID 仍在，并不代表身份匿名。

当前暂停主动复现，等待更多自然出现的样本。已确认事实、尚未证实的假设和后续样本格式见[昵称缺失调查记录](nickname-anomaly.md)。以下诊断开关按需使用，不要求日常一直开启。

PowerShell 在项目目录启动：

```powershell
$env:KALEIDO_TRACE_SELF_DANMAKU = '1'
bun run dev
```

正常使用时由用户自行发送少量弹幕，并对照 B 站网页和主播画面。终端中以 `[danmaku-identity]` 开头的 JSON 是诊断记录。需要保留输出时可将启动命令换为：

```powershell
bun run dev 2>&1 | Tee-Object -FilePath .\test-results\identity-session.log
```

诊断默认关闭；每次启动最多输出 40 条，在房间重连后也不会重置额度。仅记录原始公开 UID 与当前登录账号一致的弹幕回显，包含两套昵称、显式匿名标记、气泡参数、时间、最多 200 个 UTF-16 单元的消息内容及解析结果。不输出整份原始包、Cookie、令牌或加密资料，也不创建额外连接或发送弹幕。该记录反映本客户端收到的字段，不能证明主播端收到完全相同的包。

- `modern.name` 为空、`legacy.name` 有值：可核实空字段回退是否正确。
- 两处昵称都为空、UID 有效：本客户端收到的数据就缺少昵称，应继续与其他接收端对照。
- 存在明确匿名标记：保留平台匿名状态，不按历史昵称反向补全。
- `dmV2Present` 为真：记录了另有新版协议内容，但诊断不解密或输出该内容。

退出开发程序后关闭开关：

```powershell
Remove-Item Env:KALEIDO_TRACE_SELF_DANMAKU
```

检查命令：`bun run typecheck`、`bun test tests/parse.test.ts tests/rooms.test.ts`。旧安装包不包含此开关。
