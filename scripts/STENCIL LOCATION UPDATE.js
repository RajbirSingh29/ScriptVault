(() => {
  // ─── CONFIG (mutable — driven by sliders) ───────────────────────
  let DATA_LOAD_TIMEOUT    = 15000;
  let POPUP_OPEN_TIMEOUT   = 8000;
  let DROPDOWN_TIMEOUT     = 5000;
  let POST_SAVE_WAIT       = 3000;
  let BETWEEN_STENCIL_WAIT = 2000;
  let POST_SEARCH_DEBOUNCE = 700;
  const MAX_SEARCH_RETRIES = 3;
  // ────────────────────────────────────────────────────────────────

  const LOCATIONS   = ['SRP','RSU','CTR','MIS','CS1','RTD','ITM'];
  const STORAGE_KEY = '__stncl_v3';
  const wait        = ms => new Promise(res => setTimeout(res, ms));

  let log = [], shouldStop = false, isPaused = false, isRunning = false;
  let timings = [], counts = { success:0, skipped:0, error:0 };
  let isDark = false, isMinimized = false;
  let sessionStencils = [], sessionIndex = 0;

  // ── SESSION PERSISTENCE ──────────────────────────────────────────
  function saveSession() {
    try {
      const loc = document.querySelector('input[name="__st_loc"]:checked')?.value || '';
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        stencils: sessionStencils, index: sessionIndex,
        log, counts, loc, savedAt: new Date().toISOString()
      }));
    } catch(e) {}
  }
  function loadSession() {
    try { const r = localStorage.getItem(STORAGE_KEY); return r ? JSON.parse(r) : null; }
    catch(e) { return null; }
  }
  function clearSession() { try { localStorage.removeItem(STORAGE_KEY); } catch(e) {} }

  // ── LOGGING ──────────────────────────────────────────────────────
  function addLog(stencil, status, reason='', prevLoc='') {
    const e = { time: new Date().toLocaleTimeString(), stencil, status, reason, prevLoc, took: '' };
    log.push(e);
    const c = { SUCCESS:'color:#3fb950', SKIPPED:'color:#d29922', ERROR:'color:#f85149' }[status] || '';
    console.log(`%c[${e.time}] ${stencil}${prevLoc?' (was:'+prevLoc+')':''} → ${status}${reason?': '+reason:''}`, c);
    renderLog();
    saveSession();
  }

  // ── REACT INPUT SETTER ───────────────────────────────────────────
  function reactSet(input, val) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, val);
    input.dispatchEvent(new Event('input',  { bubbles:true }));
    input.dispatchEvent(new Event('change', { bubbles:true }));
  }

  // ── PAGE FINGERPRINT ─────────────────────────────────────────────
  function getPageFingerprint() {
    const hist = document.querySelector('.stencil-history');
    if (!hist) return null;
    return hist.innerText.trim().slice(0, 200);
  }

  // ── REACT SELECT — PICK OPTION BY TEXT ──────────────────────────
  async function reactSelectOption(labelEl, optionText) {
    const ctrl = labelEl.querySelector('[class*="-control"]');
    if (!ctrl) throw new Error('React select control not found');
    ctrl.dispatchEvent(new MouseEvent('mousedown', { bubbles:true, cancelable:true, button:0 }));
    await wait(350);
    await new Promise((res, rej) => {
      if (document.querySelector('[class*="-menu"]')) return res();
      const o = new MutationObserver(() => {
        if (document.querySelector('[class*="-menu"]')) { o.disconnect(); res(); }
      });
      o.observe(document.body, { childList:true, subtree:true });
      setTimeout(() => { o.disconnect(); rej(new Error(`Dropdown for "${optionText}" did not open`)); }, DROPDOWN_TIMEOUT);
    });
    await wait(200);
    const opts  = [...document.querySelectorAll('[class*="-option"]')];
    const match = opts.find(o => o.textContent.trim() === optionText);
    if (!match) throw new Error(`Option "${optionText}" not found in dropdown`);
    match.dispatchEvent(new MouseEvent('mousemove', { bubbles:true }));
    match.dispatchEvent(new MouseEvent('mousedown', { bubbles:true }));
    match.dispatchEvent(new MouseEvent('mouseup',   { bubbles:true }));
    match.click();
    await wait(300);
  }

  // ── REACT SELECT — PICK FIRST OPTION ────────────────────────────
  async function reactSelectFirst(labelEl) {
    const ctrl = labelEl.querySelector('[class*="-control"]');
    if (!ctrl) throw new Error('React select control not found');
    ctrl.dispatchEvent(new MouseEvent('mousedown', { bubbles:true, cancelable:true, button:0 }));
    await wait(350);
    await new Promise((res, rej) => {
      if (document.querySelector('[class*="-menu"]')) return res();
      const o = new MutationObserver(() => {
        if (document.querySelector('[class*="-menu"]')) { o.disconnect(); res(); }
      });
      o.observe(document.body, { childList:true, subtree:true });
      setTimeout(() => { o.disconnect(); rej(new Error('Scrap reason menu did not open')); }, DROPDOWN_TIMEOUT);
    });
    await wait(200);
    const opts = [...document.querySelectorAll('[class*="-option"]')];
    if (!opts.length) throw new Error('No options in scrap reason dropdown');
    opts[0].click();
    await wait(300);
  }

  // ── POPUP HELPERS ────────────────────────────────────────────────
  const getPopup = () =>
    [...document.querySelectorAll('.bg-green-500')]
      .find(el => el.textContent.includes('Update Stencil'))
      ?.closest('.fixed') || null;

  async function forceClosePopup() {
    const p = getPopup();
    if (!p) return;
    p.querySelector('.bg-green-500 button')?.click();
    await wait(400);
  }

  // ── PAGE STATE READERS ───────────────────────────────────────────
  function getCurrentLoc() {
    const li = [...document.querySelectorAll('.stencil-history li')]
      .find(l => l.querySelector('h3')?.textContent.includes('Current Tyre Loc'));
    return li?.querySelector('span')?.textContent.trim() || '';
  }
  const isSold = () =>
    !![...document.querySelectorAll('.stencil-history .text-red-500')]
      .find(el => el.textContent.includes('Sold'));
  const isNotFound = () => {
    const el = document.querySelector('.text-center.justify-center');
    return el?.textContent.trim() === 'No Stencil Found';
  };

  // ── SEARCH — SINGLE ATTEMPT ──────────────────────────────────────
  async function attemptSearch(stencilNo) {
    const input = document.querySelector('input[placeholder="Search Here"]');
    if (!input) throw new Error('Search input not found on page');
    const prevFingerprint = getPageFingerprint();
    input.focus();
    reactSet(input, '');
    await wait(300);
    await new Promise(res => {
      const fp = getPageFingerprint();
      if (!fp || fp !== prevFingerprint) return res();
      const o = new MutationObserver(() => {
        const cur = getPageFingerprint();
        if (!cur || cur !== prevFingerprint) { o.disconnect(); res(); }
      });
      o.observe(document.body, { childList:true, subtree:true, characterData:true });
      setTimeout(() => { o.disconnect(); res(); }, 2000);
    });
    await wait(200);
    reactSet(input, stencilNo);
    await wait(POST_SEARCH_DEBOUNCE);
    ['keydown','keypress','keyup'].forEach(t =>
      input.dispatchEvent(new KeyboardEvent(t, {
        key:'Enter', code:'Enter', keyCode:13, which:13, bubbles:true, cancelable:true
      }))
    );
    const form = input.closest('form');
    if (form) form.dispatchEvent(new Event('submit', { bubbles:true, cancelable:true }));
    input.dispatchEvent(new Event('change', { bubbles:true }));
    await wait(600);
    return new Promise((resolve, reject) => {
      const tid = setTimeout(() => {
        obs.disconnect();
        if (isNotFound()) { resolve('notfound'); return; }
        const editBtn = document.querySelector('.stencil-history button.bg-green-500');
        const fp      = getPageFingerprint();
        if (editBtn && fp) { resolve('loaded'); return; }
        reject(new Error('Page did not respond after search'));
      }, DATA_LOAD_TIMEOUT);
      const check = () => {
        if (isNotFound()) { clearTimeout(tid); obs.disconnect(); resolve('notfound'); return true; }
        const editBtn = document.querySelector('.stencil-history button.bg-green-500');
        const fp      = getPageFingerprint();
        if (editBtn && fp && fp !== prevFingerprint) { clearTimeout(tid); obs.disconnect(); resolve('loaded'); return true; }
        return false;
      };
      const obs = new MutationObserver(() => check());
      obs.observe(document.body, { childList:true, subtree:true, characterData:true });
      check();
    });
  }

  // ── SEARCH — WITH AUTO RETRY ─────────────────────────────────────
  async function searchStencil(stencilNo) {
    for (let attempt = 1; attempt <= MAX_SEARCH_RETRIES; attempt++) {
      try {
        const result = await attemptSearch(stencilNo);
        if (attempt > 1) console.log(`%c  ✔ Succeeded on attempt ${attempt}`, 'color:#3fb950');
        return result;
      } catch(e) {
        const isLast = attempt >= MAX_SEARCH_RETRIES;
        console.warn(`  ↩ [${stencilNo}] Attempt ${attempt}/${MAX_SEARCH_RETRIES} failed: ${e.message}`);
        if (isLast) throw new Error(`Search failed after ${MAX_SEARCH_RETRIES} attempts: ${e.message}`);
        ui.status(`[${stencilNo}] Retrying search (${attempt}/${MAX_SEARCH_RETRIES})...`);
        await wait(2000 * attempt);
      }
    }
  }

  // ── SCRAP REASON HANDLER ─────────────────────────────────────────
  async function handleScrapReason(stencilNo, prevLoc, auto) {
    const popup = getPopup();
    if (!popup) return 'none';
    const label = [...popup.querySelectorAll('label')]
      .find(l => l.textContent.includes('Select Scrap Reason'));
    if (!label) return 'none';
    ui.status(`[${stencilNo}] Scrap Reason required...`);
    if (!auto) {
      await forceClosePopup();
      addLog(stencilNo, 'SKIPPED', 'Scrap Reason required — auto-select is OFF', prevLoc);
      return 'cancelled';
    }
    try {
      await reactSelectFirst(label);
      console.log(`  ✔ Scrap reason auto-selected for ${stencilNo}`);
      return 'selected';
    } catch(e) {
      await forceClosePopup();
      addLog(stencilNo, 'ERROR', `Scrap reason auto-select failed: ${e.message}`, prevLoc);
      return 'cancelled';
    }
  }

  // ── PROCESS ONE STENCIL ──────────────────────────────────────────
  async function processStencil(stencilNo, location, autoScrap, skipSame) {
    ui.status(`[${stencilNo}] Searching...`);
    let state;
    try { state = await searchStencil(stencilNo); }
    catch(e) { addLog(stencilNo, 'ERROR', e.message); return 'error'; }
    if (state === 'notfound') { addLog(stencilNo, 'SKIPPED', 'No Stencil Found in database'); return 'skipped'; }
    await wait(400);
    const prevLoc = getCurrentLoc();
    if (skipSame && prevLoc === location) { addLog(stencilNo, 'SKIPPED', `Already set to ${location}`, prevLoc); return 'skipped'; }
    if (isSold()) { addLog(stencilNo, 'SKIPPED', 'Tyre is marked Sold*', prevLoc); return 'skipped'; }
    ui.status(`[${stencilNo}] Opening editor (was: ${prevLoc || '?'})...`);
    const editBtn = document.querySelector('.stencil-history button.bg-green-500');
    if (!editBtn) { addLog(stencilNo, 'ERROR', 'Edit button not found on page', prevLoc); return 'error'; }
    editBtn.click();
    try {
      await new Promise((res, rej) => {
        if (getPopup()) return res();
        const t = setTimeout(() => rej(new Error('Popup open timeout')), POPUP_OPEN_TIMEOUT);
        const o = new MutationObserver(() => { if (getPopup()) { clearTimeout(t); o.disconnect(); res(); } });
        o.observe(document.body, { childList:true, subtree:true });
      });
    } catch(e) { addLog(stencilNo, 'ERROR', 'Edit popup did not open', prevLoc); return 'error'; }
    await wait(500);
    const popup = getPopup();
    if (!popup) { addLog(stencilNo, 'ERROR', 'Popup lost after open', prevLoc); return 'error'; }
    const locLabel = [...popup.querySelectorAll('label')].find(l => l.textContent.includes('Tyre Location'));
    if (!locLabel) { addLog(stencilNo, 'ERROR', 'Tyre Location field not in popup', prevLoc); await forceClosePopup(); return 'error'; }
    ui.status(`[${stencilNo}] Setting ${prevLoc} → ${location}...`);
    try { await reactSelectOption(locLabel, location); }
    catch(e) { addLog(stencilNo, 'ERROR', `Location select failed: ${e.message}`, prevLoc); await forceClosePopup(); return 'error'; }
    await wait(400);
    const preCheck = await handleScrapReason(stencilNo, prevLoc, autoScrap);
    if (preCheck === 'cancelled') return 'skipped';
    if (!getPopup()) { addLog(stencilNo, 'SUCCESS', `Updated to ${location}`, prevLoc); return 'success'; }
    ui.status(`[${stencilNo}] Saving...`);
    const saveBtn = [...(getPopup()?.querySelectorAll('button') || [])].find(b => b.textContent.trim() === 'Save Changes');
    if (!saveBtn) { addLog(stencilNo, 'ERROR', 'Save Changes button not found', prevLoc); await forceClosePopup(); return 'error'; }
    saveBtn.click();
    await wait(POST_SAVE_WAIT);
    if (!getPopup()) { addLog(stencilNo, 'SUCCESS', `Updated to ${location}`, prevLoc); return 'success'; }
    const popText = getPopup()?.textContent || '';
    const nsdErr  = popText.match(/\*Enter a valid number (G\d)/);
    if (nsdErr) {
      [...(getPopup()?.querySelectorAll('button') || [])].find(b => b.textContent.trim() === 'Cancel')?.click();
      addLog(stencilNo, 'SKIPPED', `NSD invalid value in field ${nsdErr[1]}`, prevLoc);
      return 'skipped';
    }
    const postCheck = await handleScrapReason(stencilNo, prevLoc, autoScrap);
    if (postCheck === 'cancelled') return 'skipped';
    if (postCheck === 'selected') {
      const saveBtn2 = [...(getPopup()?.querySelectorAll('button') || [])].find(b => b.textContent.trim() === 'Save Changes');
      if (saveBtn2) { saveBtn2.click(); await wait(POST_SAVE_WAIT); }
    }
    if (!getPopup()) { addLog(stencilNo, 'SUCCESS', `Updated to ${location}`, prevLoc); return 'success'; }
    const finalNsd = getPopup()?.textContent.match(/\*Enter a valid number (G\d)/);
    if (finalNsd) { await forceClosePopup(); addLog(stencilNo, 'SKIPPED', `Post-scrap NSD invalid in ${finalNsd[1]}`, prevLoc); return 'skipped'; }
    await forceClosePopup();
    addLog(stencilNo, 'ERROR', 'Popup did not close after all save attempts', prevLoc);
    return 'error';
  }

  // ── INJECT STYLES ────────────────────────────────────────────────
  document.getElementById('__stncl_style')?.remove();
  const styleTag = document.createElement('style');
  styleTag.id = '__stncl_style';
  styleTag.textContent = `
    @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap');

    #__stncl_panel {
      --bg:        #ffffff;
      --surface:   #f8fafc;
      --surface2:  #f1f5f9;
      --border:    rgba(15,23,42,0.07);
      --border2:   #e2e8f0;
      --text:      #0f172a;
      --text2:     #475569;
      --text3:     #94a3b8;
      --green:     #16a34a;
      --green2:    #22c55e;
      --glow:      rgba(34,197,94,0.2);
      --shadow:    0 28px 72px rgba(0,0,0,0.13), 0 4px 18px rgba(0,0,0,0.07);
      --csh:       0 2px 12px rgba(0,0,0,0.05);
      --ok-bg: #f0fdf4; --ok-bd: #86efac; --ok-c: #16a34a;
      --sk-bg: #fffbeb; --sk-bd: #fde68a; --sk-c: #ca8a04;
      --er-bg: #fef2f2; --er-bd: #fecaca; --er-c: #dc2626;
      font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
      font-size: 13px;
      color: var(--text);
    }
    #__stncl_panel.dark {
      --bg:        #0d1117;
      --surface:   #161b22;
      --surface2:  #21262d;
      --border:    rgba(255,255,255,0.07);
      --border2:   rgba(255,255,255,0.11);
      --text:      #e6edf3;
      --text2:     #8b949e;
      --text3:     #484f58;
      --green:     #3fb950;
      --green2:    #56d364;
      --glow:      rgba(63,185,80,0.22);
      --shadow:    0 28px 72px rgba(0,0,0,0.55), 0 4px 18px rgba(0,0,0,0.35);
      --csh:       0 2px 12px rgba(0,0,0,0.28);
      --ok-bg: rgba(63,185,80,0.1);   --ok-bd: rgba(63,185,80,0.3);   --ok-c: #3fb950;
      --sk-bg: rgba(210,153,34,0.1);  --sk-bd: rgba(210,153,34,0.3);  --sk-c: #d29922;
      --er-bg: rgba(248,81,73,0.1);   --er-bd: rgba(248,81,73,0.3);   --er-c: #f85149;
    }
    #__stncl_panel *, #__stncl_panel *::before, #__stncl_panel *::after {
      box-sizing: border-box;
    }
    #__stncl_panel .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 16px;
      box-shadow: var(--csh);
      transition: background 0.25s, border-color 0.25s;
    }
    #__stncl_panel .lbl {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: var(--text3);
      margin: 0 0 12px;
      display: block;
      transition: color 0.25s;
    }
    #__stncl_panel textarea {
      width: 100%;
      padding: 11px 13px;
      border: 1.5px solid var(--border2);
      border-radius: 12px;
      font-size: 12px;
      resize: vertical;
      font-family: 'JetBrains Mono', monospace;
      line-height: 1.65;
      outline: none;
      background: var(--bg);
      color: var(--text);
      transition: border-color 0.15s, box-shadow 0.15s, background 0.25s, color 0.25s;
    }
    #__stncl_panel textarea:focus {
      border-color: var(--green);
      box-shadow: 0 0 0 4px var(--glow);
    }
    #__stncl_panel .loc-pill {
      display: flex;
      align-items: center;
      gap: 6px;
      background: var(--surface2);
      border: 1.5px solid var(--border2);
      color: var(--text2);
      border-radius: 999px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.15s;
    }
    #__stncl_panel .loc-pill:hover {
      background: var(--ok-bg);
      border-color: var(--ok-bd);
      color: var(--green);
      transform: translateY(-1px);
    }
    #__stncl_panel .loc-pill input { accent-color: var(--green); }
    #__stncl_panel .btn {
      display: flex; align-items: center; justify-content: center; gap: 7px;
      border: none; border-radius: 12px; cursor: pointer;
      font-weight: 800; font-size: 12.5px; padding: 10px 16px;
      transition: transform 0.15s, box-shadow 0.15s, filter 0.15s, opacity 0.15s;
      white-space: nowrap; font-family: inherit;
    }
    #__stncl_panel .btn:hover  { transform: translateY(-1px); filter: brightness(1.08); }
    #__stncl_panel .btn:active { transform: translateY(0); filter: brightness(0.95); }
    #__stncl_panel .btn-green { background: linear-gradient(135deg,#16a34a,#22c55e); color:#fff; box-shadow: 0 6px 20px rgba(34,197,94,0.32); }
    #__stncl_panel .btn-amber { background: linear-gradient(135deg,#d97706,#f59e0b); color:#fff; box-shadow: 0 6px 20px rgba(245,158,11,0.3); }
    #__stncl_panel .btn-red   { background: linear-gradient(135deg,#dc2626,#ef4444); color:#fff; box-shadow: 0 6px 20px rgba(239,68,68,0.3); }
    #__stncl_panel .btn-blue  { background: linear-gradient(135deg,#2563eb,#3b82f6); color:#fff; box-shadow: 0 6px 20px rgba(59,130,246,0.3); }
    #__stncl_panel .btn-ghost { background: var(--surface2); color: var(--text2); border: 1px solid var(--border2); box-shadow: none; }
    #__stncl_panel .btn-ghost:hover { background: var(--ok-bg); border-color: var(--ok-bd); color: var(--green); }
    #__stncl_panel .icon-btn {
      background: rgba(255,255,255,0.18);
      border: 1px solid rgba(255,255,255,0.25);
      color: white; cursor: pointer;
      width: 32px; height: 32px; border-radius: 10px;
      display: flex; align-items: center; justify-content: center;
      transition: all 0.15s; font-size: 14px; flex-shrink: 0;
    }
    #__stncl_panel .icon-btn:hover { background: rgba(255,255,255,0.3); transform: scale(1.05); }
    #__stncl_panel input[type=range] {
      -webkit-appearance: none; width: 100%; height: 4px;
      border-radius: 999px; background: var(--border2);
      outline: none; cursor: pointer; border: none;
      transition: background 0.25s;
    }
    #__stncl_panel input[type=range]::-webkit-slider-thumb {
      -webkit-appearance: none; width: 16px; height: 16px;
      border-radius: 50%; background: var(--green);
      box-shadow: 0 0 0 3px var(--glow); cursor: pointer;
      transition: box-shadow 0.15s, transform 0.15s;
    }
    #__stncl_panel input[type=range]::-webkit-slider-thumb:hover {
      box-shadow: 0 0 0 6px var(--glow); transform: scale(1.1);
    }
    #__stncl_panel .log-wrap {
      max-height: 200px; overflow-y: auto;
      border: 1px solid var(--border2); border-radius: 12px;
      background: var(--bg);
      scrollbar-width: thin; scrollbar-color: var(--border2) transparent;
      transition: border-color 0.25s, background 0.25s;
    }
    #__stncl_panel .log-row {
      padding: 8px 13px; border-bottom: 1px solid var(--border);
      display: grid; grid-template-columns: 1fr auto;
      gap: 8px; align-items: start; font-size: 11px;
      font-family: 'JetBrains Mono', monospace;
      transition: background 0.1s;
    }
    #__stncl_panel .log-row:last-child { border-bottom: none; }
    #__stncl_panel .chip {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 4px 10px; border-radius: 999px;
      font-size: 11.5px; font-weight: 700; border: 1px solid;
      transition: background 0.25s, border-color 0.25s, color 0.25s;
    }
    #__stncl_panel .opt-card {
      display: flex; align-items: flex-start; gap: 11px;
      cursor: pointer; border-radius: 12px; padding: 11px 13px;
      border: 1.5px solid; transition: all 0.2s;
    }
    #__stncl_panel .opt-card:hover { transform: translateX(2px); }
    #__stncl_panel .opt-card input { accent-color: var(--green); margin-top: 2px; flex-shrink:0; transform: scale(1.1); }
    #__stncl_panel .mini-bar {
      display: none; align-items: center; justify-content: space-between;
      padding: 10px 18px; gap: 10px; flex-wrap: wrap;
      background: var(--surface); border-bottom: 1px solid var(--border);
      transition: background 0.25s;
    }
    #__stncl_panel.minimized .main-body { display: none !important; }
    #__stncl_panel.minimized .mini-bar  { display: flex !important; }
    #__stncl_panel .drag-handle { cursor: grab; }
    #__stncl_panel .drag-handle:active { cursor: grabbing; }
    #__stncl_panel .resume-banner {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      background: linear-gradient(135deg, rgba(37,99,235,0.1), rgba(59,130,246,0.06));
      border: 1.5px solid rgba(59,130,246,0.3);
      border-radius: 14px; padding: 11px 14px;
      transition: background 0.25s;
    }
    @keyframes stncl-spin  { to { transform: rotate(360deg); } }
    @keyframes stncl-pulse { 0%,100%{opacity:1} 50%{opacity:0.45} }
    @keyframes stncl-slide { from{opacity:0;transform:translateY(-6px)} to{opacity:1;transform:translateY(0)} }
    #__stncl_panel .spin  { animation: stncl-spin 1s linear infinite; display:inline-block; }
    #__stncl_panel .pulse { animation: stncl-pulse 1.8s ease infinite; }
    #__stncl_panel .slide-in { animation: stncl-slide 0.25s ease forwards; }
    /* Green shimmer on progress bar */
    @keyframes stncl-shimmer {
      0%   { background-position: -200% center; }
      100% { background-position:  200% center; }
    }
    #__st_bar.running {
      background: linear-gradient(90deg, #16a34a, #22c55e, #4ade80, #22c55e, #16a34a);
      background-size: 200% 100%;
      animation: stncl-shimmer 2s linear infinite;
    }
  `;
  document.head.appendChild(styleTag);

  // ── BUILD PANEL ──────────────────────────────────────────────────
  document.getElementById('__stncl_panel')?.remove();
  const panel = document.createElement('div');
  panel.id = '__stncl_panel';
  Object.assign(panel.style, {
    position: 'fixed', top: '18px', right: '18px',
    zIndex: '99999', width: '420px', maxHeight: '94vh',
    display: 'flex', flexDirection: 'column', overflow: 'hidden',
    borderRadius: '22px', background: 'var(--bg)',
    border: '1px solid var(--border)', boxShadow: 'var(--shadow)',
    userSelect: 'none', transition: 'box-shadow 0.3s, border-color 0.3s',
  });

  panel.innerHTML = `
    <!-- HEADER -->
    <div id="__st_header" class="drag-handle" style="
      background: linear-gradient(135deg, #15803d 0%, #16a34a 50%, #22c55e 100%);
      padding: 15px 16px;
      display: flex; justify-content: space-between; align-items: center;
      flex-shrink: 0; position: relative; overflow: hidden;
    ">
      <!-- Subtle mesh overlay -->
      <div style="position:absolute;inset:0;opacity:0.12;pointer-events:none;background:radial-gradient(ellipse at 10% 50%,rgba(255,255,255,0.3) 0%,transparent 60%),radial-gradient(ellipse at 90% 20%,rgba(255,255,255,0.2) 0%,transparent 55%);"></div>
      <div style="display:flex;align-items:center;gap:11px;position:relative;">
        <div style="
          width:38px;height:38px;
          background:rgba(255,255,255,0.22);
          border-radius:12px;
          display:flex;align-items:center;justify-content:center;
          font-size:18px;
          border:1px solid rgba(255,255,255,0.3);
          box-shadow:0 2px 8px rgba(0,0,0,0.1);
          flex-shrink:0;
        ">🔧</div>
        <div>
          <div style="color:white;font-weight:800;font-size:14.5px;letter-spacing:0.1px;line-height:1.2;">Stencil Updater</div>
          <div id="__st_hdr_sub" style="color:rgba(255,255,255,0.78);font-size:10.5px;font-weight:600;margin-top:1px;">Ready to run</div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:7px;position:relative;">
        <button id="__st_dark"  class="icon-btn" title="Toggle dark mode">🌙</button>
        <button id="__st_min"   class="icon-btn" title="Minimize / Expand" style="font-size:12px;">▲</button>
        <button id="__st_x"     class="icon-btn" title="Close">✕</button>
      </div>
    </div>

    <!-- MINIMIZED BAR -->
    <div class="mini-bar">
      <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
        <span class="chip" style="background:var(--ok-bg);color:var(--ok-c);border-color:var(--ok-bd);">✅ <b id="__mc_s">0</b></span>
        <span class="chip" style="background:var(--sk-bg);color:var(--sk-c);border-color:var(--sk-bd);">⏭ <b id="__mc_sk">0</b></span>
        <span class="chip" style="background:var(--er-bg);color:var(--er-c);border-color:var(--er-bd);">❌ <b id="__mc_e">0</b></span>
      </div>
      <div style="flex:1;margin:0 10px;">
        <div style="background:var(--border2);border-radius:999px;height:6px;overflow:hidden;">
          <div id="__mini_bar" style="height:100%;width:0%;background:linear-gradient(90deg,var(--green),var(--green2));border-radius:999px;transition:width 0.4s ease;"></div>
        </div>
      </div>
      <span id="__mini_pct" style="font-size:11px;font-weight:800;color:var(--text2);min-width:32px;text-align:right;">0%</span>
    </div>

    <!-- MAIN BODY -->
    <div class="main-body" style="padding:15px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;scrollbar-width:thin;">

      <!-- Resume Banner -->
      <div id="__st_resume_banner" style="display:none;" class="resume-banner slide-in">
        <div>
          <div style="font-weight:800;font-size:12px;color:#3b82f6;">📂 Session found</div>
          <div id="__st_resume_info" style="font-size:11px;color:var(--text2);margin-top:2px;font-weight:600;"></div>
        </div>
        <div style="display:flex;gap:7px;flex-shrink:0;">
          <button id="__st_resume" class="btn btn-blue" style="font-size:11px;padding:7px 13px;">▶ Resume</button>
          <button id="__st_clear_sess" class="btn btn-ghost" style="font-size:11px;padding:7px 10px;">✕ Clear</button>
        </div>
      </div>

      <!-- Stencil Input -->
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:11px;">
          <span class="lbl" style="margin:0;">Stencil Numbers</span>
          <span style="font-size:10px;font-weight:700;color:var(--text3);">ONE PER LINE</span>
        </div>
        <textarea id="__st_input" rows="5" placeholder="C0171290225&#10;R0208963324&#10;C0171290226"></textarea>
        <p id="__st_count" style="margin:7px 0 0;color:var(--text3);font-size:11px;font-weight:600;transition:color 0.25s;">0 stencils entered</p>
      </div>

      <!-- Speed Controls -->
      <div class="card">
        <span class="lbl">⚡ Speed Controls</span>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px 18px;">
          ${[
            { id:'__sl_sw', lbl:'__sl_sw_lbl', label:'Save Wait',       min:500,  max:8000,  step:250,  val:3000, div:1000 },
            { id:'__sl_bw', lbl:'__sl_bw_lbl', label:'Between Stencil', min:500,  max:6000,  step:250,  val:2000, div:1000 },
            { id:'__sl_sd', lbl:'__sl_sd_lbl', label:'Search Debounce', min:200,  max:2000,  step:100,  val:700,  div:1000 },
            { id:'__sl_pw', lbl:'__sl_pw_lbl', label:'Popup Timeout',   min:2000, max:15000, step:500,  val:8000, div:1000 },
          ].map(s => `
            <div>
              <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
                <span style="font-size:11px;font-weight:700;color:var(--text2);">${s.label}</span>
                <span id="${s.lbl}" style="font-size:11px;font-weight:800;color:var(--green);">${(s.val/s.div).toFixed(1)}s</span>
              </div>
              <input type="range" id="${s.id}" min="${s.min}" max="${s.max}" step="${s.step}" value="${s.val}">
            </div>
          `).join('')}
        </div>
        <div style="margin-top:12px;padding:8px 11px;background:var(--surface2);border-radius:10px;font-size:10.5px;color:var(--text3);font-weight:600;transition:background 0.25s;">
          💡 Lower values = faster. Increase on slow networks to avoid errors.
        </div>
      </div>

      <!-- Location Picker -->
      <div class="card">
        <span class="lbl">Target Location / Status</span>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${LOCATIONS.map((l, i) => `
            <label class="loc-pill">
              <input type="radio" name="__st_loc" value="${l}" ${i===0?'checked':''}> ${l}
            </label>
          `).join('')}
        </div>
      </div>

      <!-- Options -->
      <div class="card" style="display:flex;flex-direction:column;gap:10px;">
        <span class="lbl">Options</span>
        <label class="opt-card" style="background:var(--sk-bg);border-color:var(--sk-bd);">
          <input type="checkbox" id="__st_scrap">
          <span style="font-size:12px;color:var(--text2);line-height:1.5;">
            <b style="color:var(--text);display:block;margin-bottom:2px;">Auto-select Scrap Reason</b>
            <span style="color:var(--text3);font-size:11px;">When "Select Scrap Reason*" appears, auto-pick first option</span>
          </span>
        </label>
        <label class="opt-card" style="background:var(--ok-bg);border-color:var(--ok-bd);">
          <input type="checkbox" id="__st_skip_same" checked>
          <span style="font-size:12px;color:var(--text2);line-height:1.5;">
            <b style="color:var(--text);">Skip</b> stencils already at target location
          </span>
        </label>
      </div>

      <!-- Status Box -->
      <div id="__st_status" style="
        background:var(--ok-bg); border:1.5px solid var(--ok-bd);
        border-radius:14px; padding:13px 15px;
        font-size:12.5px; color:var(--green);
        font-weight:700; line-height:1.6; min-height:48px;
        display:flex; align-items:center; gap:10px;
        transition: background 0.3s, border-color 0.3s, color 0.3s;
      ">
        <span id="__st_status_icon" style="font-size:18px;flex-shrink:0;">🟢</span>
        <span id="__st_status_text">Ready. Add stencils above and press Start.</span>
      </div>

      <!-- Progress -->
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <span id="__st_prog_lbl" style="font-weight:800;font-size:12.5px;color:var(--text);">Progress: 0 / 0</span>
          <span id="__st_eta" style="font-size:11px;font-weight:700;color:var(--text3);">ETA: —</span>
        </div>
        <div style="background:var(--surface2);border-radius:999px;height:10px;overflow:hidden;box-shadow:inset 0 1px 3px rgba(0,0,0,0.08);">
          <div id="__st_bar" style="height:100%;width:0%;background:linear-gradient(90deg,var(--green),var(--green2));border-radius:999px;transition:width 0.4s ease;"></div>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:12px;gap:8px;">
          <span class="chip" style="background:var(--ok-bg);color:var(--ok-c);border-color:var(--ok-bd);">✅ <b id="__c_s">0</b> done</span>
          <span class="chip" style="background:var(--sk-bg);color:var(--sk-c);border-color:var(--sk-bd);">⏭ <b id="__c_sk">0</b> skipped</span>
          <span class="chip" style="background:var(--er-bg);color:var(--er-c);border-color:var(--er-bd);">❌ <b id="__c_e">0</b> errors</span>
        </div>
      </div>

      <!-- Action Buttons -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;">
        <button id="__st_start" class="btn btn-green"  style="grid-column:1/-1;font-size:14px;padding:13px;">▶ &nbsp;Start</button>
        <button id="__st_pause" class="btn btn-amber"   style="display:none;">⏸ Pause</button>
        <button id="__st_stop"  class="btn btn-red"    style="display:none;">⏹ Stop</button>
        <button id="__st_retry" class="btn btn-ghost"   style="display:none;grid-column:1/-1;">
          🔁 Retry Errors &nbsp;<span style="background:var(--er-bg);color:var(--er-c);border:1px solid var(--er-bd);padding:2px 8px;border-radius:999px;font-size:10.5px;" id="__retry_count">0</span>
        </button>
      </div>

      <!-- Secondary Actions -->
      <div style="display:flex;gap:9px;">
        <button id="__st_copy_fail" class="btn btn-ghost" style="flex:1;font-size:11.5px;">📋 Copy Failed</button>
        <button id="__st_dl"        class="btn btn-ghost" style="flex:1;font-size:11.5px;">⬇ Export CSV</button>
      </div>

      <!-- Activity Log -->
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <span class="lbl" style="margin:0;">Activity Log</span>
          <span id="__st_log_count" style="font-size:10px;color:var(--text3);font-weight:700;transition:color 0.25s;">0 entries</span>
        </div>
        <div id="__st_log" class="log-wrap">
          <div style="padding:18px;color:var(--text3);text-align:center;font-size:12px;font-weight:600;">No activity yet.</div>
        </div>
      </div>

    </div>
  `;
  document.body.appendChild(panel);

  // ── DRAGGABLE ────────────────────────────────────────────────────
  let drag = { on: false, ox: 0, oy: 0 };
  document.getElementById('__st_header').addEventListener('mousedown', e => {
    if (e.target.tagName === 'BUTTON') return;
    drag.on = true;
    const r = panel.getBoundingClientRect();
    drag.ox = e.clientX - r.left;
    drag.oy = e.clientY - r.top;
    panel.style.transition = 'box-shadow 0.3s, border-color 0.3s';
    panel.style.boxShadow = '0 32px 80px rgba(0,0,0,0.22), 0 6px 24px rgba(0,0,0,0.12)';
  });
  document.addEventListener('mousemove', e => {
    if (!drag.on) return;
    panel.style.left   = Math.max(0, Math.min(e.clientX - drag.ox, window.innerWidth  - panel.offsetWidth))  + 'px';
    panel.style.top    = Math.max(0, Math.min(e.clientY - drag.oy, window.innerHeight - panel.offsetHeight)) + 'px';
    panel.style.right  = 'auto';
    panel.style.bottom = 'auto';
  });
  document.addEventListener('mouseup', () => {
    if (!drag.on) return;
    drag.on = false;
    panel.style.boxShadow = 'var(--shadow)';
  });

  // ── DARK MODE ─────────────────────────────────────────────────────
  try { if (localStorage.getItem('__stncl_dark') === '1') { isDark = true; panel.classList.add('dark'); document.getElementById('__st_dark').textContent = '☀️'; } } catch(e) {}
  document.getElementById('__st_dark').onclick = () => {
    isDark = !isDark;
    panel.classList.toggle('dark', isDark);
    document.getElementById('__st_dark').textContent = isDark ? '☀️' : '🌙';
    try { localStorage.setItem('__stncl_dark', isDark ? '1' : '0'); } catch(e) {}
  };

  // ── MINIMIZE ──────────────────────────────────────────────────────
  document.getElementById('__st_min').onclick = () => {
    isMinimized = !isMinimized;
    panel.classList.toggle('minimized', isMinimized);
    document.getElementById('__st_min').textContent = isMinimized ? '▼' : '▲';
    panel.style.maxHeight = isMinimized ? 'none' : '94vh';
  };

  // ── SPEED SLIDERS ─────────────────────────────────────────────────
  [
    { id:'__sl_sw', lbl:'__sl_sw_lbl', set: v => POST_SAVE_WAIT       = v },
    { id:'__sl_bw', lbl:'__sl_bw_lbl', set: v => BETWEEN_STENCIL_WAIT = v },
    { id:'__sl_sd', lbl:'__sl_sd_lbl', set: v => POST_SEARCH_DEBOUNCE = v },
    { id:'__sl_pw', lbl:'__sl_pw_lbl', set: v => POPUP_OPEN_TIMEOUT   = v },
  ].forEach(({ id, lbl, set }) => {
    const el = document.getElementById(id);
    const lb = document.getElementById(lbl);
    el.addEventListener('input', () => {
      const v = parseInt(el.value);
      lb.textContent = (v / 1000).toFixed(1) + 's';
      set(v);
    });
  });

  // ── UI HELPERS ────────────────────────────────────────────────────
  const ui = {
    status: (msg, icon = '⚙️') => {
      const icon_el = document.getElementById('__st_status_icon');
      const text_el = document.getElementById('__st_status_text');
      if (icon_el) icon_el.textContent = icon;
      if (text_el) text_el.textContent = msg;
    },
    progress: (n, total) => {
      const pct = total ? Math.round(n / total * 100) : 0;
      const bar = document.getElementById('__st_bar');
      const lbl = document.getElementById('__st_prog_lbl');
      const mb  = document.getElementById('__mini_bar');
      const mp  = document.getElementById('__mini_pct');
      if (bar) bar.style.width = pct + '%';
      if (mb)  mb.style.width  = pct + '%';
      if (lbl) lbl.textContent = `Progress: ${n} / ${total}  (${pct}%)`;
      if (mp)  mp.textContent  = pct + '%';
      // Mini-bar counts mirror
      ['s','sk','e'].forEach(k => {
        const me = document.getElementById(`__mc_${k}`);
        const e  = document.getElementById(`__c_${k}`);
        if (me && e) me.textContent = e.textContent;
      });
    },
    eta: (avg, rem) => {
      const el = document.getElementById('__st_eta');
      if (!el) return;
      if (!avg || rem == null || rem === 0) { el.textContent = 'ETA: —'; return; }
      const s = Math.round(avg * rem / 1000);
      el.textContent = s > 59 ? `ETA: ${Math.floor(s/60)}m ${s%60}s` : `ETA: ${s}s`;
    },
    counts: () => {
      document.getElementById('__c_s').textContent  = counts.success;
      document.getElementById('__c_sk').textContent = counts.skipped;
      document.getElementById('__c_e').textContent  = counts.error;
      document.getElementById('__mc_s').textContent  = counts.success;
      document.getElementById('__mc_sk').textContent = counts.skipped;
      document.getElementById('__mc_e').textContent  = counts.error;
    }
  };

  function updateRetryBtn() {
    const errList = [...new Set(log.filter(e => e.status === 'ERROR').map(e => e.stencil))];
    const btn = document.getElementById('__st_retry');
    const cnt = document.getElementById('__retry_count');
    if (btn) btn.style.display = (!isRunning && errList.length) ? 'flex' : 'none';
    if (cnt) cnt.textContent = errList.length;
  }

  function renderLog() {
    const d = document.getElementById('__st_log');
    if (!d) return;
    const lc = document.getElementById('__st_log_count');
    if (lc) lc.textContent = `${log.length} entr${log.length !== 1 ? 'ies' : 'y'}`;
    if (!log.length) {
      d.innerHTML = '<div style="padding:18px;color:var(--text3);text-align:center;font-size:12px;font-weight:600;">No activity yet.</div>';
      return;
    }
    const sty = {
      SUCCESS: { bg:'var(--ok-bg)', bd:'var(--ok-c)', col:'var(--ok-c)', icon:'✅' },
      SKIPPED: { bg:'var(--sk-bg)', bd:'var(--sk-c)', col:'var(--sk-c)', icon:'⏭' },
      ERROR  : { bg:'var(--er-bg)', bd:'var(--er-c)', col:'var(--er-c)', icon:'❌' },
    };
    d.innerHTML = [...log].reverse().map(e => {
      const s = sty[e.status] || { bg:'var(--surface)', bd:'var(--border)', col:'var(--text2)', icon:'•' };
      return `
        <div class="log-row" style="background:${s.bg};border-left:3px solid ${s.col};">
          <div>
            <span style="color:var(--text3);font-size:10px;">${e.time}</span>
            <b style="color:var(--text);"> ${e.stencil}</b>
            ${e.prevLoc ? `<span style="color:var(--text3);"> ← ${e.prevLoc}</span>` : ''}
            ${e.took ? `<span style="color:var(--text3);font-size:10px;"> · ${e.took}s</span>` : ''}
            ${e.reason ? `<div style="color:var(--text3);font-size:10px;margin-top:2px;line-height:1.4;">${e.reason}</div>` : ''}
          </div>
          <span style="font-weight:800;color:${s.col};font-size:10.5px;flex-shrink:0;text-align:right;">${s.icon}<br><span style="font-size:9.5px;">${e.status}</span></span>
        </div>
      `;
    }).join('');
    updateRetryBtn();
  }

  // ── SESSION RESTORE ───────────────────────────────────────────────
  const savedSession = loadSession();
  if (savedSession?.stencils?.length && savedSession.index < savedSession.stencils.length) {
    const remaining = savedSession.stencils.length - savedSession.index;
    document.getElementById('__st_resume_banner').style.display = 'flex';
    const savedTime = new Date(savedSession.savedAt);
    document.getElementById('__st_resume_info').textContent =
      `${remaining} stencil${remaining !== 1 ? 's' : ''} left  ·  Saved ${savedTime.toLocaleTimeString()}`;
    document.getElementById('__st_input').value =
      savedSession.stencils.slice(savedSession.index).join('\n');
    const n = savedSession.stencils.length - savedSession.index;
    document.getElementById('__st_count').textContent = `${n} stencil${n !== 1 ? 's' : ''} entered`;
    log    = savedSession.log    || [];
    counts = savedSession.counts || { success:0, skipped:0, error:0 };
    if (savedSession.loc) {
      const r = document.querySelector(`input[name="__st_loc"][value="${savedSession.loc}"]`);
      if (r) r.checked = true;
    }
    renderLog(); ui.counts(); updateRetryBtn();
  }
  document.getElementById('__st_clear_sess').onclick = () => {
    clearSession();
    document.getElementById('__st_resume_banner').style.display = 'none';
    document.getElementById('__st_input').value = '';
    document.getElementById('__st_count').textContent = '0 stencils entered';
    log = []; counts = { success:0, skipped:0, error:0 };
    renderLog(); ui.counts(); updateRetryBtn();
  };
  document.getElementById('__st_resume').onclick = () => {
    document.getElementById('__st_resume_banner').style.display = 'none';
    document.getElementById('__st_start').click();
  };

  // ── EVENT WIRING ──────────────────────────────────────────────────
  document.getElementById('__st_input').addEventListener('input', function() {
    const n = this.value.split('\n').map(s => s.trim()).filter(Boolean).length;
    document.getElementById('__st_count').textContent = `${n} stencil${n !== 1 ? 's' : ''} entered`;
  });

  document.getElementById('__st_x').onclick = () => {
    shouldStop = true; panel.remove();
    document.getElementById('__stncl_style')?.remove();
  };

  document.getElementById('__st_dl').onclick = () => {
    if (!log.length) { ui.status('No log entries yet.', '⚠️'); return; }
    const csv = [
      'Timestamp,Stencil No,Previous Location,Status,Reason,Time(s)',
      ...log.map(e => `"${e.time}","${e.stencil}","${e.prevLoc}","${e.status}","${e.reason}","${e.took}"`)
    ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type:'text/csv' }));
    a.download = `stencil_log_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    ui.status('CSV downloaded!', '⬇');
  };

  document.getElementById('__st_copy_fail').onclick = () => {
    const failed = [...new Set(log.filter(e => e.status === 'ERROR').map(e => e.stencil))];
    if (!failed.length) { ui.status('No failed stencils to copy.', '✅'); return; }
    const copy = text => {
      try { navigator.clipboard.writeText(text).catch(() => fallback(text)); }
      catch(e) { fallback(text); }
      function fallback(t) {
        const ta = document.createElement('textarea');
        ta.value = t; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); document.body.removeChild(ta);
      }
    };
    copy(failed.join('\n'));
    ui.status(`Copied ${failed.length} failed stencil${failed.length > 1 ? 's' : ''} to clipboard!`, '📋');
  };

  document.getElementById('__st_pause').onclick = function() {
    isPaused = !isPaused;
    this.innerHTML = isPaused ? '▶ Resume' : '⏸ Pause';
    this.className = isPaused ? 'btn btn-green' : 'btn btn-amber';
    ui.status(isPaused ? 'Paused. Click Resume to continue.' : 'Resuming...', isPaused ? '⏸' : '▶');
    document.getElementById('__st_hdr_sub').textContent = isPaused ? 'Paused' : 'Running';
  };

  document.getElementById('__st_stop').onclick = () => {
    shouldStop = true;
    ui.status('Stopping after current stencil...', '⏹');
  };

  document.getElementById('__st_retry').onclick = () => {
    if (isRunning) return;
    const failed = [...new Set(log.filter(e => e.status === 'ERROR').map(e => e.stencil))];
    if (!failed.length) return;
    // Remove error entries from log, reset error count, refill textarea
    log = log.filter(e => !(e.status === 'ERROR' && failed.includes(e.stencil)));
    counts.error = 0;
    document.getElementById('__st_input').value = failed.join('\n');
    document.getElementById('__st_count').textContent = `${failed.length} stencil${failed.length !== 1 ? 's' : ''} entered`;
    renderLog(); ui.counts(); updateRetryBtn();
    document.getElementById('__st_start').click();
  };

  // ── MAIN RUN LOOP ─────────────────────────────────────────────────
  async function runStencils(stencils, location, autoScrap, skipSame) {
    shouldStop = false; isPaused = false; isRunning = true;
    timings = [];
    sessionStencils = stencils; sessionIndex = 0;

    document.getElementById('__st_start').style.display = 'none';
    document.getElementById('__st_pause').style.display = 'flex';
    document.getElementById('__st_stop').style.display  = 'flex';
    document.getElementById('__st_retry').style.display = 'none';
    document.getElementById('__st_hdr_sub').textContent = `Running — ${location}`;
    document.getElementById('__st_hdr_sub').classList.add('pulse');
    document.getElementById('__st_bar').classList.add('running');

    ui.progress(0, stencils.length);
    ui.status(`Starting ${stencils.length} stencil${stencils.length !== 1 ? 's' : ''} → ${location}`, '🚀');

    console.log(`%c🔧 Stencil Updater — ${stencils.length} stencils → ${location}`, 'color:green;font-weight:bold;font-size:14px');
    console.log(`PostSaveWait:${POST_SAVE_WAIT}ms | BetweenWait:${BETWEEN_STENCIL_WAIT}ms | Debounce:${POST_SEARCH_DEBOUNCE}ms | MaxRetries:${MAX_SEARCH_RETRIES}`);

    for (let i = 0; i < stencils.length; i++) {
      sessionIndex = i; saveSession();
      if (shouldStop) { ui.status('Stopped by user.', '⏹'); break; }
      while (isPaused && !shouldStop) await wait(500);
      if (shouldStop) break;

      const t0  = Date.now();
      const res = await processStencil(stencils[i], location, autoScrap, skipSame);
      const took = ((Date.now() - t0) / 1000).toFixed(1);

      // Stamp timing on the log entry created by processStencil
      if (log.length) log[log.length - 1].took = took;

      counts[res === 'success' ? 'success' : res === 'skipped' ? 'skipped' : 'error']++;
      ui.counts();
      timings.push(Date.now() - t0 + BETWEEN_STENCIL_WAIT);
      const avg = timings.reduce((a, b) => a + b, 0) / timings.length;
      ui.progress(i + 1, stencils.length);
      ui.eta(avg, stencils.length - i - 1);
      renderLog();

      if (i < stencils.length - 1 && !shouldStop) await wait(BETWEEN_STENCIL_WAIT);
    }

    sessionIndex = stencils.length; saveSession();
    isRunning = false; isPaused = false;

    document.getElementById('__st_bar').classList.remove('running');
    document.getElementById('__st_hdr_sub').classList.remove('pulse');
    document.getElementById('__st_hdr_sub').textContent = 'Finished';
    document.getElementById('__st_start').style.display = 'flex';
    document.getElementById('__st_pause').style.display = 'none';
    document.getElementById('__st_stop').style.display  = 'none';
    document.getElementById('__st_pause').innerHTML  = '⏸ Pause';
    document.getElementById('__st_pause').className  = 'btn btn-amber';
    updateRetryBtn();

    const summary = `Done — ${counts.success} updated, ${counts.skipped} skipped, ${counts.error} errors`;
    ui.status(summary, counts.error ? '⚠️' : '✅');
    ui.eta(null, null);

    console.log(`%c\n✅ ${summary}`, 'color:green;font-weight:bold;font-size:14px');
    console.table(log.map(e => ({ Stencil:e.stencil, 'Prev Loc':e.prevLoc, Status:e.status, 'Time(s)':e.took, Reason:e.reason })));

    if ('Notification' in window && Notification.permission === 'granted')
      new Notification('Stencil Updater Complete', { body: `✅ ${summary}` });
  }

  // ── START BUTTON ──────────────────────────────────────────────────
  document.getElementById('__st_start').onclick = async () => {
    if (isRunning) return;
    const rawLines = document.getElementById('__st_input').value
      .split('\n').map(s => s.trim().toUpperCase()).filter(Boolean);
    const seen = new Set(), dupes = [];
    const stencils = rawLines.filter(s => {
      if (seen.has(s)) { dupes.push(s); return false; }
      seen.add(s); return true;
    });
    if (!stencils.length) return ui.status('Please enter at least one stencil number.', '⚠️');
    const location = document.querySelector('input[name="__st_loc"]:checked')?.value;
    if (!location) return ui.status('Please select a target location.', '⚠️');
    const autoScrap = document.getElementById('__st_scrap').checked;
    const skipSame  = document.getElementById('__st_skip_same').checked;
    if (dupes.length) console.warn(`%cDuplicates removed: ${dupes.join(', ')}`, 'color:orange');
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    // Fresh run: reset log and counts
    log = []; timings = []; counts = { success:0, skipped:0, error:0 };
    renderLog(); ui.counts(); updateRetryBtn();
    await runStencils(stencils, location, autoScrap, skipSame);
  };

})();