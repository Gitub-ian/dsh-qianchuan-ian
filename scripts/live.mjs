#!/usr/bin/env node
// scripts/live.mjs — 直播巡航入口（v2 配置层，技能脚本保持 v1 原样）
//
// 只做三件事：读实例 → 把 skills/live.json 同步成 targets.json/notify.json → 注入 QC_HOME/QC_CDP_PORT 后跑 v1 脚本。
// 用法：node scripts/live.mjs <实例id> <hourly|watchdog|control|targets|notify|supervisor> [参数...]
// 例：  node scripts/live.mjs live-示例小美 hourly
//       node scripts/live.mjs live-示例小美 control --aweme 示例小美 --budget 200
import path from 'node:path'
import { applyInstanceEnv, guideGate, resolveInstance } from './instance-env.mjs'
import { syncAll } from '../bridge.mjs'
import { dataPaths } from '../instances.mjs'
import { startWatcher } from './bubbles.mjs'

const SCRIPTS = {
  hourly: 'hourly.mjs',
  watchdog: 'watchdog.mjs',
  control: 'control.mjs',
  targets: 'targets.mjs',
  notify: 'notify.mjs',
  supervisor: 'daily-supervisor.mjs',
}

function die(msg, code) {
  console.error('✘ ' + msg)
  process.exit(code || 1)
}

const argv = process.argv.slice(2)
const force = argv.indexOf('--force') >= 0
if (force) argv.splice(argv.indexOf('--force'), 1)
const id = argv[0]
if (!id) die('用法：node scripts/live.mjs <实例id> <' + Object.keys(SCRIPTS).join('|') + '> [参数...]', 2)
let item
try { item = resolveInstance(id) } catch (err) { die(err.message, 2) }
if (item.kind !== 'live') die('实例 ' + id + ' 是乘方实例，巡航请用巡航实例', 2)
try { guideGate(force) } catch (err) { die(err.message, 7) }
const cmd = argv[1]
if (!cmd) die('没说做什么：' + Object.keys(SCRIPTS).join(' / '), 2)
if (!SCRIPTS[cmd]) die('不认识的子命令「' + cmd + '」：可用 ' + Object.keys(SCRIPTS).join(' / '), 2)

applyInstanceEnv(id)
process.env.QC_HOME = dataPaths().data
try {
  const synced = syncAll()
  if (synced && synced.live) console.log('[v2] 巡航配置已同步：targets.json / notify.json')
} catch (err) {
  console.error('⚠ 巡航配置同步失败：' + err.message + '（先跑 node bootstrap.mjs guide set live.<项>）')
}

const { instanceLine } = await import('./instance-env.mjs')
console.log(instanceLine(item))

// 新手引导气泡会吞点击：跑的过程中持续清（3 秒一轮，进程退出即停）
const stopBubbles = startWatcher(item.port, { intervalMs: 3000, label: '巡航' })
process.on('exit', stopBubbles)

process.argv = [process.argv[0], SCRIPTS[cmd]].concat(argv.slice(2))
process.env.QC_LIVE_INSTANCE = id
await import(new URL('../assets/live-control/scripts/' + SCRIPTS[cmd], import.meta.url).href)