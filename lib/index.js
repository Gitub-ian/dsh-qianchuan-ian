/**
 * `dsh-qianchuan-ian` — 千川 v2：一个包带三个技能
 *
 *   · qianchuan-ian-setup   首次配置引导（assets/setup/，本体在插件根目录）
 *   · qianchuan-ian-cf      乘方「推商品」计划复制（assets/cf-product/，v1 脚本原样）
 *   · qianchuan-ian-live    直播盯盘 + 一键控量（assets/live-control/，v1 脚本原样）
 *
 * 两个技能脚本保持 v1 不变；「配置从哪读」由插件根目录的 guide.mjs / skills.mjs /
 * bridge.mjs / tables.mjs 负责，执行入口是 scripts/copy.mjs 与 scripts/live.mjs。
 *
 * @module dsh-qianchuan-ian
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const BUNDLED_SKILL_RANK = 600
const INVOCATION = { modelInvocable: true, userInvocable: true }

const SKILLS = [
  {
    dir: '../assets/setup/',
    name: 'qianchuan-ian-setup',
    description: '巨量千川 v2 的首次配置引导：环境自检、选产品线（乘方推商品 / 直播巡航 / 两条都要）、把该技能需要的参数一次问完（账户名+账户ID、投放方式、素材模式与白名单阈值、巡航节点与控量阈值、通知渠道）、建实例、扫码绑定、体检收工；三张表（素材库 / 素材数据库 / 白名单）由插件自建自维护。用户第一次装好插件、说「配置千川」「初始化」「引导」「改配置」「重配白名单」，或说「把素材数据发给你」时使用本技能。',
  },
  {
    dir: '../assets/cf-product/',
    name: 'qianchuan-ian-cf',
    description: '巨量千川「乘方-推商品-自选商品」：计划复制（搜原计划→抓参→用户确认→删除→重建→勾素材→核对）、补素材、素材核对。配置（账户 aavid、素材模式、白名单 ROI 门槛、删前是否确认）从插件 skills/cf.json 读；执行入口是 node scripts/copy.mjs <实例id> <子命令>。用户给出千川计划 ID 说「复制这条计划」「重建计划」「补素材」「素材核对」时使用本技能。',
  },
  {
    dir: '../assets/live-control/',
    name: 'qianchuan-ian-live',
    description: '巨量千川直播盯盘与自动控量：按「账号 × 抖音号」盯盘，自然小时 :15/:30/:45/:55 读分时数据，当前小时净成交 ROI 低于阈值（默认 2.40）且已有消耗时提交一键控量（默认预算 200 元、时长 0.5 小时）。配置（账户、抖音号、投放方式、节点、ROI 阈值、控量预算、通知）从插件 skills/live.json 读，入口是 node scripts/live.mjs <实例id> hourly。用户说「巡航」「盯盘」「一键控量」「控预算」时使用本技能。',
  },
]

function makeProvider(def) {
  const bodyUrl = new URL(def.dir + 'SKILL.md', import.meta.url)
  const resourceBase = { kind: 'directory', path: fileURLToPath(new URL(def.dir, import.meta.url)) }
  const candidate = {
    name: def.name,
    description: def.description,
    invocation: INVOCATION,
    provider: def.name,
    source: 'bundled',
    resourceBase,
    rank: BUNDLED_SKILL_RANK,
    locator: bodyUrl,
  }
  return {
    name: def.name,
    list: () => Promise.resolve([candidate]),
    async get() {
      return {
        name: candidate.name,
        description: candidate.description,
        invocation: candidate.invocation,
        provider: candidate.provider,
        source: candidate.source,
        resourceBase,
        content: await readFile(bodyUrl, 'utf8'),
      }
    },
  }
}

export const name = 'dsh-qianchuan-ian'
export const inject = ['skills']

export function apply(ctx) {
  for (const def of SKILLS) ctx.skills.registerProvider(() => makeProvider(def))
}