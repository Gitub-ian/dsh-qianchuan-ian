(function () {
  'use strict'
  var S = null
  function $(sel) { return document.querySelector(sel) }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    })
  }
  var toastTimer = null
  function toast(msg, isErr) {
    var el = $('#toast')
    el.textContent = msg
    el.className = 'toast' + (isErr ? ' err' : '')
    el.hidden = false
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(function () { el.hidden = true }, isErr ? 6000 : 3200)
  }
  async function api(path, body, raw) {
    var init = {}
    if (raw) {
      init.method = 'POST'
      init.headers = { 'content-type': 'application/octet-stream' }
      init.body = raw
    } else if (body !== undefined) {
      init.method = 'POST'
      init.headers = { 'content-type': 'application/json' }
      init.body = JSON.stringify(body)
    }
    var res = await fetch(path, init)
    var text = await res.text()
    var data
    try { data = text ? JSON.parse(text) : {} } catch (e) { data = { ok: false, error: text } }
    if (!res.ok || data.ok === false) throw new Error(data.error || data.reason || ('HTTP ' + res.status))
    return data
  }
  function hint(sel, text, kind) {
    var el = $(sel)
    el.textContent = text || ''
    el.className = 'hint' + (kind ? ' ' + kind : '')
  }
  function control(kind, row) {
    var el
    if (row.type === 'enum') {
      el = document.createElement('select')
      el.add(new Option('（未选）', ''))
      ;(row.options || []).forEach(function (o) {
        var op = new Option(o.label, o.key)
        if (row.raw === o.key) op.selected = true
        el.add(op)
      })
    } else if (row.type === 'bool') {
      el = document.createElement('input')
      el.type = 'checkbox'
      el.checked = row.raw === true
    } else if (row.type === 'accounts' || row.type === 'liveAccounts') {
      el = document.createElement('textarea')
      el.rows = row.type === 'liveAccounts' ? 4 : 2
      el.placeholder = row.type === 'liveAccounts' ? '示例账户 / 1000000000000001 / 乘方 / 抖音号A,抖音号B' : '示例账户 / 1000000000000001'
      el.value = row.raw || ''
    } else if (row.type === 'list') {
      el = document.createElement('input')
      el.type = 'text'
      el.value = row.raw || ''
      el.placeholder = '5,15,30,45,55'
    } else if (row.type === 'number') {
      el = document.createElement('input')
      el.type = 'number'
      el.step = 'any'
      el.value = row.raw === '' ? '' : row.raw
    } else {
      el = document.createElement('input')
      el.type = 'text'
      el.value = row.raw || ''
    }
    el.dataset.kind = kind
    el.dataset.key = row.key
    el.dataset.type = row.type
    el.dataset.required = row.required ? '1' : ''
    return el
  }
  function renderForms() {
    var box = $('#forms')
    box.innerHTML = ''
    var skills = (S.overview && S.overview.skills) || []
    if (!skills.length) { box.innerHTML = '<p class="hint">先在 ① 里选一条或两条产品线。</p>'; return }
    skills.forEach(function (sk) {
      var sec = document.createElement('div')
      sec.className = 'skill'
      var h = document.createElement('h3')
      h.textContent = sk.title
      var c = document.createElement('p')
      c.className = 'count'
      c.textContent = '已答 ' + sk.answered + ' / ' + sk.total
      sec.appendChild(h)
      sec.appendChild(c)
      ;(sk.rows || []).forEach(function (row) {
        var wrap = document.createElement('div')
        wrap.className = 'field'
        var label = document.createElement('label')
        label.innerHTML = esc(row.label) + (row.required ? '<span class="req">*</span>' : '') + (row.ask ? '<span class="ask">' + esc(row.ask) + '</span>' : '')
        var holder = document.createElement('div')
        var el = control(sk.kind, row)
        if (row.type === 'bool') {
          var chk = document.createElement('div')
          chk.className = 'check'
          chk.appendChild(el)
          var txt = document.createElement('span')
          txt.textContent = el.checked ? '要' : '不要'
          el.addEventListener('change', function () { txt.textContent = el.checked ? '要' : '不要' })
          chk.appendChild(txt)
          holder.appendChild(chk)
        } else {
          holder.appendChild(el)
        }
        wrap.appendChild(label)
        wrap.appendChild(holder)
        sec.appendChild(wrap)
      })
      box.appendChild(sec)
    })
  }
  function collect() {
    var out = {}
    var missing = []
    document.querySelectorAll('#forms [data-kind]').forEach(function (el) {
      var kind = el.dataset.kind
      var key = el.dataset.key
      var type = el.dataset.type
      var v
      if (type === 'bool') v = el.checked
      else v = String(el.value == null ? '' : el.value).trim()
      if (el.dataset.required === '1' && type !== 'bool' && v === '') {
        missing.push(key)
        return
      }
      if (type !== 'bool' && v === '') return
      if (!out[kind]) out[kind] = {}
      out[kind][key] = v
    })
    return { answers: out, missing: missing }
  }
  function renderTables() {
    var t = (S.overview && S.overview.tables) || {}
    var lib = t.lib || {}
    hint('#db-hint', '素材数据库 ' + (t.databaseRows || 0) + ' 行 · 素材库 ' + (lib.plans || 0) + ' 个计划 / ' + (lib.cards || 0) + ' 条素材')
  }
  function renderInstances() {
    var ul = $('#instances')
    ul.innerHTML = ''
    var list = S.instances || []
    if (!list.length) { ul.innerHTML = '<li class="empty">还没建实例。</li>'; return }
    var pending = {}
    var nb = S.next && S.next.action === 'bind' ? (S.next.instances || []) : []
    nb.forEach(function (x) { pending[x.id] = true })
    list.forEach(function (it) {
      var li = document.createElement('li')
      var kind = document.createElement('span')
      kind.className = 'kind'
      kind.textContent = it.kind === 'cf' ? '乘方' : '巡航'
      var id = document.createElement('span')
      id.className = 'id'
      id.textContent = it.id
      var name = document.createElement('span')
      name.textContent = it.name || it.awemeName || ''
      var port = document.createElement('span')
      port.className = 'port'
      port.textContent = '端口 ' + it.port
      var sp = document.createElement('span')
      sp.className = 'spacer'
      var btn = document.createElement('button')
      btn.className = 'btn'
      btn.textContent = it.listening ? '已在跑' : '打开浏览器'
      btn.addEventListener('click', async function () {
        btn.disabled = true
        try {
          var r = await api('/api/launch', { id: it.id })
          toast(r.listening ? '窗口已经打开了' : '浏览器已启动')
          await load()
        } catch (e) { toast(e.message, true) } finally { btn.disabled = false }
      })
      li.appendChild(kind)
      li.appendChild(id)
      li.appendChild(name)
      li.appendChild(port)
      li.appendChild(sp)
      li.appendChild(btn)
      if (pending[it.id]) li.appendChild(bindRow(it))
      ul.appendChild(li)
    })
  }
  function bindRow(it) {
    var box = document.createElement('div')
    box.className = 'bind'
    var a = document.createElement('input')
    a.type = 'text'
    var b = document.createElement('input')
    b.type = 'text'
    if (it.kind === 'cf') {
      a.placeholder = '账户ID（必填，地址栏 aavid=）'
      b.placeholder = '账户名（选填）'
    } else {
      a.placeholder = '抖音号名称（必填）'
      b.placeholder = '抖音号ID（选填）'
    }
    var go = document.createElement('button')
    go.className = 'btn primary'
    go.textContent = '绑定'
    go.addEventListener('click', async function () {
      var v1 = a.value.trim()
      var v2 = b.value.trim()
      if (!v1) { toast(it.kind === 'cf' ? '先填账户ID' : '先填抖音号名称', true); return }
      go.disabled = true
      try {
        var body = it.kind === 'cf' ? { id: it.id, aavid: v1, name: v2 } : { id: it.id, nickname: v1, awemeId: v2 }
        var r = await api('/api/bind', body)
        toast('已绑定：' + r.label)
        await load()
      } catch (e) { toast(e.message, true); go.disabled = false }
    })
    box.appendChild(a)
    box.appendChild(b)
    box.appendChild(go)
    return box
  }
  function render() {
    var dirName = String(S.dataDir || '').split(/[\\/]/).filter(Boolean).pop() || ''
    var parts = ['v' + (S.version || '?'), dirName, (S.instances || []).length + ' 个实例']
    $('#meta').textContent = parts.filter(Boolean).join(' · ')
    $('#badge-step').textContent = S.stepTitle || ('第 ' + S.step + ' 步')
    $('#badge-step').classList.add('on')
    var mode = (S.runstate && S.runstate.mode) || 'paused'
    $('#badge-runs').textContent = '总开关 ' + (mode === 'running' ? '运行中' : mode === 'paused' ? '已暂停' : mode)
    $('#badge-runs').classList.add('on')
    var mm = S.mode || ''
    var mn = $('#mode-name')
    if (mn) mn.textContent = mm === 'web' ? '网页式（本页填表）' : mm === 'chat' ? '对话式（在聊天里问我）' : '未选（本页保存即算网页式）'
    var mb = $('#btn-mode')
    if (mb) mb.textContent = mm === 'chat' ? '改成网页式' : '改成对话式'
    document.querySelectorAll('.choice').forEach(function (b) { b.classList.toggle('on', b.dataset.product === S.product) })
    $('#next-tip').textContent = (S.next && (S.next.prompt || S.next.stepTitle)) || ''
    renderForms()
    renderTables()
    renderInstances()
  }
  async function load() {
    try {
      S = await api('/api/state')
      if (!S.mode) { await api('/api/mode', { mode: 'web' }); S = await api('/api/state') }
      render()
    } catch (e) {
      $('#meta').textContent = '读不到配置：' + e.message
      toast(e.message, true)
    }
  }
  document.querySelectorAll('.choice').forEach(function (b) {
    b.addEventListener('click', async function () {
      try {
        await api('/api/product', { product: b.dataset.product })
        await load()
        toast('产品线已选')
      } catch (e) { toast(e.message, true) }
    })
  })
  var modeBtn = $('#btn-mode')
  if (modeBtn) modeBtn.addEventListener('click', async function () {
    var want = (S && S.mode) === 'chat' ? 'web' : 'chat'
    try {
      await api('/api/mode', { mode: want })
      await load()
      toast('配置方式已改成' + (want === 'web' ? '网页式' : '对话式'))
    } catch (e) { toast(e.message, true) }
  })
  $('#btn-save').addEventListener('click', async function () {
    var btn = this
    var got = collect()
    if (got.missing.length) { toast('还有必填项没填：' + got.missing.join(' / '), true); return }
    btn.disabled = true
    hint('#save-hint', '保存中…')
    try {
      var r = await api('/api/apply', { answers: got.answers })
      hint('#save-hint', '已写入 ' + r.written + ' 项', 'ok')
      toast('配置已保存')
      await load()
    } catch (e) {
      hint('#save-hint', e.message, 'err')
      toast(e.message, true)
    } finally { btn.disabled = false }
  })
  $('#btn-install').addEventListener('click', async function () {
    var btn = this
    var got = collect()
    if (got.missing.length) { toast('还有必填项没填：' + got.missing.join(' / '), true); return }
    btn.disabled = true
    hint('#install-hint', '安装中，可能要十几秒…')
    var out = $('#install-out')
    try {
      var r = await api('/api/install', { product: S && S.product, answers: got.answers })
      hint('#install-hint', '装完了：写入 ' + r.written + ' 项 · 新建 ' + (r.created || 0) + ' 个实例', 'ok')
      out.hidden = false
      out.textContent = (r.log || []).join('\n')
      toast('安装完成')
      await load()
    } catch (e) {
      hint('#install-hint', e.message, 'err')
      toast(e.message, true)
    } finally { btn.disabled = false }
  })
  async function importFile(file) {
    if (!file) return
    if (!/\.xlsx$/i.test(file.name)) { toast('只认 .xlsx', true); return }
    hint('#db-hint', '导入中…')
    try {
      var r = await api('/api/import?name=' + encodeURIComponent(file.name), undefined, file)
      var extra = r.wl && r.wl.ok ? ' · 白名单 ' + r.wl.stat.titles + ' 条' : ''
      hint('#db-hint', '导入完成：新增 ' + r.merged.added + ' 条 · 更新 ' + r.merged.updated + ' 条 · 共 ' + r.merged.total + ' 条' + extra, 'ok')
      toast('素材数据库已更新')
      await load()
    } catch (e) { hint('#db-hint', e.message, 'err'); toast(e.message, true) }
  }
  $('#drop').addEventListener('click', function () { $('#file').click() })
  $('#file').addEventListener('change', function () { importFile(this.files && this.files[0]) })
  ;['dragenter', 'dragover'].forEach(function (ev) {
    $('#drop').addEventListener(ev, function (e) { e.preventDefault(); this.classList.add('over') })
  })
  ;['dragleave', 'drop'].forEach(function (ev) {
    $('#drop').addEventListener(ev, function (e) { e.preventDefault(); this.classList.remove('over') })
  })
  $('#drop').addEventListener('drop', function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
    importFile(f)
  })
  $('#btn-wl').addEventListener('click', async function () {
    this.disabled = true
    try {
      var r = await api('/api/whitelist', {})
      hint('#db-hint', '白名单已重建：' + r.stat.titles + ' 条标题（ROI > ' + r.roiGt + '）', 'ok')
      toast('白名单已重建')
      await load()
    } catch (e) { hint('#db-hint', e.message, 'err'); toast(e.message, true) } finally { this.disabled = false }
  })
  async function setRun(mode) {
    try {
      var r = await api('/api/runstate', { mode: mode })
      hint('#run-hint', '总开关：' + (mode === 'running' ? '运行中' : '已暂停'), 'ok')
      toast(r.note || '已切换')
      await load()
    } catch (e) { hint('#run-hint', e.message, 'err'); toast(e.message, true) }
  }
  $('#btn-run').addEventListener('click', function () { setRun('running') })
  $('#btn-pause').addEventListener('click', function () { setRun('paused') })
  $('#btn-check').addEventListener('click', async function () {
    this.disabled = true
    var out = $('#check-out')
    try {
      var r = await api('/api/check', {})
      out.hidden = false
      out.textContent = r.text
    } catch (e) { out.hidden = false; out.textContent = e.message; toast(e.message, true) } finally { this.disabled = false }
  })
  load()
})()
