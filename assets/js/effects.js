/* Nocturne — effect catalog, palettes, presets & settings normalization.
   Shared by the manager UI and the renderer (classic script, no modules). */
(function (global) {
  'use strict';

  var VERSION = '1.1.0';

  function range(key, label, min, max, step, def, unit, hint) {
    return { key: key, label: label, type: 'range', min: min, max: max, step: step, def: def, unit: unit || '×', hint: hint || '' };
  }
  function select(key, label, def, options, hint) {
    return { key: key, label: label, type: 'select', def: def, options: options, hint: hint || '' };
  }
  function toggle(key, label, def, hint) {
    return { key: key, label: label, type: 'toggle', def: def, hint: hint || '' };
  }
  function paletteParam(label) {
    return { key: 'palette', label: label || 'Palette', type: 'palette', def: null };
  }

  /* ------------------------------------------------------------------ */
  /* Quality profiles                                                    */
  /* ------------------------------------------------------------------ */
  var QUALITY = {
    performance: { id: 'performance', name: 'Performance', note: 'Light & cool', scale: 0.6, glScale: 0.5, dprCap: 1.0, density: 0.55, detail: 0 },
    balanced:    { id: 'balanced',    name: 'Balanced',    note: 'Everyday smooth', scale: 0.8, glScale: 0.68, dprCap: 1.25, density: 0.8, detail: 1 },
    high:        { id: 'high',        name: 'High',        note: 'Crisp & rich', scale: 1.0, glScale: 0.82, dprCap: 1.5, density: 1.0, detail: 2 },
    ultra:       { id: 'ultra',       name: 'Ultra',       note: 'Maximum fidelity', scale: 1.0, glScale: 0.94, dprCap: 2.0, density: 1.3, detail: 3 }
  };

  /* ------------------------------------------------------------------ */
  /* Effect catalog                                                      */
  /* ------------------------------------------------------------------ */
  /* Scenes register themselves from their pack files through addEffect(). */
  var EFFECTS = [];

  /* Scene that an unknown id falls back to (and the first-run default). */
  var DEFAULT_EFFECT_ID = 'starfield';

  /* ------------------------------------------------------------------ */
  /* Background library (also used by the manager thumbnails)            */
  /* ------------------------------------------------------------------ */
  var BACKGROUNDS = [
    { id: 'aurora-veil', name: 'Aurora Veil', colors: ['#082A2B', '#143A5C', '#3B1C6B'], css:
      'radial-gradient(52% 74% at 18% 28%, rgba(38,245,196,0.32), transparent 64%), radial-gradient(48% 70% at 80% 22%, rgba(77,115,255,0.42), transparent 64%), radial-gradient(64% 64% at 56% 96%, rgba(186,72,255,0.30), transparent 66%), linear-gradient(180deg, #02040A, #030512)' },
    { id: 'ember-dusk', name: 'Ember Dusk', colors: ['#1B0A12', '#7A2A1E', '#3B1C6B'], css:
      'radial-gradient(58% 76% at 22% 80%, rgba(255,104,54,0.44), transparent 64%), radial-gradient(50% 66% at 82% 24%, rgba(94,53,177,0.42), transparent 64%), radial-gradient(42% 52% at 55% 52%, rgba(255,177,84,0.18), transparent 62%), linear-gradient(180deg, #07030B, #0D0507)' },
    { id: 'violet-haze', name: 'Violet Haze', colors: ['#170A33', '#5A2BB0', '#FF5DA2'], css:
      'radial-gradient(56% 72% at 26% 34%, rgba(155,92,255,0.42), transparent 64%), radial-gradient(46% 62% at 78% 28%, rgba(255,93,162,0.28), transparent 64%), radial-gradient(62% 62% at 50% 100%, rgba(53,184,255,0.22), transparent 66%), linear-gradient(180deg, #05030D, #0B0618)' },
    { id: 'deep-tide', name: 'Deep Tide', colors: ['#031C2B', '#0A4F7A', '#3BE0D0'], css:
      'radial-gradient(56% 72% at 24% 72%, rgba(24,160,190,0.40), transparent 64%), radial-gradient(48% 64% at 78% 28%, rgba(34,88,210,0.38), transparent 64%), radial-gradient(46% 54% at 58% 96%, rgba(68,240,220,0.22), transparent 66%), linear-gradient(180deg, #01060D, #02101C)' },
    { id: 'crimson-noir', name: 'Crimson Noir', colors: ['#220710', '#8A1238', '#FF6B5C'], css:
      'radial-gradient(56% 72% at 24% 76%, rgba(160,20,60,0.46), transparent 64%), radial-gradient(46% 60% at 80% 22%, rgba(255,107,92,0.24), transparent 62%), radial-gradient(40% 50% at 50% 48%, rgba(72,24,140,0.28), transparent 64%), linear-gradient(180deg, #060207, #10040A)' },
    { id: 'glacier', name: 'Glacier', colors: ['#0B1C38', '#3C6FB0', '#BEEBFF'], css:
      'radial-gradient(56% 72% at 22% 28%, rgba(120,200,255,0.34), transparent 64%), radial-gradient(48% 64% at 80% 30%, rgba(190,235,255,0.22), transparent 62%), radial-gradient(62% 62% at 52% 98%, rgba(80,110,220,0.34), transparent 66%), linear-gradient(180deg, #03060F, #071224)' }
  ];

  /* ------------------------------------------------------------------ */
  /* Picture effects for the 2D scenes                                   */
  /* ------------------------------------------------------------------ */
  var DEFAULT_POST = {
    enabled: true, look: 'clean', bloom: 0.24, chromatic: 0.07, grain: 0.035, vignette: 0.22,
    maskStyle: 'off', maskIntensity: 0.45, curvature: 0, exposure: 1.02, contrast: 1.06, saturation: 1.16,
    temperature: 0.005, hue: 0, sharpen: 0.18, pixelate: 1, trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0
  };

  var POST_LOOKS = [
    { id: 'clean', name: 'OLED Pop', subtitle: 'Showroom blacks · vivid colour', values: {
      bloom: 0.24, chromatic: 0.07, grain: 0.035, vignette: 0.22, maskStyle: 'off', maskIntensity: 0.45, curvature: 0,
      exposure: 1.02, contrast: 1.06, saturation: 1.16, temperature: 0.005, hue: 0, sharpen: 0.18, pixelate: 1,
      trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0 } },
    { id: 'cinematic', name: 'Cinematic', subtitle: 'Anamorphic bloom · soft halation · grade', values: {
      bloom: 0.42, chromatic: 0.3, grain: 0.08, vignette: 0.34, maskStyle: 'off', maskIntensity: 0.45, curvature: 0,
      exposure: 1.04, contrast: 1.08, saturation: 1.08, temperature: 0.06, hue: 0, sharpen: 0.18, pixelate: 1,
      trails: 0.12, rays: 0.18, flare: 0.12, flicker: 0.04, rollBar: 0.06 } },
    { id: 'crt', name: 'CRT 1984', subtitle: 'Curved tube · scanlines · phosphor flicker', values: {
      bloom: 0.46, chromatic: 0.34, grain: 0.09, vignette: 0.4, maskStyle: 'scanlines', maskIntensity: 0.55, curvature: 0.4,
      exposure: 1.02, contrast: 1.08, saturation: 1.16, temperature: 0.04, hue: 0, sharpen: 0.2, pixelate: 1,
      trails: 0.06, rays: 0, flare: 0, flicker: 0.22, rollBar: 0.28 } },
    { id: 'dream', name: 'Dream Glow', subtitle: 'Luminous bloom · light shafts · trails', values: {
      bloom: 0.62, chromatic: 0.16, grain: 0.05, vignette: 0.26, maskStyle: 'off', maskIntensity: 0.45, curvature: 0,
      exposure: 1.02, contrast: 0.98, saturation: 1.16, temperature: 0.03, hue: 0, sharpen: 0.1, pixelate: 1,
      trails: 0.28, rays: 0.34, flare: 0.2, flicker: 0, rollBar: 0 } },
    { id: 'raw', name: 'Bypass', subtitle: 'Untouched picture, zero processing', values: {} }
  ];

  function postLookById(id) {
    for (var i = 0; i < POST_LOOKS.length; i++) if (POST_LOOKS[i].id === id) return POST_LOOKS[i];
    return null;
  }

  /* Per-preset post recipes. Snapshots saved by users carry their own post block. */
  var PRESET_POST = {
    'midnight-oled': { enabled: true, look: 'clean', bloom: 0.24, chromatic: 0.07, grain: 0.035, vignette: 0.22, maskStyle: 'off', maskIntensity: 0.45, curvature: 0, exposure: 1.03, contrast: 1.07, saturation: 1.18, temperature: 0.0, hue: 0, sharpen: 0.2, pixelate: 1, trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0 },
    'neon-reverie': { enabled: true, look: 'cinematic', bloom: 0.48, chromatic: 0.26, grain: 0.05, vignette: 0.28, maskStyle: 'off', maskIntensity: 0.45, curvature: 0, exposure: 1.04, contrast: 1.05, saturation: 1.14, temperature: 0.05, hue: 0, sharpen: 0.14, pixelate: 1, trails: 0.3, rays: 0.14, flare: 0.18, flicker: 0.02, rollBar: 0.05 },
    'deep-space': { enabled: true, look: 'cinematic', bloom: 0.55, chromatic: 0.38, grain: 0.035, vignette: 0.36, maskStyle: 'off', maskIntensity: 0.45, curvature: 0, exposure: 1.04, contrast: 1.08, saturation: 1.05, temperature: 0.0, hue: 0, sharpen: 0.16, pixelate: 1, trails: 0, rays: 0.1, flare: 0.12, flicker: 0.0, rollBar: 0.0 },
    'enchanted-garden': { enabled: true, look: 'dream', bloom: 0.54, chromatic: 0.12, grain: 0.06, vignette: 0.3, maskStyle: 'off', maskIntensity: 0.45, curvature: 0, exposure: 1.02, contrast: 1.0, saturation: 1.12, temperature: 0.03, hue: 0, sharpen: 0.1, pixelate: 1, trails: 0.1, rays: 0.42, flare: 0.12, flicker: 0.0, rollBar: 0.0 },
    'retrograde': { enabled: true, look: 'crt', bloom: 0.42, chromatic: 0.28, grain: 0.08, vignette: 0.38, maskStyle: 'scanlines', maskIntensity: 0.42, curvature: 0.32, exposure: 1.02, contrast: 1.06, saturation: 1.16, temperature: 0.04, hue: 0, sharpen: 0.2, pixelate: 1, trails: 0.1, rays: 0, flare: 0, flicker: 0.15, rollBar: 0.34 },
    'abyssal': { enabled: true, look: 'cinematic', bloom: 0.46, chromatic: 0.14, grain: 0.05, vignette: 0.34, maskStyle: 'off', maskIntensity: 0.45, curvature: 0, exposure: 1.03, contrast: 1.04, saturation: 1.1, temperature: 0.02, hue: 0, sharpen: 0.12, pixelate: 1, trails: 0.15, rays: 0.28, flare: 0.0, flicker: 0.0, rollBar: 0.04 },
    'bedside': { enabled: true, look: 'clean', bloom: 0.22, chromatic: 0.05, grain: 0.035, vignette: 0.2, maskStyle: 'off', maskIntensity: 0.45, curvature: 0, exposure: 1.02, contrast: 1.05, saturation: 1.14, temperature: 0.0, hue: 0, sharpen: 0.2, pixelate: 1, trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0 }
  };

  /* ------------------------------------------------------------------ */
  /* Curated presets                                                     */
  /* ------------------------------------------------------------------ */
  var BUILTIN_PRESETS = [
    {
      id: 'midnight-oled', name: 'Midnight OLED', subtitle: 'Starfield · true black',
      art: 'radial-gradient(90% 90% at 72% 28%, #DCE8FF 0%, #8FA6FF 6%, #1B2340 22%, #05060C 62%)',
      snapshot: {
        effectId: 'starfield', presetId: 'midnight-oled',
        effectParams: { 'starfield': { speed: 1, glow: 1, pace: 'cruise', palette: 'classic' } },
        background: { mode: 'none', preset: 'aurora-veil', image: '', blur: 0, dim: 0.25 },
        render: { fpsLimit: 60, vsync: true, quality: 'high', showHud: false },
        display: { showClock: true, showHint: true },
        oled: { pixelShift: true, dimAfterMinutes: 15, dimLevel: 0.3 }
      }
    },
    {
      id: 'enchanted-garden', name: 'Enchanted Garden', subtitle: 'Aurora · aurora veil',
      art: 'radial-gradient(70% 90% at 30% 75%, #3CF2A0 0%, transparent 44%), radial-gradient(60% 80% at 72% 32%, #B36BFF 0%, transparent 46%), #071018',
      snapshot: {
        effectId: 'aurora', effectParams: { 'aurora': { speed: 1, glow: 1.05, palette: 'borealis' } },
        background: { mode: 'gradient', preset: 'aurora-veil', image: '', blur: 0, dim: 0.42 },
        render: { fpsLimit: 60, vsync: true, quality: 'ultra', showHud: false },
        display: { showClock: true, showHint: true },
        oled: { pixelShift: true, dimAfterMinutes: 15, dimLevel: 0.3 }
      }
    },
    {
      id: 'ferro-bloom', name: 'Liquid Obsidian', subtitle: 'Obsidian · steel · true black',
      art: 'radial-gradient(46% 52% at 34% 40%, #FFE7C4 0%, #8FA6D9 30%, transparent 62%), radial-gradient(44% 48% at 68% 62%, #DCEBFF 0%, #4E6BB8 32%, transparent 64%), #020307',
      snapshot: {
        effectId: 'obsidian', effectParams: { 'obsidian': { speed: 1, glow: 1.05, palette: 'steel' } },
        background: { mode: 'none', preset: 'aurora-veil', image: '', blur: 0, dim: 0.25 },
        post: { look: 'clean', enabled: true, bloom: 0.24, chromatic: 0.07, grain: 0.0, vignette: 0.22, exposure: 1.02, contrast: 1.06, saturation: 1.16, temperature: 0.01, sharpen: 0.18, trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0, maskStyle: 'off', curvature: 0, pixelate: 1 }
      }
    },
    {
      id: 'bedside', name: 'Bedside', subtitle: 'Time · night red · true black',
      art: 'radial-gradient(40% 30% at 50% 48%, rgba(255,59,47,0.55) 0%, transparent 70%), #000',
      snapshot: {
        effectId: 'time', effectParams: { 'time': { format: '24', seconds: false, date: true, brightness: 0.5, palette: 'night' } },
        background: { mode: 'none', preset: 'aurora-veil', image: '', blur: 0, dim: 0.25 },
        render: { fpsLimit: 30, vsync: true, quality: 'high', showHud: false },
        display: { showClock: false, showHint: true },
        oled: { pixelShift: true, dimAfterMinutes: 15, dimLevel: 0.3 }
      }
    },
    {
      id: 'totality', name: 'Totality', subtitle: 'Crescent · amber · true black',
      art: 'radial-gradient(circle at 50% 50%, #000 0%, #000 26%, #FFB27A 30%, #8FA6FF 44%, #FF3355 52%, #05030A 78%)',
      snapshot: {
        effectId: 'crescent', effectParams: { 'crescent': { speed: 1, glow: 1.05, palette: 'amber' } },
        background: { mode: 'none', preset: 'aurora-veil', image: '', blur: 0, dim: 0.25 },
        post: { look: 'clean', enabled: true, bloom: 0.22, chromatic: 0.07, grain: 0.0, vignette: 0.22, exposure: 1.02, contrast: 1.06, saturation: 1.16, temperature: 0.0, sharpen: 0.18, trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0, maskStyle: 'off', curvature: 0, pixelate: 1 }
      }
    },
    {
      id: 'elevation', name: 'Elevation', subtitle: 'Contours · amber · true black',
      art: 'repeating-linear-gradient(24deg, transparent 0 10px, rgba(255,160,70,0.55) 10px 11px), radial-gradient(70% 80% at 60% 40%, #3A1A06 0%, #0A0502 70%)',
      snapshot: {
        effectId: 'contours', effectParams: { 'contours': { speed: 1, glow: 1.05, lines: 'medium', palette: 'amber' } },
        background: { mode: 'none', preset: 'aurora-veil', image: '', blur: 0, dim: 0.25 },
        post: { look: 'clean', enabled: true, bloom: 0.22, chromatic: 0.07, grain: 0.0, vignette: 0.22, exposure: 1.02, contrast: 1.06, saturation: 1.16, temperature: 0.0, sharpen: 0.16, trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0, maskStyle: 'off', curvature: 0, pixelate: 1 }
      }
    },
    {
      id: 'evening-roost', name: 'Evening Roost', subtitle: 'Murmuration · dusk · ember wash',
      art: 'radial-gradient(60% 80% at 22% 78%, #FF6836 0%, transparent 55%), radial-gradient(50% 70% at 80% 24%, #5E35B1 0%, transparent 58%), #08050E',
      snapshot: {
        effectId: 'murmuration', effectParams: { 'murmuration': { speed: 1, glow: 1.05, palette: 'dusk' } },
        background: { mode: 'gradient', preset: 'ember-dusk', image: '', blur: 6, dim: 0.42 },
        post: { look: 'cinematic', enabled: true, bloom: 0.42, chromatic: 0.2, grain: 0.06, vignette: 0.32, exposure: 1.02, contrast: 1.08, saturation: 1.18, temperature: 0.04, sharpen: 0.16, trails: 0.1, rays: 0.18, flare: 0.1, flicker: 0.02, rollBar: 0.04, maskStyle: 'off', curvature: 0, pixelate: 1 }
      }
    },
    {
      id: 'aurora-dreams', name: 'Aurora Dreams', subtitle: 'Aurora · emerald · true black',
      art: 'linear-gradient(180deg, #02040C 0%, #0A3A3A 35%, #1CC9A0 52%, #6B4DFF 68%, #04040C 100%)',
      snapshot: {
        effectId: 'aurora', effectParams: { 'aurora': { speed: 1, glow: 1.05, palette: 'emerald' } },
        background: { mode: 'none', preset: 'aurora-veil', image: '', blur: 0, dim: 0.25 },
        render: { fpsLimit: 60, vsync: true, quality: 'ultra', showHud: false },
        display: { showClock: false, showHint: true },
        post: { look: 'clean', enabled: true, bloom: 0.38, chromatic: 0.1, grain: 0.035, vignette: 0.26, exposure: 1.04, contrast: 1.06, saturation: 1.24, temperature: -0.02, sharpen: 0.16, trails: 0, rays: 0, flare: 0, flicker: 0, rollBar: 0, maskStyle: 'off', curvature: 0, pixelate: 1 },
        oled: { pixelShift: true, dimAfterMinutes: 15, dimLevel: 0.32 }
      }
    }
  ];

  /* ------------------------------------------------------------------ */
  /* Defaults & normalization                                            */
  /* ------------------------------------------------------------------ */
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  function deepMerge(base, patch) {
    var out = Array.isArray(base) ? base.slice() : (isObj(base) ? clone(base) : base);
    if (!isObj(patch)) return patch === undefined ? out : clone(patch);
    if (!isObj(out)) out = {};
    Object.keys(patch).forEach(function (k) {
      var pv = patch[k];
      if (isObj(pv) && isObj(out[k])) out[k] = deepMerge(out[k], pv);
      else out[k] = clone(pv);
    });
    return out;
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

  function normalizePost(raw) {
    var p = isObj(raw) ? raw : {};
    var def = DEFAULT_POST;
    var out = {};
    out.enabled = typeof p.enabled === 'boolean' ? p.enabled : def.enabled;
    out.look = postLookById(p.look) ? p.look : 'custom';
    out.bloom = clamp(num(p.bloom, def.bloom), 0, 1);
    out.chromatic = clamp(num(p.chromatic, def.chromatic), 0, 1);
    out.grain = clamp(num(p.grain, def.grain), 0, 1);
    out.vignette = clamp(num(p.vignette, def.vignette), 0, 1);
    out.maskStyle = ['off', 'scanlines', 'grille', 'dot'].indexOf(p.maskStyle) >= 0 ? p.maskStyle : def.maskStyle;
    out.maskIntensity = clamp(num(p.maskIntensity, def.maskIntensity), 0, 1);
    out.curvature = clamp(num(p.curvature, def.curvature), 0, 1);
    out.exposure = clamp(num(p.exposure, def.exposure), 0.5, 1.8);
    out.contrast = clamp(num(p.contrast, def.contrast), 0.5, 1.8);
    out.saturation = clamp(num(p.saturation, def.saturation), 0, 2);
    out.temperature = clamp(num(p.temperature, def.temperature), -0.5, 0.5);
    out.hue = clamp(num(p.hue, def.hue), -180, 180);
    out.sharpen = clamp(num(p.sharpen, def.sharpen), 0, 1);
    out.pixelate = Math.round(clamp(num(p.pixelate, def.pixelate), 1, 12));
    out.trails = clamp(num(p.trails, def.trails), 0, 0.9);
    out.rays = clamp(num(p.rays, def.rays), 0, 1);
    out.flare = clamp(num(p.flare, def.flare), 0, 1);
    out.flicker = clamp(num(p.flicker, def.flicker), 0, 1);
    out.rollBar = clamp(num(p.rollBar, def.rollBar), 0, 1);
    return out;
  }

  function defaultPost() {
    var out = clone(DEFAULT_POST);
    return out;
  }

  /* Apply a named post look on top of the current post settings. */
  function applyPostLook(post, lookId) {
    var look = postLookById(lookId);
    var out = normalizePost(deepMerge(post, look ? deepMerge({ enabled: true }, look.values) : {}));
    out.look = look ? look.id : 'custom';
    if (look && look.id === 'raw') out.enabled = false;
    if (look && look.id !== 'raw') out.enabled = true;
    return out;
  }

  /* Called when any post slider is touched by the user. */
  function markPostCustom(post) { post.look = 'custom'; return post; }

  /* Diagnostic scenes that must never be mixed into a playlist. */
  var PLAYLIST_EXCLUDE = { 'reference-test': true };

  /* ids of scenes that were replaced, so saved settings and playlists keep working */
  var RENAMED = { 'orbital-time': 'time', 'flip-clock': 'time' };


  function defaultSettings() {
    var params = {};
    var ids = [];
    EFFECTS.forEach(function (fx) {
      var p = {};
      fx.params.forEach(function (c) { p[c.key] = c.def; });
      p.palette = fx.palettes[0].id;
      params[fx.id] = p;
      if (!PLAYLIST_EXCLUDE[fx.id]) ids.push(fx.id);
    });
    return {
      version: 1,
      effectId: DEFAULT_EFFECT_ID,
      presetId: 'midnight-oled',
      accent: '#FFB36B',
      effectParams: params,
      render: { fpsLimit: 60, vsync: true, quality: 'high', showHud: false },
      display: { showClock: false, showHint: true, nonBlackBrightness: 1 },
      background: { mode: 'none', preset: 'aurora-veil', image: '', blur: 0, dim: 0.25 },
      video: { file: '', name: '' },
      post: defaultPost(),
      oled: { pixelShift: true, dimAfterMinutes: 15, dimLevel: 0.3, reduceFlashing: true },
      playlist: { enabled: false, intervalMinutes: 5, shuffle: true, randomOnLaunch: false, perDisplay: false, ids: ids },
      displays: { mode: 'same', scenes: [] },
      system: { idleEnabled: true, idleMinutes: 5, launchAtLogin: true, lockOnExit: false },
      customPresets: []
    };
  }

  /* Register an effect (metadata + scene class) from a scene pack file.
     Called while scene packs load, before any settings are normalized. */
  /* Gallery order: by category, then in the order scenes were added. */
  var CATEGORY_ORDER = ['Space', 'Nature', 'Abstract', 'Clock', 'Video'];
  function sortEffects() {
    var rank = function (e) { var i = CATEGORY_ORDER.indexOf(e.group); return i < 0 ? CATEGORY_ORDER.length : i; };
    EFFECTS.forEach(function (e, i) { if (e._order === undefined) e._order = i; });
    EFFECTS.sort(function (a, b) { return (rank(a) - rank(b)) || (a._order - b._order); });
  }
  function addEffect(def, Cls) {
    if (!def || !def.id) return;
    for (var i = 0; i < EFFECTS.length; i++) if (EFFECTS[i].id === def.id) return;
    def.engine = def.engine || '2d';
    def.category = def.category || 'Abstract';
    def.group = def.group || 'Abstract';
    def.badge = def.badge || '';
    def.ownsBackground = !!def.ownsBackground;
    def.suppressClock = !!def.suppressClock;
    def.defaultBackground = def.defaultBackground || 'none';
    if (!Array.isArray(def.palettes) || !def.palettes.length) {
      def.palettes = [{ id: 'prism', name: 'Prism', colors: ['#FF5D8F', '#FFB65C', '#5EF2C0', '#4AA8FF'] }];
    }
    def.palettes.forEach(function (p, i) {
      if (p.def === undefined) p.def = p.id;
      if (!Array.isArray(p.colors) || p.colors.length < 4) p.colors = ['#FF5D8F', '#FFB65C', '#5EF2C0', '#4AA8FF'];
      if (p.id === undefined) p.id = 'p' + i;
      if (p.name === undefined) p.name = p.id;
    });
    def.params = Array.isArray(def.params) ? def.params : [];
    var hasPalette = false, hasSpeed = false, hasGlow = false;
    def.params.forEach(function (p) {
      if (p.type === 'palette') { hasPalette = true; p.def = null; }
      if (p.key === 'speed') hasSpeed = true;
      if (p.key === 'glow') hasGlow = true;
    });
    if (!hasSpeed && !def.fixedParams) def.params.unshift({ key: 'speed', label: 'Motion speed', type: 'range', min: 0.25, max: 2.5, step: 0.05, def: 1, unit: '×' });
    if (!hasGlow && !def.fixedParams) def.params.splice(1, 0, { key: 'glow', label: 'Glow', type: 'range', min: 0.4, max: 1.6, step: 0.05, def: 1, unit: '×' });
    if (!hasPalette) def.params.push({ key: 'palette', label: 'Palette', type: 'palette', def: null });
    EFFECTS.push(def);
    sortEffects();
    if (!global.NocturneFX) global.NocturneFX = {};
    if (!global.NocturneFX.registry) global.NocturneFX.registry = {};
    if (Cls) global.NocturneFX.registry[def.id] = Cls;
  }

  function effectById(id) {
    if (RENAMED[id]) id = RENAMED[id];
    for (var i = 0; i < EFFECTS.length; i++) if (EFFECTS[i].id === id) return EFFECTS[i];
    for (var j = 0; j < EFFECTS.length; j++) if (EFFECTS[j].id === DEFAULT_EFFECT_ID) return EFFECTS[j];
    return EFFECTS[0];
  }

  function getPalette(fx, paletteId) {
    var list = fx.palettes;
    for (var i = 0; i < list.length; i++) if (list[i].id === paletteId) return list[i];
    return list[0];
  }

  function paramsFor(fx, rawParams) {
    var out = {};
    var defaults = {};
    fx.params.forEach(function (c) { defaults[c.key] = c.def; });
    defaults.palette = fx.palettes[0].id;
    var p = isObj(rawParams) ? rawParams : {};
    fx.params.forEach(function (c) {
      if (c.type === 'range') {
        var v = num(p[c.key], defaults[c.key]);
        out[c.key] = clamp(Math.round(v / c.step) * c.step, c.min, c.max);
        // avoid floating point tails like 1.0500000000000003
        out[c.key] = Math.round(out[c.key] * 1000) / 1000;
      } else if (c.type === 'select') {
        var ok = c.options.some(function (o) { return o.value === String(p[c.key]); });
        out[c.key] = ok ? String(p[c.key]) : defaults[c.key];
      } else if (c.type === 'toggle') {
        out[c.key] = typeof p[c.key] === 'boolean' ? p[c.key] : defaults[c.key];
      } else if (c.type === 'palette') {
        var id = p[c.key];
        out[c.key] = fx.palettes.some(function (pl) { return pl.id === id; }) ? id : fx.palettes[0].id;
      }
    });
    return out;
  }

  function normalizeSettings(raw) {
    var def = defaultSettings();
    var src = isObj(raw) ? raw : {};
    var s = deepMerge(def, src);

    // effects & params
    var fx = effectById(s.effectId);
    s.effectId = fx.id;
    var ep = isObj(src.effectParams) ? src.effectParams : {};
    s.effectParams = {};
    EFFECTS.forEach(function (f) {
      s.effectParams[f.id] = paramsFor(f, ep[f.id]);
    });

    // display: app-wide picture preferences. nonBlackBrightness multiplies every non-black pixel in display
    // space (after tonemap / gamma); true black is 0 and stays exactly 0 at any setting.
    var ds = isObj(src.display) ? src.display : {};
    s.display = {
      showClock: typeof ds.showClock === 'boolean' ? ds.showClock : false,
      showHint: typeof ds.showHint === 'boolean' ? ds.showHint : true,
      nonBlackBrightness: Math.round(clamp(num(ds.nonBlackBrightness, 1), 0.5, 1.8) * 100) / 100
    };

    // render
    var r = isObj(src.render) ? src.render : {};
    s.render.fpsLimit = Math.round(num(r.fpsLimit, 60));
    if (s.render.fpsLimit !== 0) s.render.fpsLimit = clamp(s.render.fpsLimit, 1, 360);
    s.render.vsync = typeof r.vsync === 'boolean' ? r.vsync : true;
    s.render.quality = QUALITY[r.quality] ? r.quality : 'high';
    s.render.showHud = typeof r.showHud === 'boolean' ? r.showHud : false;

    // OLED care
    var o = isObj(src.oled) ? src.oled : {};
    s.oled.pixelShift = typeof o.pixelShift === 'boolean' ? o.pixelShift : true;
    s.oled.dimAfterMinutes = Math.round(clamp(num(o.dimAfterMinutes, 15), 0, 240) * 10) / 10;
    s.oled.dimLevel = clamp(num(o.dimLevel, 0.3), 0.1, 0.8);
    s.oled.reduceFlashing = typeof o.reduceFlashing === 'boolean' ? o.reduceFlashing : true;

    // background
    var b = isObj(src.background) ? src.background : {};
    var bm = ['none', 'gradient', 'image'].indexOf(b.mode) >= 0 ? b.mode : 'none';
    if (bm === 'image' && !b.image) bm = 'none';
    s.background = {
      mode: bm,
      preset: BACKGROUNDS.some(function (x) { return x.id === b.preset; }) ? b.preset : BACKGROUNDS[0].id,
      image: typeof b.image === 'string' ? b.image : '',
      blur: clamp(num(b.blur, 0), 0, 48),
      dim: clamp(num(b.dim, 0.25), 0, 0.85)
    };

    // video screensaver source (a file name inside %APPDATA%\Nocturne\videos, or a demo URL)
    var vd = isObj(src.video) ? src.video : {};
    s.video = {
      file: typeof vd.file === 'string' ? vd.file.slice(0, 400) : '',
      name: typeof vd.name === 'string' ? vd.name.slice(0, 200) : ''   // original file name for the inspector card
    };

    // picture effects (merged with the defaults first so a fresh or minimal file gets the standard look)
    s.post = normalizePost(s.post);

    // playlist
    var pl = isObj(src.playlist) ? src.playlist : {};
    var validIds = EFFECTS.map(function (f) { return f.id; });
    var seen = {};
    var ids = [];
    var rawIds = Array.isArray(pl.ids) ? pl.ids : validIds.filter(function (id) { return !PLAYLIST_EXCLUDE[id]; });
    rawIds.forEach(function (id) { if (RENAMED[id]) id = RENAMED[id]; if (validIds.indexOf(id) >= 0 && !seen[id] && !PLAYLIST_EXCLUDE[id]) { seen[id] = 1; ids.push(id); } });
    s.playlist = {
      enabled: typeof pl.enabled === 'boolean' ? pl.enabled : false,
      intervalMinutes: clamp(num(pl.intervalMinutes, 5), 0.5, 120),
      shuffle: typeof pl.shuffle === 'boolean' ? pl.shuffle : true,
      randomOnLaunch: typeof pl.randomOnLaunch === 'boolean' ? pl.randomOnLaunch : false,
      perDisplay: typeof pl.perDisplay === 'boolean' ? pl.perDisplay : false,
      ids: ids
    };

    // a scene per display: '' follows Display 1, 'off' keeps that display black
    var dsp = isObj(src.displays) ? src.displays : {};
    s.displays = {
      mode: dsp.mode === 'each' ? 'each' : 'same',
      scenes: (Array.isArray(dsp.scenes) ? dsp.scenes : []).slice(0, 8).map(function (id) {
        if (id === 'off') return 'off';
        if (RENAMED[id]) id = RENAMED[id];
        return validIds.indexOf(id) >= 0 ? id : '';
      })
    };

    // system
    var sy = isObj(src.system) ? src.system : {};
    s.system = {
      idleEnabled: typeof sy.idleEnabled === 'boolean' ? sy.idleEnabled : true,
      idleMinutes: clamp(Math.round(num(sy.idleMinutes, 5) * 100) / 100, 0.5, 240),
      launchAtLogin: typeof sy.launchAtLogin === 'boolean' ? sy.launchAtLogin : true,
      lockOnExit: typeof sy.lockOnExit === 'boolean' ? sy.lockOnExit : false
    };

    // custom presets
    s.customPresets = Array.isArray(src.customPresets) ? src.customPresets.filter(function (p) {
      return isObj(p) && typeof p.id === 'string' && typeof p.name === 'string' && isObj(p.snapshot);
    }).map(function (p) {
      return { id: p.id, name: String(p.name).slice(0, 40), art: typeof p.art === 'string' ? p.art : '', snapshot: p.snapshot };
    }) : [];

    // accent — always derive from the selected palette's first colour
    var pal = getPalette(fx, s.effectParams[fx.id].palette);
    s.accent = pal.colors[0];

    // preset id validity
    var known = BUILTIN_PRESETS.some(function (p) { return p.id === s.presetId; }) || s.customPresets.some(function (p) { return p.id === s.presetId; });
    s.presetId = known ? s.presetId : 'custom';

    return s;
  }

  /* Snapshot of the "look" fields, used by presets. */
  function lookSnapshot(s) {
    return {
      effectId: s.effectId,
      effectParams: clone(s.effectParams),
      background: clone(s.background),
      render: clone(s.render),
      display: clone(s.display),
      post: clone(s.post),
      oled: clone(s.oled)
    };
  }

  /* Apply a snapshot (built-in or custom preset) to settings in place.
     Presets are visual only: scene, its controls, background and the picture-effect values.
     Everything set for the whole app stays exactly as it is - frame rate, VSync, quality, corner clock
     and hint (display), Performance HUD, OLED care - and so does the effects master switch (post.enabled):
     applying a look while "Finishing & effects" is off stores that look's recipe but keeps effects off, so
     it is ready the next time effects are turned back on. */
  function applySnapshot(s, snap, presetId) {
    var fx = effectById(snap.effectId);
    // global preferences, captured before the look is written over the post block
    var keepDisplay = isObj(s.display) ? clone(s.display) : null;
    var keepShowHud = !!(s.render && s.render.showHud);
    var keepPostEnabled = !(isObj(s.post) && s.post.enabled === false);
    s.effectId = fx.id;
    s.effectParams = {};
    EFFECTS.forEach(function (f) { s.effectParams[f.id] = paramsFor(f, snap.effectParams && snap.effectParams[f.id]); });
    if (isObj(snap.background)) s.background = deepMerge(s.background, snap.background);
    s.render.quality = QUALITY[s.render.quality] ? s.render.quality : 'high';
    // Post: built-in recipes win unless the snapshot carries its own explicit post block (custom presets do).
    var postBase = normalizePost(deepMerge(DEFAULT_POST, PRESET_POST[presetId] || {}));
    if (isObj(snap.post)) postBase = deepMerge(postBase, snap.post);
    s.post = normalizePost(postBase);
    if (!keepPostEnabled) {
      s.post.enabled = false;
      // keep the look name so turning effects back on restores the preset's look instead of a generic one
      if (s.post.look === 'raw') s.post.look = postBase.look && postBase.look !== 'raw' ? postBase.look : 'clean';
    }
    if (keepDisplay) s.display = keepDisplay;
    if (s.render) s.render.showHud = keepShowHud;
    var bm = s.background.mode;
    if (bm === 'image' && !s.background.image) s.background.mode = 'none';
    s.presetId = presetId || 'custom';
    s.accent = getPalette(fx, s.effectParams[fx.id].palette).colors[0];
    return normalizeSettings(s);
  }

  function presetById(id) {
    for (var i = 0; i < BUILTIN_PRESETS.length; i++) if (BUILTIN_PRESETS[i].id === id) return BUILTIN_PRESETS[i];
    return null;
  }

  function backgroundById(id) {
    for (var i = 0; i < BACKGROUNDS.length; i++) if (BACKGROUNDS[i].id === id) return BACKGROUNDS[i];
    return BACKGROUNDS[0];
  }

  global.NocturneFX = {
    VERSION: VERSION,
    EFFECTS: EFFECTS,
    QUALITY: QUALITY,
    BACKGROUNDS: BACKGROUNDS,
    BUILTIN_PRESETS: BUILTIN_PRESETS,
    DEFAULT_POST: DEFAULT_POST,
    POST_LOOKS: POST_LOOKS,
    registry: {},
    addEffect: addEffect,
    effectById: effectById,
    getPalette: getPalette,
    paramsFor: paramsFor,
    defaultSettings: defaultSettings,
    tuning: { nonBlack: 1 },
    defaultPost: defaultPost,
    normalizePost: normalizePost,
    applyPostLook: applyPostLook,
    normalizeSettings: normalizeSettings,
    lookSnapshot: lookSnapshot,
    applySnapshot: applySnapshot,
    deepMerge: deepMerge,
    clone: clone,
    clamp: clamp,
    presetById: presetById,
    backgroundById: backgroundById
  };
})(window);
