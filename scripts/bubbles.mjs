// bubbles.mjs — 千川 v2 · 气泡弹窗清理层（不改技能脚本）
// 千川/巨量每台新机器、每个新账户都会弹一堆新手引导（shepherd 全屏遮罩、shadow DOM 气泡、aurora 遮罩），
// 它们会吞掉技能脚本的点击。处置规则来自 v1 记录：
//   assets/cf-product/references/03-弹窗处理.md —— 默认关闭、不读内容、不点引导里的主按钮。
// 关闭优先顺序（用户 2026-12-05 确认）：气泡右上角「关闭」> 跳过 > 我知道了 > 知道了。
// 做法：
//   1) 先按坐标点「关闭」：只在小型浮层（宽高 ≤700）的右上角找，抽屉（drawer）里的关闭一律不点
//   2) 没有可点的关闭，再点 跳过 / 跳过引导 / 我知道了 / 知道了 / 不再提示
//   3) 每轮之后删掉 shepherd 遮罩与已知 mask（纯引导层，删了不影响业务）
//   4) 仍然挡着：按 Esc → 点空白处 → 还挡着就截图 + 存结构到 <数据目录>/logs/bubble-blocked-*.png/.json，
//      交给「截图 → 分析 → 处理 → 更新记录（references/03-弹窗处理.md）」这条路，不盲试。
// 绝不去点「下一步 / 确定 / 提交 / 删除」这类会推进业务的按钮。

import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'

const SKIP_TEXTS = ['跳过', '跳过引导', '我知道了', '知道了', '不再提示']
const CLOSE_TEXTS = ['关闭', '关闭弹窗']
const BLOCK_SELECTORS = ['.ovui-popup__mask', '.aurora-qc-modal-mask', '.shepherd-modal-overlay-container', '.shepherd-modal-is-visible']

const PURGE_JS = '(() => {' +
  ' const SEL = ".shepherd-modal-overlay-container,.shepherd-element,.shepherd-target,.shepherd-modal-is-visible,[class*=shepherd]";' +
  ' let removed = 0;' +
  ' document.querySelectorAll(SEL).forEach((n) => { try { n.remove(); removed++ } catch (e) {} });' +
  ' for (const sel of ' + JSON.stringify(BLOCK_SELECTORS) + ') {' +
  '   document.querySelectorAll(sel).forEach((n) => { try { n.remove(); removed++ } catch (e) {} });' +
  ' }' +
  ' return removed;' +
  '})()'

// 找候选：type=close 的排前面（右上角关闭），type=skip 的排后面
const FIND_JS = `(() => {
  const CLOSE = ${JSON.stringify(CLOSE_TEXTS)};
  const SKIP = ${JSON.stringify(SKIP_TEXTS)};
  const out = [];
  const seen = new Set();
  const inDrawer = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const cls = (n.getAttribute && (n.getAttribute('class') || '')) || '';
      if (/drawer|side-panel|oc-drawer/i.test(cls)) return true;
    }
    return false;
  };
  const labelOf = (el) => {
    const t = (el.textContent || '').trim().replace(/\s+/g, ' ');
    let a = '';
    try { a = String((el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title') || '')) || '').trim(); } catch (e) {}
    return { text: t, aria: a };
  };
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 3 && r.height > 3)) return null;
    if (r.left < -2 || r.top < -2 || r.right > innerWidth + 2 || r.bottom > innerHeight + 2) return null;
    return r;
  };
  const popupOf = (el) => {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
      const b = n.getBoundingClientRect();
      if (b.width < 120 || b.height < 60) continue;
      if (b.width > 700 || b.height > 700) return null;
      return b;
    }
    return null;
  };
  const push = (type, text, r) => {
    out.push({ type, text: text, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
  };
  const walk = (root, depth) => {
    if (!root || depth > 8) return;
    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (const el of all) {
      if (!seen.has(el)) {
        seen.add(el);
        if (!inDrawer(el)) {
          const lb = labelOf(el);
          const cls = String((el.getAttribute && el.getAttribute('class')) || '');
          const iconClose = /(?:^|[\s-_])(?:close|closebtn|close-btn|close-icon|icon-close|btn-close)(?:$|[\s-_])/i.test(cls.replace(/\s+/g, ' '));
          const isClose = CLOSE.indexOf(lb.text) >= 0 || CLOSE.indexOf(lb.aria) >= 0 || (lb.aria && lb.aria.indexOf('关闭') === 0) || (iconClose && lb.text.length <= 4);
          const leaf = el.childElementCount === 0;
          const isSkip = !isClose && lb.text.length <= 20 && SKIP.some((t) => lb.text === t || (leaf && lb.text.indexOf(t) === 0));
          if (isClose || isSkip) {
            const r = boxOf(el);
            if (r) {
              const small = r.width <= 80 && r.height <= 80;
              if (isClose) {
                const p = popupOf(el);
                if (p) {
                  const cx = r.left + r.width / 2;
                  const cy = r.top + r.height / 2;
                  if ((cx > p.left + p.width / 2 && cy < p.top + p.height / 2) || small) push('close', lb.text || lb.aria, r);
                } else if (small) {
                  push('close', lb.text || lb.aria, r);
                }
              } else {
                push('skip', lb.text, r);
              }
            }
          }
        }
      }
      if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
    }
  };
  walk(document, 0);
  // 2026-12-06 登记 P10（ian 编号；上游同批 P6/P7 是平台公告横幅与编辑页蓝卡）：乘方「联盟合作达人自动投」推广弹窗（.tools-vmok-plugin-modal__wrap）
  // 关闭按钮 .tools-vmok-plugin-modal__close-icon 是 24×24 的无文字 div，被通用规则的小尺寸过滤挡掉，单独兜一层
  for (const el of document.querySelectorAll('.tools-vmok-plugin-modal__close-icon, [class*="vmok-plugin-modal"][class*="close-icon"]')) {
    if (seen.has(el) || inDrawer(el)) continue;
    seen.add(el);
    const r = el.getBoundingClientRect();
    if (!(r.width > 3 && r.height > 3)) continue;
    if (r.left < -2 || r.top < -2 || r.right > innerWidth + 2 || r.bottom > innerHeight + 2) continue;
    push('close', '弹窗关闭', r);
  }
  out.sort((a, b) => (a.type === b.type ? 0 : a.type === 'close' ? -1 : 1));
  return out.slice(0, 10);
})()`

// 记录里没有的新弹窗：判断「鼠标点下去会被谁接住」——中心点是遮罩/大浮层就算被挡
const BLOCKER_JS = `(() => {
  if (!document.body) return { blocked: false };
  const el = document.elementFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2));
  if (!el) return { blocked: false };
  let n = el;
  while (n && n !== document.documentElement) {
    const cs = getComputedStyle(n);
    const cls = String((n.getAttribute && n.getAttribute('class')) || '');
    if ((cs.position === 'fixed' || cs.position === 'absolute') && cs.pointerEvents !== 'none') {
      const r = n.getBoundingClientRect();
      const big = r.width >= innerWidth * 0.6 && r.height >= innerHeight * 0.6;
      const maskLike = /mask|overlay|modal|dialog|shepherd|guide|popup/i.test(cls);
      const z = Number(cs.zIndex) || 0;
      let alpha = 0;
      const m = /rgba?\(([^)]+)\)/.exec(String(cs.backgroundColor || ''));
      if (m) { const parts = m[1].split(',').map((x) => Number(x.trim())); alpha = parts.length > 3 ? parts[3] : 1; }
      if (big && !/drawer/i.test(cls) && (maskLike || (z >= 1000 && alpha > 0.05 && alpha < 0.95))) {
        return { blocked: true, cls: cls.slice(0, 80), tag: String(n.tagName || '') };
      }
    }
    n = n.parentElement;
  }
  return { blocked: false, tag: String(el.tagName || ''), cls: String((el.getAttribute && el.getAttribute('class')) || '').slice(0, 60) };
})()`

// 找一个可以当「空白处」点的位置：命中 body/html 或遮罩本身
const BLANK_JS = `(() => {
  const pts = [[Math.round(innerWidth / 2), Math.round(innerHeight * 0.08)], [12, 12], [innerWidth - 12, 12]];
  for (const p of pts) {
    const el = document.elementFromPoint(p[0], p[1]);
    if (!el) continue;
    const tag = String(el.tagName || '');
    const cls = String((el.getAttribute && el.getAttribute('class')) || '');
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const bigLayer = (cs.position === 'fixed' || cs.position === 'absolute') && r.width >= innerWidth * 0.6 && r.height >= innerHeight * 0.6 && cs.pointerEvents !== 'none';
    if (/^(BODY|HTML)$/.test(tag) || /mask|overlay|shepherd/i.test(cls) || bigLayer) return { x: p[0], y: p[1] };
  }
  return null;
})()`

// 挡住的浮层：把截图 + 结构存到 <数据目录>/logs/，给「截图 → 分析 → 处理 → 更新记录」用
const DUMP_JS = `(() => {
  const el = document.elementFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2));
  if (!el) return null;
  let n = el;
  while (n && n !== document.documentElement) {
    const cs = getComputedStyle(n);
    const r = n.getBoundingClientRect();
    if ((cs.position === 'fixed' || cs.position === 'absolute') && r.width >= innerWidth * 0.6 && r.height >= innerHeight * 0.6 && cs.pointerEvents !== 'none' && !/drawer/i.test(String(n.getAttribute('class') || ''))) {
      const texts = [];
      for (const c of n.querySelectorAll('button,[role=button],a,span,div,i')) {
        const t = (c.textContent || '').trim().replace(/\s+/g, ' ');
        if (t && t.length <= 12 && texts.indexOf(t) < 0 && texts.length < 20) texts.push(t);
      }
      const shadow = [];
      for (const c of n.querySelectorAll('*')) if (c.shadowRoot) shadow.push(String(c.tagName || ''));
      return { cls: String(n.getAttribute('class') || ''), tag: String(n.tagName || ''), z: cs.zIndex, bg: cs.backgroundColor, texts: texts, shadowRoots: shadow.slice(0, 5), html: String(n.outerHTML || '').slice(0, 3000) };
    }
    n = n.parentElement;
  }
  return { cls: String((el.getAttribute && el.getAttribute('class')) || ''), tag: String(el.tagName || ''), texts: [(el.textContent || '').trim().slice(0, 40)], html: String(el.outerHTML || '').slice(0, 1500) };
})()`

function dataLogDir() {
  const base = process.env.QCV2_DATA || path.join(homedir(), '.qianchuan-cruise-v2')
  return path.join(base, 'logs')
}

function saveBlockedArtifacts(shot, dump) {
  try {
    const dir = dataLogDir()
    mkdirSync(dir, { recursive: true })
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const base = path.join(dir, 'bubble-blocked-' + ts)
    const out = { at: new Date().toISOString(), blocker: dump || null }
    if (shot && shot.data) { writeFileSync(base + '.png', Buffer.from(shot.data, 'base64')); out.png = base + '.png' }
    writeFileSync(base + '.json', JSON.stringify(out, null, 2))
    out.json = base + '.json'
    return out
  } catch (err) {
    return { error: err.message }
  }
}

function httpJson(url, timeoutMs) {
  return fetch(url, { signal: AbortSignal.timeout(timeoutMs || 1500) }).then((r) => r.json())
}

export async function listPages(port, timeoutMs) {
  const list = await httpJson('http://127.0.0.1:' + port + '/json/list', timeoutMs)
  return (Array.isArray(list) ? list : []).filter((p) => p && p.type === 'page' && p.webSocketDebuggerUrl)
}

function openSocket(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const timer = setTimeout(() => { try { ws.close() } catch (e) {} reject(new Error('CDP 连接超时')) }, timeoutMs || 2500)
    ws.onopen = () => { clearTimeout(timer); resolve(ws) }
    ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP 连接失败')) }
  })
}

function rpc(ws, id, method, params) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(method + ' 超时')), 2500)
    const onMsg = (ev) => {
      let msg
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '') } catch (e) { return }
      if (!msg || msg.id !== id) return
      clearTimeout(timer)
      ws.removeEventListener('message', onMsg)
      msg.error ? reject(new Error(method + ': ' + msg.error.message)) : resolve(msg.result)
    }
    ws.addEventListener('message', onMsg)
    ws.send(JSON.stringify({ id, method, params: params || {} }))
  })
}

export async function sweepPage(page, label, opts) {
  const quiet = !!(opts && opts.log === false)
  let ws
  const stat = { url: page.url, removed: 0, bubbles: 0, closed: 0, skipped: 0, escaped: 0, blankClicks: 0, clicked: [] }
  try {
    ws = await openSocket(page.webSocketDebuggerUrl)
    let id = 1
    const ev = async (expr) => {
      const r = await rpc(ws, id++, 'Runtime.evaluate', { expression: expr, returnByValue: true })
      return r && r.result ? r.result.value : undefined
    }
    const clickAt = async (x, y) => {
      await rpc(ws, id++, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await rpc(ws, id++, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
      await rpc(ws, id++, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    }
    const pressEsc = async () => {
      const base = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }
      await rpc(ws, id++, 'Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base))
      await rpc(ws, id++, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base))
    }
    const closeRound = async () => {
      const hits = (await ev(FIND_JS)) || []
      if (!Array.isArray(hits) || !hits.length) return 0
      const closes = hits.filter((h) => h.type === 'close')
      const targets = closes.length ? closes.slice(0, 3) : hits.filter((h) => h.type === 'skip').slice(0, 4)
      for (const hit of targets) {
        await clickAt(hit.x, hit.y)
        stat.bubbles += 1
        if (hit.type === 'close') stat.closed += 1; else stat.skipped += 1
        const tag = (hit.type === 'close' ? '关闭：' : '跳过：') + hit.text
        if (stat.clicked.indexOf(tag) < 0) stat.clicked.push(tag)
      }
      return targets.length
    }
    stat.removed = Number(await ev(PURGE_JS)) || 0
    // 1) 记录里的形态：右上角关闭 > 跳过 > 我知道了
    for (let round = 0; round < 3; round++) {
      const n = await closeRound()
      if (!n) break
      await new Promise((r) => setTimeout(r, 400))
    }
    stat.removed += Number(await ev(PURGE_JS)) || 0
    // 2) 记录里没有的新弹窗：先 Esc，再点空白处；仍然挡着就报出来，不盲试
    let blk = (await ev(BLOCKER_JS)) || {}
    if (blk.blocked) {
      stat.blockedBefore = { cls: blk.cls, tag: blk.tag }
      await pressEsc()
      stat.escaped = 1
      await new Promise((r) => setTimeout(r, 500))
      stat.removed += Number(await ev(PURGE_JS)) || 0
      await closeRound()
      blk = (await ev(BLOCKER_JS)) || {}
      if (blk.blocked) {
        const pt = await ev(BLANK_JS)
        if (pt) {
          await clickAt(pt.x, pt.y)
          stat.blankClicks = 1
          await new Promise((r) => setTimeout(r, 400))
          stat.removed += Number(await ev(PURGE_JS)) || 0
          await closeRound()
          blk = (await ev(BLOCKER_JS)) || {}
        }
      }
      if (blk.blocked) {
        stat.blockedAfter = { cls: blk.cls, tag: blk.tag }
        let shot = null
        try { shot = await rpc(ws, id++, 'Page.captureScreenshot', { format: 'png' }) } catch (e) {}
        const dump = await ev(DUMP_JS).catch(() => null)
        stat.artifacts = saveBlockedArtifacts(shot, dump)
      }
    }
  } catch (err) {
    stat.error = err.message
  } finally {
    try { if (ws) ws.close() } catch (e) {}
  }
  if (!quiet && (stat.removed || stat.bubbles || stat.error || stat.blockedAfter || stat.escaped)) {
    const bits = []
    if (stat.bubbles) bits.push('关掉 ' + stat.bubbles + ' 个气泡（' + stat.clicked.join('，') + '）')
    if (stat.removed) bits.push('清掉 ' + stat.removed + ' 个引导遮罩')
    if (stat.escaped) bits.push('按 Esc 收掉没关闭按钮的浮层')
    if (stat.blankClicks) bits.push('点空白处收浮层')
    if (stat.blockedAfter) bits.push('⚠ 还有浮层挡着（' + (stat.blockedAfter.cls || stat.blockedAfter.tag) + '）→ 截图与结构已存 ' + ((stat.artifacts && stat.artifacts.png) || (stat.artifacts && stat.artifacts.json) || '(存盘失败)'))
    if (stat.error) bits.push('跳过：' + stat.error)
    if (bits.length) console.log('[v2] 气泡清理' + (label ? '（' + label + '）' : '') + '：' + bits.join('，'))
  }
  return stat
}

export async function sweepPort(port, label, opts) {
  let pages = []
  try { pages = await listPages(port) } catch (err) { return { pages: 0, removed: 0, bubbles: 0, error: err.message } }
  const out = { pages: pages.length, removed: 0, bubbles: 0, closed: 0, skipped: 0, details: [] }
  for (const page of pages) {
    if (!/^https?:/i.test(String(page.url || ''))) continue
    const st = await sweepPage(page, label, opts)
    out.removed += st.removed
    out.bubbles += st.bubbles
    out.closed += st.closed || 0
    out.skipped += st.skipped || 0
    out.details.push(st)
  }
  return out
}

// 技能跑的过程中每 intervalMs 扫一次（unref：不会拖住进程退出）
export function startWatcher(port, opts) {
  const o = opts || {}
  const intervalMs = o.intervalMs || 4000
  let running = false
  let stopped = false
  let lastKey = ''
  const tick = async () => {
    if (running || stopped) return
    running = true
    try {
      const st = await sweepPort(port, o.label, { log: false })
      const blockedKey = (st.details || []).map((d) => (d.blockedAfter ? d.blockedAfter.cls || d.blockedAfter.tag : '')).filter(Boolean).join('|')
      const workKey = [st.bubbles, st.removed, blockedKey].join('/')
      if (workKey !== lastKey && (st.bubbles || st.removed || blockedKey)) {
        lastKey = workKey
        const bits = []
        if (st.bubbles) bits.push('关掉 ' + st.bubbles + ' 个气泡')
        if (st.removed) bits.push('清掉 ' + st.removed + ' 个引导遮罩')
        if (blockedKey) bits.push('⚠ 还有浮层挡着（' + blockedKey + '）→ 需要人工看一眼截图')
        console.log('[v2] 气泡清理' + (o.label ? '（' + o.label + '）' : '') + '：' + bits.join('，'))
      }
    } catch (e) {} finally { running = false }
  }
  const timer = setInterval(tick, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  const first = setTimeout(tick, 800)
  if (typeof first.unref === 'function') first.unref()
  return () => { stopped = true; clearInterval(timer); clearTimeout(first) }
}
