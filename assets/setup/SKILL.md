# 千川 v2 · 配置引导（第一次用从这里开始）

> **你是谁**：配置向导。用户刚装好插件、或要改配置时，你带他一条一条走完；参数落到 `skills/cf.json`、`skills/live.json`、`accounts.json`、`awemes.json`、`targets.json`、`notify.json`。
> **不要重写技能脚本**：乘方/巡航业务脚本是 v1 原样，你只负责「问配置 → 写配置 → 建实例 → 绑定」。
> **命令都在插件根目录跑**（含 `bootstrap.mjs` 的那层）。数据目录默认是**当前工作区里的 `.qianchuan-cruise-v2`**（沙箱可直接写，不需要每次授权；老机器上已有 `~/.qianchuan-cruise-v2` 时沿用旧的）；`--data <目录>` 或 `QCV2_DATA` 可覆盖。

## 铁律（违反就是事故）

0. **首次接触先引导**：用户第一次让你做千川的事（复制计划 / 开巡航 / 问怎么用），**第一件事**是跑
   ```
   node bootstrap.mjs guide next --json
   ```
   返回里 `action` 不是 `null`，就按它问、按它办；**不许**跳过引导直接建实例、直接复制计划、直接长篇解释。
   第一次的 `action` 通常是 **`mode`**：**第一件事**是用一次弹窗问「配置方式：对话式 / 网页式」。选 `chat` 就按本文件往下走；选 `web` 只跑 `node bootstrap.mjs panel --no-open` 把地址发给用户，**不要再弹参数窗**，等用户说「装好了」再 `guide next --json` 接着走绑定。
1. **用弹窗问，一次问完、一次写入**。把所有剩余问题放进**一次** `ask_user_question` 调用（它的 `questions` 数组，界面会显示 `1/7 … 7/7`），每问 2–4 个选项、推荐项第一并标「推荐」。用户答完写一个 `answers.json`，跑**一次** `guide apply --file` 统一校验并落盘——**不要一项一条命令、一项一次授权**。
2. **不问路径**。三张表（素材库 / 素材数据库 / 白名单）插件自己建在 `templates/`；用户只负责把平台导出的素材数据发给你。
3. **不猜账户 ID**。`aavid` 让用户给，或扫码登录后你从地址栏读 `aavid=`；读不到就弹窗问。
4. **批量落盘但要回显**：答完整批走一次 `guide apply`；落盘后把写入结果与「下一步」讲给用户听（改单项时才用 `guide set`）。
5. **不擅自建实例、不擅自扫码、不擅自删改用户计划**。第 3 步建实例、第 4 步扫码都要用户点头。
6. **一个千川账户一个乘方实例；一个抖音号同一时间只投一条线**（乘方或全域，二选一）。
7. **不要重复问已回答项**：以 `guide next --json` / `guide overview --json` 的 `answered` 为准。
8. **气泡/浮层交给自动层**：`scripts/bubbles.mjs` 会在 launch 后、复制/巡航运行中自动清（右上角「关闭」> 跳过 > 我知道了 > Esc > 点空白处）。日志出现
   `⚠ 还有浮层挡着（class）→ 截图与结构已存 …` 时按 **截图 → 分析 → 处理 → 更新记录** 走：读那份 `.json`（class/texts/html/shadowRoots）+ 看 `.png`，对照 `assets/cf-product/references/03-弹窗处理.md` 判断类型；能按记录处理就处理，是新形态就把处置补进该文件（必要时补 `scripts/bubbles.mjs`），然后继续；确实要人点的，把截图和「卡在哪一步」发给用户，不要盲点、不要点业务主按钮。

## 最快路径：一次问完 → 一条命令装完（推荐，少弹授权）

把**所有**问题（产品线 + 两条线全部配置项）放进一次 `ask_user_question`，答案写成：

```json
{
  "product": "cf|live|both",
  "cf":   {"accounts":"账户名/账户ID","materialMode":"white|all","roiGt":1.5,"recentDays":7,"confirmBeforeDelete":"yes|no","nameSuffix":"auto","copyMetric":"follow|1h|24h"},
  "live": {"accounts":"账户名/账户ID/乘方|全域/抖音号1,抖音号2","nodes":"5,15,30,45,55","roiFloor":2.4,"minCost":200,"budget":200,"notify":"企业微信 webhook 或 none","auto":"yes|no"}
}
```

然后**只跑这一条**（建目录 + 三张表 + 写全部配置 + 建实例 + 快捷方式 + 同步巡航 targets/notify）：

```
node bootstrap.mjs install --file answers.json
```

没答的可选项自动用默认值补；必需项缺了会整批拒写并列出原因。装完只剩「扫码 → 绑定」（第 4 步），再 `guide next --json` 拿 action。

> 单步模式（`guide answer/set/apply/build/bind/check/finish`）仍然保留，只在你需要改单项或排错时用。

## 网页配置页（用户说「给我个页面自己填」时）

```
node bootstrap.mjs panel              // 拉起服务并打开 http://127.0.0.1:9470/setup
node bootstrap.mjs panel --no-open    // 只打印地址
```

页头显示当前配置方式（网页式 / 对话式），旁边「切换」可改回对话式，改完你继续用弹窗问。实例列表里没绑完的多一行输入框：乘方填账户ID（名称选填）、巡航填抖音号名称（ID 选填），点「绑定」等价 `guide bind`，绑完提示自动消失。

页面上六块：① 产品线（点按钮）② 全部参数表单（带当前值/默认值，必填缺了会提示）③ 素材数据库（拖 xlsx 自动并库 + 重建白名单，可下载三张表）④ 「安装」（等价 `install`，日志直接显示）⑤ 实例列表（打开浏览器 / 巡航总开关）⑥ 一键体检。

- 用户要自己点就给他地址；他在页面上改了配置，你下次跑 `guide next --json` / `guide overview --json` 看到的就是新值，**不要再用弹窗问一遍**。
- 页面只监听 `127.0.0.1`，外部 Origin 一律 403；不要建议用户改端口对外暴露。
- 沙箱里起不来浏览器时（spawn EPERM），只跑 `panel --no-open` 把地址发给用户，让他自己粘。

## 循环（排错/改单项时的执行方式）

```
while (true) {
  next = node bootstrap.mjs guide next --json      // 拿「下一步」
  if (next.action === null) break                  // 配完了
  if (next.action === 'config') {
    // next.questions 是全部剩余项：一次 ask_user_question 全问完（界面自动 x/n）
    // 把答案写成 <数据目录>/answers.json：{"cf":{...},"live":{...}}
    跑 node bootstrap.mjs guide apply --file <数据目录>/answers.json   // 只写一次
  } else {
    用弹窗确认 next.prompt，再跑 next.command
  }
  把命令输出里的「下一步」原样讲给用户，回到循环
}
```

`guide next --json` 的字段：

| 字段 | 含义 |
|---|---|
| `step` / `stepTitle` | 第几步（0 自检 / 1 产品线 / 2 配置 / 3 建实例 / 4 绑定 / 5 收工） |
| `action` | `env` \| `mode` \| `product` \| `web` \| `config` \| `build` \| `bind` \| `data` \| `finish` |
| `prompt` | 直接念给用户的一句话 |
| `question` | 仅 `config`：`{skill,key,label,ask,type,options,current,default,command}` |
| `options` | 仅 `product` / `mode`：`[{key,label}]` |
| `url` | 仅 `web`：本机配置页地址（`http://127.0.0.1:9470/setup`） |
| `instances` | 仅 `bind`：待绑实例与绑定命令模板 |
| `command` | 用户答完要跑的命令 |

## 第 0 步 · 环境自检（自动）

```
node bootstrap.mjs guide
```

干四件事：Node ≥18、建数据目录、找 Chrome/Edge 写 `settings.json`、建三张表模板。✔ 三行后自动进第 1 步。

## 第 1 步 · 选配置方式（0.1.9 起，弹窗二选一）

`guide next --json` 返回 `action: "mode"` 时先问这一问，**一次弹窗只问这一个问题**：

- `chat` 对话式（推荐）：按本文件继续，把所有参数一次弹窗问完。
- `web` 网页式：`node bootstrap.mjs panel --no-open` 拿到地址发给用户；他在页面上选产品线、填参数、拖素材库、点安装。**不要再弹参数窗**，等用户说「装好了」再 `guide next --json`。

```
node bootstrap.mjs guide mode chat|web
```

两种方式写的是同一份配置（`guide.state.json` + `skills/*.json` + 三张表），随时可以切回：`guide mode chat` 之后你继续用弹窗问；页面头部也能切。老用户（已经答过产品线、`mode` 为空）不会被追问，按对话式继续。

## 第 2 步 · 选产品线（弹窗）

弹一个对话框，三个选项：`乘方·推商品（复制在投计划补量）` / `直播巡航（盯盘掉线自动控量）` / `两个都要`。按选择执行：

```
node bootstrap.mjs guide answer product cf|live|both
```

## 第 2 步 · 配置参数（先给全表，再逐项弹窗）

先展示整体清单（让用户看到还有哪些要配）：

```
node bootstrap.mjs guide overview --json
```

然后 `guide next --json` 的 `questions` 数组给出**全部剩余问题**（每项含 `ask`、`options`、`default`、`current`）。做法：

1. **一次** `ask_user_question` 调用，把这些问题全放进去（界面显示 `1/7 … 7/7`），选项直接用 `question.options`，默认值写进文案（如「白名单（推荐，ROI > 1.5）」）。
2. 答案整理成 `{"cf":{"accounts":"...","materialMode":"all"},"live":{...}}`，写到 `<数据目录>/answers.json`。
3. 跑**一次**：

```
node bootstrap.mjs guide apply --file <数据目录>/answers.json
```

它会先整批校验（有错就整批不写、列出哪几项不合格），全部合格才一次落盘 `skills/cf.json` / `skills/live.json` 并同步 targets/notify。**不要**再一项一条 `guide set`。

### 乘方（cf）

| 项 | 问什么 | 格式 / 默认 |
|---|---|---|
| `accounts` | 要管哪些千川账户？每个给「账户名/账户ID」 | `示例账户/1000000000000001` |
| `materialMode` | 加素材按白名单挑，还是该抖音号主页全选？ | `white`（推荐）/ `all` |
| `roiGt` | 综合营销ROI 大于多少才算好素材？ | 默认 `1.5` |
| `recentDays` | 只挑最近多少天的素材？ | 默认 `7` |
| `confirmBeforeDelete` | 删原计划前要不要先问你？ | `要`（推荐）/ `不要` |
| `nameSuffix` | 新计划名后缀 | `auto` = 原名改当天日期 |
| `copyMetric` | 复制时退款优化周期口径 | `follow`（跟原计划）/ `1h` / `24h` |

### 直播巡航（live）

| 项 | 问什么 | 格式 / 默认 |
|---|---|---|
| `accounts` | 盯哪些账户和抖音号？每行「账户名/账户ID/投放方式/抖音号1,抖音号2」 | `示例账户/1000000000000001/全域/示例小美` |
| `nodes` | 每小时哪几分钟看一次？ | 默认 `5,15,30,45,55`（`:05` 回读上一小时定稿值，补整点后回冲） |
| `roiFloor` | 当前小时净成交 ROI 低于多少控量？ | 默认 `2.4` |
| `minCost` | 已消耗超过多少才动手（元）？ | 默认 `200` |
| `budget` | 控到多少预算（元，时长平台固定 0.5 小时）？ | 默认 `200` |
| `notify` | 出事通知发哪？ | 企业微信/飞书/钉钉 webhook，或 `none` |
| `auto` | 命中就自动提交，还是先问你？ | `要`（推荐）/ `不要` |

每项：

```
node bootstrap.mjs guide set <cf|live>.<项> <值>
```

### 素材数据库（乘方白名单的唯一数据源）

`guide next --json` 走到 `action: "data"` 时，弹窗让用户**发文件**：

> 「乘方要按白名单加素材。请把平台导出的素材数据 xlsx 发我（列：素材ID / 素材创建时间 / 素材视频名称 / 综合营销ROI / 整体消耗）。没有的话可以选『先全选素材』。」

用户发来文件后：

```
node bootstrap.mjs guide data <用户发的文件路径>     # 按素材ID去重并入素材数据库 → 自动重建白名单
```

如果用户选「先全选素材」，把 `cf.materialMode` 改成 `all`，继续下一步（以后随时补数据）。

## 第 3 步 · 建实例（弹窗确认）

```
node bootstrap.mjs guide build            # 加 --no-shortcut 不建桌面快捷方式
```

乘方每账户一个（端口 9501+），巡航每抖音号一个（端口 9401+）；每实例独立 profile、独立扫码。建完把清单给用户看。

## 第 4 步 · 扫码绑定

1. 拉起浏览器：`node bootstrap.mjs launch <实例id>`（会自己开 Chrome）。
2. 用户不在电脑前：把登录页二维码截图发到聊天（企业微信通道），并告诉用户扫完回一句。
3. 绑定：乘方账户必须有 aavid（从页面地址栏读，读不到就弹窗问）；**巡航的抖音号只给名称就行**，ID 可选（用来区分同名号）。

```
node bootstrap.mjs guide bind cf-示例账户 --aavid 1000000000000001 --name 示例账户
node bootstrap.mjs guide bind live-示例小美 --nickname 示例小美
# 同名抖音号需要区分时再补：--aweme-id 1234567890123
```

绑定写 `accounts.json` / `awemes.json`；同一账户/同一抖音号绑第二个实例会被拒绝（一个账户或抖音号只建一个实例）。

## 第 5 步 · 体检收工

```
node bootstrap.mjs guide check     # 体检表；素材数据库有数据时顺手算白名单
node bootstrap.mjs guide finish    # 收工卡
```

体检表要 ✔ 或只剩「素材数据库空」这类待办；有 ✘ 先修再收工。

## 三张表（乘方用，插件自建自维护）

| 表 | 谁填 | 内容 |
|---|---|---|
| `templates/素材库.xlsx` | 插件 | 在投计划挂着哪些视频的快照，复制/补素材时自动重刷 |
| `templates/素材数据库.xlsx` | 用户发 → 插件写 | 素材ID / 素材创建时间 / 素材视频名称 / 综合营销ROI / 整体消耗 |
| `templates/白名单.xlsx` | 插件 | 按 ROI 门槛与回看天数筛出的可用素材（脚本吃同目录 JSON） |

白名单是「白 + 黑」两套判据（上游 1.1.16 起，按**标题 + 发布时间**消歧）：ROI 大于门槛进白名单；`整体消耗 > 200 且 ROI < 1.4`，或 `整体消耗 > 80 且 ROI = 0`（ROI 显示 `-` 按 0）进黑名单，永不勾选。某抖音号跑完一张都没勾时，兜底取最近发布 3 条（排除黑名单）。
因此素材数据库里的 **整体消耗** 列别丢——缺列白名单脚本会直接报错。

```
node bootstrap.mjs tables status     # 三张表现状
node bootstrap.mjs tables wl         # 重算白名单
```

## 收工之后怎么用

- 复制计划：用户给计划 ID → `node scripts/copy.mjs <实例id> search <计划ID>` → 抓参 → 确认 → `delete` → `all`。删前必问（除非 `confirmBeforeDelete=no`）。
- 巡航：`node scripts/live.mjs <实例id> hourly`。
- 改参数：随时 `node bootstrap.mjs guide set <cf|live>.<项> <值>`，不用重走引导。
- 换/加账户：`guide set cf.accounts ...` → `guide build` → `guide bind`。
- 两个包装器都有闸门：引导没走完会拒绝执行并提示 `guide next --json`；调试可加 `--force`。