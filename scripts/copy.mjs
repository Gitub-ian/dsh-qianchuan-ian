#!/usr/bin/env node
// scripts/copy.mjs — 乘方「计划复制」入口（v2 配置层，技能脚本保持 v1 原样）
//
// 它只做四件事：读实例 → 注入配置（skills/cf.json → QC_* 环境变量）→ 带上账户 ID → 跑 v1 脚本。
// 用法：node scripts/copy.mjs <实例id> <all|confirm|search|delete|create|materials|publish|verify> [参数...]
// 例：  node scripts/copy.mjs cf-A search 1880000000000002
//       node scripts/copy.mjs cf-A all 1000000000000002 params.json
import fs from 'node:fs'
import { applyInstanceEnv, COPY_CMDS, guideGate, isAavid, resolveInstance } from './instance-env.mjs'
import { readSkill } from '../skills.mjs'
import { cfEnv } from '../bridge.mjs'
import { acquireLock, dataPaths, readJson, releaseLock } from '../instances.mjs'
import { ensureTables } from '../tables.mjs'
import { startWatcher } from './bubbles.mjs'

function die(msg, code) {
  console.error('✘ ' + msg)
  process.exit(code || 1)
}

const argv = process.argv.slice(2)
const force = argv.indexOf('--force') >= 0
if (force) argv.splice(argv.indexOf('--force'), 1)
const id = argv[0]
if (!id) die('用法：node scripts/copy.mjs <实例id> <' + COPY_CMDS.join('|') + '> [参数...]', 2)
let item
try { item = resolveInstance(id) } catch (err) { die(err.message, 2) }
if (item.kind !== 'cf') die('实例 ' + id + ' 是巡航实例，乘方复制请用乘方实例（' + item.kind + '）', 2)
try { guideGate(force) } catch (err) { die(err.message, 7) }

// 拆参数：<cmd> [--aavid ID] [--no-launch] [其余...]
const cmd = argv[1]
if (!cmd) die('没说做什么：' + COPY_CMDS.join(' / '), 2)
if (COPY_CMDS.indexOf(cmd) < 0) die('不认识的子命令「' + cmd + '」：可用 ' + COPY_CMDS.join(' / '), 2)
const rest = []
let aavidFlag = ''
let noLaunch = false
for (let i = 2; i < argv.length; i += 1) {
  const a = argv[i]
  if (a === '--no-launch') { noLaunch = true; continue }
  if (a === '--aavid') { aavidFlag = String(argv[i + 1] || ''); i += 1; continue }
  if (a.indexOf('--aavid=') === 0) { aavidFlag = a.slice(8); continue }
  rest.push(a)
}
if (aavidFlag && !isAavid(aavidFlag)) die('--aavid 必须是纯数字的账户 ID（收到：' + aavidFlag + '）', 2)

// 账户：先看引导绑好的 accounts.json，没有就用 --aavid 临时指定
let aavid = aavidFlag
if (!aavid) {
  const acc = readJson(dataPaths().accounts, { schema: 1, items: [] })
  const hit = (acc && Array.isArray(acc.items) ? acc.items : []).find((a) => a && a.instanceId === id)
  if (hit && hit.aavid) aavid = String(hit.aavid)
}
if (!aavid) {
  die('实例 ' + id + ' 还没绑千川账户：先扫码登录，再跑 node bootstrap.mjs guide bind ' + id + ' --aavid <账户ID> --name <账户名>\n' +
      '  临时指定也行：node scripts/copy.mjs ' + id + ' ' + cmd + ' --aavid <账户ID> ...', 3)
}

applyInstanceEnv(id)
const skill = readSkill('cf')
const env = cfEnv(skill)
for (const key of Object.keys(env)) process.env[key] = String(env[key])

try { ensureTables() } catch (err) { console.error('⚠ 三张表没准备好：' + err.message) }

try {
  acquireLock(id, { wait: false, note: 'copy:' + cmd })
} catch (err) {
  if (err.code === 'EBUSY') die(err.message + '：等它跑完再试', 5)
  if (err.code === 'EPERM') die('沙箱拦了实例锁（EPERM）：' + err.message + '\n  锁目录：' + dataPaths().locks, 5)
  die('抢实例锁失败：' + err.message, 5)
}
const cleanup = () => { try { releaseLock(id) } catch (err) { /* ignore */ } }
process.on('exit', cleanup)

// 千川标签页：v1 脚本只认 qianchuan.jinritemai.com 的页面，缺了就先开一个
async function ensureQianchuanTab() {
  const { listPages, createTab, connect, sleep } = await import('../assets/live-control/scripts/cdp-lib.mjs')
  let pages = []
  try { pages = await listPages() } catch (err) {
    if (!noLaunch) {
      const boot = await import('../bootstrap.mjs')
      await boot.launchOne(item)
      await sleep(1500)
      pages = await listPages()
    }
  }
  if ((pages || []).some((p) => String(p.url || '').indexOf('qianchuan.jinritemai.com') >= 0)) return
  const url = 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + aavid + '&campaignType=1&uniTab=ad&uniVideoTab=1&overallPromViewTab=plan'
  await createTab(url, { background: false })
  await sleep(4500)
  const page = await connect('qianchuan', { autoDialog: true }).catch(() => null)
  if (page) {
    const text = await page.eval('document.body.innerText.slice(0,400)').catch(() => '')
    if (/扫码登录|手机号登录|验证码登录|请登录/.test(String(text))) {
      console.error('✘ 实例 ' + id + ' 的千川停在登录页：先扫码（node bootstrap.mjs launch ' + id + '）')
      process.exit(6)
    }
  }
}

async function main() {
  await ensureQianchuanTab().catch((err) => { console.error('⚠ 标签页准备失败：' + err.message) })
  // 新手引导气泡会吞点击：跑的过程中持续清（4 秒一轮，进程退出即停）
  const stopBubbles = startWatcher(item.port, { intervalMs: 4000, label: '乘方' })
  process.on('exit', stopBubbles)
  const { instanceLine } = await import('./instance-env.mjs')
  console.log(instanceLine(item))
  console.log('[v2] 乘方配置：素材 ' + (skill.materialMode === 'all' ? '全选' : '白名单 ROI > ' + skill.roiGt + ' / 近 ' + skill.recentDays + ' 天') +
    ' · 删前' + (skill.confirmBeforeDelete === false ? '不问' : '必确认') + ' · 口径 ' + String(skill.copyMetric || 'follow') +
    ' · 账户 ' + aavid)
  // v1 脚本签名：node copy.mjs <cmd> <aavid> [params.json|计划ID]
  process.argv = [process.argv[0], 'copy.mjs', cmd, aavid].concat(rest)
  process.env.QC_AAVID = aavid
  await import('../assets/cf-product/scripts/copy.mjs')
}

main().catch((err) => { console.error('ERR ' + (err && err.message ? err.message : err)); process.exit(1) })