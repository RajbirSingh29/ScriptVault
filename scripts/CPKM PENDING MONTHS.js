(() => {

  // ── DETECT MONTHS ─────────────────────────────────────────────
  const monthHeaders = [...document.querySelectorAll('thead tr:first-child th')]
    .filter(th => {
      const t = th.textContent.trim().toUpperCase();
      return !['SL NO', 'FLEET NAME', 'TOTAL', 'AVERAGE', ''].includes(t);
    })
    .map(th => th.textContent.trim());

  const months = monthHeaders.map((label, i) => ({
    label,
    kmIndex: 2 + (i * 2) + 1
  }));

  const formatMonth = str => {
    const [mon, yr] = str.split(' ');
    return `${mon[0]}${mon.slice(1, 3).toLowerCase()}-${yr.slice(2)}`;
  };

  // Convert "Jan-25" to sortable number like 202501
  function monthKey(m) {
    const [mon, yy] = m.split('-');
    const map = {
      Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6,
      Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12
    };
    const year = 2000 + parseInt(yy, 10);
    const month = map[mon];
    return year * 100 + month;
  }

  // ── READ ROWS ─────────────────────────────────────────────────
  let results = [...document.querySelectorAll('tbody tr')]
    .filter(row => {
      const second = row.querySelectorAll('td')[1]?.textContent.trim().toUpperCase();
      return second && second !== 'TOTAL';
    })
    .map(row => {
      const cells = [...row.querySelectorAll('td')];
      const fleetName = cells[1]?.textContent.trim();
      if (!fleetName) return null;

      const pendingMonths = months
        .filter(m => cells[m.kmIndex]?.textContent.trim() === '--')
        .map(m => formatMonth(m.label))
        .sort((a, b) => monthKey(a) - monthKey(b)); // chronological sort

      return pendingMonths.length ? { fleetName, pendingMonths } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.pendingMonths.length - a.pendingMonths.length); // most pending first

  // ── CONSOLE OUTPUT ────────────────────────────────────────────
  if (!results.length) {
    console.log('%c✅ No pending KM entries found!', 'color:green;font-weight:bold');
  } else {
    console.log('%c⚠️ Pending KM Report', 'color:red;font-weight:bold;font-size:16px');
    console.log(`%c${results.length} fleet(s) with missing KM data`, 'color:#888;font-size:12px');
    console.log('─'.repeat(80));

    console.table(results.map(r => ({
      'Fleet Name': r.fleetName,
      'Months Pending': r.pendingMonths.join(', ')
    })));
  }

  // ── REMOVE OLD PANEL ──────────────────────────────────────────
  document.getElementById('__km_panel')?.remove();

  // ── BUILD UI PANEL ────────────────────────────────────────────
  const panel = document.createElement('div');
  panel.id = '__km_panel';
  panel.style.cssText = `
    position:fixed;
    bottom:20px;
    right:20px;
    z-index:999999;
    width:420px;
    max-height:80vh;
    overflow:hidden;
    border-radius:18px;
    background:rgba(255,255,255,0.92);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border:1px solid rgba(0,0,0,0.08);
    box-shadow:0 18px 55px rgba(0,0,0,0.25);
    font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial;
    display:flex;
    flex-direction:column;
  `;

  panel.innerHTML = `
    <div id="__km_header" style="
      padding:14px 16px;
      display:flex;
      justify-content:space-between;
      align-items:center;
      background:linear-gradient(135deg,#ede9fe,#f5f3ff);
      border-bottom:1px solid rgba(0,0,0,0.06);
      cursor:grab;
      user-select:none;
    ">
      <div>
        <div style="font-size:13px;font-weight:900;color:#4c1d95;">
          📌 Pending KM Report
        </div>
        <div style="font-size:11px;color:#6b7280;font-weight:800;">
          Drag this header to move panel
        </div>
      </div>

      <button id="__km_close" style="
        background:white;
        border:1px solid rgba(0,0,0,0.12);
        color:#4c1d95;
        font-weight:900;
        cursor:pointer;
        border-radius:12px;
        width:32px;
        height:32px;
        display:flex;
        align-items:center;
        justify-content:center;
        box-shadow:0 8px 18px rgba(0,0,0,0.08);
      ">✕</button>
    </div>

    <div style="padding:14px;display:flex;flex-direction:column;gap:12px;overflow:auto;">

      <!-- Stats -->
      <div style="display:flex;gap:10px;">
        <div style="
          flex:1;
          border-radius:14px;
          padding:10px;
          background:linear-gradient(180deg,#f5f3ff,#ede9fe);
          border:1px solid #ddd6fe;
        ">
          <div style="font-size:10px;font-weight:900;color:#6d28d9;">FLEETS</div>
          <div id="__km_stat_fleets" style="font-size:20px;font-weight:900;color:#4c1d95;">
            ${results.length}
          </div>
        </div>

        <div style="
          flex:1;
          border-radius:14px;
          padding:10px;
          background:linear-gradient(180deg,#f0f9ff,#e0f2fe);
          border:1px solid #bae6fd;
        ">
          <div style="font-size:10px;font-weight:900;color:#0369a1;">TOTAL PENDING</div>
          <div id="__km_stat_pending" style="font-size:20px;font-weight:900;color:#075985;">
            ${results.reduce((a, b) => a + b.pendingMonths.length, 0)}
          </div>
        </div>

        <div style="
          flex:1;
          border-radius:14px;
          padding:10px;
          background:linear-gradient(180deg,#fef2f2,#fee2e2);
          border:1px solid #fecaca;
        ">
          <div style="font-size:10px;font-weight:900;color:#b91c1c;">2+ MONTHS</div>
          <div id="__km_stat_critical" style="font-size:20px;font-weight:900;color:#991b1b;">
            ${results.filter(r => r.pendingMonths.length > 2).length}
          </div>
        </div>
      </div>

      <!-- Buttons -->
      <div style="display:flex;gap:10px;">
        <button id="__km_download" style="
          flex:1;
          background:linear-gradient(135deg,#6d28d9,#8b5cf6);
          border:none;
          color:white;
          padding:10px;
          font-size:13px;
          font-weight:900;
          border-radius:14px;
          cursor:pointer;
          box-shadow:0 12px 26px rgba(109,40,217,0.25);
        ">
          ⬇ Download Excel
        </button>

        <button id="__km_copy" style="
          flex:1;
          background:white;
          border:1px solid rgba(0,0,0,0.12);
          color:#374151;
          padding:10px;
          font-size:13px;
          font-weight:900;
          border-radius:14px;
          cursor:pointer;
          box-shadow:0 8px 18px rgba(0,0,0,0.06);
        ">
          📋 Copy Table
        </button>
      </div>

      <!-- Table Preview -->
      <div style="
        border-radius:16px;
        overflow:hidden;
        border:1px solid rgba(0,0,0,0.08);
        background:white;
        box-shadow:0 8px 22px rgba(0,0,0,0.06);
      ">
        <div style="
          padding:10px 12px;
          background:#fafafa;
          border-bottom:1px solid rgba(0,0,0,0.06);
          font-weight:900;
          font-size:12px;
          color:#374151;
          display:flex;
          justify-content:space-between;
        ">
          <span>Preview (Top 10)</span>
          <span style="color:#9ca3af;font-weight:900;">Sorted by pending count</span>
        </div>

        <div style="max-height:240px;overflow:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:11px;">
            <thead>
              <tr style="background:#f5f3ff;color:#4c1d95;">
                <th style="padding:9px;border-bottom:1px solid #ddd6fe;text-align:left;font-weight:900;">Fleet Name</th>
                <th style="padding:9px;border-bottom:1px solid #ddd6fe;text-align:center;font-weight:900;">Pending Months</th>
              </tr>
            </thead>
            <tbody id="__km_preview_body"></tbody>
          </table>
        </div>
      </div>

      <div style="text-align:center;font-size:10px;color:#9ca3af;font-weight:800;">
        Excel export includes formatting + critical highlighting
      </div>

    </div>
  `;

  document.body.appendChild(panel);

  // ── POPULATE PREVIEW TABLE ─────────────────────────────────────
  function renderPreview() {
    const tbody = document.getElementById('__km_preview_body');
    if (!tbody) return;

    if (!results.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="2" style="padding:14px;text-align:center;color:#9ca3af;font-weight:900;">
            ✅ No pending KM entries
          </td>
        </tr>
      `;
      return;
    }

    const top = results.slice(0, 10);

    tbody.innerHTML = top.map(r => {
      const critical = r.pendingMonths.length > 2;
      return `
        <tr style="border-bottom:1px solid #f3f4f6;">
          <td style="
            padding:9px;
            font-weight:900;
            color:${critical ? '#b91c1c' : '#111827'};
          ">
            ${r.fleetName}
          </td>
          <td style="
            padding:9px;
            text-align:center;
            color:${critical ? '#b91c1c' : '#374151'};
            font-weight:${critical ? '900' : '700'};
          ">
            ${r.pendingMonths.join(', ')}
          </td>
        </tr>
      `;
    }).join('');
  }

  renderPreview();

  // ── CLOSE PANEL ────────────────────────────────────────────────
  document.getElementById('__km_close').onclick = () => panel.remove();

  // ── COPY TABLE ────────────────────────────────────────────────
  document.getElementById('__km_copy').onclick = async () => {
    if (!results.length) return alert('No data to copy.');

    const text = results
      .map(r => `${r.fleetName}\t${r.pendingMonths.join(', ')}`)
      .join('\n');

    await navigator.clipboard.writeText(`Fleet Name\tPending Months\n${text}`);
    alert('Copied to clipboard!');
  };

  // ── LOAD XLSX LIBRARY ──────────────────────────────────────────
  function loadSheetJS() {
    return new Promise((resolve, reject) => {
      if (window.XLSX) return resolve(window.XLSX);

      const s = document.createElement('script');
      s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => reject(new Error("Failed to load SheetJS (XLSX)"));
      document.head.appendChild(s);
    });
  }

  function getDDMMYY() {
    const d = new Date();
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    return `${dd}-${mm}-${yy}`;
  }

  // ── EXCEL EXPORT ───────────────────────────────────────────────
  document.getElementById('__km_download').onclick = async () => {
    if (!results.length) return alert("No pending fleets found. Nothing to export.");

    let XLSX;
    try {
      XLSX = await loadSheetJS();
    } catch (e) {
      alert("❌ Could not load Excel library.\nTry again or check network access.");
      console.error(e);
      return;
    }

    const rows = results.map(r => ({
      "Fleet Name": r.fleetName,
      "Pending Months": r.pendingMonths.join(', ')
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);

    ws["!cols"] = [
      { wch: 28 },
      { wch: 60 }
    ];

    const range = XLSX.utils.decode_range(ws["!ref"]);

    const headerFill = { patternType: "solid", fgColor: { rgb: "E9D5FF" } };
    const headerFont = { bold: true, color: { rgb: "4C1D95" } };

    const border = {
      top: { style: "thin", color: { rgb: "000000" } },
      bottom: { style: "thin", color: { rgb: "000000" } },
      left: { style: "thin", color: { rgb: "000000" } },
      right: { style: "thin", color: { rgb: "000000" } }
    };

    // Header
    for (let C = range.s.c; C <= range.e.c; C++) {
      const cellAddr = XLSX.utils.encode_cell({ r: 0, c: C });
      if (!ws[cellAddr]) continue;

      ws[cellAddr].s = {
        fill: headerFill,
        font: headerFont,
        alignment: { horizontal: "center", vertical: "center" },
        border
      };
    }

    // Body
    for (let R = 1; R <= range.e.r; R++) {
      const pendingTextCell = XLSX.utils.encode_cell({ r: R, c: 1 });
      const pendingText = ws[pendingTextCell]?.v || "";
      const monthCount = pendingText ? pendingText.split(',').length : 0;

      for (let C = range.s.c; C <= range.e.c; C++) {
        const addr = XLSX.utils.encode_cell({ r: R, c: C });
        if (!ws[addr]) continue;

        const critical = monthCount > 2;

        ws[addr].s = {
          font: {
            bold: critical,
            color: { rgb: critical ? "DC2626" : "111827" }
          },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border
        };
      }
    }

    XLSX.utils.book_append_sheet(wb, ws, "Pending KM");

    XLSX.writeFile(wb, `Pending_KM_Report_${getDDMMYY()}.xlsx`);
  };

  // ── DRAGGABLE PANEL (HEADER) ───────────────────────────────────
  (function makeDraggable(panelEl, handleEl) {
    let isDragging = false;
    let startX = 0, startY = 0;
    let startLeft = 0, startTop = 0;

    handleEl.addEventListener('mousedown', e => {
      if (e.target.tagName === 'BUTTON') return;

      isDragging = true;
      handleEl.style.cursor = 'grabbing';

      const rect = panelEl.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;

      panelEl.style.left = rect.left + 'px';
      panelEl.style.top = rect.top + 'px';
      panelEl.style.right = 'auto';
      panelEl.style.bottom = 'auto';

      document.body.style.userSelect = 'none';
    });

    window.addEventListener('mousemove', e => {
      if (!isDragging) return;

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      panelEl.style.left = startLeft + dx + 'px';
      panelEl.style.top = startTop + dy + 'px';
    });

    window.addEventListener('mouseup', () => {
      if (!isDragging) return;
      isDragging = false;
      handleEl.style.cursor = 'grab';
      document.body.style.userSelect = '';
    });
  })(panel, document.getElementById('__km_header'));

})();