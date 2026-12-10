// tables.mjs — 千川 v2 · 三张表（素材库 / 素材数据库 / 白名单）
// 用户不用管路径：模板插件自己建在 <数据目录>/templates/，数据自己写。
//   素材数据库.xlsx  用户给数据 -> importDatabase() 按素材ID去重并入模板
//   白名单.xlsx      buildWhitelist() 从素材数据库按 ROI 门槛生成（JSON 给脚本吃）
//   素材库.xlsx      在投素材快照，复制/补素材时自动写 align/matlib，再导出 xlsx
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { applyDataFlag, dataPaths, ensureDirs, readJson, writeJson } from './instances.mjs'
import { readXlsx, writeXlsx } from './assets/cf-product/scripts/xlsx.mjs'
import { build as buildWhitelistJson } from './assets/cf-product/scripts/whitelist.mjs'
import { readSkill } from './skills.mjs'

// 整体消耗 是上游 1.1.16 起的黑名单判据（>200 且 ROI<1.4 / >80 且 ROI=0），白名单脚本会读，缺列会直接报错。
export const DB_HEADER = ['素材ID', '素材创建时间', '素材视频名称', '综合营销ROI', '整体消耗']
export const WL_HEADER = ['素材视频名称', '素材ID', '综合营销ROI', '素材创建时间', '同标题素材数']
export const LIB_HEADER = ['计划ID', '计划名称', '抖音号', '素材ID', '素材标题', '发布时间', '是否已选', '同步时间']

export function tablePaths() {
  const p = dataPaths()
  return {
    dir: p.templates,
    db: path.join(p.templates, '素材数据库.xlsx'),
    wl: path.join(p.templates, '白名单.xlsx'),
    lib: path.join(p.templates, '素材库.xlsx'),
    matlib: path.join(p.data, 'align', 'matlib'),
    align: path.join(p.data, 'align'),
  }
}

function dateStamp(d) {
  const t = d || new Date()
  const p2 = (n) => String(n).padStart(2, '0')
  return t.getFullYear() + '-' + p2(t.getMonth() + 1) + '-' + p2(t.getDate())
}

export function whitelistJsonFile(dir) {
  const base = dir || tablePaths().align
  return path.join(base, 'whitelist-' + dateStamp() + '.json')
}

// 老版本（0.1.6 及以前）建的素材数据库只有 4 列，上游 1.1.16 起白名单脚本强制要「整体消耗」。
// 升级后第一次 ensureTables 时把这一列补上（原数据不动），否则一算白名单就报「表头缺列」。
export function migrateDatabase() {
  const t = tablePaths()
  if (!fs.existsSync(t.db)) return false
  let sheets = []
  try { sheets = readXlsx(t.db) } catch (err) { return false }
  const sh = sheets.find((x) => x.name === 'Sheet1') || sheets[0]
  if (!sh || !sh.rows || !sh.rows.length) return false
  const hdr = (sh.rows[0] || []).map((x) => String(x == null ? '' : x).trim())
  if (!hdr.length || hdr.indexOf('整体消耗') >= 0) return false
  const rows = sheets.map((x) => ({ name: x.name, rows: x.rows }))
  const idx = rows.indexOf(rows.find((x) => x.name === sh.name))
  const target = rows[idx]
  target.rows = target.rows.map((r, i) => (i === 0 ? r.concat(['整体消耗']) : r.concat([''])))
  for (let i = 1; i < target.rows.length; i++) {
    const r = target.rows[i]
    // 旧模板有时多出空列，把「整体消耗」放在表头实际长度处；这里保证每行长度与表头一致
    while (r.length < target.rows[0].length) r.push('')
  }
  writeXlsx(t.db, [{
    name: target.name,
    rows: target.rows,
    header: true,
    freeze: true,
    filter: true,
    widths: [22, 20, 52, 16, 14],
  }].concat(rows.slice(idx + 1).map((x) => ({ name: x.name, rows: x.rows }))))
  return true
}

export function ensureTables() {
  ensureDirs()
  const t = tablePaths()
  fs.mkdirSync(t.dir, { recursive: true })
  try { migrateDatabase() } catch (err) { /* 迁移失败不挡流程，白名单会报缺列 */ }
  const made = []
  if (!fs.existsSync(t.db)) {
    writeXlsx(t.db, [
      { name: 'Sheet1', rows: [DB_HEADER], header: true, freeze: true, filter: true, widths: [22, 20, 52, 16, 14] },
      { name: '说明', rows: [['怎么用'], ['1) 把平台导出的素材数据粘到 Sheet1 下面，表头保持：素材ID / 素材创建时间 / 素材视频名称 / 综合营销ROI / 整体消耗'], ['2) 也可以直接把 xlsx 甩给 agent，它会按素材ID去重并进来'], ['3) 综合营销ROI 用「1小时净成交」口径；白名单只留 ROI 大于门槛的素材'], ['4) 整体消耗 用来判黑名单（>200 且 ROI<1.4，或 >80 且 ROI=0 永不勾选），没有就留空']], header: true, widths: [100] },
    ])
    made.push(t.db)
  }
  if (!fs.existsSync(t.wl)) {
    writeXlsx(t.wl, [{ name: '白名单', rows: [['（还没生成）'], ['把素材数据放进 素材数据库.xlsx 后，跑 node bootstrap.mjs tables wl 生成']], header: true, widths: [80] }])
    made.push(t.wl)
  }
  if (!fs.existsSync(t.lib)) {
    writeXlsx(t.lib, [{ name: '素材明细', rows: [LIB_HEADER], header: true, freeze: true, filter: true, widths: [20, 32, 16, 22, 50, 20, 10, 20] }])
    made.push(t.lib)
  }
  return made
}

// ---- 素材数据库
export function readDatabase() {
  const t = tablePaths()
  if (!fs.existsSync(t.db)) return { header: DB_HEADER.slice(), rows: [] }
  let sheets = []
  try { sheets = readXlsx(t.db) } catch (err) { return { header: DB_HEADER.slice(), rows: [], error: err.message } }
  const sh = sheets.find((s) => s.name === 'Sheet1') || sheets[0]
  if (!sh || !sh.rows || !sh.rows.length) return { header: DB_HEADER.slice(), rows: [] }
  const header = sh.rows[0].map((x) => String(x == null ? '' : x).trim())
  const idx = (name, fallback) => { const i = header.indexOf(name); return i >= 0 ? i : fallback }
  const iCt = idx('素材创建时间', 1), iName = idx('素材视频名称', 2), iRoi = idx('综合营销ROI', 3), iCost = idx('整体消耗', -1)
  const cell = (r, i) => (i >= 0 && r[i] != null ? String(r[i]).trim() : '')
  const rows = []
  for (let i = 1; i < sh.rows.length; i++) {
    const r = sh.rows[i] || []
    const mid = String(r[0] == null ? '' : r[0]).trim()
    if (!mid) continue
    rows.push([mid, cell(r, iCt), cell(r, iName), cell(r, iRoi), cell(r, iCost)])
  }
  return { header, rows }
}

// 把一堆行并入素材数据库：按 素材ID 去重，已有则更新非空字段
export function mergeRows(incoming) {
  ensureTables()
  const cur = readDatabase()
  const map = new Map()
  for (const r of cur.rows) map.set(r[0], r)
  let added = 0, updated = 0
  for (const src of incoming) {
    const raw = Array.isArray(src) ? src : [
      src['素材ID'] != null ? src['素材ID'] : (src.mid != null ? src.mid : src.id),
      src['素材创建时间'] != null ? src['素材创建时间'] : src.ct,
      src['素材视频名称'] != null ? src['素材视频名称'] : (src.title != null ? src.title : src.name),
      src['综合营销ROI'] != null ? src['综合营销ROI'] : (src.roi != null ? src.roi : src.ROI),
      src['整体消耗'] != null ? src['整体消耗'] : (src.cost != null ? src.cost : src['消耗']),
    ]
    const row = [0, 1, 2, 3, 4].map((i) => String(raw[i] == null ? '' : raw[i]).trim())
    if (!row[0]) continue
    const old = map.get(row[0])
    if (!old) { map.set(row[0], row); added++ }
    else {
      const next = old.slice()
      for (let i = 1; i < 5; i++) if (row[i]) next[i] = row[i]
      if (next.join('|') !== old.join('|')) { map.set(row[0], next); updated++ }
    }
  }
  const all = Array.from(map.values())
  const t = tablePaths()
  writeXlsx(t.db, [
    { name: 'Sheet1', rows: [DB_HEADER].concat(all), header: true, freeze: true, filter: true, widths: [22, 20, 52, 16, 14] },
    { name: '说明', rows: [['怎么用'], ['1) 表头：素材ID / 素材创建时间 / 素材视频名称 / 综合营销ROI / 整体消耗'], ['2) 直接给 agent 数据，它会按素材ID去重并进来'], ['3) 综合营销ROI 用「1小时净成交」口径'], ['4) 整体消耗 用来判黑名单（>200 且 ROI<1.4，或 >80 且 ROI=0 永不勾选）']], header: true, widths: [100] },
  ])
  return { added, updated, total: all.length, file: t.db }
}

// 从任意一份平台导出 xlsx 里抽素材行（自动找表头）
export function extractFromXlsx(file) {
  const sheets = readXlsx(file)
  const out = []
  let used = null
  for (const sh of sheets) {
    const rows = sh.rows || []
    let hi = -1
    for (let i = 0; i < Math.min(rows.length, 8); i++) {
      const hdr = (rows[i] || []).map((x) => String(x == null ? '' : x).trim())
      if (hdr.indexOf('素材ID') >= 0 && hdr.indexOf('素材视频名称') >= 0) { hi = i; break }
    }
    if (hi < 0) continue
    const hdr = (rows[hi] || []).map((x) => String(x == null ? '' : x).trim())
    const iMid = hdr.indexOf('素材ID')
    const iCt = hdr.indexOf('素材创建时间')
    const iName = hdr.indexOf('素材视频名称')
    let iRoi = hdr.indexOf('综合营销ROI')
    if (iRoi < 0) iRoi = hdr.findIndex((h) => h.indexOf('ROI') >= 0)
    const iCost = hdr.indexOf('整体消耗')
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i] || []
      const mid = String(r[iMid] == null ? '' : r[iMid]).trim()
      if (!mid) continue
      out.push([mid, iCt >= 0 ? String(r[iCt] == null ? '' : r[iCt]).trim() : '', iName >= 0 ? String(r[iName] == null ? '' : r[iName]).trim() : '', iRoi >= 0 ? String(r[iRoi] == null ? '' : r[iRoi]).trim() : '', iCost >= 0 ? String(r[iCost] == null ? '' : r[iCost]).trim() : ''])
    }
    used = sh.name
    break
  }
  return { rows: out, sheet: used }
}

// ---- 白名单：从素材数据库按 ROI 门槛生成 JSON（给脚本吃）+ xlsx（给人看）
export function buildWhitelist(opts) {
  ensureTables()
  const t = tablePaths()
  const skill = readSkill('cf')
  const roiGt = Number((opts && opts.roi) || skill.roiGt || 1.5)
  const days = Number((opts && opts.days) || skill.recentDays || 7)
  const db = readDatabase()
  if (!db.rows.length) return { ok: false, reason: '素材数据库里还没有数据（templates/素材数据库.xlsx 只有表头）', roiGt, days }
  let out = null
  try { out = buildWhitelistJson(t.db, { roi: roiGt, days }) } catch (err) { return { ok: false, reason: err.message + (/整体消耗/.test(err.message) ? '（把 素材数据库.xlsx 的表头补一列「整体消耗」，旧模板会在 guide 自检时自动补）' : ''), roiGt, days } }
  fs.mkdirSync(t.align, { recursive: true })
  const jsonFile = whitelistJsonFile(t.align)
  writeJson(jsonFile, out)
  const items = Object.keys(out.titles).map((k) => out.titles[k])
  items.sort((a, b) => Number(b.roi) - Number(a.roi))
  const rows = [WL_HEADER]
  for (const it of items) rows.push([String(it.mid ? (it.title || '') : ''), String(it.mid || ''), String(it.roi == null ? '' : it.roi), String(it.ct || ''), String((it.mids || []).length)])
  // 标题放进第一列：JSON 里是 titles 的 key
  const keyed = Object.keys(out.titles).map((k) => Object.assign({ title: k }, out.titles[k]))
  keyed.sort((a, b) => Number(b.roi) - Number(a.roi))
  const rows2 = [WL_HEADER]
  for (const it of keyed) rows2.push([String(it.title || ''), String(it.mid || ''), String(it.roi == null ? '' : it.roi), String(it.ct || ''), String((it.mids || []).length)])
  writeXlsx(t.wl, [
    { name: '白名单', rows: rows2, header: true, freeze: true, filter: true, widths: [56, 22, 14, 20, 12] },
    { name: '规则', rows: [['项', '值'], ['门槛', '综合营销ROI > ' + roiGt], ['口径', '1小时净成交'], ['回看天数', String(days)], ['生成时间', String(out.builtAt)], ['素材行数', String(out.stat.rows)], ['入选标题数', String(out.stat.titles)]], header: true, widths: [16, 40] },
  ])
  return { ok: true, roiGt, days, stat: out.stat, jsonFile, xlsx: t.wl }
}

// ---- 素材库：读 align/matlib/plan-*.json 导出 xlsx
export function readLibPlans() {
  const t = tablePaths()
  if (!fs.existsSync(t.matlib)) return []
  const files = fs.readdirSync(t.matlib).filter((f) => /^plan-.*\.json$/.test(f))
  const plans = []
  for (const f of files) {
    const j = readJson(path.join(t.matlib, f), null)
    if (j) plans.push(j)
  }
  return plans
}

export function exportLib() {
  const t = tablePaths()
  const plans = readLibPlans()
  const detail = [LIB_HEADER]
  const summary = [['计划ID', '计划名称', '抖音号数', '素材数', '已选数', '上次同步']]
  for (const p of plans) {
    let n = 0, sel = 0
    for (const a of (p.awemes || [])) {
      for (const c of (a.cards || [])) {
        n++
        if (c.sel) sel++
        detail.push([String(p.planId || ''), String(p.planName || ''), String(a.name || ''), String(c.vid || ''), String(c.title || '').slice(0, 200), c.ct ? String(new Date(c.ct * 1000).toISOString().slice(0, 10)) : '', c.sel ? '是' : '否', String(p.syncedAt || '').slice(0, 19)])
      }
    }
    summary.push([String(p.planId || ''), String(p.planName || ''), String((p.awemes || []).length), String(n), String(sel), String(p.syncedAt || '').slice(0, 19)])
  }
  fs.mkdirSync(t.dir, { recursive: true })
  writeXlsx(t.lib, [
    { name: '素材明细', rows: detail, header: true, freeze: true, filter: true, widths: [20, 32, 16, 22, 50, 14, 10, 20] },
    { name: '计划汇总', rows: summary, header: true, freeze: true, filter: true, widths: [20, 32, 10, 10, 10, 20] },
    { name: '说明', rows: [['这张表怎么来的'], ['复制计划 / 补素材时，脚本读素材弹层的全部卡片，按抖音号写 align/matlib/plan-<计划ID>.json'], ['这里只是把它导出成 xlsx 给人看；补素材时会用快照算差集']], header: true, widths: [100] },
  ])
  return { plans: plans.length, file: t.lib }
}

export function libStatus() {
  const t = tablePaths()
  const plans = readLibPlans()
  let cards = 0
  for (const p of plans) for (const a of (p.awemes || [])) cards += (a.cards || []).length
  return { plans: plans.length, cards, xlsx: fs.existsSync(t.lib), matlib: t.matlib }
}

function directRun() {
  const arg = process.argv[1]
  if (!arg) return false
  try { return path.resolve(arg) === fileURLToPath(import.meta.url) } catch (err) { return false }
}

if (directRun()) {
  applyDataFlag(process.argv)
  const cmd = process.argv[2]
  try {
    if (cmd === 'init') console.log('建好模板：' + (ensureTables().join(' / ') || '已存在，没动'))
    else if (cmd === 'whitelist' || cmd === 'wl') console.log(JSON.stringify(buildWhitelist({}), null, 2))
    else if (cmd === 'lib') console.log(JSON.stringify(exportLib(), null, 2))
    else console.log('usage: node tables.mjs init|whitelist|lib')
  } catch (err) {
    console.error('✘ ' + err.message)
    process.exitCode = 1
  }
}