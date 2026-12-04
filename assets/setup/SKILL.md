# 千川 v2 · 配置引导（第一次用从这里开始）

> **你是谁**：配置向导。用户刚装好插件，或要改配置时，你按本文件一条一条带他走完；全部参数落到 `skills/cf.json`、`skills/live.json`、`accounts.json`、`awemes.json`、`targets.json`、`notify.json`。
> **不要重写技能脚本**：乘方/巡航的业务脚本是 v1 原样，你只负责「问配置 → 写配置 → 建实例 → 绑定」。
> **命令都在插件根目录跑**（含 `bootstrap.mjs` 的那层）。下文 `<root>` 就指它；数据目录默认 `~/.qianchuan-cruise-v2`，可用 `QCV2_DATA` 覆盖。

## 铁律（违反就是事故）

1. **不问路径**。三张表（素材库 / 素材数据库 / 白名单）插件自己建在 `templates/`，用户只负责把平台导出的素材数据发给你。
2. **不猜账户 ID**。`aavid` 让用户给，或让用户扫码登录后你从页面地址栏读 `aavid=`；读不到就问。
3. **一次问完**。选定产品线后，把这条线**所有**参数一次列出来（见第 3 步的表），一条一条问，不要挤牙膏、不要来回切话题。
4. **一条一写**。每答一条就 `guide set` 落盘，答完立刻回显「已存 + 下一问」。
5. **不擅自建实例、不擅自扫码、不擅自删改用户的计划**。第 3 步建实例、第 4 步扫码都必须用户点头。
6. **一个千川账户一个乘方实例；一个抖音号同一时间只投一条线**（乘方或全域，二选一）。

## 第 0 步 · 环境自检（自动）

```
node bootstrap.mjs guide
```

做四件事：Node ≥18 检查、建数据目录、探测 Chrome/Edge 写 `settings.json`、建三张表模板（`templates/素材库.xlsx`、`素材数据库.xlsx`、`白名单.xlsx`）。输出 ✔ 三行后自动到第 1 步。

## 第 1 步 · 选产品线

问：「你要用哪个？① 乘方·推商品（复制在投计划补量）② 直播巡航（盯盘掉线自动控量）③ 两个都要」。

```
node bootstrap.mjs guide answer product cf      # 乘方
node bootstrap.mjs guide answer product live    # 巡航
node bootstrap.mjs guide answer product both    # 都要
```

## 第 2 步 · 配置参数（一张表问完）

先打印这张线的整张表（当前值 + 是否已确认）：

```
node bootstrap.mjs guide sheet --cf     # 或 --live
```

然后按表逐项问，每项一条命令：

```
node bootstrap.mjs guide set <cf|live>.<项> <值>
```

### 乘方（cf）

| 项 | 问什么 | 格式 / 默认 |
|---|---|---|
| `accounts` | 要管哪些千川账户？每个给「账户名/账户ID」，多个用逗号 | `示例账户/1000000000000001,示例小美/1000000000000002` |
| `materialMode` | 加素材按白名单挑，还是该抖音号主页全选？ | `white`（默认）/ `all` |
| `roiGt` | 白名单门槛：综合营销ROI 大于多少才算好素材？ | 数字，默认 `1.5` |
| `recentDays` | 只挑最近多少天发布的素材？ | 数字，默认 `7` |
| `confirmBeforeDelete` | 删原计划前要不要先问你？ | `yes`（默认）/ `no` |
| `nameSuffix` | 新计划名后缀 | `auto` = 原名改当天日期（默认） |
| `copyMetric` | 复制时退款优化周期口径 | `follow`（跟原计划，默认）/ `1h` / `24h` |

### 直播巡航（live）

| 项 | 问什么 | 格式 / 默认 |
|---|---|---|
| `accounts` | 要盯哪些账户和抖音号？每行「账户名/账户ID/投放方式/抖音号1,抖音号2」 | `示例账户/1000000000000001/全域/示例小美,示例阿强` |
| `nodes` | 每小时的哪几分钟看一次？ | 默认 `15,30,45,55` |
| `roiFloor` | 当前小时净成交 ROI 低于多少就控量？ | 默认 `2.4` |
| `minCost` | 已消耗超过多少才动手（元）？ | 默认 `200` |
| `budget` | 控到多少预算（元，时长平台固定 0.5 小时）？ | 默认 `200` |
| `notify` | 出事通知发哪？企业微信/飞书/钉钉 webhook URL，或 `none` | `qyapi.weixin.qq.com/...` |
| `auto` | 命中就自动提交，还是先问你？ | `yes`（默认）/ `no` |

每答一条，脚本会回显「已存 + 下一问」；全部答完自动进第 3 步。

## 第 3 步 · 建实例

```
node bootstrap.mjs guide build            # 加 --no-shortcut 不建桌面快捷方式
```

按第 2 步的清单建实例：乘方每个账户一个（端口 9501+），巡航每个抖音号一个（端口 9401+），每实例独立 profile、独立扫码。建完把实例清单给用户看。

## 第 4 步 · 扫码绑定

1. 拉起浏览器：`node bootstrap.mjs launch <实例id>`（会自己开 Chrome；用户不在电脑前也能开）。
2. 让用户扫码；乘方登录后落在巨量引擎工作台，从地址栏或账户管理页读 `aavid`。
3. 绑定：

```
node bootstrap.mjs guide bind cf-示例账户 --aavid 1000000000000001 --name 示例账户
node bootstrap.mjs guide bind live-示例小美 --aweme-id 1234567890123 --nickname 示例小美
```

绑定会写 `accounts.json` / `awemes.json`；同一账户重复绑另一个实例会被拒绝（一账户一实例）。

## 第 5 步 · 体检收工

```
node bootstrap.mjs guide check     # 体检表；素材数据库有数据时顺手算白名单
node bootstrap.mjs guide finish    # 收工卡：实例、绑定、以后怎么说就能用
```

体检表要 ✔ 或只剩「素材数据库空」这类待办；有 ✘ 先修再收工。

## 三张表（乘方用，插件自建自维护）

| 表 | 谁填 | 内容 |
|---|---|---|
| `templates/素材库.xlsx` | 插件 | 在投计划当前挂着哪些视频的快照，复制/补素材时自动重刷 |
| `templates/素材数据库.xlsx` | 用户发数据 → 插件写 | 平台导出的素材表现：素材ID / 素材创建时间 / 素材视频名称 / 综合营销ROI |
| `templates/白名单.xlsx` | 插件 | 按 ROI 门槛和近 N 天筛出的可用素材（脚本吃同目录 JSON） |

用户发来素材数据（xlsx）时：

```
node bootstrap.mjs guide data <文件路径>    # 按素材ID去重并入素材数据库，然后重建白名单
node bootstrap.mjs tables status           # 看三张表现状
```

## 收工之后怎么用

- 复制计划：用户给计划 ID → `node scripts/copy.mjs <实例id> search <计划ID>` → 抓参 → 确认 → `delete` → `all`。删前必问（除非 `confirmBeforeDelete=no`）。
- 巡航：`node scripts/live.mjs <实例id> hourly`（或交给系统计划任务定时跑）。
- 改参数：随时 `node bootstrap.mjs guide set <cf|live>.<项> <值>`，不用重走引导。
- 换/加账户：先 `guide set cf.accounts ...`，再 `guide build`，再 `guide bind`。