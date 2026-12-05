/**
 * 猫的画笔 · 前端面板（原生 DOM）
 *
 * 和「猫的时钟」「猫的内心」同一个级别：不依赖 React / 插槽 / 构建链。
 * 一个浮动的猫爪钮，点开就是画图面板：写描述、选尺寸、点画。
 * 走的是自己插件挂在宿主上的 /maomao-draw/api/* 路由。
 *
 * 定位：与宿主自带的面板同级——原生 DOM、零构建链、随页面注入即用。
 */
;(() => {
  if (window.__maomaoDrawLoaded) return
  window.__maomaoDrawLoaded = true

  const API = '/maomao-draw/api'
  const SIZES = [
    ['1024x1024', '方形 · 头像/插画'],
    ['1280x768', '横向 · 场景'],
    ['768x1280', '竖向 · 立绘'],
    ['1024x1536', '竖长 · 手机壁纸'],
    ['1536x1024', '横长 · 桌面壁纸'],
  ]

  const css = `
  #md-dot{position:fixed;left:66px;bottom:18px;z-index:2147483000;width:38px;height:38px;
    border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;
    background:rgba(24,24,28,.92);border:1px solid rgba(255,255,255,.14);color:#ffcf7a;
    font-size:16px;line-height:1;box-shadow:0 6px 20px rgba(0,0,0,.35);user-select:none;
    transition:transform .15s ease, box-shadow .15s ease}
  #md-dot:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(0,0,0,.45)}
  #md-dot.busy{color:#9ad0ff;animation:md-pulse 1.2s ease-in-out infinite}
  @keyframes md-pulse{0%,100%{opacity:.55}50%{opacity:1}}
  #md-panel{position:fixed;left:18px;bottom:66px;z-index:2147483000;width:min(560px,94vw);
    max-height:82vh;overflow:auto;box-sizing:border-box;
    background:rgba(22,22,26,.97);border:1px solid rgba(255,255,255,.12);border-radius:14px;
    padding:14px 15px 12px;color:#dcdce2;font:13px/1.55 -apple-system,BlinkMacSystemFont,
    "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 18px 48px rgba(0,0,0,.5);
    display:none;backdrop-filter:blur(8px)}
  #md-panel.open{display:block}
  #md-panel .md-head{display:flex;align-items:baseline;justify-content:space-between;
    margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,.08)}
  #md-panel .md-title{color:#ffcf7a;font-weight:600;letter-spacing:.3px}
  #md-panel .md-x{color:#7a7a86;cursor:pointer;padding:0 3px;font-size:14px}
  #md-panel .md-x:hover{color:#dcdce2}
  #md-panel .md-lb{color:#8b8b99;font-size:10.5px;letter-spacing:.5px;
    text-transform:uppercase;margin:9px 0 4px}
  #md-panel textarea{width:100%;box-sizing:border-box;min-height:76px;resize:vertical;
    background:rgba(12,12,16,.9);color:#e6e8ee;border:1px solid rgba(255,255,255,.12);
    border-radius:8px;padding:8px 9px;font:12.5px/1.6 inherit}
  #md-panel textarea:focus{outline:none;border-color:#ffcf7a55}
  #md-panel select,#md-panel input{width:100%;box-sizing:border-box;background:rgba(12,12,16,.9);
    color:#e6e8ee;border:1px solid rgba(255,255,255,.12);border-radius:8px;
    padding:6px 8px;font:12.5px/1.5 inherit}
  #md-panel .md-row{display:flex;gap:8px;align-items:flex-end}
  #md-panel .md-row > *{flex:1}
  #md-panel .md-go{flex:0 0 auto;background:#ffcf7a;color:#1a1408;border:0;border-radius:9px;
    padding:8px 18px;font:600 13px/1 inherit;cursor:pointer}
  #md-panel .md-go:disabled{opacity:.5;cursor:default}
  #md-panel .md-go.busy{background:#9ad0ff}
  #md-panel .md-err{margin-top:9px;padding:8px 10px;border-radius:8px;font-size:12px;
    background:rgba(255,110,110,.12);border:1px solid rgba(255,110,110,.3);color:#ffb3b3}
  #md-panel .md-ok{margin-top:9px;padding:8px 10px;border-radius:8px;font-size:12px;
    background:rgba(120,230,160,.1);border:1px solid rgba(120,230,160,.28);color:#9fe8b8;
    word-break:break-all}
  #md-panel .md-img{margin-top:9px;width:100%;border-radius:10px;display:block;
    border:1px solid rgba(255,255,255,.1)}
  #md-panel .md-hist{margin-top:10px;padding-top:9px;border-top:1px dashed rgba(255,255,255,.1)}
  #md-panel .md-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(86px,1fr));gap:6px;margin-top:6px}
  #md-panel .md-grid img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:7px;cursor:pointer;
    border:1px solid rgba(255,255,255,.1);background:#0c0c10}
  #md-panel .md-grid img:hover{border-color:#ffcf7a88}
  #md-panel .md-hint{color:#7a7a86;font-size:11px;margin-top:5px;line-height:1.6}
  #md-panel a{color:#8fd3ff;text-decoration:none}
  #md-panel a:hover{text-decoration:underline}
  #md-panel .md-key{display:flex;gap:6px;align-items:center;margin-top:5px;padding:6px 9px;
    border-radius:8px;background:rgba(12,12,16,.9);border:1px solid rgba(255,255,255,.1);font-size:12px}
  #md-panel .md-key .ok{color:#9fe8b8}
  #md-panel .md-key .no{color:#ffb3b3}
  `

  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)

  const dot = document.createElement('div')
  dot.id = 'md-dot'
  dot.title = '猫的画笔'
  dot.textContent = '🐾'

  const panel = document.createElement('div')
  panel.id = 'md-panel'
  panel.innerHTML = `
    <div class="md-head">
      <span class="md-title">🐾 猫的画笔</span>
      <span class="md-x" data-x>✕</span>
    </div>
    <div class="md-key" data-key>读 key 中…</div>
    <div class="md-lb">要画什么</div>
    <textarea data-prompt placeholder="写具体：主体、神态动作、光线、构图、画风。比如：一只黑发金瞳的猫娘坐在窗台上看夕阳，暖光侧逆光，动漫插画风格"></textarea>
    <div class="md-lb">不想要什么（可选）</div>
    <input data-neg placeholder="比如：文字, 水印, 多手多指" />
    <div class="md-lb">尺寸</div>
    <div class="md-row">
      <select data-size>
        ${SIZES.map(([v, t]) => `<option value="${v}">${v} · ${t}</option>`).join('')}
      </select>
      <button class="md-go" data-go>画</button>
    </div>
    <div data-msg></div>
    <div class="md-hist">
      <div class="md-lb" data-hist-lb>最近画的</div>
      <div class="md-grid" data-grid></div>
    </div>
    <div class="md-hint">
      没有 key？去 <a href="https://platform.moss.cn" target="_blank" rel="noreferrer">platform.moss.cn</a> 注册，
      建一个 API Key 填进 <code>~/.env</code> 的 <code>MOSS_API_KEY=</code> 那行。
      <a href="https://platform.moss.cn/docs/getting-started/quickstart" target="_blank" rel="noreferrer">快速开始 ↗</a>
    </div>
  `

  document.body.appendChild(dot)
  document.body.appendChild(panel)

  const $ = (sel) => panel.querySelector(sel)
  const msg = $('[data-msg]')
  const goBtn = $('[data-go]')
  const promptEl = $('[data-prompt]')
  const negEl = $('[data-neg]')
  const sizeEl = $('[data-size]')
  const gridEl = $('[data-grid]')
  const keyEl = $('[data-key]')

  function setMsg(html, cls) {
    msg.innerHTML = html ? `<div class="${cls || 'md-err'}">${html}</div>` : ''
  }

  let busy = false
  function setBusy(on) {
    busy = on
    goBtn.disabled = on
    goBtn.textContent = on ? '画中…' : '画'
    goBtn.classList.toggle('busy', on)
    dot.classList.toggle('busy', on)
  }

  async function refreshStatus() {
    try {
      const r = await fetch(`${API}/status`, { credentials: 'same-origin' })
      const s = await r.json()
      if (s.hasKey) {
        keyEl.innerHTML = `<span class="ok">● key 就绪</span><span style="color:#7a7a86">尾号 ${s.keyHint || '—'} · ${s.model || ''}</span>`
      } else {
        keyEl.innerHTML = `<span class="no">○ 还没 key</span><span style="color:#7a7a86">填 MOSS_API_KEY 后重启</span>`
      }
    } catch {
      keyEl.innerHTML = '<span class="no">○ 读不到后端</span>'
    }
  }

  async function refreshHistory() {
    try {
      const r = await fetch(`${API}/list`, { credentials: 'same-origin' })
      const items = await r.json()
      if (!Array.isArray(items) || !items.length) {
        gridEl.innerHTML = '<div class="md-hint">还一张都没有</div>'
        return
      }
      gridEl.innerHTML = items.map((it) =>
        `<img src="${API}/image?name=${encodeURIComponent(it.name)}&t=${it.mtime}" title="${it.name}" data-name="${it.name.replace(/"/g, '&quot;')}" />`
      ).join('')
    } catch {
      gridEl.innerHTML = '<div class="md-hint">读不到画图目录</div>'
    }
  }

  gridEl.addEventListener('click', (ev) => {
    const img = ev.target.closest('img')
    if (!img) return
    window.open(img.src, '_blank', 'noreferrer')
  })

  async function doDraw() {
    if (busy) return
    const prompt = promptEl.value.trim()
    if (!prompt) { promptEl.focus(); setMsg('先写一句要画什么'); return }
    setBusy(true)
    setMsg('')
    try {
      const r = await fetch(`${API}/draw`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          size: sizeEl.value,
          negative: negEl.value.trim() || undefined,
          watermark: false,
        }),
      })
      const body = await r.json().catch(() => ({}))
      if (!r.ok) {
        const hint = r.status === 402
          ? 'MOSS 余额不足，去 <a href="https://platform.moss.cn" target="_blank" rel="noreferrer">platform.moss.cn</a> 充值'
          : r.status === 401
            ? '没有 key 或 key 无效：填 MOSS_API_KEY 后重启'
            : ''
        setMsg(`${body.error || '画失败'}${hint ? ' · ' + hint : ''}`)
        return
      }
      const url = `${API}/image?name=${encodeURIComponent(body.path.split('/').pop())}&t=${Date.now()}`
      setMsg(`画好了 · ${body.size} · ${(body.bytes / 1024 / 1024).toFixed(2)} MB · ${body.seconds}s
        <img class="md-img" src="${url}" />`, 'md-ok')
      refreshHistory()
    } catch (err) {
      setMsg('网络或后端出了点事：' + (err && err.message ? err.message : String(err)))
    } finally {
      setBusy(false)
    }
  }

  goBtn.addEventListener('click', doDraw)
  dot.addEventListener('click', () => {
    panel.classList.toggle('open')
    if (panel.classList.contains('open')) { refreshStatus(); refreshHistory() }
  })
  $('[data-x]').addEventListener('click', () => panel.classList.remove('open'))
  promptEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); doDraw() }
  })

  refreshStatus()
})()
