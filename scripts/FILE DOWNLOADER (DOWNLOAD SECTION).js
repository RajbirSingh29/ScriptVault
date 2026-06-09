(() => {

  // ─── CONFIG ────────────────────────────────────────────────
  const POST_CLICK_WAIT = 2000;  // ms to wait after each click
  // ───────────────────────────────────────────────────────────

  const wait = ms => new Promise(res => setTimeout(res, ms));

  // ── REMOVE OLD PANEL ─────────────────────────────────────────
  document.getElementById('__dl_panel2')?.remove();

  // ── COUNT AVAILABLE BUTTONS ──────────────────────────────────
  const getAllButtons = () =>
    [...document.querySelectorAll('button, a')]
      .filter(el => el.textContent.trim().toLowerCase() === 'click to open');

  let totalAvailable = getAllButtons().length;

  // ── UI STATE (VISUAL ONLY) ───────────────────────────────────
  let activityFeed = []; // last 6 entries
  let stats = { clicked: 0, failed: 0, remaining: 0 };

  // ── BUILD UI ─────────────────────────────────────────────────
  const panel = document.createElement('div');
  panel.id = '__dl_panel2';
  panel.style.cssText = `
    position:fixed;
    top:18px;
    right:18px;
    z-index:99999;
    width:360px;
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
    <div style="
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
    ">
      <span style="display:flex;align-items:center;gap:8px;font-size:12px;">
        <span style="
          width:30px;height:30px;
          display:flex;
          align-items:center;
          justify-content:center;
          background:rgba(255,255,255,0.18);
          border-radius:10px;
          font-size:15px;
        ">📥</span>
        <span>File Downloader (Download Section)</span>
      </span>

      <button id="__dl2_close"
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
          transition:transform .15s ease, background .15s ease;
        "
        onmouseover="this.style.background='rgba(255,255,255,0.28)';this.style.transform='scale(1.05)'"
        onmouseout="this.style.background='rgba(255,255,255,0.18)';this.style.transform='scale(1)'"
      >✕</button>
    </div>

    <!-- Scroll body -->
    <div style="
      padding:14px;
      display:flex;
      flex-direction:column;
      gap:12px;
      overflow-y:auto;
      max-height:calc(92vh - 62px);
    ">

      <!-- Button Count + Refresh -->
      <div style="
        background:white;
        border:1px solid rgba(0,0,0,0.08);
        border-radius:14px;
        padding:12px;
        box-shadow:0 6px 18px rgba(0,0,0,0.06);
        display:flex;
        justify-content:space-between;
        align-items:center;
        gap:10px;
      ">
        <div style="min-width:0;">
          <div style="font-size:11px;color:#9ca3af;font-weight:900;">AVAILABLE</div>
          <div style="font-size:13px;font-weight:900;color:#111827;">
            📋 <b id="__dl2_total">${totalAvailable}</b> "Click to open" found
          </div>
        </div>

        <button id="__dl2_refresh"
          style="
            background:#f0fdf4;
            border:1px solid #86efac;
            color:#16a34a;
            padding:6px 10px;
            border-radius:12px;
            cursor:pointer;
            font-size:11px;
            font-weight:900;
            transition:transform .15s ease, box-shadow .15s ease;
            box-shadow:0 6px 14px rgba(0,0,0,0.06);
            flex-shrink:0;
          "
          onmouseover="this.style.transform='translateY(-1px)'"
          onmouseout="this.style.transform='translateY(0)'"
        >
          ⟳ Refresh
        </button>
      </div>

      <!-- Notification Badge -->
      <div style="
        display:flex;
        justify-content:space-between;
        align-items:center;
        gap:10px;
      ">
        <div style="
          flex:1;
          background:white;
          border:1px solid rgba(0,0,0,0.08);
          border-radius:999px;
          padding:7px 12px;
          font-size:12px;
          font-weight:900;
          color:#374151;
          box-shadow:0 6px 18px rgba(0,0,0,0.06);
        ">
          🔔 Notifications:
          <span id="__dl2_notif" style="color:#9ca3af;">Checking...</span>
        </div>

        <div id="__dl2_speed_mode"
          style="
            font-size:11px;
            font-weight:900;
            padding:7px 12px;
            border-radius:999px;
            background:#fef3c7;
            border:1px solid #fde68a;
            color:#92400e;
            box-shadow:0 6px 18px rgba(0,0,0,0.06);
            flex-shrink:0;
          ">
          Balanced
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
          <div style="font-size:10px;color:#14532d;font-weight:900;">CLICKED</div>
          <div style="font-size:18px;font-weight:900;color:#166534;">
            <span id="__dl2_stat_clicked">0</span>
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
            <span id="__dl2_stat_failed">0</span>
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
            <span id="__dl2_stat_remaining">0</span>
          </div>
        </div>
      </div>

      <!-- Download settings -->
      <div style="
        background:white;
        border:1px solid rgba(0,0,0,0.08);
        border-radius:14px;
        padding:12px;
        box-shadow:0 6px 18px rgba(0,0,0,0.06);
        display:flex;
        flex-direction:column;
        gap:12px;
      ">
        <p style="margin:0;color:#111827;font-weight:900;font-size:12px;">
          Download Range (Rows)
        </p>

        <div style="display:flex;gap:12px;">
          <div style="flex:1;">
            <p style="margin:0 0 6px;color:#374151;font-weight:900;font-size:12px;">
              Download From
            </p>
            <input id="__dl2_from" type="number" min="1" max="${totalAvailable}" value="1"
              style="
                width:100%;
                padding:7px 10px;
                border:1px solid #e5e7eb;
                border-radius:12px;
                font-size:12px;
                font-weight:900;
                outline:none;
              ">
          </div>

          <div style="flex:1;">
            <p style="margin:0 0 6px;color:#374151;font-weight:900;font-size:12px;">
              Download Till
            </p>
            <input id="__dl2_till" type="number" min="1" max="${totalAvailable}" value="${Math.min(10, totalAvailable)}"
              style="
                width:100%;
                padding:7px 10px;
                border:1px solid #e5e7eb;
                border-radius:12px;
                font-size:12px;
                font-weight:900;
                outline:none;
              ">
          </div>
        </div>

        <div style="
          background:#f9fafb;
          border:1px solid #e5e7eb;
          border-radius:12px;
          padding:10px;
          font-size:12px;
          color:#374151;
          font-weight:900;
          line-height:1.4;
        ">
          📌 <span id="__dl2_preview">Will download rows 1 → 1</span>
        </div>

        <!-- Speed -->
        <div>
          <p style="margin:0 0 6px;color:#374151;font-weight:900;font-size:12px;">
            Delay:
            <span id="__dl2_speed_label" style="color:#16a34a;font-weight:900;">2.0s</span>
            between files
          </p>

          <input id="__dl2_speed" type="range" min="500" max="5000" step="500" value="2000"
            style="width:100%;accent-color:#16a34a;">

          <div style="display:flex;justify-content:space-between;font-size:10px;color:#9ca3af;margin-top:4px;">
            <span>Fast (0.5s)</span><span>Safe (5s)</span>
          </div>

          <p style="margin:6px 0 0;color:#9ca3af;font-size:11px;line-height:1.4;">
            ⚠️ Too fast may skip downloads if browser blocks rapid clicks.
          </p>
        </div>
      </div>

      <!-- Status -->
      <div id="__dl2_status"
        style="
          background:linear-gradient(180deg,#f0fdf4,#dcfce7);
          border:1px solid #bbf7d0;
          border-radius:14px;
          padding:12px;
          font-size:12px;
          color:#14532d;
          min-height:42px;
          line-height:1.6;
          font-weight:900;
          box-shadow:0 6px 18px rgba(0,0,0,0.05);
        ">
        Ready.
      </div>

      <!-- Progress -->
      <div style="
        background:white;
        border:1px solid rgba(0,0,0,0.08);
        border-radius:14px;
        padding:12px;
        box-shadow:0 6px 18px rgba(0,0,0,0.06);
      ">
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#6b7280;margin-bottom:7px;">
          <span id="__dl2_progress_label" style="font-weight:900;color:#374151;">Progress: 0 / 0</span>
          <span id="__dl2_eta" style="font-weight:900;">ETA: —</span>
        </div>

        <div style="
          background:#e5e7eb;
          border-radius:999px;
          height:10px;
          overflow:hidden;
          box-shadow: inset 0 1px 2px rgba(0,0,0,0.08);
        ">
          <div id="__dl2_bar"
            style="
              height:100%;
              width:0%;
              background:linear-gradient(90deg,#16a34a,#22c55e);
              border-radius:999px;
              transition:width 0.35s ease;
            "></div>
        </div>
      </div>

      <!-- Buttons -->
      <div style="display:flex;gap:10px;">
        <button id="__dl2_start_btn"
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
            transition:transform .15s ease, box-shadow .15s ease;
          "
          onmouseover="this.style.transform='translateY(-1px)';this.style.boxShadow='0 14px 26px rgba(34,197,94,0.34)'"
          onmouseout="this.style.transform='translateY(0)';this.style.boxShadow='0 10px 22px rgba(34,197,94,0.28)'"
        >
          ▶ Start
        </button>

        <button id="__dl2_stop_btn"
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
            transition:transform .15s ease, box-shadow .15s ease;
          "
          onmouseover="this.style.transform='translateY(-1px)';this.style.boxShadow='0 14px 26px rgba(239,68,68,0.34)'"
          onmouseout="this.style.transform='translateY(0)';this.style.boxShadow='0 10px 22px rgba(239,68,68,0.28)'"
        >
          ⏹ Stop
        </button>
      </div>

      <!-- Activity Feed -->
      <div style="
        background:white;
        border:1px solid rgba(0,0,0,0.08);
        border-radius:14px;
        padding:12px;
        box-shadow:0 6px 18px rgba(0,0,0,0.06);
      ">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <p style="margin:0;color:#111827;font-weight:900;font-size:12px;">
            Recent Activity
          </p>
          <span style="font-size:10px;color:#9ca3af;font-weight:900;">last 6</span>
        </div>

        <div id="__dl2_activity"
          style="
            max-height:140px;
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

      <!-- Footer -->
      <div style="
        text-align:center;
        font-size:10px;
        color:#9ca3af;
        font-weight:900;
        padding-bottom:4px;
      ">
        UI Enhanced Mode • Scroll enabled • Safe clicking
      </div>

    </div>
  `;

  document.body.appendChild(panel);

  // ── UI HELPERS (VISUAL ONLY) ───────────────────────────────────
  function updateStatsUI() {
    document.getElementById('__dl2_stat_clicked').textContent = stats.clicked;
    document.getElementById('__dl2_stat_failed').textContent = stats.failed;
    document.getElementById('__dl2_stat_remaining').textContent = stats.remaining;
  }

  function renderActivity() {
    const box = document.getElementById('__dl2_activity');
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
        <span style="font-weight:900;color:#111827;"> ${a.msg}</span>
      </div>
    `).join('');
  }

  function pushActivity(type, msg) {
    activityFeed.unshift({
      type,
      msg,
      time: new Date().toLocaleTimeString()
    });
    activityFeed = activityFeed.slice(0, 6);
    renderActivity();
  }

  // Status with color changes (UI only)
  const setStatus = msg => {
    const el = document.getElementById('__dl2_status');
    if (!el) return;

    el.textContent = msg;

    const txt = msg.toLowerCase();
    if (txt.includes('stopped') || txt.includes('stop')) {
      el.style.background = 'linear-gradient(180deg,#fef2f2,#fee2e2)';
      el.style.border = '1px solid #fecaca';
      el.style.color = '#7f1d1d';
    } else if (txt.includes('downloading') || txt.includes('clicking')) {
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
    document.getElementById('__dl2_bar').style.width = pct + '%';
    document.getElementById('__dl2_progress_label').textContent =
      `Progress: ${n} / ${total} (${pct}%)`;

    stats.remaining = Math.max(0, total - n);
    updateStatsUI();
  };

  const setETA = (avgMs, remaining) => {
    if (!avgMs || !remaining) {
      document.getElementById('__dl2_eta').textContent = 'ETA: —'; return;
    }
    const s = Math.round((avgMs * remaining) / 1000);
    const m = Math.floor(s / 60);
    document.getElementById('__dl2_eta').textContent =
      `ETA: ${m > 0 ? m + 'm ' : ''}${s % 60}s`;
  };

  function updatePreview() {
    const from = Math.max(1, +document.getElementById('__dl2_from').value || 1);
    const till = Math.max(1, +document.getElementById('__dl2_till').value || 1);

    const start = Math.min(from, till);
    const end   = Math.max(from, till);

    const cappedStart = Math.min(totalAvailable, start);
    const cappedEnd   = Math.min(totalAvailable, end);

    const preview = document.getElementById('__dl2_preview');
    if (!preview) return;

    if (totalAvailable === 0) {
      preview.textContent = `No buttons available`;
      return;
    }

    preview.textContent = `Will download rows ${cappedStart} → ${cappedEnd}`;
  }

  function updateSpeedModeUI(v) {
    const mode = document.getElementById('__dl2_speed_mode');
    if (!mode) return;

    if (v <= 1500) {
      mode.textContent = 'Fast';
      mode.style.background = '#fee2e2';
      mode.style.border = '1px solid #fecaca';
      mode.style.color = '#991b1b';
    } else if (v <= 3000) {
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
  }

  // ── UI WIRING ────────────────────────────────────────────────
  document.getElementById('__dl2_close').onclick = () => panel.remove();

  document.getElementById('__dl2_refresh').onclick = () => {
    totalAvailable = getAllButtons().length;
    document.getElementById('__dl2_total').textContent = totalAvailable;

    const fromEl = document.getElementById('__dl2_from');
    const tillEl = document.getElementById('__dl2_till');

    fromEl.max = totalAvailable;
    tillEl.max = totalAvailable;

    if (+fromEl.value > totalAvailable) fromEl.value = totalAvailable;
    if (+tillEl.value > totalAvailable) tillEl.value = totalAvailable;

    updatePreview();
    setStatus(`Refreshed. Found ${totalAvailable} buttons.`);
    pushActivity('warn', `Refreshed button count → ${totalAvailable}`);
  };

  document.getElementById('__dl2_speed').oninput = function () {
    document.getElementById('__dl2_speed_label').textContent =
      (this.value / 1000).toFixed(1) + 's';
    updateSpeedModeUI(+this.value);
  };

  document.getElementById('__dl2_from').oninput = updatePreview;
  document.getElementById('__dl2_till').oninput = updatePreview;

  // Init preview + speed mode
  updatePreview();
  updateSpeedModeUI(+document.getElementById('__dl2_speed').value);

  // ── REQUEST NOTIFICATION PERMISSION ──────────────────────────
  if ('Notification' in window) {
    const notifEl = document.getElementById('__dl2_notif');

    if (Notification.permission === 'default') {
      notifEl.textContent = 'Requesting...';
      Notification.requestPermission().then(() => {
        notifEl.textContent =
          Notification.permission === 'granted' ? 'ON' : 'OFF';
        notifEl.style.color =
          Notification.permission === 'granted' ? '#16a34a' : '#ef4444';
      });
    } else {
      notifEl.textContent =
        Notification.permission === 'granted' ? 'ON' : 'OFF';
      notifEl.style.color =
        Notification.permission === 'granted' ? '#16a34a' : '#ef4444';
    }
  }

  // ── STOP FLAG ─────────────────────────────────────────────────
  let shouldStop = false;

  // ── START ─────────────────────────────────────────────────────
  document.getElementById('__dl2_start_btn').onclick = async () => {
    const fromVal = Math.max(1, +document.getElementById('__dl2_from').value);
    const tillVal = Math.max(1, +document.getElementById('__dl2_till').value);
    const delay   = +document.getElementById('__dl2_speed').value;

    const startFrom = Math.min(fromVal, tillVal) - 1;
    const endAt     = Math.max(fromVal, tillVal);

    const buttons = getAllButtons();

    if (!buttons.length) return setStatus('⚠️ No "Click to open" buttons found.');

    const targets = buttons.slice(startFrom, endAt);

    if (!targets.length) return setStatus('⚠️ No buttons in that range.');

    // Reset UI stats/activity
    stats = { clicked: 0, failed: 0, remaining: targets.length };
    activityFeed = [];
    renderActivity();
    updateStatsUI();

    shouldStop = false;
    document.getElementById('__dl2_start_btn').style.display = 'none';
    document.getElementById('__dl2_stop_btn').style.display  = 'block';

    setProgress(0, targets.length);
    setETA(null, null);

    pushActivity('warn', `Started batch: rows ${startFrom + 1} → ${endAt}`);

    console.log(`%c[Downloader] Starting rows ${startFrom + 1} to ${endAt} (${targets.length} files)`,
      'color:green;font-weight:bold');

    let success = 0, failed = 0;
    const timings = [];

    for (let i = 0; i < targets.length; i++) {
      if (shouldStop) { setStatus('⏹ Stopped by user.'); break; }

      const btn = targets[i];
      const rowNum = startFrom + i + 1;

      btn.scrollIntoView({ behavior: 'smooth', block: 'center' });

      setStatus(`[${i+1}/${targets.length}] Downloading row ${rowNum}...`);
      console.log(`[${rowNum}] Clicking...`);

      const t = Date.now();

      try {
        btn.click();
        success++;
        stats.clicked++;
        console.log(`  ✔ Clicked row ${rowNum}`);
        pushActivity('ok', `✔ Clicked row ${rowNum}`);
      } catch (err) {
        failed++;
        stats.failed++;
        console.warn(`  ✘ Row ${rowNum} failed: ${err.message}`);
        pushActivity('fail', `✘ Failed row ${rowNum}: ${err.message}`);
      }

      updateStatsUI();

      const elapsed = Date.now() - t + delay;
      timings.push(elapsed);
      const avg = timings.reduce((a, b) => a + b, 0) / timings.length;
      setProgress(i + 1, targets.length);
      setETA(avg, targets.length - (i + 1));

      await wait(delay);
    }

    const summary = `✅ Done — ${success} clicked, ${failed} failed.`;
    setStatus(summary);
    pushActivity(failed > 0 ? 'fail' : 'ok', summary);

    console.log(`%c${summary}`, 'color:green;font-weight:bold');

    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Downloads Complete',
        { body: `${success} files downloaded. ${failed} failed.` });
    }

    document.getElementById('__dl2_start_btn').style.display = 'block';
    document.getElementById('__dl2_stop_btn').style.display  = 'none';
  };

  // ── STOP ──────────────────────────────────────────────────────
  document.getElementById('__dl2_stop_btn').onclick = () => {
    shouldStop = true;
    setStatus('⏹ Stopping after current file...');
    pushActivity('warn', 'Stopping after current file...');

    document.getElementById('__dl2_stop_btn').style.display  = 'none';
    document.getElementById('__dl2_start_btn').style.display = 'block';
  };

})();