# 直播间网页功能调研（2026-10-24）

检查日期：2026-10-24。以下保留首次调研时的证据状态。后续已接入关注直播、用户卡片、本机屏蔽、粉丝牌管理、轻量互动提示，本机收藏、可选的连续重复弹幕分段合并，以及关键词和用户高亮，使用方法与最新验证范围见 [直播工具箱说明](community.md)。服务器近期消息已在 2026-12-04 接入（登录后返回最近 10 条、未登录为空；推送与列表用同一个 `id_str`），见 [服务器近期消息](roadmap-history.md#进房先显示最近的弹幕服务器近期消息2026-12-04-实验同日接入)。

本次匿名打开常规直播间，读取公开前端脚本，并对部分只读接口发起不带 Cookie 的请求。没有读取本机登录会话，也没有执行佩戴、关注、发弹幕或付款请求。网页内部接口不是稳定的第三方开发协议，实际接入时仍需复核返回结构、WBI、权限和错误处理。

## 当时的接入建议

| 优先级 | 功能 | 适配到本应用的方式 | 当前证据 |
| --- | --- | --- | --- |
| 高 | 我关注的正在直播列表 | 添加栏旁提供列表，点主播直接添加房间，不必复制链接 | 导航栏脚本确认 GET；匿名返回 -101，登录结果待验证 |
| 高 | 点击昵称查看用户卡片 | 主动查看时读取头像、简介、粉丝牌等；短期缓存，避免每条消息请求 | 主脚本确认 GET；对公开主播匿名请求成功 |
| 高 | 关键词与用户屏蔽 | 先做本地显示过滤；可选同文折叠、特别关注的词高亮，完整历史仍按记录设置保存 | 互动面板明确有关键词／用户屏蔽；折叠和高亮是适配建议 |
| 中 | 粉丝牌查看与切换 | 放在输入框左侧，显示当前佩戴牌；按账号缓存，佩戴必须手动操作 | 互动面板确认列表 GET、佩戴／摘下 POST；列表匿名返回 -101，写入未执行 |
| 中 | 轻量进场／关注提示 | 一个短暂的小横幅，合并密集事件；可关闭，避免全屏特效堆叠 | 主脚本有 ENTRY_EFFECT、INTERACT_WORD 及 V2 分支；本应用尚未解析 |
| 低 | 初次进房补取近期弹幕 | 与本地历史明确区分，复核去重契约后再考虑手动补取 | 网页确认近期消息 GET；未开播房间返回成功但列表为空，不能承诺补齐离线历史 |

## 关注列表

- `GET https://api.live.bilibili.com/xlive/web-ucenter/v1/xfetter/GetWebList`
- 网页参数：`hit_ab=true`，`_` 为时间戳。
- 匿名探测返回 HTTP 200、业务码 `-101`、`账号未登录`。
- 登录后的列表结构、开播标志与分页能力尚未核实。首次打开列表时请求、主动刷新或低频刷新即可，不跟随每批弹幕请求。开播提醒是进一步建议，需要单独处理通知开关和刷新间隔。
- 来源：[网页导航栏脚本](https://s1.hdslb.com/bfs/live-pkg/blive/bilili-page-component-navbar-top-v3/navbar-v3.js)。

## 用户卡片

- `GET https://api.live.bilibili.com/xlive/app-ucenter/v2/card/user`
- 网页参数：`uid` 为被查看用户，`ruid` 为主播，`ignore_card_switch=true`。
- 对主播 uid `434334701` 的匿名探测成功，返回字段包括 `uname`、`face`、`desc`、`fans_medal`、`wealth_info`、`guard`、`is_mystery` 等。
- 建议只在用户主动查看时读取，尊重服务端的匿名、隐身及展示限制。匿名访问主播卡片成功，不等于任意观众都能读取同样字段。
- 来源：[直播间主脚本](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/app.4532d1733e8b926c8868.js)。

## 屏蔽和显示设置

网页互动面板有弹幕屏蔽、关键词列表、用户列表和礼物特效关闭入口。建议先做本地显示设置：按关键词／uid 过滤、同文折叠、特别关注的词高亮。过滤不删除已有记录，也不改变发送或付款逻辑。

本次未确认同步 B 站屏蔽列表的完整接口契约。`GetDMConfigByGroup`／`AjaxSetConfig` 是发送配置相关接口，不能当作关键词屏蔽接口使用。本地过滤不依赖它们，也不会修改 B 站账号设置。

来源：[互动面板脚本](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/9649.32f64ca022176b23dad3.js) 的屏蔽面板、`addShieldWord`、用户／关键词列表及特效开关代码。

## 粉丝牌

- 列表：`GET /xlive/app-ucenter/v1/fansMedal/panel`，分页与返回结构需要登录后核实。
- 佩戴：`POST /xlive/app-ucenter/v1/fansMedal/wear`，网页提交 `medal_id`、`target_id`。
- 摘下：`POST /xlive/app-ucenter/v1/fansMedal/take_off`，网页提交 `target_id`。
- 列表匿名探测返回 `-101`。这里只确认网页请求形式，未验证真实账号佩戴结果，也未执行写接口；正式接入需沿用主进程 Cookie、csrf 和会话切换保护。
- 来源：[互动面板脚本](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/9649.32f64ca022176b23dad3.js)。

## 进场动效

网页处理 `ENTRY_EFFECT`、`ENTRY_EFFECT_MUST_RECEIVE`、`INTERACT_WORD`、`INTERACT_WORD_V2`，可作为进场和关注互动提示的线索。本应用已经解析 `WATCHED_CHANGE` 更新看过人数，单纯接这个人数事件不算新功能。

`INTERACT_WORD_V2` 有编码数据及解码步骤，不能直接套旧版字段。需复核格式、不同事件的去重及通知类型。建议只动画一个小横幅，给并发数量、显示时间和队列设上限，提供关闭入口并尊重“减少动态效果”。

来源：[直播间主脚本](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/app.4532d1733e8b926c8868.js)。

## 服务器近期消息

- `GET /xlive/web-room/v1/dM/gethistory?roomid=<房间号>&room_type=<类型>`。
- 对房间 `21452505`、`room_type=0` 的匿名探测业务码为 0，返回 `admin`、`room`，其中 `room` 长度为 0；房间初始化接口同时确认 `live_status=0`。
- 这不是任意时间范围的历史查询，也未确认分页或保留时长。需在有消息的房间验证内容、稳定 ID、时间字段和去重策略。不能替代 SQLite 历史，也不能宣称补回关闭应用期间的全部弹幕。
- 来源：[直播间主脚本](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/app.4532d1733e8b926c8868.js)。

## 页面观察与材料

[常规直播间](https://live.bilibili.com/21452505) 本次匿名页面显示未开播、房间观众和主播公告；更多设置可见分享、复制和消费管理入口。推荐中的房间链接也可能进入赛事或活动专页，其组件和接口不应视为所有直播间通用。

公开脚本及去除消息内容的匿名探测摘要保存在忽略提交的 `test-results/bili-web/`；`probes.json` 只记录路径、状态、业务码及字段名称，没有 Cookie 或令牌。以上为当日检查结果，后续接入应重新验证。

## 直播弹幕回复

2026-12-29 匿名读取[直播网页](https://live.bilibili.com/1)及其公开脚本，核对普通直播间的文字回复链路。未带登录 Cookie，未向直播间发送消息。

- [菜单](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/438.31d172a13abecbfe31c7.js)要求房间与消息都开放回复。选中后带入用户 UID、昵称和原消息 ID。排除匿名房、主播和联播转发。Kaleido 只向有公开 UID、昵称和稳定消息 ID 的其他观众提供入口。
- [直播间与弹幕数据](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/app.2180aad96e21c2071441.js)提供 `dm_reply.show_reply`、`room_anonymous.open_anonymous`。推送从 `info[0][15].extra` 读取 `show_reply`、`id_str`，近期消息从 `reply` 和 `id_str` 读取。接收时仅显示公开回复对象。
- [输入区](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/9649.549aaf17556f122e502e.js)沿用 `/msg/send`，正文单独提交。目标 UID 放入 `reply_mid`，原始字符串 ID 放入 `replay_dmid`（网页拼写）。普通公开回复的 `reply_attr`、`reply_type` 为 0，`reply_uname` 为空。与[社区整理的字段](https://minisheeep.github.io/bilibili-API-collect/docs/live/danmaku.html)交叉核对。动态评论接口不参与。

模拟测试覆盖同名用户、跨房、主进程签名前后复核、同房冷却、失败回填、账号切换和监控室。未验证真实账号的服务端接受、对方通知和各分区权限差异。
