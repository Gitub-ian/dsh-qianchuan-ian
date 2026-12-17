// skills.mjs — 千川 v2 · 技能配置模型（skills/cf.json、skills/live.json）
// 一张表问完所有参数；这里只管「字段定义 / 读 / 写 / 校验 / 展示」，不管技能怎么跑。
import fs from 'node:fs'
import path from 'node:path'
import { dataPaths, readJson, writeJson } from './instances.mjs'

export const SKILL_KEYS = ['cf', 'live']
export const SKILL_TITLE = { cf: '乘方·推商品', live: '直播巡航' }

export const PLACEMENT = {
  'cf-product': { key: 'cf-product', label: '乘方-推商品', entry: 'square' },
  'live-square': { key: 'live-square', label: '乘方-推直播', entry: 'square' },
  'live-uniprom': { key: 'live-uniprom', label: '全域-推直播', entry: 'uniprom' },
}

export const FIELDS = {
  cf: [
    { key: 'accounts', label: '账户（名称 / 账户ID）', type: 'accounts', required: true, blank: 1,
      ask: '要做计划复制的千川账户，一行一个：名称 / 账户ID（ID 是千川地址栏 aavid= 后面那串数字）' },
    { key: 'materialMode', label: '加素材方式', type: 'enum', default: 'white',
      options: { white: '白名单：只加素材数据库里 ROI 达标的视频', all: '全选：该抖音号主页所有视频都加' } },
    { key: 'roiGt', label: '白名单 ROI 门槛', type: 'number', default: 1.5, blank: 1,
      ask: '白名单只留「综合营销ROI 大于多少」的素材？（默认 1.5）' },
    { key: 'recentDays', label: '白名单回看天数', type: 'number', default: 7, blank: 1,
      ask: '白名单只算最近几天的数据？（默认 7）' },
    { key: 'confirmBeforeDelete', label: '删原计划前等确认', type: 'bool', default: true, blank: 1,
      ask: '删原计划前要不要等你回一句「确认删除」？（默认要）' },
    { key: 'nameSuffix', label: '新计划名后缀', type: 'text', default: 'auto', blank: 1,
      ask: '新计划名字后面加什么后缀？auto=当天日期（如 -1204），也可以写死一段文字' },
    { key: 'copyMetric', label: '复制指标口径', type: 'enum', default: 'follow', blank: 1,
      options: { follow: '跟随原计划', '1h': '1小时净成交', '24h': '24小时净成交' } },
  ],
  live: [
    { key: 'accounts', label: '账户（名称 / 账户ID / 投放方式 / 抖音号）', type: 'liveAccounts', required: true, blank: 1,
      ask: '要盯的账户，一行一个：名称 / 账户ID / 乘方|全域 / 抖音号1,抖音号2（投放方式写「乘方」或「全域」）' },
    { key: 'nodes', label: '每小时看的分钟', type: 'list', default: [5, 15, 30, 45, 55], blank: 1,
      ask: '每个自然小时的第几分钟看一次？（默认 5,15,30,45,55；:05 回读上小时定稿）' },
    { key: 'roiFloor', label: 'ROI 低于多少控量', type: 'number', default: 2.4, blank: 1,
      ask: '当前小时净成交 ROI 低于多少就控量？（默认 2.4）' },
    { key: 'minCost', label: '已消耗超过多少才动手', type: 'number', default: 200, blank: 1,
      ask: '这一小时已经花掉超过多少元才控量？（默认 200）' },
    { key: 'budget', label: '控量后预算', type: 'number', default: 200, blank: 1,
      ask: '控量时把预算改成多少元？（默认 200）' },
    { key: 'notify', label: '通知通道（企业微信 webhook）', type: 'text', required: true, blank: 1,
      ask: '掉线时发哪？贴企业微信群机器人的 webhook 地址（https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...）；不想收就写 none' },
    { key: 'auto', label: '每小时自动跑', type: 'bool', default: true, blank: 1,
      ask: '要不要每小时自动跑（不开就只在你喊「开始巡航」时跑）？（默认要）' },
  ],
}

export function skillsDir() { return path.join(dataPaths().data, 'skills') }
export function skillFile(kind) { return path.join(skillsDir(), kind + '.json') }

export function emptySkill(kind) {
  const out = { schema: 1, kind, enabled: false, updatedAt: null }
  for (const f of FIELDS[kind] || []) out[f.key] = f.type === 'accounts' || f.type === 'liveAccounts' || f.type === 'list' ? [] : (f.default !== undefined ? f.default : null)
  return out
}

export function readSkill(kind) {
  const raw = readJson(skillFile(kind), null)
  if (!raw) return emptySkill(kind)
  const out = Object.assign(emptySkill(kind), raw)
  out.enabled = raw.enabled === true
  return out
}

export function writeSkill(kind, value) {
  const next = Object.assign(emptySkill(kind), value, { schema: 1, kind, updatedAt: new Date().toISOString() })
  next.enabled = value.enabled === true
  fs.mkdirSync(skillsDir(), { recursive: true })
  writeJson(skillFile(kind), next)
  return next
}

export function patchSkill(kind, patch) {
  const next = Object.assign(readSkill(kind), patch)
  return writeSkill(kind, next)
}

function die(msg) { throw new Error(msg) }

export function isAccountId(v) { return /^[0-9]{6,}$/.test(String(v == null ? '' : v).trim()) }

// 账户行：cf = 名称/ID；live = 名称/ID/乘方|全域/抖音号1,抖音号2
export function parseAccountLine(kind, line) {
  const text = String(line == null ? '' : line).trim()
  if (!text) return null
  const parts = text.split('/').map((s) => s.trim())
  const name = parts[0] || ''
  const aavid = parts[1] || ''
  if (!name) die('账户没写名称：' + text)
  if (!isAccountId(aavid)) die('账户 ID 不对（要 6 位以上数字）：' + text + '。ID 在千川地址栏 aavid= 后面')
  if (kind === 'cf') return { name, aavid }
  const pl = (parts[2] || '').toLowerCase()
  let placement = 'uniprom'
  if (pl.indexOf('乘方') >= 0 || pl === 'square') placement = 'square'
  else if (pl.indexOf('全域') >= 0 || pl === 'uniprom' || pl === '') placement = 'uniprom'
  else die('投放方式只认「乘方」或「全域」：' + text)
  const awemes = (parts[3] || '').split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
  if (!awemes.length) die('没写抖音号：' + text + '。格式：名称 / 账户ID / 乘方|全域 / 抖音号1,抖音号2')
  return { name, aavid, placement, awemes }
}

export function parseValue(kind, field, raw) {
  const spec = (FIELDS[kind] || []).find((f) => f.key === field)
  if (!spec) die('「' + SKILL_TITLE[kind] + '」没有配置项：' + field)
  const text = String(raw == null ? '' : raw).trim()
  if (!text) die('没给值：' + kind + '.' + field)
  if (spec.type === 'accounts') {
    return text.split(/[,，;；\n]+/).map((s) => parseAccountLine('cf', s)).filter(Boolean)
  }
  if (spec.type === 'liveAccounts') {
    // 巡航一行一个账户：只按换行 / 分号切，逗号留给「抖音号1,抖音号2」
    return text.split(/[;；\n]+/).map((s) => parseAccountLine('live', s)).filter(Boolean)
  }
  if (spec.type === 'list') {
    const nums = text.split(/[,，\s、]+/).filter(Boolean).map(Number)
    if (!nums.length || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 59)) die('要 0–59 的整数，用逗号隔开：' + text)
    return Array.from(new Set(nums)).sort((a, b) => a - b)
  }
  if (spec.type === 'number') {
    const n = Number(text)
    if (!Number.isFinite(n) || n <= 0) die('要一个大于 0 的数字：' + text)
    return n
  }
  if (spec.type === 'bool') {
    const t = text.toLowerCase()
    if (['yes', 'y', 'true', '1', '要', '是', '开', '好'].includes(t)) return true
    if (['no', 'n', 'false', '0', '不要', '否', '关', '不用'].includes(t)) return false
    die('回「要」或「不要」：' + text)
  }
  if (spec.type === 'enum') {
    if (Object.prototype.hasOwnProperty.call(spec.options, text)) return text
    const low = text.toLowerCase()
    const hit = Object.keys(spec.options).find((k) => {
      const label = String(spec.options[k] || '')
      return k.toLowerCase() === low || label === text || (label && label.indexOf(text) >= 0) || (text && text.indexOf(label) >= 0 && label.length > 1)
    })
    if (hit) return hit
    die('只能是：' + Object.keys(spec.options).map((k) => k + '（' + spec.options[k] + '）').join(' / ') + '（收到 ' + text + '）')
  }
  return text
}

export function fieldText(kind, field, value) {
  const spec = (FIELDS[kind] || []).find((f) => f.key === field)
  if (!spec) return String(value == null ? '' : value)
  if (value == null || (Array.isArray(value) && !value.length)) return spec.required ? '（还没填）' : '（默认）'
  if (spec.type === 'accounts') return value.map((a) => a.name + ' / ' + a.aavid).join('、')
  if (spec.type === 'liveAccounts') return value.map((a) => a.name + ' / ' + a.aavid + ' / ' + (a.placement === 'square' ? '乘方' : '全域') + ' / ' + (a.awemes || []).join(',')).join('；')
  if (spec.type === 'list') return value.join(',')
  if (spec.type === 'bool') return value ? '要' : '不要'
  if (spec.type === 'enum') return (spec.options && spec.options[value]) || value
  return String(value)
}

export function fieldDone(kind, field, value) {
  const spec = (FIELDS[kind] || []).find((f) => f.key === field)
  if (!spec) return false
  if (spec.required) return Array.isArray(value) ? value.length > 0 : !!String(value == null ? '' : value).trim()
  return value !== undefined && value !== null
}

export function progress(kind) {
  const saved = readSkill(kind)
  const rows = (FIELDS[kind] || []).map((spec) => {
    const answered = saved[spec.key] !== undefined && saved[spec.key] !== null && !(Array.isArray(saved[spec.key]) && saved[spec.key].length === 0) && saved['_' + spec.key] === true
    return { spec, value: saved[spec.key], answered, done: fieldDone(kind, spec.key, saved[spec.key]) }
  })
  const next = rows.find((r) => !r.answered || (r.spec.required && !r.done)) || null
  return { rows, next, answeredCount: rows.filter((r) => r.answered).length, total: rows.length, done: !rows.some((r) => r.spec.required && !r.done) }
}

export function answer(kind, field, raw) {
  const saved = readSkill(kind)
  saved.enabled = true
  saved[field] = parseValue(kind, field, raw)
  saved['_' + field] = true
  const next = writeSkill(kind, saved)
  return { skill: next, progress: progress(kind) }
}

export function sheetText(kind) {
  const p = progress(kind)
  const lines = []
  for (const r of p.rows) {
    const mark = r.answered ? '✔' : (r.spec.required ? '·' : ' ')
    lines.push(' [' + mark + '] ' + r.spec.label + '：' + fieldText(kind, r.spec.key, r.value))
  }
  return lines.join('\n')
}