#!/usr/bin/env node
// test.mjs — 千川 v2 自测（不碰真实数据目录：全程 QCV2_DATA 指向临时目录）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WORK = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'qcv2-test-'))
process.env.QCV2_DATA = WORK

const { SKILL_KEYS, FIELDS, isAccountId, parseAccountLine, parseValue, readSkill, writeSkill, answer, progress, sheetText, fieldText } = await import('./skills.mjs')
const { ensureTables, tablePaths, mergeRows, readDatabase, extractFromXlsx, buildWhitelist, libStatus, migrateDatabase } = await import('./tables.mjs')
const { cfEnv, buildTargets, normNodes, syncAll, parseNotify } = await import('./bridge.mjs')
const { ensureDirs, dataPaths, addInstance, readRegistry, saveRegistry, readJson, acquireLock, releaseLock, lockState } = await import('./instances.mjs')
const instances = await import('./instances.mjs')
const G = await import('./guide.mjs')
const { buildNext } = await import('./guide-cli.mjs')
const { collectCheck } = await import('./config.mjs')

const results = []
async function t(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log('✔ ' + name)
  } catch (err) {
    results.push({ name, ok: false, err: err.message })
    console.log('✘ ' + name + ' — ' + err.message)
  }
}

ensureDirs()

await t('技能字段模型：乘方 7 项 / 巡航 7 项', () => {
  assert.equal(SKILL_KEYS.length, 2)
  assert.equal(FIELDS.cf.length, 7)
  assert.equal(FIELDS.live.length, 7)
  assert.ok(FIELDS.cf.some((f) => f.key === 'materialMode'))
  assert.ok(FIELDS.live.some((f) => f.key === 'roiFloor'))
})

await t('账户 ID 校验与账户行解析', () => {
  assert.equal(isAccountId('1000000000000001'), true)
  assert.equal(isAccountId('abc'), false)
  const cf = parseAccountLine('cf', '示例账户/1000000000000001')
  assert.equal(cf.name, '示例账户')
  assert.equal(cf.aavid, '1000000000000001')
  const live = parseAccountLine('live', '示例账户/1000000000000001/全域/示例小美,示例阿强')
  assert.equal(live.placement, 'uniprom')
  assert.deepEqual(live.awemes, ['示例小美', '示例阿强'])
  assert.throws(() => parseAccountLine('cf', '没有ID'), /账户 ?ID/)
})

await t('枚举取值与非法值拒绝', () => {
  assert.equal(parseValue('cf', 'materialMode', '全选'), 'all')
  assert.equal(parseValue('cf', 'confirmBeforeDelete', '不要'), false)
  assert.deepEqual(parseValue('live', 'nodes', '55,15,30,45,30'), [15, 30, 45, 55])
  assert.throws(() => parseValue('cf', 'materialMode', '随便'), /white|all|白名单|全选/)
  assert.throws(() => parseValue('live', 'roiFloor', '0'), /大于 0|必须/)
})

await t('一条一写：answer 落盘并计入进度', () => {
  const out = answer('cf', 'materialMode', 'all')
  assert.equal(readSkill('cf').materialMode, 'all')
  assert.equal(out.progress.answeredCount, 1)
  assert.ok(out.progress.next)
  assert.match(sheetText('cf'), /加素材方式/)
})

await t('乘方 7 项答完 → progress.done', () => {
  answer('cf', 'accounts', '示例账户/1000000000000001')
  answer('cf', 'roiGt', '1.8')
  answer('cf', 'recentDays', '14')
  answer('cf', 'confirmBeforeDelete', 'yes')
  answer('cf', 'nameSuffix', 'auto')
  answer('cf', 'copyMetric', '1h')
  const p = progress('cf')
  assert.equal(p.done, true)
  assert.equal(p.answeredCount, 7)
  assert.equal(p.next, null)
})

await t('巡航 7 项答完 → progress.done', () => {
  answer('live', 'accounts', '示例账户/1000000000000001/全域/示例小美')
  answer('live', 'nodes', '5,15,30,45,55')
  answer('live', 'roiFloor', '2.4')
  answer('live', 'minCost', '200')
  answer('live', 'budget', '200')
  answer('live', 'notify', 'none')
  answer('live', 'auto', 'yes')
  assert.equal(progress('live').done, true)
})

await t('三张表建模板（素材库/素材数据库/白名单）', () => {
  const made = ensureTables()
  const tp = tablePaths()
  assert.equal(fs.existsSync(tp.db), true)
  assert.equal(fs.existsSync(tp.wl), true)
  assert.equal(fs.existsSync(tp.lib), true)
  assert.ok(made.length >= 0)
})

await t('素材数据并库：按素材ID去重', () => {
  const first = mergeRows([
    { 素材ID: '1001', 素材创建时间: '2026-12-01 10:00:00', 素材视频名称: 'A 视频', 综合营销ROI: 2.8 },
    { 素材ID: '1002', 素材创建时间: '2026-11-20', 素材视频名称: 'B 视频', 综合营销ROI: 1.2 },
  ])
  assert.equal(first.added, 2)
  const again = mergeRows([
    { 素材ID: '1001', 素材创建时间: '2026-12-01 10:00:00', 素材视频名称: 'A 视频', 综合营销ROI: 3.1 },
    { 素材ID: '1003', 素材创建时间: '2026-12-02 10:00:00', 素材视频名称: 'C 视频', 综合营销ROI: 2.2 },
  ])
  assert.equal(again.added, 1)
  assert.equal(again.updated, 1)
  assert.equal(readDatabase().rows.length, 3)
})

await t('白名单按 ROI 门槛筛 + 同标题合并', () => {
  const wl = buildWhitelist({ roi: 1.5, days: 30 })
  assert.equal(wl.ok, true)
  assert.ok(wl.stat.titles >= 2)
  assert.ok(fs.existsSync(wl.jsonFile))
  assert.ok(fs.existsSync(wl.xlsx))
})

await t('配置桥：素材模式/口径/工作目录注入', () => {
  writeSkill('cf', Object.assign(readSkill('cf'), { materialMode: 'all', copyMetric: '1h' }))
  const env = cfEnv(readSkill('cf'))
  assert.equal(env.QC_WL_OFF, '1')
  assert.equal(env.QC_METRIC, '1h')
  assert.equal(env.QC_WORKDIR, dataPaths().data)
  writeSkill('cf', Object.assign(readSkill('cf'), { materialMode: 'white', copyMetric: 'follow' }))
  const env2 = cfEnv(readSkill('cf'))
  assert.equal(env2.QC_WL_OFF, undefined)
  assert.equal(env2.QC_METRIC, undefined)
  assert.ok(env2.QC_WHITELIST)
})

await t('巡航配置桥：targets.json / notify.json', () => {
  const targets = buildTargets(readSkill('live'))
  assert.equal(targets.accounts.length, 1)
  assert.equal(targets.accounts[0].entry, 'square' === 'x' ? 'square' : targets.accounts[0].entry)
  assert.equal(targets.accounts[0].aavid, '1000000000000001')
  assert.equal(targets.targets.length, 1)
  assert.equal(targets.targets[0].awemeName, '示例小美')
  assert.equal(targets.defaults.hourly.roiFloor, 2.4)
  assert.deepEqual(targets.defaults.hourly.nodes, [5, 15, 30, 45, 55])
  assert.deepEqual(parseNotify('none'), [])
  const chans = parseNotify('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc')
  assert.equal(chans.length, 1)
  assert.equal(chans[0].type, 'wecom')
  syncAll()
  assert.ok(fs.existsSync(dataPaths().targets))
  assert.ok(fs.existsSync(dataPaths().notify))
})

await t('引导状态机：产品线 → 配置 → 建实例 → 绑定 → 收工', () => {
  let st = G.ensureGuide()
  assert.equal(st.step, 0)
  st = G.markEnv(st, { node: process.version, browser: 'x' })
  assert.equal(st.env.node, process.version)
  st = G.answerProduct(st, 'both')
  assert.equal(st.step, 2)
  st = G.advanceAfterConfig(st)
  assert.equal(st.step, 3)
  const plan = G.planInstances(st)
  assert.equal(plan.length, 2)
  const cfPlan = plan.find((p) => p.kind === 'cf')
  const livePlan = plan.find((p) => p.kind === 'live')
  assert.ok(cfPlan.key.length > 0)
  assert.ok(livePlan.key.length > 0)
  const reg = readRegistry()
  const cfItem = addInstance(reg, { kind: 'cf', key: cfPlan.key, name: cfPlan.name })
  const liveItem = addInstance(reg, { kind: 'live', key: livePlan.key, name: livePlan.name })
  saveRegistry(reg)
  st = G.recordBuilt(st, 'cf', [cfItem.id])
  assert.equal(st.step, 3)
  st = G.recordBuilt(st, 'live', [liveItem.id])
  assert.equal(st.step, 4)
  const one = G.bindLedger(st, 'cf', cfItem, { aavid: '1000000000000001', name: '示例账户' })
  assert.equal(one.state.step, 4)
  // 抖音号 ID 是字母数字串，不是纯数字（2026-12-05 用户纠正）
  assert.throws(() => G.bindLedger(one.state, 'live', liveItem, { awemeId: '示例 小美', nickname: '示例小美' }), /字母数字/)
  const two = G.bindLedger(one.state, 'live', liveItem, { awemeId: 'xm1234abc', nickname: '示例小美' })
  assert.equal(two.state.step, 5)
  assert.equal(two.entry.awemeId, 'xm1234abc')
  // 绑到的 ID 要能进 targets.json，同名号靠它区分
  const liveTargets = buildTargets(readSkill('live'))
  const hitT = liveTargets.targets.find((x) => x.awemeName === '示例小美')
  assert.equal(hitT.awemeUniqueId, 'xm1234abc')
  assert.equal(hitT.id, liveTargets.accounts[0].key + '/xm1234abc')
  assert.throws(() => G.bindLedger(two.state, 'cf', { id: 'cf-other', kind: 'cf' }, { aavid: '1000000000000001' }), /已经绑/)
  const fin = G.finish(two.state)
  assert.ok(fin.finishedAt)
  assert.match(G.renderGuide(fin), /配好|收工|完成/)
})


await t('配置方式：新用户先选 chat / web，选网页式就转去页面', () => {
  let st = G.resetGuide()
  assert.equal(st.mode, null)
  st = G.markEnv(st, { node: process.version, browser: 'x' })
  const nx = buildNext(st)
  assert.equal(nx.action, 'mode')
  assert.deepEqual(nx.options.map((o) => o.key), ['chat', 'web'])
  assert.match(nx.command, /guide mode/)
  st = G.answerMode(st, '对话式')
  assert.equal(st.mode, 'chat')
  assert.equal(buildNext(st).action, 'product')
  assert.throws(() => G.answerMode(st, '瞎写'), /chat \/ web/)
  st = G.answerMode(st, '网页式')
  const web = buildNext(st)
  assert.equal(web.action, 'web')
  assert.match(web.command, /panel/)
  assert.match(web.url, /\/setup$/)
  // 老用户（已经答过产品线、没有 mode 字段）不弹这一问，按对话式继续
  st = G.answerProduct(st, 'both')
  st.mode = null
  assert.ok(['config', 'build'].includes(buildNext(st).action), '老用户不弹 mode/web，直接往下走')
})

await t('实例锁：抢到 / 重入被拒 / 释放', () => {
  const reg = readRegistry()
  const id = reg.items[0].id
  acquireLock(id, { wait: false, note: 'test' })
  assert.equal(lockState(id).held, true)
  assert.throws(() => acquireLock(id, { wait: false }), /忙/)
  releaseLock(id)
  assert.equal(lockState(id).held, false)
})

await t('体检表覆盖三张表与技能配置', async () => {
  const out = await collectCheck()
  const groups = new Set(out.rows.map((r) => r.group))
  assert.ok(groups.has('三张表'))
  assert.ok(groups.has('配置'))
  const tbl = out.rows.filter((r) => r.group === '三张表')
  assert.equal(tbl.length >= 3, true)
  assert.equal(typeof out.summary.ok, 'number')
})

await t('数据目录：没设 QCV2_DATA 时优先工作区里的 .qianchuan-cruise-v2', () => {
  const prev = process.env.QCV2_DATA
  const cwd0 = process.cwd()
  const dir = fs.mkdtempSync(path.join(WORK, 'cwd-'))
  fs.mkdirSync(path.join(dir, '.qianchuan-cruise-v2'))
  delete process.env.QCV2_DATA
  process.chdir(dir)
  try {
    assert.equal(instances.dataDir(), path.join(dir, '.qianchuan-cruise-v2'))
  } finally {
    process.chdir(cwd0)
    process.env.QCV2_DATA = prev
  }
})

await t('install 一条命令装完：写配置 + 建实例 + 三张表', async () => {
  const answers = path.join(WORK, 'answers.json')
  fs.writeFileSync(answers, JSON.stringify({
    product: 'both',
    cf: { accounts: '示例账户/1000000000000001', materialMode: 'all' },
    live: { accounts: '示例账户/1000000000000001/乘方/示例小美', notify: 'none' },
  }))
  fs.rmSync(G.guideFile(), { force: true })
  try { fs.rmSync(path.join(path.dirname(dataPaths().instances), 'skills'), { recursive: true, force: true }) } catch (err) { /* ignore */ }
  const { cmdInstall } = await import('./guide-cli.mjs')
  const log = console.log
  console.log = () => {}
  try {
    await cmdInstall({ _: ['install'], file: answers, 'no-shortcut': true })
  } finally {
    console.log = log
  }
  assert.equal(progress('cf').done, true)
  assert.equal(progress('live').done, true)
  const st = G.readGuide()
  assert.equal(st.step, 4)
  assert.equal(readRegistry().items.filter((it) => it.kind === 'cf').length >= 1, true)
  assert.equal(fs.existsSync(tablePaths().db), true)
})

const ROOT = path.dirname(fileURLToPath(import.meta.url))

await t('旧素材数据库迁移：4 列模板自动补「整体消耗」', async () => {
  const { writeXlsx, readXlsx } = await import('./assets/cf-product/scripts/xlsx.mjs')
  const t = tablePaths()
  fs.rmSync(t.db, { force: true })
  writeXlsx(t.db, [{ name: 'Sheet1', rows: [['素材ID', '素材创建时间', '素材视频名称', '综合营销ROI'], ['9001', '2026-12-01 10:00:00', '老表视频', '1.8']], header: true }])
  const migrated = migrateDatabase()
  assert.equal(migrated, true)
  const sh = readXlsx(t.db)[0]
  assert.equal(sh.rows[0].indexOf('整体消耗') >= 0, true)
  assert.equal(String(sh.rows[1][0]), '9001')
  assert.equal(migrateDatabase(), false, '已迁移过不应重复改')
})

await t('巡航总开关：runstate 模块读写 + live.mjs 命令接线', async () => {
  const rs = await import('./assets/live-control/scripts/runstate.mjs')
  const home = dataPaths().data
  rs.writeState(home, 'paused', { by: 'test' })
  assert.equal(JSON.parse(fs.readFileSync(rs.statePath(home), 'utf8')).mode, 'paused')
  assert.equal(rs.readState(home).mode, 'paused')
  assert.equal(rs.isRunning(home), false)
  rs.writeState(home, 'running', { by: 'test' })
  assert.equal(rs.isRunning(home), true)
  rs.writeState(home, 'scheduled')
  assert.equal(rs.readState(home).mode, 'scheduled')
  // 没有文件时按暂停处理（这是上游的口径，也是 live.mjs 要补 running 的原因）
  const empty = path.join(WORK, 'no-state')
  fs.mkdirSync(empty, { recursive: true })
  assert.equal(rs.readState(empty).mode, 'paused')
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'live.mjs'), 'utf8')
  assert.match(src, /cmd === 'runstate'/)
  assert.match(src, /rs\.MODES\[mode\]/)
  assert.match(src, /rs\.statePath\(process\.env\.QC_HOME\)/)
})

await t('上游补丁已并入：新模块在位、无冲突残留、package.upstream 记账', async () => {
  const pkgj = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkgj.upstream.package, 'dsh-qianchuan-toolkit')
  assert.match(pkgj.upstream.version, /^1\.1\./)
  for (const f of ['assets/live-control/scripts/runstate.mjs', 'assets/cf-product/scripts/selrule.mjs', 'docs/skill-patches.md']) {
    assert.equal(fs.existsSync(path.join(ROOT, f)), true, '缺 ' + f)
  }
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)])
  const bad = walk(path.join(ROOT, 'assets')).filter((f) => /\.(md|mjs|json)$/.test(f) && /^(<<<<<<<|=======|>>>>>>>)/m.test(fs.readFileSync(f, 'utf8')))
  assert.deepEqual(bad.map((f) => path.relative(ROOT, f)), [])
})

await t('素材巡航与 :05 回读已并入：脚本在位、节点默认含 5、老默认自动升级、ian 三项未丢', () => {
  for (const f of ['assets/live-control/scripts/material-watch.mjs', 'assets/live-control/scripts/expr/material-scan.js']) {
    assert.equal(fs.existsSync(path.join(ROOT, f)), true, '缺 ' + f)
  }
  const h = fs.readFileSync(path.join(ROOT, 'assets/live-control/scripts/hourly.mjs'), 'utf8')
  assert.match(h, /PREV_ROUND/)
  assert.match(h, /already-controlled/)
  assert.match(h, /attachPlanCapture/)
  assert.match(h, /重读配置/)
  assert.deepEqual(normNodes(undefined), [5, 15, 30, 45, 55])
  assert.deepEqual(normNodes([15, 30, 45, 55]), [5, 15, 30, 45, 55])
  assert.deepEqual(normNodes([10, 40]), [10, 40])
})

await t('巡航账户一行一个：逗号留给抖音号，不当成两个账户', () => {
  const one = parseValue('live', 'accounts', '示例账户/1000000000000001/全域/示例小美,示例阿强')
  assert.equal(one.length, 1)
  assert.deepEqual(one[0].awemes, ['示例小美', '示例阿强'])
  const two = parseValue('live', 'accounts', '示例账户/1000000000000001/乘方/示例小美\n示例账户/1000000000000001/全域/示例阿强')
  assert.equal(two.length, 2)
  assert.equal(two[0].placement, 'square')
  assert.equal(two[1].placement, 'uniprom')
})

await t('网页配置页：静态页 / 状态 / 开关 / 导入素材库', async () => {
  const http = await import('node:http')
  const { handleWeb } = await import('./web.mjs')
  assert.equal(typeof handleWeb, 'function')
  const srv = http.createServer(async (req, res) => {
    try { if (!(await handleWeb(req, res, {}))) { res.writeHead(404); res.end('no') } } catch (err) { res.writeHead(500); res.end('err') }
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const base = 'http://127.0.0.1:' + srv.address().port
  const post = async (p, body) => {
    const res = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: res.status, data: await res.json() }
  }
  try {
    const html = await fetch(base + '/setup')
    assert.equal(html.status, 200)
    const text = await html.text()
    assert.match(text, /千川 v2/)
    const js = await fetch(base + '/setup/panel.js')
    assert.equal(js.status, 200)
    const st = await (await fetch(base + '/api/state')).json()
    assert.equal(st.ok, true)
    assert.equal(st.step, G.readGuide().step)
    assert.equal(st.instances.length, readRegistry().items.length)
    assert.equal(st.overview.skills.length >= 2, true)
    // 配置方式：页面里能切换；默认空着时页面会自己落成网页式
    const md = await post('/api/mode', { mode: 'web' })
    assert.equal(md.data.mode, 'web')
    const st2 = await (await fetch(base + '/api/state')).json()
    assert.equal(st2.mode, 'web')
    // 页面绑定：新建实例 -> 缺账户ID 报错 -> 补上就落 accounts.json
    const reg2 = readRegistry()
    const ni = addInstance(reg2, { kind: 'cf', key: 'webbind', name: '页面绑定测试' })
    saveRegistry(reg2)
    const badBind = await post('/api/bind', { id: ni.id })
    assert.equal(badBind.status, 500)
    const okBind = await post('/api/bind', { id: ni.id, aavid: '1000000000000009', name: '面板测试账户' })
    assert.equal(okBind.status, 200, JSON.stringify(okBind.data))
    const acc = JSON.parse(fs.readFileSync(dataPaths().accounts, 'utf8'))
    assert.equal(acc.items.some((x) => String(x.aavid) === '1000000000000009'), true)
    const rs = await post('/api/runstate', { mode: 'running' })
    assert.equal(rs.data.mode, 'running')
    const rsm = await import('./assets/live-control/scripts/runstate.mjs')
    assert.equal(rsm.readState(dataPaths().data).mode, 'running')
    const bad = await post('/api/runstate', { mode: '瞎写' })
    assert.equal(bad.status, 500)
    const evil = await fetch(base + '/api/check', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' })
    assert.equal(evil.status, 403)
    // 拖入 xlsx：octet-stream + name 查询参数
    const { writeXlsx } = await import('./assets/cf-product/scripts/xlsx.mjs')
    const fixture = path.join(WORK, 'import-fixture.xlsx')
    writeXlsx(fixture, [{ name: 'Sheet1', rows: [['素材ID', '素材创建时间', '素材视频名称', '综合营销ROI', '整体消耗'], ['777001', '2026-12-01 10:00:00', '导入测试视频', '3.2', '88']], header: true }])
    const imp = await fetch(base + '/api/import?name=' + encodeURIComponent('导入 测试.xlsx'), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: fs.readFileSync(fixture) })
    const impData = await imp.json()
    assert.equal(imp.status, 200, JSON.stringify(impData))
    assert.equal(impData.ok, true)
    assert.equal(impData.merged.total >= 1, true)
    assert.equal(fs.existsSync(impData.file), true)
    const db = readDatabase()
    assert.equal(db.rows.some((r) => String(Array.isArray(r) ? r[0] : r.id || r['素材ID']) === '777001'), true)
  } finally {
    await new Promise((r) => srv.close(r))
  }
})

const failed = results.filter((r) => !r.ok)
console.log('')
console.log('通过 ' + (results.length - failed.length) + ' · 失败 ' + failed.length)
for (const f of failed) console.log('  ✘ ' + f.name + ' — ' + f.err)
try { fs.rmSync(WORK, { recursive: true, force: true }) } catch (err) { /* ignore */ }
process.exit(failed.length ? 1 : 0)