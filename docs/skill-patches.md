# 技能补丁台账（ian 相对上游 dsh-qianchuan-toolkit）

本插件的两个技能目录是上游技能的**打包副本**：

- `assets/cf-product/` ← `dsh-qianchuan-toolkit/assets/cf-product/`
- `assets/live-control/` ← `dsh-qianchuan-toolkit/assets/live-control/`
- `assets/setup/` ← ian 独有（配置向导技能，上游没有）

当前基线：**dsh-qianchuan-toolkit 1.1.19（2026-12-09）**，同步日 2026-12-10（ian 0.1.7）。

## 一、同步上游的流程（不要直接覆盖 assets）

```bash
# 1) 取上游 npm 包
npm pack dsh-qianchuan-toolkit@<版本> --pack-destination <临时目录>   # 或从 GitHub 下载
# 2) 与「ian 的旧上游基线」做 3-way merge（旧基线在 git 历史里：本插件首个提交 a9ca02f 的 assets 即 1.1.4）
git show a9ca02f:assets > ...  # 或 npm pack dsh-qianchuan-toolkit@1.1.4
# 3) 逐文件合并：只把上游的改动带进来，ian 自己的补丁（下表）保持在原位
# 4) 合并后自检
node test.mjs
grep -rn "^<<<<<<<\|^>>>>>>>" assets || echo NO-MARKERS
```

外壳层（`bootstrap.mjs / guide*.mjs / skills.mjs / tables.mjs / bridge.mjs / config.mjs / instances.mjs / lnk.mjs / scripts/{copy,live,instance-env,bubbles}.mjs / lib/index.js / assets/setup`）**永不接受上游覆盖**，只随本插件自己的版本演进。

## 二、ian 独有的技能补丁（上游没有，合并时必须保留）

### 1. `assets/cf-product/`

| 文件 | 补丁 | 为什么 |
|---|---|---|
| `SKILL.md` | 顶部加「动手前先自检 → guide next」+「v2 插件托管」说明块（配置从 `skills/cf.json` 读、执行入口走 `scripts/copy.mjs`） | 让技能在 ian 里先走配置引导，不直接开跑；上游「最高原则·铁律」保留在其后 |
| `scripts/copy.mjs` | 看门狗超时：`materials` 也按 900s（上游只对 `all` 放宽） | 补素材要逐个抖音号读卡片，200s 不够会误杀 |
| `scripts/capture.mjs` | 写 `params.json` 前 `fs.mkdirSync(path.dirname(outFile), { recursive: true })` | 首次在新机器/新实例跑时输出目录还不存在，否则抓参白跑 |
| `references/05-弹窗清单.md` | **P6 归 ian**（乘方「联盟合作达人自动投」vmok 弹窗，只点 ✕）；上游同编号的「平台公告横幅」顺延为 **P7** | 两个版本各自占用了 P6，编号不能共用 |
| `references/03-弹窗处理.md` | §G 自动清理层（`scripts/bubbles.mjs`）+ §H 未知弹窗五步（截图→分析→处理→更新记录）；关闭优先级改为「右上角关闭/× > 跳过 > 我知道了 > 空白」 | v2 要无人值守跑，用户 2026-12-05 定「以气泡自带关闭为准」 |

### 2. `assets/live-control/`

| 文件 | 补丁 | 为什么 |
|---|---|---|
| `SKILL.md` | 顶部加「动手前先自检」+「v2 插件托管」说明块（配置从 `skills/live.json` 读、入口 `scripts/live.mjs`、数据目录 `~/.qianchuan-cruise-v2`） | 同 cf |
| `scripts/account-lib.mjs` | 入口记录 `entry-state.json` + `verifyEntry()` 四项校验（地址栏入口 / 地址栏账号 / 页内账号 / 列表就绪），已对就不导航 | 每次巡航都重导航会丢登录态、拖慢一轮 |
| `scripts/cdp-lib.mjs` | `page.on(method, fn)` 事件订阅（`Network.responseReceived` 等） | hourly 要从列表接口抓「抖音号 → 计划ID」，没有事件订阅拿不到响应 |
| `scripts/hourly.mjs` | ① `setEntryStateFile(<QC_HOME>/entry-state.json)`；② 监听 `list-optional/list-required` 响应，用 `adInfos` + `adRoomInfoMap` 自动写 `ad-map-<aavid>.json`（抖音号 → 计划ID），配置没写 `ads` 的目标自动补、手填优先；③ 每轮重读配置（与上游 runstate 自检并存：先检查开关，再读配置） | 用户不想手抄计划ID；改配置后不重启也能生效 |
| `scripts/runstate.mjs` | **上游 1.1.19 新增**，原样带入 | 巡航总开关，唯一权威 |

### 3. ian 外壳对技能的调用约束

- 技能脚本**不读** `skills/cf.json` / `skills/live.json`，只读环境变量与 `targets.json`/`notify.json`；翻译由 `bridge.mjs`（`cfEnv` / `syncAll`）完成。
- 执行入口只走 `scripts/copy.mjs <实例id> …` 与 `scripts/live.mjs <实例id> …`，它们负责注入 `QC_*`、写 `QC_HOME`、跑气泡清理、过配置闸门。
- 巡航总开关：`scripts/live.mjs <实例id> runstate running|paused|scheduled`；无 `run-state.json` 时上游组件一律按 `paused` 立即退出，所以 `live.mjs` 在文件缺失时会补一个 `running`。

## 三、同步记录

| 日期 | 上游版本 | 方式 | 结果 |
|---|---|---|---|
| 2026-12-07 | 1.1.4 | 初始打包（ian 0.1.0 起） | 两套技能整目录复制 |
| 2026-12-10 | 1.1.19 | 3-way merge（旧基线 1.1.4） | 12 文件干净、5 冲突按用户批准解决（见下）、新增 2 文件（`selrule.mjs` / `runstate.mjs`），ian 0.1.7 |

1.1.19 合并时用户批准的 5 处冲突口径（2026-12-10）：

1. `cf-product/SKILL.md`：v2 说明在上、上游「最高原则·铁律」在后，两段都留。
2. `cf-product/references/05-弹窗清单.md`：ian 的 P6 保留，上游那条改 P7。
3. `cf-product/scripts/copy.mjs`：采用上游 1.1.13 完整版（滚动 + 视口校验 + 红框高亮 + `ROW-NOT-VISIBLE`），删掉 ian 0.1.6 的简版。
4. `live-control/SKILL.md`：同 1。
5. `live-control/scripts/hourly.mjs`：上游 runstate 自检与 ian 的「每轮重读配置」两段都留（先检查开关，再读配置）。
