(function () {
  'use strict';

  if (document.getElementById('__stencil_bot__')) {
    alert('Stencil Bot is already running! Close the existing one first.');
    return;
  }

  // ═══════════════════════════════════════════════════════════════
  //  UTILITIES
  // ═══════════════════════════════════════════════════════════════
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const waitFor = (predicate, timeout = 12000, poll = 350) =>
    new Promise((resolve, reject) => {
      const t0 = Date.now();
      (function tick() {
        const v = predicate();
        if (v) return resolve(v);
        if (Date.now() - t0 > timeout) return reject(new Error('Timeout waiting for condition'));
        setTimeout(tick, poll);
      })();
    });

  function setReactValue(input, value) {
    try {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } catch {
      input.value = value;
    }
  }

  function beep(freq = 880, dur = 0.25, vol = 0.2) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = freq;
      g.gain.setValueAtTime(vol, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      o.start(); o.stop(ctx.currentTime + dur);
    } catch {}
  }

  function escHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ═══════════════════════════════════════════════════════════════
  //  STATE
  // ═══════════════════════════════════════════════════════════════
  const S = {
    running: false, paused: false, stopped: false,
    currentIndex: 0,
    wrongList: [], rightList: [],
    done: 0, skipped: 0,
    errors: [],
    logs: [],
    minimized: false,
    activeTab: 'setup',
    startTime: null,
    searchWait: 2500,
    loadWait: 1000,
    popupWait: 1500,
    afterSaveWait: 1200,
    retryMax: 2,
    dryRun: false,
    stepThrough: false,
    _pauseResolve: null,
    _stepResolve: null,
  };

  // ═══════════════════════════════════════════════════════════════
  //  PAGE SELECTORS
  // ═══════════════════════════════════════════════════════════════
  function getSearchInput() {
    return document.querySelector('input[placeholder="Search Here"]')
        || document.querySelector('input[type="search"]');
  }

  function isDataLoaded() {
    const txt = document.body.innerText || "";
    return txt.includes("Enroll Customer:") || txt.includes("KM Covered:");
  }

  function isNotFound() {
    const txt = document.body.innerText || "";
    if (txt.includes('No Stencil Found')) return true;
    const els = document.querySelectorAll('.text-center');
    for (const el of els) {
      if (el.innerText && el.innerText.trim().includes('No Stencil Found')) return true;
    }
    return false;
  }

  function getEditButton() {
    const svgs = document.querySelectorAll('svg[viewBox="0 0 576 512"]');
    for (const svg of svgs) {
      const btn = svg.closest('button');
      if (btn) return btn;
    }
    const btns = document.querySelectorAll('button');
    for (const btn of btns) {
      if (btn.querySelector('svg') && (btn.className || '').includes('green')) return btn;
    }
    return null;
  }

  function getPopup() {
    return document.querySelector("div.fixed.z-50");
  }

  function getStencilInput() {
    const popup = getPopup();
    if (!popup) return null;
    return popup.querySelector('input[name="newStencilNo"]');
  }

  function getSaveButton() {
    const popup = getPopup();
    if (!popup) return null;
    return [...popup.querySelectorAll("button")]
      .find(btn => btn.innerText?.trim() === "Save Changes") || null;
  }

  function getCloseButton() {
    const popup = getPopup();
    if (!popup) return null;
    return popup.querySelector("button.absolute.top-0.right-0");
  }

  function safeClosePopup() {
    try { const c = getCloseButton(); if (c) c.click(); } catch {}
  }

  // ═══════════════════════════════════════════════════════════════
  //  CORE AUTOMATION
  // ═══════════════════════════════════════════════════════════════
  async function processStencil(wrong, right, index) {
    const label = `[${index + 1}/${S.wrongList.length}]`;

    if (S.dryRun) {
      log(`🔵 DRY RUN ${label} ${wrong} → ${right}`, 'info');
      await sleep(600);
      return 'done';
    }

    const searchInput = getSearchInput();
    if (!searchInput) throw new Error('Search input not found on page');

    log(`🔍 ${label} Searching: ${wrong}`, 'info');
    searchInput.focus();

    setReactValue(searchInput, "");
    await sleep(50);
    setReactValue(searchInput, wrong);

    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    searchInput.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));

    updateStatus(`Searching ${wrong}...`);
    await sleep(S.searchWait);

    try {
      await waitFor(() => isDataLoaded() || isNotFound(), 12000, 350);
    } catch {
      throw new Error('Page did not respond after search timeout');
    }

    if (isNotFound()) {
      log(`🔴 ${label} NOT FOUND: ${wrong}`, 'warn');
      return 'not_found';
    }

    await sleep(S.loadWait);
    if (!isDataLoaded()) throw new Error('Data did not load properly');
    log(`✅ ${label} Data loaded`, 'info');

    const editBtn = getEditButton();
    if (!editBtn) throw new Error('Edit button not found on page');
    editBtn.click();
    log(`🖊 ${label} Clicked Edit`, 'info');

    updateStatus(`Waiting for popup...`);
    await sleep(S.popupWait);

    await waitFor(getPopup, 8000, 300).catch(() => {
      throw new Error('Edit popup did not appear within 8s');
    });

    log(`📋 ${label} Popup open`, 'info');

    await sleep(300);

    const stencilInput = getStencilInput();
    if (!stencilInput) throw new Error('Stencil input not found in popup');

    stencilInput.removeAttribute('disabled');
    stencilInput.removeAttribute('readonly');
    stencilInput.focus();
    await sleep(200);

    setReactValue(stencilInput, right);
    await sleep(300);

    log(`✏️ ${label} Set stencil → ${right}`, 'info');
    updateStatus(`Saving...`);

    const saveBtn = getSaveButton();
    if (!saveBtn) throw new Error('Save button not found in popup');
    if (saveBtn.disabled) throw new Error('Save button is disabled');
    saveBtn.click();

    log(`💾 ${label} Save clicked`, 'info');

    await sleep(S.afterSaveWait);
    safeClosePopup();
    await sleep(400);

    return 'done';
  }

  // ═══════════════════════════════════════════════════════════════
  //  RUN LOOP
  // ═══════════════════════════════════════════════════════════════
  async function runAutomation(startIndex = 0) {
    S.running = true; S.paused = false; S.stopped = false;
    S.startTime = Date.now();
    setControlState('running');

    log(`▶ Started: ${S.wrongList.length} stencils | Dry Run: ${S.dryRun}`, 'success');

    for (let i = startIndex; i < S.wrongList.length; i++) {
      if (S.stopped) { log('⏹ Stopped by user.', 'warn'); break; }

      if (S.paused) {
        updateStatus('Paused...');
        log('⏸ Paused', 'warn');
        await new Promise(res => { S._pauseResolve = res; });
        if (S.stopped) break;
        log('▶ Resumed', 'success');
      }

      S.currentIndex = i;
      highlightRow(i);

      const wrong = (S.wrongList[i] || '').trim();
      const right  = (S.rightList[i] || '').trim();

      if (!wrong || !right) {
        log(`⚠ Row ${i + 1}: blank entry, skipping`, 'warn');
        S.skipped++;
        updateCounts();
        continue;
      }

      if (wrong === right) {
        log(`⊘ Row ${i + 1}: Wrong = Right (${wrong}), skipping`, 'skip');
        S.skipped++;
        updateCounts();
        continue;
      }

      updateStatus(`Processing ${i + 1}/${S.wrongList.length}: ${wrong}`);

      let attempt = 0, succeeded = false;
      while (attempt <= S.retryMax && !succeeded && !S.stopped) {
        if (attempt > 0) {
          log(`↺ Retry ${attempt}/${S.retryMax}: ${wrong}`, 'warn');
          updateStatus(`Retry ${attempt} for ${wrong}...`);
          await sleep(2000);
        }
        try {
          const result = await processStencil(wrong, right, i);
          if (result === 'done') {
            log(`✅ Done [${i + 1}]: ${wrong} → ${right}`, 'success');
            beep(880);
            S.done++;
            succeeded = true;
          } else if (result === 'not_found') {
            S.errors.push({ index: i, wrong, right, reason: 'Not found on page' });
            beep(330);
            succeeded = true;
          }
        } catch (err) {
          log(`❌ Error [${i + 1}] attempt ${attempt + 1}: ${err.message}`, 'error');
          safeClosePopup();
          attempt++;
          if (attempt > S.retryMax) {
            S.errors.push({ index: i, wrong, right, reason: err.message });
            beep(220, 0.4);
          }
        }
      }

      updateCounts();
      updateErrorList();

      if (S.stepThrough && i < S.wrongList.length - 1 && !S.stopped) {
        updateStatus('Step mode: click Next to continue');
        log('🔍 Step mode: waiting...', 'info');
        await new Promise(res => { S._stepResolve = res; });
      }
    }

    if (!S.stopped) {
      beep(660, 0.15);
      await sleep(150);
      beep(880, 0.25);
      log(`🏁 Finished! ✓ Done: ${S.done} | ⊘ Skipped: ${S.skipped} | ✗ Errors: ${S.errors.length}`, 'success');
      updateStatus('Completed!');
    }

    S.running = false;
    setControlState('idle');
  }

  async function retrySingle(errIdx) {
    const e = S.errors[errIdx];
    if (!e || S.running) return;

    log(`↺ Retrying: ${e.wrong} → ${e.right}`, 'info');
    S.running = true;
    setControlState('running');

    try {
      const result = await processStencil(e.wrong, e.right, e.index);
      if (result === 'done') {
        log(`✅ Retry success: ${e.wrong}`, 'success');
        S.done++;
        S.errors.splice(errIdx, 1);
        beep(880);
      } else {
        log(`🔴 Still not found: ${e.wrong}`, 'warn');
      }
    } catch (err) {
      log(`❌ Retry failed: ${err.message}`, 'error');
      S.errors[errIdx].reason = err.message;
    }

    S.running = false;
    setControlState('idle');
    updateCounts();
    updateErrorList();
  }

  async function retryAll() {
    if (S.running || !S.errors.length) return;

    const snapshot = [...S.errors];
    S.errors = [];

    S.running = true;
    setControlState('running');
    log(`↺ Retrying all ${snapshot.length} errors`, 'info');

    for (let idx = 0; idx < snapshot.length; idx++) {
      const e = snapshot[idx];
      if (S.stopped) break;

      if (S.paused) {
        await new Promise(res => { S._pauseResolve = res; });
        if (S.stopped) break;
      }

      try {
        const result = await processStencil(e.wrong, e.right, e.index);
        if (result === 'done') {
          S.done++;
          log(`✅ ${e.wrong}`, 'success');
          beep(880);
        } else {
          S.errors.push({ ...e, reason: 'Not found on page' });
        }
      } catch (err) {
        S.errors.push({ ...e, reason: err.message });
        log(`❌ ${e.wrong}: ${err.message}`, 'error');
      }

      updateCounts();
      updateErrorList();
    }

    S.running = false;
    setControlState('idle');
    log('↺ Retry-all done', 'success');
  }

  // ═══════════════════════════════════════════════════════════════
  //  UI HELPERS
  // ═══════════════════════════════════════════════════════════════
  function updateCounts() {
    const total = S.wrongList.length;
    const proc  = S.done + S.skipped + S.errors.length;
    const pend  = Math.max(0, total - proc);
    const pct   = total ? Math.round((proc / total) * 100) : 0;

    setText('sb-c-done', S.done);
    setText('sb-c-skip', S.skipped);
    setText('sb-c-err', S.errors.length);
    setText('sb-c-pending', pend);
    setText('sb-c-total', total);
    setText('sb-pct', pct + '%');

    const pbar = ge('sb-pbar-fill');
    if (pbar) pbar.style.width = pct + '%';

    if (S.startTime && S.done > 0) {
      const elapsed = (Date.now() - S.startTime) / 1000;
      const rate    = S.done / elapsed;
      const eta     = rate > 0 ? Math.round(pend / rate) : '?';
      setText('sb-eta', pend > 0 ? `~${eta}s left` : '');
    } else {
      setText('sb-eta', '');
    }

    const mpbar = ge('sb-mini-fill');
    if (mpbar) mpbar.style.width = pct + '%';
    setText('sb-mini-stat', `✓${S.done}  ⊘${S.skipped}  ✗${S.errors.length}  ⏳${pend}`);
  }

  function setText(id, val) { const el = ge(id); if (el) el.textContent = val; }
  function ge(id) { return document.getElementById(id); }

  function updateStatus(msg) { setText('sb-status', msg); }

  function log(msg, type = 'info') {
    const t = new Date().toLocaleTimeString('en-IN', { hour12: false });
    S.logs.unshift({ t, msg, type });
    if (S.logs.length > 500) S.logs.pop();

    const container = ge('sb-logs');
    if (!container) return;

    const div = document.createElement('div');
    div.className = `sb-le sb-le-${type}`;
    div.innerHTML = `<span class="sb-lt">${t}</span>${escHtml(msg)}`;
    container.prepend(div);

    while (container.children.length > 200)
      container.removeChild(container.lastChild);
  }

  function updateErrorList() {
    const el = ge('sb-err-list');
    if (!el) return;

    if (!S.errors.length) {
      el.innerHTML = '<div class="sb-noerr">No errors — all clear ✓</div>';
      setText('sb-etab-c', '');
      setText('sb-errsummary', '');
      return;
    }

    el.innerHTML = '';
    S.errors.forEach((e, i) => {
      const row = document.createElement('div');
      row.className = 'sb-err-row';
      row.innerHTML = `
        <span class="sb-err-num">${e.index + 1}</span>
        <span class="sb-err-bad">${escHtml(e.wrong)}</span>
        <span class="sb-err-arrow">→</span>
        <span class="sb-err-good">${escHtml(e.right)}</span>
        <span class="sb-err-reason">${escHtml(e.reason)}</span>
        <button class="sb-retry-one" data-i="${i}">↺</button>
      `;
      el.appendChild(row);
    });

    el.querySelectorAll('.sb-retry-one').forEach(b => {
      b.onclick = () => retrySingle(parseInt(b.dataset.i));
    });

    setText('sb-etab-c', ` (${S.errors.length})`);
    setText('sb-errsummary', `${S.errors.length} error(s) total`);
  }

  function highlightRow(i) {
    document.querySelectorAll('.sb-pair-row').forEach(r => r.classList.remove('sb-pair-active'));
    const r = ge(`sb-pr-${i}`);
    if (r) {
      r.classList.add('sb-pair-active');
      r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function buildPairList() {
    const container = ge('sb-pairs');
    if (!container) return;

    if (!S.wrongList.length) {
      container.innerHTML = '<div class="sb-noerr">Paste stencils above and click Parse →</div>';
      return;
    }

    container.innerHTML = S.wrongList.map((w, i) => {
      const r = S.rightList[i] || '';
      const same = w.trim() === r.trim() ? 'sb-pair-same' : '';
      const missing = !r.trim() ? 'sb-pair-missing' : '';

      return `
        <div class="sb-pair-row ${same} ${missing}" id="sb-pr-${i}">
          <span class="sb-pr-num">${i + 1}</span>
          <span class="sb-pr-w">${escHtml(w)}</span>
          <span class="sb-pr-arr">→</span>
          <span class="sb-pr-r">${escHtml(r)}</span>
          ${same ? '<span class="sb-pr-tag same">SAME</span>' : ''}
          ${missing ? '<span class="sb-pr-tag miss">MISSING</span>' : ''}
        </div>`;
    }).join('');
  }

  function setControlState(state) {
    const run = ge('sb-run');
    const pause = ge('sb-pause');
    const stop = ge('sb-stop');
    const step = ge('sb-nextstep');

    if (state === 'running') {
      if (run) { run.disabled = true; run.textContent = '▶ Running...'; }
      if (pause) { pause.disabled = false; pause.textContent = '⏸ Pause'; }
      if (stop) stop.disabled = false;
      if (step) step.style.display = S.stepThrough ? 'inline-flex' : 'none';
    } else {
      if (run) { run.disabled = false; run.textContent = '▶ Run'; }
      if (pause) { pause.disabled = true; pause.textContent = '⏸ Pause'; }
      if (stop) stop.disabled = true;
      if (step) step.style.display = 'none';
    }
  }

  function showTab(name) {
    S.activeTab = name;
    ['setup','run','logs','errors'].forEach(t => {
      const p = ge(`sb-tab-${t}`);
      const b = ge(`sb-tbtn-${t}`);
      if (p) p.style.display = t === name ? 'flex' : 'none';
      if (b) b.classList.toggle('sb-tbtn-active', t === name);
    });
    if (name === 'errors') updateErrorList();
  }

  function toggleMinimize() {
    S.minimized = !S.minimized;
    const body = ge('sb-body');
    const mini = ge('sb-mini');
    const minBtn = ge('sb-minbtn');
    if (body) body.style.display = S.minimized ? 'none' : 'flex';
    if (mini) mini.style.display = S.minimized ? 'flex' : 'none';
    if (minBtn) minBtn.textContent = S.minimized ? '⤢' : '⤡';
  }

  // ═══════════════════════════════════════════════════════════════
  //  CSS + THEME
  // ═══════════════════════════════════════════════════════════════
  const CSS = `
    :root{
      --sb-bg:#0f1117;
      --sb-border:#2a2d3a;
      --sb-text:#c8ccd8;
      --sb-panel:#161921;
      --sb-panel2:#1e293b;
      --sb-muted:#64748b;
      --sb-green:#4ade80;
      --sb-red:#f87171;
      --sb-logbg:#080b11;
    }
    #__stencil_bot__.light{
      --sb-bg:#ffffff;
      --sb-border:#d1d5db;
      --sb-text:#111827;
      --sb-panel:#f9fafb;
      --sb-panel2:#e5e7eb;
      --sb-muted:#6b7280;
      --sb-green:#16a34a;
      --sb-red:#dc2626;
      --sb-logbg:#f3f4f6;
    }

    #__stencil_bot__ {
      all: initial;
      position: fixed;
      top: 60px;
      right: 20px;
      z-index: 2147483647;
      width: 680px;
      max-width: 96vw;
      max-height: 92vh;
      background: var(--sb-bg);
      border: 1px solid var(--sb-border);
      border-radius: 10px;
      box-shadow: 0 24px 64px rgba(0,0,0,0.35);
      font-family: Consolas, monospace;
      font-size: 12px;
      color: var(--sb-text);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      resize: both;
    }

    #sb-header {
      display:flex;align-items:center;gap:8px;
      background:var(--sb-panel);
      border-bottom:1px solid var(--sb-border);
      padding:0 12px;height:40px;
      cursor:grab;user-select:none;flex-shrink:0;
    }
    #sb-header:active{cursor:grabbing;}
    .sb-logo{font-size:15px;font-weight:700;color:var(--sb-green);letter-spacing:1px;margin-right:4px;}
    .sb-title{font-size:11px;color:var(--sb-muted);flex:1;}
    .sb-hbtn{all:unset;width:26px;height:26px;border-radius:5px;display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:13px;color:var(--sb-muted);}
    .sb-hbtn:hover{background:var(--sb-panel2);color:var(--sb-text);}
    .sb-hbtn.close:hover{background:#7f1d1d;color:#fca5a5;}

    #sb-mini{display:none;align-items:center;gap:10px;padding:6px 12px;background:var(--sb-bg);}
    .sb-mini-bar-wrap{flex:1;height:6px;background:var(--sb-panel2);border-radius:3px;overflow:hidden;}
    #sb-mini-fill{height:100%;background:linear-gradient(90deg,var(--sb-green),#86efac);width:0%;transition:width .4s ease;}
    #sb-mini-stat{font-size:11px;color:var(--sb-muted);white-space:nowrap;}

    #sb-body{display:flex;flex-direction:column;flex:1;overflow:hidden;min-height:0;}
    .sb-tabs{display:flex;gap:2px;padding:8px 12px 0;background:var(--sb-bg);flex-shrink:0;}
    .sb-tbtn{all:unset;padding:5px 14px;border-radius:6px 6px 0 0;font-size:11px;color:var(--sb-muted);cursor:pointer;border-bottom:2px solid transparent;}
    .sb-tbtn:hover{color:var(--sb-text);background:var(--sb-panel);}
    .sb-tbtn-active{color:var(--sb-green)!important;background:var(--sb-panel)!important;border-bottom-color:var(--sb-green)!important;}

    .sb-panel{flex:1;display:flex;flex-direction:column;overflow:hidden;padding:12px;gap:10px;min-height:0;}
    .sb-lists-row{display:grid;grid-template-columns:1fr 1fr;gap:10px;}
    .sb-list-col label{display:block;font-size:10px;color:var(--sb-muted);text-transform:uppercase;letter-spacing:.8px;margin-bottom:5px;}
    .sb-list-col label span{float:right;background:var(--sb-panel2);padding:1px 6px;border-radius:3px;font-size:10px;}
    .sb-list-col label span.wrong{color:var(--sb-red);}
    .sb-list-col label span.right{color:var(--sb-green);}

    .sb-ta{
      width:100%;height:140px;background:var(--sb-panel);
      border:1px solid var(--sb-border);border-radius:6px;
      color:var(--sb-text);font-family:inherit;font-size:11.5px;
      padding:8px 10px;resize:vertical;outline:none;box-sizing:border-box;line-height:1.6;
    }
    .sb-ta:focus{border-color:var(--sb-green);}
    .sb-ta.wrong:focus{border-color:var(--sb-red);}

    .sb-info{flex:1;font-size:11px;color:var(--sb-muted);}

    #sb-pairs{flex:1;overflow-y:auto;background:var(--sb-panel);border:1px solid var(--sb-border);border-radius:6px;}
    .sb-pair-row{display:flex;align-items:center;gap:8px;padding:4px 10px;border-bottom:1px solid var(--sb-panel2);font-size:11px;}
    .sb-pair-row:hover{background:var(--sb-panel2);}
    .sb-pair-active{background:#0f2d1a!important;border-left:3px solid var(--sb-green);}
    #__stencil_bot__.light .sb-pair-active{background:#dcfce7!important;}
    .sb-pair-same{opacity:.55;}
    .sb-pair-missing .sb-pr-r{color:var(--sb-red);}
    .sb-pr-num{width:28px;color:var(--sb-muted);font-size:10px;text-align:right;flex-shrink:0;}
    .sb-pr-w{flex:1;color:var(--sb-red);}
    .sb-pr-arr{color:var(--sb-muted);}
    .sb-pr-r{flex:1;color:var(--sb-green);}
    .sb-pr-tag{font-size:9px;padding:1px 5px;border-radius:3px;text-transform:uppercase;}
    .sb-pr-tag.same{background:#431407;color:#fb923c;}
    .sb-pr-tag.miss{background:#450a0a;color:#f87171;}

    .sb-settings-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
    .sb-sfield{display:flex;flex-direction:column;gap:2px;}
    .sb-sfield label{font-size:10px;color:var(--sb-muted);white-space:nowrap;}
    .sb-sfield input[type="number"]{
      width:68px;background:var(--sb-panel);
      border:1px solid var(--sb-border);border-radius:4px;
      color:var(--sb-text);font-family:inherit;font-size:11px;
      padding:3px 6px;outline:none;
    }
    .sb-sfield input[type="number"]:focus{border-color:var(--sb-green);}
    .sb-toggle{display:flex;align-items:center;gap:4px;cursor:pointer;font-size:11px;color:var(--sb-muted);user-select:none;}
    .sb-toggle input{cursor:pointer;accent-color:var(--sb-green);}

    .sb-progress-wrap{background:var(--sb-panel);border:1px solid var(--sb-border);border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:10px;}
    .sb-pbar-track{height:8px;background:var(--sb-panel2);border-radius:4px;overflow:hidden;}
    #sb-pbar-fill{height:100%;background:linear-gradient(90deg,#16a34a,var(--sb-green),#86efac);width:0%;border-radius:4px;transition:width .5s ease;}
    .sb-stats-row{display:flex;gap:6px;flex-wrap:wrap;}
    .sb-stat{flex:1;background:var(--sb-bg);border:1px solid var(--sb-border);border-radius:6px;padding:8px 10px;text-align:center;min-width:70px;}
    .sb-stat-val{font-size:22px;font-weight:700;line-height:1;}
    .sb-stat-lbl{font-size:9px;color:var(--sb-muted);text-transform:uppercase;letter-spacing:.6px;margin-top:3px;}
    .sb-stat.done .sb-stat-val{color:var(--sb-green);}
    .sb-stat.skip .sb-stat-val{color:#f59e0b;}
    .sb-stat.err .sb-stat-val{color:var(--sb-red);}
    .sb-stat.pend .sb-stat-val{color:#60a5fa;}
    .sb-stat.total .sb-stat-val{color:var(--sb-muted);}
    .sb-pct-eta{display:flex;align-items:center;justify-content:space-between;}
    #sb-pct{font-size:18px;font-weight:700;color:var(--sb-green);}
    #sb-eta{font-size:11px;color:var(--sb-muted);}

    #sb-status{font-size:11px;color:var(--sb-text);padding:6px 10px;background:var(--sb-panel);border:1px solid var(--sb-border);border-radius:6px;min-height:28px;}

    .sb-ctrl-row{display:flex;gap:8px;flex-wrap:wrap;}
    .sb-btn{all:unset;display:inline-flex;align-items:center;gap:5px;padding:7px 16px;border-radius:6px;font-family:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;}
    .sb-btn:disabled{opacity:.35;cursor:not-allowed;}
    .sb-btn.primary{background:#166534;color:var(--sb-green);border:1px solid #15803d;}
    .sb-btn.warn{background:#78350f;color:#fb923c;border:1px solid #92400e;}
    .sb-btn.danger{background:#450a0a;color:var(--sb-red);border:1px solid #7f1d1d;}
    .sb-btn.neutral{background:var(--sb-panel2);color:var(--sb-text);border:1px solid var(--sb-border);}
    .sb-btn.blue{background:#1e3a5f;color:#60a5fa;border:1px solid #1d4ed8;}
    .sb-btn.sm{padding:4px 10px;font-size:11px;}

    #sb-logs{flex:1;overflow-y:auto;background:var(--sb-logbg);border:1px solid var(--sb-border);border-radius:6px;padding:4px 0;}
    .sb-le{padding:3px 10px;font-size:11px;line-height:1.5;border-bottom:1px solid var(--sb-panel2);}
    .sb-lt{color:var(--sb-muted);margin-right:8px;font-size:10px;}
    .sb-le-success{color:var(--sb-green);}
    .sb-le-error{color:var(--sb-red);background:rgba(220,38,38,0.1);}
    .sb-le-warn{color:#fb923c;}
    .sb-le-skip{color:#a78bfa;}
    .sb-le-info{color:var(--sb-muted);}

    #sb-err-list{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:4px;}
    .sb-noerr{padding:20px;text-align:center;color:var(--sb-muted);font-size:12px;}
    .sb-err-row{display:flex;align-items:center;gap:6px;background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);border-radius:5px;padding:6px 10px;font-size:11px;}
    .sb-err-num{color:var(--sb-muted);width:24px;flex-shrink:0;}
    .sb-err-bad{color:var(--sb-red);flex:1;}
    .sb-err-arrow{color:var(--sb-muted);}
    .sb-err-good{color:var(--sb-green);flex:1;}
    .sb-err-reason{color:var(--sb-muted);flex:2;font-size:10.5px;}
    .sb-retry-one{all:unset;background:var(--sb-panel2);border:1px solid var(--sb-border);border-radius:4px;color:var(--sb-text);padding:2px 8px;cursor:pointer;font-size:11px;flex-shrink:0;}
    .sb-retry-one:hover{background:var(--sb-border);}

    #__stencil_bot__ ::-webkit-scrollbar{width:5px;height:5px;}
    #__stencil_bot__ ::-webkit-scrollbar-track{background:var(--sb-bg);}
    #__stencil_bot__ ::-webkit-scrollbar-thumb{background:var(--sb-border);border-radius:3px;}
  `;

  const HTML = `
    <style>${CSS}</style>
    <div id="sb-header">
      <span class="sb-logo">STENCIL EDITOR</span>
      <span class="sb-title">Bulk Edit Automation</span>
      <button class="sb-hbtn" id="sb-themebtn" title="Toggle Theme">🌙</button>
      <button class="sb-hbtn" id="sb-minbtn" title="Minimize / Maximize">⤡</button>
      <button class="sb-hbtn close" id="sb-closebtn" title="Close">✕</button>
    </div>

    <div id="sb-mini">
      <div class="sb-mini-bar-wrap"><div id="sb-mini-fill"></div></div>
      <span id="sb-mini-stat">✓0  ⊘0  ✗0  ⏳0</span>
    </div>

    <div id="sb-body">
      <div class="sb-tabs">
        <button class="sb-tbtn sb-tbtn-active" id="sb-tbtn-setup"  onclick="__SB.tab('setup')">📋 Setup</button>
        <button class="sb-tbtn"                id="sb-tbtn-run"    onclick="__SB.tab('run')">▶ Run</button>
        <button class="sb-tbtn"                id="sb-tbtn-logs"   onclick="__SB.tab('logs')">📄 Logs</button>
        <button class="sb-tbtn"                id="sb-tbtn-errors" onclick="__SB.tab('errors')">⚠ Errors <span id="sb-etab-c" style="color:var(--sb-red)"></span></button>
      </div>

      <div class="sb-panel" id="sb-tab-setup" style="display:flex">
        <div class="sb-lists-row">
          <div class="sb-list-col">
            <label>❌ Wrong Stencils <span class="wrong" id="sb-wc">0</span></label>
            <textarea class="sb-ta wrong" id="sb-wrong-ta" placeholder="Paste wrong stencil numbers&#10;One per line"></textarea>
          </div>
          <div class="sb-list-col">
            <label>✅ Right Stencils <span class="right" id="sb-rc">0</span></label>
            <textarea class="sb-ta" id="sb-right-ta" placeholder="Paste correct stencil numbers&#10;One per line (match order)"></textarea>
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:8px;">
          <button class="sb-btn primary" onclick="__SB.parse()">↻ Parse & Preview</button>
          <button class="sb-btn neutral sm" onclick="__SB.clearAll()">🗑 Clear</button>
          <span class="sb-info" id="sb-parse-info">Paste stencils and click Parse</span>
        </div>

        <div id="sb-pairs" style="min-height:60px; max-height:160px;">
          <div class="sb-noerr">Paste stencils above and click Parse →</div>
        </div>

        <div style="background:var(--sb-panel); border:1px solid var(--sb-border); border-radius:6px; padding:10px 12px;">
          <div style="font-size:10px;color:var(--sb-muted);text-transform:uppercase;letter-spacing:0.8px;margin-bottom:8px;">⚙ Settings</div>
          <div class="sb-settings-row">
            <div class="sb-sfield">
              <label>Search Wait (ms)</label>
              <input type="number" id="cfg-swait" value="2500" min="500" max="10000" step="100" onchange="__SB.cfg()">
            </div>
            <div class="sb-sfield">
              <label>Load Wait (ms)</label>
              <input type="number" id="cfg-lwait" value="1000" min="200" max="5000" step="100" onchange="__SB.cfg()">
            </div>
            <div class="sb-sfield">
              <label>Popup Wait (ms)</label>
              <input type="number" id="cfg-pwait" value="1500" min="300" max="5000" step="100" onchange="__SB.cfg()">
            </div>
            <div class="sb-sfield">
              <label>After Save (ms)</label>
              <input type="number" id="cfg-await" value="1200" min="300" max="5000" step="100" onchange="__SB.cfg()">
            </div>
            <div class="sb-sfield">
              <label>Retry Count</label>
              <input type="number" id="cfg-retry" value="2" min="0" max="5" step="1" onchange="__SB.cfg()">
            </div>
            <label class="sb-toggle"><input type="checkbox" id="cfg-dry" onchange="__SB.cfg()"> Dry Run</label>
            <label class="sb-toggle"><input type="checkbox" id="cfg-step" onchange="__SB.cfg()"> Step-Through</label>
          </div>
        </div>
      </div>

      <div class="sb-panel" id="sb-tab-run" style="display:none">
        <div class="sb-progress-wrap">
          <div class="sb-pct-eta">
            <span id="sb-pct">0%</span>
            <span id="sb-eta"></span>
          </div>
          <div class="sb-pbar-track"><div id="sb-pbar-fill"></div></div>
          <div class="sb-stats-row">
            <div class="sb-stat done"><div class="sb-stat-val" id="sb-c-done">0</div><div class="sb-stat-lbl">Done</div></div>
            <div class="sb-stat skip"><div class="sb-stat-val" id="sb-c-skip">0</div><div class="sb-stat-lbl">Skipped</div></div>
            <div class="sb-stat err"><div class="sb-stat-val" id="sb-c-err">0</div><div class="sb-stat-lbl">Errors</div></div>
            <div class="sb-stat pend"><div class="sb-stat-val" id="sb-c-pending">0</div><div class="sb-stat-lbl">Pending</div></div>
            <div class="sb-stat total"><div class="sb-stat-val" id="sb-c-total">0</div><div class="sb-stat-lbl">Total</div></div>
          </div>
        </div>

        <div id="sb-status">Ready. Go to Setup tab, parse your lists, then Run.</div>

        <div class="sb-ctrl-row">
          <button class="sb-btn primary" id="sb-run" onclick="__SB.run()">▶ Run</button>
          <button class="sb-btn warn" id="sb-pause" onclick="__SB.pause()" disabled>⏸ Pause</button>
          <button class="sb-btn danger" id="sb-stop" onclick="__SB.stop()" disabled>⏹ Stop</button>
          <button class="sb-btn blue" id="sb-nextstep" onclick="__SB.nextStep()" style="display:none">→ Next</button>
          <button class="sb-btn neutral sm" onclick="__SB.reset()">↺ Reset Counts</button>
        </div>
      </div>

      <div class="sb-panel" id="sb-tab-logs" style="display:none">
        <div style="display:flex; gap:6px; flex-shrink:0">
          <button class="sb-btn neutral sm" onclick="__SB.clearLogs()">🗑 Clear Logs</button>
          <button class="sb-btn neutral sm" onclick="__SB.exportLogs()">⬇ Export</button>
        </div>
        <div id="sb-logs" style="flex:1;min-height:0;">
          <div class="sb-le sb-le-info"><span class="sb-lt">--:--:--</span>Stencil Bot ready. Logs will appear here.</div>
        </div>
      </div>

      <div class="sb-panel" id="sb-tab-errors" style="display:none">
        <div style="display:flex; gap:6px; flex-shrink:0; align-items:center">
          <button class="sb-btn warn sm" onclick="__SB.retryAll()">↺ Retry All Errors</button>
          <button class="sb-btn neutral sm" onclick="__SB.exportErrors()">⬇ Export Errors</button>
          <span style="color:var(--sb-muted); font-size:11px; margin-left:auto" id="sb-errsummary"></span>
        </div>
        <div id="sb-err-list"><div class="sb-noerr">No errors yet — all clear ✓</div></div>
      </div>
    </div>
  `;

  // ═══════════════════════════════════════════════════════════════
  //  MOUNT UI
  // ═══════════════════════════════════════════════════════════════
  const container = document.createElement('div');
  container.id = '__stencil_bot__';
  container.innerHTML = HTML;
  document.body.appendChild(container);

  // ═══════════════════════════════════════════════════════════════
  //  THEME TOGGLE
  // ═══════════════════════════════════════════════════════════════
  function applyTheme() {
    const mode = localStorage.getItem("sb_theme") || "dark";
    container.classList.toggle("light", mode === "light");
    ge("sb-themebtn").textContent = mode === "light" ? "🌞" : "🌙";
  }

  ge("sb-themebtn").onclick = () => {
    const mode = container.classList.contains("light") ? "dark" : "light";
    localStorage.setItem("sb_theme", mode);
    applyTheme();
  };

  applyTheme();

  // ═══════════════════════════════════════════════════════════════
  //  DRAGGABLE
  // ═══════════════════════════════════════════════════════════════
  (function makeDraggable(el, handle) {
    let ox = 0, oy = 0, dragging = false;
    handle.addEventListener('mousedown', e => {
      if (e.target.classList.contains('sb-hbtn')) return;
      dragging = true;
      ox = e.clientX - el.getBoundingClientRect().left;
      oy = e.clientY - el.getBoundingClientRect().top;
      e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      const nx = e.clientX - ox;
      const ny = e.clientY - oy;
      el.style.left  = Math.max(0, Math.min(nx, window.innerWidth  - el.offsetWidth)) + 'px';
      el.style.top   = Math.max(0, Math.min(ny, window.innerHeight - el.offsetHeight)) + 'px';
      el.style.right = 'auto';
    });
    document.addEventListener('mouseup', () => { dragging = false; });
  })(container, ge('sb-header'));

  // ═══════════════════════════════════════════════════════════════
  //  CLOSE / MINIMIZE
  // ═══════════════════════════════════════════════════════════════
  ge('sb-minbtn').onclick = toggleMinimize;

  ge('sb-closebtn').onclick = () => {
    if (S.running) {
      if (!confirm('Automation is running. Stop and close?')) return;
      S.stopped = true;
    }
    container.remove();
    delete window.__SB;
  };

  // ═══════════════════════════════════════════════════════════════
  //  PUBLIC API
  // ═══════════════════════════════════════════════════════════════
  window.__SB = {
    tab(name) { showTab(name); },

    parse() {
      const wLines = parseList(ge('sb-wrong-ta').value);
      const rLines = parseList(ge('sb-right-ta').value);

      if (!wLines.length && !rLines.length) {
        ge('sb-parse-info').textContent = '⚠ Both lists are empty.';
        ge('sb-parse-info').style.color = 'var(--sb-red)';
        return;
      }

      if (wLines.length !== rLines.length) {
        ge('sb-parse-info').textContent = `⚠ Mismatch: ${wLines.length} wrong ≠ ${rLines.length} right stencils.`;
        ge('sb-parse-info').style.color = 'var(--sb-red)';
      } else {
        ge('sb-parse-info').style.color = 'var(--sb-green)';
        ge('sb-parse-info').textContent = `✓ ${wLines.length} pairs parsed. Check preview below.`;
      }

      S.wrongList = wLines;
      S.rightList = rLines;

      setText('sb-wc', wLines.length);
      setText('sb-rc', rLines.length);

      buildPairList();
      updateCounts();
      setText('sb-etab-c', '');
    },

    clearAll() {
      if (S.running) return;
      ge('sb-wrong-ta').value = '';
      ge('sb-right-ta').value = '';
      S.wrongList = []; S.rightList = [];
      setText('sb-wc', 0); setText('sb-rc', 0);
      ge('sb-parse-info').textContent = 'Paste stencils above and click Parse';
      ge('sb-parse-info').style.color = '';
      buildPairList();
    },

    cfg() {
      S.searchWait = parseInt(ge('cfg-swait').value) || 2500;
      S.loadWait   = parseInt(ge('cfg-lwait').value) || 1000;
      S.popupWait  = parseInt(ge('cfg-pwait').value) || 1500;
      S.afterSaveWait = parseInt(ge('cfg-await').value) || 1200;
      S.retryMax   = parseInt(ge('cfg-retry').value) ?? 2;
      S.dryRun     = ge('cfg-dry').checked;
      S.stepThrough= ge('cfg-step').checked;
    },

    run() {
      if (S.running) return;

      if (!S.wrongList.length) {
        alert('No stencils parsed. Go to Setup tab and parse your lists first.');
        return;
      }

      S.done = 0; S.skipped = 0; S.errors = [];
      updateCounts(); updateErrorList();
      ge('sb-logs').innerHTML = '';
      showTab('run');
      runAutomation(0);
    },

    pause() {
      if (!S.running) return;
      if (!S.paused) {
        S.paused = true;
        updateStatus('Paused. Click Resume to continue.');
        ge('sb-pause').textContent = '▶ Resume';
      } else {
        S.paused = false;
        ge('sb-pause').textContent = '⏸ Pause';
        if (S._pauseResolve) { S._pauseResolve(); S._pauseResolve = null; }
      }
    },

    stop() {
      S.stopped = true;
      S.paused = false;
      S.running = false;
      if (S._pauseResolve) { S._pauseResolve(); S._pauseResolve = null; }
      if (S._stepResolve)  { S._stepResolve();  S._stepResolve  = null; }
      setControlState('idle');
      updateStatus('Stopped.');
      log('⏹ Stopped by user', 'warn');
    },

    nextStep() {
      if (S._stepResolve) { S._stepResolve(); S._stepResolve = null; }
    },

    reset() {
      if (S.running) { alert('Cannot reset while running.'); return; }
      S.done = 0; S.skipped = 0; S.errors = [];
      S.currentIndex = 0;
      updateCounts(); updateErrorList();
      updateStatus('Counts reset.');
    },

    retryAll,
    clearLogs() { S.logs = []; ge('sb-logs').innerHTML = ''; },

    exportLogs() {
      const txt = S.logs.slice().reverse().map(l => `[${l.t}][${l.type.toUpperCase()}] ${l.msg}`).join('\n');
      download('stencil_bot_logs.txt', txt);
    },

    exportErrors() {
      if (!S.errors.length) { alert('No errors to export.'); return; }
      const header = 'Row,Wrong Stencil,Right Stencil,Reason\n';
      const rows = S.errors.map(e => `${e.index+1},"${e.wrong}","${e.right}","${e.reason}"`).join('\n');
      download('stencil_bot_errors.csv', header + rows);
    },
  };

  // Live counts
  ge('sb-wrong-ta').addEventListener('input', () => setText('sb-wc', parseList(ge('sb-wrong-ta').value).length));
  ge('sb-right-ta').addEventListener('input', () => setText('sb-rc', parseList(ge('sb-right-ta').value).length));

  // Shortcuts
  document.addEventListener('keydown', e => {
    if (!document.getElementById('__stencil_bot__')) return;
    if (e.ctrlKey && e.shiftKey && e.key === 'Enter') { e.preventDefault(); window.__SB.run(); }
    if (e.ctrlKey && e.shiftKey && e.key === 'P') { e.preventDefault(); window.__SB.pause(); }
    if (e.ctrlKey && e.shiftKey && e.key === 'S') { e.preventDefault(); window.__SB.stop(); }
  });

  // Helpers
  function parseList(text) {
    return text.split('\n').map(s => s.trim()).filter(Boolean);
  }

  function download(filename, text) {
    const a = document.createElement('a');
    a.href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
    a.download = filename;
    a.click();
  }

  // Init
  updateCounts();
  setControlState('idle');
  showTab('setup');
  log('🤖 Stencil Bot loaded. Ctrl+Shift+Enter = Run | Ctrl+Shift+P = Pause | Ctrl+Shift+S = Stop', 'success');

})();






