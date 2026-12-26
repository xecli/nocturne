/* Nocturne — Time: a quiet full-screen clock for OLED panels.
   Thin numerals in a single colour on true black. No glow, no frames, no blinking colon.
   The whole block drifts slowly around the screen so no pixel stays lit in one place. */
(function (global) {
  'use strict';
  var FX = global.NocturneFX;
  var REG = FX.registry || (FX.registry = {});
  var U = FX.util, clamp = U.clamp, smoothstep = U.smoothstep, hexToRgb = U.hexToRgb;

  var DIGIT_FONT = '"Sora", "Segoe UI Variable Display", "Segoe UI", sans-serif';
  var TEXT_FONT = '"Manrope", "Segoe UI", sans-serif';
  var FADE = 0.7; /* seconds for a digit to cross-fade when it changes */

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function Time(env) {
    FX.Scene.call(this, env);
    this.cells = null;  /* per-character state: { ch, prev, since } */
    this.locale = (global.navigator && navigator.language) || 'en-US';
    this.dateKey = ''; this.dateText = '';
  }
  Time.prototype = Object.create(FX.Scene.prototype);
  Time.prototype.constructor = Time;

  Time.prototype.text = function (now) {
    var p = this.params, h = now.getHours();
    var is24 = String(p.format) !== '12';
    var hh = is24 ? pad2(h) : String(h % 12 || 12);
    var s = hh + ':' + pad2(now.getMinutes());
    if (p.seconds) s += ':' + pad2(now.getSeconds());
    return { main: s, suffix: is24 ? '' : (h < 12 ? 'AM' : 'PM') };
  };

  Time.prototype.date = function (now) {
    var key = now.getFullYear() + '-' + now.getMonth() + '-' + now.getDate();
    if (key !== this.dateKey) {
      this.dateKey = key;
      try {
        this.dateText = now.toLocaleDateString(this.locale, { weekday: 'long', day: 'numeric', month: 'long' });
      } catch (e) { this.dateText = now.toDateString(); }
    }
    return this.dateText;
  };

  Time.prototype.render = function (ctx, t) {
    var w = this.w, h = this.h, p = this.params;
    var M = Math.min(w, h);
    var now = new Date();
    var txt = this.text(now);
    var col = hexToRgb(this.palette.colors[0]);
    var level = clamp(p.brightness == null ? 0.8 : p.brightness, 0.2, 1);

    ctx.clearRect(0, 0, w, h);

    /* track per-character changes so new digits fade in over the old ones */
    var chars = txt.main.split('');
    if (!this.cells || this.cells.length !== chars.length) {
      this.cells = chars.map(function (c) { return { ch: c, prev: '', since: -10 }; });
    } else {
      for (var i = 0; i < chars.length; i++) {
        var cell = this.cells[i];
        if (cell.ch !== chars[i]) { cell.prev = cell.ch; cell.ch = chars[i]; cell.since = t; }
      }
    }

    /* layout: fixed-width digit cells so nothing shifts when the time changes */
    var size = M * (p.seconds ? 0.2 : 0.26);
    ctx.font = '300 ' + size.toFixed(1) + 'px ' + DIGIT_FONT;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    var digitW = 0;
    for (var d = 0; d <= 9; d++) digitW = Math.max(digitW, ctx.measureText(String(d)).width);
    var colonW = ctx.measureText(':').width * 1.25;
    var widths = chars.map(function (c) { return c === ':' ? colonW : digitW; });
    var blockW = widths.reduce(function (a, b) { return a + b; }, 0);

    var dateSize = Math.max(11, M * 0.03);
    var suffixSize = size * 0.2;
    var gap = size * 0.34;
    var blockH = size * 0.74 + (p.date ? gap + dateSize : 0);

    /* slow drift: the block wanders inside the screen on a long Lissajous path */
    var roamX = Math.max(0, (w - blockW) * 0.5 - M * 0.08);
    var roamY = Math.max(0, (h - blockH) * 0.5 - M * 0.08);
    var cx = w * 0.5 + roamX * 0.8 * Math.sin(t * 0.0021 + 0.6);
    var cy = h * 0.5 + roamY * 0.8 * Math.sin(t * 0.0029 + 2.1);
    var top = cy - blockH * 0.5;
    var baseline = top + size * 0.74;

    var x = cx - blockW * 0.5;
    for (var k = 0; k < chars.length; k++) {
      var c = this.cells[k], cw = widths[k], mid = x + cw * 0.5;
      var a = smoothstep(0, FADE, t - c.since);
      var alpha = level * (c.ch === ':' ? 0.72 : 1);
      if (a < 1 && c.prev) {
        ctx.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + (alpha * (1 - a)).toFixed(3) + ')';
        ctx.fillText(c.prev, mid, baseline);
      }
      ctx.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + (alpha * a).toFixed(3) + ')';
      ctx.fillText(c.ch, mid, baseline);
      x += cw;
    }

    if (txt.suffix) {
      ctx.font = '500 ' + suffixSize.toFixed(1) + 'px ' + TEXT_FONT;
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + (level * 0.55).toFixed(3) + ')';
      ctx.fillText(txt.suffix, x + size * 0.08, baseline);
    }

    if (p.date) {
      ctx.font = '500 ' + dateSize.toFixed(1) + 'px ' + TEXT_FONT;
      ctx.textAlign = 'center';
      if ('letterSpacing' in ctx) ctx.letterSpacing = (dateSize * 0.04).toFixed(1) + 'px';
      ctx.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + (level * 0.5).toFixed(3) + ')';
      ctx.fillText(this.date(now), cx, baseline + gap + dateSize * 0.4);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    }
  };
  REG['time'] = Time;

  FX.addEffect({
    id: 'time', name: 'Time', category: 'Clock', group: 'Clock', engine: '2d',
    suppressClock: true, ownsBackground: true, cleanPost: true, fixedParams: true,
    tagline: 'A quiet clock in thin numerals.',
    description: 'Your local time in large, thin numerals on true black, with the date beneath. Digits fade gently when they change, and the whole clock drifts slowly around the screen so nothing stays lit in one place.',
    palettes: [
      { id: 'white', name: 'White', colors: ['#F2F2EE', '#F2F2EE', '#F2F2EE', '#F2F2EE'] },
      { id: 'warm', name: 'Warm', colors: ['#FFE3BD', '#FFE3BD', '#FFE3BD', '#FFE3BD'] },
      { id: 'ice', name: 'Ice', colors: ['#D4E6FF', '#D4E6FF', '#D4E6FF', '#D4E6FF'] },
      { id: 'night', name: 'Night red', colors: ['#FF3B2F', '#FF3B2F', '#FF3B2F', '#FF3B2F'] }
    ],
    params: [
      { key: 'format', label: 'Clock format', type: 'select', def: '24', options: [{ value: '24', label: '24-hour' }, { value: '12', label: '12-hour' }] },
      { key: 'seconds', label: 'Show seconds', type: 'toggle', def: false },
      { key: 'date', label: 'Show date', type: 'toggle', def: true },
      { key: 'brightness', label: 'Brightness', type: 'range', min: 0.2, max: 1, step: 0.05, def: 0.8, unit: '%' },
      { key: 'palette', label: 'Colour', type: 'palette', def: null }
    ]
  }, Time);
})(window);
