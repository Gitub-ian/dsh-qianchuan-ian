// guide-cli.mjs — 千川 v2 · 「guide」命令组的实现（bootstrap.mjs 只做转发）
// 流程：0 自检(建三张表) -> 1 选产品线 -> 2 一张表问完 -> 3 建实例 -> 4 扫码绑定 -> 5 体检收工
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { addInstance, dataPaths, ensureDirs, readJson, readRegistry, saveRegistry } from './instances.mjs'
import { SKILL_KEYS, SKILL_TITLE, answer, parseValue, progress, readSkill, sheetText, fieldText, writeSkill, FIELDS } from './skills.mjs'
import {
  GUIDE_SCHEMA,
  MODE_LABEL,
  advanceAfterConfig,
  answerMode,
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
  saveGuide,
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
  if (sub === 'mode') return cmdMode(args)
  if (sub === 'set' || sub === 'config') return cmdSet(args)
  if (sub === 'install') return cmdInstall(args)
  if (sub === 'build') return cmdBuild(args)
  if (sub === 'bind') return cmdBind(args)
  if (sub === 'check') return cmdCheck(args)
  if (sub === 'finish') return cmdFinish(args)
  if (sub === 'reset') return cmdReset(args)
  if (sub === 'data') return cmdData(args)
  if (sub === 'wl') return cmdWl(args)
  if (sub === 'next') return cmdNext(args)
  if (sub === 'apply') return cmdApply(args)
  if (sub === 'skip') return cmdSkip(args)
  if (sub === 'overview') return cmdOverview(args)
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

export async function buildInstances(state, kinds, opts) {
  const skipShortcut = !!(opts && opts.skipShortcut)
  const reg = readRegistry()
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
  return { state, created }
}

async function cmdBuild(args) {
  const state = requireState()
  const kinds = pickKinds(args, state)
  if (!kinds.length) throw new Error('一条技能线都没启用：先 node bootstrap.mjs guide answer product cf|live|both')
  for (const kind of kinds) {
    if (!progress(kind).done) {
      const p = progress(kind)
      throw new Error('「' + SKILL_TITLE[kind] + '」还有 ' + (p.total - p.answeredCount) + ' 项没答：先 node bootstrap.mjs guide set ' + kind + '.' + (p.next ? p.next.spec.key : '') + ' <值>')
    }
  }
  const skipShortcut = args['no-shortcut'] === true || args['no-shortcut'] === 'true'
  const built = await buildInstances(state, kinds, { skipShortcut })
  console.log('')
  console.log(renderGuide(built.state))
  return { state: built.state, created: built.created }
}

// 一条命令装完：建目录 + 三张表 + 写全部配置 + 建实例 + 快捷方式 + 同步巡航配置。
// 用法：node bootstrap.mjs install --file <answers.json>
// 答案文件：{"product":"cf|live|both","cf":{...},"live":{...}}（cf/live 的键见 guide next --json 的 questions）
// 一条命令装完的核心（CLI 与网页配置页共用）：自检 → 选产品线 → 整批写配置 → 建实例
export async function installFromPayload(payload, opts) {
  const o = opts || {}
  const bag = payload && typeof payload === 'object' ? payload : {}
  const hasCf = bag.cf && typeof bag.cf === 'object' && Object.keys(bag.cf).length
  const hasLive = bag.live && typeof bag.live === 'object' && Object.keys(bag.live).length
  const product = String(o.product || bag.product || bag['产品线'] || '').trim() || (hasCf && hasLive ? 'both' : hasCf ? 'cf' : hasLive ? 'live' : '')
  if (!product) throw new Error('没有产品线：给 "product": "cf|live|both"，或至少给 cf / live 的配置')
  let state = readGuide() || ensureGuide()
  state = await envCheck(state)
  state = answerProduct(state, product)
  const applied = applyAnswers(bag)
  // 没答的可选项用默认值补齐（必需的没答会在这里被 pickKinds 之后的检查拦下）
  const filled = []
  for (const kind of SKILL_KEYS) {
    if (!state.enabled[kind]) continue
    for (const row of progress(kind).rows) {
      if (row.answered || row.spec.required || row.spec.default === undefined) continue
      answer(kind, row.spec.key, row.spec.default)
      filled.push(kind + '.' + row.spec.key)
    }
  }
  state = advanceAfterConfig(readGuide() || state)
  const kinds = Array.isArray(o.kinds) && o.kinds.length ? o.kinds : SKILL_KEYS.filter((k) => (state.enabled || {})[k])
  const built = await buildInstances(state, kinds, { skipShortcut: o.skipShortcut === true })
  return { state: built.state, product: state.product, kinds, applied, written: applied.written, filled, created: built.created }
}

export async function cmdInstall(args) {
  const file = args.file || args._[2]
  if (!file) throw new Error('用法：node bootstrap.mjs install --file <answers.json>（一条命令装完，少弹授权）')
  if (!fs.existsSync(file)) throw new Error('没有这个文件：' + file)
  const payload = readAnswersFile(file)
  const kinds = ['cf', 'live'].find((k) => args[k] === true || args[k] === 'true')
  const out = await installFromPayload(payload, {
    kinds: kinds ? [kinds] : null,
    skipShortcut: args['no-shortcut'] === true || args['no-shortcut'] === 'true',
  })
  console.log('✔ 产品线：' + (out.state.product === 'both' ? '两条都要（乘方 + 巡航）' : SKILL_TITLE[out.state.enabled.cf ? 'cf' : 'live']))
  console.log('✔ 配置一次写入 ' + out.written + ' 项：' + out.applied.plans.map((p) => p.kind + '.' + p.key).join('、'))
  if (out.filled.length) console.log('✔ 没答的项用默认值：' + out.filled.join('、'))
  console.log('')
  console.log(renderGuide(out.state))
  if (out.created) console.log('下一步：node bootstrap.mjs guide next --json（扫码登录 → 绑定账户）')
  return { state: out.state, written: out.written, created: out.created }
}

export function bindInstance(id, info) {
  const reg = readRegistry()
  const bare = String(id).replace(/^(cf|live)-/i, '')
  const prefixed = /^(cf|live)-/i.test(String(id)) ? String(id).split('-')[0].toLowerCase() : ''
  const aliasHit = reg.items.find((it) => {
    if (prefixed && it.kind !== prefixed) return false
    return (it.name && (it.name === id || it.name === bare)) || (it.key && (it.key === bare || it.key === id)) || (it.awemeKey && (it.awemeKey === bare || it.awemeKey === id))
  })
  const item = reg.items.find((it) => it.id === id) || aliasHit
  if (!item) throw new Error('没有实例 ' + id + '（现有：' + (reg.items.map((it) => it.id).join(' / ') || '无') + '）')
  const state = requireState()
  const raw = info || {}
  const data = {}
  for (const k of ['aavid', 'name', 'awemeId', 'nickname', 'orgId']) {
    if (raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== '') data[k] = String(raw[k]).trim()
  }
  if (item.kind === 'cf' && !data.aavid) throw new Error('乘方实例要带账户 ID（千川地址栏 aavid= 后面那串数字）')
  if (item.kind === 'live' && !data.awemeId && !data.nickname) throw new Error('巡航实例给抖音号名称就行（有 ID 可一起给）')
  const out = bindLedger(state, item.kind, item, data)
  const e = out.entry
  out.item = item
  out.label = item.kind === 'cf' ? (e.name || e.key) + ' / ' + e.aavid : (e.nickname || e.key) + (e.awemeId ? ' / ' + e.awemeId : '')
  try { syncAll() } catch (err) { out.syncError = err.message }
  return out
}

async function cmdBind(args) {
  const id = args._[2]
  if (!id) throw new Error('用法：node bootstrap.mjs guide bind <实例id> --aavid <账户ID> --name <账户名> | --nickname <抖音号名称> [--aweme-id <ID>]')
  await ensureReady()
  const flagMap = { aavid: 'aavid', name: 'name', 'aweme-id': 'awemeId', nickname: 'nickname', 'org-id': 'orgId' }
  const info = {}
  for (const flag of Object.keys(flagMap)) {
    const v = args[flag]
    if (v !== undefined && v !== true) info[flagMap[flag]] = String(v)
  }
  const out = bindInstance(id, info)
  const item = out.item
  console.log('✔ 已绑定 ' + item.id + '：' + out.label + '（写入 ' + (item.kind === 'cf' ? 'accounts.json' : 'awemes.json') + '）')
  if (out.missing.length) console.log('  还剩 ' + out.missing.length + ' 个没绑：' + out.missing.join(' / '))
  if (out.syncError) console.log('  ⚠ 同步配置失败：' + out.syncError)
  console.log('')
  console.log(renderGuide(out.state))
  return out
}

export async function cmdMode(args) {
  const mode = args._[2]
  let state = await ensureReady()
  if (!mode) {
    console.log('当前配置方式：' + (state.mode ? MODE_LABEL[state.mode] : '未选'))
    console.log('用法：node bootstrap.mjs guide mode <chat|web>   （chat=对话式，web=网页式）')
    return state
  }
  state = answerMode(state, mode)
  console.log('✔ 配置方式：' + MODE_LABEL[state.mode])
  const next = buildNext(state)
  console.log('')
  if (state.mode === 'web') {
    console.log('下一步：node bootstrap.mjs panel --no-open')
    console.log('把地址发给用户；页面上填完点安装，回来再 guide next。')
  } else {
    console.log('下一步：' + next.command)
    if (next.prompt) console.log('  ' + next.prompt)
  }
  return state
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

// 网页拖入 xlsx 走这里：同一个并库 + 重建白名单口径
export function importDataFile(file) {
  ensureTables()
  if (!fs.existsSync(file)) throw new Error('没有这个文件：' + file)
  const got = extractFromXlsx(file)
  if (!got.rows.length) throw new Error('这个 xlsx 里没找到素材行（表头要有 素材ID / 素材视频名称）')
  const merged = mergeRows(got.rows)
  const skill = readSkill('cf')
  const wl = buildWhitelist({ roi: skill.roiGt, days: skill.recentDays })
  return { merged, wl }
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


function isJson(args) { return args.json === true || args.json === 'true' }

// 网页表单要能「带着当前值继续改」：这里给可编辑形态（账号一行一个），不是展示形态（用「、」拼一行）
function rawOf(spec, value) {
  if (value == null || (Array.isArray(value) && !value.length)) return ''
  if (spec.type === 'accounts') return value.map((a) => a.name + ' / ' + a.aavid).join('\n')
  if (spec.type === 'liveAccounts') {
    return value.map((a) => a.name + ' / ' + a.aavid + ' / ' + (a.placement === 'square' ? '乘方' : '全域') + ' / ' + (a.awemes || []).join(',')).join('\n')
  }
  if (spec.type === 'list') return value.join(',')
  if (spec.type === 'bool') return value === true
  return String(value)
}

function optionsOf(spec) {
  if (spec.type === 'enum') return Object.keys(spec.options || {}).map((k) => ({ key: k, label: spec.options[k] }))
  if (spec.type === 'bool') return [{ key: 'yes', label: '要' }, { key: 'no', label: '不要' }]
  if (spec.type === 'accounts') return null
  if (spec.type === 'liveAccounts') return null
  return null
}

function questionOf(kind, row) {
  const spec = row.spec
  return {
    skill: kind,
    skillTitle: SKILL_TITLE[kind],
    key: spec.key,
    label: spec.label,
    ask: spec.ask || ('「' + spec.label + '」填什么？'),
    type: spec.type,
    required: !!spec.required,
    options: optionsOf(spec),
    current: fieldText(kind, spec.key, row.value),
    default: spec.default === undefined ? null : spec.default,
    command: 'node bootstrap.mjs guide set ' + kind + '.' + spec.key + ' <值>',
  }
}

function unboundInstances(state, kinds) {
  const reg = readRegistry()
  const out = []
  for (const kind of kinds) {
    const ledger = readLedger(kind)
    for (const it of reg.items) {
      if (it.kind !== kind) continue
      if (ledger.items.some((x) => x.instanceId === it.id)) continue
      out.push({
        id: it.id,
        kind,
        name: it.name,
        port: it.port,
        command: kind === 'cf'
          ? 'node bootstrap.mjs guide bind ' + it.id + ' --aavid <账户ID> --name <账户名>'
          : 'node bootstrap.mjs guide bind ' + it.id + ' --nickname <抖音号名称>（ID 可选：--aweme-id <ID>）',
      })
    }
  }
  return out
}

export function buildNext(state) {
  const kinds = SKILL_KEYS.filter((k) => (state.enabled || {})[k])
  const base = { schema: 1, step: state.step, stepTitle: stepTitle(state.step), action: null, mode: state.mode || null }
  if (!state.env || !state.env.node) {
    return Object.assign(base, {
      step: 0, stepTitle: stepTitle(0), action: 'env',
      prompt: '先做环境自检：检查 Node、找 Chrome、建数据目录和三张表模板。',
      command: 'node bootstrap.mjs guide',
    })
  }
  if (!state.mode && state.step <= 1) {
    return Object.assign(base, {
      step: 1, stepTitle: '选配置方式', action: 'mode',
      prompt: '这次你想怎么填配置？两种方式写的是同一份配置（同一批文件、同一段校验），随时能换。',
      options: [
        { key: 'chat', label: '对话式（推荐）：我把问题一次弹窗问完，你点选/填，剩下的我跑' },
        { key: 'web', label: '网页式：给你一个本机地址，你在页面上填表、拖素材库、点安装' },
      ],
      command: 'node bootstrap.mjs guide mode <chat|web>',
    })
  }
  if (state.mode === 'web' && state.step >= 1 && state.step <= 3) {
    const port = Number(process.env.QCV2_PORT || 9470)
    return Object.assign(base, {
      action: 'web',
      url: 'http://127.0.0.1:' + port + '/setup',
      prompt: '网页式配置：把地址发给用户自己填（选产品线、填参数、拖素材库、点安装）。装完回来 guide next 接着走绑定；不要在对话里重复问参数。',
      command: 'node bootstrap.mjs panel --no-open',
      thenCommand: 'node bootstrap.mjs guide next --json',
    })
  }
  if (!kinds.length) {
    return Object.assign(base, {
      step: 1, stepTitle: stepTitle(1), action: 'product',
      prompt: '这次要用哪条产品线？',
      options: [
        { key: 'cf', label: '乘方·推商品（复制在投计划补量）' },
        { key: 'live', label: '直播巡航（盯盘掉线自动控量）' },
        { key: 'both', label: '两个都要' },
      ],
      command: 'node bootstrap.mjs guide answer product <cf|live|both>',
    })
  }
  const pending = []
  for (const kind of kinds) {
    const p = progress(kind)
    for (const row of p.rows) {
      if (row.answered && (!row.spec.required || row.done)) continue
      pending.push(Object.assign(questionOf(kind, row), { answered: p.answeredCount, total: p.total }))
    }
  }
  if (pending.length) {
    return Object.assign(base, {
      step: 2, stepTitle: stepTitle(2), action: 'config',
      question: pending[0],
      questions: pending,
      progress: { remaining: pending.length },
      prompt: '还剩 ' + pending.length + ' 项配置：一次弹窗全部问完，然后跑一次 guide apply 统一写入（中间不要一项一次授权）。',
      command: 'node bootstrap.mjs guide apply --file <数据目录>/answers.json',
    })
  }
  const notBuilt = kinds.filter((k) => !state.lines[k].builtDone)
  if (notBuilt.length) {
    return Object.assign(base, {
      step: 3, stepTitle: stepTitle(3), action: 'build',
      kinds: notBuilt,
      prompt: '配置答完了，建浏览器实例（每个账户一个乘方实例 / 每个抖音号一个巡航实例）。',
      command: 'node bootstrap.mjs guide build',
    })
  }
  const unbound = unboundInstances(state, kinds)
  if (unbound.length) {
    return Object.assign(base, {
      step: 4, stepTitle: stepTitle(4), action: 'bind',
      instances: unbound,
      prompt: '还有 ' + unbound.length + ' 个实例没绑账户：先 launch 拉起浏览器，让用户扫码，再从地址栏读账户 ID 绑定。',
      command: unbound[0].command,
    })
  }
  if (kinds.indexOf('cf') >= 0 && readDatabase().rows.length === 0 && !(state.flags && state.flags.dataSkipped)) {
    const cf = readSkill('cf')
    const all = String(cf.materialMode || 'white') === 'all'
    return Object.assign(base, {
      step: 5, stepTitle: stepTitle(5), action: 'data', optional: true,
      prompt: all
        ? '素材数据库还是空的。现在可以发平台导出的素材 xlsx（素材ID / 素材创建时间 / 素材视频名称 / 综合营销ROI / 整体消耗），也能先跳过——以后随时 guide data 补。'
        : '乘方按白名单加素材，素材数据库还是空的：让用户把平台导出的素材 xlsx 发过来（素材ID / 素材创建时间 / 素材视频名称 / 综合营销ROI / 整体消耗）；没有就选「先全选素材」。',
      file: tablePaths().db,
      skipCommand: 'node bootstrap.mjs guide skip data',
      command: 'node bootstrap.mjs guide data <用户发的 xlsx 路径>',
    })
  }
  return Object.assign(base, {
    step: 5, stepTitle: stepTitle(5), action: 'finish',
    prompt: '都配好了，跑体检收工。',
    command: 'node bootstrap.mjs guide check && node bootstrap.mjs guide finish',
  })
}


async function cmdSkip(args) {
  const what = args._[2] || args._[1]
  if (what !== 'data') throw new Error('现在只支持：node bootstrap.mjs guide skip data')
  let state = requireState()
  state.flags = Object.assign({ dataSkipped: false }, state.flags, { dataSkipped: true })
  saveGuide(state)
  console.log('✔ 先跳过素材数据库（以后随时：node bootstrap.mjs guide data <xlsx>）')
  return state
}

// 一次写入：把弹窗问到的所有答案一起校验、一起落盘（避免一项一次授权）。
// 用法：node bootstrap.mjs guide apply --file <answers.json>
// 文件格式：{"cf":{"materialMode":"all","roiGt":1.5},"live":{"budget":200}}
function readAnswersFile(file) {
  let payload
  try { payload = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (err) { throw new Error('答案文件不是合法 JSON：' + err.message) }
  if (payload && payload.answers && typeof payload.answers === 'object') payload = payload.answers
  return payload && typeof payload === 'object' ? payload : {}
}

// 一批答案一起校验、一起落盘（apply 与 install 共用）
export function applyAnswers(payload) {
  const plans = []
  const errors = []
  for (const kind of SKILL_KEYS) {
    const bag = payload[kind]
    if (!bag || typeof bag !== 'object') continue
    for (const key of Object.keys(bag)) {
      try {
        const spec = (FIELDS[kind] || []).find((f) => f.key === key)
        if (!spec) throw new Error('没有配置项 ' + kind + '.' + key)
        plans.push({ kind, key, value: parseValue(kind, key, bag[key]) })
      } catch (err) { errors.push(kind + '.' + key + '：' + err.message) }
    }
  }
  if (!plans.length && !errors.length) throw new Error('答案文件里没有可写的项（格式：{"cf":{"materialMode":"all"}}）')
  if (errors.length) {
    throw new Error('这些项不合格，整批没写（改完再跑一次）：\n  ' + errors.join('\n  '))
  }
  for (const plan of plans) {
    const saved = readSkill(plan.kind)
    saved.enabled = true
    saved[plan.key] = plan.value
    saved['_' + plan.key] = true
    writeSkill(plan.kind, saved)
  }
  return { plans, written: plans.length }
}

export async function cmdApply(args) {
  const file = args.file || args._[2]
  if (!file) throw new Error('用法：node bootstrap.mjs guide apply --file <answers.json>')
  if (!fs.existsSync(file)) throw new Error('没有这个文件：' + file)
  const payload = readAnswersFile(file)
  const { plans, written } = applyAnswers(payload)
  let state = readGuide()
  if (!state) state = ensureGuide()
  state = advanceAfterConfig(state)
  syncAll()
  console.log('✔ 已一次写入 ' + written + ' 项：' + plans.map((p) => p.kind + '.' + p.key).join('、'))
  for (const kind of SKILL_KEYS) {
    if (!readSkill(kind).enabled) continue
    console.log('')
    console.log('「' + SKILL_TITLE[kind] + '」配置表')
    console.log(sheetText(kind))
  }
  console.log('')
  console.log(renderGuide(state))
  return { state, written: plans.length }
}

export async function cmdNext(args) {
  let state = readGuide()
  if (!state) state = ensureGuide()
  if (!state.env || !state.env.node) state = await envCheck(state)
  const out = buildNext(state)
  if (isJson(args)) { console.log(JSON.stringify(out, null, 2)); return out }
  console.log('[' + out.stepTitle + '] action=' + out.action)
  console.log(out.prompt)
  if (out.question) {
    console.log('  配置项：' + out.question.skill + '.' + out.question.key + '  ' + out.question.label)
    if (out.question.options) console.log('  可选：' + out.question.options.map((o) => o.key + '=' + o.label).join(' / '))
    console.log('  当前：' + out.question.current)
  }
  console.log('  命令：' + out.command)
  return out
}

export function buildOverview(state) {
  const kinds = SKILL_KEYS.filter((k) => (state.enabled || {})[k])
  const skills = kinds.map((kind) => {
    const p = progress(kind)
    return {
      kind,
      title: SKILL_TITLE[kind],
      enabled: true,
      answered: p.answeredCount,
      total: p.total,
      rows: p.rows.map((r) => ({
        key: r.spec.key,
        label: r.spec.label,
        type: r.spec.type,
        ask: r.spec.ask || '',
        value: fieldText(kind, r.spec.key, r.value),
        raw: rawOf(r.spec, r.value),
        answered: r.answered,
        required: !!r.spec.required,
        default: r.spec.default === undefined ? null : r.spec.default,
        options: optionsOf(r.spec),
      })),
    }
  })
  const db = readDatabase()
  return {
    schema: 1,
    step: state.step,
    stepTitle: stepTitle(state.step),
    mode: state.mode || null,
    modeLabel: state.mode ? MODE_LABEL[state.mode] : '',
    product: state.product,
    skills,
    tables: {
      dir: tablePaths().dir,
      databaseRows: db.rows.length,
      databaseFile: tablePaths().db,
      lib: libStatus(),
    },
  }
}

export function cmdOverview(args) {
  let state = readGuide()
  if (!state) state = ensureGuide()
  const out = buildOverview(state)
  if (isJson(args)) { console.log(JSON.stringify(out, null, 2)); return out }
  console.log('[' + out.stepTitle + '] 配置清单（' + tablePaths().dir + '）')
  for (const s of out.skills) {
    console.log('')
    console.log('「' + s.title + '」已答 ' + s.answered + '/' + s.total)
    for (const r of s.rows) console.log('  [' + (r.answered ? '✔' : (r.required ? '·' : ' ')) + '] ' + r.label + '：' + r.value)
  }
  console.log('')
  console.log('三张表：素材数据库 ' + out.tables.databaseRows + ' 行 · 素材库 ' + out.tables.lib.plans + ' 个计划 / ' + out.tables.lib.cards + ' 条素材')
  return out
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