// bubbles.mjs — 千川 v2 · 气泡弹窗清理层（不改技能脚本）
// 千川/巨量每台新机器、每个新账户都会弹一堆新手引导（shepherd 全屏遮罩、shadow DOM 气泡、aurora 遮罩），
// 它们会吞掉技能脚本的点击。处置规则来自 v1 记录：
//   assets/cf-product/references/03-弹窗处理.md —— 默认关闭、不读内容、不点引导里的主按钮。
// 关闭优先顺序（用户 2026-12-05 确认）：气泡右上角「关闭」> 跳过 > 我知道了 > 知道了。
// 做法：
//   1) 先按坐标点「关闭」：只在小型浮层（宽高 ≤700）的右上角找，抽屉（drawer）里的关闭一律不点
//   2) 没有可点的关闭，再点 跳过 / 跳过引导 / 我知道了 / 知道了 / 不再提示
//   3) 每轮之后删掉 shepherd 遮罩与已知 mask（纯引导层，删了不影响业务）
// 绝不去点「下一步 / 确定 / 提交 / 删除」这类会推进业务的按钮。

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
    const t = (el.textContent || '').trim().replace(/\\s+/g, ' ');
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
          const isClose = CLOSE.indexOf(lb.text) >= 0 || CLOSE.indexOf(lb.aria) >= 0 || (lb.aria && lb.aria.indexOf('关闭') === 0);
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
  out.sort((a, b) => (a.type === b.type ? 0 : a.type === 'close' ? -1 : 1));
  return out.slice(0, 10);
})()`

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

export async function sweepPage(page, label) {
  let ws
  const stat = { url: page.url, removed: 0, bubbles: 0, closed: 0, skipped: 0, clicked: [] }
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
    stat.removed = Number(await ev(PURGE_JS)) || 0
    for (let round = 0; round < 3; round++) {
      const hits = (await ev(FIND_JS)) || []
      if (!Array.isArray(hits) || !hits.length) break
      const closes = hits.filter((h) => h.type === 'close')
      const targets = closes.length ? closes.slice(0, 3) : hits.filter((h) => h.type === 'skip').slice(0, 4)
      if (!targets.length) break
      for (const hit of targets) {
        await clickAt(hit.x, hit.y)
        stat.bubbles += 1
        if (hit.type === 'close') stat.closed += 1; else stat.skipped += 1
        const tag = (hit.type === 'close' ? '关闭：' : '跳过：') + hit.text
        if (stat.clicked.indexOf(tag) < 0) stat.clicked.push(tag)
      }
      await new Promise((r) => setTimeout(r, 400))
    }
    stat.removed += Number(await ev(PURGE_JS)) || 0
  } catch (err) {
    stat.error = err.message
  } finally {
    try { if (ws) ws.close() } catch (e) {}
  }
  if (stat.removed || stat.bubbles || stat.error) {
    const bits = []
    if (stat.bubbles) bits.push('关掉 ' + stat.bubbles + ' 个气泡（' + stat.clicked.join('，') + '）')
    if (stat.removed) bits.push('清掉 ' + stat.removed + ' 个引导遮罩')
    if (stat.error) bits.push('跳过：' + stat.error)
    if (bits.length) console.log('[v2] 气泡清理' + (label ? '（' + label + '）' : '') + '：' + bits.join('，'))
  }
  return stat
}

export async function sweepPort(port, label) {
  let pages = []
  try { pages = await listPages(port) } catch (err) { return { pages: 0, removed: 0, bubbles: 0, error: err.message } }
  const out = { pages: pages.length, removed: 0, bubbles: 0, closed: 0, skipped: 0, details: [] }
  for (const page of pages) {
    if (!/^https?:/i.test(String(page.url || ''))) continue
    const st = await sweepPage(page, label)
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
  const tick = async () => {
    if (running || stopped) return
    running = true
    try { await sweepPort(port, o.label) } catch (e) {} finally { running = false }
  }
  const timer = setInterval(tick, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  const first = setTimeout(tick, 800)
  if (typeof first.unref === 'function') first.unref()
  return () => { stopped = true; clearInterval(timer); clearTimeout(first) }
}
