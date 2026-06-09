(() => {

  // ─── CONFIG ────────────────────────────────────────────────
  const POPUP_TIMEOUT      = 8000;
  const DATA_LOAD_TIMEOUT  = 8000;
  const POST_DOWNLOAD_WAIT = 3000;
  const KEEPALIVE_INTERVAL = 30000; // ping every 30s to keep session alive
  // ───────────────────────────────────────────────────────────

  const wait = ms => new Promise(res => setTimeout(res, ms));

  // ── STATE ───────────────────────────────────────────────────
  let shouldStop     = false;
  let isPaused       = false;
  let failedRows     = [];   // { originalIndex, fleetName, span }
  let keepaliveTimer = null;

  // ── UI STATE ────────────────────────────────────────────────
  let uiStats = { downloaded: 0, failed: 0, remaining: 0 };
  let activityFeed = []; // last 6 events
  let isMinimized = false;

  // Dynamic headers (refreshable)
  let headers = [];

  // ── STYLE INJECTION (UI ONLY) ────────────────────────────────
  document.getElementById('__dl_style')?.remove();
  const style = document.createElement('style');
  style.id = '__dl_style';
  style.textContent = `
    #__dl_panel * { box-sizing:border-box; }

    #__dl_scroll::-webkit-scrollbar,
    #__dl_failed_list::-webkit-scrollbar,
    #__dl_col_options::-webkit-scrollbar,
    #__dl_activity::-webkit-scrollbar {
      width: 8px;
    }

    #__dl_scroll::-webkit-scrollbar-track,
    #__dl_failed_list::-webkit-scrollbar-track,
    #__dl_col_options::-webkit-scrollbar-track,
    #__dl_activity::-webkit-scrollbar-track {
      background: rgba(0,0,0,0.04);
      border-radius: 999px;
    }

    #__dl_scroll::-webkit-scrollbar-thumb,
    #__dl_failed_list::-webkit-scrollbar-thumb,
    #__dl_col_options::-webkit-scrollbar-thumb,
    #__dl_activity::-webkit-scrollbar-thumb {
      background: linear-gradient(180deg,#16a34a,#22c55e);
      border-radius: 999px;
    }

    .__dl_btn {
      transition: transform .15s ease, box-shadow .15s ease, background .15s ease;
      user-select:none;
    }

    .__dl_btn:hover {
      transform: translateY(-1px);
    }

    .__dl_btn:active {
      transform: translateY(0px) scale(0.98);
    }

    .__dl_card {
      background:white;
      border:1px solid rgba(0,0,0,0.08);
      border-radius:14px;
      padding:12px;
      box-shadow:0 6px 18px rgba(0,0,0,0.06);
    }

    .__dl_pulse_done {
      animation: __dlPulseGreen 1.4s ease-in-out;
    }

    @keyframes __dlPulseGreen {
      0%   { box-shadow:0 0 0 rgba(34,197,94,0.0); transform:scale(1); }
      35%  { box-shadow:0 0 0 8px rgba(34,197,94,0.25); transform:scale(1.01); }
      100% { box-shadow:0 0 0 rgba(34,197,94,0.0); transform:scale(1); }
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
      new Notification(title, { body, icon: '' });
    }
  }

  // ── DETECT COLUMNS (REFRESHABLE) ──────────────────────────────
  function detectHeaders() {
    return [...document.querySelectorAll('thead th')]
      .map((th, i) => ({ label: th.textContent.trim(), index: i }))
      .filter(h => !['sl no.', 'fleet name'].includes(h.label.toLowerCase()));
  }

  headers = detectHeaders();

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
    width:420px;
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
    font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, "Apple Color Emoji","Segoe UI Emoji";
    font-size:13px;
  `;

  panel.innerHTML = `
    <!-- Header -->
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
        ">📥</span>
        <span>Bulk Downloader</span>
      </span>

      <div style="display:flex;align-items:center;gap:8px;">
        <button id="__dl_refresh_cols"
          class="__dl_btn"
          style="
            background:rgba(255,255,255,0.18);
            border:1px solid rgba(255,255,255,0.25);
            color:white;
            font-size:15px;
            cursor:pointer;
            width:30px;
            height:30px;
            border-radius:10px;
            display:flex;
            align-items:center;
            justify-content:center;
            font-weight:900;
          "
          title="Refresh Columns"
        >⟳</button>

        <button id="__dl_minimize"
          class="__dl_btn"
          style="
            background:rgba(255,255,255,0.18);
            border:1px solid rgba(255,255,255,0.25);
            color:white;
            font-size:15px;
            cursor:pointer;
            width:30px;
            height:30px;
            border-radius:10px;
            display:flex;
            align-items:center;
            justify-content:center;
            font-weight:900;
          "
          title="Minimize"
        >—</button>

        <button id="__dl_close_panel"
          class="__dl_btn"
          style="
            background:rgba(255,255,255,0.18);
            border:1px solid rgba(255,255,255,0.25);
            color:white;
            font-size:15px;
            cursor:pointer;
            width:30px;
            height:30px;
            border-radius:10px;
            display:flex;
            align-items:center;
            justify-content:center;
            font-weight:900;
          "
          title="Stop & Close"
        >✕</button>
      </div>
    </div>

    <!-- MINIMIZED DASHBOARD -->
    <div id="__dl_mini"
      style="
        display:none;
        padding:12px;
        background:white;
        border-top:1px solid rgba(0,0,0,0.06);
      "
    >
      <div style="display:flex;gap:10px;margin-bottom:10px;">
        <div style="
          flex:1;
          background:linear-gradient(180deg,#f0fdf4,#dcfce7);
          border:1px solid #bbf7d0;
          border-radius:14px;
          padding:10px;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
          <div style="font-size:10px;color:#14532d;font-weight:900;">DOWNLOADED</div>
          <div style="font-size:18px;font-weight:900;color:#166534;">
            <span id="__dl_stat_downloaded_mini">0</span>
          </div>
        </div>

        <div style="
          flex:1;
          background:linear-gradient(180deg,#fef2f2,#fee2e2);
          border:1px solid #fecaca;
          border-radius:14px;
          padding:10px;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
          <div style="font-size:10px;color:#7f1d1d;font-weight:900;">FAILED</div>
          <div style="font-size:18px;font-weight:900;color:#b91c1c;">
            <span id="__dl_stat_failed_mini">0</span>
          </div>
        </div>

        <div style="
          flex:1;
          background:linear-gradient(180deg,#eff6ff,#dbeafe);
          border:1px solid #bfdbfe;
          border-radius:14px;
          padding:10px;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
          <div style="font-size:10px;color:#1e3a8a;font-weight:900;">REMAINING</div>
          <div style="font-size:18px;font-weight:900;color:#1d4ed8;">
            <span id="__dl_stat_remaining_mini">0</span>
          </div>
        </div>
      </div>

      <div style="
        background:#e5e7eb;
        border-radius:999px;
        height:10px;
        overflow:hidden;
        box-shadow: inset 0 1px 2px rgba(0,0,0,0.08);
        margin-bottom:8px;
      ">
        <div id="__dl_progress_bar_mini"
          style="
            height:100%;
            width:0%;
            background:linear-gradient(90deg,#16a34a,#22c55e);
            border-radius:999px;
            transition:width 0.35s ease;
          "></div>
      </div>

      <div style="display:flex;justify-content:space-between;font-size:11px;color:#6b7280;margin-bottom:10px;">
        <span id="__dl_progress_label_mini" style="font-weight:900;color:#374151;">Progress: 0 / 0</span>
        <span id="__dl_eta_mini" style="font-weight:900;">ETA: —</span>
      </div>

      <div style="display:flex;gap:10px;">
        <button id="__dl_pause_btn_mini"
          class="__dl_btn"
          style="
            flex:1;
            background:linear-gradient(135deg,#f59e0b,#fbbf24);
            color:white;
            border:none;
            padding:10px;
            border-radius:14px;
            cursor:pointer;
            font-weight:900;
            font-size:13px;
            display:none;
            box-shadow:0 10px 22px rgba(245,158,11,0.25);
          "
        >
          ⏸ Pause
        </button>

        <button id="__dl_stop_btn_mini"
          class="__dl_btn"
          style="
            flex:1;
            background:linear-gradient(135deg,#ef4444,#f87171);
            color:white;
            border:none;
            padding:10px;
            border-radius:14px;
            cursor:pointer;
            font-weight:900;
            font-size:13px;
            display:none;
            box-shadow:0 10px 22px rgba(239,68,68,0.28);
          "
        >
          ⏹ Stop
        </button>
      </div>
    </div>

    <!-- Body Scroll Area -->
    <div id="__dl_scroll"
      style="
        padding:14px;
        display:flex;
        flex-direction:column;
        gap:12px;
        overflow-y:auto;
        max-height:calc(92vh - 62px);
      ">

      <!-- Column badge + Keepalive -->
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
          <span id="__dl_keepalive_dot" style="
            width:9px;height:9px;
            border-radius:999px;
            background:#9ca3af;
            display:inline-block;
          "></span>
          <span id="__dl_keepalive_txt">Keepalive OFF</span>
        </div>
      </div>

      <!-- Stats Row -->
      <div style="display:flex;gap:10px;">
        <div style="
          flex:1;
          background:linear-gradient(180deg,#f0fdf4,#dcfce7);
          border:1px solid #bbf7d0;
          border-radius:14px;
          padding:10px;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
          <div style="font-size:10px;color:#14532d;font-weight:900;">DOWNLOADED</div>
          <div style="font-size:18px;font-weight:900;color:#166534;">
            <span id="__dl_stat_downloaded">0</span>
          </div>
        </div>

        <div style="
          flex:1;
          background:linear-gradient(180deg,#fef2f2,#fee2e2);
          border:1px solid #fecaca;
          border-radius:14px;
          padding:10px;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
          <div style="font-size:10px;color:#7f1d1d;font-weight:900;">FAILED</div>
          <div style="font-size:18px;font-weight:900;color:#b91c1c;">
            <span id="__dl_stat_failed">0</span>
          </div>
        </div>

        <div style="
          flex:1;
          background:linear-gradient(180deg,#eff6ff,#dbeafe);
          border:1px solid #bfdbfe;
          border-radius:14px;
          padding:10px;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
          <div style="font-size:10px;color:#1e3a8a;font-weight:900;">REMAINING</div>
          <div style="font-size:18px;font-weight:900;color:#1d4ed8;">
            <span id="__dl_stat_remaining">0</span>
          </div>
        </div>
      </div>

      <!-- Column selector -->
      <div class="__dl_card">
        <p style="margin:0 0 10px;color:#111827;font-weight:900;font-size:12px;">
          Select Column
        </p>

        <div id="__dl_col_options"
          style="
            display:flex;
            flex-direction:column;
            gap:7px;
            max-height:150px;
            overflow-y:auto;
            padding-right:4px;
          "
        ></div>
      </div>

      <!-- Range + Throttle + AutoRetry -->
      <div class="__dl_card" style="display:flex;flex-direction:column;gap:12px;">

        <!-- Range -->
        <div>
          <p style="margin:0 0 6px;color:#111827;font-weight:900;font-size:12px;">
            Download Range (Rows)
          </p>

          <div style="display:flex;gap:10px;align-items:center;">
            <label style="flex:1;font-weight:900;color:#374151;font-size:12px;">
              From
              <input id="__dl_from_row" type="number" min="1" value="1"
                style="
                  width:100%;
                  margin-top:4px;
                  padding:6px 8px;
                  border:1px solid #e5e7eb;
                  border-radius:12px;
                  font-size:12px;
                  font-weight:900;
                  outline:none;
                ">
            </label>

            <label style="flex:1;font-weight:900;color:#374151;font-size:12px;">
              Till
              <input id="__dl_till_row" type="number" min="1" placeholder="(blank = end)"
                style="
                  width:100%;
                  margin-top:4px;
                  padding:6px 8px;
                  border:1px solid #e5e7eb;
                  border-radius:12px;
                  font-size:12px;
                  font-weight:900;
                  outline:none;
                ">
            </label>
          </div>

          <p style="margin:6px 0 0;color:#9ca3af;font-size:11px;">
            Range is based on table rows. 0 values inside range will be skipped.
          </p>
        </div>

        <!-- Throttle -->
        <div>
          <p style="margin:0 0 6px;color:#111827;font-weight:900;font-size:12px;">
            Speed / Throttle
          </p>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-size:12px;font-weight:800;color:#374151;">
              Delay:
              <span id="__dl_throttle_label" style="color:#16a34a;font-weight:900;">1.5s</span>
            </span>

            <span id="__dl_throttle_mode"
              style="
                font-size:11px;
                font-weight:900;
                padding:4px 10px;
                border-radius:999px;
                background:#fef3c7;
                border:1px solid #fde68a;
                color:#92400e;
              ">
              Balanced
            </span>
          </div>

          <input id="__dl_throttle" type="range" min="500" max="6000" step="500" value="1500"
            style="width:100%;accent-color:#16a34a;">

          <div style="display:flex;justify-content:space-between;font-size:10px;color:#9ca3af;margin-top:4px;">
            <span>Fast (0.5s)</span><span>Safe (6s)</span>
          </div>

          <p style="margin:6px 0 0;color:#9ca3af;font-size:11px;line-height:1.4;">
            ⚠️ Higher speed may cause popup load timeouts.
          </p>
        </div>

        <!-- Auto Retry Toggle -->
        <label style="
          display:flex;
          gap:10px;
          align-items:flex-start;
          cursor:pointer;
          background:#eff6ff;
          border:1px solid #bfdbfe;
          padding:10px;
          border-radius:14px;
        ">
          <input type="checkbox" id="__dl_auto_retry"
            style="accent-color:#16a34a;margin-top:2px;">
          <span style="font-size:12px;color:#1e3a8a;font-weight:900;line-height:1.4;">
            Auto Retry Failed Rows Once
            <span style="display:block;font-size:11px;color:#6b7280;font-weight:800;">
              Automatically retries all failed rows at the end.
            </span>
          </span>
        </label>

      </div>

      <!-- Status -->
      <div id="__dl_status"
        style="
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
        Ready. Select a column and start.
      </div>

      <!-- Progress -->
      <div class="__dl_card">
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#6b7280;margin-bottom:7px;">
          <span id="__dl_progress_label" style="font-weight:900;color:#374151;">Progress: 0 / 0</span>
          <span id="__dl_eta" style="font-weight:900;">ETA: —</span>
        </div>

        <div style="
          background:#e5e7eb;
          border-radius:999px;
          height:10px;
          overflow:hidden;
          box-shadow: inset 0 1px 2px rgba(0,0,0,0.08);
        ">
          <div id="__dl_progress_bar"
            style="
              height:100%;
              width:0%;
              background:linear-gradient(90deg,#16a34a,#22c55e);
              border-radius:999px;
              transition:width 0.35s ease;
            "></div>
        </div>
      </div>

      <!-- Action buttons -->
      <div style="display:flex;gap:10px;">
        <button id="__dl_start_btn"
          class="__dl_btn"
          style="
            flex:1;
            background:linear-gradient(135deg,#16a34a,#22c55e);
            color:white;
            border:none;
            padding:11px;
            border-radius:14px;
            cursor:pointer;
            font-weight:900;
            font-size:13px;
            box-shadow:0 10px 22px rgba(34,197,94,0.28);
          "
        >
          ▶ Start
        </button>

        <button id="__dl_pause_btn"
          class="__dl_btn"
          style="
            flex:1;
            background:linear-gradient(135deg,#f59e0b,#fbbf24);
            color:white;
            border:none;
            padding:11px;
            border-radius:14px;
            cursor:pointer;
            font-weight:900;
            font-size:13px;
            display:none;
            box-shadow:0 10px 22px rgba(245,158,11,0.25);
          "
        >
          ⏸ Pause
        </button>

        <button id="__dl_stop_btn"
          class="__dl_btn"
          style="
            flex:1;
            background:linear-gradient(135deg,#ef4444,#f87171);
            color:white;
            border:none;
            padding:11px;
            border-radius:14px;
            cursor:pointer;
            font-weight:900;
            font-size:13px;
            display:none;
            box-shadow:0 10px 22px rgba(239,68,68,0.28);
          "
        >
          ⏹ Stop
        </button>
      </div>

      <!-- Activity Feed -->
      <div class="__dl_card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <p style="margin:0;color:#111827;font-weight:900;font-size:12px;">
            Recent Activity
          </p>
          <span style="font-size:10px;color:#9ca3af;font-weight:900;">
            last 6
          </span>
        </div>

        <div id="__dl_activity"
          style="
            max-height:120px;
            overflow-y:auto;
            border:1px solid #e5e7eb;
            border-radius:12px;
            background:#fafafa;
            font-size:11px;
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
          "
        >
          <div style="padding:10px;color:#9ca3af;text-align:center;">
            No activity yet.
          </div>
        </div>
      </div>

      <!-- Failed rows -->
      <div id="__dl_failed_section" style="display:none;">
        <div style="
          background:linear-gradient(180deg,#fef2f2,#fee2e2);
          border:1px solid #fecaca;
          border-radius:14px;
          padding:12px;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <p style="margin:0;color:#b91c1c;font-weight:900;font-size:12px;">
              ⚠️ Failed Rows (<span id="__dl_failed_count">0</span>)
            </p>

            <button id="__dl_retry_all"
              class="__dl_btn"
              style="
                background:#ef4444;
                border:none;
                color:white;
                padding:6px 12px;
                border-radius:12px;
                cursor:pointer;
                font-size:11px;
                font-weight:900;
                box-shadow:0 10px 22px rgba(239,68,68,0.28);
              "
            >
              ↺ Retry All
            </button>
          </div>

          <div id="__dl_failed_list"
            style="
              max-height:140px;
              overflow-y:auto;
              display:flex;
              flex-direction:column;
              gap:6px;
              padding-right:4px;
            ">
          </div>
        </div>
      </div>

      <div style="text-align:center;font-size:10px;color:#9ca3af;font-weight:900;padding-bottom:4px;">
        UI Enhanced Mode • Scroll enabled • Draggable • Pause/Resume • AutoRetry • Refresh Columns
      </div>

    </div>
  `;

  document.body.appendChild(panel);

  // ── DRAGGABLE PANEL ─────────────────────────────────────────
  (function makeDraggable() {
    const header = document.getElementById('__dl_header');
    if (!header) return;

    let isDragging = false;
    let startX = 0, startY = 0;
    let startLeft = 0, startTop = 0;

    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      isDragging = true;
      header.style.cursor = 'grabbing';

      const rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;

      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.left = startLeft + 'px';
      panel.style.top = startTop + 'px';

      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      panel.style.left = (startLeft + dx) + 'px';
      panel.style.top  = (startTop + dy) + 'px';
    });

    document.addEventListener('mouseup', () => {
      if (!isDragging) return;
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
    if (txt.includes('stopped')) {
      el.style.background = 'linear-gradient(180deg,#fef2f2,#fee2e2)';
      el.style.border = '1px solid #fecaca';
      el.style.color = '#7f1d1d';
    } else if (txt.includes('retry') || txt.includes('downloading') || txt.includes('opening') || txt.includes('paused')) {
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

    // Main
    document.getElementById('__dl_progress_bar').style.width = pct + '%';
    document.getElementById('__dl_progress_label').textContent =
      `Progress: ${n} / ${total} (${pct}%)`;

    // Mini
    document.getElementById('__dl_progress_bar_mini').style.width = pct + '%';
    document.getElementById('__dl_progress_label_mini').textContent =
      `Progress: ${n} / ${total} (${pct}%)`;

    uiStats.remaining = Math.max(0, total - n);
    updateStatsUI();
  };

  const setETA = (avgMs, remaining) => {
    if (!avgMs || !remaining) {
      document.getElementById('__dl_eta').textContent = 'ETA: —';
      document.getElementById('__dl_eta_mini').textContent = 'ETA: —';
      return;
    }
    const totalSec = Math.round((avgMs * remaining) / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;

    const txt = `ETA: ${m > 0 ? m + 'm ' : ''}${s}s`;
    document.getElementById('__dl_eta').textContent = txt;
    document.getElementById('__dl_eta_mini').textContent = txt;
  };

  function setSelectedColumnUI() {
    const idx = +document.querySelector('input[name="dl_col"]:checked')?.value;
    const label = headers.find(h => h.index === idx)?.label || '(none)';
    const el = document.getElementById('__dl_selected_col');
    if (el) el.textContent = label;
  }

  function renderActivity() {
    const box = document.getElementById('__dl_activity');
    if (!box) return;

    if (!activityFeed.length) {
      box.innerHTML = `<div style="padding:10px;color:#9ca3af;text-align:center;">No activity yet.</div>`;
      return;
    }

    box.innerHTML = activityFeed.map(a => `
      <div style="
        padding:7px 10px;
        border-bottom:1px solid #f3f4f6;
        background:${a.type === 'ok' ? '#f0fdf4' : a.type === 'fail' ? '#fef2f2' : '#fffbeb'};
        border-left:5px solid ${a.type === 'ok' ? '#86efac' : a.type === 'fail' ? '#fecaca' : '#fde68a'};
      ">
        <span style="color:#9ca3af;">${a.time}</span>
        <span style="font-weight:900;color:#111827;"> ${a.name}</span>
        <div style="font-size:10.5px;color:#6b7280;margin-top:2px;">${a.msg}</div>
      </div>
    `).join('');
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

  function updateStatsUI() {
    const d  = document.getElementById('__dl_stat_downloaded');
    const f  = document.getElementById('__dl_stat_failed');
    const r  = document.getElementById('__dl_stat_remaining');

    const dm = document.getElementById('__dl_stat_downloaded_mini');
    const fm = document.getElementById('__dl_stat_failed_mini');
    const rm = document.getElementById('__dl_stat_remaining_mini');

    if (d)  d.textContent  = uiStats.downloaded;
    if (f)  f.textContent  = uiStats.failed;
    if (r)  r.textContent  = uiStats.remaining;

    if (dm) dm.textContent = uiStats.downloaded;
    if (fm) fm.textContent = uiStats.failed;
    if (rm) rm.textContent = uiStats.remaining;
  }

  // Throttle slider label
  document.getElementById('__dl_throttle').oninput = function () {
    const v = +this.value;
    document.getElementById('__dl_throttle_label').textContent =
      (v / 1000).toFixed(1) + 's';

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

  // Clamp range inputs
  function clampRangeInputs() {
    const fromEl = document.getElementById('__dl_from_row');
    const tillEl = document.getElementById('__dl_till_row');
    if (!fromEl || !tillEl) return;

    let from = +fromEl.value;
    if (from < 1) from = 1;
    fromEl.value = from;

    // till can be blank
    if (tillEl.value.trim() !== '') {
      let till = +tillEl.value;
      if (till < from) till = from;
      tillEl.value = till;
    }
  }

  document.getElementById('__dl_from_row').oninput = clampRangeInputs;
  document.getElementById('__dl_till_row').oninput = clampRangeInputs;

  // ── COLUMN LIST RENDER (REFRESHABLE) ─────────────────────────
  function renderColumnOptions() {
    const wrap = document.getElementById('__dl_col_options');
    if (!wrap) return;

    if (!headers.length) {
      wrap.innerHTML = `<div style="padding:10px;color:#ef4444;font-weight:900;">⚠️ No columns found</div>`;
      return;
    }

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
        transition:transform .12s ease, background .12s ease, border .12s ease;
        font-weight:800;
        color:#374151;
      ">
        <span style="display:flex;align-items:center;gap:8px;">
          <input type="radio" name="dl_col" value="${h.index}"
            style="accent-color:#16a34a;">
          <span>${h.label}</span>
        </span>
        <span style="font-size:10px;color:#9ca3af;">#${h.index}</span>
      </label>
    `).join('');

    // default select CPKM if exists, else first
    const cpkm = [...wrap.querySelectorAll('input[name="dl_col"]')]
      .find(r => headers.find(h => h.index == r.value)?.label === 'CPKM');

    if (cpkm) cpkm.checked = true;
    else wrap.querySelector('input[name="dl_col"]')?.click();

    wrap.querySelectorAll('input[name="dl_col"]').forEach(r => {
      r.addEventListener('change', () => setSelectedColumnUI());
    });

    setSelectedColumnUI();
  }

  renderColumnOptions();

  // ── REFRESH BUTTON (FEATURE) ─────────────────────────────────
  document.getElementById('__dl_refresh_cols').onclick = () => {
    headers = detectHeaders();
    renderColumnOptions();
    setStatus(`🔄 Columns refreshed (${headers.length} found)`);
    pushActivity('warn', 'Refresh', `Columns refreshed (${headers.length})`);
  };

  // ── MINIMIZE ────────────────────────────────────────────────
  document.getElementById('__dl_minimize').onclick = () => {
    isMinimized = !isMinimized;
    const scroll = document.getElementById('__dl_scroll');
    const mini = document.getElementById('__dl_mini');
    const btn = document.getElementById('__dl_minimize');

    if (!scroll || !btn || !mini) return;

    if (isMinimized) {
      scroll.style.display = 'none';
      mini.style.display = 'block';
      btn.textContent = '+';
      panel.style.width = '360px';
    } else {
      scroll.style.display = 'flex';
      mini.style.display = 'none';
      btn.textContent = '—';
      panel.style.width = '420px';
    }
  };

  // ── CLOSE BUTTON TERMINATES PROCESS ───────────────────────────
  document.getElementById('__dl_close_panel').onclick = () => {
    shouldStop = true;
    isPaused = false;
    stopKeepalive();
    panel.remove();
  };

  // ── PAUSE BUTTON (MAIN + MINI) ────────────────────────────────
  function togglePause() {
    isPaused = !isPaused;

    const btnMain = document.getElementById('__dl_pause_btn');
    const btnMini = document.getElementById('__dl_pause_btn_mini');

    if (isPaused) {
      if (btnMain) btnMain.textContent = '▶ Resume';
      if (btnMini) btnMini.textContent = '▶ Resume';

      if (btnMain) btnMain.style.background = 'linear-gradient(135deg,#16a34a,#22c55e)';
      if (btnMini) btnMini.style.background = 'linear-gradient(135deg,#16a34a,#22c55e)';

      setStatus('⏸ Paused. Click Resume to continue...');
      pushActivity('warn', 'PAUSE', 'Paused by user');
    } else {
      if (btnMain) btnMain.textContent = '⏸ Pause';
      if (btnMini) btnMini.textContent = '⏸ Pause';

      if (btnMain) btnMain.style.background = 'linear-gradient(135deg,#f59e0b,#fbbf24)';
      if (btnMini) btnMini.style.background = 'linear-gradient(135deg,#f59e0b,#fbbf24)';

      setStatus('▶ Resuming...');
      pushActivity('warn', 'RESUME', 'Resumed by user');
    }
  }

  document.getElementById('__dl_pause_btn').onclick = togglePause;
  document.getElementById('__dl_pause_btn_mini').onclick = togglePause;

  // ── STOP BUTTON (MAIN + MINI) ────────────────────────────────
  function stopRun() {
    shouldStop = true;
    isPaused = false;
    stopKeepalive();

    setStatus('⏹ Stopping after current row...');
    pushActivity('warn', 'STOP', 'Stopping after current row...');

    document.getElementById('__dl_stop_btn').style.display  = 'none';
    document.getElementById('__dl_pause_btn').style.display = 'none';
    document.getElementById('__dl_start_btn').style.display = 'block';

    document.getElementById('__dl_stop_btn_mini').style.display  = 'none';
    document.getElementById('__dl_pause_btn_mini').style.display = 'none';
  }

  document.getElementById('__dl_stop_btn').onclick = stopRun;
  document.getElementById('__dl_stop_btn_mini').onclick = stopRun;

  // ── ADD FAILED ROW TO UI ─────────────────────────────────────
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
          max-width:240px;
        " title="${entry.fleetName}">
          ${entry.fleetName}
        </div>

        <div style="font-size:10px;color:#9ca3af;font-weight:900;margin-top:2px;">
          Row #${entry.originalIndex + 1}
        </div>
      </div>

      <button
        class="__dl_btn"
        style="
          background:linear-gradient(135deg,#ef4444,#f87171);
          color:white;
          border:none;
          border-radius:12px;
          padding:6px 12px;
          cursor:pointer;
          font-size:11px;
          font-weight:900;
          white-space:nowrap;
          box-shadow:0 10px 22px rgba(239,68,68,0.25);
        "
      >
        ↺ Retry
      </button>
    `;

    item.querySelector('button').onclick = () => runBatch([entry], item);
    document.getElementById('__dl_failed_list').appendChild(item);
  }

  // ── CORE RUN FUNCTION ────────────────────────────────────────
  async function runBatch(targets, retryItem = null) {
    const throttleMs = +document.getElementById('__dl_throttle').value;
    let success = 0, localFailed = 0;
    const timings = [];

    uiStats.remaining = targets.length;
    updateStatsUI();

    for (let i = 0; i < targets.length; i++) {

      while (isPaused && !shouldStop) {
        await wait(400);
      }

      if (shouldStop) { setStatus('⏹ Stopped by user.'); break; }

      const { fleetName, span, originalIndex } = targets[i];
      const rowNum = originalIndex + 1;

      setStatus(`[${i+1}/${targets.length}] Opening: ${fleetName}`);
      console.log(`\n[${rowNum}] ${fleetName}`);

      const rowStart = Date.now();

      try {
        span.click();
        await waitForElement('.bg-green-500');
        const popup = await waitForPopupData();
        const rowCount = popup.querySelectorAll('tbody tr').length;
        console.log(`  ✔ ${rowCount} vehicles loaded`);

        const downloadBtn =
          popup.querySelector('button.text-blue-500') ||
          [...popup.querySelectorAll('button')].find(b => b.textContent.trim() === 'Download');
        if (!downloadBtn) throw new Error('Download button not found');

        downloadBtn.click();
        setStatus(`[${i+1}/${targets.length}] Downloading: ${fleetName}`);
        await wait(POST_DOWNLOAD_WAIT);

        const closeBtn = popup.querySelector('.bg-green-500 button');
        if (!closeBtn) throw new Error('Close button not found');
        closeBtn.click();

        success++;
        console.log(`  ✔ Done`);

        uiStats.downloaded++;
        uiStats.remaining = Math.max(0, targets.length - (i + 1));
        updateStatsUI();

        pushActivity('ok', fleetName, `Downloaded successfully (row ${rowNum})`);

        if (retryItem) retryItem.remove();

      } catch (err) {
        console.warn(`  ✘ ${err.message}`);
        const stuck = document.querySelector('.bg-green-500')?.closest('.fixed');
        if (stuck) stuck.querySelector('button')?.click();
        localFailed++;

        pushActivity('fail', fleetName, `FAILED: ${err.message} (row ${rowNum})`);

        if (!retryItem) addFailedRow(targets[i]);
      }

      const elapsed = Date.now() - rowStart;
      timings.push(elapsed + throttleMs);
      const avg = timings.reduce((a, b) => a + b, 0) / timings.length;
      const remaining = targets.length - (i + 1);

      setProgress(i + 1, targets.length);
      setETA(avg, remaining);

      await wait(throttleMs);
    }

    return { success, localFailed };
  }

  // ── START BUTTON ─────────────────────────────────────────────
  document.getElementById('__dl_start_btn').onclick = async () => {
    await requestNotificationPermission();

    const selectedIndex = +document.querySelector('input[name="dl_col"]:checked')?.value;
    const selectedLabel = headers.find(h => h.index === selectedIndex)?.label;
    if (isNaN(selectedIndex)) return setStatus('⚠️ Please select a column first.');

    clampRangeInputs();

    const fromRow = Math.max(1, +document.getElementById('__dl_from_row').value) - 1;

    // till can be blank (means end)
    const tillRaw = document.getElementById('__dl_till_row').value.trim();
    const tillRow = tillRaw === '' ? Infinity : +tillRaw;

    shouldStop = false;
    isPaused = false;
    failedRows = [];

    document.getElementById('__dl_failed_section').style.display = 'none';
    document.getElementById('__dl_failed_list').innerHTML = '';
    document.getElementById('__dl_failed_count').textContent = '0';

    document.getElementById('__dl_start_btn').style.display = 'none';
    document.getElementById('__dl_pause_btn').style.display = 'block';
    document.getElementById('__dl_stop_btn').style.display  = 'block';

    document.getElementById('__dl_pause_btn_mini').style.display = 'block';
    document.getElementById('__dl_stop_btn_mini').style.display  = 'block';

    uiStats = { downloaded: 0, failed: 0, remaining: 0 };
    activityFeed = [];
    renderActivity();
    updateStatsUI();

    startKeepalive();

    // IMPORTANT: From/Till is based on ALL TABLE ROWS (including zeros)
    const allRows = [...document.querySelectorAll('tbody tr')];

    const safeTill = Math.min(allRows.length, tillRow === Infinity ? allRows.length : tillRow);

    // Slice rows first, THEN filter out zeros
    const slicedRows = allRows.slice(fromRow, safeTill);

    const targets = slicedRows
      .map((row, i) => {
        const originalIndex = fromRow + i;
        return {
          originalIndex,
          fleetName: row.querySelectorAll('td')[1]?.textContent.trim(),
          span: row.querySelectorAll('td')[selectedIndex]?.querySelector('span')
        };
      })
      .filter(r => r.span && r.span.textContent.trim() !== '0');

    uiStats.remaining = targets.length;
    updateStatsUI();

    setProgress(0, targets.length);
    setETA(null, null);

    setStatus(`Starting ${targets.length} downloads for "${selectedLabel}"...`);
    pushActivity('warn', selectedLabel, `Started rows ${fromRow + 1} → ${safeTill} (skipping 0s)`);

    console.log(
      `%c[Downloader] Targets: ${targets.length} | Column: ${selectedLabel} | Rows: ${fromRow + 1} → ${safeTill}`,
      'color:green;font-weight:bold'
    );

    const { success, localFailed } = await runBatch(targets);

    stopKeepalive();

    // ── AUTO RETRY FAILED ──────────────────────────────────────
    const autoRetry = document.getElementById('__dl_auto_retry').checked;

    if (!shouldStop && autoRetry && failedRows.length) {
      const toRetry = [...failedRows];
      failedRows = [];

      document.getElementById('__dl_failed_list').innerHTML = '';
      document.getElementById('__dl_failed_count').textContent = '0';
      document.getElementById('__dl_failed_section').style.display = 'none';

      uiStats.failed = 0;
      updateStatsUI();

      setStatus(`Auto retrying ${toRetry.length} failed rows...`);
      pushActivity('warn', 'AutoRetry', `Retrying ${toRetry.length} failed rows...`);

      startKeepalive();
      await runBatch(toRetry);
      stopKeepalive();
    }

    const summary = `✅ Done — ${success} downloaded, ${localFailed} failed.`;
    setStatus(summary + (localFailed > 0 ? ' See failed rows below.' : ''));

    const statusBox = document.getElementById('__dl_status');
    if (statusBox) {
      statusBox.classList.remove('__dl_pulse_done');
      void statusBox.offsetWidth;
      statusBox.classList.add('__dl_pulse_done');
      setTimeout(() => statusBox.classList.remove('__dl_pulse_done'), 1500);
    }

    console.log(`%c\n${summary}`, 'color:green;font-weight:bold;font-size:14px');
    pushActivity(localFailed > 0 ? 'fail' : 'ok', 'Batch', summary);

    sendNotification('Bulk Downloader Complete',
      `${success} files downloaded. ${localFailed} failed.`);

    document.getElementById('__dl_start_btn').style.display = 'block';
    document.getElementById('__dl_pause_btn').style.display = 'none';
    document.getElementById('__dl_stop_btn').style.display  = 'none';

    document.getElementById('__dl_pause_btn_mini').style.display = 'none';
    document.getElementById('__dl_stop_btn_mini').style.display  = 'none';

    document.getElementById('__dl_pause_btn').textContent = '⏸ Pause';
    document.getElementById('__dl_pause_btn').style.background =
      'linear-gradient(135deg,#f59e0b,#fbbf24)';

    document.getElementById('__dl_pause_btn_mini').textContent = '⏸ Pause';
    document.getElementById('__dl_pause_btn_mini').style.background =
      'linear-gradient(135deg,#f59e0b,#fbbf24)';
  };

  // ── RETRY ALL BUTTON ─────────────────────────────────────────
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
    document.getElementById('__dl_stop_btn').style.display  = 'block';

    document.getElementById('__dl_pause_btn_mini').style.display = 'block';
    document.getElementById('__dl_stop_btn_mini').style.display  = 'block';

    startKeepalive();

    setStatus(`Retrying ${toRetry.length} failed rows...`);
    pushActivity('warn', 'Retry', `Retrying ${toRetry.length} failed rows...`);
    setProgress(0, toRetry.length);

    const { success, localFailed } = await runBatch(toRetry);
    stopKeepalive();

    setStatus(`Retry done — ${success} ok, ${localFailed} still failing.`);
    pushActivity(localFailed > 0 ? 'fail' : 'ok', 'Retry', `Recovered: ${success} | Still failing: ${localFailed}`);

    sendNotification('Retry Complete', `${success} recovered. ${localFailed} still failed.`);

    document.getElementById('__dl_start_btn').style.display = 'block';
    document.getElementById('__dl_pause_btn').style.display = 'none';
    document.getElementById('__dl_stop_btn').style.display  = 'none';

    document.getElementById('__dl_pause_btn_mini').style.display = 'none';
    document.getElementById('__dl_stop_btn_mini').style.display  = 'none';

    document.getElementById('__dl_pause_btn').textContent = '⏸ Pause';
    document.getElementById('__dl_pause_btn').style.background =
      'linear-gradient(135deg,#f59e0b,#fbbf24)';

    document.getElementById('__dl_pause_btn_mini').textContent = '⏸ Pause';
    document.getElementById('__dl_pause_btn_mini').style.background =
      'linear-gradient(135deg,#f59e0b,#fbbf24)';
  };

})();