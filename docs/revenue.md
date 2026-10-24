# 礼物与醒目留言发送

每个房间底部提供“赠送礼物”和“发送 SC”。登录后手动选择内容和数量，点击“下一步”生成一次性确认信息，核对后才会请求发送。加载目录、刷新余额、生成确认信息都只读，不下单。

## 确认与金额

- 金额统一用整数金瓜子保存：100 金瓜子 = 1 电池，1000 金瓜子 = ¥1。人民币显示最多三位小数，不把实际扣款四舍五入为更低的金额。
- 价格、收件主播 UID、背包库存和 SC 档位由主进程从 B 站读取。界面不能传入扣费金额或改写收件 UID。
- 确认信息有效期为 60 秒，一次使用后即失效。提交前再读取配置、余额和登录状态；价格、收件主播或账号变化、库存不足时不发送。
- 普通礼物和 SC 单次合计 **达到 ¥100** 时，红色警告与金额输入同时启用。主进程也检查输入金额，界面禁用按钮不是唯一检查。
- 背包礼物合计为零，展示消耗前后数量，无需输入金额。原礼物单价仅作为接口参数，不计入本次电池扣费。
- 初始及确认页焦点在“取消”。Enter 不触发付款。所有付款都需要明确操作确认按钮。
- 处理赠送期间全局只允许一笔请求；无连击、循环或自动重发。付款 POST 超时、断线或无法解析响应时，保留“待核实”结果，提示查看 B 站余额和订单。
- 本次启动以来的支出累计只计入已受理／等待派发的已支付请求；结果未知的金额单独列为待核实。这些计数在退出应用后清零，不代替 B 站账单，后续退款不会自动对账。

## 请求协议

| 用途 | 路径 | 数据位置 |
| --- | --- | --- |
| 房间礼物 | `GET /xlive/web-room/v1/giftPanel/roomGiftList` | 房间、主播、分区参数随查询字符串进行 WBI 签名 |
| 背包 | `GET /xlive/web-room/v1/gift/bag_list` | `room_id`、`mobi_app=web`、时间戳，WBI 签名 |
| 余额 | `GET /xlive/revenue/v1/wallet/myWallet` | `need_bp=1`、`need_metal=1`、`platform=pc` 等；严格读取整数 `gold`，缺失就阻止支付 |
| 电池礼物 | `POST /xlive/revenue/v2/gift/sendGoldMultiUser` | 业务参数全部放入 WBI 签名查询字符串；表单仅 `csrf`、`csrf_token`、空 `visit_id` |
| 背包礼物 | `POST /xlive/revenue/v2/gift/sendBagMultiUser` | 同上，携带背包 ID 和背包实际币种 |
| SC 配置 | `GET /av/v1/SuperChat/config` | 动态读取 `price_configs` 的 ID、价格、等级、字数和展示时长 |
| SC 下单 | `POST /xlive/revenue/v1/order/createOrder` | 表单提交 `context_id`、`ruid`、`goods_id=12`、`goods_num=1`、`pay_gold`、`biz_extra` 和 CSRF |

所有请求使用登录 Cookie 与房间 Referer，默认 15 秒超时。HTTP 客户端和付款服务均不重试 POST。SC 的 `biz_extra` 包含原文、等级和档位 ID，`trans_key` 为空，`sc_image_id=0`；未接入图片、翻译或自定义附加收费。

SC 数字状态 `5` / `DISPATCH_SUCCESS` 显示已派发；`2`、`4` / `WAITING_DISPATCH`、`DISPATCH_PENDING` 显示等待派发或审核；`12` 显示支付失败；其他状态保留订单号并显示待核实。错误码 `1300012` 提示余额不足，同时保留服务器消息与错误码。

## 范围与接口依据

礼物面板仿照网页分页：`gold_list` 为「礼物」页，`gift_data.tab_list` 提供「粉丝团」「航海」等页，均按服务端顺序显示，再加「包裹」和「醒目留言 SC」。价格、角标取自 `gift_config` 的基础／房间配置，使用服务端数量上限和预设数量。`has_imaged_gift` 在网页中只影响特效展示，不作为过滤条件；盲盒等 `pay_type=send_gift` 的礼物照常走 `sendGoldMultiUser`。

锁定规则与网页礼物点击逻辑一致：`special.is_use=0` 在网页上只显示锁图标，点击仍会发送并由服务器决定；网页自身只拦截带 `gift_tag` 2004（亲密之旅）的锁定礼物。本应用照此处理：带锁礼物可以选择，B 站提示显示在卡片和确认页，被服务器拒绝不扣费。网页发送流程只把 `special_type` 4（红包）和 10（专属页面）转到其他流程；`special_type` 3（粉丝团灯牌）按普通礼物发送，确认页提示会加入粉丝团。

保持禁用并显示原因的：`pay_type=interactive_pay`（大航海、任意门等，走未接入的 `interactive_pay/send`）、亲密之旅锁定、`special_type` 4/10、抽奖、非金瓜子或零价格礼物。同一礼物出现在多页时，任一页禁用即全部禁用，警告与提示合并显示。

礼物列表不在本地保存：每次打开面板、从包裹或 SC 切回礼物类页面、或点「刷新」都会重新读取 `roomGiftList`，生成确认信息和最终提交前还会各读一次。活动礼物下架后会自然从列表消失；确认期间下架则提示「礼物已不可用」且不发送。过期、被锁定、绑定其他房间的背包礼物不可选择。

**大航海尚未接入购买。** 当前面板中的舰长礼物标记为 `guard_gift` / `interactive_pay`，属于独立购买流程。界面会显示开通说明并禁用直送，主进程也拒绝这类条目；抽奖、定制图片等特殊购买也未接入。

未开播时不在客户端禁止 SC 或普通礼物，确认页会显示黄色提示。服务器是否接受下播后的订单尚未用真实付款验证。

协议依据于 2026-10-24 读取的 B 站公开前端：

- [直播间脚本](https://s1.hdslb.com/bfs/static/blive/blfe-live-room/static/js/app.4532d1733e8b926c8868.js)：礼物请求、背包列表、面板和账号请求处理。
- [SC 页面脚本](https://s1.hdslb.com/bfs/static/blive/live-app-superchat2/static/js/app.516faf12.js)：SC 配置、下单表单、余额请求、数字订单状态。
- [公开房间礼物接口](https://api.live.bilibili.com/xlive/web-room/v1/giftPanel/roomGiftList?platform=pc&room_id=21452505&source=live&build=0)：实际匿名响应已用于验证目录解析；当次解析出 15 项普通礼物和 1 项禁用的大航海礼物。这个数量随房间和时间变化。

登录后的钱包、背包、SC 配置字段以及真实扣费／到账仍需用户在客户端复核。实现时没有读取本地登录凭据，也没有下真实订单。

## 验证

- `bun run test`：纯模拟 API 的金额、确认、账号切换、库存、请求重放、超时和请求参数位置测试。
- `bun run test:ui`：独立临时用户目录的隐藏 Electron 窗口；模拟 IPC，拦截外部网络，验证礼物／背包／SC、大额输入、取消焦点、Enter 不付款及未开播提示，生成 `test-results/*.png`。
- `bun run build`：编译生产资源。
- 仓库原有未完成的 `archive.ts` / `settings.ts` 草稿仍会阻断全量类型检查。本次验证另使用临时配置排除这两个草稿检查主进程，并单独检查完整前端。草稿没有被本次改动覆盖。
