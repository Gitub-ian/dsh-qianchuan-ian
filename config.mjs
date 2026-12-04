#!/usr/bin/env node
// 千川 v2 · 配置读写与体检（P0）
//
// 职责：
//   1. settings.json 的默认值、校验、读改写（含点路径 set / get）
//   2. 体检表：环境 / 实例 / 端口 / 登录 / 素材库 / 白名单，输出 ✔ ⚠ ✘
//
// CLI:
//   node config.mjs show
//   node config.mjs get live.roiFloor
//   node config.mjs set live.roiFloor 2.5
//   node config.mjs check [--json]

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  EOL,
  KIND_TITLE,
  applyDataFlag,
  dataPaths,
  isPortListening,
  pad,
  readJson,
  readRegistry,
  writeJson,
} from './instances.mjs'
import { SKILL_KEYS, SKILL_TITLE, progress, readSkill } from './skills.mjs'
import { latestWhitelist } from './bridge.mjs'
import { readGuide } from './guide.mjs'
import { libStatus, readDatabase, tablePaths } from './tables.mjs'

export const DEFAULT_SETTINGS = {
  materialMode: 'white',
  nameSuffix: '',
  copyMetric: 'follow',
  confirmBeforeDelete: true,
  whitelist: { metric: '1小时净成交', field: '综合营销ROI', roiGt: 1.5, recentDays: 7 },
  live: { nodes: [15, 30, 45, 55], roiFloor: 2.4, minCost: 200, budget: 200 },
  paths: { browser: '', node: '', materialDb: '' },
}

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function deepMerge(base, patch) {
  const out = isPlainObject(base) ? Object.assign({}, base) : {}
  if (!isPlainObject(patch)) return out
  for (const key of Object.keys(patch)) {
    const bv = base ? base[key] : undefined
    const pv = patch[key]
    if (isPlainObject(bv) && isPlainObject(pv)) out[key] = deepMerge(bv, pv)
    else if (pv !== undefined) out[key] = pv
  }
  return out
}

export function validateSettings(s) {
  const issues = []
  const need = (cond, msg) => {
    if (!cond) issues.push(msg)
  }
  need(isPlainObject(s), 'settings 必须是对象')
  if (!isPlainObject(s)) return issues
  need(typeof s.materialMode === 'string' && s.materialMode.length > 0, 'materialMode 必须是非空字符串（current: ' + JSON.stringify(s.materialMode) + '）')
  need(typeof s.nameSuffix === 'string', 'nameSuffix 必须是字符串')
  need(typeof s.copyMetric === 'string' && s.copyMetric.length > 0, 'copyMetric 必须是非空字符串')
  need(typeof s.confirmBeforeDelete === 'boolean', 'confirmBeforeDelete 必须是 true / false')
  if (!isPlainObject(s.whitelist)) {
    issues.push('whitelist 必须是对象')
  } else {
    need(typeof s.whitelist.metric === 'string' && s.whitelist.metric.length > 0, 'whitelist.metric 必填')
    need(typeof s.whitelist.field === 'string' && s.whitelist.field.length > 0, 'whitelist.field 必填')
    need(typeof s.whitelist.roiGt === 'number' && s.whitelist.roiGt > 0, 'whitelist.roiGt 必须是 >0 的数字')
    need(Number.isInteger(s.whitelist.recentDays) && s.whitelist.recentDays > 0, 'whitelist.recentDays 必须是正整数')
  }
  if (!isPlainObject(s.live)) {
    issues.push('live 必须是对象')
  } else {
    const nodes = s.live.nodes
    const nodesOk =
      Array.isArray(nodes) &&
      nodes.length > 0 &&
      nodes.every((n) => Number.isInteger(n) && n >= 0 && n <= 59)
    need(nodesOk, 'live.nodes 必须是 0–59 的整数数组')
    need(typeof s.live.roiFloor === 'number' && s.live.roiFloor > 0, 'live.roiFloor 必须是 >0 的数字')
    need(typeof s.live.minCost === 'number' && s.live.minCost >= 0, 'live.minCost 必须是数字')
    need(typeof s.live.budget === 'number' && s.live.budget > 0, 'live.budget 必须是 >0 的数字')
  }
  if (s.paths !== undefined) need(isPlainObject(s.paths), 'paths 必须是对象')
  return issues
}

export function loadSettings() {
  const raw = readJson(dataPaths().settings, null)
  if (raw === null) {
    const err = new Error('还没有 settings.json：先运行 node bootstrap.mjs')
    err.code = 'ENOENT'
    throw err
  }
  const merged = deepMerge(DEFAULT_SETTINGS, raw)
  const issues = validateSettings(merged)
  if (issues.length) {
    const err = new Error('settings.json 校验失败：' + issues.join('；'))
    err.code = 'EINVALID'
    throw err
  }
  return merged
}

export function saveSettings(next) {
  const issues = validateSettings(next)
  if (issues.length) {
    const err = new Error('拒绝写入：' + issues.join('；'))
    err.code = 'EINVALID'
    throw err
  }
  return writeJson(dataPaths().settings, next)
}

function statusMark(status) {
  if (status === 'ok') return '✔ 正常'
  if (status === 'warn') return '⚠ 待办'
  return '✘ 错误'
}

export async function collectCheck() {
  const p = dataPaths()
  const rows = []
  const add = (group, item, status, detail) => {
    rows.push({ group, item, status, detail: String(detail == null ? '' : detail) })
  }

  const major = Number(String(process.versions.node).split('.')[0])
  add('环境', 'Node 版本', major >= 18 ? 'ok' : 'fail', 'v' + process.versions.node + (major >= 18 ? '' : '（需要 ≥18）'))

  const hasData = fs.existsSync(p.data)
  const baseDirs = ['templates', 'profiles', 'locks', 'logs']
  const missingDirs = baseDirs.filter((key) => !fs.existsSync(p[key]))
  add(
    '环境',
    '数据目录',
    !hasData || missingDirs.length ? 'fail' : 'ok',
    !hasData ? '不存在：' + p.data + '（运行 node bootstrap.mjs）' : missingDirs.length ? '缺目录：' + missingDirs.join(' / ') : p.data
  )

  let settings = null
  try {
    settings = loadSettings()
    add('环境', 'settings.json', 'ok', '已加载（公共设置；技能参数见「配置」区）')
  } catch (err) {
    add('环境', 'settings.json', 'fail', err.message)
  }

  const browser = settings && settings.paths ? settings.paths.browser : ''
  if (!browser) add('环境', '浏览器', 'warn', '未探测（运行 node bootstrap.mjs）')
  else if (fs.existsSync(browser)) add('环境', '浏览器', 'ok', path.basename(browser) + ' · ' + browser)
  else add('环境', '浏览器', 'fail', '路径不存在：' + browser)

  let items = []
  try {
    const reg = readRegistry()
    items = reg.items
    const cf = items.filter((it) => it.kind === 'cf').length
    const live = items.filter((it) => it.kind === 'live').length
    add('实例', 'instances.json', 'ok', items.length + ' 个实例（乘方 ' + cf + ' / 巡航 ' + live + '）')
  } catch (err) {
    add('实例', 'instances.json', 'fail', err.message)
  }

  if (items.length) {
    const missingProfiles = items.filter((it) => !fs.existsSync(path.join(p.data, it.profile || path.join('profiles', it.id))))
    add(
      '实例',
      'profile 目录',
      missingProfiles.length ? 'fail' : 'ok',
      missingProfiles.length ? '缺 ' + missingProfiles.length + ' 个：' + missingProfiles.map((it) => it.id).join(' / ') : '全部存在'
    )
  }

  if (items.length) {
    const seen = new Map()
    const dups = []
    for (const it of items) {
      const port = Number(it.port)
      if (seen.has(port)) dups.push(String(port))
      else seen.set(port, it.id)
    }
    add('端口', '端口分配', dups.length ? 'fail' : 'ok', dups.length ? '重复端口：' + dups.join(' / ') : '无重复（乘方 9501+ / 巡航 9401+）')

    const listening = []
    for (const it of items) {
      if (await isPortListening(Number(it.port), 400)) listening.push(it.id + ':' + it.port)
    }
    add(
      '端口',
      '端口监听',
      listening.length ? 'warn' : 'ok',
      listening.length ? '在听：' + listening.join(' / ') + '（对应实例可能正在运行）' : '全部空闲'
    )
  }

  // 两条线各有一本登录账：乘方 accounts.json（aavid），巡航 awemes.json（awemeId）
  let accounts = []
  const ledgers = []
  try {
    const acc = readJson(p.accounts, { schema: 1, items: [] })
    const accItems = acc && Array.isArray(acc.items) ? acc.items.map((a) => Object.assign({ kind: 'cf' }, a)) : []
    accounts = accounts.concat(accItems)
    ledgers.push(accItems)
    add('登录', 'accounts.json', 'ok', accItems.length + ' 条账户')
  } catch (err) {
    add('登录', 'accounts.json', 'fail', err.message)
  }
  try {
    const aw = readJson(p.awemes, { schema: 1, items: [] })
    const awItems = aw && Array.isArray(aw.items) ? aw.items.map((a) => Object.assign({ kind: 'live' }, a)) : []
    accounts = accounts.concat(awItems)
    ledgers.push(awItems)
    add('登录', 'awemes.json', 'ok', awItems.length + ' 条抖音号')
  } catch (err) {
    add('登录', 'awemes.json', 'fail', err.message)
  }

  for (const it of items) {
    const hit = accounts.find((a) => a && a.instanceId === it.id && (!a.kind || a.kind === it.kind))
    const label = (it.kind === 'live' ? '巡航 ' : '乘方 ') + (it.name || it.id)
    if (!hit) add('登录', label, 'warn', '未扫码登录（让 agent 打开该实例登录页）')
    else
      add(
        '登录',
        label,
        'ok',
        (hit.name || hit.nickname || hit.key || '已登录') + (hit.aavid ? ' / ' + hit.aavid : hit.awemeId ? ' / ' + hit.awemeId : '')
      )
  }

  const orphans = accounts.filter((a) => a && a.instanceId && !items.some((it) => it.id === a.instanceId))
  if (orphans.length) {
    add('登录', '孤儿账户', 'warn', orphans.map((a) => a.instanceId).join(' / ') + '（实例已删，accounts.json 残留）')
  }

  // 配置：skills/<kind>.json 是每个技能的真相源（settings.json 只保留公共项）
  let guide = null
  try { guide = readGuide() } catch (err) { guide = null }
  for (const kind of SKILL_KEYS) {
    if (guide && guide.enabled && !guide.enabled[kind]) continue
    let skill = null
    try { skill = readSkill(kind) } catch (err) { skill = null }
    const label = '技能 · ' + SKILL_TITLE[kind]
    if (!skill) { add('配置', label, 'warn', '未配置（node bootstrap.mjs guide）'); continue }
    const pr = progress(kind)
    add('配置', label, pr.done ? 'ok' : 'warn', pr.done ? '已答完 ' + pr.total + ' 项（skills/' + kind + '.json）' : '已答 ' + pr.answeredCount + '/' + pr.total + '，下一问：' + (pr.next ? pr.next.spec.label : '—'))
  }

  // 乘方三张表：素材库（在投快照）/ 素材数据库（用户数据）/ 白名单（算出来的）
  const tp = tablePaths()
  let lib = { plans: 0, cards: 0 }
  try { lib = libStatus() } catch (err) { lib = { plans: 0, cards: 0 } }
  add('三张表', '素材库.xlsx', !fs.existsSync(tp.lib) ? 'fail' : lib.plans ? 'ok' : 'warn',
    !fs.existsSync(tp.lib) ? '缺模板：' + tp.lib : lib.plans ? lib.plans + ' 个计划 / ' + lib.cards + ' 条素材 · ' + tp.lib : '模板已建，还没同步过在投素材（跑一次复制就会写）')
  let dbRows = 0
  try { dbRows = readDatabase().rows.length } catch (err) { dbRows = 0 }
  add('三张表', '素材数据库.xlsx', !fs.existsSync(tp.db) ? 'fail' : dbRows ? 'ok' : 'warn',
    !fs.existsSync(tp.db) ? '缺模板：' + tp.db : dbRows ? dbRows + ' 行 · ' + tp.db : '空表，等平台导出的素材数据（node bootstrap.mjs guide data <xlsx>）')
  let wlJson = null
  try { wlJson = latestWhitelist(p.data) } catch (err) { wlJson = null }
  add('三张表', '白名单.xlsx', !fs.existsSync(tp.wl) ? 'fail' : wlJson ? 'ok' : 'warn',
    !fs.existsSync(tp.wl) ? '缺模板：' + tp.wl : wlJson ? path.basename(wlJson) + ' · ' + tp.wl : '模板已建，还没算过（素材数据库有数据后 guide check 自动算）')

  // 巡航两份运行时配置：targets.json（盯谁）与 notify.json（通知到哪）
  if (items.some((it) => it.kind === 'live')) {
    add('配置', 'targets.json', fs.existsSync(p.targets) ? 'ok' : 'warn', fs.existsSync(p.targets) ? p.targets : '未生成（guide finish 会写）')
    add('配置', 'notify.json', fs.existsSync(p.notify) ? 'ok' : 'warn', fs.existsSync(p.notify) ? p.notify : '未生成（guide set live.notify 后写入）')
  }

  const summary = { ok: 0, warn: 0, fail: 0 }
  for (const row of rows) summary[row.status] += 1
  return { dataDir: p.data, rows, summary, ok: summary.fail === 0 }
}

export function renderCheck(result) {
  const lines = []
  lines.push('千川 v2 · 体检表')
  lines.push('数据目录：' + result.dataDir)
  lines.push('─'.repeat(64))
  lines.push(pad('类别', 8) + pad('项目', 20) + pad('状态', 8) + '细节')
  for (const row of result.rows) {
    lines.push(pad(row.group, 8) + pad(row.item, 20) + pad(statusMark(row.status), 8) + row.detail)
  }
  lines.push('─'.repeat(64))
  const s = result.summary
  const verdict = s.fail ? '有错误，先修 ✘ 项' : s.warn ? '可用，有 ' + s.warn + ' 项待办' : '全部正常'
  lines.push('结论：' + verdict + '（✔ ' + s.ok + ' / ⚠ ' + s.warn + ' / ✘ ' + s.fail + '）')
  return lines.join(EOL)
}

function getDotted(obj, dotted) {
  const parts = String(dotted).split('.').filter(Boolean)
  let cur = obj
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = cur[part]
  }
  return cur
}

function setDotted(obj, dotted, value) {
  const parts = String(dotted).split('.').filter(Boolean)
  if (!parts.length) throw new Error('路径不能为空')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]
    if (!isPlainObject(cur[key])) cur[key] = {}
    cur = cur[key]
  }
  cur[parts[parts.length - 1]] = value
}

function coerce(text) {
  const t = String(text).trim()
  if (t === 'true') return true
  if (t === 'false') return false
  if (t === 'null') return null
  if (t === '') return ''
  if (/^[0-9+.eE-]+$/.test(t) && !Number.isNaN(Number(t))) return Number(t)
  try {
    return JSON.parse(t)
  } catch (err) {
    return String(text)
  }
}

async function main() {
  const argv = process.argv.slice(2)
  applyDataFlag(argv)
  const cmd = argv[0] || 'show'
  if (cmd === 'show') {
    console.log(JSON.stringify(loadSettings(), null, 2))
    return
  }
  if (cmd === 'get') {
    if (!argv[1]) throw new Error('用法：node config.mjs get <点路径>')
    const value = getDotted(loadSettings(), argv[1])
    console.log(JSON.stringify(value === undefined ? null : value))
    return
  }
  if (cmd === 'set') {
    const dotted = argv[1]
    const valueText = argv.slice(2).join(' ')
    if (!dotted || !valueText) throw new Error('用法：node config.mjs set <点路径> <值>')
    const current = loadSettings()
    const next = JSON.parse(JSON.stringify(current))
    setDotted(next, dotted, coerce(valueText))
    const issues = validateSettings(next)
    if (issues.length) throw new Error('拒绝写入：' + issues.join('；'))
    saveSettings(next)
    const back = getDotted(loadSettings(), dotted)
    console.log('已设置 ' + dotted + ' = ' + JSON.stringify(coerce(valueText)) + '（回读 ' + JSON.stringify(back) + '）')
    return
  }
  if (cmd === 'check') {
    const result = await collectCheck()
    if (argv.indexOf('--json') >= 0) console.log(JSON.stringify(result, null, 2))
    else console.log(renderCheck(result))
    process.exitCode = result.ok ? 0 : 1
    return
  }
  throw new Error('未知命令：' + cmd + '（show / get / set / check）')
}

function directRun() {
  const arg = process.argv[1]
  if (!arg) return false
  try {
    return path.resolve(arg) === fileURLToPath(import.meta.url)
  } catch (err) {
    return false
  }
}


if (directRun()) {
  main().catch((err) => {
    console.error('✘ ' + err.message)
    process.exitCode = 1
  })
}