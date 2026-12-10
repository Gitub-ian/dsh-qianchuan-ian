// 本地配置页（http://127.0.0.1:9470/setup）：把「配置引导 / 三张表 / 实例」搬进浏览器。
// 只监听 127.0.0.1，只服务本机；不 import bootstrap.mjs（避免循环依赖），launch 由 ctx 注入。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { dataPaths, readRegistry, isPortListening } from './instances.mjs'
import { readGuide, ensureGuide, answerMode, answerProduct, saveGuide, stepTitle, advanceAfterConfig } from './guide.mjs'
import { readSkill } from './skills.mjs'
import { spawn } from 'node:child_process'
import {
  buildNext,
  buildOverview,
  envCheck,
  applyAnswers,
  installFromPayload,
  importDataFile,
  bindInstance,
} from './guide-cli.mjs'
import { buildWhitelist, tablePaths, ensureTables } from './tables.mjs'
import { collectCheck, renderCheck, loadSettings } from './config.mjs'
import { syncAll } from './bridge.mjs'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const SETUP_DIR = path.join(ROOT, 'assets', 'setup')
const RUNSTATE = path.join(ROOT, 'assets', 'live-control', 'scripts', 'runstate.mjs')
const MAX_BODY = 40 * 1024 * 1024
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version } catch (err) { return '' }
})()

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.png': 'image/png',
}

async function runState() {
  return import(pathToFileURL(RUNSTATE).href)
}

function sendJson(res, code, value) {
  const body = JSON.stringify(value)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

function sendFile(res, file) {
  let stat
  try { stat = fs.statSync(file) } catch (err) { return sendJson(res, 404, { ok: false, error: '没有这个文件：' + path.basename(file) }) }
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream'
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'cache-control': 'no-store' })
  fs.createReadStream(file).pipe(res)
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) { reject(new Error('数据太大（上限 ' + Math.round(limit / 1024 / 1024) + 'MB）')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function jsonBody(req) {
  const buf = await readBody(req, MAX_BODY)
  if (!buf.length) return {}
  const text = buf.toString('utf8')
  try { return JSON.parse(text) } catch (err) { throw new Error('请求体不是合法 JSON') }
}

function originOk(req) {
  const origin = String(req.headers.origin || '')
  if (!origin) return true
  try {
    const host = new URL(origin).hostname
    return host === '127.0.0.1' || host === 'localhost'
  } catch (err) { return false }
}

function captureLog(fn) {
  const log = []
  const orig = console.log
  console.log = (...args) => { log.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')) }
  const restore = () => { console.log = orig }
  return Promise.resolve()
    .then(fn)
    .then((value) => { restore(); return { value, log } })
    .catch((err) => { restore(); throw err })
}

async function statePayload(ctx) {
  ensureTables()
  let state = readGuide() || ensureGuide()
  const reg = readRegistry()
  const items = []
  for (const it of reg.items) {
    let listening = false
    try { listening = await isPortListening(Number(it.port), 120) } catch (err) { listening = false }
    items.push({ id: it.id, kind: it.kind, name: it.name, port: Number(it.port), listening })
  }
  const rs = await runState()
  const st = rs.readState(dataPaths().data)
  return {
    ok: true,
    version: VERSION,
    dataDir: dataPaths().data,
    step: state.step,
    stepTitle: stepTitle(state.step),
    mode: state.mode || '',
    modeLabel: state.mode === 'web' ? '网页式' : state.mode === 'chat' ? '对话式' : '未选',
    product: state.product || '',
    next: buildNext(state),
    overview: buildOverview(state),
    instances: items,
    runstate: { mode: st.mode, path: rs.statePath(dataPaths().data) },
    listening: true,
  }
}

export async function handleWeb(req, res, ctx) {
  const url = new URL(String(req.url || '/'), 'http://127.0.0.1')
  const pathname = url.pathname
  const isGet = req.method === 'GET' || req.method === 'HEAD'
  const isPost = req.method === 'POST'

  // —— 静态页 ——
  if (isGet && pathname === '/') {
    res.writeHead(302, { location: '/setup' })
    return res.end(), true
  }
  if (isGet && (pathname === '/setup' || pathname === '/setup/')) return sendFile(res, path.join(SETUP_DIR, 'panel.html')), true
  if (isGet && pathname === '/setup/panel.css') return sendFile(res, path.join(SETUP_DIR, 'panel.css')), true
  if (isGet && pathname === '/setup/panel.js') return sendFile(res, path.join(SETUP_DIR, 'panel.js')), true

  if (!pathname.startsWith('/api/')) return false
  if (!isGet && !isPost) return sendJson(res, 405, { ok: false, error: '只支持 GET / POST' }), true
  if (isPost && !originOk(req)) return sendJson(res, 403, { ok: false, error: '只接受本机页面的请求' }), true

  try {
    if (isGet && pathname === '/api/state') return sendJson(res, 200, await statePayload(ctx)), true

    if (isPost && pathname === '/api/env') {
      let state = readGuide() || ensureGuide()
      state = await envCheck(state)
      ensureTables()
      syncAll()
      return sendJson(res, 200, { ok: true, env: state.env, dataDir: dataPaths().data }), true
    }

    if (isPost && pathname === '/api/product') {
      const body = await jsonBody(req)
      const product = String(body.product || '').trim()
      if (['cf', 'live', 'both'].indexOf(product) < 0) throw new Error('产品线只认 cf / live / both')
      let state = readGuide() || ensureGuide()
      state = answerProduct(state, product)
      saveGuide(state)
      return sendJson(res, 200, { ok: true, product: state.product }), true
    }

    if (isPost && pathname === '/api/mode') {
      const body = await jsonBody(req)
      let state = readGuide() || ensureGuide()
      state = answerMode(state, String(body.mode || '').trim())
      syncAll()
      return sendJson(res, 200, { ok: true, mode: state.mode, modeLabel: state.mode === 'web' ? '网页式' : '对话式' }), true
    }

    if (isPost && pathname === '/api/bind') {
      const body = await jsonBody(req)
      const id = String(body.id || '').trim()
      if (!id) throw new Error('要绑哪个实例？给 id')
      const out = bindInstance(id, { aavid: body.aavid, name: body.name, awemeId: body.awemeId, nickname: body.nickname })
      return sendJson(res, 200, { ok: true, id: out.item.id, kind: out.item.kind, label: out.label, missing: out.missing }), true
    }

    if (isPost && pathname === '/api/apply') {
      const body = await jsonBody(req)
      const answers = body.answers && typeof body.answers === 'object' ? body.answers : body
      if (!answers || typeof answers !== 'object' || !Object.keys(answers).length) throw new Error('没有要写的配置')
      const out = applyAnswers(answers)
      let state = readGuide() || ensureGuide()
      state = advanceAfterConfig(state)
      saveGuide(state)
      syncAll()
      return sendJson(res, 200, { ok: true, written: out.written }), true
    }

    if (isPost && pathname === '/api/install') {
      const body = await jsonBody(req)
      const answers = body.answers && typeof body.answers === 'object' ? body.answers : {}
      const payload = Object.assign({}, answers, body.product ? { product: body.product } : {})
      const run = await captureLog(() => installFromPayload(payload, { product: body.product, skipShortcut: body.skipShortcut === true }))
      return sendJson(res, 200, {
        ok: true,
        written: run.value.written,
        created: run.value.created,
        product: run.value.product,
        log: run.log,
      }), true
    }

    if (isPost && pathname === '/api/import') {
      const name = path.basename(String(url.searchParams.get('name') || 'import.xlsx')).replace(/[\\/:*?"<>|]/g, '_')
      if (!/\.xlsx$/i.test(name)) throw new Error('只认 .xlsx')
      const buf = await readBody(req, MAX_BODY)
      if (!buf.length) throw new Error('没收到文件内容')
      const dir = path.join(dataPaths().data, 'imports')
      fs.mkdirSync(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const file = path.join(dir, stamp + '-' + name)
      fs.writeFileSync(file, buf)
      const out = importDataFile(file)
      const wl = out.wl && out.wl.ok ? { ok: true, stat: out.wl.stat } : { ok: false, reason: out.wl ? out.wl.reason : '' }
      return sendJson(res, 200, { ok: true, file, merged: out.merged, wl }), true
    }

    if (isPost && pathname === '/api/whitelist') {
      const skill = readSkill('cf')
      const out = buildWhitelist({ roi: skill.roiGt, days: skill.recentDays })
      if (!out.ok) throw new Error(out.reason)
      return sendJson(res, 200, { ok: true, stat: out.stat, roiGt: out.roiGt, jsonFile: out.jsonFile, xlsx: out.xlsx }), true
    }

    if (isPost && pathname === '/api/check') {
      const result = await collectCheck()
      return sendJson(res, 200, { ok: true, text: renderCheck(result) }), true
    }

    if (isPost && pathname === '/api/skipdata') {
      let state = readGuide() || ensureGuide()
      state.flags = Object.assign({ dataSkipped: false }, state.flags, { dataSkipped: true })
      saveGuide(state)
      return sendJson(res, 200, { ok: true }), true
    }

    if (isPost && pathname === '/api/runstate') {
      const body = await jsonBody(req)
      const mode = String(body.mode || '').trim()
      const rs = await runState()
      if (!rs.MODES[mode]) throw new Error('总开关只认 running / paused / scheduled')
      rs.writeState(dataPaths().data, mode, { by: 'panel' })
      const note = mode === 'paused' ? '已暂停：看门狗/盯盘自检即退出，不会反复拉起' : '已开启：下一轮盯盘会照常跑'
      return sendJson(res, 200, { ok: true, mode, note }), true
    }

    if (isPost && pathname === '/api/launch') {
      const body = await jsonBody(req)
      const id = String(body.id || '').trim()
      if (!id) throw new Error('给个实例 id')
      const item = readRegistry().items.find((it) => it.id === id)
      if (!item) throw new Error('没有实例 ' + id)
      const launch = ctx && typeof ctx.launchOne === 'function' ? ctx.launchOne : null
      if (!launch) throw new Error('拉起能力没挂上（要用 serveDaemon 起的服务）')
      const settings = ctx.settings ? ctx.settings() : loadSettings()
      const out = await launch(item, settings)
      return sendJson(res, 200, { ok: true, id, port: out.port, listening: !!out.listening, ready: !!out.ready }), true
    }

    if (isGet && pathname === '/api/file') {
      const which = String(url.searchParams.get('which') || '')
      const p = tablePaths()
      const map = { db: p.db, wl: p.wl, lib: p.lib, overview: dataPaths().overview }
      const file = map[which]
      if (!file) throw new Error('which 只认 db / wl / lib / overview')
      return sendFile(res, file), true
    }

    return sendJson(res, 404, { ok: false, error: '没有这个接口：' + pathname }), true
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message }), true
  }
}

export function panelUrl(port) {
  return 'http://127.0.0.1:' + Number(port || 9470) + '/setup'
}

// 用默认浏览器打开配置页（本机 Windows：cmd /c start）
export function openPanel(port) {
  const url = panelUrl(port)
  try {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true, windowsHide: true }).unref()
  } catch (err) { /* 打不开就让用户自己点链接 */ }
  return url
}
