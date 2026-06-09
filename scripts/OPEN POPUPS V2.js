(() => {

  // ─── CONFIG ────────────────────────────────────────────────
  const POPUP_TIMEOUT      = 8000;
  const DATA_LOAD_TIMEOUT  = 8000;
  const POST_OPEN_WAIT     = 500;   // wait after popup opens (no download / no close)
  const KEEPALIVE_INTERVAL = 30000;  // ping every 30s
  const MAX_RETRIES        = 2;      // retry click if popup doesn't open
  // ───────────────────────────────────────────────────────────

  const wait = ms => new Promise(res => setTimeout(res, ms));

  // ── STATE ───────────────────────────────────────────────────
  let shouldStop      = false;
  let isPaused        = false;
  let failedRows      = [];
  let keepaliveTimer  = null;
  let autoRetryFailed = false;

  // ── UI STATE ────────────────────────────────────────────────
  let uiStats = { opened: 0, failed: 0, remaining: 0 };
  let activityFeed = [];

  // ── STYLE (CSS CLASSES) ─────────────────────────────────────
  document.getElementById('__dl_style')?.remove();
  const style = document.createElement('style');
  style.id = '__dl_style';
  style.textContent = `
    #__dl_panel * { box-sizing:border-box; }

    #__dl_scroll::-webkit-scrollbar,
    #__dl_col_options::-webkit-scrollbar,
    #__dl_activity::-webkit-scrollbar,
    #__dl_failed_list::-webkit-scrollbar {
      width: 8px;
    }

    #__dl_scroll::-webkit-scrollbar-thumb,
    #__dl_col_options::-webkit-scrollbar-thumb,
    #__dl_activity::-webkit-scrollbar-thumb,
    #__dl_failed_list::-webkit-scrollbar-thumb {
      background: rgba(22,163,74,0.35);
      border-radius: 999px;
    }

    #__dl_scroll::-webkit-scrollbar-track,
    #__dl_col_options::-webkit-scrollbar-track,
    #__dl_activity::-webkit-scrollbar-track,
    #__dl_failed_list::-webkit-scrollbar-track {
      background: rgba(0,0,0,0.04);
      border-radius: 999px;
    }

    .__btn {
      border:none;
      cursor:pointer;
      font-weight:900;
      transition:transform .15s ease, box-shadow .15s ease, filter .15s ease;
      user-select:none;
    }
    .__btn:hover { transform: translateY(-1px); filter: brightness(1.02); }
    .__btn:active { transform: translateY(0px) scale(0.98); }

    .__btnGreen {
      background:linear-gradient(135deg,#16a34a,#22c55e);
      color:white;
      box-shadow:0 10px 22px rgba(34,197,94,0.28);
    }
    .__btnRed {
      background:linear-gradient(135deg,#ef4444,#f87171);
      color:white;
      box-shadow:0 10px 22px rgba(239,68,68,0.28);
    }
    .__btnGray {
      background:linear-gradient(135deg,#64748b,#94a3b8);
      color:white;
      box-shadow:0 10px 22px rgba(100,116,139,0.25);
    }
    .__btnAmber {
      background:linear-gradient(135deg,#f59e0b,#fbbf24);
      color:white;
      box-shadow:0 10px 22px rgba(245,158,11,0.25);
    }

    .__card {
      background:white;
      border:1px solid rgba(0,0,0,0.08);
      border-radius:14px;
      padding:12px;
      box-shadow:0 6px 18px rgba(0,0,0,0.06);
    }

    .__pulseDone {
      animation: __pulseDone 1.2s ease-in-out;
    }
    @keyframes __pulseDone {
      0% { box-shadow:0 0 0 rgba(34,197,94,0.0); }
      40% { box-shadow:0 0 25px rgba(34,197,94,0.45); }
      100% { box-shadow:0 0 0 rgba(34,197,94,0.0); }
    }
  `;
  document.head.appendChild(style);

  // ── CORE HELPERS ────────────────────────────────────────────
  function waitForElement(selector, timeout = POPUP_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(selector);
      if (existing) return resolve(existing);
      const observer = new MutationObserver(() => {
        const el = document.querySelector(selector);
        if (el) { observer.disconnect(); resolve(el); }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => { observer.disconnect(); reject(new Error(`Timeout: ${selector}`)); }, timeout);
    });
  }

  function waitForPopupData(timeout = DATA_LOAD_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const popup = document.querySelector('.bg-green-500')?.closest('.fixed');
        if (!popup) return;
        if (popup.querySelectorAll('tbody tr').length > 0) { observer.disconnect(); resolve(popup); }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => { observer.disconnect(); reject(new Error('Timeout: popup data')); }, timeout);
    });
  }

  // ── KEEPALIVE ────────────────────────────────────────────────
  function startKeepalive() {
    stopKeepalive();
    keepaliveTimer = setInterval(() => {
      void document.title;
      console.log('%c[Keepalive] Session ping ✓', 'color:#aaa;font-size:11px');
    }, KEEPALIVE_INTERVAL);

    const dot = document.getElementById('__dl_keepalive_dot');
    const txt = document.getElementById('__dl_keepalive_txt');
    if (dot) dot.style.background = '#22c55e';
    if (txt) txt.textContent = 'Keepalive ON';
  }

  function stopKeepalive() {
    if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer = null; }
    const dot = document.getElementById('__dl_keepalive_dot');
    const txt = document.getElementById('__dl_keepalive_txt');
    if (dot) dot.style.background = '#9ca3af';
    if (txt) txt.textContent = 'Keepalive OFF';
  }

  // ── NOTIFICATION ─────────────────────────────────────────────
  async function requestNotificationPermission() {
    if ('Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission();
    }
  }

  function sendNotification(title, body) {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  }

  // ── DETECT COLUMNS ───────────────────────────────────────────
  function detectHeaders() {
    return [...document.querySelectorAll('thead th')]
      .map((th, i) => ({ label: th.textContent.trim(), index: i }))
      .filter(h => !['sl no.', 'fleet name'].includes(h.label.toLowerCase()));
  }

  let headers = detectHeaders();

  // ── REMOVE OLD PANEL ─────────────────────────────────────────
  document.getElementById('__dl_panel')?.remove();

  // ── BUILD UI ─────────────────────────────────────────────────
  const panel = document.createElement('div');
  panel.id = '__dl_panel';
  panel.style.cssText = `
    position:fixed;
    top:18px;
    right:18px;
    z-index:99999;
    width:390px;
    max-height:92vh;
    display:flex;
    flex-direction:column;
    overflow:hidden;
    border-radius:16px;
    background:rgba(255,255,255,0.92);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border:1px solid rgba(0,0,0,0.08);
    box-shadow:0 18px 50px rgba(0,0,0,0.25);
    font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial;
    font-size:13px;
  `;

  panel.innerHTML = `
    <div id="__dl_header" style="
      background:linear-gradient(135deg,#16a34a,#22c55e);
      color:white;
      padding:14px 16px;
      font-weight:900;
      font-size:14px;
      display:flex;
      justify-content:space-between;
      align-items:center;
      flex-shrink:0;
      letter-spacing:0.2px;
      cursor:grab;
    ">
      <span style="display:flex;align-items:center;gap:8px;">
        <span style="
          width:30px;height:30px;
          display:flex;
          align-items:center;
          justify-content:center;
          background:rgba(255,255,255,0.18);
          border-radius:10px;
          font-size:15px;
        ">📂</span>
        <span>Popup Opener</span>
      </span>

      <div style="display:flex;gap:8px;">
        <button id="__dl_minimize"
          style="background:rgba(255,255,255,0.18);border:1px solid rgba(255,255,255,0.25);
                 color:white;width:30px;height:30px;border-radius:10px;font-weight:900;cursor:pointer;"
          title="Minimize"
        >—</button>

        <button id="__dl_close_panel"
          style="background:rgba(255,255,255,0.18);border:1px solid rgba(255,255,255,0.25);
                 color:white;width:30px;height:30px;border-radius:10px;font-weight:900;cursor:pointer;"
          title="Close"
        >✕</button>
      </div>
    </div>

    <div id="__dl_scroll" style="
      padding:14px;
      display:flex;
      flex-direction:column;
      gap:12px;
      overflow-y:auto;
      max-height:calc(92vh - 62px);
    ">

      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <div style="
          background:white;
          border:1px solid rgba(0,0,0,0.08);
          border-radius:999px;
          padding:6px 12px;
          font-size:12px;
          font-weight:900;
          color:#374151;
          box-shadow:0 6px 18px rgba(0,0,0,0.06);
          flex:1;
          overflow:hidden;
          white-space:nowrap;
          text-overflow:ellipsis;
        ">
          Column: <span id="__dl_selected_col" style="color:#16a34a;">(none)</span>
        </div>

        <div style="
          background:white;
          border:1px solid rgba(0,0,0,0.08);
          border-radius:999px;
          padding:6px 12px;
          font-size:11px;
          font-weight:900;
          color:#374151;
          box-shadow:0 6px 18px rgba(0,0,0,0.06);
          display:flex;
          align-items:center;
          gap:8px;
          flex-shrink:0;
        ">
          <span id="__dl_keepalive_dot" style="width:9px;height:9px;border-radius:999px;background:#9ca3af;"></span>
          <span id="__dl_keepalive_txt">Keepalive OFF</span>
        </div>
      </div>

      <div style="display:flex;gap:10px;">
        <div style="flex:1;background:linear-gradient(180deg,#f0fdf4,#dcfce7);border:1px solid #bbf7d0;border-radius:14px;padding:10px;box-shadow:0 6px 18px rgba(0,0,0,0.05);">
          <div style="font-size:10px;color:#14532d;font-weight:900;">OPENED</div>
          <div style="font-size:18px;font-weight:900;color:#166534;"><span id="__dl_stat_opened">0</span></div>
        </div>
        <div style="flex:1;background:linear-gradient(180deg,#fef2f2,#fee2e2);border:1px solid #fecaca;border-radius:14px;padding:10px;box-shadow:0 6px 18px rgba(0,0,0,0.05);">
          <div style="font-size:10px;color:#7f1d1d;font-weight:900;">FAILED</div>
          <div style="font-size:18px;font-weight:900;color:#b91c1c;"><span id="__dl_stat_failed">0</span></div>
        </div>
        <div style="flex:1;background:linear-gradient(180deg,#eff6ff,#dbeafe);border:1px solid #bfdbfe;border-radius:14px;padding:10px;box-shadow:0 6px 18px rgba(0,0,0,0.05);">
          <div style="font-size:10px;color:#1e3a8a;font-weight:900;">REMAINING</div>
          <div style="font-size:18px;font-weight:900;color:#1d4ed8;"><span id="__dl_stat_remaining">0</span></div>
        </div>
      </div>

      <div class="__card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <p style="margin:0;color:#111827;font-weight:900;font-size:12px;">Select Column</p>
          <button id="__dl_refresh_cols" class="__btn __btnGray"
            style="padding:6px 10px;border-radius:12px;font-size:11px;">
            ⟳ Refresh
          </button>
        </div>

        <div id="__dl_col_options"
          style="display:flex;flex-direction:column;gap:7px;max-height:150px;overflow-y:auto;padding-right:4px;">
        </div>
      </div>

      <div class="__card" style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <p style="margin:0 0 6px;color:#111827;font-weight:900;font-size:12px;">Row Range</p>
          <div style="display:flex;gap:10px;">
            <label style="flex:1;font-size:12px;font-weight:900;color:#374151;">
              From
              <input id="__dl_from" type="number" min="1" value="1"
                style="width:100%;margin-top:5px;padding:8px;border-radius:12px;border:1px solid #e5e7eb;font-weight:900;outline:none;">
            </label>

            <label style="flex:1;font-size:12px;font-weight:900;color:#374151;">
              Till
              <input id="__dl_till" type="number" min="1" placeholder="(end)"
                style="width:100%;margin-top:5px;padding:8px;border-radius:12px;border:1px solid #e5e7eb;font-weight:900;outline:none;">
            </label>
          </div>
          <p style="margin:6px 0 0;color:#9ca3af;font-size:11px;">
            If Till is blank → runs till last row.
          </p>
        </div>

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <p style="margin:0;color:#111827;font-weight:900;font-size:12px;">Speed / Delay</p>
            <span id="__dl_throttle_mode"
              style="font-size:11px;font-weight:900;padding:4px 10px;border-radius:999px;background:#fef3c7;border:1px solid #fde68a;color:#92400e;">
              Balanced
            </span>
          </div>

          <p style="margin:0 0 6px;font-size:12px;font-weight:900;color:#374151;">
            Delay: <span id="__dl_throttle_label" style="color:#16a34a;">1.5s</span>
          </p>

          <input id="__dl_throttle" type="range" min="500" max="6000" step="500" value="1500"
            style="width:100%;accent-color:#16a34a;">

          <div style="display:flex;justify-content:space-between;font-size:10px;color:#9ca3af;margin-top:4px;">
            <span>Fast</span><span>Safe</span>
          </div>
        </div>

        <label style="display:flex;align-items:center;gap:10px;font-weight:900;font-size:12px;color:#374151;">
          <input type="checkbox" id="__dl_auto_retry" style="accent-color:#16a34a;">
          Auto Retry Failed Once (after run)
        </label>
      </div>

      <div id="__dl_status" style="
        background:linear-gradient(180deg,#f0fdf4,#dcfce7);
        border:1px solid #bbf7d0;
        border-radius:14px;
        padding:12px;
        font-size:12px;
        color:#14532d;
        min-height:42px;
        line-height:1.6;
        font-weight:800;
        box-shadow:0 6px 18px rgba(0,0,0,0.05);
      ">
        Ready. Select a column and press Start.
      </div>

      <div class="__card">
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#6b7280;margin-bottom:7px;">
          <span id="__dl_progress_label" style="font-weight:900;color:#374151;">Progress: 0 / 0</span>
          <span id="__dl_eta" style="font-weight:900;">ETA: —</span>
        </div>

        <div style="background:#e5e7eb;border-radius:999px;height:10px;overflow:hidden;box-shadow: inset 0 1px 2px rgba(0,0,0,0.08);">
          <div id="__dl_progress_bar"
            style="height:100%;width:0%;background:linear-gradient(90deg,#16a34a,#22c55e);
                   border-radius:999px;transition:width 0.35s ease;">
          </div>
        </div>
      </div>

      <div style="display:flex;gap:10px;">
        <button id="__dl_start_btn" class="__btn __btnGreen"
          style="flex:1;padding:11px;border-radius:14px;font-size:13px;">
          ▶ Start
        </button>

        <button id="__dl_pause_btn" class="__btn __btnAmber"
          style="flex:1;padding:11px;border-radius:14px;font-size:13px;display:none;">
          ⏸ Pause
        </button>

        <button id="__dl_stop_btn" class="__btn __btnRed"
          style="flex:1;padding:11px;border-radius:14px;font-size:13px;display:none;">
          ⏹ Stop
        </button>
      </div>

      <div style="display:flex;gap:10px;">
        <button id="__dl_close_popups" class="__btn __btnGray"
          style="flex:1;padding:10px;border-radius:14px;font-size:12px;">
          🧹 Close All Popups
        </button>
      </div>

      <div class="__card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <p style="margin:0;color:#111827;font-weight:900;font-size:12px;">Recent Activity</p>
          <span style="font-size:10px;color:#9ca3af;font-weight:900;">last 6</span>
        </div>

        <div id="__dl_activity"
          style="max-height:120px;overflow-y:auto;border:1px solid #e5e7eb;border-radius:12px;background:#fafafa;
                 font-size:11px;font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">
          <div style="padding:10px;color:#9ca3af;text-align:center;">No activity yet.</div>
        </div>
      </div>

      <div id="__dl_failed_section" style="display:none;">
        <div style="background:linear-gradient(180deg,#fef2f2,#fee2e2);border:1px solid #fecaca;border-radius:14px;padding:12px;box-shadow:0 6px 18px rgba(0,0,0,0.05);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <p style="margin:0;color:#b91c1c;font-weight:900;font-size:12px;">
              ⚠️ Failed Rows (<span id="__dl_failed_count">0</span>)
            </p>

            <button id="__dl_retry_all" class="__btn __btnRed"
              style="padding:8px 12px;border-radius:12px;font-size:11px;">
              ↺ Retry All
            </button>
          </div>

          <div id="__dl_failed_list"
            style="max-height:140px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;padding-right:4px;">
          </div>
        </div>
      </div>

      <div style="text-align:center;font-size:10px;color:#9ca3af;font-weight:900;padding-bottom:4px;">
        UI Enhanced • Drag enabled • Range supported • Popup opener mode
      </div>

    </div>
  `;

  document.body.appendChild(panel);

  // ── DRAGGABLE PANEL ──────────────────────────────────────────
  (function makeDraggable() {
    const header = document.getElementById('__dl_header');
    if (!header) return;

    let isDragging = false;
    let startX = 0, startY = 0, startLeft = 0, startTop = 0;

    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return; // don't drag when clicking buttons
      isDragging = true;
      header.style.cursor = 'grabbing';

      startX = e.clientX;
      startY = e.clientY;

      const rect = panel.getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;

      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      panel.style.left = (startLeft + dx) + 'px';
      panel.style.top = (startTop + dy) + 'px';
      panel.style.right = 'auto';
      panel.style.position = 'fixed';
    });

    window.addEventListener('mouseup', () => {
      isDragging = false;
      header.style.cursor = 'grab';
    });
  })();

  // ── UI HELPERS ───────────────────────────────────────────────
  const setStatus = msg => {
    const el = document.getElementById('__dl_status');
    if (!el) return;

    el.textContent = msg;

    const txt = msg.toLowerCase();
    if (txt.includes('stopped') || txt.includes('failed')) {
      el.style.background = 'linear-gradient(180deg,#fef2f2,#fee2e2)';
      el.style.border = '1px solid #fecaca';
      el.style.color = '#7f1d1d';
    } else if (txt.includes('retry') || txt.includes('opening')) {
      el.style.background = 'linear-gradient(180deg,#fffbeb,#fef3c7)';
      el.style.border = '1px solid #fde68a';
      el.style.color = '#92400e';
    } else {
      el.style.background = 'linear-gradient(180deg,#f0fdf4,#dcfce7)';
      el.style.border = '1px solid #bbf7d0';
      el.style.color = '#14532d';
    }
  };

  const setProgress = (n, total) => {
    const pct = total ? Math.round((n / total) * 100) : 0;
    document.getElementById('__dl_progress_bar').style.width = pct + '%';
    document.getElementById('__dl_progress_label').textContent =
      `Progress: ${n} / ${total} (${pct}%)`;

    uiStats.remaining = Math.max(0, total - n);
    updateStatsUI();
  };

  const setETA = (avgMs, remaining) => {
    if (!avgMs || !remaining) {
      document.getElementById('__dl_eta').textContent = 'ETA: —';
      return;
    }
    const totalSec = Math.round((avgMs * remaining) / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    document.getElementById('__dl_eta').textContent =
      `ETA: ${m > 0 ? m + 'm ' : ''}${s}s`;
  };

  function updateStatsUI() {
    const o = document.getElementById('__dl_stat_opened');
    const f = document.getElementById('__dl_stat_failed');
    const r = document.getElementById('__dl_stat_remaining');
    if (o) o.textContent = uiStats.opened;
    if (f) f.textContent = uiStats.failed;
    if (r) r.textContent = uiStats.remaining;
  }

  function pushActivity(type, name, msg) {
    activityFeed.unshift({
      type,
      name,
      msg,
      time: new Date().toLocaleTimeString()
    });
    activityFeed = activityFeed.slice(0, 6);
    renderActivity();
  }

  function renderActivity() {
    const box = document.getElementById('__dl_activity');
    if (!box) return;

    if (!activityFeed.length) {
      box.innerHTML = `<div style="padding:10px;color:#9ca3af;text-align:center;">No activity yet.</div>`;
      return;
    }

    const bg = { ok:'#f0fdf4', fail:'#fef2f2', warn:'#fffbeb' };
    const br = { ok:'#86efac', fail:'#fecaca', warn:'#fde68a' };

    box.innerHTML = activityFeed.map(a => `
      <div style="
        padding:7px 10px;
        border-bottom:1px solid #f3f4f6;
        background:${bg[a.type] || '#fafafa'};
        border-left:5px solid ${br[a.type] || '#e5e7eb'};
      ">
        <span style="color:#9ca3af;">${a.time}</span>
        <span style="font-weight:900;color:#111827;"> ${a.name}</span>
        <div style="font-size:10.5px;color:#6b7280;margin-top:2px;">${a.msg}</div>
      </div>
    `).join('');
  }

  function setSelectedColumnUI() {
    const idx = +document.querySelector('input[name="dl_col"]:checked')?.value;
    const label = headers.find(h => h.index === idx)?.label || '(none)';
    const el = document.getElementById('__dl_selected_col');
    if (el) el.textContent = label;
  }

  // ── BUILD COLUMN LIST ─────────────────────────────────────────
  function buildColumnList() {
    const wrap = document.getElementById('__dl_col_options');
    if (!wrap) return;

    wrap.innerHTML = headers.map(h => `
      <label style="
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:10px;
        cursor:pointer;
        padding:7px 10px;
        border-radius:12px;
        border:1px solid #e5e7eb;
        background:#fafafa;
        font-weight:900;
        color:#374151;
      ">
        <span style="display:flex;align-items:center;gap:8px;">
          <input type="radio" name="dl_col" value="${h.index}" style="accent-color:#16a34a;">
          <span>${h.label}</span>
        </span>
        <span style="font-size:10px;color:#9ca3af;">#${h.index}</span>
      </label>
    `).join('');

    // Default check first
    const first = wrap.querySelector('input[name="dl_col"]');
    if (first) first.checked = true;

    wrap.querySelectorAll('input[name="dl_col"]').forEach(r => {
      r.addEventListener('change', () => setSelectedColumnUI());
    });

    setSelectedColumnUI();
  }

  buildColumnList();

  // ── THROTTLE LABEL ───────────────────────────────────────────
  document.getElementById('__dl_throttle').oninput = function () {
    const v = +this.value;
    document.getElementById('__dl_throttle_label').textContent = (v / 1000).toFixed(1) + 's';

    const mode = document.getElementById('__dl_throttle_mode');
    if (!mode) return;

    if (v <= 1500) {
      mode.textContent = 'Fast';
      mode.style.background = '#fee2e2';
      mode.style.border = '1px solid #fecaca';
      mode.style.color = '#991b1b';
    } else if (v <= 3500) {
      mode.textContent = 'Balanced';
      mode.style.background = '#fef3c7';
      mode.style.border = '1px solid #fde68a';
      mode.style.color = '#92400e';
    } else {
      mode.textContent = 'Safe';
      mode.style.background = '#dcfce7';
      mode.style.border = '1px solid #bbf7d0';
      mode.style.color = '#14532d';
    }
  };

  // ── CLOSE ALL POPUPS ─────────────────────────────────────────
  async function closeAllPopups() {
    let closed = 0;

    for (let attempt = 0; attempt < 8; attempt++) {
      const popups = [...document.querySelectorAll('.fixed')]
        .filter(p => p.querySelector('.bg-green-500'));

      if (!popups.length) break;

      for (const popup of popups) {
        const closeBtn =
          popup.querySelector('.bg-green-500 button') ||
          [...popup.querySelectorAll('button')].find(b =>
            ['close', 'cancel', '×', 'x'].includes(b.textContent.trim().toLowerCase())
          );

        if (closeBtn) {
          closeBtn.click();
          closed++;
          await wait(250);
        }
      }

      await wait(300);
    }

    setStatus(`🧹 Closed ${closed} popup(s).`);
    pushActivity('warn', 'Popup Cleaner', `Closed ${closed} popup(s)`);
  }

  document.getElementById('__dl_close_popups').onclick = closeAllPopups;

  // ── MINIMIZE / RESTORE ───────────────────────────────────────
  let minimized = false;
  document.getElementById('__dl_minimize').onclick = () => {
    minimized = !minimized;

    const body = document.getElementById('__dl_scroll');
    if (!body) return;

    if (minimized) {
      body.style.display = 'none';
      panel.style.width = '300px';
      panel.style.height = 'auto';
      document.getElementById('__dl_minimize').textContent = '+';
    } else {
      body.style.display = 'flex';
      panel.style.width = '390px';
      document.getElementById('__dl_minimize').textContent = '—';
    }
  };

  // ── REFRESH COLUMNS ──────────────────────────────────────────
  document.getElementById('__dl_refresh_cols').onclick = () => {
    headers = detectHeaders();
    buildColumnList();
    setStatus(`⟳ Columns refreshed (${headers.length} found).`);
    pushActivity('warn', 'Refresh', `Detected ${headers.length} columns`);
  };

  // ── CLOSE PANEL (HARD STOP) ──────────────────────────────────
  document.getElementById('__dl_close_panel').onclick = () => {
    shouldStop = true;
    isPaused = false;
    stopKeepalive();
    panel.remove();
  };

  // ── FAILED ROW UI ────────────────────────────────────────────
  function addFailedRow(entry) {
    const section = document.getElementById('__dl_failed_section');
    section.style.display = 'block';

    failedRows.push(entry);
    document.getElementById('__dl_failed_count').textContent = failedRows.length;

    uiStats.failed = failedRows.length;
    updateStatsUI();

    const item = document.createElement('div');
    item.style.cssText = `
      display:flex;
      justify-content:space-between;
      align-items:center;
      gap:10px;
      background:white;
      border:1px solid #fecaca;
      border-radius:12px;
      padding:8px 10px;
      font-size:11px;
      box-shadow:0 6px 16px rgba(0,0,0,0.06);
    `;

    item.innerHTML = `
      <div style="min-width:0;">
        <div style="
          font-weight:900;
          color:#111827;
          overflow:hidden;
          text-overflow:ellipsis;
          white-space:nowrap;
          max-width:220px;
        " title="${entry.fleetName}">
          ${entry.fleetName}
        </div>

        <div style="font-size:10px;color:#9ca3af;font-weight:900;margin-top:2px;">
          Row #${entry.originalIndex + 1}
        </div>
      </div>

      <button class="__btn __btnRed"
        style="padding:7px 12px;border-radius:12px;font-size:11px;">
        ↺ Retry
      </button>
    `;

    item.querySelector('button').onclick = () => runBatch([entry], item);
    document.getElementById('__dl_failed_list').appendChild(item);
  }

  // ── CORE RUN FUNCTION (OPEN POPUP ONLY) ───────────────────────
  async function runBatch(targets, retryItem = null) {
    const throttleMs = +document.getElementById('__dl_throttle').value;
    const timings = [];

    uiStats.remaining = targets.length;
    updateStatsUI();

    for (let i = 0; i < targets.length; i++) {
      if (shouldStop) { setStatus('⏹ Stopped by user.'); break; }
      while (isPaused && !shouldStop) await wait(400);

      const { fleetName, span, originalIndex } = targets[i];
      const rowNum = originalIndex + 1;

      setStatus(`[${i+1}/${targets.length}] Opening popup: ${fleetName}`);
      console.log(`\n[${rowNum}] Opening popup for ${fleetName}`);

      const t0 = Date.now();

      let opened = false;
      let lastErr = '';

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
          span.scrollIntoView({ behavior: 'smooth', block: 'center' });
          await wait(250);

          span.click();
          await waitForElement('.bg-green-500');
          await waitForPopupData();

          opened = true;
          break;

        } catch (err) {
          lastErr = err.message;
          console.warn(`  ✘ Attempt ${attempt}/${MAX_RETRIES} failed: ${err.message}`);
          await wait(700);
        }
      }

      if (opened) {
        uiStats.opened++;
        updateStatsUI();
        pushActivity('ok', fleetName, `Popup opened (row ${rowNum})`);

        // IMPORTANT: no download, no close
        await wait(POST_OPEN_WAIT);

        if (retryItem) retryItem.remove();
      } else {
        pushActivity('fail', fleetName, `FAILED (row ${rowNum}) → ${lastErr}`);
        if (!retryItem) addFailedRow(targets[i]);
      }

      const elapsed = Date.now() - t0;
      timings.push(elapsed + throttleMs);

      const avg = timings.reduce((a, b) => a + b, 0) / timings.length;
      const remaining = targets.length - (i + 1);

      setProgress(i + 1, targets.length);
      setETA(avg, remaining);

      await wait(throttleMs);
    }
  }

  // ── START ────────────────────────────────────────────────────
  document.getElementById('__dl_start_btn').onclick = async () => {
    await requestNotificationPermission();

    const selectedIndex = +document.querySelector('input[name="dl_col"]:checked')?.value;
    const selectedLabel = headers.find(h => h.index === selectedIndex)?.label;
    if (isNaN(selectedIndex)) return setStatus('⚠️ Please select a column first.');

    const fromRow = Math.max(1, +document.getElementById('__dl_from').value || 1) - 1;
    const tillRaw = document.getElementById('__dl_till').value.trim();
    const allRows = [...document.querySelectorAll('tbody tr')];

    const tillRow = tillRaw ? Math.min(allRows.length, +tillRaw) : allRows.length;

    if (fromRow >= tillRow) return setStatus('⚠️ Invalid range (From must be <= Till).');

    autoRetryFailed = document.getElementById('__dl_auto_retry').checked;

    shouldStop = false;
    isPaused = false;
    failedRows = [];
    uiStats = { opened: 0, failed: 0, remaining: 0 };
    activityFeed = [];
    renderActivity();
    updateStatsUI();

    document.getElementById('__dl_failed_section').style.display = 'none';
    document.getElementById('__dl_failed_list').innerHTML = '';
    document.getElementById('__dl_failed_count').textContent = '0';

    document.getElementById('__dl_start_btn').style.display = 'none';
    document.getElementById('__dl_pause_btn').style.display = 'block';
    document.getElementById('__dl_stop_btn').style.display = 'block';

    startKeepalive();

    // slice rows first (range includes zeros)
    const sliced = allRows.slice(fromRow, tillRow);

    const targets = sliced
      .map((row, i) => ({
        originalIndex: fromRow + i,
        fleetName: row.querySelectorAll('td')[1]?.textContent.trim() || `Row ${fromRow + i + 1}`,
        span: row.querySelectorAll('td')[selectedIndex]?.querySelector('span')
      }))
      .filter(r => r.span && r.span.textContent.trim() !== '0' && r.span.textContent.trim() !== '--');

    setProgress(0, targets.length);
    setETA(null, null);

    uiStats.remaining = targets.length;
    updateStatsUI();

    setStatus(`Starting popup opener (${targets.length} targets) for "${selectedLabel}"...`);
    pushActivity('warn', selectedLabel, `Start: rows ${fromRow + 1} → ${tillRow} (targets=${targets.length})`);

    console.log(`%c[Popup Opener] Column: ${selectedLabel} | Rows: ${fromRow + 1} → ${tillRow} | Targets: ${targets.length}`,
      'color:green;font-weight:bold');

    await runBatch(targets);

    stopKeepalive();

    // Auto retry once
    if (autoRetryFailed && failedRows.length && !shouldStop) {
      const toRetry = [...failedRows];
      failedRows = [];
      document.getElementById('__dl_failed_list').innerHTML = '';
      document.getElementById('__dl_failed_count').textContent = '0';
      document.getElementById('__dl_failed_section').style.display = 'none';

      uiStats.failed = 0;
      updateStatsUI();

      setStatus(`Auto retrying ${toRetry.length} failed rows...`);
      pushActivity('warn', 'AutoRetry', `Retrying ${toRetry.length} failed rows`);
      setProgress(0, toRetry.length);

      await runBatch(toRetry);
    }

    const summary = `✅ Done — ${uiStats.opened} popups opened, ${failedRows.length} failed.`;
    setStatus(summary);
    pushActivity(failedRows.length ? 'fail' : 'ok', 'Batch', summary);

    const st = document.getElementById('__dl_status');
    if (st) {
      st.classList.remove('__pulseDone');
      void st.offsetWidth;
      st.classList.add('__pulseDone');
    }

    console.log(`%c${summary}`, 'color:green;font-weight:bold;font-size:14px');

    sendNotification('Popup Opener Complete',
      `${uiStats.opened} popups opened. ${failedRows.length} failed.`);

    document.getElementById('__dl_start_btn').style.display = 'block';
    document.getElementById('__dl_pause_btn').style.display = 'none';
    document.getElementById('__dl_stop_btn').style.display = 'none';

    document.getElementById('__dl_pause_btn').textContent = '⏸ Pause';
    isPaused = false;
  };

  // ── PAUSE / RESUME ───────────────────────────────────────────
  document.getElementById('__dl_pause_btn').onclick = function () {
    isPaused = !isPaused;
    this.textContent = isPaused ? '▶ Resume' : '⏸ Pause';
    setStatus(isPaused ? '⏸ Paused. Click Resume to continue.' : '▶ Resuming...');
    pushActivity('warn', isPaused ? 'Paused' : 'Resumed', 'User action');
  };

  // ── STOP ─────────────────────────────────────────────────────
  document.getElementById('__dl_stop_btn').onclick = () => {
    shouldStop = true;
    stopKeepalive();
    setStatus('⏹ Stopping after current row...');
    pushActivity('warn', 'STOP', 'Stopping after current row...');
  };

  // ── RETRY ALL ────────────────────────────────────────────────
  document.getElementById('__dl_retry_all').onclick = async () => {
    if (!failedRows.length) return;

    const toRetry = [...failedRows];
    failedRows = [];
    document.getElementById('__dl_failed_list').innerHTML = '';
    document.getElementById('__dl_failed_count').textContent = '0';
    document.getElementById('__dl_failed_section').style.display = 'none';

    uiStats.failed = 0;
    updateStatsUI();

    shouldStop = false;
    isPaused = false;

    document.getElementById('__dl_start_btn').style.display = 'none';
    document.getElementById('__dl_pause_btn').style.display = 'block';
    document.getElementById('__dl_stop_btn').style.display = 'block';

    startKeepalive();

    setStatus(`Retrying ${toRetry.length} failed rows...`);
    pushActivity('warn', 'Retry', `Retrying ${toRetry.length} failed rows`);
    setProgress(0, toRetry.length);

    await runBatch(toRetry);

    stopKeepalive();

    setStatus(`Retry complete — Opened: ${uiStats.opened}, Remaining failed: ${failedRows.length}`);
    pushActivity(failedRows.length ? 'fail' : 'ok', 'Retry', `Retry complete`);

    document.getElementById('__dl_start_btn').style.display = 'block';
    document.getElementById('__dl_pause_btn').style.display = 'none';
    document.getElementById('__dl_stop_btn').style.display = 'none';
  };

})();