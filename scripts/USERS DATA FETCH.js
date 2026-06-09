(async () => {

  /* ─── CONFIG ─────────────────────────────────────────────────── */
  const CONFIG = {
    throttleMs:       250,
    maxRetries:       2,
    waitTimeout:      15000,
    chipStableMs:     600,
    logLimit:         80,
    csvFileName: `hubs_export_${new Date().toISOString().slice(0,19).replace(/[:T]/g,"-")}.csv`,
  };

  /* ─── STATE ───────────────────────────────────────────────────── */
  const STATE = {
    shouldStop:     false,
    isPaused:       false,
    processedCount: 0,
    skippedCount:   0,
    failedCount:    0,
    totalCount:     0,
    results:        [],   // flat: one entry per hub per user
    failures:       [],
    filterMode:     "BOTH",  // snapshot taken at run start
  };

  /* ─── UI ──────────────────────────────────────────────────────── */
  function createUI() {
    const old = document.getElementById("he-panel");
    if (old) old.remove();

    const panel = document.createElement("div");
    panel.id = "he-panel";
    panel.style.cssText = `
      position: fixed;
      top: 18px;
      right: 18px;
      width: 420px;
      z-index: 999999;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      font-size: 13px;
      background: #fff;
      color: #111;
      border-radius: 14px;
      box-shadow: 0 12px 40px rgba(0,0,0,0.18), 0 0 0 1px rgba(0,0,0,0.06);
      overflow: hidden;
    `;

    panel.innerHTML = `
      <div id="he-header" style="
        padding: 13px 15px;
        border-bottom: 1px solid #f0f0f0;
        display: flex;
        justify-content: space-between;
        align-items: center;
        cursor: grab;
        user-select: none;
      ">
        <div>
          <div style="font-weight:600;font-size:14px;display:flex;align-items:center;gap:7px;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
            Hub Exporter
          </div>
          <div id="he-status-line" style="font-size:11px;color:#888;margin-top:2px;">
            View popup scraper · one row per hub
          </div>
        </div>
        <div style="display:flex;gap:7px;align-items:center;">
          <span id="he-badge" style="
            display:inline-flex;align-items:center;gap:4px;
            font-size:11px;padding:3px 9px;border-radius:99px;
            background:#f0fdf4;color:#15803d;border:1px solid #bbf7d0;
          ">
            <span style="width:6px;height:6px;border-radius:50%;background:#22c55e;display:inline-block;"></span>
            Ready
          </span>
          <button id="he-close" style="
            background:#f5f5f5;border:none;color:#555;font-size:13px;
            cursor:pointer;border-radius:8px;padding:5px 9px;line-height:1;
          " aria-label="Close panel">✕</button>
        </div>
      </div>

      <div style="padding:14px 15px;display:flex;flex-direction:column;gap:12px;">

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <div style="font-size:11px;color:#777;margin-bottom:4px;">Start row</div>
            <input id="he-startRow" type="number" value="1" min="1"
              style="width:100%;padding:8px 10px;border:1px solid #e5e5e5;border-radius:9px;outline:none;font-size:13px;box-sizing:border-box;">
          </div>
          <div>
            <div style="font-size:11px;color:#777;margin-bottom:4px;">End row <span style="opacity:.6;">(blank = all)</span></div>
            <input id="he-endRow" type="number" placeholder="All rows"
              style="width:100%;padding:8px 10px;border:1px solid #e5e5e5;border-radius:9px;outline:none;font-size:13px;box-sizing:border-box;">
          </div>
        </div>

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <div style="font-size:11px;color:#777;">Popup settle wait</div>
            <div id="he-waitLabel" style="font-size:12px;font-weight:600;color:#16a34a;">2000 ms</div>
          </div>
          <input id="he-waitSlider" type="range" min="0" max="7000" step="250" value="2000"
            style="width:100%;accent-color:#22c55e;">
        </div>

        <div>
          <div style="font-size:11px;color:#777;margin-bottom:6px;">Email filter</div>
          <div style="display:flex;gap:6px;">
            <button id="he-filter-lb" data-mode="LEFT_BLOCK" style="flex:1;padding:8px;border:1px solid #e5e5e5;border-radius:9px;background:#fafafa;color:#555;font-size:12px;font-weight:500;cursor:pointer;">Left / block</button>
            <button id="he-filter-cur" data-mode="CURRENT" style="flex:1;padding:8px;border:1px solid #e5e5e5;border-radius:9px;background:#fafafa;color:#555;font-size:12px;font-weight:500;cursor:pointer;">Current only</button>
            <button id="he-filter-both" data-mode="BOTH" style="flex:1;padding:8px;border:1px solid #3b82f6;border-radius:9px;background:#eff6ff;color:#1d4ed8;font-size:12px;font-weight:600;cursor:pointer;">Both</button>
          </div>
        </div>

        <hr style="border:none;border-top:1px solid #f0f0f0;margin:0;">

        <div style="display:flex;gap:8px;">
          <button id="he-start" style="flex:1;padding:9px;border:none;border-radius:10px;background:#22c55e;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">▶ Start</button>
          <button id="he-pause" style="flex:1;padding:9px;border:none;border-radius:10px;background:#f59e0b;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">⏸ Pause</button>
          <button id="he-stop"  style="flex:1;padding:9px;border:1px solid #fecaca;border-radius:10px;background:#fef2f2;color:#dc2626;font-size:13px;font-weight:600;cursor:pointer;">■ Stop</button>
        </div>

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
            <div id="he-pct" style="font-size:11px;color:#777;">Progress — 0%</div>
            <div id="he-rowcount" style="font-size:11px;color:#aaa;">0 / 0 rows</div>
          </div>
          <div style="height:6px;background:#f0f0f0;border-radius:99px;overflow:hidden;">
            <div id="he-bar" style="height:100%;width:0%;background:#22c55e;border-radius:99px;transition:width .3s;"></div>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
          <div style="background:#f9fafb;border-radius:10px;padding:10px;text-align:center;">
            <div id="he-stat-saved" style="font-size:20px;font-weight:600;color:#16a34a;">0</div>
            <div style="font-size:11px;color:#888;margin-top:2px;">Saved</div>
          </div>
          <div style="background:#f9fafb;border-radius:10px;padding:10px;text-align:center;">
            <div id="he-stat-skipped" style="font-size:20px;font-weight:600;color:#d97706;">0</div>
            <div style="font-size:11px;color:#888;margin-top:2px;">Skipped</div>
          </div>
          <div style="background:#f9fafb;border-radius:10px;padding:10px;text-align:center;">
            <div id="he-stat-failed" style="font-size:20px;font-weight:600;color:#dc2626;">0</div>
            <div style="font-size:11px;color:#888;margin-top:2px;">Failed</div>
          </div>
        </div>

        <hr style="border:none;border-top:1px solid #f0f0f0;margin:0;">

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;">
            <div style="font-size:11px;color:#777;">Logs</div>
            <button id="he-download" style="
              padding:7px 13px;border:1px solid #bbf7d0;border-radius:9px;
              background:#f0fdf4;color:#15803d;font-size:12px;font-weight:600;cursor:pointer;
              display:flex;align-items:center;gap:5px;
            ">
              ↓ Download CSV
            </button>
          </div>
          <div id="he-log" style="
            height:170px;overflow:auto;font-size:11px;line-height:1.5;
            background:#f9fafb;padding:10px;border-radius:10px;
            border:1px solid #f0f0f0;
          "></div>
        </div>

      </div>
    `;

    document.body.appendChild(panel);
    makeDraggable(panel, document.getElementById("he-header"));

    document.getElementById("he-close").onclick = () => panel.remove();
    document.getElementById("he-download").onclick = downloadCSV;

    const slider = document.getElementById("he-waitSlider");
    slider.addEventListener("input", () => {
      document.getElementById("he-waitLabel").textContent = slider.value + " ms";
    });

    ["he-filter-lb","he-filter-cur","he-filter-both"].forEach(id => {
      document.getElementById(id).onclick = (e) => {
        const mode = e.currentTarget.dataset.mode;
        if (STATE.processedCount > 0 && !STATE.isPaused && !STATE.shouldStop) {
          log("Pause or stop the run before changing filter mode.", "warn");
          return;
        }
        setFilterUI(mode);
        STATE.filterMode = mode;
        log(`Filter set to: ${mode}`, "warn");
      };
    });

    document.getElementById("he-start").onclick = () => {
      if (STATE.processedCount > 0 || STATE.results.length > 0) {
        if (!confirm("This will clear previous results and start a new run. Continue?")) return;
        resetState();
      }
      const startRow    = parseInt(document.getElementById("he-startRow").value, 10) || 1;
      const endRowStr   = document.getElementById("he-endRow").value.trim();
      const endRow      = endRowStr === "" ? null : parseInt(endRowStr, 10);
      const popupWaitMs = parseInt(document.getElementById("he-waitSlider").value, 10) || 0;
      const filterSnap  = STATE.filterMode;

      STATE.shouldStop = false;
      STATE.isPaused   = false;
      setBadge("Running", "#f59e0b", "#fffbeb", "#fde68a");
      run(startRow, endRow, popupWaitMs, filterSnap);
    };

    document.getElementById("he-pause").onclick = () => {
      STATE.isPaused = !STATE.isPaused;
      if (STATE.isPaused) {
        setBadge("Paused", "#d97706", "#fffbeb", "#fde68a");
        log("Paused.", "warn");
      } else {
        setBadge("Running", "#15803d", "#f0fdf4", "#bbf7d0");
        log("Resumed.", "success");
      }
    };

    document.getElementById("he-stop").onclick = () => {
      STATE.shouldStop = true;
      STATE.isPaused   = false;
      setBadge("Stopped", "#dc2626", "#fef2f2", "#fecaca");
      log("Stop requested — finishing current row safely.", "error");
    };
  }

  /* ─── Draggable ───────────────────────────────────────────────── */
  function makeDraggable(panel, handle) {
    let ox = 0, oy = 0, mx = 0, my = 0;
    handle.onmousedown = (e) => {
      e.preventDefault();
      ox = e.clientX; oy = e.clientY;
      document.onmouseup   = () => { document.onmouseup = null; document.onmousemove = null; };
      document.onmousemove = (e2) => {
        mx = ox - e2.clientX; my = oy - e2.clientY;
        ox = e2.clientX; oy = e2.clientY;
        panel.style.top   = (panel.offsetTop  - my) + "px";
        panel.style.right = "auto";
        panel.style.left  = (panel.offsetLeft - mx) + "px";
      };
    };
  }

  /* ─── Badge / UI helpers ──────────────────────────────────────── */
  function setBadge(text, color, bg, border) {
    const b = document.getElementById("he-badge");
    if (!b) return;
    b.style.color  = color;
    b.style.background = bg;
    b.style.borderColor = border;
    b.querySelector("span").style.background = color;
    b.childNodes[2].textContent = text;
  }

  function setFilterUI(mode) {
    const ids = { LEFT_BLOCK:"he-filter-lb", CURRENT:"he-filter-cur", BOTH:"he-filter-both" };
    Object.entries(ids).forEach(([m, id]) => {
      const btn = document.getElementById(id);
      if (m === mode) {
        btn.style.background   = "#eff6ff";
        btn.style.borderColor  = "#3b82f6";
        btn.style.color        = "#1d4ed8";
        btn.style.fontWeight   = "600";
      } else {
        btn.style.background   = "#fafafa";
        btn.style.borderColor  = "#e5e5e5";
        btn.style.color        = "#555";
        btn.style.fontWeight   = "500";
      }
    });
  }

  function log(msg, type = "info") {
    const box = document.getElementById("he-log");
    if (!box) return;
    const colors = { error:"#dc2626", warn:"#d97706", success:"#16a34a", info:"#2563eb" };
    const t = new Date().toLocaleTimeString();
    const line = document.createElement("div");
    line.style.cssText = `padding:1px 0;color:${colors[type] || "#555"};`;
    line.innerHTML = `<span style="opacity:.55;font-size:10px;">[${t}]</span> ${msg}`;
    box.prepend(line);
    while (box.children.length > CONFIG.logLimit) box.removeChild(box.lastChild);
  }

  function updateStats() {
    const total   = STATE.totalCount || 1;
    const done    = STATE.processedCount;
    const pct     = Math.min(100, Math.round((done / total) * 100));

    const bar = document.getElementById("he-bar");
    if (bar) bar.style.width = pct + "%";

    const pctEl = document.getElementById("he-pct");
    if (pctEl) pctEl.textContent = `Progress — ${pct}%`;

    const rcEl = document.getElementById("he-rowcount");
    if (rcEl) rcEl.textContent = `${done} / ${STATE.totalCount} rows`;

    const sv = document.getElementById("he-stat-saved");
    const sk = document.getElementById("he-stat-skipped");
    const fa = document.getElementById("he-stat-failed");
    if (sv) sv.textContent = STATE.processedCount;
    if (sk) sk.textContent = STATE.skippedCount;
    if (fa) fa.textContent = STATE.failedCount;
  }

  function highlightRow(rowEl, active) {
    if (!rowEl) return;
    rowEl.style.outline    = active ? "2px solid #22c55e" : "";
    rowEl.style.background = active ? "rgba(34,197,94,0.06)" : "";
  }

  /* ─── State reset ─────────────────────────────────────────────── */
  function resetState() {
    STATE.processedCount = 0;
    STATE.skippedCount   = 0;
    STATE.failedCount    = 0;
    STATE.totalCount     = 0;
    STATE.results        = [];
    STATE.failures       = [];
    updateStats();
    const box = document.getElementById("he-log");
    if (box) box.innerHTML = "";
    log("State cleared — starting fresh.", "warn");
  }

  /* ─── Helpers ─────────────────────────────────────────────────── */
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function waitWhilePaused() {
    while (STATE.isPaused && !STATE.shouldStop) await sleep(200);
  }

  async function waitForCondition(fn, timeout = CONFIG.waitTimeout, interval = 120) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (STATE.shouldStop) throw new Error("Stopped by user");
      await waitWhilePaused();
      try { if (fn()) return true; } catch(e) { /* fn threw — condition not met yet */ }
      await sleep(interval);
    }
    return false;
  }

  /* Waits until chip count stabilises for chipStableMs in a row */
  async function waitForStableChips(modal, timeout = 10000) {
    let lastCount = -1;
    let stableAt  = null;
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (STATE.shouldStop) throw new Error("Stopped by user");
      await waitWhilePaused();
      const count = modal.querySelectorAll(".css-9jq23d").length;
      if (count !== lastCount) {
        lastCount  = count;
        stableAt   = Date.now();
      } else if (count > 0 && (Date.now() - stableAt) >= CONFIG.chipStableMs) {
        return count;
      }
      await sleep(120);
    }
    return lastCount; // timed out — return whatever we have
  }

  function safeClick(el) {
    if (!el) return false;
    try { el.scrollIntoView({ behavior:"smooth", block:"center" }); el.click(); return true; }
    catch { return false; }
  }

  function escapeCSV(value) {
    if (value == null) return "";
    const s = String(value).replace(/\t/g, " ").replace(/\r?\n|\r/g, " ").trim();
    return (s.includes(",") || s.includes('"')) ? `"${s.replace(/"/g,'""')}"` : s;
  }

  /* ─── CSV download ────────────────────────────────────────────── */
  function downloadCSV() {
    if (!STATE.results.length) {
      log("No data to download yet.", "warn");
      alert("No data collected yet. Run the scraper first.");
      return;
    }
    const headers = ["SlNo","FullName","Email","Phone","UserRole","CreatedAt","LastUpdatedBy","Hub"];
    const rows    = STATE.results.map(r => [
      r.slno, r.fullName, r.email, r.phone,
      r.userRole, r.createdAt, r.lastUpdatedBy, r.hub
    ]);
    const csv = [headers.join(","), ...rows.map(r => r.map(escapeCSV).join(","))].join("\n");
    const blob = new Blob([csv], { type:"text/csv;charset=utf-8;" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = CONFIG.csvFileName;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    log(`CSV downloaded — ${STATE.results.length} hub rows.`, "success");
  }

  /* ─── Table helpers ───────────────────────────────────────────── */
  function getAllUserRows() {
    const tables = [...document.querySelectorAll("table")];
    const target = tables.find(t => t.innerText.includes("@"));
    if (!target) return [];
    const body = target.querySelector("tbody") || target;
    return [...body.querySelectorAll("tr")].filter(r => r.innerText.includes("@"));
  }

  function extractRowData(row) {
    const cells = [...row.querySelectorAll("td")].map(td => td.innerText.trim());
    return {
      slno:          cells[0] || "",
      fullName:      cells[1] || "",
      email:         cells[2] || "",
      phone:         cells[3] || "",
      userRole:      cells[4] || "",
      createdAt:     cells[5] || "",
      lastUpdatedBy: cells[6] || "",
    };
  }

  /* Tries yellow-button first, then aria/title fallback */
  function findViewButton(row) {
    return row.querySelector("button.bg-yellow-500")
      || row.querySelector("button.hover\\:bg-yellow-600")
      || [...row.querySelectorAll("button")].find(b =>
           (b.title || "").toLowerCase().includes("view") ||
           (b.getAttribute("aria-label") || "").toLowerCase().includes("view") ||
           (b.innerText || "").trim().toLowerCase() === "view"
         )
      || null;
  }

  /* ─── Filter ──────────────────────────────────────────────────── */
  function isLeftBlockEmail(email) {
    const e = (email || "").toLowerCase();
    return e.includes("left") || e.includes("block");
  }

  function shouldProcessEmail(email, filterMode) {
    if (filterMode === "BOTH")       return true;
    if (filterMode === "LEFT_BLOCK") return isLeftBlockEmail(email);
    if (filterMode === "CURRENT")    return !isLeftBlockEmail(email);
    return true;
  }

  /* ─── Modal ───────────────────────────────────────────────────── */
  function findOpenModal() {
    return [...document.querySelectorAll("div.fixed.z-50.bg-white.shadow-xl")]
      .find(m => m.innerText.includes("View User Details")) || null;
  }

  async function closeModal() {
    const modal = findOpenModal();
    if (!modal) return;
    const closeBtn = [...modal.querySelectorAll("button")]
      .find(b => (b.innerText || "").trim().toLowerCase() === "x");
    if (closeBtn) safeClick(closeBtn);
    else {
      /* fallback: Escape key */
      document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }));
    }
    const closed = await waitForCondition(() => !findOpenModal(), 8000);
    if (!closed) log("Modal may not have closed cleanly.", "warn");
  }

  /* ─── Extract hubs from modal ─────────────────────────────────── */
  function extractHubs(modal) {
    const labelNode = [...modal.querySelectorAll("label")].find(l =>
      (l.innerText || "").toLowerCase().includes("select hubs")
    );
    if (!labelNode) return [];
    return [...labelNode.querySelectorAll(".css-9jq23d")]
      .map(c => c.innerText.trim())
      .filter(Boolean);
  }

  /* ─── Process one row ─────────────────────────────────────────── */
  async function processSingleRow(rowEl, rowData, popupWaitMs) {
    highlightRow(rowEl, true);
    log(`Opening view for <b>${rowData.fullName}</b>`, "info");

    const viewBtn = findViewButton(rowEl);
    if (!viewBtn) throw new Error("View button not found (no yellow button or aria-label match)");

    safeClick(viewBtn);

    const opened = await waitForCondition(() => findOpenModal(), CONFIG.waitTimeout);
    if (!opened) throw new Error("Modal did not open within timeout");

    const modal = findOpenModal();

    /* Mandatory wait from slider (gives app time to start loading) */
    if (popupWaitMs > 0) {
      log(`Waiting ${popupWaitMs}ms for data to start loading…`, "info");
      await sleep(popupWaitMs);
    }

    /* Then wait for chips to fully settle */
    const chipCount = await waitForStableChips(modal);
    log(`Chips stable at ${chipCount} for ${CONFIG.chipStableMs}ms`, "info");

    const hubs = extractHubs(modal);

    /* Write one result row per hub */
    if (hubs.length === 0) {
      /* Still save the user with an empty hub so they aren't silently dropped */
      STATE.results.push({ ...rowData, hub: "" });
      log(`${rowData.fullName} — no hubs found, saved with blank hub.`, "warn");
    } else {
      hubs.forEach(hub => STATE.results.push({ ...rowData, hub }));
      log(`Saved <b>${rowData.fullName}</b> — ${hubs.length} hub rows`, "success");
    }

    await closeModal();
    highlightRow(rowEl, false);
    await sleep(100);
  }

  /* ─── MAIN RUN ────────────────────────────────────────────────── */
  async function run(startRow, endRowRaw, popupWaitMs, filterMode) {
    const rows = getAllUserRows();

    if (!rows.length) {
      log("No rows found in table (no cells containing @).", "error");
      setBadge("Error", "#dc2626", "#fef2f2", "#fecaca");
      return;
    }

    const startIdx = Math.max(0, startRow - 1);
    const endIdx   = (endRowRaw == null || isNaN(endRowRaw))
      ? rows.length - 1
      : Math.min(rows.length - 1, endRowRaw - 1);

    STATE.totalCount = endIdx - startIdx + 1;

    log(`Table has ${rows.length} rows — running ${startIdx+1} to ${endIdx+1}`, "success");
    log(`Filter snapshot: ${filterMode} | Popup wait: ${popupWaitMs}ms`, "warn");
    setBadge("Running", "#15803d", "#f0fdf4", "#bbf7d0");
    updateStats();

    /* Track processed emails to skip exact duplicates */
    const seenEmails = new Set();

    for (let i = startIdx; i <= endIdx; i++) {
      if (STATE.shouldStop) {
        log("Run stopped by user.", "warn");
        break;
      }
      await waitWhilePaused();

      const rowEl   = rows[i];
      const rowData = extractRowData(rowEl);

      /* Filter check */
      if (!shouldProcessEmail(rowData.email, filterMode)) {
        log(`Skipped (filter): ${rowData.email}`, "warn");
        STATE.skippedCount++;
        updateStats();
        continue;
      }

      /* Duplicate check — blank emails treated as unique (use slno as tiebreak) */
      const dedupeKey = rowData.email || `__blank_${rowData.slno}_${i}`;
      if (seenEmails.has(dedupeKey)) {
        log(`Skipped (duplicate): ${rowData.email}`, "warn");
        STATE.skippedCount++;
        updateStats();
        continue;
      }
      seenEmails.add(dedupeKey);

      let ok = false;

      for (let attempt = 1; attempt <= CONFIG.maxRetries + 1; attempt++) {
        try {
          await processSingleRow(rowEl, rowData, popupWaitMs);
          ok = true;
          STATE.processedCount++;
          break;
        } catch (err) {
          log(`Attempt ${attempt} failed for ${rowData.fullName}: ${err.message}`, "error");
          highlightRow(rowEl, false);
          await closeModal();   // always try to close before retry
          if (attempt > CONFIG.maxRetries) {
            STATE.failedCount++;
            STATE.failures.push({ ...rowData, error: err.message });
          } else {
            await sleep(600);
          }
        }
      }

      if (!ok) log(`Gave up on ${rowData.fullName} after ${CONFIG.maxRetries+1} attempts.`, "error");

      updateStats();
      await sleep(CONFIG.throttleMs);
    }

    const status = STATE.shouldStop ? "Stopped" : "Done";
    setBadge(status, STATE.shouldStop ? "#d97706" : "#15803d", STATE.shouldStop ? "#fffbeb" : "#f0fdf4", STATE.shouldStop ? "#fde68a" : "#bbf7d0");
    log(`─── ${status} ─── ${STATE.results.length} hub rows · ${STATE.failedCount} failures`, "success");

    if (STATE.failures.length) {
      console.warn("[HubExporter] Failures:", STATE.failures);
      log(`${STATE.failures.length} failed row(s) logged to console.warn`, "warn");
    }

    log("Click ↓ Download CSV to save.", "success");
    updateStats();
  }

  /* ─── INIT ────────────────────────────────────────────────────── */
  createUI();
  setFilterUI("BOTH");
  log("Ready — set range, filter, wait time, then click Start.", "success");

})();