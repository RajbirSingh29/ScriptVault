(() => {
  /********************************************************************
   * FLEET DOWNLOAD AUTOMATION TOOL (Chrome DevTools Script)
   * UI upgrades + control features added
   * (Core automation logic kept same, only wrapped with retries/timeouts)
   ********************************************************************/

  const state = {
    running: false,
    paused: false,
    stopped: false,
    completedDownloads: 0,
    totalWindows: 0,
    status: "Idle",
    lastDownloadTime: null,

    startTime: null,
    endTime: null,
    totalTimeTaken: null,
  };

  const ui = {};

  // ==========================
  // HELPERS
  // ==========================
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

  function formatDuration(ms) {
    if (!ms || ms < 0) return "-";
    const totalSeconds = Math.floor(ms / 1000);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;

    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function log(msg, type = "info") {
    const time = new Date().toLocaleTimeString();
    const line = `[${time}] ${msg}`;

    console[type === "error" ? "error" : "log"](line);

    let box = ui.infoLogBox;
    let color = "#111827";

    if (type === "error") {
      box = ui.errorLogBox;
      color = "#dc2626";
    } else if (type === "skip") {
      box = ui.skipLogBox;
      color = "#b45309";
    }

    if (box) {
      const div = document.createElement("div");
      div.textContent = line;
      div.style.padding = "3px 0";
      div.style.fontSize = "12px";
      div.style.borderBottom = "1px solid rgba(0,0,0,0.05)";
      div.style.color = color;
      box.appendChild(div);
      box.scrollTop = box.scrollHeight;
    }
  }

  function setStatus(newStatus) {
    state.status = newStatus;

    if (ui.statusBadge) {
      ui.statusBadge.textContent = newStatus;

      const map = {
        Idle: "rgba(107,114,128,0.15)",
        Running: "rgba(16,185,129,0.18)",
        Completed: "rgba(59,130,246,0.18)",
        Error: "rgba(239,68,68,0.18)",
        Stopped: "rgba(239,68,68,0.18)",
        Paused: "rgba(245,158,11,0.18)",
        "Waiting Download": "rgba(168,85,247,0.18)",
      };

      ui.statusBadge.style.background = map[newStatus] || "rgba(0,0,0,0.1)";
    }

    updateProgressUI();
  }

  function setField(el, value) {
    if (el) el.textContent = value ?? "-";
    updateProgressUI();
  }

  function updateProgressUI() {
    if (!ui.progressFill || !ui.progressText) return;

    const total = state.totalWindows || 0;
    const done = state.completedDownloads || 0;

    const pct = total === 0 ? 0 : Math.min(100, Math.round((done / total) * 100));

    ui.progressFill.style.width = pct + "%";
    ui.progressText.textContent = `${done}/${total} (${pct}%)`;

    if (ui.totalTimeField && state.startTime && state.running) {
      const elapsed = Date.now() - state.startTime;
      ui.totalTimeField.textContent = formatDuration(elapsed);
    }
  }

  function formatDateYYYYMMDD(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseDate(str) {
    const [y, m, d] = str.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function addMonths(date, months) {
    const d = new Date(date);
    const day = d.getDate();
    d.setMonth(d.getMonth() + months);

    if (d.getDate() < day) {
      d.setDate(0);
    }
    return d;
  }

  function clampDate(date, maxDate) {
    return date > maxDate ? maxDate : date;
  }

  function setReactInputValue(selector, value) {
    const input = document.querySelector(selector);

    if (!input) {
      throw new Error(`Input not found: ${selector}`);
    }

    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    ).set;

    nativeSetter.call(input, value);

    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // ==========================
  // DOWNLOAD BUTTON DETECTION
  // ==========================
  function getDownloadSvg() {
    return [...document.querySelectorAll("svg")].find((s) =>
      s.outerHTML.includes("18.948 11.112")
    );
  }

  function isDownloadButtonVisible() {
    const svg = getDownloadSvg();
    if (!svg) return false;

    const style = window.getComputedStyle(svg);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.opacity !== "0"
    );
  }

  function clickDownloadButton() {
    const svg = getDownloadSvg();
    if (!svg) throw new Error("Download SVG not found");

    const clickable =
      svg.closest("button") ||
      svg.closest('[role="button"]') ||
      svg.closest(".cursor-pointer") ||
      svg;

    clickable.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    clickable.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    clickable.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    return clickable;
  }

  function isDownloadingTextVisible() {
    return [...document.querySelectorAll("body *")].some(
      (el) => el.textContent && el.textContent.includes("Downloading")
    );
  }

  async function waitForDownloadToStart(timeoutMs = 15000) {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (state.stopped) return false;

      if (!isDownloadButtonVisible() || isDownloadingTextVisible()) return true;
      await sleep(300);
    }
    return false;
  }

  async function waitForDownloadToFinish(timeoutMs = 300000) {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (state.stopped) return false;

      if (isDownloadButtonVisible() && !isDownloadingTextVisible()) return true;
      await sleep(500);
    }
    return false;
  }

  // ==========================
  // DATE WINDOW GENERATION
  // ==========================
  function generateWindows(startDate, endDate, gapMonths) {
    const windows = [];
    let currentStart = new Date(startDate);

    while (currentStart <= endDate) {
      let nextEnd = addMonths(currentStart, gapMonths);
      nextEnd.setDate(nextEnd.getDate() - 1);

      nextEnd = clampDate(nextEnd, endDate);

      windows.push({
        start: new Date(currentStart),
        end: new Date(nextEnd),
      });

      const nextStart = new Date(nextEnd);
      nextStart.setDate(nextStart.getDate() + 1);

      currentStart = nextStart;
    }

    return windows;
  }

  // ==========================
  // CORE AUTOMATION
  // ==========================
  async function runAutomation() {
    try {
      state.running = true;
      state.paused = false;
      state.stopped = false;
      state.completedDownloads = 0;
      state.startTime = Date.now();
      state.endTime = null;

      updateProgressUI();

      const startDateStr = ui.startInput.value;
      const endDateStr = ui.endInput.value;
      const gapMonths = Number(ui.gapInput.value);

      const downloadTimeoutSeconds = Number(ui.timeoutInput.value);
      const retryCount = Number(ui.retryInput.value);

      if (!startDateStr || !endDateStr) {
        log("Start Date and End Date are required.", "error");
        setStatus("Error");
        return;
      }

      if (isNaN(gapMonths) || gapMonths < 1 || gapMonths > 4) {
        log("Gap (Months) must be between 1 and 4.", "error");
        setStatus("Error");
        return;
      }

      if (isNaN(downloadTimeoutSeconds) || downloadTimeoutSeconds < 30) {
        log("Timeout must be at least 30 seconds.", "error");
        setStatus("Error");
        return;
      }

      if (isNaN(retryCount) || retryCount < 0 || retryCount > 10) {
        log("Retry count must be between 0 and 10.", "error");
        setStatus("Error");
        return;
      }

      const startDate = parseDate(startDateStr);
      const endDate = parseDate(endDateStr);

      if (startDate > endDate) {
        log("Start Date cannot be greater than End Date.", "error");
        setStatus("Error");
        return;
      }

      const windows = generateWindows(startDate, endDate, gapMonths);
      state.totalWindows = windows.length;

      setField(ui.totalWindowsField, state.totalWindows);
      setField(ui.completedField, 0);

      log(`Generated ${windows.length} windows for download.`, "info");
      setStatus("Running");

      for (let i = 0; i < windows.length; i++) {
        if (state.stopped) {
          log("Automation stopped by user.", "skip");
          setStatus("Stopped");
          state.running = false;
          return;
        }

        while (state.paused) {
          setStatus("Paused");
          await sleep(500);

          if (state.stopped) {
            log("Automation stopped while paused.", "skip");
            setStatus("Stopped");
            state.running = false;
            return;
          }
        }

        const win = windows[i];
        const winStartStr = formatDateYYYYMMDD(win.start);
        const winEndStr = formatDateYYYYMMDD(win.end);

        setField(ui.currentStartField, winStartStr);
        setField(ui.currentEndField, winEndStr);

        log(`Window ${i + 1}/${windows.length}: ${winStartStr} -> ${winEndStr}`, "info");

        setReactInputValue('input[name="dateFrom"]', winStartStr);
        setReactInputValue('input[name="dateTo"]', winEndStr);

        await sleep(800);

        if (!isDownloadButtonVisible()) {
          log("Download button not visible. Ensure filters are applied.", "error");
          setStatus("Error");
          state.running = false;
          return;
        }

        let attempt = 0;
        let success = false;

        while (attempt <= retryCount) {
          if (state.stopped) {
            log("Stopped instantly by user.", "skip");
            setStatus("Stopped");
            state.running = false;
            return;
          }

          attempt++;

          setStatus("Waiting Download");
          log(`Clicking Download button... (Attempt ${attempt}/${retryCount + 1})`, "info");

          clickDownloadButton();

          const started = await waitForDownloadToStart(15000);
          if (!started) {
            log("Download did not start.", "error");
            if (attempt > retryCount) break;
            continue;
          }

          log("Download started.", "info");

          const finished = await waitForDownloadToFinish(downloadTimeoutSeconds * 1000);

          if (!finished) {
            log(`Download timeout reached (${downloadTimeoutSeconds}s).`, "skip");
            if (attempt > retryCount) break;
            continue;
          }

          log("Download finished.", "info");
          success = true;
          break;
        }

        if (!success) {
          log(`Skipping window ${winStartStr} -> ${winEndStr} after retries.`, "skip");
          setStatus("Running");
          continue;
        }

        state.completedDownloads++;
        setField(ui.completedField, state.completedDownloads);

        state.lastDownloadTime = new Date();
        setField(ui.lastDownloadField, state.lastDownloadTime.toLocaleString());

        setStatus("Running");

        await sleep(800);
      }

      log("All downloads completed successfully.", "info");
      setStatus("Completed");

      state.endTime = Date.now();
      state.totalTimeTaken = state.endTime - state.startTime;

      if (ui.totalTimeField) {
        ui.totalTimeField.textContent = formatDuration(state.totalTimeTaken);
      }

      state.running = false;
    } catch (err) {
      log("Automation failed: " + err.message, "error");
      setStatus("Error");
      state.running = false;
    }
  }

  // ==========================
  // DRAGGABLE PANEL SUPPORT
  // ==========================
  function makeDraggable(panel, handle) {
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    handle.style.cursor = "grab";

    handle.addEventListener("mousedown", (e) => {
      isDragging = true;
      handle.style.cursor = "grabbing";

      const rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;

      panel.style.left = rect.left + "px";
      panel.style.top = rect.top + "px";
      panel.style.right = "auto";
      panel.style.bottom = "auto";

      e.preventDefault();
    });

    window.addEventListener("mousemove", (e) => {
      if (!isDragging) return;

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      panel.style.left = startLeft + dx + "px";
      panel.style.top = startTop + dy + "px";
    });

    window.addEventListener("mouseup", () => {
      if (!isDragging) return;
      isDragging = false;
      handle.style.cursor = "grab";
    });
  }

  // ==========================
  // LOG TAB SWITCHING
  // ==========================
  function switchLogTab(tab) {
    ui.infoLogBox.style.display = tab === "info" ? "block" : "none";
    ui.errorLogBox.style.display = tab === "error" ? "block" : "none";
    ui.skipLogBox.style.display = tab === "skip" ? "block" : "none";

    ui.infoTabBtn.style.opacity = tab === "info" ? "1" : "0.6";
    ui.errorTabBtn.style.opacity = tab === "error" ? "1" : "0.6";
    ui.skipTabBtn.style.opacity = tab === "skip" ? "1" : "0.6";
  }

  // ==========================
  // UI PANEL
  // ==========================
  function createPanel() {
    const existing = document.getElementById("fleetDownloaderPanel");
    if (existing) existing.remove();

    const panel = document.createElement("div");
    panel.id = "fleetDownloaderPanel";
    panel.style.position = "fixed";
    panel.style.top = "20px";
    panel.style.right = "20px";
    panel.style.width = "480px";
    panel.style.zIndex = "999999";
    panel.style.borderRadius = "18px";
    panel.style.fontFamily = "Inter, Arial, sans-serif";
    panel.style.fontSize = "13px";
    panel.style.color = "#0f172a";
    panel.style.overflow = "hidden";
    panel.style.backdropFilter = "blur(12px)";
    panel.style.border = "1px solid rgba(255,255,255,0.4)";
    panel.style.boxShadow = "0 20px 60px rgba(0,0,0,0.25)";
    panel.style.background =
      "linear-gradient(145deg, rgba(255,255,255,0.95), rgba(236,253,245,0.92))";

    panel.innerHTML = `
      <div id="fleetHeader"
        style="
          padding:14px 14px 10px 14px;
          background: linear-gradient(90deg, rgba(16,185,129,0.18), rgba(59,130,246,0.14));
          border-bottom: 1px solid rgba(0,0,0,0.05);
          user-select:none;
        ">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div style="display:flex; flex-direction:column;">
            <div style="font-weight:800; font-size:15px; color:#064e3b; letter-spacing:0.3px;">
              Fleet Download Automation
            </div>
            <div style="font-size:11px; color:#334155; margin-top:2px;">
              Drag this header to move panel
            </div>
          </div>

          <button id="fleetCloseBtn"
            style="
              background: rgba(239,68,68,0.15);
              color:#b91c1c;
              border:1px solid rgba(239,68,68,0.25);
              padding:6px 10px;
              border-radius:10px;
              cursor:pointer;
              font-weight:700;
              transition:0.2s;
            ">
            ✕
          </button>
        </div>

        <div style="margin-top:10px; display:flex; justify-content:space-between; align-items:center;">
          <div id="fleetStatusBadge"
            style="
              font-size:12px;
              font-weight:700;
              padding:5px 10px;
              border-radius:999px;
              background: rgba(107,114,128,0.15);
              color:#0f172a;
              display:inline-block;
              border:1px solid rgba(0,0,0,0.05);
            ">
            Idle
          </div>

          <div style="font-size:12px; color:#334155; font-weight:800;">
            Progress: <span id="fleetProgressText">0/0 (0%)</span>
          </div>
        </div>

        <div style="
          margin-top:8px;
          width:100%;
          height:10px;
          border-radius:999px;
          background: rgba(148,163,184,0.25);
          overflow:hidden;
          border:1px solid rgba(0,0,0,0.06);
        ">
          <div id="fleetProgressFill"
            style="
              height:100%;
              width:0%;
              border-radius:999px;
              background: linear-gradient(90deg, #10b981, #3b82f6);
              transition: width 0.4s ease;
            ">
          </div>
        </div>
      </div>

      <div style="padding:14px;">
        <div style="max-height: 460px; overflow-y: auto; padding-right: 6px;" id="fleetScrollableArea">

          <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
            <div>
              <div style="font-weight:800; margin-bottom:4px;">Start Date</div>
              <input id="fleetStartDate" type="date"
                style="width:100%; padding:9px 10px; border-radius:12px; border:1px solid rgba(0,0,0,0.12); background: rgba(255,255,255,0.75); font-weight:700;" />
            </div>

            <div>
              <div style="font-weight:800; margin-bottom:4px;">End Date</div>
              <input id="fleetEndDate" type="date"
                style="width:100%; padding:9px 10px; border-radius:12px; border:1px solid rgba(0,0,0,0.12); background: rgba(255,255,255,0.75); font-weight:700;" />
            </div>

            <div>
              <div style="font-weight:800; margin-bottom:4px;">Gap (Months)</div>
              <input id="fleetGapMonths" type="number" min="1" max="4" value="4"
                style="width:100%; padding:9px 10px; border-radius:12px; border:1px solid rgba(0,0,0,0.12); background: rgba(255,255,255,0.75); font-weight:800;" />
            </div>

            <div>
              <div style="font-weight:800; margin-bottom:4px;">Timeout (Seconds)</div>
              <input id="fleetTimeoutSeconds" type="number" min="1" value="20"
                style="width:100%; padding:9px 10px; border-radius:12px; border:1px solid rgba(0,0,0,0.12); background: rgba(255,255,255,0.75); font-weight:800;" />
            </div>

            <div style="grid-column: span 2;">
              <div style="font-weight:800; margin-bottom:4px;">Retry Count</div>
              <input id="fleetRetryCount" type="number" min="0" max="10" value="1"
                style="width:100%; padding:9px 10px; border-radius:12px; border:1px solid rgba(0,0,0,0.12); background: rgba(255,255,255,0.75); font-weight:800;" />
            </div>
          </div>

          <div style="display:flex; gap:10px; margin-top:14px;">
            <button id="fleetStartBtn"
              style="flex:1; background: linear-gradient(90deg, #10b981, #059669); color:white; border:none; padding:11px; border-radius:14px; cursor:pointer; font-weight:900;">
              ▶ Start
            </button>

            <button id="fleetPauseBtn"
              style="flex:1; background: linear-gradient(90deg, #f59e0b, #d97706); color:white; border:none; padding:11px; border-radius:14px; cursor:pointer; font-weight:900;">
              ⏸ Pause
            </button>
          </div>

          <div style="display:flex; gap:10px; margin-top:10px;">
            <button id="fleetResumeBtn"
              style="flex:1; background: linear-gradient(90deg, #3b82f6, #2563eb); color:white; border:none; padding:11px; border-radius:14px; cursor:pointer; font-weight:900;">
              ▶ Resume
            </button>

            <button id="fleetStopBtn"
              style="flex:1; background: linear-gradient(90deg, #ef4444, #dc2626); color:white; border:none; padding:11px; border-radius:14px; cursor:pointer; font-weight:900;">
              ⛔ Stop
            </button>
          </div>

          <div style="margin-top:16px; padding:12px; border-radius:16px; border:1px solid rgba(0,0,0,0.06); background: rgba(255,255,255,0.55);">
            <div style="font-weight:900; margin-bottom:8px;">Live Tracker</div>

            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
              <div style="padding:10px; border-radius:14px; background: rgba(16,185,129,0.10);">
                <div style="font-size:11px; font-weight:900;">Current Start</div>
                <div id="fleetCurrentStart" style="margin-top:3px; font-weight:900;">-</div>
              </div>

              <div style="padding:10px; border-radius:14px; background: rgba(59,130,246,0.10);">
                <div style="font-size:11px; font-weight:900;">Current End</div>
                <div id="fleetCurrentEnd" style="margin-top:3px; font-weight:900;">-</div>
              </div>

              <div style="padding:10px; border-radius:14px; background: rgba(245,158,11,0.10);">
                <div style="font-size:11px; font-weight:900;">Completed</div>
                <div id="fleetCompleted" style="margin-top:3px; font-weight:900;">0</div>
              </div>

              <div style="padding:10px; border-radius:14px; background: rgba(168,85,247,0.10);">
                <div style="font-size:11px; font-weight:900;">Total Windows</div>
                <div id="fleetTotalWindows" style="margin-top:3px; font-weight:900;">0</div>
              </div>
            </div>

            <div style="margin-top:10px; padding:10px; border-radius:14px; background: rgba(148,163,184,0.10);">
              <div style="font-size:11px; font-weight:900;">Last Download</div>
              <div id="fleetLastDownload" style="margin-top:3px; font-weight:900;">-</div>
            </div>

            <div style="margin-top:10px; padding:10px; border-radius:14px; background: rgba(34,197,94,0.08);">
              <div style="font-size:11px; font-weight:900;">Total Time Taken</div>
              <div id="fleetTotalTimeTaken" style="margin-top:3px; font-weight:900;">-</div>
            </div>
          </div>

          <div style="margin-top:14px; font-weight:900;">Logs</div>

          <div style="display:flex; gap:8px; margin-top:8px;">
            <button id="fleetInfoTab" style="flex:1; padding:8px; border-radius:12px; border:none; cursor:pointer; font-weight:900; background: rgba(16,185,129,0.18);">
              Info
            </button>
            <button id="fleetErrorTab" style="flex:1; padding:8px; border-radius:12px; border:none; cursor:pointer; font-weight:900; background: rgba(239,68,68,0.18);">
              Errors
            </button>
            <button id="fleetSkipTab" style="flex:1; padding:8px; border-radius:12px; border:none; cursor:pointer; font-weight:900; background: rgba(245,158,11,0.18);">
              Skips
            </button>
          </div>

          <div id="fleetInfoLogBox"
            style="margin-top:8px; border:1px solid rgba(0,0,0,0.08); background: rgba(255,255,255,0.7); height:150px; overflow:auto; padding:10px; border-radius:14px; font-family: ui-monospace;">
          </div>

          <div id="fleetErrorLogBox"
            style="display:none; margin-top:8px; border:1px solid rgba(0,0,0,0.08); background: rgba(255,255,255,0.7); height:150px; overflow:auto; padding:10px; border-radius:14px; font-family: ui-monospace;">
          </div>

          <div id="fleetSkipLogBox"
            style="display:none; margin-top:8px; border:1px solid rgba(0,0,0,0.08); background: rgba(255,255,255,0.7); height:150px; overflow:auto; padding:10px; border-radius:14px; font-family: ui-monospace;">
          </div>

        </div>
      </div>
    `;

    document.body.appendChild(panel);

    ui.panel = panel;
    ui.startInput = document.getElementById("fleetStartDate");
    ui.endInput = document.getElementById("fleetEndDate");
    ui.gapInput = document.getElementById("fleetGapMonths");

    ui.timeoutInput = document.getElementById("fleetTimeoutSeconds");
    ui.retryInput = document.getElementById("fleetRetryCount");

    ui.currentStartField = document.getElementById("fleetCurrentStart");
    ui.currentEndField = document.getElementById("fleetCurrentEnd");
    ui.completedField = document.getElementById("fleetCompleted");
    ui.totalWindowsField = document.getElementById("fleetTotalWindows");
    ui.lastDownloadField = document.getElementById("fleetLastDownload");
    ui.totalTimeField = document.getElementById("fleetTotalTimeTaken");

    ui.progressFill = document.getElementById("fleetProgressFill");
    ui.progressText = document.getElementById("fleetProgressText");
    ui.statusBadge = document.getElementById("fleetStatusBadge");

    ui.infoLogBox = document.getElementById("fleetInfoLogBox");
    ui.errorLogBox = document.getElementById("fleetErrorLogBox");
    ui.skipLogBox = document.getElementById("fleetSkipLogBox");

    ui.infoTabBtn = document.getElementById("fleetInfoTab");
    ui.errorTabBtn = document.getElementById("fleetErrorTab");
    ui.skipTabBtn = document.getElementById("fleetSkipTab");

    makeDraggable(panel, document.getElementById("fleetHeader"));

    ui.infoTabBtn.onclick = () => switchLogTab("info");
    ui.errorTabBtn.onclick = () => switchLogTab("error");
    ui.skipTabBtn.onclick = () => switchLogTab("skip");

    document.getElementById("fleetStartBtn").onclick = async () => {
      // kill any previous run instantly
      state.stopped = true;
      state.paused = false;
      state.running = false;

      await sleep(100);

      ui.infoLogBox.innerHTML = "";
      ui.errorLogBox.innerHTML = "";
      ui.skipLogBox.innerHTML = "";

      setField(ui.completedField, 0);
      setField(ui.totalWindowsField, 0);
      setField(ui.currentStartField, "-");
      setField(ui.currentEndField, "-");
      setField(ui.lastDownloadField, "-");
      setField(ui.totalTimeField, "-");

      state.completedDownloads = 0;
      state.totalWindows = 0;
      state.stopped = false;

      log("Starting automation...", "info");
      await runAutomation();
    };

    document.getElementById("fleetPauseBtn").onclick = () => {
      if (!state.running) {
        log("Nothing is running to pause.", "error");
        return;
      }
      state.paused = true;
      log("Paused by user.", "info");
      setStatus("Paused");
    };

    document.getElementById("fleetResumeBtn").onclick = () => {
      if (!state.running) {
        log("Nothing is running to resume.", "error");
        return;
      }
      state.paused = false;
      log("Resumed by user.", "info");
      setStatus("Running");
    };

    document.getElementById("fleetStopBtn").onclick = () => {
      state.stopped = true;
      state.paused = false;
      state.running = false;

      log("STOP requested. Killing automation immediately.", "skip");
      setStatus("Stopped");
    };

    document.getElementById("fleetCloseBtn").onclick = () => {
      state.stopped = true;
      state.paused = false;
      state.running = false;

      log("Panel closed. Automation killed.", "skip");
      panel.remove();
    };

    log("Fleet Automation Panel loaded successfully.", "info");
    updateProgressUI();
  }

  createPanel();
})();