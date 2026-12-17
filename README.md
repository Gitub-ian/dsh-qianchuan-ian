# dsh-qianchuan-ian（千川 v2）

巨量千川两个日常技能（**乘方·推商品计划复制** / **直播巡航盯盘控量**）的 DSH 插件。
v2 的重心是**配置**：新用户不用记路径、不用改脚本，跟着对话把参数答一遍，插件自己把三张表、配置文件、浏览器实例、快捷方式全部建好。

## 安装

**从 npm（推荐）**

```bash
# 在 DSH profile 目录里装（Windows）
cd C:/Users/admin/.dsh/profiles/desktop
pnpm add dsh-qianchuan-ian
# 然后在该 profile 的 package.json 里把这个包名加进 dsh.profile.bundles，重启 DSH
```

**从本地目录**

```json
{
  "dependencies": { "dsh-qianchuan-ian": "file:C:/path/to/dsh-qianchuan-ian" },
  "dsh": { "profile": { "bundles": ["dsh-qianchuan-ian"] } }
}
```

与旧版 `dsh-qianchuan-toolkit` 可以并存：包名、cordis id、技能名、数据目录（`~/.qianchuan-cruise-v2`）、端口（9401+/9501+）都不冲突；两者同时启用时技能功能重叠，建议只保留一套。

## 装好之后有什么

| 技能 | 什么时候用 | 入口 |
| --- | --- | --- |
| `qianchuan-ian-setup` | 第一次用、要改配置 | 对话：「开始配置」「改乘方 ROI 门槛」 |
| `qianchuan-ian-cf` | 复制一条乘方计划 | 对话：「复制这条计划 <计划ID>」 |
| `qianchuan-ian-live` | 盯盘、掉 ROI 自动控预算；顺带只读巡查低效素材 | 对话：「开始巡航」 |

## 首次配置（7 步，对话式或网页式）

**第一件事是选配置方式**：`guide next --json` 第一次返回 `action: "mode"`，弹窗二选一——「对话式」继续在对话里问答；「网页式」直接给本地页面（`node bootstrap.mjs panel --no-open`）。两种方式写的是**同一份配置**，随时能改（`guide mode chat|web`）。

agent 每次先跑 `node bootstrap.mjs guide next --json`，按返回的 `action` 走；`action` 不是 `null` 就先用弹窗问、再执行 `command`。

**最快路径（推荐，少弹授权）**：一次弹窗把所有问题问完，答案写成 `answers.json`，只跑一条命令装完（建目录 + 三张表 + 写全部配置 + 建实例 + 快捷方式 + 同步巡航配置）：

```bash
node bootstrap.mjs install --file answers.json
```

没答的可选项自动补默认值；必需项缺了整批不写并列出原因。装完只剩「扫码 → 绑定」。

> **数据目录**：默认在当前工作区里的 `.qianchuan-cruise-v2`（沙箱可直接写，不用每次授权）；老机器上已有 `~/.qianchuan-cruise-v2` 时沿用旧的；`--data <目录>` 或 `QCV2_DATA` 可覆盖。快捷方式与拉起服务会自动带上 `--data`，从桌面启动也认同一个目录。

1. **环境自检**：`node bootstrap.mjs guide`
   查 Node、找 Chrome、建数据目录、生成三张表的空模板。
2. **选配置方式**：`node bootstrap.mjs guide mode chat|web`——对话式继续往下；网页式跳到 `panel` 页面（见下节），页面上填完装好再回来 `guide next`。
3. **选产品线**：`node bootstrap.mjs guide answer product cf|live|both`（弹窗三选一）
4. **一次问完、一次写入**：`guide next --json` 的 `questions` 是全部剩余项；agent 用**一次**弹窗（界面显示 1/7…7/7）问完，把答案写成 `answers.json`，跑一次 `guide apply --file <answers.json>` 统一校验并落盘。
   - 乘方：账户（名称/ID）、素材模式（白名单/全选）、白名单 ROI 门槛、回看天数、删前是否确认、计划名后缀、数据口径
   - 巡航：账户（名称/ID/乘方|全域/抖音号列表）、盯盘节点、ROI 底线、最低消耗、控量预算、通知、自动开关
   - **素材数据库**：`action: "data"` 时弹窗让用户发平台导出的素材 xlsx → `guide data <文件>`（按素材ID去重并入并重建白名单）；也可以 `guide skip data` 先跳过。
5. **建实例**：`node bootstrap.mjs guide build`（一账户一实例 / 一个抖音号一个巡航实例，含浏览器快捷方式）
6. **扫码绑定**：`node bootstrap.mjs launch <实例id>` → 扫码 → `node bootstrap.mjs guide bind <实例id> --aavid <账户ID> --name <账户名>`
7. **体检收工**：`node bootstrap.mjs guide check` → `node bootstrap.mjs guide finish`

> 配置引导没走完（`guide.state.json` 缺失或 step < 5）时，`scripts/copy.mjs` / `scripts/live.mjs` 会直接拒绝并提示 `guide next --json`（调试可加 `--force`）——避免拿真实账户试错。

## 网页配置页（不想对话填表就用这个）

一条命令拉起本地页面：

```bash
node bootstrap.mjs panel            # 自动拉起服务并打开 http://127.0.0.1:9470/setup
node bootstrap.mjs panel --no-open  # 只打印地址，自己粘到浏览器
```

页面上六块，从上到下就是配置流程。页头显示当前配置方式，旁边的「切换」随时改；实例列表里没绑的会多出输入框（乘方填账户ID、巡航填抖音号名称），点「绑定」等价于 `guide bind`，绑完提示自动消失：

1. **产品线**：乘方 / 巡航 / 两条都要（点按钮，不用记命令）。
2. **参数**：两条产品线的全部配置项做成表单（账户、素材模式、ROI 门槛、回看天数、盯盘节点、控量预算、通知…），带当前值和默认值；必填缺了会提示。
3. **素材数据库**：把平台导出的 xlsx 拖进虚线框，自动并库并重建白名单；也能下载「素材数据库 / 白名单 / 素材库」三张表看看。
4. **安装**：点一次「安装」= 建目录 + 三张表 + 写全部配置 + 建实例 + 出快捷方式（等价于 `install --file answers.json`），执行日志直接显示在页面上。
5. **实例**：「打开浏览器」拉起对应实例（已在跑就显示端口）；巡航总开关在这直接切 running / paused。
6. **体检**：一键跑 `guide check`，结果贴出来。

安全：只监听 `127.0.0.1`，只接受本机页面发来的请求（外部 Origin 一律 403），拿不到公网。

## 三张表（乘方）

都在 `<数据目录>/templates/`，插件自己建、自己维护，**不用问路径**：

- `素材数据库.xlsx`：平台导出的素材表现（素材ID / 创建时间 / 视频名称 / 综合营销ROI / 整体消耗）。用户把数据发给 agent，`node bootstrap.mjs guide data <文件>` 按素材ID去重并进去。
- `白名单.xlsx`：由素材数据库按「ROI > 门槛、近 N 天」自动生成；同名的 JSON 给脚本吃，xlsx 给人看。
- `素材库.xlsx`：在投计划当前挂着哪些素材的快照（脚本跑复制时自动更新）。

## 配置怎么被技能读到

- 乘方：`scripts/copy.mjs <实例id> <cmd>` 先把 `skills/cf.json` 翻译成 `QC_*` 环境变量（`QC_WORKDIR`、`QC_OUT`、`QC_METRIC`、`QC_WL_OFF`、`QC_WHITELIST`、`QC_NOTIFY`），再调用原技能脚本——技能业务代码一行没改。
- 巡航：`scripts/live.mjs <实例id> <cmd>` 先把 `skills/live.json` 写成 `targets.json` + `notify.json`，并把 `QC_HOME` 指到数据目录，再调用原技能脚本。
- 改了配置：下一次调用自动生效，不用重启。
- 巡航默认节点 `5,15,30,45,55`：`:05` 回读**上一小时定稿值**（整点后平台还会补记消耗、净成交会因退款回冲而变，时中达标定稿却跌破的会漏控），`:15`–`:55` 读当前小时。老配置若正好是旧的 `15,30,45,55`，同步 `targets.json` 时自动补一个 `5`；自己改过节点的原样保留。
- 素材数据巡航 `material-watch.mjs`（只读）：每 `:10` / `:40` 读素材**当天累计**消耗与 1 小时净成交 ROI，投放中且「消耗 > 100 且 ROI < 1.5」或「消耗 > 80 且 ROI = 0」的汇总推一条通知 + 截图；只读不动手（不控量、不暂停、不改计划），由守夜拉起、看门狗兜底。

## 命令速查

```
node bootstrap.mjs install --file a.json     # 一条命令装完（推荐）
node bootstrap.mjs guide                     # 首次引导（逐步模式）
node bootstrap.mjs guide next --json         # 下一步该问什么（机器可读）
node bootstrap.mjs guide overview --json     # 全部配置项与当前值
node bootstrap.mjs guide apply --file a.json # 一次写入多项
node bootstrap.mjs guide skip data           # 先跳过素材数据库
node bootstrap.mjs guide set cf.roiGt 1.8    # 改一项
node bootstrap.mjs guide build               # 按清单建实例
node bootstrap.mjs guide bind <id> --aavid … # 绑定账户
node bootstrap.mjs guide check / finish      # 体检 / 收工
node bootstrap.mjs tables [status|init|wl|data <xlsx>]
node bootstrap.mjs panel [--port 9470] [--no-open]  # 网页配置页
node bootstrap.mjs launch <id> | daemon [start|stop|status|install] | list
node scripts/copy.mjs <id> search <计划ID> --aavid <账户ID>
node scripts/live.mjs <id> hourly
node scripts/live.mjs <id> runstate paused   # 巡航总开关：running | paused | scheduled
```

## 数据目录

默认在当前工作区的 `.qianchuan-cruise-v2`（老机器已有 `~/.qianchuan-cruise-v2` 就沿用；`--data` 或 `QCV2_DATA` 可覆盖）：
`settings.json`、`skills/cf.json`、`skills/live.json`、`accounts.json`、`awemes.json`、`instances.json`、`targets.json`、`notify.json`、`run-state.json`、`templates/`、`profiles/<instances>/`、`locks/`、`logs/`、`align/`、`imports/`（网页配置页拖进来的原始 xlsx）。

## 巡航总开关

巡航以数据目录里的 `run-state.json` 为唯一权威（`running` / `paused` / `scheduled`）：看门狗、守夜、盯盘、通知、定时器启动或每轮都先读它，非 `running` 一律静默退出。

```
node scripts/live.mjs <id> runstate paused     # 暂停：先写开关再收进程（不要只杀进程，看门狗会反复拉起）
node scripts/live.mjs <id> runstate running    # 恢复
node scripts/live.mjs <id> runstate scheduled  # 只留定时器，到点自动转 running
node scripts/live.mjs <id> runstate            # 只看当前状态
```

## 上游技能同步

`assets/cf-product`、`assets/live-control` 是 [dsh-qianchuan-toolkit](https://github.com/Gitub-ian/dsh-qianchuan-toolkit) 技能的打包副本（当前基线 **1.1.19**），按补丁方式升级；本插件自己的技能改动记在 [`docs/skill-patches.md`](docs/skill-patches.md)。外壳层（`bootstrap.mjs`、`guide*`、三表、`bridge`、`instances`、`scripts/{copy,live}`、`assets/setup`）不随上游变化。

## 铁律

- 一个千川账户只建一个乘方实例；一个抖音号同一时间只投一条线（乘方或全域）。
- 复制计划：先搜索、只留 1 条、截图给用户确认，用户回「确认删除」才删；某抖音号没素材就上报，不硬加。
- 巡航：只在配置的时间点、ROI 低于底线且已有消耗时控量，异常才通知。
- 不问用户路径、不猜 aavid、不拿真实账户做测试（测试用 `QCV2_DATA` 指到临时目录）。