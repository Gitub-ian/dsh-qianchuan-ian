// guide.mjs — 千川 v2 · 首次引导（状态机 + 一张配置表）
//
// 0 环境自检 -> 1 选产品线 -> 2 一张表问完参数 -> 3 建实例 -> 4 扫码绑定 -> 5 收工
// 配置写在 skills/cf.json、skills/live.json；登录账写在 accounts.json、awemes.json。
import fs from 'node:fs'
import path from 'node:path'
import { dataPaths, readJson, writeJson, safeKey, keyFromNickname } from './instances.mjs'
import { SKILL_KEYS, SKILL_TITLE, progress, readSkill, sheetText, fieldText, FIELDS } from './skills.mjs'

export const GUIDE_SCHEMA = 1
export const STEPS = ['环境自检', '选产品线', '配置参数', '建实例', '扫码绑定', '收工']

export function stepTitle(n) { return '第 ' + n + ' 步 · ' + (STEPS[n] || '完成') }

export function guideFile() { return path.join(dataPaths().data, 'guide.state.json') }

export function newGuideState() {
  const now = new Date().toISOString()
  return {
    schema: GUIDE_SCHEMA,
    step: 0,
    env: {},
    mode: null,
    product: null,
    enabled: { cf: false, live: false },
    flags: { dataSkipped: false },
    lines: {
      cf: { built: [], bound: [], builtDone: false, done: false },
      live: { built: [], bound: [], builtDone: false, done: false },
    },
    createdAt: now,
    updatedAt: now,
  }
}

export function readGuide() {
  const raw = readJson(guideFile(), null)
  if (!raw || typeof raw !== 'object') return null
  const base = newGuideState()
  const out = Object.assign(base, raw)
  out.enabled = Object.assign({ cf: false, live: false }, raw.enabled || {})
  out.flags = Object.assign({ dataSkipped: false }, raw.flags || {})
  if (out.mode !== 'chat' && out.mode !== 'web') out.mode = null
  out.lines = { cf: Object.assign({ built: [], bound: [], builtDone: false, done: false }, (raw.lines || {}).cf || {}), live: Object.assign({ built: [], bound: [], builtDone: false, done: false }, (raw.lines || {}).live || {}) }
  return out
}

export function saveGuide(state) {
  state.updatedAt = new Date().toISOString()
  writeJson(guideFile(), state)
  return state
}

export function ensureGuide() {
  const cur = readGuide()
  if (cur) return cur
  return saveGuide(newGuideState())
}

export function resetGuide(kind) {
  const state = ensureGuide()
  if (!kind || kind === 'cf') { state.enabled.cf = false; state.lines.cf = { built: [], bound: [], builtDone: false, done: false } }
  if (!kind || kind === 'live') { state.enabled.live = false; state.lines.live = { built: [], bound: [], builtDone: false, done: false } }
  if (!state.enabled.cf && !state.enabled.live) { state.product = null; state.mode = null; state.step = 1 }
  return saveGuide(state)
}

export function markEnv(state, info) {
  state.env = Object.assign({ at: new Date().toISOString() }, info || {})
  if (state.step < 1) state.step = 1
  return saveGuide(state)
}

export function answerProduct(state, product) {
  const p = String(product == null ? '' : product).trim().toLowerCase()
  const map = { cf: ['cf'], live: ['live'], both: ['cf', 'live'], 乘方: ['cf'], 巡航: ['live'], 都要: ['cf', 'live'] }
  const hit = map[p]
  if (!hit) throw new Error('产品线只认 cf / live / both（乘方 / 巡航 / 都要）')
  state.product = hit.length === 2 ? 'both' : hit[0]
  state.enabled = { cf: hit.indexOf('cf') >= 0, live: hit.indexOf('live') >= 0 }
  state.step = 2
  return saveGuide(state)
}

export const MODE_LABEL = { chat: '对话式', web: '网页式' }

// 0.1.9 起：先选配置方式，再选产品线
export function answerMode(state, mode) {
  const m = String(mode == null ? '' : mode).trim().toLowerCase()
  const map = { chat: 'chat', 对话: 'chat', 对话式: 'chat', web: 'web', 网页: 'web', 网页式: 'web', page: 'web' }
  const hit = map[m]
  if (!hit) throw new Error('配置方式只认 chat / web（对话式 / 网页式）')
  state.mode = hit
  return saveGuide(state)
}

export function enabledKinds(state) { return SKILL_KEYS.filter((k) => (state.enabled || {})[k]) }

export function configDone(state) {
  const kinds = enabledKinds(state)
  if (!kinds.length) return false
  return kinds.every((k) => progress(k).done)
}

// 所有启用的技能都答完 -> 进第 3 步
export function advanceAfterConfig(state) {
  if (state.step === 2 && configDone(state)) { state.step = 3; saveGuide(state) }
  return state
}

// 第 3 步：按配置算要建哪些实例（不改盘）
export function planInstances(state) {
  const out = []
  if (state.enabled.cf) {
    const s = readSkill('cf')
    const names = []
    for (const a of (s.accounts || [])) {
      let key = safeKey(a.name)
      let n = 2
      const base = key
      while (names.indexOf(key) >= 0) { key = base + '-' + n; n += 1 }
      names.push(key)
      out.push({ kind: 'cf', key, name: a.name, accountKey: a.aavid, aavid: a.aavid })
    }
  }
  if (state.enabled.live) {
    const s = readSkill('live')
    const keys = []
    for (const a of (s.accounts || [])) {
      for (const aweme of (a.awemes || [])) {
        let key = keyFromNickname(aweme)
        let n = 2
        const base = key
        while (keys.indexOf(key) >= 0) { key = base + '-' + n; n += 1 }
        keys.push(key)
        out.push({ kind: 'live', key, name: aweme, awemeKey: aweme, accountKey: a.aavid, aavid: a.aavid, placement: a.placement })
      }
    }
  }
  return out
}

export function recordBuilt(state, kind, ids) {
  const line = state.lines[kind]
  for (const id of ids) if (line.built.indexOf(id) < 0) line.built.push(id)
  const plan = planInstances(state).filter((p) => p.kind === kind)
  if (plan.length && plan.every((p) => line.built.indexOf(kind + '-' + p.key) >= 0)) line.builtDone = true
  const allBuilt = enabledKinds(state).every((k) => state.lines[k].builtDone)
  if (allBuilt && state.step < 4) state.step = 4
  return saveGuide(state)
}

export function lineStatus(state, kind) {
  const s = readSkill(kind)
  const line = state.lines[kind]
  const plan = planInstances(Object.assign({}, state, { enabled: { cf: kind === 'cf', live: kind === 'live' } }))
  return { enabled: !!state.enabled[kind], configDone: progress(kind).done, planned: plan.length, built: line.built.length, bound: line.bound.length, builtDone: !!line.builtDone, done: line.done }
}

// ---- 登录账（accounts.json / awemes.json）
export function ledgerFile(kind) {
  const p = dataPaths()
  return kind === 'cf' ? p.accounts : p.awemes
}

export function readLedger(kind) {
  const raw = readJson(ledgerFile(kind), { schema: 1, items: [] })
  if (!raw || !Array.isArray(raw.items)) return { schema: 1, items: [] }
  return raw
}

export function bindLedger(state, kind, item, info) {
  // 乘方绑账户必须给 aavid；巡航绑抖音号只给名称就行，ID 可选（有 ID 更准，用来区分同名号）
  const rawId = String((info && (kind === 'cf' ? info.aavid : info.awemeId)) || '').trim()
  const nickname = String((info && info.nickname) || item.name || '').trim()
  if (kind === 'cf') {
    if (!/^[0-9]{5,}$/.test(rawId)) throw new Error('账户ID（aavid）要 5 位以上数字，收到：' + rawId)
  } else {
    // 抖音号 ID 是平台给的字母数字串（如 abc123、xm1234abc），不是纯数字；不想填就只写名称
    if (rawId && !/^[A-Za-z0-9._-]{1,64}$/.test(rawId)) throw new Error('抖音号ID 是平台给的字母数字串（比如 abc123，可含字母/数字/下划线/点/短横），不是纯数字也可以；不填就只写名称：--nickname <抖音号名称>。收到：' + rawId)
    if (!rawId && !nickname) throw new Error('抖音号至少要给名称：--nickname <抖音号名称>')
  }
  const ledger = readLedger(kind)
  const norm = (v) => String(v || '').trim()
  const dup = ledger.items.find((x) => {
    if (!x || x.instanceId === item.id) return false
    if (kind === 'cf') return String(x.aavid) === rawId
    if (rawId) return String(x.awemeId) === rawId
    return !norm(x.awemeId) && norm(x.nickname) === nickname
  })
  if (dup) throw new Error('这个' + (kind === 'cf' ? '账户' : '抖音号') + '（' + (rawId || nickname) + '）已经绑在 ' + dup.instanceId + ' 上了：一个' + (kind === 'cf' ? '账户' : '抖音号') + '只建一个实例')
  const entry = kind === 'cf'
    ? { instanceId: item.id, key: item.key, name: (info && info.name) || item.name, aavid: rawId, orgId: (info && info.orgId) || '', loginAt: new Date().toISOString(), source: 'guide-bind' }
    : { instanceId: item.id, key: item.key, nickname, awemeId: rawId, loginAt: new Date().toISOString(), source: 'guide-bind' }
  const kept = ledger.items.filter((x) => x && x.instanceId !== item.id)
  kept.push(entry)
  writeJson(ledgerFile(kind), { schema: 1, items: kept })
  const line = state.lines[kind]
  if (line.bound.indexOf(item.id) < 0) line.bound.push(item.id)
  const missing = line.built.filter((x) => line.bound.indexOf(x) < 0)
  if (!missing.length) line.done = true
  if (enabledKinds(state).every((k) => state.lines[k].done) && state.step < 5) state.step = 5
  saveGuide(state)
  return { state, entry, missing }
}

// ---- 展示
export function renderGuide(state) {
  const s = state || ensureGuide()
  const lines = []
  lines.push('千川 v2 · 首次引导（' + stepTitle(s.step) + '）')
  if (s.mode) lines.push('配置方式：' + MODE_LABEL[s.mode] + '（改：node bootstrap.mjs guide mode <chat|web>）')
  if (s.step === 0) {
    lines.push('还没做环境自检：运行 node bootstrap.mjs guide')
    return lines.join('\n')
  }
  if (s.step === 1) {
    lines.push('环境自检：✔ ' + (s.env.node ? 'Node ' + s.env.node : '已通过') + (s.env.browser ? ' · ' + String(s.env.browser).split(/[\\/]/).pop() : ''))
    lines.push('')
    if (!s.mode) {
      lines.push('这次想怎么填配置？（两种方式写的是同一份配置，随时能换）')
      lines.push('  chat  对话式：我把问题一次弹窗问完，你点选/填（推荐）')
      lines.push('  web   网页式：给你本机地址，你在页面上填表、拖素材、点安装')
      lines.push('命令：node bootstrap.mjs guide mode <chat|web>')
      return lines.join('\n')
    }
    lines.push('要配哪条产品线？回一句就行：')
    lines.push('  cf    乘方 · 推商品（复制计划）')
    lines.push('  live  直播巡航（盯盘控量）')
    lines.push('  both  两个都要')
    lines.push('命令：node bootstrap.mjs guide answer product <cf|live|both>')
    return lines.join('\n')
  }
  for (const kind of enabledKinds(s)) {
    const p = progress(kind)
    lines.push('')
    lines.push('「' + SKILL_TITLE[kind] + '」配置表（已答 ' + p.answeredCount + ' / ' + p.total + '）')
    lines.push(sheetText(kind))
    if (p.next) {
      lines.push('')
      lines.push('下一问 · ' + p.next.spec.label)
      if (p.next.spec.ask) lines.push('  ' + p.next.spec.ask)
      const opts = p.next.spec.options ? Object.keys(p.next.spec.options).map((k) => k + '=' + p.next.spec.options[k]).join(' / ') : ''
      if (opts) lines.push('  可选项：' + opts)
      lines.push('命令：node bootstrap.mjs guide set ' + kind + '.' + p.next.spec.key + ' <值>')
    }
  }
  if (s.step === 2 && configDone(s)) lines.push('\n配置齐了：node bootstrap.mjs guide build')
  if (s.step === 3) {
    lines.push('')
    lines.push('要建的实例：')
    for (const p of planInstances(s)) lines.push('  ' + p.kind + '-' + p.key + '（' + p.name + '，账户 ' + p.aavid + '）')
    lines.push('命令：node bootstrap.mjs guide build [--no-shortcut]')
  }
  if (s.step === 4) {
    lines.push('')
    lines.push('还没绑完：')
    for (const kind of enabledKinds(s)) {
      const line = s.lines[kind]
      const todo = line.built.filter((x) => line.bound.indexOf(x) < 0)
      if (todo.length) lines.push('  ' + kind + '：' + todo.join(' / '))
    }
    lines.push('命令：node bootstrap.mjs launch <实例id>  然后扫码；再 node bootstrap.mjs guide bind <实例id> --aavid <账户ID> [--name <账户名>]')
    lines.push('（巡航实例：--nickname <抖音号名称> 就行，--aweme-id <抖音号ID> 可选，用来区分同名号）')
  }
  if (s.step >= 5) {
    lines.push('')
    lines.push('实例都绑好了。跑一次体检收工：node bootstrap.mjs guide check')
  }
  return lines.join('\n')
}

export function finish(state) {
  const s = state || ensureGuide()
  const kinds = enabledKinds(s)
  const pending = kinds.filter((k) => !progress(k).done)
  if (pending.length) throw new Error('还没答完：' + pending.map((k) => SKILL_TITLE[k]).join(' / '))
  s.step = 5
  s.finishedAt = new Date().toISOString()
  return saveGuide(s)
}