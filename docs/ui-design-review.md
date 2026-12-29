# Kaleido 界面设计审查

直播时，读弹幕和看画面占了大部分注意力。设计动效前先判断操作频率，再想想去掉动效后用户会分不清什么。高频操作优先让文字、目标和焦点立即可见。需要交代位置变化时，让一个容器带着内容一起动，反向操作从当前帧接手。

## 项目技能

项目在 [`.agents/skills`](../.agents/skills/) 收录了 [Emil Kowalski 的四个技能](https://github.com/emilkowalski/skills/tree/3ee2f065beba5b627beba0217d79d17b9c2a8423/skills)和 [MIT 许可](../.agents/skills/LICENSE.emilkowalski)。这些文件供开发时使用。更新时一起核对上游提交、同目录参考文件和许可。Kaleido 的适用范围和取舍写在这里，保留原技能内容。

| 工作 | 可直接在项目会话中输入 |
| --- | --- |
| [单个控件](../.agents/skills/emil-design-eng/SKILL.md) | `$emil-design-eng 看看播放器「更多」从按钮上方和下方展开时，动效起点是否合理。只给建议。` |
| [已有动效](../.agents/skills/improve-animations/SKILL.md) | `$improve-animations review 检查聚焦直播导航在收起途中重开时的表现。` |
| [一组元素](../.agents/skills/choreograph/SKILL.md) | `$choreograph 分析右键菜单和各菜单项的入场，指出哪些动作可以删掉。` |
| [极端数据](../.agents/skills/break-ui/SKILL.md) | `$break-ui 用离屏样例对比短标题、三行抽奖条件和长路径，检查 125% 缩放下的提示气泡。` |

先看[界面刻度](ui-scale.md)、[底色与描边](ui-surface.md)、[文字写法](ui-text-style.md)和[动效原则](interaction.md#动效原则)。复用 [tokens.css](../src/renderer/src/styles/tokens.css) 的曲线、颜色与尺寸。用[离屏检查](testing.md#离屏检查)承载模拟数据和对照样例，避免向正式界面加入演示开关。

## 1.4.2 审查结果

以下是基于 [`eed8f54`](https://github.com/JonasWooh/Kaleido/tree/eed8f54e6dddd19de031a8a84ec97e7051750eb2) 的建议，尚未改动客户端。前两项直接影响操作和阅读，优先处理。对照图右侧是设计示意。

| 当前行为 | 建议 | 验收重点 |
| --- | --- | --- |
| [弹幕右键菜单](../src/renderer/src/MessageMenu.tsx#L54-L78)定位前尝试聚焦，七项菜单的末项还有 108 ms 等待 | 定位可见后聚焦首个可用项。去掉子项逐项淡入，鼠标打开时保留外层 140 ms 过渡。给键盘焦点加内描边 | 从首项按 ↑ 时能看到「屏蔽此人」。鼠标停在另一项时仍能辨认键盘焦点。四角打开、Esc 关闭和禁用项跳过均正常 |
| [进房弹幕](../src/renderer/src/styles/messages.css#L39-L44)在减少动态效果下仍逐条等待 | 仅在减少动态效果下清除进房行的延迟 | 12 条和 24 条均立即可读，普通模式的顺序、回到该栏不重播和 SC 倒计时保持原样 |
| [提示气泡](../src/renderer/src/TitleTooltip.tsx#L51-L57)按固定的 56 px 决定上下方向，三行时可被裁切 | 测量内容实际高度，优先选择放得下的一侧，两侧都不足时限制在窗口内。保留横向校正 | 鼠标和键盘分别触发，检查窗口四边、三行抽奖条件、无空格路径及 125% 缩放 |
| [直播导航](../src/renderer/src/styles/player.css#L236-L242)用两组关键帧，反向时从固定端点重播 | 鼠标开合沿用[布局菜单的可反向过渡](../src/renderer/src/styles/motion-settings.css#L10-L13)，快捷键直接显示。保留退场时的 `inert` 和[重开取消卸载](../src/renderer/src/usePresence.ts#L12-L22) | 快速开关后不闪回原点。连续按 Ctrl+L、Esc、Ctrl+L，输入框仍能键入，旧定时器不卸载新面板 |
| [普通弹幕的时间](../src/renderer/src/styles/messages.css#L96-L106)在三级文字色上又降到 55% 不透明度 | 先试直接使用 `--text-3`，与[设置预览](../src/renderer/src/styles/motion-settings.css#L114)一致。保留 11 px 和原有行距 | 四套配色对照阅读，另看悬停、自定义气泡、紧凑模式和隐藏时间，避免和正文抢注意力 |

**暂缓在其他界面复用菜单逐项入场和进房逐条等待。** 新增高频控件时，先保证用户看得到自己正要操作的目标。

### 弹幕右键菜单

离屏挂载真实组件，模拟选中他人弹幕的一段文字。首次调用 `focus()` 时按钮仍为 `visibility: hidden`，焦点留在页面。等菜单可见后手动聚焦首项，将动画停在 80 ms，发送 ↑ 键事件，焦点已到末项，此时末项自身的不透明度为 0。仅移除[子项动画](../src/renderer/src/styles/motion-settings.css#L138-L144)后，同一帧末项自身的不透明度为 1，外层约为 0.97。两项修正需分别验证。使用同一类名的 [ContextMenu](../src/renderer/src/ContextMenu.tsx) 也要回归。

![菜单打开 80 ms 时，左侧末项仍不可见，右侧显示所有选项和键盘焦点示意](images/ui-review-menu.png)

### 进房弹幕

用普通 [ChatItem](../src/renderer/src/ChatItem.tsx#L169-L172) 设置连续序号，在离屏页启用[减少动态效果的 CSS 分支](../src/renderer/src/styles/accessibility.css#L5-L11)。第 12 条延迟 330 ms，第 24 条延迟 690 ms。在 200 ms 处两条仍只有 25% 不透明度。只将 `.ev-new.ev-cascade` 的 `animation-delay` 归零后，同一帧两条均已完全显示。保留 1 ms 动画以触发[入场完成标记](../src/renderer/src/MessageRows.tsx#L11-L20)。[现有测试](../tests/room-timeline-integration.cjs#L14-L42)断言每行间隔 30 ms，实施时需按系统偏好分别检查。

### 其他测量

- 用 [TitleTooltip](../src/renderer/src/TitleTooltip.tsx) 显示[抽奖提示](../src/renderer/src/LotteryBadges.tsx#L101)格式的三行样例。按钮距顶 60 px，间距 7 px，气泡高 62 px。100% 和 125% 缩放下气泡顶部都在 −9 CSS px。[查看对照](images/ui-review-tooltip.png)
- 将导航样式单独应用于侧栏，进场 70 ms 时切入退场，横向偏移从 −4.34 px 跳至 0，不透明度从 0.85 跳至 1。这里只测了 CSS 切换，整窗快速重开还需实机判断。
- 按 Electron 计算的普通弹幕底色与时间文字合成色，四套配色对比度从 2.19–2.51∶1 提至 5.11–5.53∶1。实际阅读时是否过亮需要看连续弹幕。[查看浅粉配色对照](images/ui-review-time.png)

## 保留现有设计

- [弹幕平滑上移](../src/renderer/src/arrivalMotion.ts#L10-L58)承接上一批未走完的距离。保留这段帮助跟读的移动，也保留刷屏和减少动态效果时的降级。无需给每条实时消息再加弹跳或模糊。
- [悬停提示](../src/renderer/src/TitleTooltip.tsx#L111-L119)首次等 320 ms，连续浏览相邻控件缩短到 40 ms。保留滚动抑制，避免鼠标不动时弹幕不断触发提示。
- [右键菜单](../src/renderer/src/ContextMenu.tsx#L12-L18)已能按点击位置决定展开原点。下一轮可把同样的思路用于[播放器「更多」](../src/renderer/src/PlayerChrome.tsx#L212-L223)，在窄栏和贴边小窗检查翻转后的方向。继续使用现有 CSS、原生弹出层和 Web Animations API。
