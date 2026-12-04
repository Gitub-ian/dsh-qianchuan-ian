// guide-cli.mjs — 千川 v2 · 「guide」命令组的实现（bootstrap.mjs 只做转发）
// 流程：0 自检(建三张表) -> 1 选产品线 -> 2 一张表问完 -> 3 建实例 -> 4 扫码绑定 -> 5 体检收工
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { addInstance, dataPaths, ensureDirs, readJson, readRegistry, saveRegistry } from './instances.mjs'
import { SKILL_KEYS, SKILL_TITLE, answer, progress, readSkill, sheetText, fieldText, FIELDS } from './skills.mjs'
import {
  GUIDE_SCHEMA,
  advanceAfterConfig,
  answerProduct,
  bindLedger,
  configDone,
  ensureGuide,
  finish,
  markEnv,
  planInstances,
  readGuide,
  readLedger,
  recordBuilt,
  renderGuide,
  resetGuide,
  stepTitle,
} from './guide.mjs'
import { ensureTables, buildWhitelist, mergeRows, extractFromXlsx, tablePaths, readDatabase, libStatus } from './tables.mjs'
import { syncAll, cfEnv } from './bridge.mjs'
import { DEFAULT_SETTINGS, collectCheck, deepMerge, renderCheck, saveSettings } from './config.mjs'

export function browserCandidates() {
  const env = process.env
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
  const rels = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']
  const out = []
  for (const rel of rels) for (const root of roots) if (root) out.push(path.join(root, rel.split('/').join(path.sep)))
  out.push('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  return out.filter((v, i) => out.indexOf(v) === i)
}

export function detectBrowser() {
  for (const p of browserCandidates()) if (fs.existsSync(p)) return p
  return ''
}

function initSettings(browser) {
  const p = dataPaths()
  const raw = readJson(p.settings, null)
  const base = raw && typeof raw === 'object' ? raw : {}
  const next = deepMerge(DEFAULT_SETTINGS, base)
  next.paths = Object.assign({}, next.paths, { browser: browser || (next.paths && next.paths.browser) || '', node: process.execPath })
  if (!base.whitelist) next.whitelist = Object.assign({}, DEFAULT_SETTINGS.whitelist)
  saveSettings(next)
  return { created: !raw }
}

export async function envCheck(state) {
  const major = Number(String(process.versions.node).split('.')[0])
  if (major < 18) throw new Error('Node ' + process.versions.node + ' 太旧：需要 ≥18')
  const p = ensureDirs()
  const raw = readJson(p.settings, {}) || {}
  const remembered = raw.paths && raw.paths.browser ? raw.paths.browser : ''
  const browser = remembered && fs.existsSync(remembered) ? remembered : detectBrowser()
  if (!browser) throw new Error('没找到 Chrome / Edge：先装 Chrome，或用 --browser <chrome.exe 路径> 指定')
  initSettings(browser)
  const made = ensureTables()
  const next = markEnv(state, { node: process.version, browser, tables: made.length })
  console.log('✔ 环境自检：Node ' + process.version + ' · 浏览器 ' + path.basename(browser))
  console.log('✔ 数据目录：' + p.data)
  console.log('✔ 三张表：' + (made.length ? '新建 ' + made.map((f) => path.basename(f)).join(' / ') : 'templates/ 里已就绪') + '（' + tablePaths().dir + '）')
  return next
}

function pickKinds(args, state) {
  const pick = ['cf', 'live'].find((k) => args[k] === true || args[k] === 'true') || ''
  if (pick) return [pick]
  return SKILL_KEYS.filter((k) => (state.enabled || {})[k])
}

function requireState() {
  const state = readGuide()
  if (!state) throw new Error('还没走首次引导：先运行 node bootstrap.mjs guide')
  return state
}

async function ensureReady() {
  let state = readGuide()
  if (!state) state = ensureGuide()
  if (!state.env || !state.env.node) state = await envCheck(state)
  return state
}

export async function cmdGuide(args) {
  const sub = args._[1] || 'status'
  if (sub === 'answer') return cmdAnswer(args)
  if (sub === 'set' || sub === 'config') return cmdSet(args)
  if (sub === 'build') return cmdBuild(args)
  if (sub === 'bind') return cmdBind(args)
  if (sub === 'check') return cmdCheck(args)
  if (sub === 'finish') return cmdFinish(args)
  if (sub === 'reset') return cmdReset(args)
  if (sub === 'data') return cmdData(args)
  if (sub === 'wl') return cmdWl(args)
  if (sub === 'sheet') {
    const state = await ensureReady()
    for (const kind of pickKinds(args, state)) {
      console.log('「' + SKILL_TITLE[kind] + '」配置表')
      console.log(sheetText(kind))
      console.log('')
    }
    return state
  }
  if (sub !== 'status') throw new Error('用法：node bootstrap.mjs guide [status|answer product|set|build|bind|check|finish|reset|data|wl]')
  const state = await ensureReady()
  console.log(renderGuide(state))
  return state
}

async function cmdAnswer(args) {
  const what = args._[2]
  if (what !== 'product') throw new Error('只有 product 用 answer：node bootstrap.mjs guide answer product cf|live|both（账户等参数用 guide set）')
  const value = args._[3]
  if (!value) throw new Error('用法：node bootstrap.mjs guide answer product cf|live|both')
  const state = answerProduct(await ensureReady(), value)
  console.log('✔ 产品线：' + (state.product === 'both' ? '两条都要（乘方 + 巡航）' : SKILL_TITLE[state.enabled.cf ? 'cf' : 'live']))
  console.log('')
  console.log(renderGuide(state))
  return state
}

async function cmdSet(args) {
  const target = args._[2]
  if (!target || target.indexOf('.') < 0) throw new Error('用法：node bootstrap.mjs guide set <cf|live>.<配置项> <值>')
  const bits = target.split('.')
  const kind = bits[0]
  const key = bits.slice(1).join('.')
  if (!SKILL_TITLE[kind]) throw new Error('配置项前半段只能是 cf 或 live（收到：' + kind + '）')
  const state = await ensureReady()
  if (!state.enabled[kind]) throw new Error('「' + SKILL_TITLE[kind] + '」没启用：先 node bootstrap.mjs guide answer product cf|live|both')
  const raw = args._.slice(3).join(' ')
  if (!String(raw).trim()) throw new Error('没给值：node bootstrap.mjs guide set ' + target + ' <值>')
  const spec = (FIELDS[kind] || []).find((f) => f.key === key)
  if (!spec) throw new Error('「' + SKILL_TITLE[kind] + '」没有配置项「' + key + '」：可用 ' + (FIELDS[kind] || []).map((f) => f.key).join(' / '))
  const out = answer(kind, key, raw)
  const shown = out.skill ? out.skill[key] : raw
  console.log('✔ ' + SKILL_TITLE[kind] + ' · ' + spec.label + ' = ' + fieldText(kind, key, shown) + '（已写入 skills/' + kind + '.json）')
  syncAll()
  let next = readGuide()
  next = advanceAfterConfig(next)
  if (out.progress.next) {
    console.log('')
    console.log('下一问：' + out.progress.next.spec.label)
    if (out.progress.next.spec.ask) console.log('  ' + out.progress.next.spec.ask)
    console.log('命令：node bootstrap.mjs guide set ' + kind + '.' + out.progress.next.spec.key + ' <值>')
  } else {
    console.log('')
    console.log('这一线答完了 → 命令：node bootstrap.mjs guide build')
  }
  console.log('')
  console.log(renderGuide(next))
  return out
}

async function cmdBuild(args) {
  let state = requireState()
  const kinds = pickKinds(args, state)
  if (!kinds.length) throw new Error('一条技能线都没启用：先 node bootstrap.mjs guide answer product cf|live|both')
  for (const kind of kinds) {
    if (!progress(kind).done) {
      const p = progress(kind)
      throw new Error('「' + SKILL_TITLE[kind] + '」还有 ' + (p.total - p.answeredCount) + ' 项没答：先 node bootstrap.mjs guide set ' + kind + '.' + (p.next ? p.next.spec.key : '') + ' <值>')
    }
  }
  const reg = readRegistry()
  const skipShortcut = args['no-shortcut'] === true || args['no-shortcut'] === 'true'
  let created = 0
  for (const kind of kinds) {
    const planned = planInstances(Object.assign({}, state, { enabled: { cf: kind === 'cf', live: kind === 'live' } }))
    const ids = []
    const made = []
    for (const p of planned) {
      const id = kind + '-' + p.key
      ids.push(id)
      if (reg.items.some((it) => it.id === id)) { console.log('· ' + id + ' 已存在，跳过'); continue }
      const item = addInstance(reg, { kind: p.kind, key: p.key, name: p.name })
      made.push(item)
      created += 1
      console.log('· 新建 ' + item.id + '（' + p.name + '，账户 ' + p.aavid + '）：端口 ' + item.port)
    }
    if (made.length && !skipShortcut) {
      try {
        const { createShortcuts } = await import('./bootstrap.mjs')
        const settings = readJson(dataPaths().settings, {}) || {}
        const res = createShortcuts(made, { browser: settings.paths && settings.paths.browser })
        for (const m of res.made) console.log('  快捷方式：' + m.file)
        for (const f of res.failed) console.log('  ⚠ 快捷方式没建成：' + f.id + ' · ' + f.error)
      } catch (err) { console.log('  ⚠ 快捷方式跳过：' + err.message) }
    } else if (made.length && skipShortcut) console.log('  （--no-shortcut：没建快捷方式）')
    state = recordBuilt(state, kind, ids)
  }
  saveRegistry(reg)
  console.log('')
  console.log(renderGuide(state))
  return { state, created }
}

async function cmdBind(args) {
  const id = args._[2]
  if (!id) throw new Error('用法：node bootstrap.mjs guide bind <实例id> --aavid <账户ID> --name <账户名> | --aweme-id <ID> --nickname <昵称>')
  const reg = readRegistry()
  const item = reg.items.find((it) => it.id === id) ||
    reg.items.find((it) => (it.name && it.name === id) || (it.key && it.key === id) || (it.awemeKey && it.awemeKey === id))
  if (!item) throw new Error('没有实例 ' + id + '（现有：' + (reg.items.map((it) => it.id).join(' / ') || '无') + '）')
  let state = requireState()
  if (!state.env || !state.env.node) state = await envCheck(state)
  const flagMap = { aavid: 'aavid', name: 'name', 'aweme-id': 'awemeId', nickname: 'nickname', 'org-id': 'orgId' }
  const info = {}
  for (const flag of Object.keys(flagMap)) {
    const v = args[flag]
    if (v !== undefined && v !== true) info[flagMap[flag]] = String(v)
  }
  if (item.kind === 'cf' && !info.aavid) throw new Error('乘方实例要带 --aavid <账户ID>（千川地址栏 aavid= 后面那串数字）')
  if (item.kind === 'live' && !info.awemeId) throw new Error('巡航实例要带 --aweme-id <抖音号ID>')
  const out = bindLedger(state, item.kind, item, info)
  const e = out.entry
  const label = item.kind === 'cf' ? (e.name || e.key) + ' / ' + e.aavid : (e.nickname || e.key) + ' / ' + e.awemeId
  console.log('✔ 已绑定 ' + item.id + '：' + label + '（写入 ' + (item.kind === 'cf' ? 'accounts.json' : 'awemes.json') + '）')
  if (out.missing.length) console.log('  还剩 ' + out.missing.length + ' 个没绑：' + out.missing.join(' / '))
  syncAll()
  console.log('')
  console.log(renderGuide(out.state))
  return out
}

async function cmdCheck(args) {
  let state = requireState()
  const kinds = pickKinds(args, state)
  if (!kinds.length) throw new Error('一条技能线都没启用')
  for (const kind of kinds) {
    const p = progress(kind)
    if (!p.done) throw new Error('「' + SKILL_TITLE[kind] + '」还有 ' + (p.total - p.answeredCount) + ' 项没答：先 node bootstrap.mjs guide set ' + kind + '.' + (p.next ? p.next.spec.key : '') + ' <值>')
  }
  ensureTables()
  let wl = null
  if (kinds.indexOf('cf') >= 0) {
    const skill = readSkill('cf')
    const db = readDatabase()
    if (String(skill.materialMode || 'white') === 'white' && db.rows.length) {
      wl = buildWhitelist({ roi: skill.roiGt, days: skill.recentDays })
      if (wl.ok) console.log('✔ 白名单已生成：' + wl.stat.titles + ' 条标题（ROI > ' + wl.roiGt + '）→ ' + wl.xlsx)
      else console.log('⚠ 白名单没生成：' + wl.reason)
    } else if (String(skill.materialMode || 'white') === 'white') {
      console.log('⚠ 白名单待办：素材数据库还是空的（' + tablePaths().db + '）；复制时会降级为全选')
    }
  }
  const synced = syncAll()
  const result = await collectCheck()
  console.log('')
  console.log(renderCheck(result))
  console.log('')
  console.log('下一步：node bootstrap.mjs guide finish')
  return { state, wl, synced, check: result }
}

async function cmdFinish(args) {
  let state = requireState()
  const kinds = pickKinds(args, state)
  if (!kinds.length) throw new Error('一条技能线都没启用')
  const reg = readRegistry()
  const unbound = []
  for (const kind of kinds) {
    const ledger = readLedger(kind)
    for (const it of reg.items.filter((x) => x.kind === kind)) {
      if (!ledger.items.some((x) => x.instanceId === it.id)) unbound.push(it.id)
    }
  }
  const force = args.force === true || args.force === 'true'
  if (unbound.length && !force) throw new Error('还有 ' + unbound.length + ' 个实例没绑账户：' + unbound.join(' / ') + '（先 guide bind；确实先不绑就加 --force）')
  state = finish(state)
  const synced = syncAll()
  console.log('==== 配好了，可以直接用 ==== ')
  console.log('数据目录：' + dataPaths().data)
  for (const kind of kinds) {
    const ledger = readLedger(kind)
    const mine = reg.items.filter((it) => it.kind === kind)
    if (!mine.length) continue
    console.log('· ' + SKILL_TITLE[kind] + '：' + mine.map((it) => {
      const hit = ledger.items.find((x) => x.instanceId === it.id)
      const who = hit ? (kind === 'cf' ? (hit.name || hit.key) + ' / ' + hit.aavid : (hit.nickname || hit.key) + ' / ' + hit.awemeId) : '未绑定'
      return it.id + '（端口 ' + it.port + '，' + who + '）'
    }).join('、'))
  }
  if (kinds.indexOf('cf') >= 0) {
    const cf = readSkill('cf')
    const ask = cf.confirmBeforeDelete === false ? '删原计划前不再等确认' : '删原计划前我会先问你，你回「确认删除」我才删'
    console.log('')
    console.log('乘方：跟我说「复制这条计划 <计划ID>」——' + ask)
    console.log('  加素材：' + (cf.materialMode === 'all' ? '该抖音号主页全选' : '白名单（素材数据库 ROI > ' + cf.roiGt + '，近 ' + cf.recentDays + ' 天）'))
  }
  if (kinds.indexOf('live') >= 0) {
    const lv = readSkill('live')
    console.log('')
    console.log('巡航：跟我说「开始巡航」——每小时第 ' + (lv.nodes || []).join('/') + ' 分钟看一次，当前小时净成交 ROI < ' + lv.roiFloor + ' 且已消耗 > ' + lv.minCost + ' 元，就把预算控到 ' + lv.budget + ' 元')
  }
  console.log('')
  console.log('改参数随时说，例如「把乘方 ROI 门槛改成 1.8」')
  return { state, synced }
}

async function cmdData(args) {
  const file = args._[2]
  if (!file) throw new Error('用法：node bootstrap.mjs guide data <平台导出的 xlsx>')
  if (!fs.existsSync(file)) throw new Error('没有这个文件：' + file)
  const got = extractFromXlsx(file)
  if (!got.rows.length) throw new Error('这个 xlsx 里没找到素材行（表头要有 素材ID / 素材视频名称）')
  const merged = mergeRows(got.rows)
  console.log('✔ 素材数据库已更新：新增 ' + merged.added + ' 条，更新 ' + merged.updated + ' 条，共 ' + merged.total + ' 条')
  console.log('  文件：' + merged.file)
  const skill = readSkill('cf')
  const wl = buildWhitelist({ roi: skill.roiGt, days: skill.recentDays })
  if (wl.ok) console.log('✔ 白名单已重建：' + wl.stat.titles + ' 条标题（ROI > ' + wl.roiGt + '）')
  else console.log('⚠ 白名单没重建：' + wl.reason)
  return { merged, wl }
}

async function cmdWl() {
  ensureTables()
  const skill = readSkill('cf')
  const wl = buildWhitelist({ roi: skill.roiGt, days: skill.recentDays })
  if (!wl.ok) throw new Error(wl.reason)
  console.log('✔ 白名单已生成：' + wl.stat.titles + ' 条标题（ROI > ' + wl.roiGt + '，源 ' + wl.stat.rows + ' 行）')
  console.log('  JSON（脚本吃）：' + wl.jsonFile)
  console.log('  XLSX（人看）  ：' + wl.xlsx)
  return wl
}

function cmdReset(args) {
  const pick = ['all', 'cf', 'live'].find((k) => args[k] === true || args[k] === 'true') || 'all'
  const prev = readGuide()
  const next = resetGuide(pick === 'all' ? null : pick)
  if (!prev) console.log('引导还没开始，不用重置')
  else console.log('已重置' + (pick === 'all' ? '整份引导进度' : '「' + SKILL_TITLE[pick] + '」线') + '（配置与实例没动）')
  return next
}

export async function cmdTables(args) {
  const sub = args._[1] || 'status'
  if (sub === 'init') { const made = ensureTables(); console.log(made.length ? '新建：' + made.join(' / ') : '三张表都在，没动'); return made }
  if (sub === 'wl') return cmdWl()
  if (sub === 'data') return cmdData(args)
  if (sub === 'status') {
    const p = tablePaths()
    ensureTables()
    const db = readDatabase()
    const lib = libStatus()
    console.log('三张表：' + p.dir)
    console.log('  素材数据库：' + db.rows.length + ' 行 · ' + p.db)
    console.log('  白名单：' + (fs.existsSync(p.wl) ? fs.statSync(p.wl).size + 'B' : '未生成') + ' · ' + p.wl)
    console.log('  素材库：' + lib.plans + ' 个计划 / ' + lib.cards + ' 条素材 · ' + p.lib)
    return { db: db.rows.length, lib }
  }
  throw new Error('用法：node bootstrap.mjs tables [status|init|wl|data <xlsx>]')
}