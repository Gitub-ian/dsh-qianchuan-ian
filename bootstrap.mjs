#!/usr/bin/env node
// 千川 v2 · bootstrap（P0）
//
// 职责（首次引导的第 0 / 3 步，零状态可用）：
//   1. 环境自检：Node ≥18、建目录树、写默认 settings.json、探测 Chrome/Edge
//   2. 建实例：按产品线分配端口（乘方 9501+ / 巡航 9401+）、建 profile、写 instances.json
//   3. 生成桌面快捷方式（每个实例一个 + 「启动千川-全部」），桌面不可写时降级到 <数据目录>/shortcuts
//   4. launch：打开某个实例或全部实例（已在听就复用，只把窗口提前）
//
// CLI:
//   node bootstrap.mjs [--cf A,B] [--live 示例小美,示例阿强] [--product cf|live|both]
//                       [--shortcut-dir <目录>] [--no-shortcut] [--browser <chrome.exe>] [--json]
//   node bootstrap.mjs launch <id>
//   node bootstrap.mjs launch --all
//   node bootstrap.mjs guide [status|answer product cf|live|both|answer accounts A,B|answer awemes 示例小美,示例阿强|build|bind <id> ...|reset --all|--cf|--live]

import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  KIND_LABEL,
  KIND_TITLE,
  addInstance,
  applyDataFlag,
  dataPaths,
  desktopDir,
  ensureDirs,
  isPortListening,
  keyFromNickname,
  readJson,
  readRegistry,
  safeKey,
  saveRegistry,
  uniqueKey,
  writeJson,
} from './instances.mjs'
import { cmdShortcutIdList, writeLnk } from './lnk.mjs'
import { DEFAULT_SETTINGS, collectCheck, deepMerge, loadSettings, renderCheck, saveSettings } from './config.mjs'
import {
  answerProduct,
  bindLedger,
  ensureGuide,
  finish,
  markEnv,
  planInstances,
  readGuide,
  readLedger,
  recordBuilt,
  renderGuide,
  resetGuide,
} from './guide.mjs'
import { SKILL_KEYS, SKILL_TITLE, progress, answer, sheetText, readSkill } from './skills.mjs'

export function browserCandidates() {
  const env = process.env
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
  const rels = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']
  const out = []
  for (const rel of rels) {
    for (const root of roots) {
      if (!root) continue
      out.push(path.join(root, ...rel.split('/')))
    }
  }
  return out
}

export function detectBrowser() {
  for (const candidate of browserCandidates()) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch (err) {}
  }
  return ''
}

export function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      let name
      let value
      if (eq > 0) {
        name = a.slice(2, eq)
        value = a.slice(eq + 1)
      } else {
        name = a.slice(2)
        if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
          value = argv[i + 1]
          i += 1
        } else {
          value = true
        }
      }
      if (out[name] === undefined) out[name] = value
      else if (Array.isArray(out[name])) out[name].push(value)
      else out[name] = [out[name], value]
    } else {
      out._.push(a)
    }
  }
  return out
}

export function listOf(value) {
  if (value === undefined || value === null || value === true) return []
  const raw = Array.isArray(value) ? value.join(',') : String(value)
  return raw.split(',').map((s) => s.trim()).filter(Boolean)
}


export function resolveDesktop() {
  return desktopDir()
}

export function createShortcuts(items, opts) {
  const p = dataPaths()
  const nodeExe = opts.nodeExe || process.execPath
  const bootstrapPath = fileURLToPath(import.meta.url)
  const cwd = path.dirname(bootstrapPath)
  const icon = opts.browser ? opts.browser + ',0' : ''
  const systemRoot = process.env.SystemRoot || path.join(process.env.SystemDrive || 'C:', 'Windows')
  const cmdExe = path.join(systemRoot, 'System32', 'cmd.exe')
  const idList = cmdShortcutIdList()
  const dirsToTry = opts.dir ? [opts.dir] : [resolveDesktop(), p.shortcuts]
  const plans = []
  for (const it of items) {
    plans.push({
      id: it.id,
      name: it.shortcut || '启动千川-' + (KIND_LABEL[it.kind] || it.kind) + '-' + (it.name || it.key || it.id) + '.lnk',
      args: '/d /c ""' + nodeExe + '" "' + bootstrapPath + '" launch "' + it.id + '" --data "' + p.data + '""',
      desc: '千川 v2 · ' + (KIND_TITLE[it.kind] || it.kind) + ' ' + it.id,
    })
  }
  plans.push({
    id: 'all',
    name: '启动千川-全部.lnk',
    args: '/d /c ""' + nodeExe + '" "' + bootstrapPath + '" launch --all --data "' + p.data + '""',
    desc: '千川 v2 · 启动全部实例',
  })

  const made = []
  const failed = []
  let pending = plans
  for (const dir of dirsToTry) {
    if (!pending.length) break
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch (err) {
      for (const pl of pending) failed.push({ id: pl.id, dir, error: '目录不可写：' + err.message })
      pending = []
      break
    }
    const batch = pending
    pending = []
    const rows = batch.map((pl) => ({
      pl,
      file: path.join(dir, pl.name),
      args: pl.args,
      desc: pl.desc,
    }))
    for (const row of rows) {
      try {
        writeLnk(row.file, { target: cmdExe, args: row.args, workDir: cwd, desc: row.desc, icon, show: 7, idList })
        made.push({ id: row.pl.id, file: row.file })
      } catch (err) {
        failed.push({ id: row.pl.id, dir, error: String(err && err.message).slice(0, 300) })
        pending.push(row.pl)
      }
    }
  }
  for (const pl of pending) failed.push({ id: pl.id, dir: '', error: '所有候选目录都失败' })
  return { made, failed }
}

export function buildLaunchArgs(item, profile) {
  return [
    '--remote-debugging-port=' + item.port,
    '--remote-allow-origins=*',
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
    'https://qianchuan.jinritemai.com/login',
  ]
}

// 版本号唯一来源是 package.json —— /health 与 launcher.json 都读这里，别再手改（0.1.10 修正）
export const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version } catch (e) { return '0.0.0' }
})()
export const LAUNCHER_DEFAULT_PORT = 9470
const BASH_EOL = String.fromCharCode(10)

export function launcherFile() {
  return path.join(dataPaths().data, 'launcher.json')
}

export function readLauncher() {
  try {
    return JSON.parse(fs.readFileSync(launcherFile(), 'utf8'))
  } catch (err) {
    return null
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function logLine(file, text) {
  try {
    fs.appendFileSync(file, '[' + new Date().toISOString() + '] ' + text + BASH_EOL)
  } catch (err) {}
}

async function fetchText(url, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs || 2000)
  try {
    const res = await fetch(url, { signal: controller.signal })
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

async function fetchJson(url, body, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs || 2000)
  try {
    const res = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await res.text()
    return text ? JSON.parse(text) : {}
  } finally {
    clearTimeout(timer)
  }
}

export async function daemonStatus() {
  const state = readLauncher()
  if (!state || !state.port) return { running: false }
  try {
    const health = await fetchJson('http://127.0.0.1:' + state.port + '/health', undefined, 1200)
    if (health && health.ok) return { running: true, port: Number(state.port), pid: health.pid }
  } catch (err) {}
  return { running: false, stale: true, port: Number(state.port) }
}

export function browserPath(settings) {
  const browser = (settings && settings.paths && settings.paths.browser) || detectBrowser()
  if (!browser) throw new Error('没找到 Chrome / Edge：先安装或用 --browser 指定')
  return browser
}

export function spawnBrowser(item, settings) {
  const browser = browserPath(settings)
  const p = dataPaths()
  const profile = path.join(p.data, item.profile || path.join('profiles', item.id))
  fs.mkdirSync(profile, { recursive: true })
  const args = buildLaunchArgs(item, profile)
  return new Promise((resolve, reject) => {
    const child = spawn(browser, args, { detached: true, stdio: 'ignore' })
    child.once('error', (err) => reject(err))
    child.once('spawn', () => {
      child.unref()
      resolve({ id: item.id, port: Number(item.port), pid: child.pid, browser, profile })
    })
  })
}

async function waitPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isPortListening(port, 300)) return true
    await sleep(300)
  }
  return false
}

// 窗口提前（设计 D7）：实例已经在听时不再重复开浏览器，只把它的标签页/窗口调到最前面。
// 走 DevTools 的 HTTP 端点（GET /json/activate/<targetId>），不需要连 CDP websocket。
export async function activateInstance(item) {
  const port = Number(item.port)
  let list = []
  try {
    list = await fetchJson('http://127.0.0.1:' + port + '/json/list', undefined, 2500)
  } catch (err) {
    return { activated: false, reason: '读不到标签页列表：' + err.message }
  }
  const pages = (Array.isArray(list) ? list : []).filter((p) => p && p.id && p.type === 'page')
  if (!pages.length) return { activated: false, reason: '没有可激活的标签页' }
  const url = (p) => String(p.url || '')
  const pick =
    pages.find((p) => url(p).indexOf('qianchuan.jinritemai.com') >= 0) ||
    pages.find((p) => url(p).indexOf('oceanengine.com') >= 0) ||
    pages[0]
  try {
    await fetchText('http://127.0.0.1:' + port + '/json/activate/' + pick.id, 2500)
  } catch (err) {
    return { activated: false, reason: 'activate 失败：' + err.message, targetId: pick.id }
  }
  return { activated: true, targetId: pick.id, url: url(pick) }
}

async function sweepBubblesOnce(port, label) {
  try {
    const mod = await import('./scripts/bubbles.mjs')
    return await mod.sweepPort(Number(port), label)
  } catch (err) {
    return { error: err.message }
  }
}

export async function launchOne(item, settings) {
  const port = Number(item.port)
  if (await isPortListening(port, 400)) {
    let win = { activated: false, reason: '' }
    try {
      win = await activateInstance(item)
    } catch (err) {
      win = { activated: false, reason: err.message }
    }
    const bubbles = await sweepBubblesOnce(port, item.id)
    return { id: item.id, port, ok: true, listening: true, via: 'existing', activated: !!win.activated, window: win, bubbles }
  }
  const daemon = await daemonStatus()
  if (daemon.running) {
    let res = null
    try {
      res = await fetchJson('http://127.0.0.1:' + daemon.port + '/launch', { ids: [item.id] }, 45000)
    } catch (err) {
      throw new Error('拉起服务没响应（' + err.message + '）：node bootstrap.mjs daemon status 看看')
    }
    const one = res && Array.isArray(res.results) ? res.results[0] : null
    if (!one) throw new Error((res && res.error) || '拉起服务没有返回结果')
    if (one.ok) one.bubbles = await sweepBubblesOnce(one.port || port, item.id)
    return Object.assign({ via: 'daemon' }, one)
  }
  try {
    const spawned = await spawnBrowser(item, settings)
    const up = await waitPort(port, 20000)
    const bubbles = up ? await sweepBubblesOnce(port, item.id) : null
    return Object.assign({ ok: up, ready: up, listening: false, via: 'direct', bubbles }, spawned)
  } catch (err) {
    if (String(err && err.message).toUpperCase().includes('EPERM')) {
      throw new Error(
        '沙箱里不能直接拉起浏览器（EPERM）：先跑一次 node bootstrap.mjs daemon start，' +
          '之后由常驻拉起服务开浏览器，不再需要每次授权'
      )
    }
    throw err
  }
}

export function startupDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
}

export function installAutostart(opts) {
  const p = dataPaths()
  ensureDirs()
  const self = fileURLToPath(import.meta.url)
  const systemRoot = process.env.SystemRoot || 'C:\\Windows'
  const cmdExe = path.join(systemRoot, 'System32', 'cmd.exe')
  const args = '/d /c ""' + process.execPath + '" "' + self + '" serve --data "' + p.data + '""'
  const dir = (opts && opts.dir) || startupDir()
  const file = path.join(dir, '千川v2-拉起服务.lnk')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeLnk(file, {
    target: cmdExe,
    args,
    workDir: path.dirname(self),
    desc: '千川 v2 · 拉起服务（开机自启，免授权开浏览器）',
    icon: process.execPath,
    show: 7,
    idList: cmdShortcutIdList(),
  })
  logLine(path.join(p.logs, 'launcher.log'), 'autostart 已写入 ' + file)
  return { ok: true, file, args }
}

export async function startDaemon(opts) {
  const port = Number((opts && opts.port) || LAUNCHER_DEFAULT_PORT)
  const health = await daemonStatus()
  if (health.running) return { ok: true, already: true, port: health.port, pid: health.pid }
  const p = dataPaths()
  ensureDirs()
  const self = fileURLToPath(import.meta.url)
  const out = fs.openSync(path.join(p.logs, 'launcher.out.log'), 'a')
  try {
    const child = spawn(process.execPath, [self, 'serve', '--port', String(port), '--data', p.data], {
      detached: true,
      stdio: ['ignore', out, out],
    })
    child.on('error', () => {})
    child.unref()
  } catch (err) {
    fs.closeSync(out)
    if (String(err && err.message).toUpperCase().includes('EPERM')) {
      throw new Error('沙箱里不能后台起服务（EPERM）：在正常桌面环境跑 node bootstrap.mjs daemon install 即可')
    }
    throw err
  }
  fs.closeSync(out)
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    const st = await daemonStatus()
    if (st.running) return { ok: true, port: st.port, pid: st.pid }
    await sleep(300)
  }
  return { ok: false, error: '拉起服务没起来，看 logs/launcher.out.log' }
}

export async function stopDaemon() {
  const health = await daemonStatus()
  if (!health.running) return { ok: true, stopped: false }
  try {
    await fetchJson('http://127.0.0.1:' + health.port + '/shutdown', {}, 3000)
  } catch (err) {}
  for (let i = 0; i < 20; i++) {
    const st = await daemonStatus()
    if (!st.running) break
    await sleep(200)
  }
  return { ok: true, stopped: true, port: health.port }
}

export async function serveDaemon(opts) {
  const port = Number((opts && opts.port) || LAUNCHER_DEFAULT_PORT)
  const p = dataPaths()
  ensureDirs()
  const registrySafe = () => {
    try {
      return readRegistry()
    } catch (err) {
      return { items: [] }
    }
  }
  const settingsSafe = () => {
    try {
      return loadSettings()
    } catch (err) {
      return {}
    }
  }

  const server = http.createServer(async (req, res) => {
    const send = (code, value) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    const url = String(req.url || '/')
    if (req.method === 'GET' && url === '/health') {
      return send(200, { ok: true, pid: process.pid, port, version: VERSION, instances: registrySafe().items.length })
    }
    if (req.method === 'POST' && url === '/shutdown') {
      send(200, { ok: true })
      setTimeout(() => process.exit(0), 60)
      return
    }
    if (req.method === 'POST' && url === '/launch') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      let payload = {}
      try {
        payload = raw ? JSON.parse(raw) : {}
      } catch (err) {
        return send(400, { ok: false, error: 'bad-json' })
      }
      const items = registrySafe().items
      const wanted = Array.isArray(payload.ids) ? payload.ids : []
      const picked = payload.all ? items : items.filter((it) => wanted.includes(it.id))
      if (!picked.length) return send(404, { ok: false, error: '没有匹配的实例' })
      const results = []
      for (const item of picked) {
        try {
          if (await isPortListening(Number(item.port), 300)) {
            results.push({ id: item.id, port: Number(item.port), ok: true, listening: true, via: 'daemon' })
            continue
          }
          const spawned = await spawnBrowser(item, settingsSafe())
          const up = await waitPort(Number(item.port), 20000)
          logLine(path.join(p.logs, 'launcher.log'), 'launch ' + item.id + ' pid=' + spawned.pid + ' ready=' + up)
          results.push({ id: item.id, port: Number(item.port), ok: up, ready: up, via: 'daemon', pid: spawned.pid })
        } catch (err) {
          logLine(path.join(p.logs, 'launcher.log'), 'launch ' + item.id + ' 失败：' + err.message)
          results.push({ id: item.id, port: Number(item.port), ok: false, via: 'daemon', error: err.message })
        }
      }
      return send(200, { ok: true, results })
    }
    try {
      const { handleWeb } = await import('./web.mjs')
      if (await handleWeb(req, res, { launchOne, settings: settingsSafe })) return
    } catch (err) {
      try { send(500, { ok: false, error: 'web: ' + err.message }) } catch (e) {}
      return
    }
    send(404, { ok: false, error: 'not-found' })
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  writeJson(launcherFile(), { pid: process.pid, port, version: VERSION, startedAt: new Date().toISOString() })
  logLine(path.join(p.logs, 'launcher.log'), 'daemon 就绪 pid=' + process.pid + ' port=' + port)
  console.log('拉起服务已就绪：http://127.0.0.1:' + port + '（pid ' + process.pid + '）')
  return server
}

function initSettings(browserPath) {
  const p = dataPaths()
  let existing = null
  try {
    existing = readJson(p.settings, null)
  } catch (err) {
    existing = null
  }
  const base = deepMerge(DEFAULT_SETTINGS, existing || {})
  const paths = base.paths || {}
  const next = deepMerge(base, {
    paths: {
      browser: paths.browser || browserPath || '',
      node: paths.node || process.execPath,
      materialDb: paths.materialDb || '',
    },
  })
  const changed = !existing || JSON.stringify(existing) !== JSON.stringify(next)
  if (changed) saveSettings(next)
  return { created: !existing, changed, settings: next }
}

function stubTable(file, value) {
  if (!fs.existsSync(file)) writeJson(file, value)
}

function usage() {
  console.log(
    [
      '千川 v2 · bootstrap',
      '',
      '首次引导（新用户从这里开始）：',
      '  node bootstrap.mjs install --file answers.json  一条命令装完：建目录+三张表+写全部配置+建实例+快捷方式（推荐，少弹授权）',
      '  node bootstrap.mjs guide                        第0步：环境自检 + 建三张表 + 看引导进度',
      '  node bootstrap.mjs guide mode chat|web             第1步：先选配置方式（对话式 / 网页式，写的是同一份配置）',
      '  node bootstrap.mjs guide answer product cf|live|both   第1步：选产品线',
      '  node bootstrap.mjs guide set cf.accounts 示例账户/1000000000000001   第2步：一张表，一条一条答',
      '  node bootstrap.mjs guide build [--no-shortcut]  第3步：按配置建实例',
      '  node bootstrap.mjs guide bind <id> --aavid <账户ID> --name <账户名>     第4步：扫码后绑乘方',
      '  node bootstrap.mjs guide bind <id> --nickname <抖音号名称> [--aweme-id <ID>]  第4步：扫码后绑巡航',
      '  node bootstrap.mjs guide check                  第5步：体检（顺手算白名单）',
      '  node bootstrap.mjs guide finish                 收工卡：以后怎么说就能用',
      '  node bootstrap.mjs guide data <导出.xlsx>        素材数据丢给它，自动并库并重建白名单',
      '  node bootstrap.mjs guide reset --all|--cf|--live',
      '',
      '三张表（插件自建，用户不用管路径）：',
      '  node bootstrap.mjs tables status|init          素材库 / 素材数据库 / 白名单',
      '  node bootstrap.mjs tables data <xlsx>          导入素材数据（按素材ID去重）',
      '  node bootstrap.mjs tables wl                   重建白名单',
      '',
      '网页配置页（推荐给新用户：表单填完点一次「安装」）：',
      '  node bootstrap.mjs panel [--port 9470] [--no-open]   拉起服务并打开 http://127.0.0.1:9470/setup',
      '',
      '直接建实例（跳过引导，调试用，需 --force）：',
      '  node bootstrap.mjs --cf A,B --live 示例小美,示例阿强 --force',
      '',
      '选项：',
      '  --cf A,B          乘方实例，逗号分隔（一个账户一个实例）',
      '  --live 昵称1,昵称2  巡航实例，逗号分隔（一个抖音号一个实例）',
      '  --product cf|live|both  只建某类（默认 both）',
      '  --shortcut-dir <目录>    指定快捷方式目录（默认桌面）',
      '  --no-shortcut            不建快捷方式',
      '  --browser <path>         指定 chrome.exe / msedge.exe',
      '  --json                   机器可读输出',
      '  --data <目录>            指定数据目录（默认：工作区里的 .qianchuan-cruise-v2，沙箱直接可写、不用授权）',
      '',
      '启动实例：',
      '  node bootstrap.mjs launch <id>              已在听时只把窗口提前',
      '  node bootstrap.mjs launch --all',
      '',
      '乘方复制（aavid 自动从实例绑定的账户补上）：',
      '  node scripts/copy.mjs <id> search <计划ID>',
      '  node scripts/copy.mjs <id> confirm <计划ID>',
      '  node scripts/copy.mjs <id> delete <计划ID>',
      '  node scripts/copy.mjs <id> all <params.json>',
      '  node scripts/copy.mjs <id> verify <计划ID>     --no-launch 跳过自动拉起',
      '',
      '常驻拉起服务（用户不在电脑前也能开浏览器）：',
      '  node bootstrap.mjs daemon status',
      '  node bootstrap.mjs daemon start        # 后台常驻，监听 127.0.0.1:9470',
      '  node bootstrap.mjs daemon stop',
      '  node bootstrap.mjs daemon install      # 写开机自启，一次授权长期有效',
      '  node bootstrap.mjs serve --port 9470   # 前台运行（daemon start 内部用）',
    ].join(String.fromCharCode(10))
  )
}

async function cmdRun(args) {
  const json = args.json === true || args.json === 'true'
  const lines = []
  const say = (text) => {
    lines.push(text)
    if (!json) console.log(text)
  }
  const result = {
    ok: true,
    dataDir: '',
    node: process.version,
    browser: '',
    createdSettings: false,
    instances: [],
    shortcuts: [],
    warnings: [],
  }

  const major = Number(String(process.versions.node).split('.')[0])
  if (major < 18) {
    result.ok = false
    result.error = 'node-too-old'
    say('✘ Node ' + process.versions.node + ' 太旧：需要 ≥18')
    if (json) console.log(JSON.stringify(result, null, 2))
    process.exitCode = 1
    return result
  }

  const p = ensureDirs()
  result.dataDir = p.data
  say('千川 v2 · bootstrap')
  say('数据目录：' + p.data)

  let settingsRaw = {}
  try {
    settingsRaw = readJson(p.settings, {}) || {}
  } catch (err) {
    say('⚠ 现有 settings.json 解析失败，先保留原文件不动：' + err.message)
    result.warnings.push('settings-parse')
    settingsRaw = {}
  }
  const override = args.browser && args.browser !== true ? String(args.browser) : ''
  const remembered = settingsRaw.paths && settingsRaw.paths.browser ? settingsRaw.paths.browser : ''
  const browser = override || remembered || detectBrowser()
  if (!browser || !fs.existsSync(browser)) {
    result.ok = false
    result.error = 'no-browser'
    say('✘ 没找到 Chrome / Edge：请先安装 Chrome，或用 --browser <chrome.exe 路径> 指定')
    if (json) console.log(JSON.stringify(result, null, 2))
    process.exitCode = 1
    return result
  }
  result.browser = browser
  say('浏览器：' + browser)

  let settingsInfo = null
  try {
    settingsInfo = initSettings(browser)
    result.createdSettings = settingsInfo.created
    say('配置：settings.json ' + (settingsInfo.created ? '已创建（默认值）' : '已存在（只补缺省项，不改用户值）'))
  } catch (err) {
    result.warnings.push('settings-save')
    say('⚠ settings.json 未写入：' + err.message)
  }

  stubTable(p.accounts, { schema: 1, items: [] })
  stubTable(p.targets, { schema: 1, items: [] })

  const reg = readRegistry()
  const product = args.product && args.product !== true ? String(args.product) : 'both'
  const cfKeys = product === 'live' ? [] : listOf(args.cf)
  const liveNames = product === 'cf' ? [] : listOf(args.live)

  const force = args.force === true || args.force === 'true'
  if (!force) {
    const guideState = readGuide()
    if (!guideState) throw new Error('还没走首次引导：先 node bootstrap.mjs guide（调试可加 --force 跳过）')
    if (Number(guideState.step) < 3) throw new Error('引导停在第 ' + guideState.step + ' 步：先把参数答完（node bootstrap.mjs guide status）')
    const planned = new Set(planInstances(guideState).map((p) => p.kind + '-' + p.key))
    const wanted = cfKeys.map((raw) => 'cf-' + safeKey(raw)).concat(liveNames.map((nick) => 'live-' + keyFromNickname(nick)))
    const stray = wanted.filter((id) => !planned.has(id) && !reg.items.some((it) => it.id === id))
    if (stray.length) throw new Error('这些实例不在引导清单里：' + stray.join(' / ') + '（先用 guide set 改配置，或加 --force 强制建）')
  }

  let changed = false
  for (const raw of cfKeys) {
    const key = safeKey(raw)
    if (!key) {
      say('⚠ 跳过空账户名')
      continue
    }
    if (reg.items.some((it) => it.id === 'cf-' + key)) {
      say('· 乘方 ' + key + ' 已存在，跳过')
      continue
    }
    const item = addInstance(reg, { kind: 'cf', key, name: key })
    changed = true
    say('· 新建实例 ' + item.id + '：端口 ' + item.port)
  }
  for (const nick of liveNames) {
    const baseKey = keyFromNickname(nick)
    if (reg.items.some((it) => it.kind === 'live' && (it.name === nick || it.awemeKey === baseKey))) {
      say('· 巡航 ' + nick + ' 已存在，跳过')
      continue
    }
    const key = uniqueKey(reg.items, 'live', baseKey)
    const item = addInstance(reg, { kind: 'live', key, name: nick })
    changed = true
    say('· 新建实例 ' + item.id + '：端口 ' + item.port + '（' + nick + '）')
  }
  if (changed) saveRegistry(reg)

  if (reg.items.length) {
    say('实例：' + reg.items.length + ' 个')
    for (const it of reg.items) say('  · ' + it.id + '  端口 ' + it.port + '  ' + it.profile)
  } else {
    say('实例：0 个（用 --cf A --live 昵称 创建）')
  }
  result.instances = reg.items.map((it) => ({ id: it.id, kind: it.kind, port: it.port, profile: it.profile }))

  const noShortcut = args['no-shortcut'] === true
  if (!noShortcut) {
    const scDir = args['shortcut-dir'] && args['shortcut-dir'] !== true ? String(args['shortcut-dir']) : ''
    const nodeExe = settingsInfo && settingsInfo.settings.paths.node ? settingsInfo.settings.paths.node : process.execPath
    const sc = createShortcuts(reg.items, { browser, dir: scDir, nodeExe })
    result.shortcuts = sc.made
    if (sc.made.length) {
      say('快捷方式：' + sc.made.length + ' 个')
      for (const row of sc.made) say('  · ' + row.file)
    }
    for (const bad of sc.failed) {
      say('⚠ 快捷方式失败 ' + bad.id + '：' + bad.error)
      result.warnings.push('shortcut:' + bad.id)
    }
    if (!sc.made.length) result.warnings.push('no-shortcuts')
  }

  say('下一步：让 agent 逐个实例扫码登录（bootstrap 不自动开浏览器）；配置体检：node config.mjs check')

  if (json) console.log(JSON.stringify(result, null, 2))
  return result
}

async function cmdLaunch(args) {
  const all = args.all === true || args.all === 'true'
  const id = args._[1]
  if (!all && !id) throw new Error('用法：node bootstrap.mjs launch <id> | launch --all')
  const reg = readRegistry()
  const picked = all ? reg.items : reg.items.filter((it) => it.id === id)
  if (!picked.length) throw new Error('没有实例：' + (id || '(全部)'))
  const settings = loadSettings()
  for (const item of picked) {
    try {
      const r = await launchOne(item, settings)
      const tag =
        r.via === 'existing'
          ? r.activated
            ? '已在跑，窗口提前'
            : '已在跑，复用'
          : r.via === 'daemon'
            ? '由拉起服务打开'
            : '本进程直接打开'
      let extra = ''
      if (r.ok) extra = ''
      else if (r.via === 'direct') extra = ' · 未就绪（沙箱拦了浏览器？先 daemon install）'
      else extra = ' · 未就绪（看 logs/launcher.log）'
      console.log('· ' + item.id + '（端口 ' + item.port + '）：' + tag + extra)
    } catch (err) {
      console.log('✘ ' + item.id + '（端口 ' + item.port + '）：' + err.message)
      process.exitCode = 1
    }
  }
}

// 网页配置页：确保拉起服务在跑，然后用默认浏览器打开 /setup
async function cmdPanel(args) {
  const port = Number(args.port || LAUNCHER_DEFAULT_PORT)
  let st = await daemonStatus()
  if (!st.running) {
    const r = await startDaemon({ port })
    if (!r.ok) throw new Error(r.error || '拉起服务没起来')
    st = await daemonStatus()
  }
  const { openPanel, panelUrl } = await import('./web.mjs')
  const realPort = st.port || port
  const url = args['no-open'] ? panelUrl(realPort) : openPanel(realPort)
  console.log('配置页：' + url)
  if (args['no-open']) console.log('（--no-open：没帮你开浏览器，自己粘到地址栏）')
  else console.log('（改完点「安装」；以后加账号、改门槛、开关巡航都在这页）')
  return { url, port: realPort, opened: !args['no-open'] }
}

async function cmdDaemon(args) {
  const action = args._[1] || 'status'
  if (action === 'start') {
    const r = await startDaemon(args)
    if (!r.ok) throw new Error(r.error)
    console.log('拉起服务：' + (r.already ? '已在跑' : '已启动') + ' · http://127.0.0.1:' + r.port + '（pid ' + r.pid + '）')
    return r
  }
  if (action === 'stop') {
    const r = await stopDaemon()
    console.log(r.stopped ? '已停止拉起服务' : '拉起服务本来就没在跑')
    return r
  }
  if (action === 'install') {
    const r = installAutostart(args)
    console.log('已装开机自启：' + r.file)
    console.log('下次开机自动在后台跑拉起服务，launch 不再需要授权')
    return r
  }
  if (action === 'status') {
    const st = await daemonStatus()
    if (st.running) console.log('拉起服务在跑 · http://127.0.0.1:' + st.port + '（pid ' + st.pid + '）')
    else console.log('拉起服务没在跑：launch 会退回本进程直接开浏览器（沙箱里会 EPERM）')
    return st
  }
  throw new Error('用法：node bootstrap.mjs daemon start|stop|status|install')
}

function guideLegacySettings() {
  try {
    return readJson(dataPaths().settings, null) || {}
  } catch (err) {
    return {}
  }
}

async function runEnvCheck(state) {
  const major = Number(String(process.versions.node).split('.')[0])
  if (major < 18) throw new Error('Node ' + process.versions.node + ' 太旧：需要 ≥18')
  const p = ensureDirs()
  let settingsRaw = {}
  try {
    settingsRaw = readJson(p.settings, {}) || {}
  } catch (err) {
    settingsRaw = {}
  }
  const remembered = settingsRaw.paths && settingsRaw.paths.browser ? settingsRaw.paths.browser : ''
  const browser = remembered || detectBrowser()
  if (!browser || !fs.existsSync(browser)) {
    throw new Error('没找到 Chrome / Edge：请先安装 Chrome，或用 --browser <chrome.exe 路径> 指定')
  }
  initSettings(browser)
  const next = markEnv(state, { node: process.version, browser })
  console.log('✔ 环境自检：Node ' + process.version + ' · 浏览器 ' + browser + ' · 目录树与默认配置就绪')
  return next
}

async function cmdGuide(args) {
  const { cmdGuide: run } = await import('./guide-cli.mjs')
  return run(args)
}

async function main() {
  const argv = process.argv.slice(2)
  applyDataFlag(argv)
  const args = parseArgs(argv)
  const cmd = args._[0] || 'run'
  if (cmd === 'run' || cmd === 'init' || cmd === 'setup') return cmdRun(args)
  if (cmd === 'launch') return cmdLaunch(args)
  if (cmd === 'serve') return serveDaemon(args)
  if (cmd === 'daemon') return cmdDaemon(args)
  if (cmd === 'panel') return cmdPanel(args)
  if (cmd === 'install') {
    const { cmdInstall } = await import('./guide-cli.mjs')
    return cmdInstall(args)
  }
  if (cmd === 'guide') return cmdGuide(args)
  if (cmd === 'tables') {
    const { cmdTables } = await import('./guide-cli.mjs')
    return cmdTables(args)
  }
  if (cmd === 'help') return usage()
  console.error('未知命令：' + cmd)
  usage()
  process.exitCode = 1
}

function directRun() {
  const arg = process.argv[1]
  if (!arg) return false
  try {
    const self = fileURLToPath(import.meta.url)
    return path.resolve(arg) === path.resolve(self)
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