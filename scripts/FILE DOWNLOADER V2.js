(() => {

  // ─── CONFIG (all overridable via sliders) ───────────────────
  const CFG = {
    popupAppearTimeout : 8000,
    popupDataTimeout   : 8000,
    postDownloadWait   : 3000,
    keepaliveInterval  : 30000,
    throttleMs         : 1500,
    maxRetries         : 1,
  };

  const STORAGE_KEY_COL    = '__dl_last_col';
  const STORAGE_KEY_DARK   = '__dl_dark_mode';
  const MAX_CONSEC_FAILS   = 3;

  const wait = ms => new Promise(res => setTimeout(res, ms));

  // ── STATE ────────────────────────────────────────────────────
  let shouldStop     = false;
  let isPaused       = false;
  let failedRows     = [];
  let keepaliveTimer = null;
  let isRunning      = false;
  let isMinimized    = false;
  let isDarkMode     = false;
  let consecutiveFails = 0;
  let loadTimings    = [];

  let uiStats = { downloaded: 0, failed: 0, remaining: 0 };
  let activityFeed  = [];
  let allTargets    = [];
  let targetStatusMap = {};

  let headers = [];

  // ── STYLE ────────────────────────────────────────────────────
  document.getElementById('__dl_style')?.remove();
  const style = document.createElement('style');
  style.id = '__dl_style';
  style.textContent = `
    #__dl_panel * { box-sizing:border-box; }
    #__dl_panel { --g:#16a34a;--gl:#f0fdf4;--gm:#bbf7d0;
      --a:#d97706;--r:#dc2626;--b:#2563eb;--bl:#dbeafe;
      --s50:#f8fafc;--s100:#f1f5f9;--s200:#e2e8f0;--s300:#cbd5e1;
      --s400:#94a3b8;--s500:#64748b;--s700:#334155;--s800:#1e293b;
      --bg:#fff;--bg2:#f8fafc;--border:#e2e8f0;--txt:#1e293b;--txt2:#64748b;
    }
    #__dl_panel.dark { --bg:#1e293b;--bg2:#0f172a;--border:#334155;--txt:#f1f5f9;--txt2:#94a3b8;--s50:#1e293b;--s100:#334155;--s200:#475569;--s800:#f1f5f9; }
    #__dl_panel *::-webkit-scrollbar { width:4px; }
    #__dl_panel *::-webkit-scrollbar-track { background:var(--bg2); border-radius:4px; }
    #__dl_panel *::-webkit-scrollbar-thumb { background:var(--s300);border-radius:4px; }
    .__dl_btn { transition:transform .15s,filter .15s;user-select:none;cursor:pointer; }
    .__dl_btn:hover { transform:translateY(-1px);filter:brightness(1.06); }
    .__dl_btn:active { transform:translateY(0) scale(0.98); }
    .__dl_sec { border:1.5px solid var(--border);border-radius:10px;overflow:hidden;flex-shrink:0; }
    .__dl_sec-hdr { display:flex;justify-content:space-between;align-items:center;
      padding:9px 12px;background:var(--bg2);cursor:pointer;min-height:40px; }
    .__dl_sec-body { padding:11px 12px;background:var(--bg); }
    .__dl_field { width:100%;padding:7px 10px;background:var(--bg);border:1.5px solid var(--border);
      color:var(--txt);border-radius:8px;font-size:11px;outline:none;transition:border-color .15s; }
    .__dl_field:focus { border-color:var(--g); }
    .__dl_chip { display:inline-block;padding:2px 7px;border-radius:4px;font-size:9px;
      font-weight:700;font-family:monospace;border:1px solid;transition:all .15s; }
    .__dl_chip-pending { background:var(--s100);border-color:var(--s200);color:var(--s400); }
    .__dl_chip-active  { background:#fef3c7;border-color:#fbbf24;color:#92400e;animation:__dl_pulse 1s infinite; }
    .__dl_chip-done    { background:var(--gl);border-color:var(--gm);color:var(--g); }
    .__dl_chip-failed  { background:#fef2f2;border-color:#fecaca;color:var(--r); }
    .__dl_range-row { display:flex;align-items:center;gap:8px;padding:4px 0; }
    .__dl_range-lbl { font-size:10px;color:var(--txt2);flex:1;line-height:1.3; }
    .__dl_range-val { font-size:10px;font-weight:700;color:var(--g);width:42px;text-align:right;flex-shrink:0; }
    .__dl_range-inp { flex:1;accent-color:var(--g);cursor:pointer; }
    .__dl_lf { padding:2px 8px;border-radius:99px;font-size:9px;font-weight:600;cursor:pointer;
      border:1px solid var(--border);background:var(--bg2);color:var(--txt2);transition:all .15s; }
    .__dl_lf.lf-on { background:var(--gl);border-color:var(--gm);color:var(--g); }
    .__dl_lf.lf-fail { background:#fef2f2;border-color:#fecaca;color:var(--r); }
    .__dl_hdr-btn { background:rgba(255,255,255,0.18);border:1px solid rgba(255,255,255,0.3);
      color:rgba(255,255,255,0.9);width:26px;height:26px;border-radius:7px;
      display:flex;align-items:center;justify-content:center;font-size:12px;transition:all .15s; }
    .__dl_hdr-btn:hover { background:rgba(239,68,68,0.3);color:#fff; }
    @keyframes __dl_pulse { 0%,100%{opacity:1} 50%{opacity:.5} }
    @keyframes __dl_slidein { from{opacity:0;transform:translateY(-8px)} to{opacity:1;transform:translateY(0)} }
    @keyframes __dl_bar { 0%{background-position:200% center} 100%{background-position:-200% center} }
    .__dl_bar-fill { background:linear-gradient(90deg,#16a34a,#22c55e,#16a34a);
      background-size:200% auto;animation:__dl_bar 2s linear infinite; }
  `;
  document.head.appendChild(style);

  // ── REMOVE OLD ───────────────────────────────────────────────
  document.getElementById('__dl_panel')?.remove();

  // ── BUILD PANEL ──────────────────────────────────────────────
  const panel = document.createElement('div');
  panel.id = '__dl_panel';
  panel.style.cssText = `
    position:fixed;top:16px;right:16px;z-index:99999;width:360px;max-height:95vh;
    display:flex;flex-direction:column;overflow:hidden;border-radius:14px;
    background:var(--bg);border:1px solid var(--border);
    box-shadow:0 4px 6px -1px rgba(0,0,0,.07),0 10px 40px rgba(0,0,0,.12);
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
    font-size:13px;color:var(--txt);animation:__dl_slidein .25s ease;
  `;

  panel.innerHTML = `
    <!-- HEADER -->
    <div id="__dl_hdr" style="background:linear-gradient(135deg,#16a34a,#059669);
      padding:12px 14px;flex-shrink:0;cursor:grab;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-weight:800;font-size:14px;color:#fff;">📥 Hub Exporter</div>
          <div style="font-size:9px;color:rgba(255,255,255,0.6);margin-top:1px;">
            v2.0 · <span id="__dl_ka_dot" style="display:inline-block;width:6px;height:6px;
              border-radius:99px;background:rgba(255,255,255,0.3);margin-right:2px;vertical-align:middle;"></span>
            <span id="__dl_ka_txt">Keepalive OFF</span>
          </div>
        </div>
        <div style="display:flex;gap:5px;">
          <button id="__dl_dark_btn" class="__dl_hdr-btn __dl_btn" title="Dark mode">🌙</button>
          <button id="__dl_min_btn" class="__dl_hdr-btn __dl_btn" title="Minimize">─</button>
          <button id="__dl_x_btn" class="__dl_hdr-btn __dl_btn" title="Close">✕</button>
        </div>
      </div>
    </div>

    <!-- MINI BAR -->
    <div id="__dl_mini" style="display:none;padding:10px 13px;background:var(--bg);
      border-top:1px solid var(--border);flex-shrink:0;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <div style="display:flex;gap:8px;font-size:11px;font-weight:700;">
          <span style="color:var(--g);">✅<span id="__dl_m_done">0</span></span>
          <span style="color:var(--r);">❌<span id="__dl_m_fail">0</span></span>
          <span style="color:var(--b);">⏳<span id="__dl_m_rem">0</span></span>
        </div>
        <span id="__dl_m_pct" style="font-size:11px;color:var(--txt2);font-weight:700;">0%</span>
      </div>
      <div style="background:var(--border);border-radius:999px;height:4px;margin-top:5px;overflow:hidden;">
        <div id="__dl_mini_bar" class="__dl_bar-fill" style="height:100%;width:0%;border-radius:999px;transition:width .35s;"></div>
      </div>
      <div style="display:flex;gap:6px;margin-top:8px;">
        <button id="__dl_m_pause" class="__dl_btn" style="flex:1;background:linear-gradient(135deg,#f59e0b,#d97706);
          color:#fff;border:none;padding:7px;border-radius:8px;font-weight:700;font-size:11px;display:none;">⏸ Pause</button>
        <button id="__dl_m_stop" class="__dl_btn" style="flex:1;background:linear-gradient(135deg,#ef4444,#dc2626);
          color:#fff;border:none;padding:7px;border-radius:8px;font-weight:700;font-size:11px;display:none;">⏹ Stop</button>
      </div>
    </div>

    <!-- BODY -->
    <div id="__dl_body" style="padding:12px;display:flex;flex-direction:column;gap:10px;
      overflow-y:auto;flex:1;">

      <!-- Stats -->
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
        <div style="background:var(--gl);border:1px solid var(--gm);border-radius:9px;padding:8px;text-align:center;">
          <div id="__dl_s_done" style="font-size:18px;font-weight:800;color:var(--g);">0</div>
          <div style="font-size:8px;color:var(--g);font-weight:700;text-transform:uppercase;">Done</div>
        </div>
        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:9px;padding:8px;text-align:center;">
          <div id="__dl_s_fail" style="font-size:18px;font-weight:800;color:var(--r);">0</div>
          <div style="font-size:8px;color:var(--r);font-weight:700;text-transform:uppercase;">Failed</div>
        </div>
        <div style="background:var(--bl);border:1px solid #93c5fd;border-radius:9px;padding:8px;text-align:center;">
          <div id="__dl_s_rem" style="font-size:18px;font-weight:800;color:var(--b);">0</div>
          <div style="font-size:8px;color:var(--b);font-weight:700;text-transform:uppercase;">Remaining</div>
        </div>
      </div>

      <!-- Column selector -->
      <div class="__dl_sec">
        <div class="__dl_sec-hdr" id="__dl_col_hdr">
          <span style="font-size:11px;font-weight:700;color:var(--txt);">📊 Select Column</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <button id="__dl_refresh_btn" class="__dl_btn" style="background:var(--gl);border:1px solid var(--gm);
              color:var(--g);padding:3px 8px;border-radius:6px;font-size:9px;font-weight:700;">⟳ Refresh</button>
            <span id="__dl_col_arrow" style="font-size:10px;color:var(--txt2);">▼</span>
          </div>
        </div>
        <div class="__dl_sec-body" id="__dl_col_body">
          <div id="__dl_col_list" style="display:flex;flex-direction:column;gap:5px;
            max-height:130px;overflow-y:auto;padding-right:4px;"></div>
          <div style="font-size:9px;color:var(--txt2);margin-top:5px;">
            Selected: <b id="__dl_sel_col" style="color:var(--g);">(none)</b>
          </div>
        </div>
      </div>

      <!-- Range + Throttle + Retries -->
      <div class="__dl_sec">
        <div class="__dl_sec-hdr" id="__dl_range_hdr">
          <span style="font-size:11px;font-weight:700;color:var(--txt);">⚙️ Run Settings</span>
          <span id="__dl_range_arrow" style="font-size:10px;color:var(--txt2);">▼</span>
        </div>
        <div class="__dl_sec-body" id="__dl_range_body">
          <!-- Row range -->
          <div style="font-size:9px;font-weight:700;color:var(--txt2);text-transform:uppercase;
            letter-spacing:.8px;margin-bottom:6px;">Row Range</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
            <div>
              <div style="font-size:9px;color:var(--txt2);margin-bottom:3px;">From</div>
              <input id="__dl_from" class="__dl_field" type="number" min="1" value="1">
            </div>
            <div>
              <div style="font-size:9px;color:var(--txt2);margin-bottom:3px;">Till (blank = end)</div>
              <input id="__dl_till" class="__dl_field" type="number" min="1" placeholder="end">
            </div>
          </div>
          <div style="height:1px;background:var(--border);margin-bottom:10px;"></div>
          <!-- Throttle -->
          <div style="font-size:9px;font-weight:700;color:var(--txt2);text-transform:uppercase;
            letter-spacing:.8px;margin-bottom:6px;">Speed / Throttle</div>
          <div class="__dl_range-row">
            <div class="__dl_range-lbl">Delay between rows</div>
            <input type="range" class="__dl_range-inp" id="__dl_throttle_sl" min="500" max="6000" step="500" value="1500">
            <div class="__dl_range-val" id="__dl_throttle_v">1.5s</div>
          </div>
          <div style="font-size:9px;color:var(--txt2);margin-bottom:10px;">
            Mode: <span id="__dl_throttle_mode" style="font-weight:700;color:var(--a);">Balanced</span>
          </div>
          <div style="height:1px;background:var(--border);margin-bottom:10px;"></div>
          <!-- Retries -->
          <div style="font-size:9px;font-weight:700;color:var(--txt2);text-transform:uppercase;
            letter-spacing:.8px;margin-bottom:6px;">Per-Row Retries</div>
          <div class="__dl_range-row">
            <div class="__dl_range-lbl">Attempts per row (inline)</div>
            <input type="range" class="__dl_range-inp" id="__dl_retry_sl" min="1" max="3" step="1" value="1">
            <div class="__dl_range-val" id="__dl_retry_v">1×</div>
          </div>
          <div style="height:1px;background:var(--border);margin:10px 0;"></div>
          <!-- Auto retry at end -->
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" id="__dl_auto_retry" style="accent-color:var(--g);">
            <div>
              <div style="font-size:10px;font-weight:700;color:var(--txt);">Auto-retry failed rows at end</div>
              <div style="font-size:9px;color:var(--txt2);">One extra pass after all rows complete</div>
            </div>
          </label>
        </div>
      </div>

      <!-- Timing Controls -->
      <div class="__dl_sec">
        <div class="__dl_sec-hdr" id="__dl_timing_hdr">
          <span style="font-size:11px;font-weight:700;color:var(--txt);">⏱ Timing Controls</span>
          <span id="__dl_timing_arrow" style="font-size:10px;color:var(--txt2);">▼</span>
        </div>
        <div class="__dl_sec-body" id="__dl_timing_body" style="display:none;">
          <div class="__dl_range-row">
            <div class="__dl_range-lbl">Popup appear timeout</div>
            <input type="range" class="__dl_range-inp" id="ts_popup_appear" min="3" max="20" step="1" value="8">
            <div class="__dl_range-val" id="ts_popup_appear_v">8s</div>
          </div>
          <div class="__dl_range-row">
            <div class="__dl_range-lbl">Popup data load timeout</div>
            <input type="range" class="__dl_range-inp" id="ts_popup_data" min="3" max="20" step="1" value="8">
            <div class="__dl_range-val" id="ts_popup_data_v">8s</div>
          </div>
          <div class="__dl_range-row">
            <div class="__dl_range-lbl">Post-download wait</div>
            <input type="range" class="__dl_range-inp" id="ts_post_dl" min="1" max="8" step="1" value="3">
            <div class="__dl_range-val" id="ts_post_dl_v">3s</div>
          </div>
          <div class="__dl_range-row">
            <div class="__dl_range-lbl">Keepalive ping interval</div>
            <input type="range" class="__dl_range-inp" id="ts_keepalive" min="10" max="60" step="5" value="30">
            <div class="__dl_range-val" id="ts_keepalive_v">30s</div>
          </div>
          <button id="__dl_timing_reset" style="margin-top:8px;width:100%;padding:6px;
            background:var(--bg2);border:1px solid var(--border);border-radius:7px;
            cursor:pointer;font-size:10px;font-weight:600;color:var(--txt2);">
            ↺ Reset to defaults
          </button>
        </div>
      </div>

      <!-- Status -->
      <div style="background:var(--bg2);border:1.5px solid var(--border);border-radius:9px;
        padding:8px 11px;font-size:11px;color:var(--txt2);min-height:34px;line-height:1.5;">
        <span id="__dl_status">Ready. Select a column and press Play.</span>
      </div>

      <!-- Progress -->
      <div>
        <div style="display:flex;justify-content:space-between;font-size:10px;
          color:var(--txt2);margin-bottom:5px;font-weight:600;">
          <span id="__dl_prog_lbl">0 / 0</span>
          <span id="__dl_eta_lbl">ETA —</span>
        </div>
        <div style="background:var(--border);border-radius:999px;height:6px;overflow:hidden;">
          <div id="__dl_bar" class="__dl_bar-fill" style="height:100%;width:0%;
            border-radius:999px;transition:width .35s;"></div>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:3px;font-size:9px;color:var(--txt2);">
          <span id="__dl_finish_time">—</span>
          <span id="__dl_elapsed_lbl">0s elapsed</span>
        </div>
      </div>

      <!-- Buttons -->
      <div style="display:flex;gap:5px;">
        <button id="__dl_start" class="__dl_btn" style="flex:1;background:linear-gradient(135deg,#16a34a,#059669);
          color:#fff;border:none;padding:9px;border-radius:8px;font-weight:700;font-size:12px;">▶ Play</button>
        <button id="__dl_pause" class="__dl_btn" style="flex:1;background:linear-gradient(135deg,#f59e0b,#d97706);
          color:#fff;border:none;padding:9px;border-radius:8px;font-weight:700;font-size:12px;display:none;">⏸ Pause</button>
        <button id="__dl_stop" class="__dl_btn" style="flex:1;background:linear-gradient(135deg,#ef4444,#dc2626);
          color:#fff;border:none;padding:9px;border-radius:8px;font-weight:700;font-size:12px;display:none;">⏹ Stop</button>
      </div>

      <div style="height:1px;background:var(--border);flex-shrink:0;"></div>

      <!-- Tracker -->
      <div>
        <div style="font-size:9px;font-weight:700;color:var(--txt2);text-transform:uppercase;
          letter-spacing:.8px;margin-bottom:5px;">Row Tracker</div>
        <div id="__dl_tracker" style="display:flex;flex-wrap:wrap;gap:3px;max-height:68px;
          overflow-y:auto;padding:7px;background:var(--bg);border:1.5px solid var(--border);
          border-radius:9px;">
          <span style="color:var(--s300);font-size:10px;">No rows yet.</span>
        </div>
      </div>

      <!-- Activity Log -->
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
          <div style="font-size:9px;font-weight:700;color:var(--txt2);text-transform:uppercase;
            letter-spacing:.8px;">Activity Log</div>
          <div style="display:flex;gap:3px;align-items:center;">
            <span class="__dl_lf lf-on" data-filter="ALL">ALL</span>
            <span class="__dl_lf" data-filter="DONE">Done</span>
            <span class="__dl_lf lf-fail" data-filter="FAILED">Failed</span>
            <button id="__dl_csv" style="background:var(--gl);border:1px solid var(--gm);
              color:var(--g);padding:2px 7px;border-radius:5px;cursor:pointer;
              font-size:9px;font-weight:700;margin-left:3px;">⬇ CSV</button>
          </div>
        </div>
        <div id="__dl_log" style="max-height:140px;overflow-y:auto;border:1.5px solid var(--border);
          border-radius:9px;background:var(--bg);">
          <div style="padding:10px;color:var(--s300);text-align:center;font-size:10px;">No activity yet.</div>
        </div>
      </div>

      <!-- Failed Rows -->
      <div id="__dl_failed_sec" style="display:none;">
        <div style="background:#fef2f2;border:1.5px solid #fecaca;border-radius:10px;padding:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span style="font-size:11px;font-weight:700;color:var(--r);">
              ⚠️ Failed Rows (<span id="__dl_failed_count">0</span>)
            </span>
            <button id="__dl_retry_all" class="__dl_btn" style="background:#ef4444;border:none;
              color:#fff;padding:5px 10px;border-radius:7px;font-size:10px;font-weight:700;">↺ Retry All</button>
          </div>
          <div id="__dl_failed_list" style="max-height:130px;overflow-y:auto;
            display:flex;flex-direction:column;gap:5px;"></div>
        </div>
      </div>

    </div>
  `;

  document.body.appendChild(panel);

  // ── DARK MODE ────────────────────────────────────────────────
  isDarkMode = localStorage.getItem(STORAGE_KEY_DARK) === 'true';
  if (isDarkMode) panel.classList.add('dark');

  document.getElementById('__dl_dark_btn').addEventListener('click', () => {
    isDarkMode = !isDarkMode;
    panel.classList.toggle('dark', isDarkMode);
    localStorage.setItem(STORAGE_KEY_DARK, isDarkMode);
    document.getElementById('__dl_dark_btn').textContent = isDarkMode ? '☀️' : '🌙';
  });
  if (isDarkMode) document.getElementById('__dl_dark_btn').textContent = '☀️';

  // ── DRAG ────────────────────────────────────────────────────
  let dragging = false, dragOX = 0, dragOY = 0;
  const hdr = document.getElementById('__dl_hdr');
  hdr.addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    dragging = true;
    const r = panel.getBoundingClientRect();
    dragOX = e.clientX - r.left; dragOY = e.clientY - r.top;
    hdr.style.cursor = 'grabbing';
  });
  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    panel.style.left = Math.max(0, e.clientX - dragOX) + 'px';
    panel.style.top  = Math.max(0, e.clientY - dragOY) + 'px';
    panel.style.right = 'auto';
  });
  document.addEventListener('mouseup', () => { dragging = false; hdr.style.cursor = 'grab'; });

  // ── MINIMIZE ─────────────────────────────────────────────────
  document.getElementById('__dl_min_btn').addEventListener('click', () => {
    isMinimized = !isMinimized;
    document.getElementById('__dl_body').style.display = isMinimized ? 'none' : 'flex';
    document.getElementById('__dl_mini').style.display = isMinimized ? 'block' : 'none';
    document.getElementById('__dl_min_btn').textContent = isMinimized ? '□' : '─';
    panel.style.width = isMinimized ? '240px' : '360px';
  });

  // ── CLOSE ────────────────────────────────────────────────────
  document.getElementById('__dl_x_btn').addEventListener('click', () => {
    shouldStop = true; stopKeepalive();
    panel.remove(); document.getElementById('__dl_style')?.remove();
  });

  // ── COLLAPSIBLE SECTIONS ─────────────────────────────────────
  [
    ['__dl_col_hdr',    '__dl_col_body',    '__dl_col_arrow'],
    ['__dl_range_hdr',  '__dl_range_body',  '__dl_range_arrow'],
    ['__dl_timing_hdr', '__dl_timing_body', '__dl_timing_arrow'],
  ].forEach(([hid, bid, aid]) => {
    document.getElementById(hid).addEventListener('click', e => {
      if (e.target.closest('button')) return;
      const body  = document.getElementById(bid);
      const arrow = document.getElementById(aid);
      const open  = body.style.display === 'none';
      body.style.display = open ? '' : 'none';
      arrow.textContent  = open ? '▲' : '▼';
    });
  });

  // ── TIMING SLIDERS ────────────────────────────────────────────
  const TIMING_SLIDERS = [
    ['ts_popup_appear', 'popupAppearTimeout', 1000, 's'],
    ['ts_popup_data',   'popupDataTimeout',   1000, 's'],
    ['ts_post_dl',      'postDownloadWait',   1000, 's'],
    ['ts_keepalive',    'keepaliveInterval',  1000, 's'],
  ];

  TIMING_SLIDERS.forEach(([id, cfgKey, mult, unit]) => {
    const sl = document.getElementById(id);
    const vl = document.getElementById(id + '_v');
    if (!sl) return;
    sl.addEventListener('input', function() {
      CFG[cfgKey] = parseFloat(this.value) * mult;
      if (vl) vl.textContent = this.value + unit;
      if (cfgKey === 'keepaliveInterval' && keepaliveTimer) {
        startKeepalive();
      }
    });
  });

  document.getElementById('__dl_timing_reset').addEventListener('click', () => {
    CFG.popupAppearTimeout = 8000; CFG.popupDataTimeout = 8000;
    CFG.postDownloadWait   = 3000; CFG.keepaliveInterval = 30000;
    [['ts_popup_appear','8'],['ts_popup_data','8'],
     ['ts_post_dl','3'],['ts_keepalive','30']].forEach(([id, val]) => {
      const s = document.getElementById(id), v = document.getElementById(id+'_v');
      if (s) s.value = val;
      if (v) v.textContent = val + 's';
    });
  });

  // Throttle slider
  document.getElementById('__dl_throttle_sl').addEventListener('input', function() {
    const v = +this.value;
    CFG.throttleMs = v;
    document.getElementById('__dl_throttle_v').textContent = (v/1000).toFixed(1) + 's';
    const mode = document.getElementById('__dl_throttle_mode');
    if (v <= 1000) { mode.textContent = 'Fast'; mode.style.color = 'var(--r)'; }
    else if (v <= 3000) { mode.textContent = 'Balanced'; mode.style.color = 'var(--a)'; }
    else { mode.textContent = 'Safe'; mode.style.color = 'var(--g)'; }
  });

  // Retry slider
  document.getElementById('__dl_retry_sl').addEventListener('input', function() {
    CFG.maxRetries = +this.value;
    document.getElementById('__dl_retry_v').textContent = this.value + '×';
  });

  // ── KEEPALIVE ─────────────────────────────────────────────────
  function startKeepalive() {
    stopKeepalive();
    keepaliveTimer = setInterval(() => void document.title, CFG.keepaliveInterval);
    const dot = document.getElementById('__dl_ka_dot');
    const txt = document.getElementById('__dl_ka_txt');
    if (dot) dot.style.background = '#22c55e';
    if (txt) txt.textContent = 'Keepalive ON';
  }
  function stopKeepalive() {
    if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer = null; }
    const dot = document.getElementById('__dl_ka_dot');
    const txt = document.getElementById('__dl_ka_txt');
    if (dot) dot.style.background = 'rgba(255,255,255,0.3)';
    if (txt) txt.textContent = 'Keepalive OFF';
  }

  // ── COLUMN DETECTION ──────────────────────────────────────────
  function detectHeaders() {
    return [...document.querySelectorAll('thead th')]
      .map((th, i) => ({ label: th.textContent.trim(), index: i }))
      .filter(h => !['sl no.', 'fleet name'].includes(h.label.toLowerCase()));
  }

  function countNonZeroRows(colIndex) {
    return [...document.querySelectorAll('tbody tr')]
      .filter(row => {
        const span = row.querySelectorAll('td')[colIndex]?.querySelector('span');
        return span && span.textContent.trim() !== '0';
      }).length;
  }

  function renderColumnOptions() {
    headers = detectHeaders();
    const wrap = document.getElementById('__dl_col_list');
    if (!wrap) return;
    if (!headers.length) {
      wrap.innerHTML = `<div style="font-size:10px;color:var(--r);font-weight:700;">⚠️ No columns found</div>`;
      return;
    }
    wrap.innerHTML = headers.map(h => {
      const count = countNonZeroRows(h.index);
      return `<label style="display:flex;align-items:center;justify-content:space-between;
        gap:8px;cursor:pointer;padding:6px 9px;border-radius:8px;border:1px solid var(--border);
        background:var(--bg2);font-size:11px;font-weight:600;color:var(--txt);">
        <span style="display:flex;align-items:center;gap:7px;">
          <input type="radio" name="dl_col" value="${h.index}" style="accent-color:var(--g);">
          <span>${h.label}</span>
        </span>
        <span style="font-size:9px;background:var(--gl);color:var(--g);
          border:1px solid var(--gm);padding:1px 6px;border-radius:99px;font-weight:700;">
          ${count} rows
        </span>
      </label>`;
    }).join('');

    // Restore last used or auto-select CPKM
    const saved = localStorage.getItem(STORAGE_KEY_COL);
    const radios = [...wrap.querySelectorAll('input[name="dl_col"]')];
    const toSelect = saved
      ? radios.find(r => r.value === saved)
      : radios.find(r => headers.find(h => h.index == r.value)?.label === 'CPKM');
    (toSelect || radios[0])?.click();

    radios.forEach(r => {
      r.addEventListener('change', () => {
        localStorage.setItem(STORAGE_KEY_COL, r.value);
        const lbl = headers.find(h => h.index == r.value)?.label || '(none)';
        document.getElementById('__dl_sel_col').textContent = lbl;
      });
    });

    const checked = wrap.querySelector('input[name="dl_col"]:checked');
    if (checked) {
      const lbl = headers.find(h => h.index == checked.value)?.label || '(none)';
      document.getElementById('__dl_sel_col').textContent = lbl;
    }
  }

  renderColumnOptions();

  document.getElementById('__dl_refresh_btn').addEventListener('click', () => {
    renderColumnOptions();
    setStatus('🔄 Columns refreshed.');
  });

  // ── LOG ───────────────────────────────────────────────────────
  let logFilter = 'ALL';
  panel.querySelectorAll('.__dl_lf').forEach(chip => {
    chip.addEventListener('click', () => {
      logFilter = chip.dataset.filter;
      panel.querySelectorAll('.__dl_lf').forEach(c => c.classList.remove('lf-on'));
      chip.classList.add('lf-on');
      renderLog();
    });
  });

  function renderLog() {
    const el = document.getElementById('__dl_log');
    if (!el) return;
    const filtered = logFilter === 'ALL'
      ? activityFeed
      : activityFeed.filter(a => a.type.toUpperCase() === logFilter);
    if (!filtered.length) {
      el.innerHTML = `<div style="padding:10px;color:var(--s300);text-align:center;font-size:10px;">
        ${activityFeed.length ? 'No entries match filter.' : 'No activity yet.'}</div>`;
      return;
    }
    el.innerHTML = filtered.slice(0, 60).map(a => `
      <div style="padding:5px 10px;border-bottom:1px solid var(--border);font-size:11px;
        background:${a.type==='ok'?'var(--gl)':a.type==='fail'?'#fef2f2':'var(--bg2)'}">
        <div style="display:flex;align-items:baseline;gap:4px;">
          <span style="color:var(--txt2);font-size:8px;">${a.time}</span>
          <b style="color:var(--txt);">${a.name}</b>
          <span style="color:${a.type==='ok'?'var(--g)':a.type==='fail'?'var(--r)':'var(--a)'};font-size:10px;">
            ${a.type==='ok'?'✅':a.type==='fail'?'❌':'⚠️'} ${a.msg}</span>
        </div>
      </div>`).join('');
  }

  function pushActivity(type, name, msg) {
    activityFeed.unshift({ type, name, msg, time: new Date().toLocaleTimeString() });
    renderLog();
  }

  // ── CSV EXPORT ────────────────────────────────────────────────
  document.getElementById('__dl_csv').addEventListener('click', () => {
    if (!activityFeed.length) return;
    const rows = [['Fleet Name','Status','Message','Time']];
    activityFeed.forEach(a => rows.push([a.name, a.type.toUpperCase(), a.msg, a.time]));
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `hub_export_log_${new Date().toISOString().slice(0,10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  });

  // ── TRACKER ───────────────────────────────────────────────────
  function renderTracker() {
    const el = document.getElementById('__dl_tracker');
    if (!el || !allTargets.length) return;
    el.innerHTML = allTargets.map(t => {
      const st = (targetStatusMap[t.originalIndex] || 'pending').toLowerCase();
      const short = t.fleetName.length > 10 ? t.fleetName.slice(0,10)+'…' : t.fleetName;
      return `<span class="__dl_chip __dl_chip-${st}" title="${t.fleetName} — ${st}">${short}</span>`;
    }).join('');
  }

  // ── UI HELPERS ────────────────────────────────────────────────
  let runStartTime = 0;

  function setStatus(msg) {
    const el = document.getElementById('__dl_status');
    if (el) el.textContent = msg;
  }

  function updateStats() {
    ['__dl_s_done','__dl_s_fail','__dl_s_rem',
     '__dl_m_done','__dl_m_fail','__dl_m_rem'].forEach((id, i) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = [uiStats.downloaded, uiStats.failed, uiStats.remaining,
                        uiStats.downloaded, uiStats.failed, uiStats.remaining][i];
    });
  }

  function setProgress(n, total) {
    const pct = total ? Math.round(n / total * 100) : 0;
    ['__dl_bar','__dl_mini_bar'].forEach(id => {
      const el = document.getElementById(id); if (el) el.style.width = pct + '%';
    });
    document.getElementById('__dl_prog_lbl').textContent = `${n} / ${total} (${pct}%)`;
    document.getElementById('__dl_m_pct').textContent = pct + '%';
    uiStats.remaining = Math.max(0, total - n);
    updateStats();
  }

  function setETA(done, total, elapsedMs) {
    const etaEl     = document.getElementById('__dl_eta_lbl');
    const finishEl  = document.getElementById('__dl_finish_time');
    const elapsedEl = document.getElementById('__dl_elapsed_lbl');
    const rem       = total - done;
    const elSec     = Math.round(elapsedMs / 1000);
    if (elapsedEl) elapsedEl.textContent = `${elSec}s elapsed`;
    if (!done || !rem) { if (etaEl) etaEl.textContent = 'ETA —'; return; }
    const avgMs   = elapsedMs / done;
    const estSec  = Math.round(avgMs * rem / 1000);
    const m = Math.floor(estSec / 60), s = estSec % 60;
    if (etaEl) etaEl.textContent = `ETA ${m > 0 ? m+'m ' : ''}${s}s`;
    const finish = new Date(Date.now() + estSec * 1000);
    if (finishEl) finishEl.textContent = `Done by ${finish.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}`;
  }

  // ── CORE HELPERS ──────────────────────────────────────────────
  function waitForElement(selector, timeout) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(selector)) return resolve(document.querySelector(selector));
      const obs = new MutationObserver(() => {
        const el = document.querySelector(selector);
        if (el) { obs.disconnect(); resolve(el); }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => { obs.disconnect(); reject(new Error(`Timeout: ${selector}`)); }, timeout);
    });
  }

  function waitForPopupData(timeout) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const popup = document.querySelector('.bg-green-500')?.closest('.fixed');
        if (popup && popup.querySelectorAll('tbody tr').length > 0) return popup;
        return null;
      };
      const existing = check();
      if (existing) return resolve(existing);
      const obs = new MutationObserver(() => {
        const p = check(); if (p) { obs.disconnect(); resolve(p); }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => { obs.disconnect(); reject(new Error('Popup data timeout')); }, timeout);
    });
  }

  function forceClosePopup() {
    const popup = document.querySelector('.bg-green-500')?.closest('.fixed');
    if (popup) popup.querySelector('button')?.click();
  }

  // ── HEALTH GUARD ──────────────────────────────────────────────
  function checkConsecutiveFails() {
    if (consecutiveFails >= MAX_CONSEC_FAILS && !shouldStop) {
      isPaused = true;
      showHealthWarning();
    }
  }

  function showHealthWarning() {
    const existing = document.getElementById('__dl_health_banner');
    if (existing) return;
    const b = document.createElement('div');
    b.id = '__dl_health_banner';
    b.style.cssText = `position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);
      z-index:999999;background:#fff;border-radius:14px;
      box-shadow:0 20px 60px rgba(0,0,0,.2);padding:22px 24px;width:290px;
      font-family:-apple-system,sans-serif;`;
    b.innerHTML = `<div style="font-size:22px;margin-bottom:8px;">⚠️</div>
      <div style="font-weight:800;font-size:14px;color:#1e293b;margin-bottom:6px;">
        ${MAX_CONSEC_FAILS} consecutive failures</div>
      <div style="font-size:12px;color:#64748b;line-height:1.6;margin-bottom:14px;">
        Something may be wrong. The run has been paused.</div>
      <div style="display:flex;flex-direction:column;gap:7px;">
        <button id="__dl_hw_continue" style="background:#16a34a;color:#fff;border:none;
          padding:9px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12px;">
          ▶ Continue Anyway</button>
        <button id="__dl_hw_stop" style="background:#fef2f2;color:#dc2626;
          border:1px solid #fecaca;padding:9px;border-radius:8px;cursor:pointer;
          font-weight:700;font-size:12px;">⏹ Stop</button>
      </div>`;
    document.body.appendChild(b);
    document.getElementById('__dl_hw_continue').addEventListener('click', () => {
      isPaused = false; consecutiveFails = 0; b.remove();
      setStatus('▶ Resumed after health check.');
    });
    document.getElementById('__dl_hw_stop').addEventListener('click', () => {
      shouldStop = true; b.remove(); setStatus('⏹ Stopped by health guard.');
    });
  }

  // ── SOUND ALERT ───────────────────────────────────────────────
  function playAlert(type) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const freqs = type === 'done' ? [523, 659, 784] : [300, 250];
      freqs.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.2, ctx.currentTime + i * 0.15);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.15 + 0.3);
        osc.start(ctx.currentTime + i * 0.15);
        osc.stop(ctx.currentTime + i * 0.15 + 0.35);
      });
    } catch(e) {}
  }

  // ── FAILED ROWS UI ────────────────────────────────────────────
  function addFailedRow(entry) {
    document.getElementById('__dl_failed_sec').style.display = 'block';
    failedRows.push(entry);
    document.getElementById('__dl_failed_count').textContent = failedRows.length;
    uiStats.failed = failedRows.length;
    updateStats();

    const item = document.createElement('div');
    item.style.cssText = `display:flex;justify-content:space-between;align-items:center;
      gap:8px;background:var(--bg);border:1px solid #fecaca;border-radius:8px;
      padding:7px 10px;font-size:11px;`;
    item.innerHTML = `
      <div style="min-width:0;">
        <div style="font-weight:700;color:var(--txt);overflow:hidden;text-overflow:ellipsis;
          white-space:nowrap;max-width:220px;" title="${entry.fleetName}">${entry.fleetName}</div>
        <div style="font-size:9px;color:var(--txt2);">Row #${entry.originalIndex + 1}</div>
      </div>
      <button class="__dl_btn" style="background:#ef4444;color:#fff;border:none;
        border-radius:7px;padding:5px 10px;font-size:10px;font-weight:700;">↺ Retry</button>`;
    item.querySelector('button').addEventListener('click', () => {
      failedRows = failedRows.filter(r => r.originalIndex !== entry.originalIndex);
      document.getElementById('__dl_failed_count').textContent = failedRows.length;
      uiStats.failed = failedRows.length; updateStats();
      if (!failedRows.length) document.getElementById('__dl_failed_sec').style.display = 'none';
      item.remove();
      runBatch([entry]);
    });
    document.getElementById('__dl_failed_list').appendChild(item);
  }

  // ── PAUSE + STOP ──────────────────────────────────────────────
  function togglePause() {
    isPaused = !isPaused;
    const btns = [
      document.getElementById('__dl_pause'),
      document.getElementById('__dl_m_pause'),
    ];
    btns.forEach(b => {
      if (!b) return;
      b.textContent  = isPaused ? '▶ Resume' : '⏸ Pause';
      b.style.background = isPaused
        ? 'linear-gradient(135deg,#16a34a,#059669)'
        : 'linear-gradient(135deg,#f59e0b,#d97706)';
    });
    setStatus(isPaused ? '⏸ Paused.' : '▶ Resuming...');
    pushActivity('warn', 'System', isPaused ? 'Paused' : 'Resumed');
  }

  ['__dl_pause','__dl_m_pause'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', togglePause);
  });

  ['__dl_stop','__dl_m_stop'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', () => {
      if (!confirm('Stop the current run?')) return;
      shouldStop = true;
      setStatus('⏹ Stopping after current row...');
    });
  });

  // ── CORE RUN ─────────────────────────────────────────────────
  async function processRow(target) {
    const { fleetName, span, originalIndex } = target;
    let lastError = '';

    for (let attempt = 1; attempt <= CFG.maxRetries; attempt++) {
      try {
        targetStatusMap[originalIndex] = 'active';
        renderTracker();

        span.click();
        await waitForElement('.bg-green-500', CFG.popupAppearTimeout);
        const popup = await waitForPopupData(CFG.popupDataTimeout);

        const downloadBtn =
          popup.querySelector('button.text-blue-500') ||
          [...popup.querySelectorAll('button')].find(b => b.textContent.trim() === 'Download');
        if (!downloadBtn) throw new Error('Download button not found');

        downloadBtn.click();
        setStatus(`Downloading: ${fleetName}…`);
        await wait(CFG.postDownloadWait);

        const closeBtn = popup.querySelector('.bg-green-500 button');
        if (closeBtn) closeBtn.click();

        targetStatusMap[originalIndex] = 'done';
        renderTracker();
        uiStats.downloaded++;
        consecutiveFails = 0;
        pushActivity('ok', fleetName, `Downloaded (row ${originalIndex + 1})`);
        return true;

      } catch(err) {
        lastError = err.message;
        forceClosePopup();
        if (attempt < CFG.maxRetries) {
          pushActivity('warn', fleetName, `Retry ${attempt}/${CFG.maxRetries}: ${err.message}`);
          await wait(1500);
        }
      }
    }

    // All attempts exhausted
    targetStatusMap[originalIndex] = 'failed';
    renderTracker();
    consecutiveFails++;
    checkConsecutiveFails();
    pushActivity('fail', fleetName, `FAILED after ${CFG.maxRetries} attempt(s): ${lastError}`);
    return false;
  }

  async function runBatch(targets, isSilent = false) {
    let success = 0, failed = 0;
    const total = targets.length;

    for (let i = 0; i < total; i++) {
      while (isPaused && !shouldStop) await wait(400);
      if (shouldStop) { setStatus('⏹ Stopped.'); break; }

      const target = targets[i];
      setStatus(`[${i+1}/${total}] Opening: ${target.fleetName}`);

      const ok = await processRow(target);
      if (!ok && !isSilent) addFailedRow(target);

      ok ? success++ : failed++;

      const elapsed = Date.now() - runStartTime;
      setProgress(uiStats.downloaded, allTargets.length);
      setETA(i + 1, total, elapsed);

      if (i < total - 1 && !shouldStop) await wait(CFG.throttleMs);
    }

    return { success, failed };
  }

  // ── START ─────────────────────────────────────────────────────
  document.getElementById('__dl_start').addEventListener('click', async () => {
    if (isRunning) return;

    // Pre-flight check
    const tableBody = document.querySelector('tbody');
    if (!tableBody || !tableBody.querySelectorAll('tr').length) {
      return setStatus('⚠️ No table rows found on page. Are you on the right page?');
    }

    const selectedIndex = +document.querySelector('input[name="dl_col"]:checked')?.value;
    if (isNaN(selectedIndex)) return setStatus('⚠️ Select a column first.');

    const fromRow = Math.max(1, +document.getElementById('__dl_from').value || 1) - 1;
    const tillRaw = document.getElementById('__dl_till').value.trim();
    const tillRow = tillRaw === '' ? Infinity : +tillRaw;

    shouldStop = false; isPaused = false;
    consecutiveFails = 0; isRunning = true;
    failedRows = []; activityFeed = [];
    uiStats = { downloaded: 0, failed: 0, remaining: 0 };

    document.getElementById('__dl_failed_sec').style.display = 'none';
    document.getElementById('__dl_failed_list').innerHTML = '';
    document.getElementById('__dl_failed_count').textContent = '0';

    // Build targets
    const allRows = [...document.querySelectorAll('tbody tr')];
    const safeTill = Math.min(allRows.length, tillRow === Infinity ? allRows.length : tillRow);
    allTargets = allRows.slice(fromRow, safeTill)
      .map((row, i) => ({
        originalIndex : fromRow + i,
        fleetName     : row.querySelectorAll('td')[1]?.textContent.trim() || `Row ${fromRow+i+1}`,
        span          : row.querySelectorAll('td')[selectedIndex]?.querySelector('span'),
      }))
      .filter(r => r.span && r.span.textContent.trim() !== '0');

    if (!allTargets.length) {
      isRunning = false;
      return setStatus('⚠️ No eligible rows found in range (all zero or empty).');
    }

    targetStatusMap = {};
    allTargets.forEach(t => targetStatusMap[t.originalIndex] = 'pending');
    renderTracker();
    renderLog();
    updateStats();
    setProgress(0, allTargets.length);
    uiStats.remaining = allTargets.length;
    updateStats();

    // Show run controls
    document.getElementById('__dl_start').style.display = 'none';
    ['__dl_pause','__dl_stop','__dl_m_pause','__dl_m_stop'].forEach(id => {
      const el = document.getElementById(id); if (el) el.style.display = 'block';
    });

    startKeepalive();
    runStartTime = Date.now();

    const selectedLabel = headers.find(h => h.index === selectedIndex)?.label || '?';
    pushActivity('warn', selectedLabel, `Started — ${allTargets.length} rows (${fromRow+1}→${safeTill})`);
    setStatus(`Starting ${allTargets.length} downloads for "${selectedLabel}"…`);

    const { success, failed } = await runBatch(allTargets);

    // Auto-retry at end
    const autoRetry = document.getElementById('__dl_auto_retry').checked;
    if (!shouldStop && autoRetry && failedRows.length) {
      const toRetry = [...failedRows];
      failedRows = [];
      document.getElementById('__dl_failed_list').innerHTML = '';
      document.getElementById('__dl_failed_count').textContent = '0';
      document.getElementById('__dl_failed_sec').style.display = 'none';
      uiStats.failed = 0; updateStats();
      pushActivity('warn', 'Auto-retry', `Retrying ${toRetry.length} failed rows…`);
      setStatus(`Auto-retrying ${toRetry.length} failed rows…`);
      startKeepalive();
      await runBatch(toRetry, false);
    }

    stopKeepalive();
    isRunning = false;

    const totalSec = Math.round((Date.now() - runStartTime) / 1000);
    const m = Math.floor(totalSec / 60), s = totalSec % 60;
    const summary = `✅ Done — ${uiStats.downloaded} downloaded · ${uiStats.failed} failed · ${m>0?m+'m ':''}${s}s`;
    setStatus(summary);
    pushActivity(uiStats.failed > 0 ? 'fail' : 'ok', 'Batch', summary);

    playAlert(uiStats.failed > 0 ? 'warn' : 'done');

    if ('Notification' in window && Notification.permission === 'granted')
      new Notification('Hub Exporter Done', { body: summary });

    document.getElementById('__dl_start').style.display = 'block';
    ['__dl_pause','__dl_stop','__dl_m_pause','__dl_m_stop'].forEach(id => {
      const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
    ['__dl_pause','__dl_m_pause'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = '⏸ Pause';
      el.style.background = 'linear-gradient(135deg,#f59e0b,#d97706)';
    });
  });

  // ── RETRY ALL ─────────────────────────────────────────────────
  document.getElementById('__dl_retry_all').addEventListener('click', async () => {
    if (!failedRows.length || isRunning) return;
    const toRetry = [...failedRows];
    failedRows = [];
    document.getElementById('__dl_failed_list').innerHTML = '';
    document.getElementById('__dl_failed_count').textContent = '0';
    document.getElementById('__dl_failed_sec').style.display = 'none';
    uiStats.failed = 0; updateStats();
    shouldStop = false; isPaused = false; isRunning = true;
    consecutiveFails = 0;

    document.getElementById('__dl_start').style.display = 'none';
    ['__dl_pause','__dl_stop','__dl_m_pause','__dl_m_stop'].forEach(id => {
      const el = document.getElementById(id); if (el) el.style.display = 'block';
    });

    startKeepalive();
    runStartTime = Date.now();
    setStatus(`Retrying ${toRetry.length} failed rows…`);
    pushActivity('warn', 'Retry', `Retrying ${toRetry.length} rows…`);
    setProgress(0, toRetry.length);

    const { success } = await runBatch(toRetry, false);
    stopKeepalive();
    isRunning = false;

    const summary = `Retry done — ${success} recovered · ${uiStats.failed} still failing`;
    setStatus(summary);
    pushActivity(uiStats.failed > 0 ? 'fail' : 'ok', 'Retry', summary);
    playAlert(uiStats.failed > 0 ? 'warn' : 'done');

    document.getElementById('__dl_start').style.display = 'block';
    ['__dl_pause','__dl_stop','__dl_m_pause','__dl_m_stop'].forEach(id => {
      const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
  });

  // Request notification permission
  if ('Notification' in window && Notification.permission === 'default')
    Notification.requestPermission();

})();