#!/usr/bin/env node
// scripts/live.mjs — 直播巡航入口（v2 配置层，技能脚本保持 v1 原样）
//
// 只做三件事：读实例 → 把 skills/live.json 同步成 targets.json/notify.json → 注入 QC_HOME/QC_CDP_PORT 后跑 v1 脚本。
// 用法：node scripts/live.mjs <实例id> <hourly|watchdog|control|targets|notify|supervisor|runstate> [参数...]
// 例：  node scripts/live.mjs live-示例小美 runstate paused    # 巡航总开关（running/paused/scheduled）
// 例：  node scripts/live.mjs live-示例小美 hourly
//       node scripts/live.mjs live-示例小美 control --aweme 示例小美 --budget 200
import fs from 'node:fs'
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
const cmd = argv[1]
if (!cmd) die('没说做什么：' + Object.keys(SCRIPTS).join(' / ') + ' / runstate', 2)

// 巡航总开关（1.1.19 起 run-state.json 是唯一权威）：这是开关本身，不走配置闸门，也不需要连浏览器。
if (cmd === 'runstate') {
  const home = dataPaths().data
  process.env.QC_HOME = home
  const rs = await import(new URL('../assets/live-control/scripts/runstate.mjs', import.meta.url).href)
  const mode = String(argv[2] || '').trim().toLowerCase()
  if (!mode) {
    const st = rs.readState(home)
    console.log('巡航总开关：' + st.mode + '（' + rs.statePath(home) + '）')
    console.log('用法：node scripts/live.mjs <实例id> runstate running|paused|scheduled')
    process.exit(0)
  }
  if (!rs.MODES[mode]) die('状态只能是 running / paused / scheduled', 2)
  const prev = rs.readState(home).mode
  // startedAt：hourly 的 :05 回读与整点播报靠它区分「停机期间」与「真 0 轮」
  rs.writeState(home, mode, { by: 'dsh-qianchuan-ian', ...(mode === 'running' ? { startedAt: new Date().toISOString() } : {}) })
  console.log('巡航总开关：' + prev + ' → ' + mode + '（' + rs.statePath(home) + '）')
  if (mode === 'paused') console.log('提示：暂停后 watchdog / 守夜 / 盯盘 自检即退出，不会反复拉起，也不会再推送巡航消息。')
  process.exit(0)
}
if (!SCRIPTS[cmd]) die('不认识的子命令「' + cmd + '」：可用 ' + Object.keys(SCRIPTS).join(' / ') + ' / runstate', 2)

// 配置闸门只管真正跑业务的子命令；runstate 是开关本身，配置没走完也得能停/开。
try { guideGate(force) } catch (err) { die(err.message, 7) }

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

// run-state.json 缺失时 skill 侧 readState 一律按 paused：新装实例会「启动即退出」。
// 这里只在文件确实不存在时补默认 running；用户手动暂停后文件一直在，不会被覆盖。
try {
  const rs = await import(new URL('../assets/live-control/scripts/runstate.mjs', import.meta.url).href)
  if (!fs.existsSync(rs.statePath(process.env.QC_HOME))) {
    rs.writeState(process.env.QC_HOME, 'running', { by: 'dsh-qianchuan-ian', startedAt: new Date().toISOString() })
    console.log('[v2] 巡航总开关默认 running（' + rs.statePath(process.env.QC_HOME) + '）')
  }
} catch (err) {
  console.error('⚠ 巡航总开关初始化失败：' + err.message)
}

// 新手引导气泡会吞点击：跑的过程中持续清（3 秒一轮，进程退出即停）
const stopBubbles = startWatcher(item.port, { intervalMs: 3000, label: '巡航' })
process.on('exit', stopBubbles)

process.argv = [process.argv[0], SCRIPTS[cmd]].concat(argv.slice(2))
process.env.QC_LIVE_INSTANCE = id
await import(new URL('../assets/live-control/scripts/' + SCRIPTS[cmd], import.meta.url).href)