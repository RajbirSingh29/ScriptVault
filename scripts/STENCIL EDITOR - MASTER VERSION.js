(() => {

  // ─── CONFIG — all user-tunable, stored with defaults ─────────────
  const CFG = {
    searchTimeout    : 15000,  // max wait for page to load after search
    popupOpenTimeout : 8000,   // max wait for popup to open
    postSaveTimeout  : 8000,   // max wait for popup to close after save
    searchDebounce   : 700,    // pause after typing before Enter
    stencilHardLimit : 25000,  // hard ceiling per stencil (all retries)
    popupWatchdog    : 15000,  // force-close popup if stuck this long
    healthThreshold  : 40,     // error% in last 10 stencils before pause
    minWait          : 300,    // adaptive wait floor
    maxWait          : 3000,   // adaptive wait ceiling
  };

  const CALIB_WINDOW      = 5;
  const MAX_SEARCH_RETRIES       = 3;
  const MAX_CONSECUTIVE_NET_ERRS = 3;
  const KEEPALIVE_INTERVAL       = 30000;
  const CHECKPOINT_KEY           = '__sl_checkpoint_v10';

  const wait = ms => new Promise(res => setTimeout(res, ms));

  // ── STATE ─────────────────────────────────────────────────────────
  let log = [], allStencils = [], stencilStatusMap = {};
  let shouldStop = false, isPaused = false, isRunning = false, isDryRun = false;
  let counts = { done:0, partial:0, skipped:0, error:0 };
  let consecutiveNetworkErrors = 0, keepaliveTimer = null;
  let runStartTime = 0;
  let stencilTimerInterval = null, stencilStartTime = 0;
  let actionOn = true, nsdOn = false, scrapAutoOn = false;
  let locOn = false, selectedLoc = '';
  let skipLocCheckOn = false;
  let executionMode = 'strict'; // 'strict' | 'flexible'
  let isMinimized = false;
  let loadTimings = [], betweenWait = 800;
  let healthWindow = [];
  let panelDragOffsetX = 0, panelDragOffsetY = 0, panelDragging = false;
  let stencilHardLimitTimer = null;

  // ── STATUS TYPES ──────────────────────────────────────────────────
  const STATUS = {
    DONE    : 'DONE',
    PARTIAL : 'PARTIAL',   // DONE_WITH_EXCEPTION
    SKIPPED : 'SKIPPED',
    ERROR   : 'ERROR',
  };

  // ── REMARKS ───────────────────────────────────────────────────────
  const REMARK = {
    DONE              : 'Done',
    NSD_ONLY          : 'NSD Updated',
    ALREADY_SOLD      : 'Already Sold',
    ALREADY_REVAL     : 'Already Revalidated',
    ALREADY_BOTH      : 'Already Revalidated and Sold',
    ALREADY_UNCHECKED : 'Already Unchecked',
    ALREADY_LOC       : 'Already at target location',
    OWH               : 'OWH',
    TO_CHECK          : 'To Check',
    NOT_FOUND         : 'Not Found',
    SKIPPED           : 'Skipped',
    NETWORK_ERROR     : 'Network Error',
    TIMED_OUT         : 'Time Out',
    CB_NOT_FOUND      : 'Checkbox not found',
    DUPLICATE         : 'Duplicate',
    ATTRS_MISSING     : 'One or more attributes not found',
    PARTIAL           : 'Done with exception',
    DRY_SOLD          : 'Dry Run — Currently Sold',
    DRY_REVAL         : 'Dry Run — Currently Revalidated',
    DRY_BOTH          : 'Dry Run — Currently Sold & Revalidated',
    DRY_PENDING       : 'Dry Run — Would Update',
  };

  const remarkToStatus = r => {
    if (r === REMARK.DONE || r === REMARK.NSD_ONLY || r.startsWith('Dry Run')) return STATUS.DONE;
    if (r === REMARK.PARTIAL) return STATUS.PARTIAL;
    if ([REMARK.ALREADY_SOLD, REMARK.ALREADY_REVAL, REMARK.ALREADY_BOTH,
         REMARK.ALREADY_UNCHECKED, REMARK.ALREADY_LOC, REMARK.OWH,
         REMARK.NOT_FOUND, REMARK.SKIPPED, REMARK.DUPLICATE,
         REMARK.ATTRS_MISSING].includes(r)) return STATUS.SKIPPED;
    return STATUS.ERROR;
  };

  // ── SPEED CALIBRATION ─────────────────────────────────────────────
  function updateCalibration(loadMs) {
    loadTimings.push(loadMs);
    if (loadTimings.length > CALIB_WINDOW) loadTimings.shift();
    const avg = loadTimings.reduce((a,b)=>a+b,0) / loadTimings.length;
    betweenWait = Math.max(CFG.minWait, Math.min(CFG.maxWait, Math.round(avg * 0.4)));
    const el = document.getElementById('__sl_calib_lbl');
    if (el) el.textContent = betweenWait + 'ms';
  }

  // ── SESSION HEALTH ────────────────────────────────────────────────
  function updateHealth(status) {
    healthWindow.push(status);
    if (healthWindow.length > 10) healthWindow.shift();
    if (healthWindow.length < 5) return; // need at least 5 before judging
    const errCount = healthWindow.filter(s => s === STATUS.ERROR).length;
    const errPct   = (errCount / healthWindow.length) * 100;
    if (errPct >= CFG.healthThreshold && !shouldStop) {
      isPaused = true;
      showHealthWarning(errPct, errCount, healthWindow.length);
    }
  }

  function showHealthWarning(pct, errCount, total) {
    const existing = document.getElementById('__sl_health_banner');
    if (existing) return;
    const banner = document.createElement('div');
    banner.id = '__sl_health_banner';
    banner.style.cssText = `
      position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);
      z-index:999999;background:#fff;border-radius:14px;
      box-shadow:0 20px 60px rgba(0,0,0,0.2),0 0 0 1px rgba(0,0,0,0.06);
      padding:22px 24px;width:300px;font-family:-apple-system,sans-serif;
    `;
    banner.innerHTML = `
      <div style="font-size:24px;margin-bottom:8px;">⚠️</div>
      <div style="font-weight:800;font-size:14px;color:#1e293b;margin-bottom:6px;">
        High Error Rate Detected
      </div>
      <div style="font-size:12px;color:#64748b;line-height:1.6;margin-bottom:14px;">
        ${errCount} of last ${total} stencils failed (${Math.round(pct)}%).
        Something may be wrong server-side. The run has been paused.
      </div>
      <div style="display:flex;flex-direction:column;gap:7px;">
        <button id="__sl_health_continue"
          style="background:linear-gradient(135deg,#16a34a,#059669);color:#fff;border:none;
                 padding:9px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12px;">
          ▶ Continue Anyway
        </button>
        <button id="__sl_health_stop"
          style="background:#fef2f2;color:#dc2626;border:1px solid #fecaca;
                 padding:9px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12px;">
          ⏹ Stop and Download
        </button>
        <div style="font-size:10px;color:#94a3b8;text-align:center;">
          Adjust "Max wait for page load" in settings if pages are loading slowly
        </div>
      </div>
    `;
    document.body.appendChild(banner);
    document.getElementById('__sl_health_continue').addEventListener('click', () => {
      isPaused = false; banner.remove();
      const btn = document.getElementById('__sl_pause');
      if (btn) { btn.textContent='⏸ Pause'; btn.style.background='linear-gradient(135deg,#f59e0b,#d97706)'; }
      ui.setStatus('▶ Resumed after health check.');
    });
    document.getElementById('__sl_health_stop').addEventListener('click', () => {
      shouldStop = true; banner.remove();
      downloadExcel(); ui.setStatus('⏹ Stopped by health guard.');
    });
  }

  // ── HARD LIMIT TIMER per stencil ──────────────────────────────────
  function startHardLimit() {
    clearHardLimit();
    return new Promise(res => {
      stencilHardLimitTimer = setTimeout(() => res('timeout'), CFG.stencilHardLimit);
    });
  }
  function clearHardLimit() {
    if (stencilHardLimitTimer) { clearTimeout(stencilHardLimitTimer); stencilHardLimitTimer=null; }
  }

  // ── CHECKPOINT ────────────────────────────────────────────────────
  function saveCheckpoint(index, stencilList, mode, customText, nsdVals, locMode) {
    try {
      localStorage.setItem(CHECKPOINT_KEY, JSON.stringify({
        index, stencilList, mode, customText, nsdVals, locMode,
        log, counts, stencilStatusMap, timestamp: Date.now()
      }));
    } catch(e) {}
  }
  function loadCheckpoint() {
    try {
      const raw = localStorage.getItem(CHECKPOINT_KEY);
      if (!raw) return null;
      const cp = JSON.parse(raw);
      if (Date.now() - cp.timestamp > 86400000) { clearCheckpoint(); return null; }
      return cp;
    } catch(e) { return null; }
  }
  function clearCheckpoint() {
    try { localStorage.removeItem(CHECKPOINT_KEY); } catch(e) {}
  }

  // Auto-download on refresh
  window.addEventListener('beforeunload', () => {
    if (log.length && isRunning) {
      try { downloadExcel(true); } catch(e) {}
      saveCheckpoint(
        allStencils.findIndex(s => stencilStatusMap[s]?.status==='ACTIVE'),
        allStencils, '', '', [], ''
      );
    }
  });

  // ── PER-STENCIL TIMER ─────────────────────────────────────────────
  function startStencilTimer() {
    stopStencilTimer();
    stencilStartTime = Date.now();
    updateTimerEls('0.0s');
    stencilTimerInterval = setInterval(() => {
      updateTimerEls(((Date.now()-stencilStartTime)/1000).toFixed(1)+'s');
    }, 100);
  }
  function updateTimerEls(t) {
    ['__sl_stimer','__sl_mini_timer'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.style.display='inline-block'; el.textContent=t; }
    });
  }
  function stopStencilTimer() {
    if (stencilTimerInterval) { clearInterval(stencilTimerInterval); stencilTimerInterval=null; }
    const elapsed = ((Date.now()-stencilStartTime)/1000).toFixed(1);
    updateTimerEls(elapsed+'s');
    return elapsed;
  }
  function hideStencilTimer() {
    ['__sl_stimer','__sl_mini_timer'].forEach(id => {
      const el = document.getElementById(id); if (el) el.style.display='none';
    });
  }

  // ── EXCEL EXPORT ──────────────────────────────────────────────────
  function downloadExcel(emergency=false) {
    if (!log.length) return;
    const doExport = () => {
      const XLSX = window.XLSX;
      const wb   = XLSX.utils.book_new();
      const rows = [['Stencil No.','Status','Remark','Detail','Time (s)','Timestamp']];
      log.forEach(e => rows.push([e.stencil, e.status, e.remark, e.detail||'', e.elapsed, e.time]));
      const ws  = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{wch:18},{wch:12},{wch:22},{wch:40},{wch:10},{wch:14}];
      const fillMap = {
        DONE   :'D1FAE5', PARTIAL:'DBEAFE', SKIPPED:'FEF9C3', ERROR:'FEE2E2'
      };
      const fontMap = {
        DONE:'16A34A', PARTIAL:'2563EB', SKIPPED:'92400E', ERROR:'991B1B'
      };
      rows.slice(1).forEach((r,i) => {
        const row  = i+2;
        const fill = { fgColor:{ rgb: fillMap[r[1]] || 'F8FAFC' } };
        const font = { name:'Calibri', sz:11, color:{ rgb: fontMap[r[1]]||'334155' } };
        ['A','B','C','D','E','F'].forEach(col => {
          const cell = ws[`${col}${row}`];
          if (cell) cell.s = { fill, font };
        });
      });
      ['A','B','C','D','E','F'].forEach(col => {
        const cell = ws[`${col}1`];
        if (cell) cell.s = {
          fill:{ fgColor:{ rgb:'16A34A' } },
          font:{ name:'Calibri',sz:11,bold:true,color:{ rgb:'FFFFFF' } }
        };
      });
      XLSX.utils.book_append_sheet(wb, ws, 'Log');
      XLSX.writeFile(wb, `stencil_log_${new Date().toISOString().slice(0,10)}_${
        new Date().toLocaleTimeString().replace(/[:\s]/g,'-')}.xlsx`);
    };
    if (window.XLSX) { doExport(); return; }
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = doExport;
    document.head.appendChild(s);
  }

  // ── LOGGING ───────────────────────────────────────────────────────
  // detail = structured string describing what happened per action
  function addLog(stencil, remark, elapsed='0', detail='') {
    const status = remarkToStatus(remark);
    const entry  = { time:new Date().toLocaleTimeString(), stencil, remark, status, elapsed, detail };
    const idx    = log.findIndex(e => e.stencil===stencil);
    if (idx>=0) {
      const old = log[idx];
      counts[old.status==='DONE'?'done':old.status==='PARTIAL'?'partial':old.status==='SKIPPED'?'skipped':'error']--;
      log[idx] = entry;
    } else {
      log.push(entry);
    }
    stencilStatusMap[stencil] = { status, remark, elapsed, detail };
    const col = {DONE:'color:#16a34a',PARTIAL:'color:#2563eb',SKIPPED:'color:#d97706',ERROR:'color:#dc2626'}[status];
    console.log(`%c[${entry.time}] ${stencil} (${elapsed}s) [${status}] → ${remark}${detail?' | '+detail:''}`, col);
    counts[status==='DONE'?'done':status==='PARTIAL'?'partial':status==='SKIPPED'?'skipped':'error']++;
    updateHealth(status);
    ui.counts(); renderLog(); renderTracker();
  }

  // ── REACT HELPERS ─────────────────────────────────────────────────
  function reactSet(input, val) {
    const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    s.call(input, val);
    input.dispatchEvent(new Event('input',  {bubbles:true}));
    input.dispatchEvent(new Event('change', {bubbles:true}));
  }
  function setCheckbox(cb, target) {
    if (!cb || cb.disabled) return false;
    if (cb.checked===target) return true;
    cb.click();
    cb.dispatchEvent(new Event('change',{bubbles:true}));
    return true;
  }

  async function reactSelectOption(labelEl, optionText) {
    const ctrl = labelEl.querySelector('[class*="-control"]');
    if (!ctrl) throw new Error('React select control not found');
    ctrl.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0}));
    await wait(350);
    await new Promise((res,rej) => {
      if (document.querySelector('[class*="-menu"]')) return res();
      const o = new MutationObserver(() => {
        if (document.querySelector('[class*="-menu"]')) { o.disconnect(); res(); }
      });
      o.observe(document.body,{childList:true,subtree:true});
      setTimeout(()=>{ o.disconnect(); rej(new Error('Menu did not open')); }, 5000);
    });
    await wait(200);
    const match = [...document.querySelectorAll('[class*="-option"]')]
      .find(o => o.textContent.trim()===optionText);
    if (!match) throw new Error(`Option "${optionText}" not found`);
    match.click();
    await wait(300);
  }

  async function reactSelectFirst(labelEl) {
    const ctrl = labelEl.querySelector('[class*="-control"]');
    if (!ctrl) throw new Error('React select control not found');
    ctrl.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0}));
    await wait(350);
    await new Promise((res,rej) => {
      if (document.querySelector('[class*="-menu"]')) return res();
      const o = new MutationObserver(() => {
        if (document.querySelector('[class*="-menu"]')) { o.disconnect(); res(); }
      });
      o.observe(document.body,{childList:true,subtree:true});
      setTimeout(()=>{ o.disconnect(); rej(new Error('Menu did not open')); }, 5000);
    });
    await wait(200);
    const opts = [...document.querySelectorAll('[class*="-option"]')];
    if (!opts.length) throw new Error('No options found');
    opts[0].click();
    await wait(300);
  }

  // ── PAGE / POPUP HELPERS ──────────────────────────────────────────
  function getPageFingerprint() {
    const h = document.querySelector('.stencil-history');
    return h ? h.innerText.trim().slice(0,200) : null;
  }

  const getPopup = () =>
    [...document.querySelectorAll('.bg-green-500')]
      .find(el => el.textContent.includes('Update Stencil'))
      ?.closest('.fixed') || null;

  async function closePopupViaX() {
    const p = getPopup(); if (!p) return;
    p.querySelector('.bg-green-500 button')?.click();
    await wait(250);
  }

  // Observer-based popup close with watchdog
  async function waitForPopupClose() {
    if (!getPopup()) return true;
    return new Promise(res => {
      const watchdog = setTimeout(() => { o.disconnect(); res(false); }, CFG.popupWatchdog);
      const o = new MutationObserver(() => {
        if (!getPopup()) { clearTimeout(watchdog); o.disconnect(); res(true); }
      });
      o.observe(document.body,{childList:true,subtree:true});
    });
  }

  function getPopupSaveError() {
    const popup = getPopup(); if (!popup) return null;
    const redPs = [...popup.querySelectorAll('p.text-red-500, p[class*="text-red"]')];
    if (redPs.some(p=>p.textContent.trim()==='*Required'))          return 'scrap_required';
    if (redPs.some(p=>p.textContent.match(/\*Enter a valid number/))) return 'nsd_invalid';
    return null;
  }

  function findCheckboxByLabel(popup, text) {
    return [...popup.querySelectorAll('label')]
      .find(l=>l.textContent.trim().toLowerCase().includes(text.toLowerCase()))
      ?.querySelector('input[type="checkbox"]') || null;
  }

  async function handleScrapRequired(popup) {
    if (!scrapAutoOn) return false;
    const sl = [...popup.querySelectorAll('label')]
      .find(l=>l.textContent.includes('Select Scrap Reason'));
    if (!sl) return false;
    try { await reactSelectFirst(sl); return true; }
    catch(e) { console.warn('Scrap auto-select failed:', e.message); return false; }
  }

  async function setTyreLocation(popup, locationValue) {
    const locLabel = [...popup.querySelectorAll('label')]
      .find(l=>l.textContent.includes('Tyre Location'));
    if (!locLabel) throw new Error('Tyre Location label not found');
    const current = locLabel.querySelector('[class*="singleValue"]')?.textContent?.trim()||'';
    if (current===locationValue) return 'already';
    await reactSelectOption(locLabel, locationValue);
    return 'changed';
  }

  // ── PAGE STATE ────────────────────────────────────────────────────
  function isNetworkError() {
    return !![...document.querySelectorAll('*')]
      .filter(el=>el.childElementCount===0)
      .find(el=>el.textContent.trim()==='Network Error');
  }

  function getCurrentLoc() {
    const li = [...document.querySelectorAll('.stencil-history li')]
      .find(l=>l.querySelector('h3')?.textContent.includes('Current Tyre Loc'));
    return li?.querySelector('span')?.textContent.trim()||'';
  }

  function isPageSold() {
    return !![...document.querySelectorAll('.stencil-history .text-red-500')]
      .find(el=>el.textContent.includes('Sold'));
  }

  const isNotFound = (prevFP) => {
    const el = document.querySelector('.text-center.justify-center');
    if (!el || !el.textContent.includes('No Stencil Found')) return false;
    if (prevFP===undefined) return true;
    const curFP = getPageFingerprint();
    return curFP===null || curFP!==prevFP;
  };

  function customTextFoundOnPage(text) {
    if (!text) return true;
    const histEl = document.querySelector('.stencil-history');
    if (!histEl) return true;
    let pageText = '';
    histEl.querySelectorAll('li').forEach(li => {
      const h3=li.querySelector('h3'), span=li.querySelector('span');
      if (h3&&span) pageText += h3.textContent.trim().replace(/:$/,'')+':'+span.textContent.trim()+' ';
    });
    pageText += histEl.textContent;
    const raw = pageText.toLowerCase().replace(/\s+/g,' ');
    const orGroups = text.split('|').map(g=>g.trim()).filter(Boolean);
    return orGroups.some(group => {
      const andTerms = group.split(',').map(t=>t.trim().toLowerCase()).filter(Boolean);
      return andTerms.every(term=>raw.includes(term));
    });
  }

  function validateNSDVals(nsdVals) {
    return nsdVals.map((v,i)=>({v:v.trim(),i:i+1}))
      .filter(x=>x.v!==''&&(isNaN(parseFloat(x.v))||!/^\d*\.?\d+$/.test(x.v)));
  }

  function applyNSDValues(popup, nsdVals) {
    ['G1','G2','G3','G4'].forEach((name,i)=>{
      const val=(nsdVals[i]||'').trim(); if (!val) return;
      const input=popup.querySelector(`input[name="${name}"]`);
      if (input) reactSet(input,val);
    });
  }

  // ── KEEPALIVE ─────────────────────────────────────────────────────
  function startKeepalive() {
    stopKeepalive();
    keepaliveTimer = setInterval(()=>void document.title, KEEPALIVE_INTERVAL);
  }
  function stopKeepalive() {
    if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer=null; }
  }

  // ── SEARCH ────────────────────────────────────────────────────────
  async function attemptSearch(stencilNo) {
      const input = document.querySelector('input[placeholder="Search Here"]');
      if (!input) throw new Error('Search input not found');

      // Clear, type, fire Enter
      input.focus();
      reactSet(input, '');
      await wait(200);
      reactSet(input, stencilNo);
      await wait(CFG.searchDebounce);

      ['keydown','keypress','keyup'].forEach(t =>
          input.dispatchEvent(new KeyboardEvent(t,{
              key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true
          }))
      );
      const form = input.closest('form');
      if (form) form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));

      // 2 second grace period for page to start responding
      await wait(2000);

      const POLL_PHRASE = 'Enroll Customer';

      return new Promise((resolve, reject) => {
          const deadline = Date.now() + CFG.searchTimeout;

          // Core check function — called by BOTH observer and interval
          function check() {
              if (isNetworkError()) {
                  cleanup(); resolve('networkerror'); return;
              }
              const text = document.body.innerText || '';
              if (text.includes('No Stencil Found')) {
                  cleanup(); resolve('notfound'); return;
              }
              if (text.includes(POLL_PHRASE)) {
                  cleanup();
                  updateCalibration(Date.now() - startTime);
                  resolve('loaded'); return;
              }
              if (Date.now() >= deadline) {
                  cleanup(); reject(new Error('Page did not respond within timeout')); return;
              }
          }

          const startTime = Date.now();

          // Observer fires instantly on any DOM change
          const observer = new MutationObserver(check);
          observer.observe(document.body, { childList:true, subtree:true, characterData:true });

          // Polling fallback every 1s in case observer misses anything
          const interval = setInterval(check, 1000);

          // Hard deadline safety net
          const timeout = setTimeout(() => {
              cleanup(); reject(new Error('Page did not respond within timeout'));
          }, CFG.searchTimeout);

          function cleanup() {
              observer.disconnect();
              clearInterval(interval);
              clearTimeout(timeout);
          }

          // Run once immediately after 2s grace
          check();
      });
  }

  async function searchStencil(stencilNo) {
    for (let attempt=1; attempt<=MAX_SEARCH_RETRIES; attempt++) {
      try {
        const r = await attemptSearch(stencilNo);
        if (attempt>1) console.log(`%c  ✔ Attempt ${attempt} OK`,'color:#16a34a');
        return r;
      } catch(e) {
        console.warn(`  ↩ [${stencilNo}] ${attempt}/${MAX_SEARCH_RETRIES}: ${e.message}`);
        if (attempt>=MAX_SEARCH_RETRIES) throw e;
        ui.setStatus(`[${stencilNo}] Retrying (${attempt}/${MAX_SEARCH_RETRIES})...`);
        await wait(2000*attempt);
      }
    }
  }

  // ── PROCESS ONE STENCIL ───────────────────────────────────────────
  async function processStencil(stencilNo, mode, customText, nsdVals, locMode) {
    startStencilTimer();
    stencilStatusMap[stencilNo] = {status:'ACTIVE',remark:'...'};
    renderTracker();
    scrollToActiveChip(stencilNo);

    // Hard limit race — if stencil takes longer than CFG.stencilHardLimit total, force skip
    let hardLimitFired = false;
    const hardLimitPromise = new Promise(res => {
      stencilHardLimitTimer = setTimeout(()=>{ hardLimitFired=true; res(); }, CFG.stencilHardLimit);
    });

    const result = await Promise.race([
      _processStencilInner(stencilNo, mode, customText, nsdVals, locMode),
      hardLimitPromise.then(()=>'hardlimit')
    ]);
    clearHardLimit();

    if (result==='hardlimit' || hardLimitFired) {
      stopStencilTimer();
      const elapsed = ((Date.now()-stencilStartTime)/1000).toFixed(1);
      await closePopupViaX();
      addLog(stencilNo, REMARK.TIMED_OUT, elapsed,
        `Hard limit reached after ${(CFG.stencilHardLimit/1000).toFixed(0)}s`);
      return 'error';
    }
    return result;
  }

  async function _processStencilInner(stencilNo, mode, customText, nsdVals, locMode) {

    // detail builder — accumulates what happened across all actions
    const detailParts = [];

    const setPhase = phase => {
      ui.setPhase(phase);
      ui.setStatus(`[${stencilNo}] ${phase}`);
    };

    const finish = (remark, extraDetail='') => {
      clearHardLimit();
      const elapsed  = stopStencilTimer();
      const fullDetail = [...detailParts, ...(extraDetail?[extraDetail]:[])].join(' | ');
      addLog(stencilNo, remark, elapsed, fullDetail);
      return remarkToStatus(remark)===STATUS.DONE?'done'
           : remarkToStatus(remark)===STATUS.PARTIAL?'partial'
           : remarkToStatus(remark)===STATUS.SKIPPED?'skipped':'error';
    };

    setPhase('Searching...');
    let state;
    try { state = await searchStencil(stencilNo); }
    catch(e) { return finish(REMARK.TIMED_OUT, `Search failed: ${e.message}`); }

    if (state==='networkerror') {
      consecutiveNetworkErrors++;
      if (consecutiveNetworkErrors>=MAX_CONSECUTIVE_NET_ERRS) { shouldStop=true; }
      return finish(REMARK.NETWORK_ERROR, `Consecutive errors: ${consecutiveNetworkErrors}`);
    }
    if (state==='notfound') return finish(REMARK.NOT_FOUND, 'No Stencil Found on page');
    consecutiveNetworkErrors=0;

    // OWH check (unless skip-location-check is on)
    if (!skipLocCheckOn && getCurrentLoc()==='OWH')
      return finish(REMARK.OWH, 'Current Tyre Loc = OWH — blocked');

    if (!customTextFoundOnPage(customText))
      return finish(REMARK.SKIPPED, `Text filter not matched: "${customText}"`);

    if (actionOn && mode==='sold' && isPageSold())
      return finish(REMARK.ALREADY_SOLD, 'Already marked Sold on page');

    setPhase('Opening editor...');
    const editBtn = document.querySelector('.stencil-history button.bg-green-500');
    if (!editBtn) return finish(REMARK.TO_CHECK, 'Edit button not found on page');
    editBtn.click();

    try {
      await new Promise((res,rej)=>{
        if (getPopup()) return res();
        const t = setTimeout(()=>rej(new Error('Popup open timeout')), CFG.popupOpenTimeout);
        const o = new MutationObserver(()=>{ if(getPopup()){clearTimeout(t);o.disconnect();res();} });
        o.observe(document.body,{childList:true,subtree:true});
      });
    } catch(e) { return finish(REMARK.TO_CHECK, `Popup did not open: ${e.message}`); }

    await wait(200);
    const popup = getPopup();
    if (!popup) return finish(REMARK.TO_CHECK, 'Popup vanished after opening');

    // ── Per-action tracking for Strict/Flexible logic ─────────────
    // Each action resolves to: 'done' | 'already' | 'skipped:{reason}' | 'failed:{reason}'
    const actionResults = {};
    let anythingChanged = false;

    // ── ACTION MODE ──────────────────────────────────────────────
    if (actionOn) {
      const soldCb  = findCheckboxByLabel(popup,'Sold');
      const revalCb = findCheckboxByLabel(popup,'revalidat');
      const needsReval = ['reval','both','unreval','unboth'].includes(mode);
      const needsSold  = ['sold','both','unsold','unboth'].includes(mode);

      if (isDryRun) {
        await closePopupViaX();
        const sc = soldCb?.checked??false, rc = revalCb?.checked??false;
        let dr = REMARK.DRY_PENDING;
        if (sc&&rc) dr=REMARK.DRY_BOTH; else if (sc) dr=REMARK.DRY_SOLD; else if (rc) dr=REMARK.DRY_REVAL;
        return finish(dr, `Sold:${sc} Reval:${rc}`);
      }

      // Evaluate Sold checkbox
      if (needsSold) {
        if (!soldCb) {
          actionResults.sold = 'failed:Sold checkbox not found';
        } else if (soldCb.disabled) {
          actionResults.sold = 'skipped:Sold checkbox disabled (OWH restriction)';
        } else {
          const soldChecked = soldCb.checked;
          const wantSold    = ['sold','both'].includes(mode);
          const wantUnsold  = ['unsold','unboth'].includes(mode);
          if ((wantSold&&soldChecked)||(wantUnsold&&!soldChecked)) {
            actionResults.sold = 'already';
          } else {
            setCheckbox(soldCb, wantSold||!wantUnsold);
            actionResults.sold = wantSold ? 'done:Sold ✓' : 'done:Un-Sold ✓';
            anythingChanged = true;
          }
        }
      }

      // Evaluate Reval checkbox
      if (needsReval) {
        if (!revalCb) {
          actionResults.reval = 'failed:Reval checkbox not found';
        } else if (revalCb.disabled) {
          actionResults.reval = 'skipped:Reval checkbox disabled (OWH restriction)';
        } else {
          const revalChecked = revalCb.checked;
          const wantReval    = ['reval','both'].includes(mode);
          const wantUnreval  = ['unreval','unboth'].includes(mode);
          if ((wantReval&&revalChecked)||(wantUnreval&&!revalChecked)) {
            actionResults.reval = 'already';
          } else {
            setCheckbox(revalCb, wantReval||!wantUnreval);
            actionResults.reval = wantReval ? 'done:Reval ✓' : 'done:Un-Reval ✓';
            anythingChanged = true;
          }
        }
      }

      await wait(200);

      // Strict/Flexible decision for action mode
      const hasFailed  = Object.values(actionResults).some(v=>v.startsWith('failed'));
      const hasSkipped = Object.values(actionResults).some(v=>v.startsWith('skipped'));
      const hasDone    = Object.values(actionResults).some(v=>v.startsWith('done'));
      const hasAlready = Object.values(actionResults).every(v=>v==='already');

      if (hasAlready && !locOn && !nsdOn) {
        await closePopupViaX();
        const sk = mode==='sold'?REMARK.ALREADY_SOLD:mode==='reval'?REMARK.ALREADY_REVAL:
                   mode==='both'?REMARK.ALREADY_BOTH:REMARK.ALREADY_UNCHECKED;
        return finish(sk, 'No changes needed');
      }

      if (executionMode==='strict' && (hasFailed||hasSkipped) && !hasAlready) {
        await closePopupViaX();
        const reasons = Object.entries(actionResults)
          .filter(([,v])=>!v.startsWith('done')&&v!=='already')
          .map(([k,v])=>`${k}: ${v.replace(/^[^:]+:/,'')}`)
          .join('; ');
        return finish(REMARK.ATTRS_MISSING,
          `Strict mode — not all attributes succeeded. ${reasons}`);
      }

      // Build detail string from action results
      Object.entries(actionResults).forEach(([k,v]) => {
        if (v.startsWith('done'))    detailParts.push(v.replace('done:',''));
        else if (v.startsWith('skipped'))  detailParts.push(`${k} skipped (${v.replace('skipped:','')})`);
        else if (v.startsWith('failed'))   detailParts.push(`${k} ✗ (${v.replace('failed:','')})`);
        else if (v==='already')            detailParts.push(`${k}: already set`);
      });
    }

    // ── TYRE LOCATION MODE ───────────────────────────────────────
    if (locOn && locMode) {
      setPhase(`Setting location → ${locMode}...`);
      try {
        const result = await setTyreLocation(popup, locMode);
        if (result==='changed') {
          actionResults.location = 'done';
          detailParts.push(`Location=${locMode} ✓`);
          anythingChanged = true;
        } else if (result==='already') {
          actionResults.location = 'already';
          detailParts.push(`Location already ${locMode}`);
          if (!anythingChanged && !nsdOn && executionMode==='strict') {
            await closePopupViaX();
            return finish(REMARK.ALREADY_LOC, `Already at ${locMode}`);
          }
        }
      } catch(e) {
        actionResults.location = `failed:${e.message}`;
        detailParts.push(`Location ✗ (${e.message})`);
        if (executionMode==='strict') {
          await closePopupViaX();
          return finish(REMARK.ATTRS_MISSING,
            `Strict mode — location change failed: ${e.message}`);
        }
      }
      await wait(200);
    }

    // ── NSD MODE ─────────────────────────────────────────────────
    if (nsdOn) {
      setPhase('Updating NSDs...');
      const filled = nsdVals.filter(v=>v.trim());
      applyNSDValues(popup, nsdVals);
      filled.forEach((v,i) => {
        const label = ['G1','G2','G3','G4'][nsdVals.findIndex((vv,ii)=>vv===v&&ii>=i)];
        if (v.trim()) detailParts.push(`NSD ${label}=${v.trim()}`);
      });
      anythingChanged = true;
      await wait(150);
    }

    // Nothing to do at all
    if (!anythingChanged) {
      await closePopupViaX();
      return finish(REMARK.ALREADY_UNCHECKED, 'No changes required');
    }

    // ── SAVE ─────────────────────────────────────────────────────
    setPhase('Saving...');
    const saveBtn = [...(getPopup()?.querySelectorAll('button')||[])]
      .find(b=>b.textContent.trim()==='Save Changes');
    if (!saveBtn) { await closePopupViaX(); return finish(REMARK.TO_CHECK,'Save button not found'); }
    saveBtn.click();

    const closed = await waitForPopupClose();

    if (isNetworkError()) {
      await closePopupViaX();
      consecutiveNetworkErrors++;
      if (consecutiveNetworkErrors>=MAX_CONSECUTIVE_NET_ERRS) shouldStop=true;
      return finish(REMARK.NETWORK_ERROR, 'Network error after save');
    }
    consecutiveNetworkErrors=0;

    if (closed) {
      // Determine if partial or full success
      const hasFailed  = Object.values(actionResults).some(v=>v.startsWith('failed'));
      const hasSkipped = Object.values(actionResults).some(v=>v.startsWith('skipped'));
      if ((hasFailed||hasSkipped) && executionMode==='flexible')
        return finish(REMARK.PARTIAL);
      return finish(REMARK.DONE);
    }

    const saveErr = getPopupSaveError();

    if (saveErr==='scrap_required') {
      const cp = getPopup();
      if (cp&&scrapAutoOn) {
        const sel = await handleScrapRequired(cp);
        if (sel) {
          setPhase('Scrap reason set, saving again...');
          const sb2 = [...(getPopup()?.querySelectorAll('button')||[])].find(b=>b.textContent.trim()==='Save Changes');
          if (sb2) {
            sb2.click();
            const c2 = await waitForPopupClose();
            if (c2||!getPopup()) {
              const hasFailed  = Object.values(actionResults).some(v=>v.startsWith('failed'));
              const hasSkipped = Object.values(actionResults).some(v=>v.startsWith('skipped'));
              detailParts.push('Scrap reason auto-selected');
              if ((hasFailed||hasSkipped)&&executionMode==='flexible') return finish(REMARK.PARTIAL);
              return finish(REMARK.DONE);
            }
            if (getPopupSaveError()) { await closePopupViaX(); return finish(REMARK.TO_CHECK,'Save error after scrap select'); }
            await wait(2000);
            if (!getPopup()) return finish(REMARK.DONE);
          }
        }
      }
      await closePopupViaX();
      return finish(REMARK.TO_CHECK,'Scrap Reason required — auto-select OFF or failed');
    }

    if (saveErr==='nsd_invalid') {
      await closePopupViaX();
      return finish(REMARK.TO_CHECK,'Invalid NSD value — check format');
    }

    // Slow SRP save
    setPhase('Waiting for save confirmation...');
    await wait(2000);
    if (!getPopup()) {
      const hasFailed  = Object.values(actionResults).some(v=>v.startsWith('failed'));
      const hasSkipped = Object.values(actionResults).some(v=>v.startsWith('skipped'));
      if ((hasFailed||hasSkipped)&&executionMode==='flexible') return finish(REMARK.PARTIAL);
      return finish(REMARK.DONE);
    }

    await closePopupViaX();
    return finish(REMARK.TO_CHECK,'Popup did not close after all save attempts');
  }

  // ── AUTO-SCROLL TRACKER ───────────────────────────────────────────
  function scrollToActiveChip(stencilNo) {
    setTimeout(()=>{
      const tracker = document.getElementById('__sl_tracker');
      if (!tracker) return;
      const chips = tracker.querySelectorAll('.__sl_chip');
      const idx   = allStencils.indexOf(stencilNo);
      if (idx>=0&&chips[idx]) chips[idx].scrollIntoView({behavior:'smooth',block:'nearest'});
    }, 60);
  }

  // ── STYLES ────────────────────────────────────────────────────────
  document.getElementById('__sl_styles')?.remove();
  const styleEl = document.createElement('style');
  styleEl.id = '__sl_styles';
  styleEl.textContent = `
    @keyframes __sl_pulse { 0%,100%{opacity:1} 50%{opacity:0.5} }
    @keyframes __sl_slidein { from{opacity:0;transform:translateY(-8px)} to{opacity:1;transform:translateY(0)} }
    @keyframes __sl_progress { 0%{background-position:200% center} 100%{background-position:-200% center} }
    @keyframes __sl_fadeup { from{opacity:0;transform:translateY(4px)} to{opacity:1;transform:translateY(0)} }

    #__sold_panel { --g:#16a34a;--gl:#f0fdf4;--gm:#bbf7d0;
      --a:#d97706;--r:#dc2626;--b:#2563eb;--bl:#dbeafe;--bm:#93c5fd;
      --p:#7c3aed;--pl:#f5f3ff;--pm:#c4b5fd;
      --s50:#f8fafc;--s100:#f1f5f9;--s200:#e2e8f0;--s300:#cbd5e1;
      --s400:#94a3b8;--s500:#64748b;--s700:#334155;--s800:#1e293b; }
    #__sold_panel * { box-sizing:border-box; }
    #__sold_panel ::-webkit-scrollbar { width:3px; }
    #__sold_panel ::-webkit-scrollbar-track { background:var(--s100); }
    #__sold_panel ::-webkit-scrollbar-thumb { background:var(--s300);border-radius:4px; }

    .__sl_pill {
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      padding:7px 3px;border-radius:8px;border:1.5px solid var(--s200);background:var(--s50);
      font-size:10px;font-weight:600;cursor:pointer;color:var(--s400);
      transition:all 0.15s;text-align:center;line-height:1.3;user-select:none;
    }
    .__sl_pill:hover { border-color:var(--g);color:var(--g);background:var(--gl); }
    .__sl_pill.pc { border-color:var(--g);background:var(--gl);color:var(--g);box-shadow:0 1px 6px rgba(22,163,74,0.12); }
    .__sl_pill.pu { border-color:var(--a);background:#fffbeb;color:var(--a); }
    .__sl_pill .pe { font-size:12px;margin-bottom:2px; }

    .__sl_loc-pill { padding:5px 9px;border-radius:7px;border:1.5px solid var(--s200);
      background:var(--s50);font-size:10px;font-weight:700;cursor:pointer;color:var(--s500);
      transition:all 0.15s;user-select:none;font-family:monospace; }
    .__sl_loc-pill:hover { border-color:var(--g);color:var(--g);background:var(--gl); }
    .__sl_loc-pill.lp-on { border-color:var(--g);background:var(--gl);color:var(--g); }

    .__sl_field { width:100%;padding:8px 11px;background:#fff;border:1.5px solid var(--s200);
      color:var(--s800);border-radius:8px;font-size:11px;outline:none;
      transition:border-color 0.15s,box-shadow 0.15s; }
    .__sl_field:focus { border-color:var(--g);box-shadow:0 0 0 3px rgba(22,163,74,0.1); }
    .__sl_field::placeholder { color:var(--s300); }
    .__sl_field:disabled { background:var(--s50);color:var(--s300);cursor:not-allowed; }
    .__sl_field.inv { border-color:var(--r);box-shadow:0 0 0 3px rgba(220,38,38,0.08); }

    .__sl_btn { border:none;cursor:pointer;font-weight:700;font-size:12px;border-radius:8px;
      padding:9px;transition:all 0.15s; }
    .__sl_btn:hover { filter:brightness(1.06);transform:translateY(-1px); }
    .__sl_btn:active { transform:translateY(0); }

    .__sl_sec { border:1.5px solid var(--s200);border-radius:10px;overflow:hidden;
      flex-shrink:0;min-height:44px;transition:border-color 0.2s; }
    .__sl_sec.s-on { border-color:var(--gm);box-shadow:0 1px 8px rgba(22,163,74,0.07); }
    .__sl_sec-hdr { display:flex;justify-content:space-between;align-items:center;
      padding:9px 12px;background:var(--s50);min-height:44px;flex-shrink:0;
      border-bottom:1px solid transparent;transition:background 0.2s,border-color 0.2s; }
    .__sl_sec.s-on .__sl_sec-hdr { background:var(--gl);border-bottom-color:var(--gm); }
    .__sl_sec-body { padding:11px 12px;background:#fff; }

    .__sl_tog { width:32px;height:18px;border-radius:99px;background:var(--s200);
      position:relative;transition:background 0.2s;cursor:pointer;flex-shrink:0; }
    .__sl_tog.t-on { background:var(--g); }
    .__sl_tog-k { width:14px;height:14px;border-radius:99px;background:#fff;position:absolute;
      top:2px;left:2px;transition:left 0.2s;box-shadow:0 1px 3px rgba(0,0,0,0.15); }
    .__sl_tog.t-on .__sl_tog-k { left:16px; }

    .__sl_chip { display:inline-block;padding:2px 7px;border-radius:4px;font-size:9px;font-weight:700;
      font-family:monospace;cursor:default;border:1px solid;transition:all 0.15s; }
    .__sl_chip-pending  { background:var(--s100);border-color:var(--s200);color:var(--s400); }
    .__sl_chip-active   { background:#fef3c7;border-color:#fbbf24;color:#92400e;animation:__sl_pulse 1s infinite; }
    .__sl_chip-done     { background:var(--gl);border-color:var(--gm);color:var(--g); }
    .__sl_chip-partial  { background:var(--bl);border-color:var(--bm);color:var(--b); }
    .__sl_chip-skipped  { background:#fffbeb;border-color:#fde68a;color:var(--a); }
    .__sl_chip-error    { background:#fef2f2;border-color:#fecaca;color:var(--r); }

    .__sl_bar-fill { background:linear-gradient(90deg,#16a34a,#22c55e,#16a34a);
      background-size:200% auto;animation:__sl_progress 2.5s linear infinite; }
    .__sl_log-row { padding:5px 10px;border-bottom:1px solid var(--s100);font-size:11px;
      cursor:default;transition:background 0.1s; }
    .__sl_log-row:hover { background:var(--s50); }
    .__sl_log-detail { font-size:9px;color:var(--s400);margin-top:2px;line-height:1.4;
      font-family:monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis; }
    .__sl_lf { padding:2px 8px;border-radius:99px;font-size:9px;font-weight:600;cursor:pointer;
      border:1px solid var(--s200);background:var(--s50);color:var(--s400);transition:all 0.15s; }
    .__sl_lf.lf-on { background:var(--gl);border-color:var(--gm);color:var(--g); }
    .__sl_lf.lf-partial { background:var(--bl);border-color:var(--bm);color:var(--b); }
    .__sl_hdr-btn { background:rgba(255,255,255,0.18);border:1px solid rgba(255,255,255,0.3);
      color:rgba(255,255,255,0.85);width:26px;height:26px;border-radius:7px;cursor:pointer;
      font-size:13px;display:flex;align-items:center;justify-content:center;transition:all 0.15s; }
    .__sl_hdr-btn:hover { background:rgba(239,68,68,0.25);color:#fff; }
    .__sl_resume { background:#fffbeb;border:1.5px solid #fde68a;border-radius:9px;
      padding:10px 12px;animation:__sl_fadeup 0.3s ease; }
    .__sl_divider { height:1px;background:var(--s100);flex-shrink:0;margin:2px 0; }
    .__sl_phase { display:inline-block;font-size:9px;font-weight:600;padding:1px 6px;
      border-radius:99px;background:var(--gl);color:var(--g);border:1px solid var(--gm);
      font-family:monospace;margin-left:4px;vertical-align:middle; }
    .__sl_range-row { display:flex;align-items:center;gap:8px;padding:4px 0; }
    .__sl_range-lbl { font-size:10px;color:var(--s500);flex:1;line-height:1.3; }
    .__sl_range-val { font-size:10px;font-weight:700;color:var(--g);width:38px;text-align:right;flex-shrink:0; }
    .__sl_range-inp { flex:1;accent-color:var(--g);cursor:pointer; }
    .__sl_exec-pill { padding:6px 12px;border-radius:8px;border:1.5px solid var(--s200);
      background:var(--s50);font-size:10px;font-weight:700;cursor:pointer;color:var(--s500);
      transition:all 0.15s;user-select:none; }
    .__sl_exec-pill:hover { border-color:var(--g);color:var(--g);background:var(--gl); }
    .__sl_exec-pill.ep-on { border-color:var(--g);background:var(--gl);color:var(--g); }
  `;
  document.head.appendChild(styleEl);

  // ── BUILD UI ──────────────────────────────────────────────────────
  document.getElementById('__sold_panel')?.remove();
  const panel = document.createElement('div');
  panel.id = '__sold_panel';
  panel.style.cssText = `
    position:fixed;top:16px;right:16px;z-index:99999;
    background:#f8fafc;border-radius:14px;
    box-shadow:0 4px 6px -1px rgba(0,0,0,0.07),0 10px 40px rgba(0,0,0,0.1),0 0 0 1px rgba(0,0,0,0.05);
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
    font-size:13px;width:340px;max-height:95vh;
    display:flex;flex-direction:column;overflow:hidden;color:#1e293b;
    animation:__sl_slidein 0.25s ease;user-select:none;
  `;

  const MODES = [
    {v:'sold',   l:'Sold',    e:'💰',un:false},
    {v:'reval',  l:'Reval',   e:'🔄',un:false},
    {v:'both',   l:'Both',    e:'✅',un:false},
    {v:'unsold', l:'Un-Sold', e:'↩', un:true },
    {v:'unreval',l:'Un-Reval',e:'↩', un:true },
    {v:'unboth', l:'Un-Both', e:'↩', un:true },
  ];
  const LOCS = ['SRP','RSU','CTR','MIS','CS1','RTD','ITM'];

  // Timing slider configs: [id, label, min, max, step, defaultVal, unit, cfgKey]
  const TIMING_SLIDERS = [
    ['ts_search',   'Max wait for page to load after search',    5, 30, 1,   8,   's',   'searchTimeout',    1000],
    ['ts_popup',    'Max wait for popup to open',                3, 15, 1,    8,   's',   'popupOpenTimeout', 1000],
    ['ts_save',     'Max wait for popup to close after saving',  3, 15, 1,    8,   's',   'postSaveTimeout',  1000],
    ['ts_debounce', 'Pause after typing before searching',     300,1500,100, 700,  'ms',  'searchDebounce',      1],
    ['ts_stencil',  'Max total time per stencil before force skip', 10, 60, 5, 25, 's',  'stencilHardLimit', 1000],
    ['ts_watchdog', 'Force-close popup if stuck this long',       5, 20, 1, 15,   's',   'popupWatchdog',    1000],
    ['ts_health',   'Error % in last 10 stencils before pausing',10, 80, 5, 40,   '%',   'healthThreshold',     1],
  ];

  panel.innerHTML = `
    <!-- HEADER -->
    <div id="__sl_hdr"
      style="background:linear-gradient(135deg,#16a34a,#059669);padding:12px 14px;flex-shrink:0;cursor:grab;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-weight:800;font-size:14px;color:#fff;">🏷️ Sold / Reval Updater</div>
          <div style="font-size:9px;color:rgba(255,255,255,0.6);margin-top:1px;">
            v10.0 · ⚡ adaptive wait: <span id="__sl_calib_lbl">800ms</span>
          </div>
        </div>
        <div style="display:flex;gap:5px;">
          <button id="__sl_min_btn" class="__sl_hdr-btn" title="Minimize">─</button>
          <button id="__sl_x_btn"   class="__sl_hdr-btn" title="Close">✕</button>
        </div>
      </div>
    </div>

    <!-- MINI BAR -->
    <div id="__sl_mini_bar"
      style="display:none;padding:8px 13px;background:#fff;border-top:1px solid #e2e8f0;flex-shrink:0;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
        <div style="display:flex;gap:8px;font-size:11px;font-weight:700;">
          <span style="color:#16a34a;">✅<span id="__sl_m_done">0</span></span>
          <span style="color:#2563eb;">◑<span id="__sl_m_partial">0</span></span>
          <span style="color:#d97706;">⏭<span id="__sl_m_skip">0</span></span>
          <span style="color:#dc2626;">❌<span id="__sl_m_err">0</span></span>
        </div>
        <span id="__sl_mini_timer"
          style="display:none;font-size:10px;font-weight:700;color:#16a34a;font-family:monospace;
                 background:#f0fdf4;padding:2px 7px;border-radius:5px;border:1px solid #bbf7d0;">0.0s</span>
        <span id="__sl_mini_phase" style="font-size:9px;color:#94a3b8;font-style:italic;flex:1;text-align:center;"></span>
        <span id="__sl_m_pct" style="font-size:11px;color:#64748b;font-weight:700;flex-shrink:0;">0%</span>
      </div>
      <div style="background:#e2e8f0;border-radius:999px;height:4px;margin-top:5px;overflow:hidden;">
        <div id="__sl_mini_bar_fill" class="__sl_bar-fill"
          style="height:100%;width:0%;border-radius:999px;transition:width 0.35s;"></div>
      </div>
      <div style="display:flex;justify-content:space-between;margin-top:3px;">
        <div id="__sl_mini_status" style="font-size:9px;color:#94a3b8;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1;">Ready</div>
        <span id="__sl_m_rem" style="font-size:9px;color:#94a3b8;flex-shrink:0;margin-left:6px;">0 left</span>
      </div>
    </div>

    <!-- BODY -->
    <div id="__sl_body"
      style="padding:12px;display:flex;flex-direction:column;gap:10px;overflow-y:auto;flex:1;">

      <!-- Resume banner -->
      <div id="__sl_resume_banner" style="display:none;" class="__sl_resume">
        <div style="font-size:11px;font-weight:700;color:#92400e;margin-bottom:4px;">⚡ Unfinished session</div>
        <div id="__sl_resume_info" style="font-size:10px;color:#b45309;margin-bottom:8px;line-height:1.5;"></div>
        <div style="display:flex;gap:6px;">
          <button id="__sl_resume_yes" class="__sl_btn"
            style="flex:1;background:#f59e0b;color:#fff;padding:6px;font-size:11px;">↩ Resume</button>
          <button id="__sl_resume_no" class="__sl_btn"
            style="flex:1;background:#f1f5f9;color:#64748b;padding:6px;font-size:11px;border:1px solid #e2e8f0;">
            ✕ Fresh Start</button>
        </div>
      </div>

      <!-- Stencil input -->
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span style="font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.8px;">
            Stencil Numbers</span>
          <span id="__sl_count"
            style="font-size:9px;background:#e2e8f0;color:#64748b;padding:2px 8px;border-radius:99px;font-weight:600;">
            0 entered</span>
        </div>
        <textarea id="__sl_input" class="__sl_field" rows="3"
          placeholder="C0171290225&#10;r0208963324&#10;N27125503824..."
          style="resize:vertical;line-height:1.6;font-family:monospace;font-size:11px;"></textarea>
        <div id="__sl_dup_warn" style="display:none;font-size:9px;color:#d97706;margin-top:3px;"></div>
      </div>

      <div class="__sl_divider"></div>

      <!-- EXECUTION MODE -->
      <div>
        <div style="font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;
                    letter-spacing:0.8px;margin-bottom:7px;">Execution Mode</div>
        <div style="display:flex;gap:6px;margin-bottom:6px;">
          <div class="__sl_exec-pill ep-on" id="__sl_exec_strict" data-mode="strict"
            style="flex:1;text-align:center;">
            🔒 Strict (AND)<br>
            <span style="font-size:9px;font-weight:400;color:#64748b;">All must succeed</span>
          </div>
          <div class="__sl_exec-pill" id="__sl_exec_flexible" data-mode="flexible"
            style="flex:1;text-align:center;">
            🔓 Flexible (OR)<br>
            <span style="font-size:9px;font-weight:400;color:#64748b;">Do what's possible</span>
          </div>
        </div>
        <div id="__sl_exec_hint"
          style="font-size:9px;color:#94a3b8;line-height:1.5;padding:6px 9px;
                 background:#f8fafc;border-radius:7px;border:1px solid #e2e8f0;">
          <b>Strict:</b> If any action fails, skip entire stencil.<br>
          <b>Flexible:</b> Save whatever succeeded, log exceptions.
        </div>
      </div>

      <div class="__sl_divider"></div>

      <!-- ACTION MODE -->
      <div class="__sl_sec s-on" id="__sl_action_box">
        <div class="__sl_sec-hdr">
          <span id="__sl_action_hl" style="font-size:11px;font-weight:700;color:#16a34a;">⚡ Action Mode</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <span id="__sl_action_lbl" style="font-size:9px;color:#16a34a;font-weight:700;">ON</span>
            <div class="__sl_tog t-on" id="__sl_action_tog"><div class="__sl_tog-k"></div></div>
          </div>
        </div>
        <div class="__sl_sec-body" id="__sl_action_body">
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px;">
            ${MODES.map((m,i)=>`
              <label style="cursor:pointer;">
                <input type="radio" name="__sl_mode" value="${m.v}"
                  style="position:absolute;opacity:0;pointer-events:none;" ${i===0?'checked':''}>
                <div class="__sl_pill ${i===0?'pc':''}" data-mode="${m.v}" data-un="${m.un}">
                  <span class="pe">${m.e}</span><span>${m.l}</span>
                </div>
              </label>`).join('')}
          </div>
          <div style="font-size:9px;color:#94a3b8;margin-top:5px;">↩ Un-modes uncheck the checkbox</div>
        </div>
      </div>

      <!-- TYRE LOCATION -->
      <div class="__sl_sec" id="__sl_loc_box">
        <div class="__sl_sec-hdr">
          <span id="__sl_loc_hl" style="font-size:11px;font-weight:700;color:#64748b;">📍 Tyre Location</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <span id="__sl_loc_lbl" style="font-size:9px;color:#94a3b8;font-weight:700;">OFF</span>
            <div class="__sl_tog" id="__sl_loc_tog"><div class="__sl_tog-k"></div></div>
          </div>
        </div>
        <div class="__sl_sec-body" id="__sl_loc_body" style="display:none;">
          <div style="font-size:9px;color:#94a3b8;margin-bottom:7px;">Select target — skipped if already set.</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;" id="__sl_loc_pills">
            ${LOCS.map(l=>`<div class="__sl_loc-pill" data-loc="${l}">${l}</div>`).join('')}
          </div>
          <div id="__sl_loc_none_warn" style="display:none;font-size:9px;color:#dc2626;margin-top:6px;">
            ⚠️ Select a location above</div>
        </div>
      </div>

      <!-- SKIP LOCATION CHECK -->
      <div class="__sl_sec" id="__sl_skipcheck_box">
        <div class="__sl_sec-hdr">
          <div>
            <span id="__sl_skipcheck_hl" style="font-size:11px;font-weight:700;color:#64748b;">🚫 Skip Location Check</span>
            <div style="font-size:9px;color:#94a3b8;margin-top:1px;">Proceed regardless of OWH</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;margin-left:8px;">
            <span id="__sl_skipcheck_lbl" style="font-size:9px;color:#94a3b8;font-weight:700;">OFF</span>
            <div class="__sl_tog" id="__sl_skipcheck_tog"><div class="__sl_tog-k"></div></div>
          </div>
        </div>
        <div class="__sl_sec-body" id="__sl_skipcheck_body" style="display:none;">
          <div style="font-size:10px;color:#475569;line-height:1.5;">
            OWH check skipped. Disabled checkboxes still logged as Checkbox not found.
          </div>
          <div style="margin-top:6px;padding:6px 9px;background:#fef2f2;border-radius:7px;
                      font-size:9px;color:#991b1b;border:1px solid #fecaca;">
            ⚠️ Use carefully.</div>
        </div>
      </div>

      <!-- SCRAP AUTO-SELECT -->
      <div class="__sl_sec" id="__sl_scrap_box">
        <div class="__sl_sec-hdr">
          <div>
            <span id="__sl_scrap_hl" style="font-size:11px;font-weight:700;color:#64748b;">♻️ Scrap Auto-Select</span>
            <div style="font-size:9px;color:#94a3b8;margin-top:1px;">Auto-pick "——" when Scrap Reason required</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;margin-left:8px;">
            <span id="__sl_scrap_lbl" style="font-size:9px;color:#94a3b8;font-weight:700;">OFF</span>
            <div class="__sl_tog" id="__sl_scrap_tog"><div class="__sl_tog-k"></div></div>
          </div>
        </div>
        <div class="__sl_sec-body" id="__sl_scrap_body" style="display:none;">
          <div style="font-size:10px;color:#475569;">
            When <b style="color:#d97706;">*Required</b> appears — auto-selects first scrap option.
          </div>
          <div style="margin-top:6px;padding:6px 9px;background:#fffbeb;border-radius:7px;
                      font-size:9px;color:#92400e;border:1px solid #fde68a;">
            ⚠️ When OFF — scrap-required stencils → <b>To Check</b></div>
        </div>
      </div>

      <!-- NSD UPDATE -->
      <div class="__sl_sec" id="__sl_nsd_box">
        <div class="__sl_sec-hdr">
          <span id="__sl_nsd_hl" style="font-size:11px;font-weight:700;color:#64748b;">📐 NSD Update</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <span id="__sl_nsd_lbl" style="font-size:9px;color:#94a3b8;font-weight:700;">OFF</span>
            <div class="__sl_tog" id="__sl_nsd_tog"><div class="__sl_tog-k"></div></div>
          </div>
        </div>
        <div class="__sl_sec-body" id="__sl_nsd_body" style="display:none;">
          <div style="font-size:9px;color:#94a3b8;margin-bottom:7px;">Numbers only. Blank = keep existing.</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
            ${['G1','G2','G3','G4'].map((g,i)=>`
              <div>
                <div style="font-size:9px;font-weight:600;color:#64748b;margin-bottom:3px;">${g} NSD</div>
                <input id="__sl_nsd${i+1}" class="__sl_field" type="text"
                  placeholder="${(9.5-i*0.5).toFixed(1)}" style="padding:7px 9px;" disabled>
              </div>`).join('')}
          </div>
          <div id="__sl_nsd_err"
            style="display:none;font-size:9px;color:#dc2626;margin-top:6px;
                   padding:5px 8px;background:#fef2f2;border-radius:6px;border:1px solid #fecaca;"></div>
        </div>
      </div>

      <div class="__sl_divider"></div>

      <!-- TEXT FILTER + DRY RUN -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div>
          <div style="font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;
                      letter-spacing:0.8px;margin-bottom:5px;">Text Filter</div>
          <input id="__sl_filter" class="__sl_field" type="text"
            placeholder="Owner desc:FLEET | ITM" style="padding:7px 9px;">
          <div style="font-size:8px;color:#94a3b8;margin-top:3px;">Label:Value · , = AND · | = OR</div>
        </div>
        <div>
          <div id="__sl_dry_row"
            style="display:flex;align-items:center;gap:8px;cursor:pointer;background:#eff6ff;
                   border:1.5px solid #bfdbfe;border-radius:9px;padding:8px 10px;
                   transition:all 0.15s;height:100%;">
            <div id="__sl_track"
              style="width:30px;height:17px;border-radius:99px;background:#e2e8f0;
                     position:relative;transition:background 0.2s;flex-shrink:0;">
              <div id="__sl_knob"
                style="width:13px;height:13px;border-radius:99px;background:#fff;position:absolute;
                       top:2px;left:2px;transition:left 0.2s;box-shadow:0 1px 3px rgba(0,0,0,0.15);"></div>
            </div>
            <input type="checkbox" id="__sl_dry" style="display:none;">
            <div>
              <div style="font-size:10px;font-weight:700;color:#2563eb;">🔵 Dry Run</div>
              <div style="font-size:8px;color:#3b82f6;">No changes saved</div>
            </div>
          </div>
        </div>
      </div>

      <!-- TIMING CONTROLS -->
      <div class="__sl_sec" id="__sl_timing_box">
        <div class="__sl_sec-hdr" id="__sl_timing_hdr" style="cursor:pointer;">
          <span style="font-size:11px;font-weight:700;color:#64748b;">⏱ Timing Controls</span>
          <span id="__sl_timing_arrow" style="font-size:10px;color:#94a3b8;">▼</span>
        </div>
        <div class="__sl_sec-body" id="__sl_timing_body" style="display:none;">
          ${TIMING_SLIDERS.map(([id,lbl,min,max,step,def,unit])=>`
            <div class="__sl_range-row">
              <div class="__sl_range-lbl">${lbl}</div>
              <input type="range" class="__sl_range-inp" id="${id}"
                min="${min}" max="${max}" step="${step}" value="${def}">
              <div class="__sl_range-val" id="${id}_v">${def}${unit}</div>
            </div>
          `).join('')}
          <button id="__sl_timing_reset"
            style="margin-top:8px;width:100%;padding:6px;background:#f1f5f9;border:1px solid #e2e8f0;
                   border-radius:7px;cursor:pointer;font-size:10px;font-weight:600;color:#64748b;">
            ↺ Reset to defaults
          </button>
        </div>
      </div>

      <div class="__sl_divider"></div>

      <!-- STATUS + TIMER -->
      <div style="position:relative;">
        <div style="background:#fff;border:1.5px solid #e2e8f0;border-radius:9px;
                    padding:8px 11px;font-size:11px;color:#64748b;min-height:34px;
                    line-height:1.5;padding-right:72px;">
          <span id="__sl_status_txt">Ready. Add stencils and press Play.</span>
          <span id="__sl_phase_badge" class="__sl_phase" style="display:none;"></span>
        </div>
        <span id="__sl_stimer"
          style="display:none;position:absolute;top:50%;right:8px;transform:translateY(-50%);
                 font-size:11px;font-weight:700;color:#16a34a;font-family:monospace;
                 background:#f0fdf4;padding:2px 8px;border-radius:6px;
                 border:1px solid #bbf7d0;min-width:46px;text-align:center;">0.0s</span>
      </div>

      <!-- PROGRESS -->
      <div>
        <div style="display:flex;justify-content:space-between;font-size:10px;
                    color:#64748b;margin-bottom:5px;font-weight:600;">
          <span id="__sl_prog_lbl">0 / 0</span>
          <span id="__sl_rem_lbl">0 remaining</span>
        </div>
        <div style="background:#e2e8f0;border-radius:999px;height:6px;overflow:hidden;">
          <div id="__sl_bar-fill" class="__sl_bar-fill"
            style="height:100%;width:0%;border-radius:999px;transition:width 0.4s;"></div>
        </div>
        <div id="__sl_eta_row" style="margin-top:4px;font-size:9px;color:#94a3b8;text-align:right;">—</div>
        <!-- Stat cards — 4 now including PARTIAL -->
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:4px;margin-top:7px;">
          <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:9px;padding:7px;text-align:center;">
            <div id="__c_d" style="font-size:18px;font-weight:800;color:#16a34a;line-height:1;">0</div>
            <div style="font-size:8px;color:#16a34a;font-weight:700;text-transform:uppercase;margin-top:2px;">Done</div>
          </div>
          <div style="background:#dbeafe;border:1px solid #93c5fd;border-radius:9px;padding:7px;text-align:center;">
            <div id="__c_p" style="font-size:18px;font-weight:800;color:#2563eb;line-height:1;">0</div>
            <div style="font-size:8px;color:#2563eb;font-weight:700;text-transform:uppercase;margin-top:2px;">Partial</div>
          </div>
          <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:9px;padding:7px;text-align:center;">
            <div id="__c_sk" style="font-size:18px;font-weight:800;color:#d97706;line-height:1;">0</div>
            <div style="font-size:8px;color:#d97706;font-weight:700;text-transform:uppercase;margin-top:2px;">Skip</div>
          </div>
          <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:9px;padding:7px;text-align:center;">
            <div id="__c_e" style="font-size:18px;font-weight:800;color:#dc2626;line-height:1;">0</div>
            <div style="font-size:8px;color:#dc2626;font-weight:700;text-transform:uppercase;margin-top:2px;">Error</div>
          </div>
        </div>
      </div>

      <!-- BUTTONS -->
      <div style="display:flex;gap:5px;">
        <button id="__sl_start" class="__sl_btn"
          style="flex:1;background:linear-gradient(135deg,#16a34a,#059669);color:#fff;">▶ Play</button>
        <button id="__sl_pause" class="__sl_btn"
          style="flex:1;background:linear-gradient(135deg,#f59e0b,#d97706);color:#fff;display:none;">⏸ Pause</button>
        <button id="__sl_stop" class="__sl_btn"
          style="flex:1;background:linear-gradient(135deg,#ef4444,#dc2626);color:#fff;display:none;">⏹ Stop</button>
      </div>

      <div class="__sl_divider"></div>

      <!-- TRACKER -->
      <div>
        <div style="font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;
                    letter-spacing:0.8px;margin-bottom:5px;">Stencil Tracker</div>
        <div id="__sl_tracker"
          style="display:flex;flex-wrap:wrap;gap:3px;max-height:68px;overflow-y:auto;padding:7px;
                 background:#fff;border:1.5px solid #e2e8f0;border-radius:9px;">
          <span style="color:#cbd5e1;font-size:10px;">No stencils yet.</span>
        </div>
      </div>

      <!-- LOG with detail column -->
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
          <div style="font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.8px;">
            Activity Log</div>
          <div style="display:flex;gap:3px;align-items:center;">
            <span class="__sl_lf lf-on" data-filter="ALL">ALL</span>
            <span class="__sl_lf" data-filter="DONE">Done</span>
            <span class="__sl_lf lf-partial" data-filter="PARTIAL">Partial</span>
            <span class="__sl_lf" data-filter="SKIPPED">Skip</span>
            <span class="__sl_lf" data-filter="ERROR">Error</span>
            <button id="__sl_dl"
              style="background:#f0fdf4;border:1px solid #bbf7d0;color:#16a34a;padding:3px 8px;
                     border-radius:5px;cursor:pointer;font-size:9px;font-weight:700;margin-left:3px;">
              ⬇ Excel</button>
          </div>
        </div>
        <div id="__sl_log"
          style="max-height:140px;overflow-y:auto;border:1.5px solid #e2e8f0;border-radius:9px;background:#fff;">
          <div style="padding:10px;color:#cbd5e1;text-align:center;font-size:10px;">No activity yet.</div>
        </div>
      </div>

    </div>
  `;

  document.body.appendChild(panel);

  // ── DRAG ─────────────────────────────────────────────────────────
  const hdr = document.getElementById('__sl_hdr');
  hdr.addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    panelDragging=true;
    const r=panel.getBoundingClientRect();
    panelDragOffsetX=e.clientX-r.left; panelDragOffsetY=e.clientY-r.top;
    hdr.style.cursor='grabbing';
  });
  document.addEventListener('mousemove', e => {
    if (!panelDragging) return;
    const x=Math.max(0,Math.min(window.innerWidth-panel.offsetWidth,  e.clientX-panelDragOffsetX));
    const y=Math.max(0,Math.min(window.innerHeight-panel.offsetHeight,e.clientY-panelDragOffsetY));
    panel.style.left=x+'px'; panel.style.top=y+'px'; panel.style.right='auto';
  });
  document.addEventListener('mouseup',()=>{ panelDragging=false; hdr.style.cursor='grab'; });

  // ── CLOSE + MINIMIZE ──────────────────────────────────────────────
  document.getElementById('__sl_x_btn').addEventListener('click', () => {
    shouldStop=true; stopKeepalive(); stopStencilTimer(); clearHardLimit();
    if (log.length) downloadExcel();
    clearCheckpoint();
    document.getElementById('__sold_panel')?.remove();
    document.getElementById('__sl_styles')?.remove();
  });

  document.getElementById('__sl_min_btn').addEventListener('click', () => {
    isMinimized=!isMinimized;
    const body=document.getElementById('__sl_body');
    const mini=document.getElementById('__sl_mini_bar');
    const btn =document.getElementById('__sl_min_btn');
    body.style.display    = isMinimized ? 'none' : 'flex';
    body.style.gap        = '10px'; // ensure gap preserved on restore
    mini.style.display    = isMinimized ? 'block' : 'none';
    btn.textContent       = isMinimized ? '□' : '─';
    panel.style.maxHeight = isMinimized ? 'none' : '95vh';
    panel.style.width     = isMinimized ? '260px' : '340px';
  });

  // ── DRY RUN ───────────────────────────────────────────────────────
  document.getElementById('__sl_dry_row').addEventListener('click', function() {
    const cb=document.getElementById('__sl_dry');
    const knob=document.getElementById('__sl_knob');
    const track=document.getElementById('__sl_track');
    cb.checked=!cb.checked;
    track.style.background=cb.checked?'#2563eb':'#e2e8f0';
    knob.style.left=cb.checked?'15px':'2px';
    this.style.borderColor=cb.checked?'#93c5fd':'#bfdbfe';
    this.style.background =cb.checked?'#dbeafe':'#eff6ff';
  });

  // ── EXECUTION MODE ────────────────────────────────────────────────
  ['__sl_exec_strict','__sl_exec_flexible'].forEach(id => {
    document.getElementById(id).addEventListener('click', function() {
      executionMode = this.dataset.mode;
      ['__sl_exec_strict','__sl_exec_flexible'].forEach(pid => {
        document.getElementById(pid).classList.toggle('ep-on', pid===id);
      });
    });
  });

  // ── SECTION TOGGLE FACTORY ────────────────────────────────────────
  function makeTog(togId, lblId, hlId, bodyId, boxId, onChange) {
    document.getElementById(togId).addEventListener('click', function() {
      const on=this.classList.toggle('t-on');
      const lbl=document.getElementById(lblId), hl=document.getElementById(hlId);
      const body=document.getElementById(bodyId), box=document.getElementById(boxId);
      lbl.textContent=on?'ON':'OFF'; lbl.style.color=on?'#16a34a':'#94a3b8';
      body.style.display=on?'':'none';
      box?.classList.toggle('s-on',on);
      if (hl) hl.style.color=on?'#16a34a':'#64748b';
      if (onChange) onChange(on);
    });
  }
  makeTog('__sl_action_tog','__sl_action_lbl','__sl_action_hl','__sl_action_body','__sl_action_box', v=>{actionOn=v;});
  makeTog('__sl_loc_tog','__sl_loc_lbl','__sl_loc_hl','__sl_loc_body','__sl_loc_box', v=>{locOn=v;});
  makeTog('__sl_skipcheck_tog','__sl_skipcheck_lbl','__sl_skipcheck_hl','__sl_skipcheck_body','__sl_skipcheck_box', v=>{skipLocCheckOn=v;});
  makeTog('__sl_scrap_tog','__sl_scrap_lbl','__sl_scrap_hl','__sl_scrap_body','__sl_scrap_box', v=>{scrapAutoOn=v;});
  makeTog('__sl_nsd_tog','__sl_nsd_lbl','__sl_nsd_hl','__sl_nsd_body','__sl_nsd_box', v=>{
    nsdOn=v;
    ['__sl_nsd1','__sl_nsd2','__sl_nsd3','__sl_nsd4'].forEach(id=>{
      const el=document.getElementById(id); if (el) el.disabled=!v;
    });
  });

  // ── TIMING SECTION COLLAPSE ───────────────────────────────────────
  document.getElementById('__sl_timing_hdr').addEventListener('click', () => {
    const body  = document.getElementById('__sl_timing_body');
    const arrow = document.getElementById('__sl_timing_arrow');
    const open  = body.style.display==='none';
    body.style.display = open ? '' : 'none';
    arrow.textContent  = open ? '▲' : '▼';
  });

  // Timing slider wiring
  TIMING_SLIDERS.forEach(([id,lbl,min,max,step,def,unit,cfgKey,mult]) => {
    const slider = document.getElementById(id);
    const valEl  = document.getElementById(id+'_v');
    if (!slider) return;
    slider.addEventListener('input', function() {
      CFG[cfgKey] = parseFloat(this.value) * mult;
      if (valEl) valEl.textContent = this.value + unit;
    });
  });

  document.getElementById('__sl_timing_reset').addEventListener('click', () => {
    const defaults = {searchTimeout:15000,popupOpenTimeout:8000,postSaveTimeout:8000,
      searchDebounce:700,stencilHardLimit:25000,popupWatchdog:15000,healthThreshold:40};
    Object.assign(CFG, defaults);
    TIMING_SLIDERS.forEach(([id,lbl,min,max,step,def,unit,cfgKey]) => {
      const s=document.getElementById(id), v=document.getElementById(id+'_v');
      if (s) s.value=def; if (v) v.textContent=def+unit;
    });
  });

  // ── LOCATION PILLS ────────────────────────────────────────────────
  panel.querySelectorAll('.__sl_loc-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      panel.querySelectorAll('.__sl_loc-pill').forEach(p=>p.classList.remove('lp-on'));
      pill.classList.add('lp-on');
      selectedLoc=pill.dataset.loc;
      const w=document.getElementById('__sl_loc_none_warn');
      if (w) w.style.display='none';
    });
  });

  // ── MODE PILLS ────────────────────────────────────────────────────
  panel.querySelectorAll('.__sl_pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const isUn=pill.dataset.un==='true';
      const radio=pill.closest('label')?.querySelector('input[type="radio"]');
      if (radio) radio.checked=true;
      panel.querySelectorAll('.__sl_pill').forEach(p=>p.classList.remove('pc','pu'));
      pill.classList.add(isUn?'pu':'pc');
    });
  });

  // ── LOG FILTER ────────────────────────────────────────────────────
  let logFilter='ALL';
  panel.querySelectorAll('.__sl_lf').forEach(chip => {
    chip.addEventListener('click', () => {
      logFilter=chip.dataset.filter;
      panel.querySelectorAll('.__sl_lf').forEach(c=>c.classList.remove('lf-on'));
      chip.classList.add('lf-on');
      renderLog();
    });
  });

  // ── NSD VALIDATION ────────────────────────────────────────────────
  ['__sl_nsd1','__sl_nsd2','__sl_nsd3','__sl_nsd4'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', function() {
      const v=this.value.trim();
      this.classList.toggle('inv', v!==''&&!/^\d*\.?\d+$/.test(v));
    });
  });

  // ── UI HELPERS ────────────────────────────────────────────────────
  const ui = {
    setStatus: msg => {
      ['__sl_status_txt','__sl_mini_status'].forEach(id=>{
        const el=document.getElementById(id); if (el) el.textContent=msg;
      });
    },
    setPhase: phase => {
      const pb=document.getElementById('__sl_phase_badge');
      if (pb){ pb.style.display=phase?'inline-block':'none'; pb.textContent=phase; }
      const mp=document.getElementById('__sl_mini_phase');
      if (mp) mp.textContent=phase;
    },
    progress: (done,total) => {
      const pct=total?Math.round(done/total*100):0;
      ['__sl_bar-fill','__sl_mini_bar_fill'].forEach(id=>{
        const el=document.getElementById(id); if (el) el.style.width=pct+'%';
      });
      const rem=total-done;
      const setEl=(id,v)=>{ const el=document.getElementById(id); if(el)el.textContent=v; };
      setEl('__sl_prog_lbl',`${done} / ${total} (${pct}%)`);
      setEl('__sl_rem_lbl',`${rem} remaining`);
      setEl('__sl_m_pct',pct+'%');
      setEl('__sl_m_rem',`${rem} left`);
    },
    eta: (done,total,elapsedMs) => {
      const row=document.getElementById('__sl_eta_row'); if (!row) return;
      const rem=total-done;
      if (!done||!rem){ row.textContent='—'; return; }
      const avgMs=elapsedMs/done, estSec=Math.round(avgMs*rem/1000);
      const rm=Math.floor(estSec/60),rs=estSec%60,es=Math.round(elapsedMs/1000),em=Math.floor(es/60);
      row.textContent=`~${rm>0?rm+'m ':''}${rs}s left · ${em>0?em+'m ':''}${es%60}s elapsed`;
    },
    counts: () => {
      const setEl=(id,v)=>{ const el=document.getElementById(id); if(el)el.textContent=v; };
      setEl('__c_d',counts.done); setEl('__c_p',counts.partial);
      setEl('__c_sk',counts.skipped); setEl('__c_e',counts.error);
      setEl('__sl_m_done',counts.done); setEl('__sl_m_partial',counts.partial);
      setEl('__sl_m_skip',counts.skipped); setEl('__sl_m_err',counts.error);
    }
  };

  // ── TRACKER RENDER ────────────────────────────────────────────────
  function renderTracker() {
    const el=document.getElementById('__sl_tracker');
    if (!el||!allStencils.length) return;
    const existing=el.querySelectorAll('.__sl_chip');
    if (existing.length===allStencils.length) {
      allStencils.forEach((s,i)=>{
        const chip=existing[i]; if (!chip) return;
        const st=(stencilStatusMap[s]?.status||'PENDING').toLowerCase();
        chip.className=`__sl_chip __sl_chip-${st}`;
        chip.title=`${s} — ${stencilStatusMap[s]?.remark||'Pending'}`;
      });
      return;
    }
    el.innerHTML=allStencils.map(s=>{
      const st=(stencilStatusMap[s]?.status||'PENDING').toLowerCase();
      return `<span class="__sl_chip __sl_chip-${st}" title="${s} — ${stencilStatusMap[s]?.remark||'Pending'}">
        ${s.length>10?s.slice(-8):s}</span>`;
    }).join('');
  }

  // ── LOG RENDER — with detail column ──────────────────────────────
  function renderLog() {
    const d=document.getElementById('__sl_log'); if (!d) return;
    const filtered=logFilter==='ALL'?log:log.filter(e=>e.status===logFilter);
    if (!filtered.length) {
      d.innerHTML=`<div style="padding:10px;color:#cbd5e1;text-align:center;font-size:10px;">
        ${log.length?'No entries match filter.':'No activity yet.'}</div>`;
      return;
    }
    const bg  ={DONE:'#f0fdf4',PARTIAL:'#dbeafe',SKIPPED:'#fffbeb',ERROR:'#fef2f2'};
    const col ={DONE:'#16a34a',PARTIAL:'#2563eb',SKIPPED:'#d97706',ERROR:'#dc2626'};
    const badge={DONE:'✅',PARTIAL:'◑',SKIPPED:'⏭',ERROR:'❌'};
    d.innerHTML=[...filtered].reverse().slice(0,60).map(e=>`
      <div class="__sl_log-row" style="background:${bg[e.status]||'#fff'}">
        <div style="display:flex;align-items:baseline;gap:4px;">
          <span style="color:#94a3b8;font-size:8px;flex-shrink:0;">${e.time}</span>
          <b style="color:#1e293b;flex-shrink:0;"> ${e.stencil}</b>
          <span style="font-size:8px;font-family:monospace;color:${col[e.status]};flex-shrink:0;">
            [${e.elapsed}s]</span>
          <span style="color:${col[e.status]};font-size:10px;flex-shrink:0;">${badge[e.status]||''}</span>
          <span style="color:${col[e.status]};font-size:10px;flex-shrink:0;"> ${e.remark}</span>
        </div>
        ${e.detail?`<div class="__sl_log-detail" title="${e.detail}">↳ ${e.detail}</div>`:''}
      </div>`).join('');
  }

  // ── CHECKPOINT UI ─────────────────────────────────────────────────
  function checkAndShowCheckpoint() {
    const cp=loadCheckpoint(); if (!cp) return;
    const banner=document.getElementById('__sl_resume_banner');
    const info=document.getElementById('__sl_resume_info');
    if (!banner||!info) return;
    const d=new Date(cp.timestamp), remaining=cp.stencilList.length-cp.index;
    info.innerHTML=`<b style="color:#92400e">${remaining}</b> remaining from ${d.toLocaleTimeString()} · Mode: <b>${cp.mode}</b>`;
    banner.style.display='block';
    document.getElementById('__sl_resume_yes').addEventListener('click',()=>{
      allStencils=cp.stencilList; log=cp.log||[]; counts=cp.counts||{done:0,partial:0,skipped:0,error:0};
      stencilStatusMap=cp.stencilStatusMap||{};
      cp.stencilList.slice(0,cp.index).forEach(s=>{
        if (!stencilStatusMap[s]||stencilStatusMap[s].status==='PENDING')
          stencilStatusMap[s]={status:'SKIPPED',remark:'Session interrupted'};
      });
      const rem=cp.stencilList.slice(cp.index);
      const inp=document.getElementById('__sl_input');
      if (inp) inp.value=rem.join('\n');
      const cnt=document.getElementById('__sl_count');
      if (cnt) cnt.textContent=`${rem.length} entered`;
      if (cp.nsdVals) cp.nsdVals.forEach((v,i)=>{
        const el=document.getElementById(`__sl_nsd${i+1}`); if (el&&v) el.value=v;
      });
      banner.style.display='none'; clearCheckpoint();
      ui.counts(); renderLog(); renderTracker();
      ui.setStatus(`↩ Resumed — ${rem.length} remaining (${cp.index} done)`);
    },{once:true});
    document.getElementById('__sl_resume_no').addEventListener('click',()=>{
      clearCheckpoint(); banner.style.display='none';
    },{once:true});
  }
  checkAndShowCheckpoint();

  // ── EVENTS ────────────────────────────────────────────────────────
  document.getElementById('__sl_input').addEventListener('input', function() {
    const lines=this.value.split('\n').map(s=>s.trim()).filter(Boolean);
    const cnt=document.getElementById('__sl_count');
    if (cnt) cnt.textContent=`${lines.length} entered`;
    const seen=new Set(), dups=[];
    lines.forEach(s=>{ if(seen.has(s))dups.push(s); else seen.add(s); });
    const w=document.getElementById('__sl_dup_warn');
    if (w) { w.style.display=dups.length?'block':'none';
      w.textContent=dups.length?`⚠️ ${dups.length} duplicate${dups.length>1?'s':''} — will log as DUPLICATE`:''; }
  });

  document.getElementById('__sl_dl').addEventListener('click',()=>downloadExcel());

  document.getElementById('__sl_pause').addEventListener('click', function() {
    isPaused=!isPaused;
    this.textContent=isPaused?'▶ Resume':'⏸ Pause';
    this.style.background=isPaused
      ?'linear-gradient(135deg,#16a34a,#059669)'
      :'linear-gradient(135deg,#f59e0b,#d97706)';
    ui.setStatus(isPaused?'⏸ Paused.':'▶ Resuming...');
  });

  document.getElementById('__sl_stop').addEventListener('click',()=>{
    shouldStop=true; ui.setStatus('⏹ Stopping...');
  });

  // ── START ─────────────────────────────────────────────────────────
  document.getElementById('__sl_start').addEventListener('click', async () => {
    if (isRunning) return;

    // Preserve case as typed
    const rawLines=document.getElementById('__sl_input').value
      .split('\n').map(s=>s.trim()).filter(Boolean);

    const seen=new Set(), dupes=[], unique=[];
    rawLines.forEach(s=>{ if(seen.has(s))dupes.push(s); else{seen.add(s);unique.push(s);} });

    if (!unique.length) return ui.setStatus('⚠️ Enter at least one stencil number.');

    actionOn      = document.getElementById('__sl_action_tog').classList.contains('t-on');
    nsdOn         = document.getElementById('__sl_nsd_tog').classList.contains('t-on');
    scrapAutoOn   = document.getElementById('__sl_scrap_tog').classList.contains('t-on');
    locOn         = document.getElementById('__sl_loc_tog').classList.contains('t-on');
    skipLocCheckOn= document.getElementById('__sl_skipcheck_tog').classList.contains('t-on');
    executionMode = document.getElementById('__sl_exec_strict').classList.contains('ep-on')
      ? 'strict' : 'flexible';

    if (!actionOn&&!nsdOn&&!locOn) return ui.setStatus('⚠️ Enable at least one mode.');
    if (locOn&&!selectedLoc) {
      const w=document.getElementById('__sl_loc_none_warn');
      if (w) w.style.display='block';
      return ui.setStatus('⚠️ Select a target Tyre Location.');
    }

    const mode       = document.querySelector('input[name="__sl_mode"]:checked')?.value||'sold';
    const customText = document.getElementById('__sl_filter').value.trim();
    isDryRun         = document.getElementById('__sl_dry').checked;
    const nsdVals    = ['__sl_nsd1','__sl_nsd2','__sl_nsd3','__sl_nsd4']
      .map(id=>document.getElementById(id)?.value||'');

    if (nsdOn) {
      const invalid=validateNSDVals(nsdVals);
      const errEl=document.getElementById('__sl_nsd_err');
      if (invalid.length) {
        const msg=`Invalid NSD: G${invalid.map(x=>x.i).join(', G')} — numbers only`;
        if (errEl){errEl.textContent=msg;errEl.style.display='block';}
        return ui.setStatus(`⚠️ ${msg}`);
      }
      if (errEl) errEl.style.display='none';
    }

    if ('Notification' in window&&Notification.permission==='default') Notification.requestPermission();

    shouldStop=false;isPaused=false;isRunning=true;
    consecutiveNetworkErrors=0;loadTimings=[];betweenWait=800;healthWindow=[];
    log=[];counts={done:0,partial:0,skipped:0,error:0};
    allStencils=unique; stencilStatusMap={};
    allStencils.forEach(s=>stencilStatusMap[s]={status:'PENDING',remark:''});

    // Pre-log duplicates
    dupes.forEach(s=>{
      if (!stencilStatusMap[s]) stencilStatusMap[s]={status:'SKIPPED',remark:REMARK.DUPLICATE};
      log.push({time:new Date().toLocaleTimeString(),stencil:s,remark:REMARK.DUPLICATE,
        status:STATUS.SKIPPED,elapsed:'0',detail:'Stencil entered more than once'});
      counts.skipped++;
    });

    renderLog();renderTracker();ui.counts();
    ui.progress(0,allStencils.length);ui.eta(0,allStencils.length,0);
    startKeepalive();runStartTime=Date.now();

    document.getElementById('__sl_start').style.display='none';
    document.getElementById('__sl_pause').style.display='block';
    document.getElementById('__sl_stop').style.display='block';

    const modeLabels={sold:'Sold',reval:'Revalidated',both:'Both',
      unsold:'Un-Sold',unreval:'Un-Revalidated',unboth:'Un-Both'};
    console.log(
      `%c🏷️ ${allStencils.length} stencils | ${modeLabels[mode]} | Mode:${executionMode} | NSD:${nsdOn?'ON':'OFF'} | Loc:${locOn?selectedLoc:'OFF'} | Dry:${isDryRun}`,
      'color:#16a34a;font-weight:bold;font-size:13px'
    );

    for (let i=0;i<allStencils.length;i++) {
      if (shouldStop){ui.setStatus('⏹ Stopped.');break;}
      while(isPaused&&!shouldStop)await wait(500);
      if (shouldStop) break;
      saveCheckpoint(i,allStencils,mode,customText,nsdVals,selectedLoc);
      await processStencil(allStencils[i],mode,customText,nsdVals,selectedLoc);
      const elapsed=Date.now()-runStartTime;
      ui.progress(i+1,allStencils.length);
      ui.eta(i+1,allStencils.length,elapsed);
      if (i<allStencils.length-1&&!shouldStop) await wait(betweenWait);
    }

    clearCheckpoint();
    stopKeepalive();stopStencilTimer();hideStencilTimer();clearHardLimit();
    ui.setPhase('');isRunning=false;isPaused=false;

    const totalSec=Math.round((Date.now()-runStartTime)/1000);
    const tm=Math.floor(totalSec/60),ts=totalSec%60;
    const timeStr=`${tm>0?tm+'m ':''}${ts}s`;
    const summary=`${isDryRun?'🔵 Dry Run':'✅'} — ${counts.done} done · ${counts.partial} partial · ${counts.skipped} skip · ${counts.error} err · ${timeStr}`;
    ui.setStatus(summary);
    const etaRow=document.getElementById('__sl_eta_row');
    if (etaRow) etaRow.textContent=`Total: ${timeStr}`;

    console.log(`%c\n${summary}`,'color:#16a34a;font-weight:bold;font-size:13px');
    const bk={};
    log.forEach(e=>bk[e.remark]=(bk[e.remark]||0)+1);
    Object.entries(bk).sort((a,b)=>b[1]-a[1]).forEach(([r,n])=>console.log(`  ${r.padEnd(36)} × ${n}`));

    downloadExcel();

    document.getElementById('__sl_start').style.display='block';
    document.getElementById('__sl_pause').style.display='none';
    document.getElementById('__sl_stop').style.display='none';
    document.getElementById('__sl_pause').textContent='⏸ Pause';
    document.getElementById('__sl_pause').style.background='linear-gradient(135deg,#f59e0b,#d97706)';

    if ('Notification' in window&&Notification.permission==='granted')
      new Notification('Complete',{body:summary});
  });

})();