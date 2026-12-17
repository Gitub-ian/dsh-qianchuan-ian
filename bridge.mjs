// bridge.mjs — 千川 v2 · 配置桥：把 skills/*.json 翻译成两个技能认识的东西
//   乘方(cf)：环境变量 QC_WORKDIR / QC_OUT / QC_NOTIFY / QC_METRIC / QC_WL_OFF / QC_WHITELIST
//   巡航(live)：QC_HOME 指到数据目录，并生成 targets.json（账户/抖音号/阈值）与 notify.json
// 技能业务代码一行不改，只在这里喂参数。
import fs from 'node:fs'
import path from 'node:path'
import { dataPaths, ensureDirs, readJson, writeJson } from './instances.mjs'
import { readSkill, SKILL_TITLE } from './skills.mjs'

export const HOURLY_CONTROL_HOURS = 0.5 // 平台固定：一键控量时长 0.5 小时

export function latestWhitelist(dataDir) {
  const dir = path.join(dataDir || dataPaths().data, 'align')
  if (!fs.existsSync(dir)) return null
  const files = fs.readdirSync(dir).filter((f) => /^whitelist-.*\.json$/.test(f)).sort()
  if (!files.length) return null
  return path.join(dir, files[files.length - 1])
}

// 乘方脚本要的环境变量（复制/补素材前由包装器注入）
export function cfEnv(skill) {
  const s = skill || readSkill('cf')
  const p = dataPaths()
  const env = {
    QC_WORKDIR: p.data,
    QC_OUT: path.join(p.data, 'out'),
    QC_NOTIFY: path.join(p.data, 'notify.json'),
  }
  fs.mkdirSync(env.QC_OUT, { recursive: true })
  const metric = String(s.copyMetric || 'follow')
  if (metric === '1h' || metric === '24h') env.QC_METRIC = metric
  if (String(s.materialMode || 'white') === 'all') env.QC_WL_OFF = '1'
  const wl = latestWhitelist(p.data)
  if (wl) env.QC_WHITELIST = wl
  return env
}

export function accountKey(aavid) { return 'acc-' + String(aavid).trim() }

// 节点列表：v0.1.10 起默认加 :05（回读上一小时定稿）。老配置若正好是旧默认 15,30,45,55，
// 自动补一个 5；用户自己改过节点（含别的分钟）就原样保留，不硬塞。
const OLD_DEFAULT_NODES = '15,30,45,55'
export function normNodes(nodes) {
  const raw = (Array.isArray(nodes) ? nodes : []).map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 59)
  if (!raw.length) return [5, 15, 30, 45, 55]
  const uniq = [...new Set(raw)].sort((a, b) => a - b)
  if (!uniq.includes(5) && uniq.join(',') === OLD_DEFAULT_NODES) return [5, ...uniq]
  return uniq
}

// 巡航脚本要的 targets.json
export function buildTargets(skill) {
  const s = skill || readSkill('live')
  const accounts = []
  const targets = []
  // 绑定时如果用户给了抖音号 ID（字母数字串，可空），就写进 awemeUniqueId；targets id 优先用 ID，避免同名号串台
  const ledger = readJson(dataPaths().awemes, { schema: 1, items: [] })
  const bound = (ledger && Array.isArray(ledger.items)) ? ledger.items : []
  const uidOf = (name) => {
    const want = String(name == null ? '' : name).trim()
    const hit = bound.find((x) => x && String(x.nickname || '').trim() === want && String(x.awemeId || '').trim())
    return hit ? String(hit.awemeId).trim() : ''
  }
  for (const a of (s.accounts || [])) {
    const key = accountKey(a.aavid)
    accounts.push({ key, aavid: String(a.aavid), name: a.name, entry: a.placement === 'square' ? 'square' : 'uniprom' })
    for (const name of (a.awemes || [])) {
      const uid = uidOf(name)
      // 计划 ID（ad_id）映射：live.json 的 awemeAds 里按抖音号登记，巡航靠它跳过 ad-map 反查
      const ads = ((a.awemeAds && a.awemeAds[name]) || []).map(String).filter((x) => /^\d{6,}$/.test(x))
      targets.push({ id: key + '/' + (uid || name), account: key, awemeName: name, awemeUniqueId: uid || null, ads, rules: {}, enabled: true })
    }
  }
  const hourly = {
    nodes: normNodes(s.nodes),
    roiFloor: Number(s.roiFloor || 2.4),
    minCost: Number(s.minCost || 200),
    budget: Number(s.budget || 200),
    controlHours: HOURLY_CONTROL_HOURS,
    extraRoundAfterEndMinutes: 1,
  }
  return { version: 1, defaults: { hourly }, accounts, targets }
}

export function parseNotify(text) {
  const t = String(text == null ? '' : text).trim()
  if (!t || t.toLowerCase() === 'none') return []
  if (t.indexOf('qyapi.weixin.qq.com') >= 0) return [{ type: 'wecom', enabled: true, url: t }]
  if (t.indexOf('feishu') >= 0 || t.indexOf('larksuite') >= 0) return [{ type: 'feishu', enabled: true, url: t }]
  if (t.indexOf('dingtalk') >= 0) return [{ type: 'dingtalk', enabled: true, url: t }]
  if (t.indexOf('sctapi') >= 0 || t.indexOf('serverchan') >= 0) return [{ type: 'serverchan', enabled: true, url: t }]
  return [{ type: 'wecom', enabled: true, url: t }]
}

// 写 targets.json / notify.json（技能启动时即认这些文件）
export function syncLiveConfig(skill) {
  ensureDirs()
  const p = dataPaths()
  const s = skill || readSkill('live')
  const targets = buildTargets(s)
  // 保住用户手工加到 targets.json 的 ads：live.json 没登记时不要每轮启动被清空
  try {
    const old = readJson(path.join(p.data, 'targets.json'), null)
    const oldAds = new Map()
    for (const t of ((old && old.targets) || [])) {
      if (t && Array.isArray(t.ads) && t.ads.length) oldAds.set(t.id, t.ads)
    }
    for (const t of targets.targets) {
      if (!t.ads.length && oldAds.has(t.id)) t.ads = oldAds.get(t.id)
    }
  } catch (e) { /* 旧文件坏了就算了，按 buildTargets 的来 */ }
  writeJson(path.join(p.data, 'targets.json'), targets)
  const channels = parseNotify(s.notify)
  writeJson(path.join(p.data, 'notify.json'), { channels })
  return { targetsFile: path.join(p.data, 'targets.json'), notifyFile: path.join(p.data, 'notify.json'), accounts: targets.accounts.length, targets: targets.targets.length, channels: channels.length }
}

export function syncAll() {
  const cf = readSkill('cf')
  const live = readSkill('live')
  const out = { cf: null, live: null }
  if (cf.enabled || (cf.accounts || []).length) out.cf = cfEnv(cf)
  if (live.enabled || (live.accounts || []).length) out.live = syncLiveConfig(live)
  return out
}

export function skillSummaryText(kind) {
  const s = readSkill(kind)
  if (!s.enabled) return '「' + SKILL_TITLE[kind] + '」未启用'
  return '「' + SKILL_TITLE[kind] + '」已配置'
}