#!/usr/bin/env node
// 千川 v2 · 实例桥：把「实例 id」翻译成旧脚本需要的一切（端口 / 工作目录 / 账户 aavid）。
// 旧脚本只认环境变量与 argv 位置（QC_CDP_PORT / QC_WORKDIR / argv[2]、argv[3]），业务代码零改动。
import path from 'node:path'
import { dataPaths, readJson, readRegistry } from '../instances.mjs'
import { readGuide } from '../guide.mjs'

export const COPY_CMDS = ['all', 'confirm', 'search', 'delete', 'create', 'materials', 'publish', 'verify']

export function resolveInstance(id) {
  const reg = readRegistry()
  const item = reg.items.find((it) => it.id === id)
  if (!item) {
    const ids = reg.items.map((it) => it.id).join(' / ') || '(还没有实例)'
    throw new Error('没有实例 ' + id + '：现有 ' + ids)
  }
  return item
}

// 端口 + 数据目录 + 工作目录（旧脚本的确认单/截图都落在 QC_WORKDIR 下）。
// QC_WORKDIR 必须指向数据目录，否则 confirm 与 delete 各自待在当前目录，找不到同一张确认单。
export function applyInstanceEnv(id) {
  const item = resolveInstance(id)
  const p = dataPaths()
  process.env.QC_CDP_PORT = String(item.port)
  process.env.QCV2_DATA = p.data
  process.env.QCV2_INSTANCE = item.id
  process.env.QC_WORKDIR = p.data
  if (!process.env.QC_OUT) process.env.QC_OUT = path.join(p.data, 'out')
  return item
}

// 闸门：配置引导没走完，不许直接跑技能（首次接触必须先引导）。--force 可跳过（调试用）。
export function guideGate(force) {
  if (force) return
  const st = readGuide()
  if (!st) throw new Error('这个插件还没配置过：先按 qianchuan-ian-setup 走配置引导（node bootstrap.mjs guide next --json）')
  if (Number(st.step) < 5) throw new Error('配置引导还没走完（停在第 ' + st.step + ' 步）：先跑 node bootstrap.mjs guide next --json 看下一问；调试可加 --force')
}

export function instanceLine(item) {
  return '[v2] 实例 ' + item.id + ' · 端口 ' + item.port + ' · profile ' + item.profile
}

// ---------- 账户（accounts.json：一个乘方实例绑一个千川账户）----------
export function accountsFile() {
  return dataPaths().accounts
}

export function listAccounts() {
  const doc = readJson(accountsFile(), null)
  return doc && Array.isArray(doc.items) ? doc.items : []
}

export function findAccount(id) {
  return listAccounts().find((it) => it.instanceId === id) || null
}

export function accountMissingError(id) {
  return (
    '实例 ' + id + ' 还没绑账户：先扫码登录，再跑\n' +
    '  node bootstrap.mjs guide bind ' + id + ' --aavid <账户ID> --name <账户名>\n' +
    '（也可以用 --aavid <账户ID> 临时指定）'
  )
}

// ---------- 旧脚本命令行：<cmd> <aavid> [计划ID|params.json] ----------
// 用户只写实例 id，aavid 由 accounts.json 自动补到旧脚本的第 3 个参数位。
export function parseCopyArgs(argv) {
  const list = Array.isArray(argv) ? argv.slice() : []
  const out = { id: '', cmd: '', rest: [], aavid: '', noLaunch: false }
  const keep = []
  for (let i = 0; i < list.length; i += 1) {
    const a = String(list[i])
    if (a === '--no-launch') {
      out.noLaunch = true
    } else if (a === '--aavid') {
      out.aavid = String(list[i + 1] || '').trim()
      i += 1
    } else if (a.indexOf('--aavid=') === 0) {
      out.aavid = a.slice('--aavid='.length).trim()
    } else {
      keep.push(a)
    }
  }
  out.id = keep[0] || ''
  out.cmd = keep[1] || ''
  out.rest = keep.slice(2)
  return out
}

export function copyArgv(cmd, aavid, rest) {
  return [cmd, String(aavid)].concat(Array.isArray(rest) ? rest : [])
}

export function isAavid(value) {
  return /^[0-9]{5,}$/.test(String(value == null ? '' : value))
}
