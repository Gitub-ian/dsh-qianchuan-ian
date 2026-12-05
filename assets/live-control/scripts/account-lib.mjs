/**
 * 多账号：切账号 + 点导航切产品线（全域投放-推直播间 / 乘方-推直播）。
 *
 * 踩过的坑：千川是 SPA，用 URL 改路由基本无效——?aavid= 只会换账号，
 * 页面/产品线仍然停在原来那个（URL 都不变）。所以：
 *   切账号 = navigate ?aavid=<目标> 后比对页头 ID；
 *   切产品线 = JS 点顶部导航「全域投放」/「乘方」，再点「推直播间」tab。
 */
import { expr } from './expr-util.mjs'
import { sleep, connect, listPages, createTab } from './cdp-lib.mjs'
import { ensureLoaded, pollUntil, dismissOverlays } from './page-lib.mjs'
import fs from 'node:fs'
import path from 'node:path'

// 详情页地址必须跟产品线一致：乘方（campaignType=1）的详情在 overall-prom/detail，
// 拿 uni-prom/detail 去开乘方计划会落不到详情（页头没有计划ID）→ 日志核对报 no-detail-head。
export const detailUrl = (acct, adId) => {
  const aavid = typeof acct === 'string' ? acct : acct.aavid
  const square = typeof acct === 'string' ? false : acct.entry === 'square'
  return square
    ? 'https://qianchuan.jinritemai.com/overall-prom/detail?aavid=' + aavid + '&adId=' + adId + '&campaignType=1'
    : 'https://qianchuan.jinritemai.com/uni-prom/detail?aavid=' + aavid + '&adId=' + adId
}
export const listUrl = (acct) => acct.entry === 'square'
  ? 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + acct.aavid + '&campaignType=1'
  : 'https://qianchuan.jinritemai.com/uni-prom?aavid=' + acct.aavid

export async function readAccount(page) {
  try { return JSON.parse(await page.eval(expr('account-info.js'))) } catch (e) { return { id: null, label: '', bodyIds: [] } }
}

export const rowsReady = async (page, layout) => {
  const o = JSON.parse(await page.eval(expr('row-state.js')))
  if (!o.hasAwemeCol || !o.rows.length || !o.iconsReady) return null
  if (layout && o.layout !== layout) return null
  return o
}

// ---------- 入口记录：首次进对 → 记 URL；以后先看，不对才切 ----------
let ENTRY_STATE_FILE = null
export function setEntryStateFile(f) { ENTRY_STATE_FILE = f }

function readEntryState() {
  try { return (ENTRY_STATE_FILE && fs.existsSync(ENTRY_STATE_FILE)) ? JSON.parse(fs.readFileSync(ENTRY_STATE_FILE, 'utf8')) : {} } catch (e) { return {} }
}
function writeEntryState(o) {
  try { if (!ENTRY_STATE_FILE) return; fs.mkdirSync(path.dirname(ENTRY_STATE_FILE), { recursive: true }); fs.writeFileSync(ENTRY_STATE_FILE, JSON.stringify(o, null, 2)) } catch (e) { /* 记录失败不影响巡航 */ }
}
const wantLayoutOf = (acct) => (acct.entry === 'square' ? 'square' : 'uni-prom')
const entryName = (acct) => (acct.entry === 'square' ? '乘方' : '全域')
function entryOfUrl(url) {
  const u = String(url || '')
  if (/\/detail/.test(u)) return null
  if (/\/overall-prom(\?|\/|$)/.test(u)) return 'square'
  if (/\/uni-prom(\?|\/|$)/.test(u)) return 'uni-prom'
  return null
}
function aavidOfUrl(url) {
  const m = String(url || '').match(/[?&]aavid=(\d+)/)
  return m ? m[1] : null
}
/** 四项验证：地址栏入口对 + 地址栏账号对 + 页内账号对 + 页面画完且是目标产品线 */
async function verifyEntry(page, acct) {
  const want = wantLayoutOf(acct)
  let url = ''
  try { url = String(await page.href()) } catch (e) { url = '' }
  const entry = entryOfUrl(url)
  const acc = await readAccount(page).catch(() => ({ id: null }))
  let rows = null
  try { rows = await rowsReady(page, want) } catch (e) { rows = null }
  const okUrl = entry === want && aavidOfUrl(url) === acct.aavid
  const okId = acc.id === acct.aavid
  const okRows = !!rows
  return {
    ok: okUrl && okId && okRows, url, entry, layout: rows ? rows.layout : null, id: acc.id,
    okUrl, okId, okRows,
    why: !okUrl ? (entry ? 'entry-wrong：' + entry + ' ≠ ' + want : 'url-not-list') : (!okId ? 'account-mismatch：' + (acc.id || '空') + ' ≠ ' + acct.aavid : 'not-ready'),
  }
}

/**
 * 去配置指定的入口（乘方/全域）：先看再切。
 *   当前页已经对 → 不导航；
 *   不对 → 先用记录里的 URL（同账号同入口）直接开，没记录才用配置算出的 listUrl；
 *   开了还不就绪 → 兜底走原流程（关弹窗 + 点导航）。
 * 只有四项验证全过才写记录，所以记录里一定是「真进对了」的那条地址。
 */
export async function gotoEntry(page, acct, say = () => {}) {
  const t0 = Date.now()
  const st = readEntryState()
  const rec = st[acct.aavid] || null
  const remember = (v) => {
    if (!v || !v.ok) return
    st[acct.aavid] = { navUrl: listUrl(acct), url: v.url, entry: acct.entry, layout: v.layout, ts: new Date().toISOString() }
    writeEntryState(st)
  }
  const v = await verifyEntry(page, acct)
  if (v.ok) {
    say('入口已就绪（未导航）：' + entryName(acct) + ' · 账号 ' + v.id + ' · 行 ' + v.layout)
    remember(v)
    return { ok: true, ms: Date.now() - t0, view: v, reused: true }
  }
  const target = listUrl(acct)
  void rec
  say('入口不对（' + v.why + '）→ 直接打开 ' + entryName(acct) + '：' + target.slice(0, 90))
  await page.send('Page.navigate', { url: target }).catch(() => {})
  const w = await pollUntil(async () => { const x = await verifyEntry(page, acct); return x.ok ? x : null }, 25000, 400)
  if (w.ok) {
    say('入口就绪 ' + Math.round(Date.now() - t0) + 'ms（未点导航）')
    remember(w.value)
    return { ok: true, ms: Date.now() - t0, view: w.value, reused: false }
  }
  say('直接打开没就绪 → 兜底：关弹窗 + 点导航「' + entryName(acct) + '」')
  const fb = await openEntry(page, acct, say)
  if (fb.ok) {
    const v2 = await verifyEntry(page, acct)
    if (v2.ok) remember(v2)
    return { ok: true, ms: Date.now() - t0, view: v2.ok ? v2 : fb.view, reused: false, fallback: true }
  }
  return { ok: false, ms: Date.now() - t0, why: v.why }
}

async function switchAccount(page, acct, say) {
  const aavid = acct.aavid
  const cur = await readAccount(page)
  if (cur.id === aavid) return { ok: true, ms: 0, from: cur.id }
  const t0 = Date.now()
  // 直接切到该账号目标产品线的列表页（不再先绕 /uni-prom 再点「乘方」）：慢机上那一步经常停在全域
  const url = listUrl(acct)
  await page.send('Page.navigate', { url }).catch(() => {})
  let r = await pollUntil(async () => { const a = await readAccount(page); return a.id === aavid ? a : null }, 12000, 300)
  if (!r.ok) {
    say('账号未切换成功，强制重载一次')
    await page.eval('location.replace(' + JSON.stringify(url) + '); "ok"').catch(() => {})
    r = await pollUntil(async () => { const a = await readAccount(page); return a.id === aavid ? a : null }, 15000, 300)
  }
  return { ok: r.ok, ms: Date.now() - t0, from: cur.id }
}

async function openEntry(page, acct, say) {
  const t0 = Date.now()
  const wantLayout = acct.entry === 'square' ? 'square' : 'uni-prom'
  const navText = acct.entry === 'square' ? '乘方' : '全域投放'
  for (let attempt = 1; attempt <= 2; attempt++) {
    const before = await rowsReady(page, wantLayout).catch(() => null)
    if (before) return { ok: true, ms: Date.now() - t0, view: before, attempt }
    await dismissOverlays(page, say)
    const nav = await page.eval(expr('nav-click.js', { '{{TEXT}}': navText })).catch(() => 'err')
    say('点导航「' + navText + '」→ ' + nav)
    await sleep(1800)
    if (acct.entry !== 'square') {
      const tab = await page.eval(expr('tab.js')).catch(() => 'err')
      if (tab === 'clicked') await sleep(1500)
    }
    const load = await ensureLoaded(page, { ready: async () => rowsReady(page, wantLayout), timeoutMs: 12000, retries: 0, say })
    if (load.ok) return { ok: true, ms: Date.now() - t0, view: load.value, attempt }
  }
  return { ok: false, ms: Date.now() - t0 }
}

/**
 * 每个账号一个独立标签页：能复用就复用（URL 里带该账号 aavid 且停在列表页），
 * 没有再新建一个。这样多账号并行巡航不需要来回切换账号。
 */
export async function ensureTabFor(acct, say = () => {}) {
  const t0 = Date.now()
  const pages = await listPages()
  // 同一账号可能同时有全域与乘方两条产品线 → 标签页要按 entry 区分，否则会抢同一个标签
  const wantPath = acct.entry === 'square' ? /\/overall-prom/ : /\/uni-prom/
  const hit = pages.find((p) => p.type === 'page'
    && (p.url || '').includes('aavid=' + acct.aavid)
    && wantPath.test(p.url || '')
    && !/\/detail/.test(p.url || ''))
  let page
  if (hit) {
    page = await connect('jinritemai', { id: hit.id })
    say('复用标签页 ' + acct.key + '：' + (hit.title || hit.url || '').slice(0, 40))
  } else {
    // 兜底一：同账号已有千川页（停在 home / 详情 / 其它入口）→ 复用并导航到列表。
    // 目的：标签页渲染异常时不要再每轮新建一个空白页（11-30 曾堆出 61 个空白页的死循环）。
    // 只复用自己的 aavid，绝不抢其它账号的标签页。
    const same = pages.find((p) => p.type === 'page'
      && (p.url || '').includes('aavid=' + acct.aavid)
      && /qianchuan\.jinritemai\.com/.test(p.url || ''))
    if (same) {
      page = await connect('jinritemai', { id: same.id })
      say('复用同账号已有页（' + acct.key + '，导航到列表）：' + (same.url || '').slice(0, 40))
      await page.send('Page.navigate', { url: listUrl(acct) }).catch(() => {})
      await pollUntil(async () => {
        const now = await listPages()
        const h = now.find((p) => p.id === same.id)
        return h && wantPath.test(h.url || '') ? h : null
      }, 8000, 300)
    } else {
      const id = await createTab(listUrl(acct))
      let found = null
      for (let i = 0; i < 40 && !found; i++) {
        await sleep(150)
        const now = await listPages()
        found = now.find((p) => p.id === id || ((p.type === 'page') && (p.url || '').includes('aavid=' + acct.aavid) && wantPath.test(p.url || '')))
      }
      if (!found) throw new Error('新建标签页失败（' + acct.key + '）')
      page = await connect('jinritemai', { id: found.id })
      say('新建标签页 ' + acct.key + '：' + (found.url || '').slice(0, 60))
    }
  }
  say('标签页就绪 ' + Math.round(Date.now() - t0) + 'ms')
  return page
}

/** 确保当前会话在指定账号 + 指定产品线列表页 */
export async function ensureAccount(page, acct, say = () => {}) {
  const t0 = Date.now()
  const sw = await switchAccount(page, acct, say)
  if (!sw.ok) return { ok: false, ms: Date.now() - t0, err: 'switch-failed', account: await readAccount(page) }
  const entry = await gotoEntry(page, acct, say)
  const account = await readAccount(page)
  return {
    ok: entry.ok && account.id === acct.aavid,
    ms: Date.now() - t0,
    account,
    view: entry.view,
    switched: sw.ms > 0,
    entryMs: entry.ms,
    err: entry.ok ? (account.id === acct.aavid ? undefined : 'account-mismatch') : 'entry-not-ready',
  }
}
