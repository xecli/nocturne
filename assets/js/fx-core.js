/* Nocturne — shared scene base class and colour / noise helpers used by every scene. */
(function (global) {
  'use strict';
  var FX = global.NocturneFX;
  FX.registry = FX.registry || {};
  var TAU = Math.PI * 2;
  var PI = Math.PI;

  function clamp(v, a, b) { if (a === undefined) a = 0; if (b === undefined) b = 1; return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, x) { var t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }
  function fract(x) { return x - Math.floor(x); }
  function mod(x, m) { return ((x % m) + m) % m; }

  var rgbCache = {};
  function hexToRgb(hex) {
    if (rgbCache[hex]) return rgbCache[hex];
    var h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    var out = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    rgbCache[hex] = out;
    return out;
  }
  function rgba(hex, a) {
    var c = hexToRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a).toFixed(3) + ')';
  }
  function rgbaC(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a).toFixed(3) + ')'; }
  function mixC(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function mixHexC(a, b, t) { return mixC(hexToRgb(a), hexToRgb(b), t); }
  function rgbC(c) { return 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')'; }
  function palCols(palette) {
    var c = palette.colors;
    return [hexToRgb(c[0]), hexToRgb(c[1]), hexToRgb(c[2]), hexToRgb(c[3])];
  }
  function palColorAt(cols, u) {
    u = mod(u, 1) * cols.length;
    var i = Math.floor(u), f = u - i;
    return mixC(cols[i % cols.length], cols[(i + 1) % cols.length], f);
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(x, y) {
    var s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }
  function hash3(x, y, z) {
    var s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
    return s - Math.floor(s);
  }
  function valueNoise2(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y);
    var xf = x - xi, yf = y - yi;
    var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    var a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }
  function fbm2(x, y, oct, gain, lac) {
    gain = gain || 0.5; lac = lac || 2.0;
    var amp = 0.5, freq = 1, sum = 0, norm = 0;
    for (var i = 0; i < (oct || 4); i++) {
      sum += amp * valueNoise2(x * freq, y * freq);
      norm += amp; amp *= gain; freq *= lac;
    }
    return sum / norm;
  }

  function Scene(env) {
    this.w = env.w; this.h = env.h;
    this.pixelW = env.pixelW || env.w; this.pixelH = env.pixelH || env.h;
    this.params = env.params;
    this.palette = env.palette;
    this.quality = env.quality;
    this.hasCustomBg = !!env.hasCustomBg;
    this.accent = env.accent || '#ffffff';
    this.monitorIndex = env.monitorIndex || 0;
    this.monitorCount = env.monitorCount || 1;
  }
  Scene.prototype.resize = function (w, h, pixelW, pixelH) {
    this.w = w; this.h = h;
    if (pixelW) { this.pixelW = pixelW; this.pixelH = pixelH; }
    if (this.onResize) this.onResize();
  };
  Scene.prototype.setEnv = function (env) {
    if (env.palette) this.palette = env.palette;
    if (env.hasCustomBg !== undefined) this.hasCustomBg = !!env.hasCustomBg;
  };
  FX.Scene = Scene;
  FX.util = { clamp: clamp, lerp: lerp, smoothstep: smoothstep, fract: fract, mod: mod, hexToRgb: hexToRgb, rgba: rgba, rgbaC: rgbaC, mixC: mixC, mixHexC: mixHexC, rgbC: rgbC, palCols: palCols, palColorAt: palColorAt, mulberry32: mulberry32, hash2: hash2, hash3: hash3, valueNoise2: valueNoise2, fbm2: fbm2, TAU: TAU };
})(window);
