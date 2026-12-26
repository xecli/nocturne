/* Nocturne — screensaver runtime: settings, FPS limiter, playlist, OLED care, clock, HUD */
(function (global) {
  'use strict';
  var FX = global.NocturneFX, U = FX.util;
  var qs = new URLSearchParams(global.location.search);
  var boot = global.__NOCTURNE_BOOT__ || null;
  var isEmbedQuery = qs.get('embed') === '1';
  var isEmbed = isEmbedQuery || (!boot && global.parent !== global && !qs.get('demo'));
  var isThumb = qs.get('thumb') === '1';
  var inFrame = (global.parent !== global);
  var mode = (inFrame && qs.get('demo') !== '1') ? 'embed' : (boot ? (boot.mode || 'saver') : (isThumb ? 'thumb' : (isEmbed ? 'embed' : (qs.get('pane') === '1' ? 'pane' : 'demo'))));
  var isPane = mode === 'pane';
  var isFullSaver = mode === 'saver' && !isEmbed && !isThumb && !isPane;
  var bootInfo = boot || {};
  var envInfo = { monitorIndex: bootInfo.monitorIndex || 0, monitorCount: bootInfo.monitorCount || 1 };
  var monitorHz = bootInfo.refreshHz || 0; // refresh rate of the panel this saver window sits on (0 = unknown, e.g. preview iframe)
  var onBattery = !!bootInfo.onBattery;    // on battery the saver never runs above 30 fps

  /* ------------------------------------------------------------------ */
  /* GPU detection (reported to the manager for hardware-aware defaults)  */
  /* ------------------------------------------------------------------ */
  function detectGPU() {
    var info = { renderer: '', name: 'Unknown graphics', tier: 'unknown' };
    try {
      var c = document.createElement('canvas');
      var gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) { info.name = 'No WebGL'; info.tier = 'none'; return info; }
      var ext = gl.getExtension('WEBGL_debug_renderer_info');
      var r = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : (gl.getParameter(gl.RENDERER) || '');
      info.renderer = String(r || '');
      var m = info.renderer.match(/ANGLE \([^,]+, ([^(]+?) \(0x[0-9A-Fa-f]+\)/);
      if (m) info.name = m[1].trim();
      else if (info.renderer) info.name = info.renderer.split(',')[0].replace(/^ANGLE \(/, '').trim();
      if (/SwiftShader|llvmpipe|Basic Render|Software/i.test(info.renderer)) info.tier = 'software';
      else if (/NVIDIA|GeForce|RTX|GTX|Quadro|Radeon RX|Radeon Pro|Intel.*Arc/i.test(info.renderer)) info.tier = 'discrete';
      else if (/Intel|HD Graphics|UHD|Iris/i.test(info.renderer)) info.tier = 'integrated';
      else if (/Radeon|AMD/i.test(info.renderer)) info.tier = 'other';
      try { var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); } catch (e) { }
    } catch (e) { }
    return info;
  }
  var gpuInfo = detectGPU();

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), wrap = $('scene-wrap'), bgLayer = $('bg-layer'), bgArt = $('bg-art'), bgDim = $('bg-dim');
  var displayCanvas = $('scene'), overlayCanvas = $('fx-overlay'), vignette = $('vignette');
  var clockEl = $('clock'), clockDate = $('clock-date'), clockTime = $('clock-time');
  var fxLabel = $('effect-label'), labelKicker = $('label-kicker'), labelName = $('label-name');
  var hud = $('hud'), hint = $('hint'), dimEl = $('dim'), fadeEl = $('fade'), errorBox = $('error-box');

  global.addEventListener('error', function (ev) {
    if (isEmbed) sendToParent({ source: 'nocturne-preview', type: 'log', level: 'error', message: 'JS error: ' + ev.message + ' @ ' + (ev.filename || '') + ':' + ev.lineno + ':' + ev.colno });
  });
  global.addEventListener('unhandledrejection', function (ev) {
    if (isEmbed) sendToParent({ source: 'nocturne-preview', type: 'log', level: 'error', message: 'Promise error: ' + (ev.reason && ev.reason.message ? ev.reason.message : String(ev.reason)) });
  });

  if (isEmbed) document.body.classList.add('embed');
  if (isThumb) document.body.classList.add('thumb');
  if (isPane) document.body.classList.add('pane');
  if (mode === 'demo') document.body.classList.add('demo');

  var settings = null, renderer = null, running = false, ready = false, receivedFromManager = false;
  var lastDef = null;

  /* ------------------------------------------------------------------ */
  /* Demo / thumbnail settings from URL                                  */
  /* ------------------------------------------------------------------ */
  function buildDemoSettings() {
    var s = FX.defaultSettings();
    if (isThumb) {
      s.background.mode = 'none';
      s.post = FX.applyPostLook(s.post, qs.get('post') || 'clean');
      s.display.showClock = false;
      s.render.fpsLimit = 60;
    }
    var fx = qs.get('fx');
    if (fx && FX.EFFECTS.some(function (f) { return f.id === fx; })) s.effectId = fx;
    var pal = qs.get('palette');
    var def = FX.effectById(s.effectId);
    if (pal && def.palettes.some(function (p) { return p.id === pal; })) s.effectParams[def.id].palette = pal;
    if (qs.get('bg')) {
      var bgId = qs.get('bg');
      if (bgId === 'none') s.background.mode = 'none';
      else if (FX.BACKGROUNDS.some(function (b) { return b.id === bgId; })) { s.background.mode = 'gradient'; s.background.preset = bgId; s.background.dim = parseFloat(qs.get('dim') || '0.3'); }
    }
    if (qs.get('quality') && FX.QUALITY[qs.get('quality')]) s.render.quality = qs.get('quality');
    if (qs.get('fps')) s.render.fpsLimit = parseInt(qs.get('fps'), 10) || 0;
    if (qs.get('vsync') === '0') s.render.vsync = false;
    if (qs.get('post')) {
      var postId = qs.get('post');
      if (postId === 'raw') s.post.enabled = false;
      else if (FX.POST_LOOKS.some(function (p) { return p.id === postId; })) s.post = FX.applyPostLook(s.post, postId);
      else if (postId === 'off') s.post.enabled = false;
    }
    if (qs.get('mask')) s.post.maskStyle = qs.get('mask');
    ['bloom', 'chromatic', 'grain', 'vignette', 'maskIntensity', 'curvature', 'exposure', 'contrast', 'saturation', 'temperature', 'hue', 'sharpen', 'pixelate', 'trails', 'rays', 'flare', 'flicker', 'rollBar'].forEach(function (k) {
      if (qs.get(k) !== null && qs.get(k) !== '') s.post[k] = parseFloat(qs.get(k));
    });
    if (qs.get('clock') === '0' || isThumb || isPane) s.display.showClock = false;
    if (qs.get('nb') !== null && qs.get('nb') !== '') s.display.nonBlackBrightness = parseFloat(qs.get('nb'));
    if (qs.get('hud') === '1') s.render.showHud = true;
    if (isThumb) s.background.mode = qs.get('bg') ? s.background.mode : 'none';
    if (qs.get('phase')) s.effectParams[def.id].phase = qs.get('phase');
    if (qs.get('video')) s.video.file = qs.get('video');
    if (qs.get('fit') && (qs.get('fit') === 'cover' || qs.get('fit') === 'contain')) s.effectParams[def.id].fit = qs.get('fit');
    return FX.normalizeSettings(s);
  }

  /* ------------------------------------------------------------------ */
  /* Boot message                                                        */
  /* ------------------------------------------------------------------ */
  function postNative(msg) {
    if (isEmbed) return;
    try { if (global.chrome && global.chrome.webview) global.chrome.webview.postMessage(msg); } catch (e) { }
  }
  function sendToParent(msg) {
    if (!isEmbed) return;
    try { global.parent.postMessage(msg, '*'); } catch (e) { }
  }
  function logError(where, err) {
    var text = '[' + where + '] ' + (err && err.message ? err.message : (err && err.stack ? err.stack : String(err)));
    if (global.console) console.error(text);
    postNative({ type: 'debugLog', level: 'error', message: text });
    if (isEmbed) sendToParent({ source: 'nocturne-preview', type: 'log', level: 'error', message: text });
  }

  /* ------------------------------------------------------------------ */
  /* Background layer                                                    */
  /* ------------------------------------------------------------------ */
  var bgToken = 0;
  function applyBackground(bg) {
    var token = ++bgToken;
    bgLayer.classList.remove('has-art', 'mode-gradient', 'mode-image');
    bgArt.style.animationName = '';
    bgArt.style.backgroundImage = 'none';
    bgDim.style.opacity = '0';
    document.documentElement.style.setProperty('--bg-blur', '0px');
    wrap.style.setProperty('--bg-blur', '0px');
    if (!bg || bg.mode === 'none') return;
    if (bg.mode === 'gradient') {
      var def = FX.backgroundById(bg.preset);
      bgLayer.classList.add('mode-gradient', 'has-art');
      bgArt.style.backgroundImage = def.css;
      bgArt.style.backgroundSize = 'cover';
      wrap.style.setProperty('--bg-blur', (bg.blur * 0.28).toFixed(1) + 'px');
      bgDim.style.opacity = String(bg.dim);
    } else if (bg.mode === 'image' && bg.image) {
      var isData = bg.image.indexOf('data:') === 0;
      var url = isData ? bg.image : ('https://nocturne-bg.local/' + encodeURIComponent(bg.image));
      // verify it resolves before revealing (demo browsers will not have the virtual host)
      var img = new Image();
      img.onload = function () {
        if (token !== bgToken) return;
        bgLayer.classList.add('mode-image', 'has-art');
        bgArt.style.backgroundImage = 'url("' + url + '")';
        bgArt.style.backgroundSize = 'cover';
        wrap.style.setProperty('--bg-blur', bg.blur.toFixed(1) + 'px');
        bgDim.style.opacity = String(bg.dim);
      };
      img.onerror = function () { if (token === bgToken) { bgLayer.classList.remove('has-art', 'mode-image'); } };
      img.src = url;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Clock                                                               */
  /* ------------------------------------------------------------------ */
  function updateClock() {
    var now = new Date();
    var hh = String(now.getHours()).padStart(2, '0');
    var mm = String(now.getMinutes()).padStart(2, '0');
    clockTime.textContent = hh + ':' + mm;
    var dateTxt = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    clockDate.textContent = dateTxt.toUpperCase();
  }
  function updateClockVisibility() {
    if (!settings) return;
    var def = FX.effectById(settings.effectId);
    var show = !!settings.display.showClock && !def.suppressClock && !isThumb && !isPane;
    clockEl.classList.toggle('visible', show);
  }

  /* ------------------------------------------------------------------ */
  /* Pixel shift + label + hint                                          */
  /* ------------------------------------------------------------------ */
  var shiftPoints = [[2, -1], [-4, 2], [-2, 4], [3, 3], [4, -2], [-3, -3], [1, 4], [-4, -1], [2, 2], [-1, -4]];
  var shiftIdx = 0, shiftNext = 0, shiftOn = false;
  function setPixelShift(enable) {
    if (!isFullSaver || !enable) {
      shiftOn = false;
      wrap.style.transition = 'none';
      wrap.style.transform = 'none';
      // re-enable transition next frame for saver toggles
      requestAnimationFrame(function () { wrap.style.transition = ''; });
      return;
    }
    if (shiftOn) return;
    shiftOn = true;
    shiftIdx = 0;
    shiftNext = 0;
    wrap.style.transform = 'translate3d(2px,-1px,0) scale(1.008)';
  }
  function tickPixelShift(now) {
    if (!shiftOn) return;
    if (now >= shiftNext) {
      shiftIdx = (shiftIdx + 1) % shiftPoints.length;
      var p = shiftPoints[shiftIdx];
      wrap.style.transform = 'translate3d(' + p[0] + 'px,' + p[1] + 'px,0) scale(1.008)';
      shiftNext = now + 95 * 1000;
    }
  }
  var labelTimer = 0, hintTimer = 0;
  function showEffectLabel(def, withHint) {
    if (!isFullSaver) return;
    var idx = 1;
    for (var i = 0; i < FX.EFFECTS.length; i++) if (FX.EFFECTS[i].id === def.id) { idx = i + 1; break; }
    labelKicker.textContent = ('0' + idx).slice(-2) + ' / ' + FX.EFFECTS.length + '  ·  ' + def.category.toUpperCase();
    labelName.textContent = def.name;
    fxLabel.classList.add('show');
    clearTimeout(labelTimer);
    labelTimer = setTimeout(function () { fxLabel.classList.remove('show'); }, 5600);
    if (withHint && settings && settings.display.showHint) {
      hint.classList.remove('hidden');
      requestAnimationFrame(function () { hint.classList.add('show'); });
      clearTimeout(hintTimer);
      hintTimer = setTimeout(function () { hint.classList.remove('show'); setTimeout(function () { hint.classList.add('hidden'); }, 1200); }, 6200);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Apply settings                                                      */
  /* ------------------------------------------------------------------ */
  var lastFpsLimit = null;
  /* With VSync on, a panel cannot show more frames than its own refresh rate. Chromium's frame clock
     follows the Windows main display, so a slower second panel is paced here to its own rate. */
  function effectiveTarget() {
    var t = settings ? settings.render.fpsLimit : 60;
    if (settings && settings.render.vsync && monitorHz > 0 && (t === 0 || t > monitorHz)) t = monitorHz;
    if (onBattery && (t === 0 || t > 30)) t = 30;
    return t;
  }
  /* Adaptive VSync pacing: when the panel-rate target cannot be sustained, the limiter settles on
     every second refresh (a clean 60 on a 120 Hz panel) instead of an uneven 2/3-refresh cadence. */
  var paceCap = 0, paceSum = 0, paceFrames = 0, paceWarm = 0, lastPaceKey = '';
  function limiterTarget() {
    var t = effectiveTarget();
    if (paceCap > 0 && (t === 0 || t > paceCap)) t = paceCap;
    return t;
  }
  function setAccentVars(hex) {
    var c = U.hexToRgb(hex);
    document.documentElement.style.setProperty('--accent', hex);
    document.documentElement.style.setProperty('--accent-rgb', c[0] + ',' + c[1] + ',' + c[2]);
  }
  function tryConfigure(s) {
    try {
      FX.videoFile = (s.video && s.video.file) || '';
      renderer.configure(s, envInfo);
      return true;
    } catch (err) {
      logError('configure:' + s.effectId, err);
      return false;
    }
  }
  function showError(msg, ms) {
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
    postNative({ type: 'debugLog', level: 'error', message: 'Saver error box: ' + msg });
    clearTimeout(showError._t);
    showError._t = setTimeout(function () { errorBox.classList.add('hidden'); }, ms || 6000);
  }
  function applySettings(raw, opts) {
    opts = opts || {};
    var prevFx = settings ? settings.effectId : null;
    var next = FX.normalizeSettings(raw);
    // a scene per display: the secondary displays can show their own scene or stay black
    displayOff = false;
    var dIdx = bootInfo.monitorIndex || 0;
    if (mode === 'saver' && dIdx > 0 && (bootInfo.monitorCount || 1) > 1 && next.displays && next.displays.mode === 'each') {
      var dPick = next.displays.scenes[dIdx] || '';
      if (dPick) {
        if (dPick === 'off') { displayOff = true; dPick = 'time'; }
        next.effectId = dPick;
        next.effectParams[dPick] = FX.paramsFor(FX.effectById(dPick), next.effectParams[dPick]);
        next.playlist.enabled = false;
      }
    }
    document.body.classList.toggle('display-off', displayOff);
    // app-wide picture tuning read by the renderers (scene finish, picture effects, art packs)
    FX.tuning = { nonBlack: next.display.nonBlackBrightness || 1 };
    // Photosensitivity: with "Reduce flashing" on (default) the strobing overlays are held to a slow shimmer.
    if (!next.oled || next.oled.reduceFlashing !== false) {
      if (next.post) { next.post.flicker = Math.min(next.post.flicker || 0, 0.04); next.post.rollBar = Math.min(next.post.rollBar || 0, 0.08); }
    }
    var def = FX.effectById(next.effectId);
    // try mounting; if it fails, fall back gracefully to a lightweight 2D scene so the screensaver never goes blank
    var safeId = 'time';
    if (!tryConfigure(next)) {
      var msg = def.name + ' could not start on this system.';
      if (next.effectId !== safeId) {
        var safeDef = FX.effectById(safeId);
        next.effectId = safeDef.id;
        next.effectParams[safeDef.id] = next.effectParams[safeDef.id] || FX.paramsFor(safeDef, null);
        def = safeDef;
        if (tryConfigure(next)) {
          showError(msg + ' Showing ' + safeDef.name + ' instead.', 6500);
        } else {
          showError('Nocturne could not initialize the renderer. Please restart the screensaver.', 30000);
        }
      } else {
        showError('Nocturne could not initialize the renderer. Please restart the screensaver.', 30000);
      }
    }
    settings = next;
    lastDef = def;
    var effectiveFxChanged = prevFx !== settings.effectId;
    setAccentVars(settings.accent);
    var curDef = FX.effectById(settings.effectId);
    // Art scenes own the whole frame: a background wash would lift their true black, so it is skipped for them.
    applyBackground(curDef.locksBackground ? { mode: 'none' } : settings.background);
    wrap.style.setProperty('--vig', (!curDef.ownFinish && !curDef.cleanPost && settings.post && settings.post.enabled) ? String(settings.post.vignette) : '0');
    updateClockVisibility();
    hud.classList.toggle('hidden', !(settings.render.showHud || qs.get('hud') === '1'));
    // pixel shift / dim
    setPixelShift(!!(settings.oled && settings.oled.pixelShift));
    if (isFullSaver) {
      if (!opts.soft) activeTime = 0;
      if (dimEl.style.opacity !== '0' && !settings.oled.dimAfterMinutes) dimEl.style.opacity = '0';
    }
    // fps limiter resync when the effective target or the scene/frame setup changed (also clears adaptive pacing)
    var lim = effectiveTarget();
    var paceKey = settings.effectId + '|' + settings.render.quality + '|' + settings.render.fpsLimit + '|' + (settings.render.vsync ? 1 : 0) + '|' + monitorHz + '|' + (onBattery ? 1 : 0);
    if (lastFpsLimit !== lim || lastPaceKey !== paceKey) {
      lastPaceKey = paceKey; paceCap = 0; paceSum = 0; paceFrames = 0; paceWarm = 0;
      lastFpsLimit = lim;
      var now = performance.now();
      nextDue = now + (lim > 0 ? 1000 / lim : 0);
      lastRender = now;
    }
    if (isFullSaver && (opts.initial || effectiveFxChanged)) {
      showEffectLabel(def, !!opts.initial);
      if (!opts.initial) resetPlaylistTimer();
    }
    if (isThumb) { document.body.classList.add('thumb'); }
  }

  /* ------------------------------------------------------------------ */
  /* Playlist                                                            */
  /* ------------------------------------------------------------------ */
  var displayOff = false;
  var playlistElapsed = 0, switching = false, dissolvePending = null, dissolveSafety = 0, pendingManagerNext = null;
  var dissolveEl = null, dissolveDur = 1250;
  function resetPlaylistTimer() { playlistElapsed = 0; }
  /* the video scene only joins a playlist when a clip has actually been chosen */
  function playlistPlayable(id) { return id !== 'video' || !!(settings.video && settings.video.file); }
  function playlistNextId() {
    var pl = settings.playlist;
    var all = pl.ids.filter(playlistPlayable);
    var ids = all.filter(function (id) { return id !== settings.effectId; });
    if (!ids.length) return null;
    if (pl.shuffle) return ids[Math.floor(Math.random() * ids.length)];
    var cur = all.indexOf(settings.effectId);
    if (cur < 0) return all[0];
    return all[(cur + 1) % all.length];
  }
  /* ------------------------------------------------------------------ */
  /* Scene dissolves: the outgoing frame is frozen into a snapshot that   */
  /* sits over the live scene and fades away while the new scene plays    */
  /* underneath. That gives a cross-dissolve between any two engines      */
  /* (2D, WebGL post pipeline, direct WebGL2) without blending canvases.  */
  /* ------------------------------------------------------------------ */
  function ensureDissolve() {
    if (dissolveEl) return dissolveEl;
    dissolveEl = document.createElement('canvas');
    dissolveEl.id = 'dissolve'; dissolveEl.setAttribute('aria-hidden', 'true');
    wrap.appendChild(dissolveEl);
    return dissolveEl;
  }
  /* Copy the frame that was just rendered. Both GL canvases are created without
     preserveDrawingBuffer, so this MUST run in the same task as renderer.frame(). */
  function snapshotFrame() {
    try {
      if (!renderer) return false;
      var src = renderer.direct ? renderer.directCanvas : displayCanvas;
      if (!src || !src.width || !src.height) return false;
      var cv = ensureDissolve();
      var sw = Math.max(2, Math.min(src.width, 1920)), sh = Math.max(2, Math.round(src.height * sw / src.width));
      if (cv.width !== sw || cv.height !== sh) { cv.width = sw; cv.height = sh; }
      var c2 = cv.getContext('2d');
      if (!c2) return false;
      c2.globalCompositeOperation = 'copy';
      c2.imageSmoothingEnabled = true; c2.imageSmoothingQuality = 'high';
      c2.drawImage(src, 0, 0, sw, sh);
      c2.globalCompositeOperation = 'source-over';
      return true;
    } catch (e) { return false; }
  }
  function playDissolve(fast) {
    var cv = dissolveEl; if (!cv) return;
    var dur = fast ? 420 : dissolveDur;
    cv.style.transition = 'none'; cv.style.opacity = '1';
    void cv.offsetWidth; // commit opacity 1 before starting the fade
    cv.style.transition = 'opacity ' + dur + 'ms cubic-bezier(.37, 0, .2, 1)';
    cv.style.opacity = '0';
  }
  function switchSceneById(nextId, opts) {
    var cur = FX.clone(settings);
    cur.effectId = nextId;
    cur.effectParams[nextId] = FX.paramsFor(FX.effectById(nextId), cur.effectParams[nextId]);
    applySettings(cur, opts);
  }
  function tickPlaylist(dt) {
    if (!isFullSaver || !settings || !settings.playlist.enabled || switching) return;
    if (settings.playlist.ids.length < 2) return;
    playlistElapsed += dt;
    if (playlistElapsed >= settings.playlist.intervalMinutes * 60) {
      playlistElapsed = 0;
      var nextId = playlistNextId();
      if (!nextId) return;
      switching = true;
      dissolvePending = nextId;
      // safety net: if the render loop is not running the switch still happens
      clearTimeout(dissolveSafety);
      dissolveSafety = setTimeout(function () {
        if (!dissolvePending) return;
        var id = dissolvePending; dissolvePending = null;
        try { switchSceneById(id, { soft: true }); } catch (e) { }
        switching = false; playlistElapsed = 0;
      }, 1600);
    }
  }

  /* ------------------------------------------------------------------ */
  /* FPS loop + statistics                                               */
  /* ------------------------------------------------------------------ */
  var rafId = 0, runningLoop = false, lastRender = 0, nextDue = 0, animT = 0, activeTime = 0;
  var statFrames = 0, statStart = 0, measuredFps = 0, measuredFrameMs = 0, lastStatSend = 0;
  var errorStreak = 0;
  function tick(now) {
    rafId = requestAnimationFrame(tick);
    if (!running || displayOff) return;
    var target = limiterTarget();
    if (target > 0) {
      var interval = 1000 / target;
      var tol = Math.min(0.45, interval * 0.14);
      if (now < nextDue - tol) return;
      nextDue += interval;
      if (now - nextDue > interval * 1.6) nextDue = now + interval;
    }
    var realDt = (now - lastRender) / 1000;
    if (!(realDt > 0)) realDt = 1 / 60;
    lastRender = now;
    var dt = Math.min(realDt, 0.25);
    animT += dt;
    if (isFullSaver) {
      activeTime += dt;
      tickPlaylist(dt);
      tickPixelShift(now);
      // OLED auto-dim
      var after = settings.oled.dimAfterMinutes;
      if (after > 0 && activeTime >= after * 60) {
        if (dimEl.style.opacity !== String(settings.oled.dimLevel)) dimEl.style.opacity = String(settings.oled.dimLevel);
      }
    }
    try {
      renderer.frame(animT, dt);
      errorStreak = 0;
      // scheduled scene changes happen right here, while the outgoing frame is still readable
      if (dissolvePending) {
        var nextId = dissolvePending; dissolvePending = null;
        clearTimeout(dissolveSafety);
        var snapOk = snapshotFrame();
        switchSceneById(nextId, { soft: true });
        switching = false; playlistElapsed = 0;
        if (snapOk) playDissolve(false);
      } else if (pendingManagerNext) {
        var mgrNext = pendingManagerNext; pendingManagerNext = null;
        var snapOk2 = snapshotFrame();
        applySettings(mgrNext, { fromManager: true, soft: true });
        if (snapOk2) playDissolve(true);
      }
      /* Adaptive pacing measurement: skip the first frames after a scene / setting change (shader compiles,
         star builds, texture uploads) and ignore one-off hitches, otherwise a fast scene with a slow first
         frame would be mis-paced. paceSum/paceFrames is in seconds; nominal frame time is 1/fullTarget. */
      var fullTarget = effectiveTarget();
      if (paceCap === 0 && settings.render.vsync && monitorHz > 0 && fullTarget >= monitorHz) {
        if (paceWarm < 24) paceWarm++;
        else if (realDt < 0.06) {
          paceSum += realDt; paceFrames++;
          if (paceFrames >= 48) {
            // below ~80% of the panel rate the cadence is visibly uneven; settle on every second refresh instead
            if (paceSum / paceFrames > (1 / fullTarget) * 1.25) { paceCap = Math.max(30, Math.round(monitorHz / 2)); lastFpsLimit = null; nextDue = now; }
            paceSum = 0; paceFrames = 0;
          }
        }
      }
    } catch (err) {
      errorStreak++;
      logError('frame:' + settings.effectId, err);
      if (errorStreak === 2) {
        // one attempt to hop to the safest 2D scene before giving up
        var fallbackId = 'time';
        if (settings.effectId !== fallbackId) {
          var fb = FX.effectById(fallbackId);
          var cur = FX.clone(settings); cur.effectId = fb.id;
          cur.effectParams[fb.id] = cur.effectParams[fb.id] || FX.paramsFor(fb, null);
          if (tryConfigure(cur)) { settings = cur; lastDef = fb; showError('A rendering error occurred - switched to ' + fb.name + '.', 6000); }
        } else {
          running = false;
          showError('The renderer stopped unexpectedly. Move the mouse and try again.', 30000);
        }
      }
    }
    statFrames++;
    if (!statStart) { statStart = now; lastStatSend = now; }
    var statElapsed = (now - statStart) / 1000;
    if (statElapsed >= 0.5) {
      measuredFps = statFrames / statElapsed;
      measuredFrameMs = (statElapsed * 1000) / statFrames;
      statFrames = 0; statStart = now;
      publishStats(now);
    }
  }
  function publishStats(now) {
    if (!settings) return;
    var info = renderer.getInfo();
    var target = effectiveTarget(), paced = limiterTarget();
    if (hud && !hud.classList.contains('hidden')) {
      $('hud-fps').textContent = measuredFps.toFixed(1);
      $('hud-frame').textContent = measuredFrameMs.toFixed(2) + ' ms';
      $('hud-res').textContent = info.width + ' × ' + info.height;
      $('hud-src').textContent = info.sourceW + ' × ' + info.sourceH + ' · ' + info.engine.toUpperCase();
      $('hud-target').textContent = (paced === 0 ? 'Unlimited' : paced + ' FPS');
      $('hud-quality').textContent = (FX.QUALITY[settings.render.quality] || {}).name;
      $('hud-pipe').textContent = info.engine === 'webgl2' ? 'WEBGL2 · DIRECT HDR' : (info.post ? 'GL POST' : 'CANVAS FALLBACK');
    }
    if (isEmbed) {
      sendToParent({
        source: 'nocturne-preview', type: 'stats', fps: measuredFps, frameMs: measuredFrameMs,
        width: info.width, height: info.height, sourceW: info.sourceW, sourceH: info.sourceH,
        engine: info.engine, post: info.post, ownFinish: !!FX.effectById(settings.effectId).ownFinish, quality: settings.render.quality,
        target: target, pacedTarget: paced, panelHz: monitorHz, vsync: settings.render.vsync, effectId: settings.effectId,
        gpu: gpuInfo.name, gpuTier: gpuInfo.tier, gpuRenderer: gpuInfo.renderer,
        limitedBy: (settings.render.vsync && target > 0 && measuredFps < target * 0.9 && target <= 60) ? 'vsync' : ''
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Manager messaging                                                   */
  /* ------------------------------------------------------------------ */
  function updateFromManager(raw) {
    receivedFromManager = true;
    var next = FX.normalizeSettings(raw);
    var prevFx = settings ? settings.effectId : null;
    if (prevFx !== next.effectId && running) {
      // defer the switch by one frame so the outgoing picture can be snapshotted for the dissolve
      pendingManagerNext = next;
    } else {
      pendingManagerNext = null;
      applySettings(next, { fromManager: true, soft: true });
    }
  }
  global.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || typeof d !== 'object' || d.source !== 'nocturne-manager') return;
    if (d.type === 'settings') updateFromManager(d.settings);
    else if (d.type === 'ping') {
      // Answer with the handshake and a fresh stats snapshot, so the manager's watchdog can tell a live
      // frame (even one throttled by an occluded window) from a stalled one.
      try { if (settings && renderer) publishStats(performance.now()); } catch (e) { }
      sendToParent({ source: 'nocturne-preview', type: 'ready' });
    }
  });
  /* WebGL context loss (GPU driver reset, GPU process restart, too many live contexts):
     a lost context leaves a dead, blank canvas that never recovers on its own.
     In the Studio preview the manager reloads the frame; in the real saver the page reloads in place. */
  var contextLostHandled = false;
  function onRenderContextLost(where) {
    if (contextLostHandled) return;
    contextLostHandled = true;
    logError('context-lost', new Error(where + ' graphics context lost'));
    if (isEmbed) {
      sendToParent({ source: 'nocturne-preview', type: 'stalled', reason: 'context lost (' + where + ')' });
      return;
    }
    showError('The graphics device was reset - restoring the scene...', 3500);
    setTimeout(function () { try { global.location.reload(); } catch (e) { } }, 1100);
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */
  function startLoop() {
    if (runningLoop) return;
    runningLoop = true;
    running = true;
    lastRender = performance.now();
    lastFpsLimit = effectiveTarget();
    nextDue = lastRender + (lastFpsLimit > 0 ? 1000 / lastFpsLimit : 0);
    statStart = lastRender; statFrames = 0;
    rafId = requestAnimationFrame(tick);
  }
  function initSettings() {
    if (boot && boot.settings) return FX.normalizeSettings(boot.settings);
    return buildDemoSettings();
  }
  /* "New scene each launch": the real saver picks a scene from the playlist when it starts (the
     tray's Preview keeps the configured scene). With display variety on, every monitor gets a
     different pick; all windows of one launch agree because they share the same time slot. */
  function applyLaunchScene() {
    if (mode !== 'saver' || bootInfo.previewLaunch) return;
    var pl = settings.playlist; if (!pl || !pl.randomOnLaunch) return;
    var pool = pl.ids.filter(function (id) { return playlistPlayable(id) && FX.EFFECTS.some(function (f) { return f.id === id; }); });
    if (!pool.length) return;
    var slot = Math.floor(Date.now() / 600000), idx = bootInfo.monitorIndex || 0, count = bootInfo.monitorCount || 1, pick;
    if (pl.perDisplay && count > 1) pick = pool[(slot + idx * Math.max(1, Math.floor(pool.length / count))) % pool.length];
    else pick = pool[(slot * 5 + 3) % pool.length];
    settings.effectId = pick;
    settings.effectParams[pick] = FX.paramsFor(FX.effectById(pick), settings.effectParams[pick]);
  }
  function init() {
    renderer = new FX.Renderer({ container: wrap, displayCanvas: displayCanvas, overlayCanvas: overlayCanvas, onContextLost: onRenderContextLost });
    global.__NOCTURNE = {
      getRenderer: function () { return renderer; },
      getSettings: function () { return settings; },
      gpu: gpuInfo,
      stats: function () { return { fps: measuredFps, frameMs: measuredFrameMs, effectId: settings.effectId, quality: settings.render.quality, target: effectiveTarget(), pacedTarget: limiterTarget(), configuredTarget: settings.render.fpsLimit, panelHz: monitorHz, onBattery: onBattery, info: renderer.getInfo(), gpu: gpuInfo.name, gpuTier: gpuInfo.tier }; },
      apply: function (raw) { applySettings(FX.normalizeSettings(raw || settings), { soft: true, fromDebug: true }); return settings.effectId; }
    };
    settings = initSettings();
    // legacy/demo-only overrides after boot
    if (boot && boot.effectOverride && FX.EFFECTS.some(function (f) { return f.id === boot.effectOverride; })) {
      settings.effectId = boot.effectOverride;
    }
    applyLaunchScene();
    applySettings(settings, { initial: true });
    updateClock();
    setInterval(updateClock, 250);
    global.addEventListener('resize', function () {
      if (!renderer || !settings) return;
      renderer.resize();
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { lastRender = performance.now(); nextDue = lastRender + (lastFpsLimit > 0 ? 1000 / lastFpsLimit : 0); }
    });
    // wait for the bundled fonts before first paint reveals timing differences (scene render starts regardless)
    var fonts = [];
    try {
      fonts.push(document.fonts.load('300 80px Sora'));
      fonts.push(document.fonts.load('600 16px Manrope'));
      fonts.push(document.fonts.load('500 20px "JetBrains Mono"'));
    } catch (e) { }
    Promise.all(fonts).catch(function () { }).then(function () {
      return document.fonts && document.fonts.ready ? document.fonts.ready : null;
    }).catch(function () { }).then(function () {
      updateClockVisibility();
    });
    if (!boot && qs.get('t0')) {
      var t0 = parseFloat(qs.get('t0'));
      if (isFinite(t0) && t0 > 0) animT = Math.min(t0, 3600);
    }
    startLoop();
    ready = true;
    postNative({ type: 'saverReady', mode: mode });
    if (isEmbed) sendToParent({ source: 'nocturne-preview', type: 'ready' });
    // first-run hint in the real screensaver
    if (isFullSaver && settings.display.showHint) {
      // label/hint timers are started by applySettings(initial) before the webview is on screen;
      // re-show once the page is actually visible so the hint is readable.
      setTimeout(function () { showEffectLabel(lastDef || FX.effectById(settings.effectId), true); }, 250);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})(window);
