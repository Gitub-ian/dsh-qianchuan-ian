#!/usr/bin/env node
// 千川 v2 · 实例注册表 / 端口分配 / 实例锁（P0）
//
// 数据目录解析顺序：--data <路径> > QCV2_DATA 环境变量 > 当前目录下的 .qianchuan-cruise-v2 > ~/.qianchuan-cruise-v2。
// 默认落在「当前工作目录」（即 DSH 会话工作区）里，沙箱可直接写，不需要每次授权；快捷方式/服务会带上 --data 固定住。
// 端口：乘方 9501+，巡航 9401+，按创建顺序取各自区间的最小空闲端口；写进注册表后不再变化，删实例才回收。
// 注册表：instances.json（schema 1）。
// 实例锁：locks/<id>.lock，内容 { id, pid, createdAt, expiresAt, note }。
//
// CLI:
//   node instances.mjs list
//   node instances.mjs add --kind cf --key A [--name 账户别名]
//   node instances.mjs add --kind live --key w1 --name 示例小美
//   node instances.mjs remove cf-A --yes

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'
import { fileURLToPath } from 'node:url'

export const SCHEMA = 1
export const PORT_BASE = { cf: 9501, live: 9401 }
export const KIND_LABEL = { cf: '复制', live: '巡航' }
export const KIND_TITLE = { cf: '乘方', live: '直播巡航' }
export const EOL = os.EOL
export const LOCK_TTL_MS = 30 * 60 * 1000
const BACKSLASH = String.fromCharCode(92)

export function workspaceDataDir() {
  return path.join(process.cwd(), '.qianchuan-cruise-v2')
}

// 把 --data <路径> 从命令行里摘出来（摘完就不参与后续参数解析），并落到 QCV2_DATA。
export function applyDataFlag(argv) {
  const list = Array.isArray(argv) ? argv : []
  for (let i = 0; i < list.length; i += 1) {
    const a = String(list[i])
    if (a === '--data') {
      const v = list[i + 1]
      list.splice(i, 2)
      if (v && String(v).trim()) process.env.QCV2_DATA = String(v).trim()
      return process.env.QCV2_DATA || ''
    }
    if (a.indexOf('--data=') === 0) {
      const v = a.slice('--data='.length)
      list.splice(i, 1)
      if (String(v).trim()) process.env.QCV2_DATA = String(v).trim()
      return process.env.QCV2_DATA || ''
    }
  }
  return ''
}

export function dataDir() {
  const custom = process.env.QCV2_DATA
  if (custom && String(custom).trim()) return path.resolve(String(custom).trim())
  const local = workspaceDataDir()
  if (fs.existsSync(local)) return local
  const home = path.join(os.homedir(), '.qianchuan-cruise-v2')
  if (fs.existsSync(home)) return home
  return local
}

export function dataPaths() {
  const d = dataDir()
  return {
    data: d,
    settings: path.join(d, 'settings.json'),
    accounts: path.join(d, 'accounts.json'),
    awemes: path.join(d, 'awemes.json'),
    instances: path.join(d, 'instances.json'),
    targets: path.join(d, 'targets.json'),
    notify: path.join(d, 'notify.json'),
    overview: path.join(d, '配置总览.xlsx'),
    templates: path.join(d, 'templates'),
    profiles: path.join(d, 'profiles'),
    locks: path.join(d, 'locks'),
    logs: path.join(d, 'logs'),
    shortcuts: path.join(d, 'shortcuts'),
  }
}

export function ensureDirs() {
  const p = dataPaths()
  for (const dir of [p.data, p.templates, p.profiles, p.locks, p.logs, p.shortcuts]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return p
}

export function readJson(file, fallback) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return fallback
    throw err
  }
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error('JSON 解析失败：' + file + ' · ' + err.message)
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + EOL, 'utf8')
  fs.renameSync(tmp, file)
  return value
}

export function readRegistry() {
  const raw = readJson(dataPaths().instances, null)
  if (raw === null) return { schema: SCHEMA, items: [] }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
    throw new Error('instances.json 结构不对：应为 { "schema": 1, "items": [] }')
  }
  if (Number(raw.schema) !== SCHEMA) {
    throw new Error('instances.json schema=' + raw.schema + '，本程序只支持 ' + SCHEMA)
  }
  return { schema: SCHEMA, items: raw.items }
}

export function saveRegistry(reg) {
  return writeJson(dataPaths().instances, { schema: SCHEMA, items: reg.items })
}

export function nextPort(kind, items) {
  const base = PORT_BASE[kind]
  if (!base) throw new Error('未知实例类型：' + kind + '（只有 cf / live）')
  const used = new Set(items.map((it) => Number(it.port)).filter((n) => Number.isFinite(n)))
  let port = base
  while (used.has(port)) port += 1
  return port
}

const ILLEGAL = ['<', '>', ':', '"', '/', BACKSLASH, '|', '?', '*']

export function safeKey(raw) {
  let s = String(raw == null ? '' : raw).trim()
  for (const ch of ILLEGAL) s = s.split(ch).join('-')
  s = s.split(' ').join('-')
  while (s.startsWith('-')) s = s.slice(1)
  while (s.endsWith('-')) s = s.slice(0, -1)
  return s
}

export function shortHash(text) {
  let h = 5381
  for (const ch of String(text)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0
  return h.toString(36).slice(0, 6)
}

export function keyFromNickname(nickname) {
  const raw = safeKey(nickname).toLowerCase()
  let out = ''
  for (const ch of raw) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch
    else if (ch === '-' && out && !out.endsWith('-')) out += '-'
  }
  out = out.replace(/-+$/, '')
  if (!out) out = 'w' + shortHash(nickname)
  return out
}

export function uniqueKey(items, kind, wanted) {
  const taken = new Set(items.filter((it) => it.kind === kind).map((it) => it.key))
  let key = wanted
  let n = 2
  while (taken.has(key)) {
    key = wanted + '-' + n
    n += 1
  }
  return key
}

export function shortcutName(item) {
  const label = KIND_LABEL[item.kind] || item.kind
  const name = item.name || item.accountKey || item.awemeKey || item.id
  return '启动千川-' + label + '-' + name + '.lnk'
}

export function addInstance(reg, opts) {
  const kind = opts.kind
  if (!PORT_BASE[kind]) throw new Error('未知实例类型：' + kind + '（只有 cf / live）')
  const key = String(opts.key == null ? '' : opts.key).trim()
  if (!key) throw new Error('缺少实例 key（账户名 / 抖音号）')
  const id = kind + '-' + key
  if (reg.items.some((it) => it.id === id)) throw new Error('实例 ' + id + ' 已存在')
  const port = nextPort(kind, reg.items)
  const name = String(opts.name || key).trim()
  const item = {
    id,
    kind,
    key,
    port,
    profile: path.posix.join('profiles', id),
    shortcut: '启动千川-' + KIND_LABEL[kind] + '-' + name + '.lnk',
    name,
    createdAt: new Date().toISOString(),
  }
  if (kind === 'cf') item.accountKey = key
  else item.awemeKey = key
  reg.items.push(item)
  fs.mkdirSync(path.join(dataPaths().profiles, id), { recursive: true })
  return item
}

export function desktopDir() {
  const home = os.homedir()
  const candidates = []
  if (process.env.OneDrive) candidates.push(path.join(process.env.OneDrive, 'Desktop'))
  if (process.env.OneDriveCommercial) candidates.push(path.join(process.env.OneDriveCommercial, 'Desktop'))
  candidates.push(path.join(home, 'Desktop'))
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c
    } catch (err) {}
  }
  return candidates[candidates.length - 1]
}

export function removeInstance(reg, id) {
  const idx = reg.items.findIndex((it) => it.id === id)
  if (idx < 0) throw new Error('没有实例 ' + id)
  const item = reg.items[idx]
  const p = dataPaths()
  const profile = path.join(p.data, item.profile || path.join('profiles', id))
  const notes = []
  try {
    fs.rmSync(profile, { recursive: true, force: true })
  } catch (err) {
    notes.push('profile 没删干净（浏览器可能还开着）：' + err.message)
  }
  const lnk = item.shortcut || shortcutName(item)
  for (const dir of [desktopDir(), p.shortcuts]) {
    try {
      fs.rmSync(path.join(dir, lnk), { force: true })
    } catch (err) {}
  }
  try {
    fs.rmSync(lockPath(id), { force: true })
  } catch (err) {}
  reg.items.splice(idx, 1)
  return { item, notes }
}

export function lockPath(id) {
  return path.join(dataPaths().locks, id + '.lock')
}

export function pidAlive(pid) {
  const n = Number(pid)
  if (!Number.isFinite(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

export function lockState(id) {
  const lock = readJson(lockPath(id), null)
  if (!lock) return { held: false }
  const expires = Number(lock.expiresAt)
  const fresh = Number.isFinite(expires) ? Date.now() < expires : true
  const alive = pidAlive(lock.pid)
  if (fresh && alive) return { held: true, lock }
  return { held: false, stale: lock }
}

function sleepSync(ms) {
  const buf = new SharedArrayBuffer(4)
  Atomics.wait(new Int32Array(buf), 0, 0, ms)
}

export function acquireLock(id, opts) {
  const ttlMs = (opts && opts.ttlMs) || LOCK_TTL_MS
  const wait = !opts || opts.wait !== false
  for (;;) {
    const st = lockState(id)
    if (!st.held) {
      const now = Date.now()
      const lock = {
        id,
        pid: process.pid,
        createdAt: new Date(now).toISOString(),
        expiresAt: now + ttlMs,
        note: (opts && opts.note) || '',
      }
      writeJson(lockPath(id), lock)
      return lock
    }
    const msg = '实例 ' + id + ' 忙（pid ' + st.lock.pid + '，到期 ' + st.lock.expiresAt + '）'
    if (!wait) {
      const err = new Error(msg)
      err.code = 'EBUSY'
      throw err
    }
    sleepSync(2000)
  }
}

export function releaseLock(id) {
  const lock = readJson(lockPath(id), null)
  if (!lock) return false
  if (Number(lock.pid) !== process.pid) return false
  fs.rmSync(lockPath(id), { force: true })
  return true
}

export function isPortListening(port, timeoutMs) {
  const ms = timeoutMs || 400
  return new Promise((resolve) => {
    let done = false
    const socket = net.connect({ host: '127.0.0.1', port: Number(port) })
    const finish = (value) => {
      if (done) return
      done = true
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(ms)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

export function displayWidth(text) {
  let w = 0
  for (const ch of String(text)) {
    const code = ch.codePointAt(0)
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1f64f) ||
      (code >= 0x1f900 && code <= 0x1f9ff)
    w += wide ? 2 : 1
  }
  return w
}

export function pad(text, width) {
  const s = String(text)
  const diff = width - displayWidth(s)
  return diff > 0 ? s + ' '.repeat(diff) : s + ' '
}

function parseArgs(argv) {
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

function cmdList() {
  const reg = readRegistry()
  if (!reg.items.length) {
    console.log('还没有实例。先建：node bootstrap.mjs --cf A --live 示例小美')
    return
  }
  console.log(pad('ID', 16) + pad('类型', 10) + pad('端口', 8) + pad('profile', 22) + '快捷方式')
  for (const it of reg.items) {
    console.log(
      pad(it.id, 16) +
        pad(KIND_TITLE[it.kind] || it.kind, 10) +
        pad(String(it.port), 8) +
        pad(it.profile, 22) +
        (it.shortcut || '')
    )
  }
}

function cmdAdd(args) {
  const kind = args.kind && args.kind !== true ? String(args.kind) : 'cf'
  const rawKey = args.key && args.key !== true ? String(args.key) : (args.name && args.name !== true ? String(args.name) : '')
  if (!rawKey) throw new Error('缺少 --key（乘方用账户名，巡航用抖音号）')
  const key = kind === 'live' ? keyFromNickname(rawKey) : safeKey(rawKey)
  if (!key) throw new Error('key 归一化后为空：' + rawKey)
  const reg = readRegistry()
  const name = args.name && args.name !== true ? String(args.name) : key
  const item = addInstance(reg, { kind, key, name })
  saveRegistry(reg)
  console.log(JSON.stringify(item, null, 2))
}

function cmdRemove(args) {
  const id = args._[1]
  if (!id) throw new Error('用法：node instances.mjs remove <id> --yes')
  if (args.yes !== true) throw new Error('删实例会直接删 profile（不备份），确认请加 --yes')
  const reg = readRegistry()
  const out = removeInstance(reg, id)
  saveRegistry(reg)
  for (const note of out.notes) console.log('⚠ ' + note)
  console.log('已删除 ' + out.item.id + '：端口 ' + out.item.port + ' 已回收，profile 已删')
}

async function main() {
  const argv = process.argv.slice(2)
  applyDataFlag(argv)
  const args = parseArgs(argv)
  const cmd = args._[0] || 'list'
  if (cmd === 'list') return cmdList()
  if (cmd === 'add') return cmdAdd(args)
  if (cmd === 'remove') return cmdRemove(args)
  throw new Error('未知命令：' + cmd + '（list / add / remove）')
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