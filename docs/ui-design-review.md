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

## 1.4.2 之后的对照

用同一组模拟数据在 Electron [离屏检查](testing.md#离屏检查)里挂载两版组件。左侧来自 [`b108901`](https://github.com/JonasWooh/Kaleido/tree/b1089014a481c12105780a6d6b0fd2d5faeac09e)，客户端与 1.4.2 一致。右侧为本次改动。图里展示的是指定时刻的界面，实际直播时的跟读体验还要结合弹幕密度判断。

| 场景 | 修改前 | 修改后 | 设计取舍 |
| --- | --- | --- | --- |
| [右键菜单](../src/renderer/src/ContextMenu.tsx) | 菜单尚未显示就尝试聚焦，七项菜单的末项等 108 ms 才开始出现 | 定位后聚焦首个可用项。所有选项随菜单一起出现，按 ↑ 能直接选到末项 | 保留整体 140 ms 的展开，让位置变化清楚。用内描边区分键盘焦点和鼠标悬停 |
| [多行提示](../src/renderer/src/TitleTooltip.tsx) | 用固定高度判断方向，靠近窗口上沿的三行提示会被裁掉 | 按实际高度决定放在上方或下方，长路径可换行 | 保留 7 px 间距和 8 px 窗口边距。首次悬停仍等 320 ms，连续浏览时等 40 ms |
| [聚焦模式的直播导航](../src/renderer/src/FocusNavigation.tsx) | 中途收起、重开会跳到动画端点，快捷键打开也要等面板滑入 | 鼠标反向开合从当前帧继续。`Ctrl+L／⌘L` 直接显示并选中输入框内容，`Esc` 立即关闭 | 鼠标操作保留方向感，键盘连续输入时省去等待。仅切换页签时单独淡入列表 |
| [普通弹幕的时间](../src/renderer/src/styles/messages.css#L96-L108) | 三级文字色再降到 55% 不透明度，四套配色下对比度为 2.19–2.51∶1 | 使用 `--text-3`，对比度为 5.11–5.53∶1 | 保持 11 px 和现有行距。自己的弹幕、高亮、特殊气泡和礼物沿用原配色 |

### 弹幕右键菜单

选中他人弹幕的一段文字，打开菜单，停在第 80 ms。左侧的「屏蔽此人」仍然透明，右侧末项自身已完全显示，外层不透明度约为 97%。[房间测试](../tests/integration/rooms.cjs)另查窗口四角、方向键、鼠标与键盘同时指向不同项、强制颜色和 Esc。

![菜单打开 80 ms 时，右侧能读到全部七项](images/ui-review-menu.png)

### 多行提示

按钮距顶 60 px，提示高 62 px。100% 和 125% 缩放下，气泡顶部都从 −9 px 移到 103 px。窗口宽 320 CSS px、缩放 200% 时，无空格路径横向溢出从 247 px 降到 0。文字高度超过整个窗口时仍会截断，完整说明应放在可滚动的界面里。[交互测试](../tests/integration/interaction.cjs)

![三行抽奖条件从窗口上沿移到按钮下方](images/ui-review-tooltip.png)

### 直播导航

鼠标打开 70 ms 后收起，再过 40 ms 重开。原来重开时横向偏移从 −22.75 px 跳回 −28 px，不透明度归零。修改后重开前后均为 −24.43 px，面板从这里继续滑入。[播放器测试](../tests/integration/player.cjs)另查快速开合、快捷键连按和输入焦点。

![按 Ctrl+L／⌘L 的第一帧，右侧已显示导航和输入框](images/ui-review-nav.png)

### 普通弹幕时间

下图使用浅粉配色，同一批单行弹幕仍各占 32 px。深色下时间文字的对比度从 2.51∶1 提高到 5.53∶1。对比度依据普通列表背景和实际合成后的文字颜色计算。[悬停测试](../tests/integration/hover.cjs)

![浅粉配色下，右侧时间更清晰，正文和行距保持一致](images/ui-review-time.png)

### 进房弹幕

保留[原有渐进展示](../src/renderer/src/styles/messages.css#L39-L44)。间隔 30 ms，常规模式每条淡入 240 ms。八条样例的末行在两版中都延迟 210 ms，开启「减少动态效果」也沿用原有的逐条间隔。保留[已有的入场标记](../src/renderer/src/MessageRows.tsx)和[实时弹幕平滑上移](../src/renderer/src/arrivalMotion.ts)，切回房间时无需重播。

## 第二轮对照

左侧使用 [`52c5f05`](https://github.com/JonasWooh/Kaleido/tree/52c5f05662029d41c31ce60477d2abf887df4457) 的组件，右侧使用相同数据和窗口尺寸。图里的圆点与虚线框只标注测量结果。

| 场景 | 修改前 | 修改后 | 如何对照 |
| --- | --- | --- | --- |
| [榜单昵称](../src/renderer/src/SessionRankPanel.tsx) | 昵称被截断后，提示里只剩金额明细或没有提示 | 只在昵称放不下时补全名。本机累计同时保留礼物、SC 和大航海明细 | [对比本机累计](images/ui-review-rank.png) · 收窄房间栏，用鼠标停在昵称上或用 Tab 聚焦，再拉宽房间栏 |
| [默认头像](../src/renderer/src/ThumbnailImage.tsx) | 只取一个 UTF-16 编码单元，表情开头会乱码 | 取首个完整字素。跳过开头空白，空昵称保留空占位 | [对比直播导航](images/ui-review-avatar.png) · 看「🌙 月夜」「👩🏽‍💻 小吴」和「青禾」的头像。实际字形取决于系统字体 |
| [播放器更多菜单](../src/renderer/src/PlayerChrome.tsx)与[画面增强](../src/renderer/src/EnhancementMenu.tsx) | 菜单从中心缩放，同时向上移动 4 px | 更多和增强菜单从按钮旁展开，强度子菜单从选中行旁展开。翻转后起点随之切换 | [对比向右展开](images/ui-review-origin.png) · 圆点标出缩放原点。贴近窗口另一边再打开，看子菜单向左展开 |
| [画面弹幕滑块](../src/renderer/src/styles/player.css) | 每行高 26 px，中央 18 px 可以拖动 | 每条滑块上下各多 4 px 可拖动，保留 4 px 轨道和 14 px 圆点 | [对比拖动范围](images/ui-review-slider.png) · 在聚焦模式的「更多」中开启画面弹幕，从行边缘依次拖动字号、不透明度和显示区域 |

### 复查要点

- [榜单](../tests/integration/rooms.cjs)按昵称的实际可用宽度决定是否显示全名。没有资料页的昵称仅在被截断时进入 Tab 顺序，短昵称不额外占用键盘操作。
- [头像](../tests/community.test.ts)共用同一个 `Intl.Segmenter`，覆盖直播间、直播导航、直播列表、账号、动态和 SC 预览。测试包含组合重音、肤色、职业表情和旗帜。
- [播放器](../tests/integration/player.cjs)的鼠标展开用 160 ms，收起用 140 ms。键盘打开和系统减少动态效果时直接显示。面板宽 248 px、高 118 px 的样例里，「更多」向上展开时原点在 (234, 118)，向下时在 (234, 0)。坐标相对于面板左上角。
- [滑块](../tests/integration/hover-player.cjs)在距行边缘 2 px 处检查拖动。离屏样例的三个滑块中心位置保持不变，相邻行间隔 4 px，独立设置面板前后都高 186 px。
