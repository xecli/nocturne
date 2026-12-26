/* Nocturne — Studio manager UI (WebView2 / browser demo) */
(function () {
  'use strict';
  var FX = window.NocturneFX, U = FX.util, E = FX.EFFECTS, Q = FX.QUALITY;
  var qs = new URLSearchParams(location.search);
  var boot = window.__NOCTURNE_BOOT__ || null;
  var nativeAvailable = !!(window.chrome && window.chrome.webview && window.chrome.webview.postMessage);
  var demoMode = !nativeAvailable && !boot;

  var $ = function (id) { return document.getElementById(id); };
  /* labels that this layout may not show: writes to a missing one are ignored */
  var $o = function (id) { return document.getElementById(id) || { style: {}, classList: { toggle: function () { } } }; };
  var centerEl = $('center'), inspectorEl = $('inspector'), navEl = $('nav'), iframe = $('previewFrame');
  var state = boot && boot.state ? boot.state : {
    windowsRegistered: false, trayPaused: false, appVersion: FX.VERSION, dataDir: '', backgroundsDir: '',
    monitors: 1, webviewVersion: 'browser demo', gpuName: '', gpuTier: ''
  };
  if (!state.gpuName) { state.gpuName = ''; state.gpuTier = ''; }
  var settings = boot && boot.settings ? FX.normalizeSettings(boot.settings) : FX.normalizeSettings(FX.defaultSettings());
  var ui = {
    page: 'studio', display: 0, filter: 'All', search: '', bgName: '', videoName: '',
    previewReady: false, liveSrc: '', lastStatsAt: 0, lastPingAt: 0, frameStartedAt: 0, lastReloadAt: 0, previewReloads: 0
  };
  var saveTimer = 0, previewTimer = 0, savedAt = 0;

  var PAGES = {
    studio: { title: 'Screensavers' },
    playlist: { title: 'Playlist' },
    oled: { title: 'Screen care' },
    system: { title: 'Settings' }
  };

  /* ------------------------------------------------------------------ */
  /* Icons & tiny helpers                                                */
  /* ------------------------------------------------------------------ */
  var IC = {
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>',
    check: '<path d="M5 12.5l4.4 4.4L19 7.5" stroke-width="2.3"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V5h6v2M7 7l1 12h8l1-12M10 11v5M14 11v5"/>',
    up: '<path d="M6 14l6-6 6 6"/>',
    down: '<path d="M6 10l6 6 6-6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.6v.6"/>',
    spark: '<path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6L12 3z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8 20h8M12 16v4"/>',
    palette: '<path d="M12 3a9 9 0 100 18c1.4 0 2.3-.9 2.3-2 0-.8-.4-1.3-.4-1.9 0-.8.6-1.4 1.5-1.4H17a4.5 4.5 0 004.5-4.5C21.5 6.6 17.3 3 12 3z"/><circle cx="7.7" cy="10.4" r="1"/><circle cx="10.6" cy="7.3" r="1"/><circle cx="14.7" cy="7.7" r="1"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    zap: '<path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12l1-8z"/>',
    shield: '<path d="M12 3l7 3v5c0 4.4-2.9 8.3-7 9.6C7.9 19.3 5 15.4 5 11V6l7-3z"/><path d="M9.3 11.6l1.9 1.9 3.5-3.7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M4 17l5.2-5 3.6 3.4 2.6-2.3L20 17"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z"/>',
    grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.6"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.6"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2.5"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
    aperture: '<circle cx="12" cy="12" r="9"/><path d="M14.3 3.4l-4.1 7.1M21 9.5h-8.2M18.4 18.2l-4.1-7.1M11 20.6l4.1-7.1M3 14.5h8.2M5.6 5.8l4.1 7.1"/>',
    droplet: '<path d="M12 3s6.2 6.5 6.2 11a6.2 6.2 0 11-12.4 0C5.8 9.5 12 3 12 3z"/>',
    reset: '<path d="M4 4v6h6"/><path d="M5.2 15a8 8 0 102-9.2L4 10"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M10 6H5a1 1 0 00-1 1v12a1 1 0 001 1h12a1 1 0 001-1v-5"/>',
    film: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7.5 5v14M16.5 5v14M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21"/>'
  };
  function icon(name, size, sw) {
    size = size || 16; sw = sw || 1.8;
    return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC[name] || '') + '</svg>';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function hexRgb(hex) { return U.hexToRgb(hex); }
  function trackBg(pct) { return 'linear-gradient(90deg, var(--accent) 0 ' + pct + '%, rgba(255,255,255,.1) ' + pct + '% 100%)'; }
  function pctOf(v, min, max) { return Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100)); }
  function trimNum(v) { var s = (Math.round(v * 1000) / 1000).toString(); return s; }
  function fmtDuration(minutes) {
    var sec = Math.round(minutes * 60);
    if (sec >= 3600) { var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return h + ' hr ' + m + ' min'; }
    if (sec >= 60) { var mm = Math.floor(sec / 60), ss = sec % 60; return mm + ' min' + (ss ? ' ' + ss + ' s' : ''); }
    return sec + ' sec';
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function gpuLabel() {
    if (!state.gpuName) return 'Detecting graphics…';
    var how = state.gpuTier === 'discrete' ? 'high-performance mode' : (state.gpuTier === 'integrated' ? 'integrated graphics' : (state.gpuTier === 'software' ? 'software rendering' : 'active'));
    return state.gpuName + ' · ' + how;
  }
  /* Displays: index 0 is the main display. With "each display" on, the others can have their own scene. */
  function displayList() {
    var d = state.displays;
    if (Array.isArray(d) && d.length) return d;
    var n = state.monitors || 1, out = [];
    for (var i = 0; i < n; i++) out.push({ index: i, primary: i === 0 });
    return out;
  }
  function editingDisplay() { return settings.displays && settings.displays.mode === 'each' && ui.display > 0 && ui.display < displayList().length ? ui.display : 0; }
  function displayChoice(k) { var sc = settings.displays.scenes; return k > 0 && sc[k] ? sc[k] : ''; }
  function sceneIdForEdit() {
    var k = editingDisplay(), c = displayChoice(k);
    return k && c && c !== 'off' ? c : settings.effectId;
  }
  function def() { return FX.effectById(sceneIdForEdit()); }
  function pal() { var d = def(); return FX.getPalette(d, settings.effectParams[d.id].palette); }

  /* ------------------------------------------------------------------ */
  /* Native bridge                                                       */
  /* ------------------------------------------------------------------ */
  function postNative(msg) {
    if (!nativeAvailable) return;
    try { window.chrome.webview.postMessage(msg); } catch (e) { logUiError('postNative', e); }
  }
  function logUiError(where, err) {
    postNative({ type: 'debugLog', level: 'error', message: where + ': ' + (err && err.stack ? err.stack : String(err)) });
    if (window.console) console.error(where, err);
  }
  function onNativeMessage(ev) {
    var d = ev.data; if (!d || typeof d !== 'object') return;
    switch (d.type) {
      case 'settingsSaved':
        if (d.ok) { if (d.state) mergeState(d.state); setSaveState('saved'); }
        else { setSaveState('error'); toast(d.error || 'Could not save settings', 'error'); }
        break;
      case 'backgroundChosen':
        if (d.canceled) break;
        if (!d.ok) { toast(d.error || 'Could not open that image', 'error'); break; }
        settings.background.mode = 'image';
        settings.background.image = d.file;
        ui.bgName = d.name || d.file;
        markCustomPreset();
        markDirty();
        if (ui.page === 'backgrounds') rerenderKeepScroll();
        schedulePreview();
        toast('Background image added');
        break;
      case 'videoChosen':
        if (d.canceled) break;
        if (!d.ok) { toast(d.error || 'Could not open that video', 'error'); break; }
        settings.video = settings.video || { file: '', name: '' };
        settings.video.file = d.file;
        settings.video.name = d.name || d.file;
        ui.videoName = settings.video.name;
        if (settings.effectId !== 'video') {
          // switching scene from another one: go through selectEffect so accent, gallery highlight, labels and
          // the preview all follow (it also renders the inspector, marks dirty and schedules the preview)
          settings.effectParams.video = FX.paramsFor(FX.effectById('video'), settings.effectParams.video);
          selectEffect('video');
        } else {
          markCustomPreset();
          markDirty();
        }
        // the picker lives in the inspector: refresh it so the new clip's name and the Replace label show at once
        var insTop = inspectorEl.scrollTop; renderInspector(); inspectorEl.scrollTop = insTop;
        if (ui.page === 'studio') { rerenderKeepScroll(); refreshGalleryActive(); }
        schedulePreview();
        toast('Video set as screensaver');
        break;
      case 'systemState':
        mergeState(d.state || d);
        if (d.toast) toast(d.toast, d.ok === false ? 'error' : 'ok');
        renderSidebarStatus();
        if (ui.page === 'system' || ui.page === 'oled') rerenderKeepScroll();
        break;
      case 'toast':
        toast(d.message || '', d.level === 'error' ? 'error' : 'ok');
        break;
      case 'windowState':
        break;
    }
  }
  function mergeState(st) {
    if (!st) return;
    ['windowsRegistered', 'trayPaused', 'startupEnabled', 'idleActive', 'lastSaved', 'dataDir', 'backgroundsDir', 'appVersion', 'monitors', 'displays'].forEach(function (k) { if (st[k] !== undefined) state[k] = st[k]; });
  }
  if (nativeAvailable) {
    try { window.chrome.webview.addEventListener('message', onNativeMessage); } catch (e) { }
  }

  /* ------------------------------------------------------------------ */
  /* Persistence / dirty state                                           */
  /* ------------------------------------------------------------------ */
  function setSaveState(kind, text) {
    var el = $('saveState'), tx = $('saveText');
    el.classList.toggle('saving', kind === 'saving');
    if (kind === 'saving') tx.textContent = 'Saving…';
    else if (kind === 'error') { tx.textContent = text || 'Save failed'; }
    else tx.textContent = 'All changes saved';
  }
  function canonical() { return FX.normalizeSettings(settings); }
  function markDirty() {
    setSaveState('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 320);
  }
  function saveNow() {
    clearTimeout(saveTimer);
    try { settings = canonical(); } catch (e) { logUiError('normalize', e); }
    if (nativeAvailable) postNative({ type: 'saveSettings', settings: settings });
    else { savedAt = Date.now(); setTimeout(function () { setSaveState('saved'); }, 160); }
    schedulePreview();
  }
  function schedulePreview() {
    clearTimeout(previewTimer);
    if (!iframe.contentWindow) return;
    /* Not gated on the handshake: a frame that is still booting drops this message, and its "ready" reply
       makes the manager send the current settings anyway. */
    previewTimer = setTimeout(sendSettingsToPreview, 45);
  }
  function sendSettingsToPreview() {
    if (!iframe.contentWindow) return;
    var ps = settings;
    if (editingDisplay()) { ps = FX.clone(settings); ps.effectId = sceneIdForEdit(); }
    try { iframe.contentWindow.postMessage({ source: 'nocturne-manager', type: 'settings', settings: ps }, '*'); } catch (e) { logUiError('preview post', e); }
  }
  function pingPreview() {
    try { iframe.contentWindow.postMessage({ source: 'nocturne-manager', type: 'ping' }, '*'); } catch (e) { }
  }

  /* ------------------------------------------------------------------ */
  /* Live preview watchdog + black recovery veil                         */
  /* The preview iframe renders the real saver page (saver.html?embed=1). */
  /* If its renderer stalls, crashes or loses its WebGL context, stats   */
  /* stop arriving; the watchdog then reloads the frame in place and the */
  /* manager re-sends the settings on "ready", so the preview heals      */
  /* without restarting the app. Until frames flow again a black veil    */
  /* covers the frame, so a dead preview never shows as a white box.     */
  /* ------------------------------------------------------------------ */
  var PREVIEW_STALE_MS = 2400;       // stats arrive every 0.5 s; 2.4 s of silence counts as stalled
  var PREVIEW_BOOT_MS = 3200;        // time allowed for a fresh frame to say "ready"
  var PREVIEW_RELOAD_GAP_MS = 3000;  // minimum spacing between two reloads
  var previewFrameEl = iframe ? iframe.parentNode : null;
  function previewLog(msg) { postNative({ type: 'debugLog', level: 'warn', message: 'preview: ' + msg }); }
  function setPreviewLive(live, text) {
    if (previewFrameEl && previewFrameEl.classList) previewFrameEl.classList.toggle('live', !!live);
    var vt = $('pvVeilText'); if (vt && text) vt.textContent = text;
  }
  function previewAlive() {
    ui.lastStatsAt = Date.now(); ui.lastPingAt = 0;
    if (previewFrameEl && !previewFrameEl.classList.contains('live')) setPreviewLive(true);
  }
  function previewStalled(text) {
    if (previewFrameEl && previewFrameEl.classList.contains('live')) setPreviewLive(false, text || 'Preview stalled · restarting');
    else if (text) { var vt = $('pvVeilText'); if (vt) vt.textContent = text; }
  }
  function reloadPreview(reason) {
    var now = Date.now();
    if (now - ui.lastReloadAt < PREVIEW_RELOAD_GAP_MS) return false;
    ui.lastReloadAt = now; ui.frameStartedAt = now; ui.previewReloads++;
    ui.previewReady = false; ui.lastStatsAt = 0; ui.lastPingAt = 0;
    previewStalled('Restarting preview');
    previewLog('reloading preview frame (' + reason + '; attempt ' + ui.previewReloads + ')');
    try { iframe.src = 'saver.html?embed=1&r=' + now; }
    catch (e) { logUiError('preview reload', e); }
    return true;
  }
  function previewWatchdog() {
    if (document.hidden || !iframe) return;
    var now = Date.now();
    if (ui.lastReloadAt && now - ui.lastReloadAt < PREVIEW_RELOAD_GAP_MS + 400) return; // give a fresh frame time to boot
    if (!ui.previewReady) {
      // No handshake yet for this frame: nudge it with a ping, reload once the boot window has passed.
      if (now - ui.frameStartedAt > PREVIEW_BOOT_MS) reloadPreview('no handshake for ' + Math.round(now - ui.frameStartedAt) + ' ms');
      else if (now - ui.lastPingAt > 900) { ui.lastPingAt = now; pingPreview(); }
      return;
    }
    if (!ui.lastStatsAt) {
      // handshake done, first stats frame still on its way (the veil stays up until it arrives)
      if (now - ui.frameStartedAt > PREVIEW_BOOT_MS + 2500) reloadPreview('no stats since boot');
      return;
    }
    if (now - ui.lastStatsAt <= PREVIEW_STALE_MS) return;
    // Silent for too long: ask the frame to prove it is alive before pulling it down.
    if (now - ui.lastPingAt > 800) {
      ui.lastPingAt = now; pingPreview();
      previewStalled('Preview stalled · checking');
      return;
    }
    reloadPreview('no stats for ' + Math.round(now - ui.lastStatsAt) + ' ms');
  }
  function updatePreviewLabels() {
    var d = def(), blackK = editingDisplay() && displayChoice(editingDisplay()) === 'off';
    $('pvName').textContent = blackK ? 'Kept black' : d.name;
    var pf = document.querySelector('.preview-frame'); if (pf) pf.classList.toggle('display-black', !!blackK);
    $o('pvQuality').textContent = (Q[settings.render.quality] || Q.high).name;
    var t = settings.render.fpsLimit;
    $o('pvTarget').textContent = (t === 0 ? 'Unlimited' : t + ' FPS') + ' · VSync ' + (settings.render.vsync ? 'On' : 'Off');
  }

  /* ------------------------------------------------------------------ */
  /* Theme, presets, sidebar                                             */
  /* ------------------------------------------------------------------ */
  function applyTheme() {
    var h = '#FFFFFF', c = hexRgb(h);
    document.documentElement.style.setProperty('--accent', h);
    document.documentElement.style.setProperty('--accent-rgb', c[0] + ',' + c[1] + ',' + c[2]);
  }
  function presetList() {
    return FX.BUILTIN_PRESETS.concat(settings.customPresets.map(function (p) {
      var snap = p.snapshot || {}; var f = snap.effectId ? FX.effectById(snap.effectId) : null;
      var sub = f ? f.name + ' · custom look' : 'Custom look';
      return { id: p.id, name: p.name, subtitle: sub, art: p.art || '', custom: true };
    }));
  }
  function activePresetInfo() {
    var id = settings.presetId;
    var list = presetList();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    var d = def(), pl = pal();
    return { id: 'custom', name: 'Custom look', subtitle: d.name + ' · ' + pl.name, custom: false, unsaved: true };
  }
  function updatePresetIndicators() {
    var info = activePresetInfo();
    $o('activePresetName').textContent = info.name;
    $o('activePresetSub').textContent = info.subtitle;
    var cards = document.querySelectorAll('.preset-card[data-preset]');
    for (var i = 0; i < cards.length; i++) cards[i].classList.toggle('active', cards[i].getAttribute('data-preset') === settings.presetId);
  }
  function markCustomPreset() {
    if (settings.presetId !== 'custom') settings.presetId = 'custom';
    updatePresetIndicators();
  }
  function renderSidebarStatus() {
    $('appVersion').textContent = 'v' + (state.appVersion || FX.VERSION);
    $o('trayStatus').textContent = state.windowsRegistered ? 'Screensaver active' : (state.trayPaused ? 'Auto-launch paused' : 'Running in tray');
  }
  function presetArtFor(def, pl) {
    var c = pl.colors;
    return 'radial-gradient(120% 120% at 22% 24%, ' + c[0] + ' 0%, transparent 52%), radial-gradient(120% 120% at 80% 78%, ' + c[1] + ' 0%, transparent 52%), linear-gradient(135deg, ' + c[2] + ' 0%, ' + c[3] + ' 44%, #080A12 100%)';
  }
  function applyPreset(id) {
    var builtin = FX.presetById(id), custom = null;
    if (!builtin) for (var i = 0; i < settings.customPresets.length; i++) if (settings.customPresets[i].id === id) custom = settings.customPresets[i];
    var snap = builtin ? builtin.snapshot : (custom ? custom.snapshot : null);
    if (!snap) return;
    var sys = FX.clone(settings.system), pl = FX.clone(settings.playlist), cust = FX.clone(settings.customPresets);
    var next = FX.applySnapshot(FX.clone(settings), FX.clone(snap), id);
    next.system = sys; next.playlist = pl; next.customPresets = cust;
    settings = FX.normalizeSettings(next);
    savedAt = Date.now();
    applyTheme();
    renderAll();
    markDirty();
    var info = activePresetInfo();
    toast('Applied ' + info.name);
  }
  function openModal(opts) {
    var root = $('modalRoot');
    root.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><h3>' + esc(opts.title) + '</h3><p>' + (opts.body || '') + '</p>' +
      (opts.input ? '<input class="modal-input" id="modalInput" maxlength="40" placeholder="' + esc(opts.placeholder || '') + '" value="' + esc(opts.value || '') + '">' : '') +
      '<div class="modal-actions"><button class="btn ghost" data-modal-cancel>' + esc(opts.cancelText || 'Cancel') + '</button><button class="btn ' + (opts.danger ? 'danger' : 'primary') + '" data-modal-ok>' + esc(opts.confirmText || 'Confirm') + '</button></div></div>';
    root.classList.add('open');
    var close = function () { root.classList.remove('open'); root.innerHTML = ''; };
    var ok = function () { var v = opts.input ? (($('modalInput') || {}).value || '').trim() : true; if (opts.input && !v) { $('modalInput').focus(); return; } close(); if (opts.onConfirm) opts.onConfirm(v); };
    root.querySelector('[data-modal-cancel]').addEventListener('click', close);
    root.querySelector('[data-modal-ok]').addEventListener('click', ok);
    root.addEventListener('mousedown', function (ev) { if (ev.target === root) close(); }, { once: false });
    if (opts.input) {
      var inp = $('modalInput'); setTimeout(function () { inp.focus(); inp.select(); }, 30);
      inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') ok(); if (ev.key === 'Escape') close(); });
    }
    openModal._close = close;
  }
  function toast(msg, kind) {
    if (!msg) return;
    var root = $('toasts'); var el = document.createElement('div');
    el.className = 'toast' + (kind === 'error' ? ' error' : '');
    el.innerHTML = icon(kind === 'error' ? 'info' : 'check', 15, 2) + '<span>' + esc(msg) + '</span>';
    root.appendChild(el);
    setTimeout(function () { el.classList.add('out'); setTimeout(function () { el.remove(); }, 320); }, 2600);
  }

  /* ------------------------------------------------------------------ */
  /* Shared interpolators                                                */
  /* ------------------------------------------------------------------ */
  function fmtParam(p, v) {
    if (!p) return String(v);
    if (p.type === 'toggle') return v ? 'On' : 'Off';
    if (p.unit === '×') return (Math.round(v * 100) / 100).toFixed(2) + '×';
    if (p.unit === '%') return Math.round(v * 100) + '%';
    if (p.unit) return trimNum(v) + ' ' + p.unit;
    if (p.step && p.step >= 1) return String(Math.round(v));
    return trimNum(v);
  }
  function rangeCtl(p, value, attr, extraClass) {
    var pct = pctOf(value, p.min, p.max);
    return '<div class="ctl ' + (extraClass || '') + '"><div class="ctl-head"><label>' + esc(p.label) + '</label><span class="val" data-val="' + attr + '">' + fmtParam(p, value) + '</span></div>' +
      '<input type="range" class="nr" ' + attr + '="' + p.key + '" min="' + p.min + '" max="' + p.max + '" step="' + p.step + '" value="' + value + '" style="--p:' + pct.toFixed(1) + '%"></div>';
  }
  function switchRow(title, sub, attrs, on) {
    return '<div class="switch-row"><div class="switch-text"><b>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div><button class="switch ' + (on ? 'on' : '') + '" ' + attrs + ' role="switch" aria-checked="' + (on ? 'true' : 'false') + '"></button></div>';
  }

  /* ------------------------------------------------------------------ */
  /* Inspector                                                           */
  /* ------------------------------------------------------------------ */
  var FPS_CHOICES = [30, 60, 120, 144, 0];
  /* Tip: the frame-rate cap is only an upper bound; the measured rate is shown live in the preview. */
  function renderInspector() {
    var bk = editingDisplay();
    if (bk && displayChoice(bk) === 'off') {
      inspectorEl.innerHTML = '<div class="ins-card"><div class="ins-effect-head"><div class="ins-effect-title"><strong>Display ' + (bk + 1) + '</strong><span>Kept black</span></div></div><p class="ins-desc">This display shows nothing while the screensaver runs, so its pixels stay off. Pick a scene to show one here instead.</p></div>';
      return;
    }
    var d = def(), params = settings.effectParams[d.id], pl = pal(), sc = inspectorEl.scrollTop;
    var p = d.params, html = '';
    html += '<div class="ins-card">';
    html += '<div class="ins-effect-head"><div class="ins-effect-title"><strong>' + esc(d.name) + '</strong><span>' + esc(d.category) + '</span></div></div>';
    if (d.description || d.tagline) html += '<p class="ins-desc">' + esc(d.description || d.tagline) + '</p>';
    html += '<div class="panel-divider"></div>';
    if (d.id === 'video') {
      var vfile = settings.video && settings.video.file ? settings.video.file : '';
      var vname = vfile ? (settings.video.name || ui.videoName || vfile) : 'No video selected yet';
      html += '<div class="bg-upload ' + (vfile ? 'active' : '') + '"><div><div class="bg-upload-head"><span class="lab-icon">' + icon('film', 15) + '</span><div><b>Video file</b><small>MP4 or WebM, plays muted on a loop</small></div></div><div class="bg-upload-file" style="margin-top:10px">' + esc(vname) + '</div></div><div class="bg-upload-actions"><button class="btn primary small" data-video-choose>' + icon('folder', 13) + '<span>' + (vfile ? 'Replace' : 'Choose video') + '</span></button></div></div>';
    }
    p.forEach(function (pc) {
      if (pc.type === 'range') html += rangeCtl(pc, params[pc.key], 'data-param-input');
      else if (pc.type === 'select') {
        html += '<div class="ctl"><div class="ctl-head"><label>' + esc(pc.label) + '</label></div><div class="select-wrap"><select data-param-input="' + pc.key + '">' + pc.options.map(function (o) { return '<option value="' + esc(o.value) + '"' + (String(params[pc.key]) === String(o.value) ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select>' + icon('down', 14) + '</div></div>';
      } else if (pc.type === 'toggle') {
        html += switchRow(esc(pc.label), '', 'data-param-toggle="' + pc.key + '"', !!params[pc.key]);
      } else if (pc.type === 'palette') {
        html += '<div class="ctl"><div class="ctl-head"><label>' + esc(pc.label) + '</label></div><div class="pal-grid">' + d.palettes.map(function (opt) {
          return '<button class="pal-btn ' + (opt.id === params.palette ? 'active' : '') + '" data-palette="' + esc(opt.id) + '"><span class="pal-dots">' + opt.colors.map(function (c) { return '<i style="background:' + esc(c) + '"></i>'; }).join('') + '</span><span class="pal-name">' + esc(opt.name) + '</span></button>';
        }).join('') + '</div></div>';
      }
    });
    html += '</div>';

    inspectorEl.innerHTML = html;
    inspectorEl.scrollTop = sc;
  }
  /* "Category · Group" label, without repeating a word when both are the same (e.g. Fluid / Fluid). */
  function catLine(category, group) {
    var c = String(category || ''), g = String(group || '');
    if (!c || c.toLowerCase() === g.toLowerCase()) return g || c;
    return c + ' · ' + g;
  }
  function categoryIcon(d) {
    var g = d.group || '';
    if (g === 'Arcade') return 'zap';
    if (g === 'Worlds') return 'grid';
    if (g === 'Nature') return 'sun';
    if (g === 'Fluid') return 'droplet';
    if (g === 'Retro') return 'monitor';
    if (g === 'Cosmic') return 'spark';
    if (g === 'Geometric') return 'aperture';
    if (g === 'Atmosphere') return 'layers';
    if (g === 'Minimal') return 'clock';
    if (g === 'Design') return 'sliders';
    if (g === 'OLED') return 'aperture';
    if (g === 'Video') return 'film';
    return 'spark';
  }

  /* ------------------------------------------------------------------ */
  /* Center pages — Studio                                               */
  /* ------------------------------------------------------------------ */
  function groups() {
    var pref = ['Space', 'Nature', 'Abstract', 'Clock', 'Video'];
    var counts = {};
    E.forEach(function (e) { counts[e.group] = (counts[e.group] || 0) + 1; });
    var out = pref.filter(function (g) { return counts[g]; });
    Object.keys(counts).forEach(function (g) { if (out.indexOf(g) < 0) out.push(g); });
    return out;
  }
  /* The card that shows as selected: the scene of the display being edited ('' and 'off' select none). */
  function activeCardId() {
    var k = editingDisplay();
    if (!k) return settings.effectId;
    var c = displayChoice(k);
    return c && c !== 'off' ? c : '';
  }
  function displayName(d) {
    var n = 'Display ' + (d.index + 1);
    return d.width ? n + ' (' + d.width + ' × ' + d.height + ')' : n;
  }
  function displayBarHtml() {
    var list = displayList();
    if (list.length < 2) return '';
    var each = settings.displays.mode === 'each', k = editingDisplay();
    var html = '<div class="display-bar"><div class="seg display-seg">';
    html += '<button class="' + (!each ? 'active' : '') + '" data-display="all">All displays</button>';
    list.forEach(function (d) {
      html += '<button class="' + (each && k === d.index ? 'active' : '') + '" data-display="' + d.index + '">Display ' + (d.index + 1) + '</button>';
    });
    html += '</div>';
    if (each) {
      var d = list[k] || list[0], c = displayChoice(k), note;
      if (!k) note = 'Pick the scene for ' + displayName(d) + '. The other displays can show something else.';
      else if (c === 'off') note = displayName(d) + ' stays black while the screensaver runs.';
      else if (!c) note = displayName(d) + ' shows the same scene as Display 1. Pick a scene to change it.';
      else note = displayName(d) + ' shows ' + FX.effectById(c).name + '.';
      html += '<div class="display-row"><span class="display-note">' + esc(note) + '</span>';
      if (k) {
        html += '<button class="btn ghost small' + (!c ? ' is-on' : '') + '" data-display-scene="same">Same as Display 1</button>';
        html += '<button class="btn ghost small' + (c === 'off' ? ' is-on' : '') + '" data-display-scene="off">Keep black</button>';
      }
      html += '</div>';
    } else {
      html += '<div class="display-row"><span class="display-note">Every display shows the same scene. Choose a display to give it its own.</span></div>';
    }
    return html + '</div>';
  }
  function selectedForDisplay() {
    if (ui.page === 'studio') rerenderKeepScroll();
    renderInspector(); updatePreviewLabels(); schedulePreview(); markDirty();
  }
  function renderStudio() {
    var presets = presetList(), d = def(), gl = groups();
    var html = displayBarHtml();
    html += '<div class="section-head"><h2>All scenes <span class="count" id="fxCount">' + E.length + '</span></h2></div>';
    html += '<div class="gallery-tools"><div class="chips">' + ['All'].concat(gl).map(function (g) {
      var c = g === 'All' ? E.length : E.filter(function (e) { return e.group === g; }).length;
      return '<button class="chip ' + (ui.filter === g ? 'active' : '') + '" data-chip="' + esc(g) + '">' + esc(g) + '<span class="n">' + c + '</span></button>';
    }).join('') + '</div><div class="search-box">' + icon('search', 14) + '<input id="fxSearch" type="search" placeholder="Search scenes" value="' + esc(ui.search) + '" autocomplete="off" spellcheck="false"></div></div>';
    html += '<div class="fx-grid" id="fxGrid">' + E.map(function (e) {
      var pl = FX.getPalette(e, settings.effectParams[e.id].palette);
      var active = e.id === activeCardId();
      return '<button class="fx-card ' + (active ? 'active' : '') + '" data-fx="' + esc(e.id) + '" data-group="' + esc(e.group) + '" data-search="' + esc((e.name + ' ' + e.category + ' ' + e.tagline + ' ' + e.group).toLowerCase()) + '" title="' + esc(e.tagline) + '">' +
        '<div class="fx-thumb"><img src="' + esc(e.thumb || ('thumbs/' + e.id + '.jpg')) + '" alt="" loading="lazy" draggable="false" onerror="this.style.display=\'none\';this.parentElement.style.background=\'radial-gradient(120% 120% at 25% 20%, ' + pl.colors[0] + ', #05060A 62%)\'"><span class="fx-check">' + icon('check', 13, 2.4) + '</span></div>' +
        '<div class="fx-info"><h3>' + esc(e.name) + '</h3><p>' + esc(e.tagline) + '</p></div></button>';
    }).join('') + '<div class="empty-state" id="fxEmpty" style="display:none"><b>No scenes match that search</b>Try another word or pick “All”.</div></div>';
    return html;
  }
  function applyGalleryFilter() {
    var grid = $('fxGrid'); if (!grid) return;
    var cards = grid.querySelectorAll('.fx-card'), shown = 0, q = ui.search.trim().toLowerCase();
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      var ok = (ui.filter === 'All' || c.getAttribute('data-group') === ui.filter) && (!q || c.getAttribute('data-search').indexOf(q) >= 0);
      c.style.display = ok ? '' : 'none'; if (ok) shown++;
    }
    var em = $('fxEmpty'); if (em) em.style.display = shown ? 'none' : '';
    var cnt = $('fxCount'); if (cnt) cnt.textContent = String(shown);
  }
  function refreshGalleryActive() {
    var cards = document.querySelectorAll('.fx-card');
    var cur = activeCardId();
    for (var i = 0; i < cards.length; i++) cards[i].classList.toggle('active', cards[i].getAttribute('data-fx') === cur);
  }

  /* ------------------------------------------------------------------ */
  /* Center pages — Playlist                                             */
  /* ------------------------------------------------------------------ */
  function renderPlaylist() {
    var pl = settings.playlist, ids = pl.ids;
    var html = '';
    html += '<div class="card pl-head-card"><div class="pl-copy"><b>Rotate through scenes</b><small>Switch to the next scene in this list on a timer.</small></div><button class="switch ' + (pl.enabled ? 'on' : '') + '" data-toggle="playlistEnabled" role="switch" aria-checked="' + (pl.enabled ? 'true' : 'false') + '"></button></div>';
    html += '<div class="card" style="margin-top:12px"><div class="pl-settings">';
    html += '<div class="pl-field"><div class="ctl-head"><label>Switch every</label><span class="val" id="plIntVal">' + trimNum(pl.intervalMinutes) + ' min</span></div><input type="range" class="nr" data-pl="interval" min="0.5" max="60" step="0.5" value="' + pl.intervalMinutes + '" style="--p:' + pctOf(pl.intervalMinutes, 0.5, 60).toFixed(1) + '%"></div>';
    html += '<div class="pl-field"><div class="ctl-head"><label>Order</label></div>' + switchRow('Shuffle', '', 'data-toggle="plShuffle"', pl.shuffle) + '</div>';
    html += '<div class="pl-field pl-field-total"><div class="ctl-head"><label>Full rotation</label><span class="val" id="plTotal">' + fmtDuration(Math.max(0, ids.length - 1) * pl.intervalMinutes) + '</span></div></div>';
    html += '</div>';
    html += '<div class="ctl" style="margin-top:14px">' + switchRow('Start with a random scene', '', 'data-toggle="plRandomOnLaunch"', !!pl.randomOnLaunch) + '</div>';
    html += '<div class="ctl" style="margin-top:0">' + switchRow('Different scene on each display', '', 'data-toggle="plPerDisplay"', !!pl.perDisplay) + '</div>';
    html += '</div>';
    html += '<div class="pl-tools"><span class="sub"><b id="plCount">' + ids.length + '</b> of ' + E.length + ' scenes selected</span><div style="display:flex;gap:6px"><button class="btn ghost small" data-pl-all>Select all</button><button class="btn ghost small" data-pl-none>Clear all</button></div></div>';
    html += '<div class="pl-list">';
    E.forEach(function (e) {
      var idx = ids.indexOf(e.id), on = idx >= 0;
      var plObj = FX.getPalette(e, settings.effectParams[e.id].palette);
      html += '<div class="pl-row ' + (on ? 'on' : '') + '">' +
        '<button class="pl-check" data-pl-toggle="' + esc(e.id) + '" title="' + (on ? 'Remove from playlist' : 'Add to playlist') + '">' + icon('check', 12, 2.6) + '</button>' +
        '<div class="pl-thumb"><img src="' + esc(e.thumb || ('thumbs/' + e.id + '.jpg')) + '" alt="" loading="lazy" draggable="false" onerror="this.style.display=\'none\';this.parentElement.style.background=\'radial-gradient(120% 120% at 30% 20%, ' + plObj.colors[0] + ', #05060A 66%)\'"></div>' +
        '<div class="pl-name"><b>' + esc(e.name) + '</b><small>' + esc(e.category) + '</small></div>' +
        '<span class="pl-order">' + (on ? (idx + 1) : '') + '</span>' +
        '<div class="pl-arrows"><button class="icon-btn" data-pl-up="' + esc(e.id) + '" title="Move earlier"' + (!on || idx === 0 ? ' disabled' : '') + '>' + icon('up', 14) + '</button><button class="icon-btn" data-pl-down="' + esc(e.id) + '" title="Move later"' + (!on || idx === ids.length - 1 ? ' disabled' : '') + '>' + icon('down', 14) + '</button></div>' +
        '</div>';
    });
    html += '</div>';
    return html;
  }

  var LOOK_ART = {
    clean: 'radial-gradient(100% 100% at 20% 20%, #FF9A3D 0%, transparent 52%), radial-gradient(100% 100% at 82% 80%, #4AA8FF 0%, transparent 55%), linear-gradient(#080A12, #05060B)',
    cinematic: 'radial-gradient(100% 100% at 22% 24%, #FF8C42 0%, transparent 48%), radial-gradient(100% 100% at 78% 76%, #1C7B8C 0%, transparent 52%), linear-gradient(135deg, #12131C, #07090F)',
    crt: 'repeating-linear-gradient(0deg, rgba(0,0,0,.55) 0 1px, transparent 1px 3px), radial-gradient(100% 100% at 50% 40%, #FF4D8D 0%, #5B2BFF 42%, #05050A 82%)',
    dream: 'radial-gradient(100% 100% at 26% 28%, #FFB9E6 0%, transparent 48%), radial-gradient(100% 100% at 76% 70%, #9B7BFF 0%, transparent 52%), radial-gradient(100% 100% at 52% 96%, #5EF2E0 0%, transparent 48%), linear-gradient(#090712, #05060D)',
    raw: 'linear-gradient(135deg, #3A3E4E 0%, #1B1E2A 48%, #2B2F42 100%)'
  };
  var POST_FMT = {
    bloom: function (v) { return Math.round(v * 100) + '%'; }, chromatic: function (v) { return Math.round(v * 100) + '%'; },
    sharpen: function (v) { return Math.round(v * 100) + '%'; }, trails: function (v) { return Math.round(v * 100) + '%'; },
    rays: function (v) { return Math.round(v * 100) + '%'; }, flare: function (v) { return Math.round(v * 100) + '%'; },
    flicker: function (v) { return Math.round(v * 100) + '%'; }, rollBar: function (v) { return Math.round(v * 100) + '%'; },
    grain: function (v) { return (v * 100).toFixed(1) + '%'; }, vignette: function (v) { return Math.round(v * 100) + '%'; },
    maskIntensity: function (v) { return Math.round(v * 100) + '%'; }, curvature: function (v) { return Math.round(v * 100) + '%'; },
    pixelate: function (v) { return v <= 1 ? 'Off' : Math.round(v) + ' px'; },
    exposure: function (v) { return v.toFixed(2) + '×'; }, contrast: function (v) { return v.toFixed(2) + '×'; },
    saturation: function (v) { return Math.round(v * 100) + '%'; }, temperature: function (v) { return (v > 0 ? '+' : '') + v.toFixed(2); },
    hue: function (v) { return Math.round(v) + '°'; }
  };
  function postCtl(key, label, min, max, step) {
    var post = settings.post, v = post[key], pct = pctOf(v, min, max);
    return '<div class="ctl"><div class="ctl-head"><label>' + esc(label) + '</label><span class="val" data-pval="' + key + '">' + POST_FMT[key](v) + '</span></div><input type="range" class="nr" data-post="' + key + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + v + '" style="--p:' + pct.toFixed(1) + '%"' + (post.enabled === false ? ' disabled' : '') + '></div>';
  }
  function renderOled() {
    var o = settings.oled, on = !!o.pixelShift, dimAfter = o.dimAfterMinutes, dimPct = Math.round(o.dimLevel * 100);
    var html = '';
    html += '<div class="care-grid">';
    html += '<div class="care-card"><div class="care-card-head"><div><b>Pixel shift</b><small>Moves the picture by a few pixels every 95 seconds so no pixel shows the same thing for long.</small></div><button class="switch ' + (on ? 'on' : '') + '" data-toggle="pixelShift" role="switch" aria-checked="' + (on ? 'true' : 'false') + '"></button></div></div>';
    html += '<div class="care-card"><div class="care-card-head"><div><b>Dim over time</b><small>Lowers the brightness after the screensaver has been running for a while.</small></div></div>';
    html += '<div class="ctl"><div class="ctl-head"><label>Dim after</label><span class="val" data-oval="dimAfterMinutes">' + (dimAfter > 0 ? trimNum(dimAfter) + ' min' : 'Off') + '</span></div><input type="range" class="nr" data-oled="dimAfterMinutes" min="0" max="60" step="1" value="' + dimAfter + '" style="--p:' + pctOf(dimAfter, 0, 60).toFixed(1) + '%"></div>';
    html += '<div class="ctl"><div class="ctl-head"><label>Dim strength</label><span class="val" data-oval="dimLevel">' + dimPct + '% darker</span></div><input type="range" class="nr" data-oled="dimLevel" min="10" max="70" step="1" value="' + dimPct + '" style="--p:' + pctOf(dimPct, 10, 70).toFixed(1) + '%"' + (dimAfter > 0 ? '' : ' disabled') + '></div>';
    html += '<div class="ctl" style="margin-top:4px">' + switchRow('Reduce flashing', 'Limits sudden bright flashes in every scene.', 'data-toggle="reduceFlashing"', o.reduceFlashing !== false) + '</div>';
    html += '</div>';
    html += '</div>';
    return html;
  }

  /* ------------------------------------------------------------------ */
  /* Center pages — System                                               */
  /* ------------------------------------------------------------------ */
  /* Display options that apply to every scene (shown on the Settings page). */
  function displayCardHtml() {
    var r = settings.render, html = '';
    html += '<div class="sys-card wide display-card"><div class="sys-card-head"><div><b>Display</b></div></div>';
    html += '<div class="ctl"><div class="ctl-head"><label>Frame rate limit</label><span class="val" id="fpsVal">' + (r.fpsLimit === 0 ? 'Unlimited' : r.fpsLimit + ' FPS') + '</span></div><div class="seg" id="fpsSeg">' + FPS_CHOICES.map(function (v) {
      var active = (v === 0 && r.fpsLimit === 0) || (v !== 0 && r.fpsLimit === v);
      return '<button class="' + (active ? 'active' : '') + '" data-fps="' + v + '">' + (v === 0 ? 'Max' : v) + '</button>';
    }).join('') + '</div></div>';
    html += '<div class="ctl">' + switchRow('Match the display refresh rate', '', 'data-toggle="vsync"', r.vsync) + '</div>';
    html += '<div class="ctl"><div class="ctl-head"><label>Quality</label></div><div class="quality-grid">' + ['performance', 'balanced', 'high', 'ultra'].map(function (k) {
      var q = Q[k];
      return '<button class="quality-btn ' + (r.quality === k ? 'active' : '') + '" data-quality="' + k + '"><span class="q-tag"></span><b>' + q.name + '</b><small>' + q.note + '</small></button>';
    }).join('') + '</div>';
    html += '</div>';
    html += '<div class="panel-divider"></div>';
    html += switchRow('Show the time in a corner', '', 'data-toggle="showClock"', settings.display.showClock);
    html += switchRow('Show frame rate', '', 'data-toggle="showHud"', settings.render.showHud);
    var nbv = Math.round((settings.display.nonBlackBrightness || 1) * 100);
    html += '<div class="ctl" style="margin-top:14px"><div class="ctl-head"><label>Brightness</label><span class="val" id="nbVal">' + nbv + '%</span></div>' +
      '<input type="range" class="nr" id="nbRange" min="50" max="180" step="1" value="' + nbv + '" style="--p:' + pctOf(nbv, 50, 180).toFixed(1) + '%" aria-label="Brightness"></div>';
    html += '<div class="ctl-hint">Applies to every scene. Black areas always stay fully off.</div>';
    html += '</div>';
    return html;
  }
  function renderSystem() {
    var sy = settings.system, registered = !!state.windowsRegistered;
    var html = '';
    html += '<div class="sys-grid">';
    // Idle auto-launch
    html += '<div class="sys-card wide"><div class="sys-card-head"><div><b>Start automatically</b></div></div>' + switchRow('Start the screensaver when the PC is idle', '', 'data-toggle="idleEnabled"', sy.idleEnabled);
    html += '<div class="idle-time-row"><input class="num-input" id="idleMinutes" type="number" min="0.5" max="120" step="0.5" value="' + sy.idleMinutes + '"><span class="unit">minutes</span><input type="range" class="nr" data-sys="idleMinutes" min="0.5" max="60" step="0.5" value="' + Math.min(60, sy.idleMinutes) + '" style="flex:1;margin:0 6px;--p:' + pctOf(Math.min(60, sy.idleMinutes), 0.5, 60).toFixed(1) + '%"><span class="idle-big" id="idleBig">' + fmtDuration(sy.idleMinutes) + '</span></div>';
    html += '<div class="idle-presets">' + [1, 3, 5, 10, 15, 30, 60].map(function (v) { return '<button class="chip ' + (sy.idleMinutes === v ? 'active' : '') + '" data-idle-preset="' + v + '">' + v + ' min</button>'; }).join('') + '</div>';
    html += '</div>';

    html += displayCardHtml();

    // Startup & tray
    html += '<div class="sys-card"><div class="sys-card-head"><div><b>Startup</b></div></div>' + switchRow('Run Nocturne in the tray when Windows starts', '', 'data-toggle="launchAtLogin"', sy.launchAtLogin);
    html += '<div class="ctl" style="margin-top:0">' + switchRow('Lock the PC when the screensaver closes', '', 'data-toggle="lockOnExit"', !!sy.lockOnExit) + '</div>';
    html += '<div class="sys-actions"><button class="btn ghost small" data-action="openFolder">' + icon('folder', 13) + '<span>Open settings folder</span></button></div></div>';

    // Windows screensaver
    html += '<div class="sys-card"><div class="sys-card-head"><div><b>Windows screensaver</b></div></div>';
    html += '<p class="sys-copy">' + (registered ? 'Nocturne is set as your Windows screensaver.' : 'Use Nocturne as the screensaver in Windows settings, so Windows starts it after ' + fmtDuration(sy.idleMinutes) + ' of inactivity.') + '</p>';
    html += '<div class="sys-actions"><button class="btn ' + (registered ? 'ghost' : 'primary') + ' small" data-action="toggleWindows">' + icon(registered ? 'close' : 'monitor', 13) + '<span>' + (registered ? 'Stop using as Windows screensaver' : 'Set as Windows screensaver') + '</span></button></div></div>';

    // About
    html += '<div class="sys-card wide"><div class="sys-card-head"><div><b>About</b></div></div>';
    html += '<div class="kv"><span>Version</span><b>' + esc(state.appVersion || FX.VERSION) + '</b></div>';
    html += '<div class="kv"><span>Graphics</span><b id="gpuInfoText">' + esc(gpuLabel()) + '</b></div>';
    html += '<div class="sys-actions"><button class="btn danger small" data-action="resetSettings">' + icon('reset', 13) + '<span>Reset all settings</span></button></div></div>';
    html += '</div>';
    return html;
  }

  /* ------------------------------------------------------------------ */
  /* Page orchestration                                                  */
  /* ------------------------------------------------------------------ */
  function renderPage() {
    var page = PAGES[ui.page] ? ui.page : 'studio';
    var meta = PAGES[page];
    $('pageTitle').textContent = meta.title;
    if ($('pageSubtitle')) $('pageSubtitle').textContent = meta.sub || '';
    updatePreviewLabels();
    var html;
    switch (page) {
      case 'playlist': html = renderPlaylist(); break;
      case 'oled': html = renderOled(); break;
      case 'system': html = renderSystem(); break;
      default: html = renderStudio();
    }
    centerEl.innerHTML = '<div class="center-inner">' + html + '</div>';
    if (page === 'studio') applyGalleryFilter();
    updatePresetIndicators();
  }
  function renderNav() {
    var items = navEl.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('active', items[i].getAttribute('data-page') === ui.page);
    // the preview and scene settings only belong to the Screensavers page
    document.body.classList.toggle('no-inspector', ui.page !== 'studio');
  }
  function setPage(page) {
    if (!PAGES[page]) page = 'studio';
    ui.page = page; renderNav(); renderPage(); renderInspector(); centerEl.scrollTop = 0;
  }
  function renderAll() {
    applyTheme(); renderNav(); renderSidebarStatus(); renderPage(); renderInspector(); schedulePreview();
  }
  function rerenderKeepScroll() {
    var top = centerEl.scrollTop;
    renderPage();
    centerEl.scrollTop = top;
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */
  function selectEffect(id) {
    if (!E.some(function (e) { return e.id === id; })) return;
    var k = editingDisplay();
    if (k) {
      var sc = settings.displays.scenes; while (sc.length <= k) sc.push('');
      if (sc[k] === id) return;
      sc[k] = id;
      selectedForDisplay(); return;
    }
    if (settings.effectId === id) return;
    settings.effectId = id;
    var d = def(), p = settings.effectParams[id];
    settings.accent = FX.getPalette(d, p.palette).colors[0];
    settings.presetId = 'custom';
    applyTheme(); updatePresetIndicators();
    if (ui.page === 'studio') refreshGalleryActive();
    renderInspector(); updatePreviewLabels();
    markCustomPreset(); schedulePreview(); markDirty();
  }
  function setEffectParam(key, value, sourceEl) {
    var d = def(), p = settings.effectParams[d.id];
    p[key] = value;
    if (key === 'palette') {
      settings.accent = FX.getPalette(d, value).colors[0];
      applyTheme();
      var sc = inspectorEl.scrollTop; renderInspector(); inspectorEl.scrollTop = sc;
    }
    markCustomPreset(); updatePreviewLabels(); schedulePreview(); markDirty();
  }
  function setPostValue(key, value) {
    settings.post[key] = value;
    if (key === 'pixelate') settings.post[key] = Math.round(value);
    settings.post.look = 'custom';
    markCustomPreset(); schedulePreview(); markDirty();
  }
  function setLook(id) {
    settings.post = FX.applyPostLook(settings.post, id);
    markCustomPreset();
    rerenderKeepScroll();
    var sc = inspectorEl.scrollTop; renderInspector(); inspectorEl.scrollTop = sc;
    schedulePreview(); markDirty();
    var l = FX.POST_LOOKS.filter(function (x) { return x.id === id; })[0];
    if (l) toast('Post look — ' + l.name);
  }
  function toggleFromButton(btn) {
    btn.classList.toggle('on');
    var on = btn.classList.contains('on'); btn.setAttribute('aria-checked', on ? 'true' : 'false');
    return on;
  }
  function handleToggle(attr, name, btn) {
    if (attr === 'data-toggle') {
      if (name === 'vsync') { settings.render.vsync = toggleFromButton(btn); afterPreviewOnly(); }
      else if (name === 'showClock') { settings.display.showClock = toggleFromButton(btn); afterPreviewOnly(); }
      else if (name === 'showHud') { settings.render.showHud = toggleFromButton(btn); afterPreviewOnly(); }
      else if (name === 'postEnabled') { var on = toggleFromButton(btn); settings.post.enabled = on; if (on && settings.post.look === 'raw') settings.post.look = 'clean'; else if (!on) settings.post.look = 'raw'; afterPreviewOnly(); if (ui.page === 'post') rerenderKeepScroll(); }
      else if (name === 'playlistEnabled') { settings.playlist.enabled = toggleFromButton(btn); afterDirtyOnly(); rerenderKeepScroll(); }
      else if (name === 'plShuffle') { settings.playlist.shuffle = toggleFromButton(btn); afterDirtyOnly(); }
      else if (name === 'plRandomOnLaunch') { settings.playlist.randomOnLaunch = toggleFromButton(btn); afterDirtyOnly(); }
      else if (name === 'plPerDisplay') { settings.playlist.perDisplay = toggleFromButton(btn); afterDirtyOnly(); }
      else if (name === 'lockOnExit') { settings.system.lockOnExit = toggleFromButton(btn); afterDirtyOnly(); }
      else if (name === 'pixelShift') { settings.oled.pixelShift = toggleFromButton(btn); afterPreviewOnly(); rerenderKeepScroll(); }
      else if (name === 'reduceFlashing') { settings.oled.reduceFlashing = toggleFromButton(btn); afterPreviewOnly(); }
      else if (name === 'idleEnabled') { settings.system.idleEnabled = toggleFromButton(btn); afterDirtyOnly(); rerenderKeepScroll(); }
      else if (name === 'launchAtLogin') { settings.system.launchAtLogin = toggleFromButton(btn); afterDirtyOnly(); rerenderKeepScroll(); }
    } else if (attr === 'data-param-toggle') {
      var d = def(); settings.effectParams[d.id][name] = toggleFromButton(btn); afterPreviewOnly();
    }
  }
  function afterPreviewOnly() { markCustomPreset(); updatePreviewLabels(); schedulePreview(); markDirty(); }
  function afterDirtyOnly() { schedulePreview(); markDirty(); }

  function setWindowsRegistration(enable) {
    if (nativeAvailable) {
      postNative({ type: 'setWindowsScreensaver', enable: enable, idleMinutes: settings.system.idleMinutes });
    } else {
      state.windowsRegistered = enable;
      renderSidebarStatus(); rerenderKeepScroll();
      toast(enable ? 'Nocturne is now your Windows screensaver' : 'Windows screensaver removed');
    }
  }
  function chooseVideo() {
    if (nativeAvailable) { postNative({ type: 'chooseVideo' }); return; }
    toast('Choosing a video file works in the Nocturne desktop app', 'error');
  }
  function chooseBackground() {
    if (nativeAvailable) { postNative({ type: 'chooseBackground' }); return; }
    // browser demo: read as data URL
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      if (f.size > 25 * 1024 * 1024) { toast('Image is larger than 25 MB', 'error'); return; }
      var fr = new FileReader();
      fr.onload = function () {
        settings.background.mode = 'image'; settings.background.image = String(fr.result); ui.bgName = f.name;
        markCustomPreset(); markDirty(); rerenderKeepScroll(); schedulePreview(); toast('Background image added');
      };
      fr.readAsDataURL(f);
    };
    inp.click();
  }
  /* Reset to defaults: scene, palette, look, background, frame rate, OLED care, playlist order and system options
     all go back to FX.defaultSettings(); the Studio view (page, gallery filter, search, chosen names) is cleared
     as well, so the app returns to its first-run state. Custom saved looks are removed. */
  function resetAll() {
    openModal({
      title: 'Reset to defaults?',
      body: 'Every setting goes back to how Nocturne starts: Starfield, 60 FPS, High quality, screen care on. This cannot be undone.',
      confirmText: 'Reset to defaults', danger: true,
      onConfirm: function () {
        settings = FX.normalizeSettings(FX.defaultSettings());
        ui.filter = 'All'; ui.search = ''; ui.page = 'studio'; ui.bgName = ''; ui.videoName = '';
        applyTheme(); renderAll(); markDirty(); saveNow();
        if (nativeAvailable) postNative({ type: 'settingsReset', settings: settings });
        toast('Settings reset to defaults');
      }
    });
  }
  function saveCurrentPreset(name) {
    var d = def(), pl = pal();
    var snap = FX.lookSnapshot(settings);
    snap.effectParams = {}; snap.effectParams[d.id] = FX.clone(settings.effectParams[d.id]);
    var p = { id: 'user-' + Date.now().toString(36), name: name.slice(0, 40), art: presetArtFor(d, pl), snapshot: snap };
    settings.customPresets.push(p);
    settings.presetId = p.id;
    markDirty(); rerenderKeepScroll();
    if (ui.page !== 'studio') { ui.page = 'studio'; renderNav(); renderPage(); renderInspector(); }
    toast('Preset saved — ' + p.name);
  }

  /* ------------------------------------------------------------------ */
  /* Event handling — center                                             */
  /* ------------------------------------------------------------------ */
  centerEl.addEventListener('click', function (ev) {
    var t = ev.target;
    var hit;
    if ((hit = t.closest('[data-delpreset]'))) {
      var id = hit.getAttribute('data-delpreset');
      settings.customPresets = settings.customPresets.filter(function (p) { return p.id !== id; });
      if (settings.presetId === id) settings.presetId = 'custom';
      updatePresetIndicators(); rerenderKeepScroll(); markDirty();
      toast('Custom preset deleted'); return;
    }
    if ((hit = t.closest('[data-preset]'))) { applyPreset(hit.getAttribute('data-preset')); return; }
    if (t.closest('[data-add-preset]')) {
      var d = def();
      openModal({ title: 'Save look as preset', body: 'Saves the current scene, background, post look and frame settings.', input: true, placeholder: 'Preset name', value: d.name + ' · ' + pal().name, confirmText: 'Save', onConfirm: saveCurrentPreset });
      return;
    }
    if ((hit = t.closest('[data-chip]'))) {
      ui.filter = hit.getAttribute('data-chip');
      var chips = centerEl.querySelectorAll('.chip[data-chip]');
      for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', chips[i] === hit);
      applyGalleryFilter(); return;
    }
    if ((hit = t.closest('[data-display]'))) {
      var dv = hit.getAttribute('data-display');
      if (dv === 'all') { settings.displays.mode = 'same'; ui.display = 0; }
      else { settings.displays.mode = 'each'; ui.display = parseInt(dv, 10) || 0; }
      selectedForDisplay(); return;
    }
    if ((hit = t.closest('[data-display-scene]'))) {
      var dk = editingDisplay(); if (!dk) return;
      var dsc = settings.displays.scenes; while (dsc.length <= dk) dsc.push('');
      dsc[dk] = hit.getAttribute('data-display-scene') === 'off' ? 'off' : '';
      selectedForDisplay(); return;
    }
    if ((hit = t.closest('[data-fx]'))) { selectEffect(hit.getAttribute('data-fx')); return; }
    if ((hit = t.closest('[data-fps]'))) {
      var fv = parseInt(hit.getAttribute('data-fps'), 10);
      settings.render.fpsLimit = fv;
      var fseg = document.querySelectorAll('#fpsSeg button'); for (var fi = 0; fi < fseg.length; fi++) fseg[fi].classList.toggle('active', fseg[fi] === hit);
      $('fpsVal').textContent = fv === 0 ? 'Unlimited' : fv + ' FPS';
      afterPreviewOnly(); return;
    }
    if ((hit = t.closest('[data-quality]'))) {
      settings.render.quality = hit.getAttribute('data-quality');
      var qbs = document.querySelectorAll('.quality-btn'); for (var qj = 0; qj < qbs.length; qj++) qbs[qj].classList.toggle('active', qbs[qj] === hit);
      updatePreviewLabels(); afterPreviewOnly(); return;
    }
    if ((hit = t.closest('[data-toggle]'))) { handleToggle('data-toggle', hit.getAttribute('data-toggle'), hit); return; }
    if ((hit = t.closest('[data-param-toggle]'))) { handleToggle('data-param-toggle', hit.getAttribute('data-param-toggle'), hit); return; }
    if ((hit = t.closest('[data-palette]'))) { setEffectParam('palette', hit.getAttribute('data-palette'), hit); return; }
    if ((hit = t.closest('[data-look]'))) { setLook(hit.getAttribute('data-look')); return; }
    if ((hit = t.closest('[data-bg-mode]'))) {
      settings.background.mode = hit.getAttribute('data-bg-mode'); markCustomPreset(); markDirty(); rerenderKeepScroll(); schedulePreview(); return;
    }
    if ((hit = t.closest('[data-bg-preset]'))) {
      settings.background.mode = 'gradient'; settings.background.preset = hit.getAttribute('data-bg-preset'); markCustomPreset(); markDirty(); rerenderKeepScroll(); schedulePreview(); return;
    }
    if (t.closest('[data-bg-choose]')) { chooseBackground(); return; }
    if (t.closest('[data-video-choose]')) { chooseVideo(); return; }
    if (t.closest('[data-bg-remove]')) {
      settings.background.mode = 'none'; settings.background.image = ''; ui.bgName = ''; markCustomPreset(); markDirty(); rerenderKeepScroll(); schedulePreview(); return;
    }
    // playlist
    if ((hit = t.closest('[data-pl-toggle]'))) {
      var pid = hit.getAttribute('data-pl-toggle'), ids = settings.playlist.ids, ix = ids.indexOf(pid);
      if (ix >= 0) ids.splice(ix, 1); else ids.push(pid);
      markDirty(); rerenderKeepScroll(); schedulePreview(); return;
    }
    if ((hit = t.closest('[data-pl-up]'))) { movePlaylist(hit.getAttribute('data-pl-up'), -1); return; }
    if ((hit = t.closest('[data-pl-down]'))) { movePlaylist(hit.getAttribute('data-pl-down'), 1); return; }
    if (t.closest('[data-pl-all]')) { settings.playlist.ids = E.map(function (e) { return e.id; }); markDirty(); rerenderKeepScroll(); return; }
    if (t.closest('[data-pl-none]')) { settings.playlist.ids = []; markDirty(); rerenderKeepScroll(); return; }
    // idle presets
    if ((hit = t.closest('[data-idle-preset]'))) {
      settings.system.idleMinutes = parseFloat(hit.getAttribute('data-idle-preset')); markDirty(); rerenderKeepScroll(); return;
    }
    // system actions
    if ((hit = t.closest('[data-action]'))) {
      var act = hit.getAttribute('data-action');
      if (act === 'openFolder') { if (nativeAvailable) postNative({ type: 'openDataFolder' }); else toast('This folder is available in the Nocturne desktop app'); }
      else if (act === 'toggleWindows') setWindowsRegistration(!state.windowsRegistered);
      else if (act === 'resetSettings') resetAll();
      return;
    }
  });
  function movePlaylist(id, dir) {
    var ids = settings.playlist.ids, i = ids.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    var tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp;
    markDirty(); rerenderKeepScroll();
  }
  centerEl.addEventListener('input', function (ev) {
    var t = ev.target, hit;
    if (t.id === 'fxSearch') { ui.search = t.value; applyGalleryFilter(); return; }
    if (t.id === 'nbRange') {
      var nbc = Math.round(parseFloat(t.value) || 100);
      settings.display.nonBlackBrightness = nbc / 100;
      t.style.setProperty('--p', pctOf(nbc, 50, 180).toFixed(1) + '%');
      var nvc = $('nbVal'); if (nvc) nvc.textContent = nbc + '%';
      schedulePreview(); markDirty(); return;
    }
    if (t.id === 'fpsCustom') { /* handled by inspector, but just in case */ return; }
    if (t.hasAttribute('data-post')) {
      var key = t.getAttribute('data-post'), v = parseFloat(t.value), min = parseFloat(t.min), max = parseFloat(t.max);
      t.style.setProperty('--p', pctOf(v, min, max).toFixed(1) + '%');
      var lab = centerEl.querySelector('[data-pval="' + key + '"]'); if (lab) lab.textContent = POST_FMT[key](key === 'pixelate' ? Math.round(v) : v);
      setPostValue(key, key === 'pixelate' ? Math.round(v) : v);
      return;
    }
    if (t.hasAttribute('data-bg-range')) {
      var bk = t.getAttribute('data-bg-range'), bv = parseFloat(t.value);
      t.style.setProperty('--p', pctOf(bv, parseFloat(t.min), parseFloat(t.max)).toFixed(1) + '%');
      if (bk === 'blur') { settings.background.blur = bv; var bl = centerEl.querySelector('[data-bval="blur"]'); if (bl) bl.textContent = Math.round(bv) + ' px blur'; }
      else { settings.background.dim = bv / 100; var dl = centerEl.querySelector('[data-bval="dim"]'); if (dl) dl.textContent = Math.round(bv) + '%'; }
      markCustomPreset(); schedulePreview(); markDirty(); return;
    }
    if (t.hasAttribute('data-oled')) {
      var ok = t.getAttribute('data-oled'), ov = parseFloat(t.value);
      t.style.setProperty('--p', pctOf(ov, parseFloat(t.min), parseFloat(t.max)).toFixed(1) + '%');
      if (ok === 'dimAfterMinutes') {
        settings.oled.dimAfterMinutes = ov;
        var ol = centerEl.querySelector('[data-oval="dimAfterMinutes"]'); if (ol) ol.textContent = ov > 0 ? trimNum(ov) + ' min' : 'Off';
        var st = centerEl.querySelector('[data-oled="dimLevel"]'); if (st) st.disabled = ov <= 0;
        updateOledHero(); markDirty(); return;
      } else {
        settings.oled.dimLevel = ov / 100;
        var ol2 = centerEl.querySelector('[data-oval="dimLevel"]'); if (ol2) ol2.textContent = Math.round(ov) + '% darker';
        updateOledHero(); markDirty(); return;
      }
    }
    if (t.hasAttribute('data-sys')) {
      var sv = clamp(parseFloat(t.value), 0.5, 60);
      settings.system.idleMinutes = sv;
      t.style.setProperty('--p', pctOf(sv, 0.5, 60).toFixed(1) + '%');
      var num = $('idleMinutes'); if (num) num.value = sv;
      var big = $('idleBig'); if (big) big.textContent = fmtDuration(sv);
      var chips = centerEl.querySelectorAll('[data-idle-preset]'); for (var ci = 0; ci < chips.length; ci++) chips[ci].classList.toggle('active', parseFloat(chips[ci].getAttribute('data-idle-preset')) === sv);
      markDirty(); return;
    }
    if (t.hasAttribute('data-pl')) {
      var pv = parseFloat(t.value); settings.playlist.intervalMinutes = pv; t.style.setProperty('--p', pctOf(pv, 0.5, 60).toFixed(1) + '%');
      var iv = $('plIntVal'); if (iv) iv.textContent = trimNum(pv) + ' min';
      var tot = $('plTotal'); if (tot) tot.textContent = fmtDuration(Math.max(0, settings.playlist.ids.length - 1) * pv);
      markDirty(); schedulePreview(); return;
    }
  });
  centerEl.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.hasAttribute('data-post-select')) {
      var key = t.getAttribute('data-post-select'); setPostValue(key, t.value);
      // look becomes custom; refresh card active states without losing scroll
      var cards = centerEl.querySelectorAll('.look-card'); for (var i = 0; i < cards.length; i++) cards[i].classList.remove('active');
      return;
    }
    if (t.id === 'idleMinutes') {
      var v = clamp(parseFloat(t.value) || 5, 0.5, 120); t.value = v;
      settings.system.idleMinutes = v; markDirty(); rerenderKeepScroll(); return;
    }
  });
  function updateOledHero() {
    // lightweight refresh of the three hero stats
    var hero = centerEl.querySelector('.oled-stats'); if (!hero) return;
    var o = settings.oled, on = !!o.pixelShift, da = o.dimAfterMinutes, dp = Math.round(o.dimLevel * 100);
    hero.innerHTML = '<div class="oled-stat"><b>' + (on ? 'ON' : 'OFF') + '</b><span>Pixel shift</span></div><div class="oled-stat"><b>' + (da > 0 ? trimNum(da) + ' min' : '—') + '</b><span>Auto-dim delay</span></div><div class="oled-stat"><b>' + (da > 0 ? dp + '%' : '0%') + '</b><span>Max dim strength</span></div>';
  }

  /* ------------------------------------------------------------------ */
  /* Event handling — inspector                                          */
  /* ------------------------------------------------------------------ */
  inspectorEl.addEventListener('click', function (ev) {
    var t = ev.target, hit;
    if ((hit = t.closest('[data-goto]'))) { setPage(hit.getAttribute('data-goto')); return; }
    if (t.closest('[data-video-choose]')) { chooseVideo(); return; }
    if ((hit = t.closest('[data-palette]'))) { setEffectParam('palette', hit.getAttribute('data-palette'), hit); return; }
    if ((hit = t.closest('[data-toggle]'))) { handleToggle('data-toggle', hit.getAttribute('data-toggle'), hit); return; }
    if ((hit = t.closest('[data-param-toggle]'))) { handleToggle('data-param-toggle', hit.getAttribute('data-param-toggle'), hit); return; }
    if ((hit = t.closest('[data-fps]'))) {
      var v = parseInt(hit.getAttribute('data-fps'), 10);
      settings.render.fpsLimit = v;
      var seg = document.querySelectorAll('#fpsSeg button'); for (var i = 0; i < seg.length; i++) seg[i].classList.toggle('active', seg[i] === hit);
      $('fpsVal').textContent = v === 0 ? 'Unlimited' : v + ' FPS';
      var ci = $('fpsCustom'); if (ci) ci.value = v > 0 ? v : '';
      afterPreviewOnly(); return;
    }
    if ((hit = t.closest('[data-quality]'))) {
      var qk = hit.getAttribute('data-quality');
      settings.render.quality = qk;
      var qb = document.querySelectorAll('.quality-btn'); for (var qi = 0; qi < qb.length; qi++) qb[qi].classList.toggle('active', qb[qi] === hit);
      updatePreviewLabels(); afterPreviewOnly(); return;
    }
  });
  inspectorEl.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t.hasAttribute('data-param-input') && t.tagName === 'INPUT') {
      var key = t.getAttribute('data-param-input'), d = def(), p = d.params.filter(function (x) { return x.key === key; })[0];
      var v = parseFloat(t.value);
      t.style.setProperty('--p', pctOf(v, parseFloat(t.min), parseFloat(t.max)).toFixed(1) + '%');
      var val = t.closest('.ctl').querySelector('[data-val]'); if (val) val.textContent = fmtParam(p, v);
      setEffectParam(key, v, t); return;
    }
    if (t.id === 'nbRange') {
      var nbv = Math.round(parseFloat(t.value) || 100);
      settings.display.nonBlackBrightness = nbv / 100;
      t.style.setProperty('--p', pctOf(nbv, 50, 180).toFixed(1) + '%');
      var nv = $('nbVal'); if (nv) nv.textContent = nbv + '%';
      schedulePreview(); markDirty(); return;
    }
    if (t.id === 'fpsCustom') {
      var raw = t.value.trim(); if (raw === '') return;
      var n = parseInt(raw, 10); if (!isFinite(n)) return;
      n = clamp(n, 1, 360); settings.render.fpsLimit = n;
      var seg = document.querySelectorAll('#fpsSeg button'); for (var i = 0; i < seg.length; i++) seg[i].classList.toggle('active', parseInt(seg[i].getAttribute('data-fps'), 10) === n);
      $('fpsVal').textContent = n + ' FPS';
      afterPreviewOnly(); return;
    }
  });
  inspectorEl.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.hasAttribute('data-param-input') && t.tagName === 'SELECT') {
      setEffectParam(t.getAttribute('data-param-input'), t.value, t); return;
    }
    if (t.id === 'fpsCustom') {
      var n = clamp(parseInt(t.value, 10) || settings.render.fpsLimit || 60, 1, 360);
      t.value = n; settings.render.fpsLimit = n;
      var seg = document.querySelectorAll('#fpsSeg button'); for (var i = 0; i < seg.length; i++) seg[i].classList.toggle('active', parseInt(seg[i].getAttribute('data-fps'), 10) === n);
      $('fpsVal').textContent = n + ' FPS'; afterPreviewOnly();
    }
  });

  /* ------------------------------------------------------------------ */
  /* Preview iframe messages & topbar                                    */
  /* ------------------------------------------------------------------ */
  window.addEventListener('message', function (ev) {
    var d = ev.data; if (!d || typeof d !== 'object' || d.source !== 'nocturne-preview') return;
    if (d.type === 'log') { postNative({ type: 'debugLog', level: d.level || 'info', message: 'preview: ' + (d.message || '') }); return; }
    if (d.type === 'ready') {
      // Handshake only: the veil lifts when the first "stats" frame proves the scene is actually rendering.
      ui.previewReady = true; ui.liveSrc = iframe.getAttribute('src'); ui.frameStartedAt = ui.frameStartedAt || Date.now();
      ui.lastPingAt = 0;
      sendSettingsToPreview(); return;
    }
    if (d.type === 'stalled') {
      // the frame lost its WebGL context or hit a fatal render error: bring up a fresh one
      previewStalled('Preview restarted');
      reloadPreview('frame reported ' + (d.reason || 'stall'));
      return;
    }
    if (d.type === 'stats') {
      ui.previewReady = true;   // flowing stats are the strongest proof the frame is up
      ui.liveSrc = iframe.getAttribute('src');
      previewAlive();
      if (d.gpu) {
        state.gpuName = d.gpu; state.gpuTier = d.gpuTier || '';
        var gl = $('gpuInfoText'); if (gl) gl.textContent = gpuLabel();
        var gh = $('insGpuHint');
        if (gh) {
          var rq = settings.render.quality;
          var tip = (state.gpuTier === 'integrated' || state.gpuTier === 'software') && (rq === 'high' || rq === 'ultra') ? ' · tip: Balanced or Performance runs smoothest on this adapter' : '';
          gh.textContent = gpuLabel();
        }
      }
      var fpsTxt = d.fps > 0 ? (Math.round(d.fps * 10) / 10).toFixed(1) : '—';
      $o('pvFps').textContent = fpsTxt + ' FPS';
      $o('pvRes').textContent = d.width + '×' + d.height;
      if ($o('pvSrc')) {
        // only shown when the scene really renders at a different resolution than it is presented at
        $o('pvSrc').textContent = 'src ' + d.sourceW + '×' + d.sourceH;
        $o('pvSrc').style.display = (d.sourceW === d.width && d.sourceH === d.height) ? 'none' : '';
      }
            if (Q[d.quality]) $o('pvQuality').textContent = Q[d.quality].name;
      $o('pvTarget').textContent = (d.target === 0 ? 'Unlimited' : d.target + ' FPS') + '';
      $o('pvFps').title = 'Frame rate measured in this preview.';
    }
  });
  iframe.addEventListener('load', function () {
    // A loaded frame is not live until its "ready"/"stats" messages arrive - unless this same load already
    // handshook before the load event fired (the first boot can finish in that order).
    var cur = iframe.getAttribute('src');
    if (!(ui.previewReady && ui.liveSrc === cur)) {
      ui.previewReady = false;
      ui.frameStartedAt = Date.now(); ui.lastStatsAt = 0; ui.lastPingAt = 0;
      previewStalled('Starting preview');
    }
    setTimeout(pingPreview, 40);
    setTimeout(function () { if (ui.previewReady) sendSettingsToPreview(); }, 60);
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    // timers and rAF were throttled while hidden: restart the grace period instead of counting that time as a stall
    if (ui.previewReady) { ui.lastStatsAt = Date.now(); ui.lastPingAt = 0; }
    else { ui.frameStartedAt = Date.now(); ui.lastPingAt = 0; }
  });
  navEl.addEventListener('click', function (ev) {
    var b = ev.target.closest('.nav-item'); if (!b) return;
    setPage(b.getAttribute('data-page'));
  });
  $('btnPreview').addEventListener('click', function () {
    if (nativeAvailable) { postNative({ type: 'preview' }); toast('Launching full-screen preview…'); }
    else toast('Launch the desktop app to preview full screen', 'error');
  });
  if ($('btnReset')) $('btnReset').addEventListener('click', function () { resetAll(); });
  window.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && openModal._close && $('modalRoot').classList.contains('open')) openModal._close();
    if (ev.ctrlKey && ev.key.toLowerCase() === 'f' && ui.page === 'studio') { var s = $('fxSearch'); if (s) { ev.preventDefault(); s.focus(); s.select(); } }
  });
  window.addEventListener('resize', function () { /* layout is CSS-driven */ });
  window.addEventListener('error', function (ev) { logUiError('window', ev.error || ev.message); });

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */
  function init() {
    if (qs.get('page') && PAGES[qs.get('page')]) ui.page = qs.get('page');
    if (qs.get('fx') && E.some(function (e) { return e.id === qs.get('fx'); })) {
      settings.effectId = qs.get('fx');
      var d0 = def(); settings.accent = FX.getPalette(d0, settings.effectParams[d0.id].palette).colors[0];
    }
    applyTheme();
    renderAll();
    setSaveState('saved');
    // First run (or a legacy/minimal file) — persist the fully normalized settings tree.
    if (nativeAvailable && (!boot || !boot.settings || !boot.settings.effectParams)) {
      saveNow();
    }
    // Preview handshake: the iframe may have said "ready" before these listeners existed, so ping it once,
    // then let the watchdog keep it healthy for the rest of the session.
    ui.frameStartedAt = ui.frameStartedAt || Date.now();
    if (!ui.previewReady) setPreviewLive(false, 'Starting preview');
    setTimeout(pingPreview, 300);
    setTimeout(pingPreview, 1200);
    setInterval(previewWatchdog, 500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
